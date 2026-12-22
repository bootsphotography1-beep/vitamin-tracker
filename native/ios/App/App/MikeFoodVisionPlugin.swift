import AVFoundation
import Capacitor
import CoreML
import Foundation
import PhotosUI
import UIKit
import Vision

/// Mike — on-device Apple Vision food recognition & portion gram estimator (iOS).
///
/// App-local Capacitor plugin registered alongside `MikeHealthPlugin` and
/// `MikeBarcodePlugin` in `MikeBridgeViewController.capacitorDidLoad()`.
///
/// Web contract: `src/lib/nativeFoodVision.ts`
///   - `captureAndEstimate({ source?: "camera" | "library", uploadMaxDimension?: number })` ->
///       `{ status: "analyzed", source, model, previewDataUrl, uploadDataUrl?, framed?, labels, subjectAreaRatio, suggestedAnchorId, suggestedFineTunePercent, segmentationMethod }`
///     The camera shows a square plate frame and crops the shot to it (`framed: true`); a library
///     photo comes back whole and the web layer frames it (src/lib/plateFrame.ts).
///     | `{ status: "cancelled" | "permission_denied" | "camera_unavailable" | "error", permission?, message? }`
///
/// Privacy & on-device guarantees:
///   * Camera permission is requested ONLY when the user explicitly taps Take Photo.
///   * All inference runs 100% on-device using Apple Vision (`VNClassifyImageRequest`
///     + `VNGenerateForegroundInstanceMaskRequest` on iOS 17+ /
///     `VNGenerateAttentionBasedSaliencyImageRequest` fallback).
///   * Photos are never persisted to disk. This plugin never uploads anything.
///   * `uploadDataUrl` (512–1024 px on the long edge, JPEG, re-rendered so no
///     EXIF or location metadata survives) is only made when the web layer asks
///     for it. The web layer sends it to Mike's LLM gateway only after the
///     person allowed cloud AI (src/lib/llmGateway.ts).
@objc(MikeFoodVisionPlugin)
public final class MikeFoodVisionPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeFoodVisionPlugin"
    public let jsName = "MikeFoodVision"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "captureAndEstimate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "capturePackage", returnType: CAPPluginReturnPromise),
    ]

    private var openingPicker = false
    private var sessionID: UInt64 = 0
    private var activeCall: CAPPluginCall?
    private var activeCoordinator: MikeFoodVisionPickerCoordinator?

    @objc func captureAndEstimate(_ call: CAPPluginCall) {
        let source = (call.getString("source") ?? "camera").lowercased()

        Task { @MainActor [weak self] in
            guard let self else { return }
            // Never detach the weak delegate of a picker already on screen.
            guard !self.openingPicker, self.activeCall == nil else {
                call.resolve(["status": "error", "message": "A photo picker is already open."])
                return
            }
            self.openingPicker = true
            defer { self.openingPicker = false }

            guard let presenter = self.bridge?.viewController, presenter.presentedViewController == nil else {
                call.resolve([
                    "status": "error",
                    "message": "Could not open the camera view."
                ])
                return
            }

            if source == "camera" {
                let authStatus = await self.ensureCameraPermission()
                guard authStatus == .authorized else {
                    call.resolve([
                        "status": "permission_denied",
                        "message": "Camera access is off for Mike. Enable Camera in iOS Settings or choose a photo from your library."
                    ])
                    return
                }

                guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
                    call.resolve([
                        "status": "camera_unavailable",
                        "permission": "granted",
                        "message": "Camera unavailable. Choose a meal photo from your library."
                    ])
                    return
                }

                guard presenter.presentedViewController == nil else {
                    call.resolve(["status": "cancelled"])
                    return
                }
                self.presentCameraPicker(from: presenter, call: call)
            } else {
                self.presentLibraryPicker(from: presenter, call: call)
            }
        }
    }

    @objc func capturePackage(_ call: CAPPluginCall) {
        let steps = MikePackageCaptureStep.parse(call.getArray("steps"))
        let requested = call.getInt("uploadMaxDimension") ?? 1600
        let uploadMaxDimension = CGFloat(min(max(requested, 512), 1600))
        let rawManualLabel = call.getString("manualLabel")?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let manualLabel = rawManualLabel.isEmpty ? "Type it in" : rawManualLabel

        Task { @MainActor [weak self] in
            guard let self else { return }
            guard !self.openingPicker, self.activeCall == nil else {
                call.resolve(["status": "error", "message": "A photo picker is already open."])
                return
            }
            self.openingPicker = true
            defer { self.openingPicker = false }

            guard let presenter = self.bridge?.viewController, presenter.presentedViewController == nil else {
                call.resolve([
                    "status": "error",
                    "message": "Could not open the camera view."
                ])
                return
            }

            let authStatus = await self.ensureCameraPermission()
            guard authStatus == .authorized else {
                call.resolve([
                    "status": "permission_denied",
                    "message": "Camera access is off for Mike. Enable Camera in iOS Settings or enter the food by hand."
                ])
                return
            }

            guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
                call.resolve([
                    "status": "camera_unavailable",
                    "message": "Camera unavailable. Enter the food by hand."
                ])
                return
            }

            guard presenter.presentedViewController == nil else {
                call.resolve(["status": "cancelled"])
                return
            }
            self.presentPackageCamera(
                from: presenter,
                call: call,
                steps: steps,
                uploadMaxDimension: uploadMaxDimension,
                manualLabel: manualLabel
            )
        }
    }

    // MARK: - Private Presentation & Helpers

    @MainActor
    private func ensureCameraPermission() async -> AVAuthorizationStatus {
        let current = AVCaptureDevice.authorizationStatus(for: .video)
        if current == .notDetermined {
            let granted = await withCheckedContinuation { continuation in
                AVCaptureDevice.requestAccess(for: .video) { allowed in
                    continuation.resume(returning: allowed)
                }
            }
            return granted ? .authorized : .denied
        }
        return current
    }

    @MainActor
    private func presentCameraPicker(from presenter: UIViewController, call: CAPPluginCall) {
        sessionID += 1
        let id = sessionID
        activeCall = call

        // Mike's own camera: a square plate frame in the viewfinder, and the shot is cropped to it.
        let camera = MikePlateCameraViewController { [weak self] camera, outcome in
            Task { @MainActor in
                guard let self, self.sessionID == id else { return }
                self.handlePickerOutcome(outcome, source: "camera", camera: camera)
            }
        }
        presenter.present(camera, animated: true)
    }

    @MainActor
    private func presentLibraryPicker(from presenter: UIViewController, call: CAPPluginCall) {
        sessionID += 1
        let id = sessionID
        activeCall = call

        let coordinator = MikeFoodVisionPickerCoordinator { [weak self] outcome in
            Task { @MainActor in
                guard let self, self.sessionID == id else { return }
                self.handlePickerOutcome(outcome, source: "library")
            }
        }
        activeCoordinator = coordinator

        var config = PHPickerConfiguration()
        config.filter = .images
        config.selectionLimit = 1
        let picker = PHPickerViewController(configuration: config)
        picker.modalPresentationStyle = .fullScreen
        picker.delegate = coordinator
        presenter.present(picker, animated: true)
    }

    @MainActor
    private func presentPackageCamera(
        from presenter: UIViewController,
        call: CAPPluginCall,
        steps: [MikePackageCaptureStep],
        uploadMaxDimension: CGFloat,
        manualLabel: String
    ) {
        sessionID += 1
        let id = sessionID
        activeCall = call

        let camera = MikePlateCameraViewController(
            steps: steps,
            manualLabel: manualLabel
        ) { [weak self] outcome in
            Task { @MainActor in
                guard let self, self.sessionID == id else { return }
                self.handlePackageOutcome(outcome, uploadMaxDimension: uploadMaxDimension)
            }
        }
        presenter.present(camera, animated: true)
    }

    @MainActor
    private func handlePackageOutcome(_ outcome: MikePackageCameraOutcome, uploadMaxDimension: CGFloat) {
        guard let call = activeCall else { return }
        activeCall = nil
        activeCoordinator = nil

        switch outcome {
        case .cancelled:
            call.resolve(["status": "cancelled"])
        case .failed(let message):
            call.resolve(["status": "error", "message": message])
        case .captured(let images):
            Self.resolvePackageImages(images, status: "captured", uploadMaxDimension: uploadMaxDimension, call: call)
        case .manual(let images):
            Self.resolvePackageImages(images, status: "manual", uploadMaxDimension: uploadMaxDimension, call: call)
        }
    }

    @MainActor
    private static func resolvePackageImages(
        _ images: [UIImage],
        status: String,
        uploadMaxDimension: CGFloat,
        call: CAPPluginCall
    ) {
        guard !images.isEmpty else {
            if status == "captured" {
                call.resolve(["status": "error", "message": "No photos were captured."])
            } else {
                call.resolve(["status": status, "photos": [[String: String]]()])
            }
            return
        }
        Task { @MainActor in
            let photos = await Task.detached(priority: .userInitiated) {
                MikePackagePhotoEncoder.encode(images, uploadMaxDimension: uploadMaxDimension)
            }.value
            if status == "captured", photos.count != images.count {
                call.resolve(["status": "error", "message": "Could not prepare captured photos."])
            } else {
                call.resolve(["status": status, "photos": photos])
            }
        }
    }

    @MainActor
    private func handlePickerOutcome(_ outcome: MikeFoodVisionPickerOutcome, source: String, camera: MikePlateCameraViewController? = nil) {
        guard let call = activeCall else { return }
        activeCall = nil
        activeCoordinator = nil

        switch outcome {
        case .cancelled:
            call.resolve(["status": "cancelled"])
        case .failed(let message):
            call.resolve(["status": "error", "message": message])
        case .picked(let image, let framed):
            let requested = call.getInt("uploadMaxDimension") ?? 0
            let uploadMaxDimension = requested > 0 ? CGFloat(min(max(requested, 512), 1024)) : 0
            Task.detached(priority: .userInitiated) {
                let payload = MikeAppleVisionAnalyzer.analyze(
                    image: image,
                    source: source,
                    uploadMaxDimension: uploadMaxDimension,
                    framed: framed
                )
                await MainActor.run {
                    // Keep the still and guide up during Vision. The web view can now
                    // show that same capture while it finishes the meal check.
                    call.resolve(payload)
                    camera?.dismiss(animated: true)
                }
            }
        }
    }

}

// MARK: - Picker Coordinator

private enum MikeFoodVisionPickerOutcome {
    /// `framed`: the camera already cropped the shot to its square plate frame.
    case picked(UIImage, framed: Bool)
    case cancelled
    case failed(String)
}

private enum MikePackageCameraOutcome {
    case captured([UIImage])
    case manual([UIImage])
    case cancelled
    case failed(String)
}

private enum MikePackageFrameShape: String {
    case label
    case package
}

private struct MikePackageCaptureStep {
    let title: String
    let hint: String?
    let shape: MikePackageFrameShape

    static let defaults: [MikePackageCaptureStep] = [
        MikePackageCaptureStep(
            title: "Take picture of nutrition label",
            hint: "Fill the frame with the nutrition facts",
            shape: .label
        ),
        MikePackageCaptureStep(
            title: "Now take a picture of the front of the package",
            hint: "Show the name and brand",
            shape: .package
        ),
    ]

    static func parse(_ raw: [Any]?) -> [MikePackageCaptureStep] {
        guard let raw, !raw.isEmpty else { return defaults }
        let parsed = raw.compactMap { item -> MikePackageCaptureStep? in
            guard let dict = item as? [String: Any] else { return nil }
            let title = (dict["title"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            guard !title.isEmpty else { return nil }
            let rawShape = (dict["shape"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
            guard let shape = MikePackageFrameShape(rawValue: rawShape) else { return nil }
            let rawHint = (dict["hint"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return MikePackageCaptureStep(
                title: title,
                hint: rawHint.isEmpty ? nil : rawHint,
                shape: shape
            )
        }
        guard !parsed.isEmpty else { return defaults }
        return Array(parsed.prefix(3))
    }
}

/// Metadata-free JPEG encoding for package photos. Never writes to disk or runs Vision analysis.
private enum MikePackagePhotoEncoder {
    static let previewMaxDimension: CGFloat = 640
    static let previewQuality: CGFloat = 0.7
    static let uploadQuality: CGFloat = 0.9

    static func encode(_ images: [UIImage], uploadMaxDimension: CGFloat) -> [[String: String]] {
        let clampedUpload = min(max(uploadMaxDimension, 512), 1600)
        var photos: [[String: String]] = []
        for (index, image) in images.enumerated() {
            // Keep small print sharp and reserve room for the front in the 1.6 MB base64 request.
            let isLabel = index == 0
            let edge = isLabel ? clampedUpload : min(clampedUpload, 960)
            guard let previewDataUrl = renderJPEGDataURL(image, maxDimension: previewMaxDimension, quality: previewQuality),
                  let uploadDataUrl = renderJPEGDataURL(image, maxDimension: edge, quality: isLabel ? uploadQuality : 0.82,
                                                        byteLimit: isLabel ? 900_000 : 270_000) else {
                // Never shift a front photo into the label slot on an encoding failure.
                return []
            }
            photos.append([
                "previewDataUrl": previewDataUrl,
                "uploadDataUrl": uploadDataUrl,
            ])
        }
        return photos
    }

    private static func renderJPEGDataURL(_ image: UIImage, maxDimension: CGFloat, quality: CGFloat, byteLimit: Int = .max) -> String? {
        let size = image.size
        guard size.width > 0, size.height > 0 else { return nil }
        let scale = min(1.0, maxDimension / max(size.width, size.height))
        let target = CGSize(
            width: max(1, (size.width * scale).rounded()),
            height: max(1, (size.height * scale).rounded())
        )
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let rendered = UIGraphicsImageRenderer(size: target, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: target))
        }
        for candidate in [quality, 0.76, 0.6, 0.42] {
            if let jpeg = rendered.jpegData(compressionQuality: candidate), jpeg.count <= byteLimit {
                return "data:image/jpeg;base64,\(jpeg.base64EncodedString())"
            }
        }
        return nil
    }
}

/// Library picks. They arrive whole; the web layer frames them (src/lib/plateFrame.ts).
private final class MikeFoodVisionPickerCoordinator: NSObject,
    PHPickerViewControllerDelegate
{
    private let completion: (MikeFoodVisionPickerOutcome) -> Void
    private var completed = false

    init(completion: @escaping (MikeFoodVisionPickerOutcome) -> Void) {
        self.completion = completion
    }

    private func finish(_ outcome: MikeFoodVisionPickerOutcome) {
        guard !completed else { return }
        completed = true
        completion(outcome)
    }

    // PHPickerViewControllerDelegate (Privacy-Preserving Photo Library)
    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true) { [weak self] in
            guard let self else { return }
            guard let provider = results.first?.itemProvider else {
                self.finish(.cancelled)
                return
            }
            guard provider.canLoadObject(ofClass: UIImage.self) else {
                self.finish(.failed("Selected item is not a supported image."))
                return
            }
            provider.loadObject(ofClass: UIImage.self) { [weak self] object, error in
                DispatchQueue.main.async {
                    guard let self else { return }
                    if let image = object as? UIImage {
                        self.finish(.picked(image, framed: false))
                    } else {
                        self.finish(.failed(error?.localizedDescription ?? "Could not load selected photo."))
                    }
                }
            }
        }
    }
}

// MARK: - Plate Camera

/// A circular shutter and a 3:4 preview. Only the square marked by the
/// rounded corners goes to Apple Vision or to the photo check.
///
/// Keep `frameFraction` in step with FRAME_FRACTION in src/lib/plateFrame.ts:
/// the frame spans that share of the preview's width, which is the photo's
/// short edge, so a camera shot and a library photo framed by default are cut
/// the same way.
@MainActor
private final class MikePlateCameraViewController: UIViewController, AVCapturePhotoCaptureDelegate {
    enum Mode {
        case plate
        case package
    }

    static let frameFraction: CGFloat = 0.88

    private let mode: Mode
    private let plateCompletion: ((MikePlateCameraViewController, MikeFoodVisionPickerOutcome) -> Void)?
    private let packageCompletion: ((MikePackageCameraOutcome) -> Void)?
    private let packageSteps: [MikePackageCaptureStep]?
    private let manualLabel: String
    private var stepIndex = 0
    private var capturedImages: [UIImage] = []
    private var isTransitioningLabels = false
    private var finished = false
    private var capturing = false
    private let session = AVCaptureSession()
    private let photoOutput = AVCapturePhotoOutput()
    private let sessionQueue = DispatchQueue(label: "app.mike.plate-camera", qos: .userInitiated)
    private let preview = MikeCameraPreviewView()
    private let guide = MikePlateGuideView()
    private let still = UIImageView()
    private let hintGlass = UIVisualEffectView(effect: nil)
    private let labelContainer = UIView()
    private let titleLabel = UILabel()
    private let hintLabel = UILabel()
    private let closeGlass = UIVisualEffectView(effect: nil)
    private let closeButton = UIButton(type: .system)
    private let manualGlass = UIVisualEffectView(effect: nil)
    private let manualButton = UIButton(type: .system)
    private let thumbnailView = UIImageView()
    private let shutter = UIButton(type: .custom)
    private let shutterDisc = UIView()
    private let flash = UIView()
    private var captureDevice: AVCaptureDevice?
    private var currentZoom: CGFloat = 1
    private var pinchStartZoom: CGFloat = 1

    private var isPackageMode: Bool {
        if case .package = mode { return true }
        return false
    }

    private var currentPackageStep: MikePackageCaptureStep? {
        guard let packageSteps, packageSteps.indices.contains(stepIndex) else { return nil }
        return packageSteps[stepIndex]
    }

    init(completion: @escaping (MikePlateCameraViewController, MikeFoodVisionPickerOutcome) -> Void) {
        self.mode = .plate
        self.plateCompletion = completion
        self.packageCompletion = nil
        self.packageSteps = nil
        self.manualLabel = "Type it in"
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
        // One opaque piece fades in and out, like the barcode scanner.
        modalTransitionStyle = .crossDissolve
    }

    init(
        steps: [MikePackageCaptureStep],
        manualLabel: String,
        completion: @escaping (MikePackageCameraOutcome) -> Void
    ) {
        self.mode = .package
        self.plateCompletion = nil
        self.packageCompletion = completion
        self.packageSteps = steps.isEmpty ? MikePackageCaptureStep.defaults : Array(steps.prefix(3))
        self.manualLabel = manualLabel.isEmpty ? "Type it in" : manualLabel
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
        modalTransitionStyle = .crossDissolve
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portrait }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        preview.videoPreviewLayer.session = session
        // Aspect fit: the preview shows the whole photo, so the frame maps 1:1 onto the shot.
        preview.videoPreviewLayer.videoGravity = .resizeAspect
        view.addSubview(preview)

        preview.addGestureRecognizer(UIPinchGestureRecognizer(target: self, action: #selector(pinchChanged(_:))))
        still.contentMode = .scaleAspectFit
        still.backgroundColor = .black
        still.isHidden = true
        view.addSubview(still)
        view.addSubview(guide)

        titleLabel.font = .preferredFont(forTextStyle: .headline)
        titleLabel.adjustsFontForContentSizeCategory = true
        titleLabel.text = currentPackageStep?.title
        titleLabel.textColor = Self.chromeInk
        titleLabel.textAlignment = .center
        titleLabel.numberOfLines = 0
        titleLabel.accessibilityTraits.insert(.header)

        hintLabel.font = .preferredFont(forTextStyle: .subheadline)
        hintLabel.adjustsFontForContentSizeCategory = true
        hintLabel.text = currentPackageStep?.hint
        hintLabel.textColor = Self.chromeInk.resolvedColor(with: traitCollection).withAlphaComponent(0.8)
        hintLabel.textAlignment = .center
        hintLabel.numberOfLines = 0
        hintLabel.isHidden = !isPackageMode || (currentPackageStep?.hint ?? "").isEmpty

        labelContainer.addSubview(titleLabel)
        labelContainer.addSubview(hintLabel)
        hintGlass.contentView.addSubview(labelContainer)
        hintGlass.layer.cornerCurve = .continuous
        hintGlass.layer.masksToBounds = true
        if isPackageMode { view.addSubview(hintGlass) }

        view.addSubview(closeGlass)
        var close = UIButton.Configuration.plain()
        let closeSymbol = UIImage.SymbolConfiguration(pointSize: 16, weight: .semibold)
        close.image = UIImage(systemName: "xmark", withConfiguration: closeSymbol)
        close.baseForegroundColor = Self.chromeInk
        close.background.backgroundColor = .clear
        closeButton.configuration = close
        closeButton.accessibilityLabel = "Close camera"
        closeButton.accessibilityHint = isPackageMode ? "Cancels taking package photos" : "Cancels taking a photo"
        closeButton.addTarget(self, action: #selector(closeTapped), for: .touchUpInside)
        view.addSubview(closeButton)

        if isPackageMode {
            thumbnailView.contentMode = .scaleAspectFill
            thumbnailView.clipsToBounds = true
            thumbnailView.layer.cornerRadius = 12
            thumbnailView.layer.cornerCurve = .continuous
            thumbnailView.layer.borderWidth = 1
            thumbnailView.layer.borderColor = Self.warmWhite.cgColor
            thumbnailView.isHidden = true
            thumbnailView.isAccessibilityElement = true
            thumbnailView.accessibilityTraits = .image
            view.addSubview(thumbnailView)

            view.addSubview(manualGlass)
            configureManualButton()
            manualButton.accessibilityLabel = manualLabel
            manualButton.addTarget(self, action: #selector(manualTapped), for: .touchUpInside)
            view.addSubview(manualButton)
        }

        shutter.accessibilityLabel = "Take photo"
        shutter.accessibilityHint = isPackageMode
            ? "Takes photo 1 of \(packageSteps?.count ?? 1)"
            : "Center your food inside the four corners. Take a photo to review the meal."
        shutter.layer.borderColor = Self.warmWhite.cgColor
        shutter.layer.borderWidth = 4
        shutter.layer.shadowColor = UIColor.black.cgColor
        shutter.layer.shadowOpacity = 0.35
        shutter.layer.shadowRadius = 6
        shutter.layer.shadowOffset = CGSize(width: 0, height: 2)
        shutterDisc.backgroundColor = Self.warmWhite
        shutterDisc.isUserInteractionEnabled = false
        shutter.addSubview(shutterDisc)
        shutter.addTarget(self, action: #selector(shutterDown), for: .touchDown)
        shutter.addTarget(self, action: #selector(shutterUp), for: [.touchUpOutside, .touchCancel])
        shutter.addTarget(self, action: #selector(takePhoto), for: .touchUpInside)
        shutter.isEnabled = false
        view.addSubview(shutter)

        flash.backgroundColor = .white
        flash.alpha = 0
        flash.isUserInteractionEnabled = false
        view.addSubview(flash)

        // Live accessibility toggles restyle the glass without reopening.
        NotificationCenter.default.addObserver(self, selector: #selector(accessibilitySettingsDidChange), name: UIAccessibility.reduceMotionStatusDidChangeNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(accessibilitySettingsDidChange), name: UIAccessibility.reduceTransparencyStatusDidChangeNotification, object: nil)
        refreshChrome()

        configureSession()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let bounds = view.bounds
        let safe = view.safeAreaInsets
        let bottomBar: CGFloat = 132
        // The hint grows with Dynamic Type; the photo area starts below the
        // pill so large text never covers the frame. In package mode the bar
        // stays tall enough for the longest step so the preview never jumps.
        let hintAvailableWidth = max(1, bounds.width - 144)
        let topBar = currentTopBarHeight(in: bounds)
        // The 3:4 photo area, as wide as the screen when it fits between the bars.
        let available = CGRect(x: 0, y: safe.top + topBar, width: bounds.width, height: max(1, bounds.height - safe.top - topBar - safe.bottom - bottomBar))
        let width = min(available.width, available.height * 3 / 4)
        let height = width * 4 / 3
        preview.frame = CGRect(x: available.midX - width / 2, y: available.midY - height / 2, width: width, height: height)
        still.frame = preview.frame
        guide.frame = preview.frame
        let frameRect = currentFrameRect(in: preview.bounds.size)
        if guide.frameRect != frameRect {
            guide.frameRect = frameRect
        }

        closeButton.frame = CGRect(x: safe.left + 14, y: safe.top + (topBar - 44) / 2, width: 44, height: 44)
        closeGlass.frame = closeButton.frame
        closeGlass.layer.cornerRadius = 22
        closeGlass.layer.cornerCurve = .continuous
        closeGlass.layer.masksToBounds = true

        if isPackageMode && !isTransitioningLabels {
            let pill = measureCurrentHintPill(in: bounds, safeTop: safe.top, topBar: topBar, hintAvailableWidth: hintAvailableWidth)
            hintGlass.frame = pill.glassFrame
            hintGlass.layer.cornerRadius = min(24, pill.glassFrame.height / 2)
            labelContainer.bounds = CGRect(origin: .zero, size: pill.contentSize)
            labelContainer.center = CGPoint(x: pill.glassFrame.width / 2, y: pill.glassFrame.height / 2)
            titleLabel.frame = pill.titleFrame
            hintLabel.frame = pill.hintFrame
        }

        let shutterSide: CGFloat = 76
        let shutterCenterY = bounds.height - safe.bottom - bottomBar / 2
        shutter.bounds = CGRect(x: 0, y: 0, width: shutterSide, height: shutterSide)
        shutter.center = CGPoint(x: bounds.midX, y: shutterCenterY)
        shutter.layer.cornerRadius = shutterSide / 2
        shutter.layer.shadowPath = UIBezierPath(ovalIn: shutter.bounds).cgPath
        shutterDisc.bounds = CGRect(x: 0, y: 0, width: shutterSide - 16, height: shutterSide - 16)
        shutterDisc.center = CGPoint(x: shutterSide / 2, y: shutterSide / 2)
        shutterDisc.layer.cornerRadius = (shutterSide - 16) / 2
        flash.frame = preview.frame

        if isPackageMode {
            let thumbSide: CGFloat = 52
            thumbnailView.frame = CGRect(
                x: safe.left + 20,
                y: shutterCenterY - thumbSide / 2,
                width: thumbSide,
                height: thumbSide
            )

            let maxManualWidth = max(44, bounds.width - shutter.frame.maxX - safe.right - 24)
            let fitting = manualButton.sizeThatFits(CGSize(width: maxManualWidth, height: .greatestFiniteMagnitude))
            let manualWidth = min(maxManualWidth, max(44, ceil(fitting.width)))
            let manualHeight = max(44, ceil(fitting.height))
            let manualFrame = CGRect(
                x: bounds.width - safe.right - 16 - manualWidth,
                y: shutterCenterY - manualHeight / 2,
                width: manualWidth,
                height: manualHeight
            )
            manualButton.frame = manualFrame
            manualGlass.frame = manualFrame
            manualGlass.layer.cornerRadius = manualHeight / 2
            manualGlass.layer.cornerCurve = .continuous
            manualGlass.layer.masksToBounds = true
        }
    }

    private struct HintPillLayout {
        let glassFrame: CGRect
        let contentSize: CGSize
        let titleFrame: CGRect
        let hintFrame: CGRect
    }

    private func currentFrameRect(in previewSize: CGSize) -> CGRect {
        let previewW = previewSize.width
        let previewH = previewSize.height
        guard let step = currentPackageStep else {
            let side = previewW * Self.frameFraction
            return CGRect(x: (previewW - side) / 2, y: (previewH - side) / 2, width: side, height: side)
        }
        let width: CGFloat
        let height: CGFloat
        switch step.shape {
        case .label:
            width = previewW * 0.78
            height = min(previewH * 0.86, width * 1.45)
        case .package:
            width = previewW * 0.86
            height = min(previewH * 0.86, width * 1.15)
        }
        return CGRect(x: (previewW - width) / 2, y: (previewH - height) / 2, width: width, height: height)
    }

    private func currentTopBarHeight(in bounds: CGRect) -> CGFloat {
        let hintAvailableWidth = max(1, bounds.width - 144)
        if let steps = packageSteps {
            let maxHintHeight = steps.map { step -> CGFloat in
                let maxTextWidth = max(1, hintAvailableWidth - 28)
                let tSize = Self.measureText(step.title, font: titleLabel.font, maxWidth: maxTextWidth)
                let hSize = Self.measureText(step.hint, font: hintLabel.font, maxWidth: maxTextWidth)
                let contentH = ceil(tSize.height) + (hSize.height > 0 ? 2 + ceil(hSize.height) : 0)
                return contentH + 16
            }.max() ?? 0
            return max(60, maxHintHeight + 16)
        }
        return 60
    }

    private func measureCurrentHintPill(
        in bounds: CGRect,
        safeTop: CGFloat,
        topBar: CGFloat,
        hintAvailableWidth: CGFloat
    ) -> HintPillLayout {
        let maxTextWidth = max(1, hintAvailableWidth - 28)
        let titleSize = titleLabel.sizeThatFits(CGSize(width: maxTextWidth, height: .greatestFiniteMagnitude))
        let showHint = isPackageMode && !hintLabel.isHidden && !(hintLabel.text ?? "").isEmpty
        let hintSize = showHint ? hintLabel.sizeThatFits(CGSize(width: maxTextWidth, height: .greatestFiniteMagnitude)) : .zero
        let textWidth = max(titleSize.width, hintSize.width)
        let titleHeight = ceil(titleSize.height)
        let hintHeight = showHint ? ceil(hintSize.height) : 0
        let contentHeight = titleHeight + (showHint ? 2 + hintHeight : 0)
        let glassWidth = min(hintAvailableWidth, ceil(textWidth) + 28)
        let glassHeight = contentHeight + 16
        let contentWidth = max(1, glassWidth - 28)
        let glassFrame = CGRect(
            x: bounds.midX - glassWidth / 2,
            y: safeTop + (topBar - glassHeight) / 2,
            width: glassWidth,
            height: glassHeight
        )
        let titleFrame = CGRect(x: 0, y: 0, width: contentWidth, height: max(1, titleHeight))
        let hintFrame = CGRect(x: 0, y: titleHeight + 2, width: contentWidth, height: max(1, hintHeight))
        return HintPillLayout(
            glassFrame: glassFrame,
            contentSize: CGSize(width: contentWidth, height: max(1, contentHeight)),
            titleFrame: titleFrame,
            hintFrame: hintFrame
        )
    }

    private static func measureText(_ text: String?, font: UIFont?, maxWidth: CGFloat) -> CGSize {
        guard let text, !text.isEmpty, let font else { return .zero }
        let rect = (text as NSString).boundingRect(
            with: CGSize(width: maxWidth, height: .greatestFiniteMagnitude),
            options: [.usesLineFragmentOrigin, .usesFontLeading],
            attributes: [.font: font],
            context: nil
        )
        return CGSize(width: ceil(rect.width), height: ceil(rect.height))
    }

    private func configureManualButton() {
        var config = UIButton.Configuration.plain()
        let symbolConfig = UIImage.SymbolConfiguration(pointSize: 14, weight: .semibold)
        config.image = UIImage(systemName: "keyboard", withConfiguration: symbolConfig)
        config.imagePadding = 6
        config.titleLineBreakMode = .byTruncatingTail
        config.contentInsets = NSDirectionalEdgeInsets(top: 10, leading: 14, bottom: 10, trailing: 14)
        config.baseForegroundColor = Self.chromeInk
        config.background.backgroundColor = .clear
        var label = AttributedString(manualLabel)
        let font = UIFontMetrics(forTextStyle: .subheadline).scaledFont(
            for: UIFont.systemFont(ofSize: 13, weight: .semibold),
            maximumPointSize: 18
        )
        label.font = font
        config.attributedTitle = label
        manualButton.configuration = config
        manualButton.titleLabel?.adjustsFontForContentSizeCategory = true
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guide.revealCorners()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        guide.setCapturing(false)
        let session = self.session
        sessionQueue.async { if session.isRunning { session.stopRunning() } }
        if isBeingDismissed && !finished {
            finishCancelled()
        }
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        guard isViewLoaded else { return }
        if isPackageMode {
            configureManualButton()
        }
        refreshChrome()
        view.setNeedsLayout()
    }

    @objc private func accessibilitySettingsDidChange() {
        refreshChrome()
        if UIAccessibility.isReduceMotionEnabled {
            shutterDisc.layer.removeAllAnimations()
            shutterDisc.transform = .identity
            shutterDisc.alpha = 1
            labelContainer.layer.removeAllAnimations()
            labelContainer.transform = .identity
            labelContainer.alpha = 1
        }
        guide.refreshAppearance()
    }

    private func refreshChrome() {
        let solid = UIAccessibility.isReduceTransparencyEnabled
        let fill = Self.chromeFill.resolvedColor(with: traitCollection)
        let edge = Self.chromeInk.resolvedColor(with: traitCollection).withAlphaComponent(0.14)
        let glassViews: [UIVisualEffectView] = isPackageMode ? [hintGlass, closeGlass, manualGlass] : [closeGlass]
        for glass in glassViews {
            glass.effect = solid ? nil : UIBlurEffect(style: .systemThinMaterial)
            glass.contentView.backgroundColor = fill.withAlphaComponent(solid ? 1 : 0.8)
            glass.layer.borderWidth = 1
            glass.layer.borderColor = edge.cgColor
        }
        hintLabel.textColor = Self.chromeInk.resolvedColor(with: traitCollection).withAlphaComponent(0.8)
    }

    // MARK: Session

    private func configureSession() {
        let session = self.session
        let output = photoOutput
        sessionQueue.async { [weak self] in
            session.beginConfiguration()
            session.sessionPreset = .photo
            guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
                  let input = try? AVCaptureDeviceInput(device: device),
                  session.canAddInput(input), session.canAddOutput(output) else {
                session.commitConfiguration()
                Task { @MainActor in
                    let message = self?.isPackageMode == true
                        ? "Camera unavailable. Enter the food by hand."
                        : "Camera unavailable. Choose a meal photo from your library."
                    self?.finishFailed(message)
                }
                return
            }
            session.addInput(input)
            session.addOutput(output)
            session.commitConfiguration()
            session.startRunning()
            Task { @MainActor in
                self?.captureDevice = device
                self?.updateZoomLabel()
                self?.shutter.isEnabled = true
            }
        }
    }

    // MARK: Capture

    @objc private func shutterDown() {
        if UIAccessibility.isReduceMotionEnabled {
            // No travel under Reduce Motion: a short cross-fade says "pressed".
            UIView.animate(withDuration: 0.16, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
                self.shutterDisc.alpha = 0.7
            }
        } else {
            UIView.animate(withDuration: 0.12, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
                self.shutterDisc.transform = CGAffineTransform(scaleX: 0.9, y: 0.9)
            }
        }
    }

    @objc private func shutterUp() {
        UIView.animate(withDuration: 0.18, delay: 0, options: [.curveEaseOut, .allowUserInteraction, .beginFromCurrentState]) {
            self.shutterDisc.alpha = 1
            self.shutterDisc.transform = .identity
        }
    }

    @objc private func takePhoto() {
        shutterUp()
        guard !capturing, !finished else { return }
        capturing = true
        shutter.isEnabled = false
        closeButton.isEnabled = false
        if isPackageMode {
            manualButton.isEnabled = false
        }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        shutter.alpha = 0.45
        UIAccessibility.post(notification: .announcement, argument: "Checking photo")
        guide.setTightened(false)
        guide.setCapturing(true)
        if let connection = photoOutput.connection(with: .video) {
            if #available(iOS 17.0, *) {
                if connection.isVideoRotationAngleSupported(90) { connection.videoRotationAngle = 90 }
            } else if connection.isVideoOrientationSupported {
                connection.videoOrientation = .portrait
            }
        }
        photoOutput.capturePhoto(with: AVCapturePhotoSettings(), delegate: self)
        // A soft flash over the preview says the shot was taken (skipped under Reduce Motion).
        guard !UIAccessibility.isReduceMotionEnabled else { return }
        flash.alpha = 0.55
        UIView.animate(withDuration: 0.22, delay: 0, options: [.curveEaseOut]) { self.flash.alpha = 0 }
    }

    // MARK: Zoom

    @objc private func pinchChanged(_ gesture: UIPinchGestureRecognizer) {
        guard !capturing, !finished else { return }
        switch gesture.state {
        case .began:
            pinchStartZoom = currentZoom
            guide.setTightened(true)
        case .changed:
            applyZoom(pinchStartZoom * gesture.scale)
        case .ended, .cancelled, .failed:
            guide.setTightened(false)
        default:
            break
        }
    }

    private func updateZoomLabel() {
        guard let device = captureDevice, device.maxAvailableVideoZoomFactor > 1 else { return }
        shutter.accessibilityValue = Double(currentZoom).formatted(.number.precision(.fractionLength(0...1))) + "×"
        shutter.accessibilityCustomActions = [
            UIAccessibilityCustomAction(name: currentZoom > 1 ? "Reset zoom" : "Zoom in") { [weak self] _ in
                guard let self, !self.capturing, !self.finished else { return false }
                self.applyZoom(self.currentZoom > 1 ? 1 : 2)
                return true
            }
        ]
    }

    private func applyZoom(_ zoom: CGFloat) {
        guard let device = captureDevice else { return }
        let target = min(max(zoom, 1), 4, device.maxAvailableVideoZoomFactor)
        guard target != currentZoom else { return }
        currentZoom = target
        updateZoomLabel()
        sessionQueue.async { [weak self] in
            do {
                try device.lockForConfiguration()
                defer { device.unlockForConfiguration() }
                device.videoZoomFactor = min(target, device.maxAvailableVideoZoomFactor)
            } catch {
                let actual = device.videoZoomFactor
                Task { @MainActor in
                    guard let self, self.currentZoom == target else { return }
                    self.currentZoom = actual
                    self.updateZoomLabel()
                }
            }
        }
    }

    nonisolated func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        let data = error == nil ? photo.fileDataRepresentation() : nil
        Task { @MainActor [weak self] in self?.captured(data) }
    }

    private func captured(_ data: Data?) {
        guard let data, let image = UIImage(data: data) else {
            finishFailed("No photo was captured.")
            return
        }
        if !isPackageMode {
            still.image = image
            still.isHidden = false
        }
        let fraction = frameShare(of: image.size)
        let packageMode = isPackageMode
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            if packageMode {
                let cropped = MikePlateCrop.cropRect(image, toFraction: fraction, expandBy: 0.06) ?? image
                Task { @MainActor in
                    self?.handlePackageShot(cropped)
                }
            } else {
                let cropped = MikePlateCrop.crop(image, toFraction: fraction)
                Task { @MainActor in
                    // Never fall back to the whole shot: the person framed only their plate.
                    if let cropped {
                        self?.finish(.picked(cropped, framed: true))
                    } else {
                        self?.finish(.failed("Couldn’t frame that photo. Try again or choose one from your library."))
                    }
                }
            }
        }
    }

    private func handlePackageShot(_ image: UIImage) {
        guard !finished, let steps = packageSteps else { return }
        capturedImages.append(image)

        let nextIndex = stepIndex + 1
        guard nextIndex < steps.count else {
            finishPackage(.captured(capturedImages))
            return
        }

        stepIndex = nextIndex
        let nextStep = steps[nextIndex]
        capturing = false
        shutter.isEnabled = captureDevice != nil
        shutter.accessibilityHint = "Takes photo \(nextIndex + 1) of \(steps.count)"
        closeButton.isEnabled = true
        shutter.alpha = 1
        manualButton.isEnabled = true
        guide.setCapturing(false)

        animateThumbnail(with: image, count: capturedImages.count)
        let nextFrame = currentFrameRect(in: preview.bounds.size)
        guide.setFrameRect(nextFrame, animated: true)
        transitionStepText(to: nextStep)
        UIAccessibility.post(notification: .announcement, argument: nextStep.title)
    }

    private func applyStepText(_ step: MikePackageCaptureStep) {
        titleLabel.text = step.title
        let hint = step.hint?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        hintLabel.text = hint.isEmpty ? nil : hint
        hintLabel.isHidden = hint.isEmpty
    }

    private func transitionStepText(to step: MikePackageCaptureStep) {
        let reduce = UIAccessibility.isReduceMotionEnabled
        isTransitioningLabels = true
        labelContainer.layer.removeAllAnimations()

        UIView.animate(withDuration: 0.16, delay: 0, options: [.curveEaseIn, .allowUserInteraction]) {
            self.labelContainer.alpha = 0
            if !reduce {
                self.labelContainer.transform = CGAffineTransform(translationX: 0, y: -6)
            }
        } completion: { [weak self] _ in
            guard let self, !self.finished else { return }
            self.labelContainer.transform = .identity
            self.applyStepText(step)

            let bounds = self.view.bounds
            let hintAvailableWidth = max(1, bounds.width - 144)
            let topBar = self.currentTopBarHeight(in: bounds)
            let pill = self.measureCurrentHintPill(
                in: bounds,
                safeTop: self.view.safeAreaInsets.top,
                topBar: topBar,
                hintAvailableWidth: hintAvailableWidth
            )
            self.labelContainer.bounds = CGRect(origin: .zero, size: pill.contentSize)
            self.titleLabel.frame = pill.titleFrame
            self.hintLabel.frame = pill.hintFrame

            if reduce {
                self.hintGlass.frame = pill.glassFrame
                self.hintGlass.layer.cornerRadius = min(24, pill.glassFrame.height / 2)
                self.labelContainer.center = CGPoint(x: pill.glassFrame.width / 2, y: pill.glassFrame.height / 2)
                UIView.animate(withDuration: 0.24, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
                    self.labelContainer.alpha = 1
                } completion: { [weak self] _ in
                    self?.isTransitioningLabels = false
                }
            } else {
                self.labelContainer.transform = CGAffineTransform(translationX: 0, y: 6)
                UIView.animate(withDuration: 0.24, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
                    self.hintGlass.frame = pill.glassFrame
                    self.hintGlass.layer.cornerRadius = min(24, pill.glassFrame.height / 2)
                    self.labelContainer.center = CGPoint(x: pill.glassFrame.width / 2, y: pill.glassFrame.height / 2)
                    self.labelContainer.alpha = 1
                    self.labelContainer.transform = .identity
                } completion: { [weak self] _ in
                    self?.isTransitioningLabels = false
                }
            }
        }
    }

    private func animateThumbnail(with image: UIImage, count: Int) {
        let label = "Captured photo \(count)"
        if UIAccessibility.isReduceMotionEnabled {
            thumbnailView.image = image
            thumbnailView.accessibilityLabel = label
            thumbnailView.isHidden = false
            thumbnailView.alpha = 0
            UIView.animate(withDuration: 0.2, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
                self.thumbnailView.alpha = 1
            }
            return
        }

        let slotFrame = thumbnailView.frame
        let flyer = UIImageView(frame: slotFrame)
        flyer.image = image
        flyer.contentMode = .scaleAspectFill
        flyer.clipsToBounds = true
        flyer.layer.cornerRadius = 12
        flyer.layer.cornerCurve = .continuous
        flyer.layer.borderWidth = 1
        flyer.layer.borderColor = Self.warmWhite.cgColor
        flyer.isUserInteractionEnabled = false

        let frameCenterInView = guide.convert(CGPoint(x: guide.frameRect.midX, y: guide.frameRect.midY), to: view)
        let dx = frameCenterInView.x - slotFrame.midX
        let dy = frameCenterInView.y - slotFrame.midY
        flyer.transform = CGAffineTransform(translationX: dx, y: dy).scaledBy(x: 1.35, y: 1.35)
        flyer.alpha = 0
        view.addSubview(flyer)

        UIView.animate(
            withDuration: 0.42,
            delay: 0,
            usingSpringWithDamping: 0.86,
            initialSpringVelocity: 0,
            options: [.curveEaseOut, .allowUserInteraction]
        ) {
            flyer.transform = .identity
            flyer.alpha = 1
        } completion: { [weak self] _ in
            guard let self, !self.finished else {
                flyer.removeFromSuperview()
                return
            }
            self.thumbnailView.image = image
            self.thumbnailView.accessibilityLabel = label
            self.thumbnailView.alpha = 1
            self.thumbnailView.isHidden = false
            flyer.removeFromSuperview()
        }
    }

    /// Where the frame sits on the displayed video, as a share of the photo (0...1 on each axis).
    private func frameShare(of imageSize: CGSize) -> CGRect {
        let video = AVMakeRect(aspectRatio: imageSize, insideRect: preview.bounds)
        let box = guide.frameRect
        guard video.width > 0, video.height > 0 else {
            let side = Self.frameFraction
            return CGRect(x: (1 - side) / 2, y: 0.5 - side * imageSize.width / imageSize.height / 2, width: side, height: side * imageSize.width / imageSize.height)
        }
        return CGRect(
            x: (box.minX - video.minX) / video.width,
            y: (box.minY - video.minY) / video.height,
            width: box.width / video.width,
            height: box.height / video.height
        )
    }

    @objc private func closeTapped() {
        finishCancelled()
    }

    @objc private func manualTapped() {
        guard isPackageMode, !capturing, !finished else { return }
        finishPackage(.manual(capturedImages))
    }

    private func finishCancelled() {
        if isPackageMode {
            finishPackage(.cancelled)
        } else {
            finish(.cancelled)
        }
    }

    private func finishFailed(_ message: String) {
        if isPackageMode {
            finishPackage(.failed(message))
        } else {
            finish(.failed(message))
        }
    }

    private func finish(_ outcome: MikeFoodVisionPickerOutcome) {
        guard !finished else { return }
        finished = true
        let session = self.session
        sessionQueue.async { if session.isRunning { session.stopRunning() } }
        guard let completion = plateCompletion else { return }
        if case .picked = outcome {
            // The plugin dismisses after Vision returns, avoiding a flash of Quick log.
            completion(self, outcome)
        } else if presentingViewController != nil && !isBeingDismissed {
            dismiss(animated: true) { completion(self, outcome) }
        } else {
            completion(self, outcome)
        }
    }

    private func finishPackage(_ outcome: MikePackageCameraOutcome) {
        guard !finished else { return }
        finished = true
        let session = self.session
        sessionQueue.async { if session.isRunning { session.stopRunning() } }
        guard let completion = self.packageCompletion else { return }
        if presentingViewController != nil && !isBeingDismissed {
            dismiss(animated: true) { completion(outcome) }
        } else {
            completion(outcome)
        }
    }

    /// Warm white for the frame strokes and shutter ring over the preview.
    static let warmWhite = UIColor(red: 243.0 / 255, green: 238.0 / 255, blue: 231.0 / 255, alpha: 1)
    static let chromeFill = UIColor { $0.userInterfaceStyle == .dark
        ? UIColor(red: 0.12, green: 0.11, blue: 0.09, alpha: 1)
        : UIColor(red: 1, green: 0.99, blue: 0.97, alpha: 1) }
    static let chromeInk = UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 0.98, alpha: 1) : .black }
}

/// A view whose layer is the camera preview.
private final class MikeCameraPreviewView: UIView {
    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
    var videoPreviewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
}

/// Only the decoration moves. The fixed frameRect is also the camera crop.
private final class MikePlateGuideView: UIView {
    var frameRect: CGRect = .zero { didSet { setNeedsLayout() } }

    private let frost = UIVisualEffectView(effect: nil)
    private let frostMask = CAShapeLayer()
    private let vignette = CAGradientLayer()
    private let vignetteMask = CAShapeLayer()
    private let strokes = UIView()
    private let keyline = CAShapeLayer()
    private let corners = CAShapeLayer()
    private let glows = (0..<4).map { _ in CAShapeLayer() }
    private var tightened = false
    private var capturing = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        accessibilityElementsHidden = true
        frostMask.fillRule = .evenOdd
        frost.layer.mask = frostMask
        addSubview(frost)
        vignetteMask.fillRule = .evenOdd
        vignette.mask = vignetteMask
        vignette.type = .radial
        vignette.startPoint = CGPoint(x: 0.5, y: 0.5)
        vignette.endPoint = CGPoint(x: 1.2, y: 1.2)
        vignette.locations = [0.55, 1]
        layer.addSublayer(vignette)

        addSubview(strokes)
        for stroke in [keyline, corners] + glows {
            stroke.fillColor = nil
            stroke.lineCap = .round
            stroke.lineWidth = 3
            stroke.shadowRadius = 1.5
            stroke.shadowOpacity = 0.65
            stroke.shadowOffset = CGSize(width: 0, height: 1)
            strokes.layer.addSublayer(stroke)
        }
        keyline.lineWidth = 5.5
        keyline.strokeColor = UIColor.black.withAlphaComponent(0.64).cgColor
        keyline.shadowOpacity = 0
        for glow in glows {
            glow.shadowRadius = 4
            glow.shadowOpacity = 0.44
            glow.shadowOffset = .zero
            glow.opacity = 0
        }
        refreshAppearance()
    }

    // Keep the masked material and the crop stationary during the entrance.
    func revealCorners() {
        strokes.alpha = 0
        if !UIAccessibility.isReduceMotionEnabled {
            strokes.transform = CGAffineTransform(scaleX: 1.03, y: 1.03)
        }
        UIView.animate(withDuration: 0.22, delay: 0, options: [.allowUserInteraction, .curveEaseOut]) {
            self.strokes.alpha = 1
            self.strokes.transform = .identity
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        setNeedsLayout()
    }

    func refreshAppearance() {
        frost.effect = UIAccessibility.isReduceTransparencyEnabled ? nil : UIBlurEffect(style: .systemThinMaterial)
        if UIAccessibility.isReduceMotionEnabled { strokes.layer.removeAllAnimations() }
        setNeedsLayout()
        setTightened(tightened)
        setCapturing(capturing)
    }

    func setFrameRect(_ newRect: CGRect, animated: Bool) {
        let previousRect = frameRect
        guard previousRect != newRect else { return }
        guard animated, bounds.width > 0, bounds.height > 0, previousRect.width > 0, previousRect.height > 0 else {
            frameRect = newRect
            return
        }
        if UIAccessibility.isReduceMotionEnabled {
            frameRect = newRect
            layoutIfNeeded()
            strokes.alpha = 0.25
            UIView.animate(withDuration: 0.2, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
                self.strokes.alpha = 1
            }
            return
        }

        let oldFrostPath = frostMask.path
        let oldCornersPath = corners.path
        let oldGlowPaths = glows.map { $0.path }

        frameRect = newRect
        layoutIfNeeded()

        let timing = CAMediaTimingFunction(name: .easeOut)
        let duration: CFTimeInterval = 0.28
        Self.animatePath(on: frostMask, from: oldFrostPath, to: frostMask.path, duration: duration, timing: timing)
        Self.animatePath(on: vignetteMask, from: oldFrostPath, to: vignetteMask.path, duration: duration, timing: timing)
        Self.animatePath(on: corners, from: oldCornersPath, to: corners.path, duration: duration, timing: timing)
        Self.animatePath(on: keyline, from: oldCornersPath, to: keyline.path, duration: duration, timing: timing)
        for (index, glow) in glows.enumerated() {
            Self.animatePath(on: glow, from: oldGlowPaths[index], to: glow.path, duration: duration, timing: timing)
        }
    }

    private static func animatePath(
        on layer: CAShapeLayer,
        from oldPath: CGPath?,
        to newPath: CGPath?,
        duration: CFTimeInterval,
        timing: CAMediaTimingFunction
    ) {
        guard let oldPath, let newPath else { return }
        let animation = CABasicAnimation(keyPath: "path")
        animation.fromValue = oldPath
        animation.toValue = newPath
        animation.duration = duration
        animation.timingFunction = timing
        layer.add(animation, forKey: "frameShape")
    }

    /// Builds one round-capped bracket directly at each corner so rectangles and squares both align cleanly.
    private static func makeCornerBrackets(for rect: CGRect) -> [UIBezierPath] {
        guard rect.width > 0, rect.height > 0 else { return [] }
        let radius = min(15, rect.width / 2, rect.height / 2)
        let arm = min(36, max(24, rect.width * 0.1))
        let minX = rect.minX, maxX = rect.maxX
        let minY = rect.minY, maxY = rect.maxY

        let topLeft = UIBezierPath()
        topLeft.move(to: CGPoint(x: minX, y: minY + arm))
        topLeft.addLine(to: CGPoint(x: minX, y: minY + radius))
        topLeft.addArc(withCenter: CGPoint(x: minX + radius, y: minY + radius), radius: radius,
                       startAngle: .pi, endAngle: 1.5 * .pi, clockwise: true)
        topLeft.addLine(to: CGPoint(x: minX + arm, y: minY))

        let topRight = UIBezierPath()
        topRight.move(to: CGPoint(x: maxX - arm, y: minY))
        topRight.addLine(to: CGPoint(x: maxX - radius, y: minY))
        topRight.addArc(withCenter: CGPoint(x: maxX - radius, y: minY + radius), radius: radius,
                        startAngle: 1.5 * .pi, endAngle: 2 * .pi, clockwise: true)
        topRight.addLine(to: CGPoint(x: maxX, y: minY + arm))

        let bottomRight = UIBezierPath()
        bottomRight.move(to: CGPoint(x: maxX, y: maxY - arm))
        bottomRight.addLine(to: CGPoint(x: maxX, y: maxY - radius))
        bottomRight.addArc(withCenter: CGPoint(x: maxX - radius, y: maxY - radius), radius: radius,
                           startAngle: 0, endAngle: 0.5 * .pi, clockwise: true)
        bottomRight.addLine(to: CGPoint(x: maxX - arm, y: maxY))

        let bottomLeft = UIBezierPath()
        bottomLeft.move(to: CGPoint(x: minX + arm, y: maxY))
        bottomLeft.addLine(to: CGPoint(x: minX + radius, y: maxY))
        bottomLeft.addArc(withCenter: CGPoint(x: minX + radius, y: maxY - radius), radius: radius,
                          startAngle: 0.5 * .pi, endAngle: .pi, clockwise: true)
        bottomLeft.addLine(to: CGPoint(x: minX, y: maxY - arm))

        return [topLeft, topRight, bottomRight, bottomLeft]
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        frost.frame = bounds
        vignette.frame = bounds
        let outside = UIBezierPath(rect: bounds)
        outside.append(UIBezierPath(roundedRect: frameRect, cornerRadius: 15))
        for mask in [frostMask, vignetteMask] {
            mask.frame = bounds
            mask.path = outside.cgPath
        }
        let dark = traitCollection.userInterfaceStyle == .dark
        let dim: CGFloat = UIAccessibility.isReduceTransparencyEnabled ? 0.68 : (dark ? 0.48 : 0.32)
        vignette.colors = [UIColor.black.withAlphaComponent(dim).cgColor,
                           UIColor.black.withAlphaComponent(dim + 0.2).cgColor]
        strokes.bounds = bounds
        strokes.center = CGPoint(x: bounds.midX, y: bounds.midY)
        corners.frame = bounds
        keyline.frame = bounds
        corners.strokeColor = (dark ? MikePlateCameraViewController.warmWhite : UIColor.white).cgColor

        let brackets = Self.makeCornerBrackets(for: frameRect)
        let all = UIBezierPath()
        for (index, glow) in glows.enumerated() {
            glow.frame = bounds
            if index < brackets.count {
                let bracket = brackets[index]
                glow.path = bracket.cgPath
                all.append(bracket)
            } else {
                glow.path = nil
            }
        }
        corners.path = brackets.isEmpty ? nil : all.cgPath
        keyline.path = brackets.isEmpty ? nil : all.cgPath
    }

    func setTightened(_ active: Bool) {
        tightened = active
        let reduce = UIAccessibility.isReduceMotionEnabled
        let scale = active && !reduce ? 1 - 4 / max(4, frameRect.width) : 1
        UIView.animate(withDuration: reduce ? 0 : 0.18, delay: 0, options: [.beginFromCurrentState, .curveEaseOut]) {
            self.strokes.transform = CGAffineTransform(scaleX: scale, y: scale)
        }
        guard !capturing else { return }
        CATransaction.begin()
        CATransaction.setAnimationDuration(0.16)
        for glow in glows {
            glow.strokeColor = UIColor.white.cgColor
            glow.shadowColor = UIColor.white.cgColor
            glow.opacity = active ? 1 : 0
        }
        CATransaction.commit()
    }

    /// Capture ends at dismissal. The web overlay owns the subsequent photo check.
    func setCapturing(_ active: Bool) {
        capturing = active
        let reduce = UIAccessibility.isReduceMotionEnabled
        let clay = UIColor(red: 1, green: 0.757, blue: 0.553, alpha: 1).cgColor
        let start = CACurrentMediaTime()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        for (index, glow) in glows.enumerated() {
            glow.removeAllAnimations()
            glow.lineWidth = active ? 3.5 : 3
            guard active else {
                glow.opacity = tightened ? 1 : 0
                continue
            }
            glow.strokeColor = clay
            glow.shadowColor = clay
            glow.opacity = reduce ? 0.85 : 0.35
            guard !reduce else { continue }
            let pulse = CAKeyframeAnimation(keyPath: "opacity")
            pulse.duration = 1.6
            pulse.beginTime = start + Double(index) * pulse.duration / 4
            pulse.values = [0.35, 1, 0.35, 0.35]
            pulse.keyTimes = [0, 0.22, 0.55, 1]
            pulse.timingFunctions = Array(repeating: CAMediaTimingFunction(name: .easeInEaseOut), count: 3)
            pulse.repeatCount = .infinity
            glow.add(pulse, forKey: "captureGlow")
        }
    }
}

/// Cuts the framed square out of an upright photo.
private enum MikePlateCrop {
    /// Longest side kept: Apple Vision and the upload both scale down from here.
    static let maxSide: CGFloat = 2048

    /// `fraction` is the frame as a share of the photo (see `frameShare(of:)`). Nil when the
    /// square would be tiny or empty.
    static func crop(_ image: UIImage, toFraction fraction: CGRect) -> UIImage? {
        let size = image.size
        guard size.width > 0, size.height > 0 else { return nil }
        let wanted = CGRect(x: fraction.minX * size.width, y: fraction.minY * size.height,
                            width: fraction.width * size.width, height: fraction.height * size.height)
        let side = min(wanted.width, wanted.height, size.width, size.height)
        guard side >= 64 else { return nil }
        // Keep the square whole and inside the photo.
        let x = min(max(wanted.midX - side / 2, 0), size.width - side)
        let y = min(max(wanted.midY - side / 2, 0), size.height - side)
        let output = min(side, maxSide)
        let scale = output / side
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        // Drawing the UIImage applies its orientation, and the renderer writes fresh pixels with no metadata.
        return UIGraphicsImageRenderer(size: CGSize(width: output, height: output), format: format).image { _ in
            image.draw(in: CGRect(x: -x * scale, y: -y * scale, width: size.width * scale, height: size.height * scale))
        }
    }

    /// Cuts the framed rectangle out of an upright photo, expanded by `expandBy` on each side and clamped to the image.
    static func cropRect(_ image: UIImage, toFraction fraction: CGRect, expandBy: CGFloat = 0.06) -> UIImage? {
        let size = image.size
        guard size.width > 0, size.height > 0, fraction.width > 0, fraction.height > 0 else { return nil }
        let padX = fraction.width * expandBy
        let padY = fraction.height * expandBy
        let minX = max(0, fraction.minX - padX)
        let minY = max(0, fraction.minY - padY)
        let maxX = min(1, fraction.maxX + padX)
        let maxY = min(1, fraction.maxY + padY)
        let cropX = minX * size.width
        let cropY = minY * size.height
        let cropW = (maxX - minX) * size.width
        let cropH = (maxY - minY) * size.height
        guard cropW >= 64, cropH >= 64 else { return nil }
        let scale = min(1.0, maxSide / max(cropW, cropH))
        let output = CGSize(
            width: max(1, (cropW * scale).rounded()),
            height: max(1, (cropH * scale).rounded())
        )
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: output, format: format).image { _ in
            image.draw(in: CGRect(x: -cropX * scale, y: -cropY * scale, width: size.width * scale, height: size.height * scale))
        }
    }
}

// MARK: - On-Device Apple Vision Analyzer

private enum MikeAppleVisionAnalyzer {
    private struct ForegroundSegmentation {
        let areaRatio: Double
        let method: String
        let maskBuffer: CVPixelBuffer?
        /// Tight subject bounding box in CGImage pixel coordinates (origin top-left).
        let boundingBoxPixels: CGRect?
    }

    /// Runs Apple's onboard Vision classification (full frame + tight foreground
    /// crop) + foreground portion mask + crumb/crust visual cues strictly
    /// on-device and returns a JSON-serializable dictionary.
    static func analyze(image: UIImage, source: String, uploadMaxDimension: CGFloat = 0, framed: Bool = false) -> [String: Any] {
        let normalized = normalizeImage(image, maxDimension: 1024)
        guard let cgImage = normalized.cgImage else {
            return [
                "status": "error",
                "message": "Could not prepare image for Apple Vision."
            ]
        }

        // A failed Vision request can cancel subsequent requests on the same
        // handler. Keep optional segmentation independent of classification.
        // 1. On-device foreground portion segmentation (area ratio + mask + tight bbox)
        let seg = segmentForeground(cgImage: cgImage)

        // 2. Multi-view image classification (full frame + tight foreground subject crop)
        guard let labels = classifyFoodLabelsMultiView(cgImage: cgImage, cropRectPixels: seg.boundingBoxPixels) else {
            return ["status": "error", "message": "Could not classify this photo."]
        }

        // 3. On-device foreground visual cues (crumb lightness, crust contrast, brownness, greens)
        let visualCues = extractVisualCues(cgImage: cgImage, maskBuffer: seg.maskBuffer, bboxPixels: seg.boundingBoxPixels)

        // 4. Deterministic area ratio -> calibrated visual portion anchor + fine-tune
        let (anchorId, fineTunePercent) = mapSubjectAreaToPortion(seg.areaRatio)

        // 5. Compact in-memory review preview
        let previewImage = normalizeImage(normalized, maxDimension: 640)
        let preview = encodePreviewDataURL(from: previewImage)
        var payload: [String: Any] = [
            "status": "analyzed",
            "source": source,
            "model": "Apple Vision (on-device)",
            "labels": labels,
            "subjectAreaRatio": (seg.areaRatio * 1000).rounded() / 1000,
            "suggestedAnchorId": anchorId,
            "suggestedFineTunePercent": fineTunePercent,
            "segmentationMethod": seg.method
        ]
        if let visualCues {
            payload["visualCues"] = visualCues
        }
        // The camera cropped this shot to its plate frame: the web layer sends it as it is.
        if framed {
            payload["framed"] = true
        }
        if let preview {
            payload["previewDataUrl"] = preview
        }
        // 6. Optional upload copy for the cloud photo log. Re-rendering through
        //    UIGraphicsImageRenderer writes fresh pixels with no source metadata.
        if uploadMaxDimension > 0,
           let jpeg = normalizeImage(image, maxDimension: uploadMaxDimension).jpegData(compressionQuality: 0.8) {
            payload["uploadDataUrl"] = "data:image/jpeg;base64,\(jpeg.base64EncodedString())"
        }
        return payload
    }

    // Simulator can fail to create the default inference context. Prefer
    // CPU stages where supported. Leave device selection to Vision on real phones.
    private static func perform(_ request: VNRequest, with handler: VNImageRequestHandler) throws {
        #if targetEnvironment(simulator)
        if #available(iOS 17.0, *) {
            for (stage, devices) in try request.supportedComputeStageDevices {
                for case let .cpu(cpu) in devices {
                    request.setComputeDevice(.cpu(cpu), for: stage)
                    break
                }
            }
        } else {
            request.usesCPUOnly = true
        }
        #endif
        try handler.perform([request])
    }

    private static func runClassifyRequest(on image: CGImage) -> [(String, Double)]? {
        let handler = VNImageRequestHandler(cgImage: image, orientation: .up, options: [:])
        let request = VNClassifyImageRequest()
        if #available(iOS 17.0, *) {
            if VNClassifyImageRequest.supportedRevisions.contains(VNClassifyImageRequestRevision2) {
                request.revision = VNClassifyImageRequestRevision2
            }
        }
        do {
            try perform(request, with: handler)
            guard let observations = request.results else { return nil }
            return observations
                .filter { $0.confidence >= 0.03 }
                .prefix(25)
                .map { ($0.identifier.replacingOccurrences(of: "_", with: " ").lowercased(), Double($0.confidence)) }
        } catch {
            return nil
        }
    }

    private static func classifyFoodLabelsMultiView(
        cgImage: CGImage,
        cropRectPixels: CGRect?
    ) -> [[String: Any]]? {
        var merged: [String: Double] = [:]
        let full = runClassifyRequest(on: cgImage)
        var classified = full != nil
        for (id, conf) in full ?? [] {
            merged[id] = max(merged[id] ?? 0, conf)
        }

        // Second pass on the tight foreground food crop boosts specific food
        // textures (e.g. sourdough crumb, artisan crust) over table/plate noise.
        if let rect = cropRectPixels {
            let fullArea = Double(cgImage.width * cgImage.height)
            let cropArea = Double(rect.width * rect.height)
            let coverage = fullArea > 0 ? cropArea / fullArea : 1.0
            if coverage >= 0.08 && coverage <= 0.85,
               let cropped = cgImage.cropping(to: rect.integral),
               let labels = runClassifyRequest(on: cropped) {
                classified = true
                for (id, conf) in labels {
                    let boosted = min(1.0, conf * 1.15)
                    merged[id] = max(merged[id] ?? 0, boosted)
                }
            }
        }

        guard classified else { return nil }
        return merged
            .sorted { $0.value > $1.value }
            .prefix(25)
            .map { (id, conf) in
                [
                    "identifier": id,
                    "confidence": (conf * 1000).rounded() / 1000
                ]
            }
    }

    private static func segmentForeground(cgImage: CGImage) -> ForegroundSegmentation {
        let imgW = CGFloat(cgImage.width)
        let imgH = CGFloat(cgImage.height)

        // Primary: iOS 17+ onboard neural foreground instance mask
        if #available(iOS 17.0, *) {
            let handler = VNImageRequestHandler(cgImage: cgImage, orientation: .up, options: [:])
            let maskRequest = VNGenerateForegroundInstanceMaskRequest()
            do {
                try perform(maskRequest, with: handler)
                if let observation = maskRequest.results?.first,
                   !observation.allInstances.isEmpty {
                    let maskBuffer = try observation.generateScaledMaskForImage(
                        forInstances: observation.allInstances,
                        from: handler
                    )
                    if let (ratio, bboxNorm) = computePixelMaskStats(maskBuffer), ratio >= 0.015 {
                        let padded = paddedPixelRect(fromNormalizedTopLeft: bboxNorm, width: imgW, height: imgH)
                        return ForegroundSegmentation(
                            areaRatio: min(max(ratio, 0.03), 0.90),
                            method: "foreground_mask",
                            maskBuffer: maskBuffer,
                            boundingBoxPixels: padded
                        )
                    }
                }
            } catch {
                // Fall through cleanly to attention-based saliency
            }
        }

        // Fallback: onboard attention-based saliency bounding box coverage
        let handler = VNImageRequestHandler(cgImage: cgImage, orientation: .up, options: [:])
        let saliencyRequest = VNGenerateAttentionBasedSaliencyImageRequest()
        do {
            try perform(saliencyRequest, with: handler)
            if let observation = saliencyRequest.results?.first,
               let objects = observation.salientObjects,
               !objects.isEmpty {
                var unionRect = CGRect.null
                var area = 0.0
                for obj in objects {
                    area += Double(obj.boundingBox.width * obj.boundingBox.height)
                    // Vision bounding boxes use bottom-left origin; flip Y to top-left.
                    let topLeft = CGRect(
                        x: obj.boundingBox.minX,
                        y: 1.0 - obj.boundingBox.maxY,
                        width: obj.boundingBox.width,
                        height: obj.boundingBox.height
                    )
                    unionRect = unionRect.isNull ? topLeft : unionRect.union(topLeft)
                }
                if area >= 0.015 {
                    let padded = unionRect.isNull ? nil : paddedPixelRect(fromNormalizedTopLeft: unionRect, width: imgW, height: imgH)
                    return ForegroundSegmentation(
                        areaRatio: min(max(area, 0.03), 0.90),
                        method: "attention_saliency",
                        maskBuffer: nil,
                        boundingBoxPixels: padded
                    )
                }
            }
        } catch {
            // Fall through to safe default
        }

        return ForegroundSegmentation(areaRatio: 0.36, method: "default_frame", maskBuffer: nil, boundingBoxPixels: nil)
    }

    private static func paddedPixelRect(fromNormalizedTopLeft rect: CGRect, width: CGFloat, height: CGFloat) -> CGRect {
        let padX = rect.width * 0.06
        let padY = rect.height * 0.06
        let minX = max(0, rect.minX - padX) * width
        let minY = max(0, rect.minY - padY) * height
        let maxX = min(1, rect.maxX + padX) * width
        let maxY = min(1, rect.maxY + padY) * height
        return CGRect(x: minX, y: minY, width: max(1, maxX - minX), height: max(1, maxY - minY))
    }

    private static func computePixelMaskStats(_ pixelBuffer: CVPixelBuffer) -> (Double, CGRect)? {
        CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly) }

        let width = CVPixelBufferGetWidth(pixelBuffer)
        let height = CVPixelBufferGetHeight(pixelBuffer)
        let bytesPerRow = CVPixelBufferGetBytesPerRow(pixelBuffer)
        guard width > 0, height > 0, let baseAddress = CVPixelBufferGetBaseAddress(pixelBuffer) else {
            return nil
        }

        let pixelFormat = CVPixelBufferGetPixelFormatType(pixelBuffer)
        let stride = max(1, min(width, height) / 160) // fast uniform subsampling
        var sampled = 0
        var foreground = 0
        var minX = width
        var minY = height
        var maxX = 0
        var maxY = 0

        if pixelFormat == kCVPixelFormatType_OneComponent32Float {
            for y in Swift.stride(from: 0, to: height, by: stride) {
                let row = baseAddress.advanced(by: y * bytesPerRow).assumingMemoryBound(to: Float32.self)
                for x in Swift.stride(from: 0, to: width, by: stride) {
                    sampled += 1
                    if row[x] >= 0.5 {
                        foreground += 1
                        if x < minX { minX = x }
                        if y < minY { minY = y }
                        if x > maxX { maxX = x }
                        if y > maxY { maxY = y }
                    }
                }
            }
        } else {
            for y in Swift.stride(from: 0, to: height, by: stride) {
                let row = baseAddress.advanced(by: y * bytesPerRow).assumingMemoryBound(to: UInt8.self)
                for x in Swift.stride(from: 0, to: width, by: stride) {
                    sampled += 1
                    if row[x] >= 128 {
                        foreground += 1
                        if x < minX { minX = x }
                        if y < minY { minY = y }
                        if x > maxX { maxX = x }
                        if y > maxY { maxY = y }
                    }
                }
            }
        }

        guard sampled > 0, foreground > 0, maxX >= minX, maxY >= minY else { return nil }
        let ratio = Double(foreground) / Double(sampled)
        let bbox = CGRect(
            x: CGFloat(minX) / CGFloat(width),
            y: CGFloat(minY) / CGFloat(height),
            width: CGFloat(max(1, maxX - minX + stride)) / CGFloat(width),
            height: CGFloat(max(1, maxY - minY + stride)) / CGFloat(height)
        )
        return (ratio, bbox)
    }

    /// Computes fast subsampled crumb/crust color & luminance statistics over
    /// the segmented foreground so ambiguous labels (e.g. generic "bread")
    /// distinguish pale-crumb artisan sourdough/white bread from whole wheat.
    private static func extractVisualCues(
        cgImage: CGImage,
        maskBuffer: CVPixelBuffer?,
        bboxPixels: CGRect?
    ) -> [String: Double]? {
        let sampleSize = 96
        let colorSpace = CGColorSpaceCreateDeviceRGB()
        var rgba = [UInt8](repeating: 0, count: sampleSize * sampleSize * 4)
        guard let ctx = CGContext(
            data: &rgba,
            width: sampleSize,
            height: sampleSize,
            bitsPerComponent: 8,
            bytesPerRow: sampleSize * 4,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else {
            return nil
        }
        ctx.interpolationQuality = .low
        ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: sampleSize, height: sampleSize))

        let normBox: CGRect
        if let bbox = bboxPixels, cgImage.width > 0, cgImage.height > 0 {
            normBox = CGRect(
                x: bbox.minX / CGFloat(cgImage.width),
                y: bbox.minY / CGFloat(cgImage.height),
                width: bbox.width / CGFloat(cgImage.width),
                height: bbox.height / CGFloat(cgImage.height)
            )
        } else {
            normBox = CGRect(x: 0.15, y: 0.15, width: 0.70, height: 0.70)
        }

        var maskLocked = false
        var maskW = 0
        var maskH = 0
        var maskRowBytes = 0
        var maskBase: UnsafeMutableRawPointer?
        var maskIsFloat = false
        if let maskBuffer {
            CVPixelBufferLockBaseAddress(maskBuffer, .readOnly)
            maskLocked = true
            maskW = CVPixelBufferGetWidth(maskBuffer)
            maskH = CVPixelBufferGetHeight(maskBuffer)
            maskRowBytes = CVPixelBufferGetBytesPerRow(maskBuffer)
            maskBase = CVPixelBufferGetBaseAddress(maskBuffer)
            maskIsFloat = CVPixelBufferGetPixelFormatType(maskBuffer) == kCVPixelFormatType_OneComponent32Float
        }
        defer {
            if maskLocked, let maskBuffer {
                CVPixelBufferUnlockBaseAddress(maskBuffer, .readOnly)
            }
        }

        var totalCount = 0
        var sumLum = 0.0
        var centerCount = 0
        var sumCenterLum = 0.0
        var edgeCount = 0
        var sumEdgeLum = 0.0
        var warmBrownCount = 0
        var paleCrumbCount = 0
        var greenCount = 0

        for py in 0..<sampleSize {
            let ny = (Double(py) + 0.5) / Double(sampleSize)
            if ny < Double(normBox.minY) || ny > Double(normBox.maxY) { continue }
            for px in 0..<sampleSize {
                let nx = (Double(px) + 0.5) / Double(sampleSize)
                if nx < Double(normBox.minX) || nx > Double(normBox.maxX) { continue }

                if let base = maskBase, maskW > 0, maskH > 0 {
                    let mx = min(maskW - 1, max(0, Int(nx * Double(maskW))))
                    let my = min(maskH - 1, max(0, Int(ny * Double(maskH))))
                    let isFg: Bool
                    if maskIsFloat {
                        let row = base.advanced(by: my * maskRowBytes).assumingMemoryBound(to: Float32.self)
                        isFg = row[mx] >= 0.5
                    } else {
                        let row = base.advanced(by: my * maskRowBytes).assumingMemoryBound(to: UInt8.self)
                        isFg = row[mx] >= 128
                    }
                    if !isFg { continue }
                }

                let idx = (py * sampleSize + px) * 4
                let r = Double(rgba[idx]) / 255.0
                let g = Double(rgba[idx + 1]) / 255.0
                let b = Double(rgba[idx + 2]) / 255.0
                let lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
                let maxC = max(r, max(g, b))
                let minC = min(r, min(g, b))
                let sat = maxC > 0.001 ? (maxC - minC) / maxC : 0.0

                totalCount += 1
                sumLum += lum

                if r > g && g > b && lum >= 0.20 && lum <= 0.58 && sat >= 0.14 && sat <= 0.65 {
                    warmBrownCount += 1
                }
                if g > r * 1.08 && g > b * 1.12 && sat >= 0.18 {
                    greenCount += 1
                }

                let relX = (nx - Double(normBox.minX)) / max(0.001, Double(normBox.width))
                let relY = (ny - Double(normBox.minY)) / max(0.001, Double(normBox.height))
                let isInner = relX >= 0.20 && relX <= 0.80 && relY >= 0.20 && relY <= 0.80
                if isInner {
                    centerCount += 1
                    sumCenterLum += lum
                    if lum >= 0.62 && sat <= 0.26 && r >= b - 0.04 {
                        paleCrumbCount += 1
                    }
                } else {
                    edgeCount += 1
                    sumEdgeLum += lum
                }
            }
        }

        guard totalCount >= 24 else { return nil }
        let round3 = { (v: Double) in (v * 1000).rounded() / 1000 }
        let meanLum = sumLum / Double(totalCount)
        let centerLum = centerCount > 0 ? sumCenterLum / Double(centerCount) : meanLum
        let edgeLum = edgeCount > 0 ? sumEdgeLum / Double(edgeCount) : meanLum
        let crustContrast = max(0.0, centerLum - edgeLum)

        return [
            "meanLuminance": round3(meanLum),
            "centerLuminance": round3(centerLum),
            "edgeLuminance": round3(edgeLum),
            "warmBrownRatio": round3(Double(warmBrownCount) / Double(totalCount)),
            "paleCrumbRatio": round3(centerCount > 0 ? Double(paleCrumbCount) / Double(centerCount) : 0.0),
            "greenRatio": round3(Double(greenCount) / Double(totalCount)),
            "crustContrast": round3(crustContrast)
        ]
    }

    /// Maps foreground subject area fraction (0.03..0.90) to one of Mike's 5
    /// visual portion anchors + a transparent fine-tune offset.
    private static func mapSubjectAreaToPortion(_ ratio: Double) -> (String, Int) {
        let clamped = min(max(ratio, 0.03), 0.90)
        if clamped < 0.10 {
            let offset = Int(((clamped - 0.06) / 0.04) * 8.0)
            return ("thumb", min(max(offset, -8), 8))
        }
        if clamped < 0.22 {
            let offset = Int(((clamped - 0.16) / 0.06) * 8.0)
            return ("palm", min(max(offset, -8), 8))
        }
        if clamped < 0.48 {
            let offset = Int(((clamped - 0.36) / 0.12) * 8.0)
            return ("cupped-hand", min(max(offset, -8), 8))
        }
        if clamped < 0.70 {
            let offset = Int(((clamped - 0.59) / 0.11) * 8.0)
            return ("fist", min(max(offset, -8), 8))
        }
        let offset = Int(((clamped - 0.78) / 0.22) * 12.0)
        return ("plate", min(max(offset, -12), 12))
    }

    private static func normalizeImage(_ image: UIImage, maxDimension: CGFloat) -> UIImage {
        let size = image.size
        guard size.width > 0, size.height > 0 else { return image }
        let scale = min(1.0, maxDimension / max(size.width, size.height))
        let target = CGSize(width: max(1, (size.width * scale).rounded()), height: max(1, (size.height * scale).rounded()))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: target, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: target))
        }
    }


    private static func encodePreviewDataURL(from image: UIImage) -> String? {
        guard let jpeg = image.jpegData(compressionQuality: 0.76) else { return nil }
        return "data:image/jpeg;base64,\(jpeg.base64EncodedString())"
    }
}
