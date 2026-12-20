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
        let camera = MikePlateCameraViewController { [weak self] outcome in
            Task { @MainActor in
                guard let self, self.sessionID == id else { return }
                self.handlePickerOutcome(outcome, source: "camera")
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
    private func handlePickerOutcome(_ outcome: MikeFoodVisionPickerOutcome, source: String) {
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
                    call.resolve(payload)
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

/// The photo-log camera: a live 3:4 preview with a square plate frame (four
/// corner brackets, the outside dimmed, "Frame your plate" above). The shot is
/// cropped to the frame before Apple Vision or the upload sees it, so other
/// plates, drinks and table clutter stay out of the estimate.
///
/// Keep `frameFraction` in step with FRAME_FRACTION in src/lib/plateFrame.ts:
/// the frame spans that share of the preview's width, which is the photo's
/// short edge, so a camera shot and a library photo framed by default are cut
/// the same way.
@MainActor
private final class MikePlateCameraViewController: UIViewController, AVCapturePhotoCaptureDelegate {
    static let frameFraction: CGFloat = 0.88

    private let completion: (MikeFoodVisionPickerOutcome) -> Void
    private var finished = false
    private var capturing = false
    private let session = AVCaptureSession()
    private let photoOutput = AVCapturePhotoOutput()
    private let sessionQueue = DispatchQueue(label: "app.mike.plate-camera", qos: .userInitiated)
    private let preview = MikeCameraPreviewView()
    private let guide = MikePlateGuideView()
    private let titleLabel = UILabel()
    private let closeButton = UIButton(type: .system)
    private let shutter = UIButton(type: .custom)
    private let shutterDisc = UIView()
    private let flash = UIView()

    init(completion: @escaping (MikeFoodVisionPickerOutcome) -> Void) {
        self.completion = completion
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
        // One opaque piece fades in and out, like the barcode scanner.
        modalTransitionStyle = .crossDissolve
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portrait }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        preview.videoPreviewLayer.session = session
        // Aspect fit: the preview shows the whole photo, so the frame maps 1:1 onto the shot.
        preview.videoPreviewLayer.videoGravity = .resizeAspect
        view.addSubview(preview)
        view.addSubview(guide)

        titleLabel.text = "Frame your plate"
        titleLabel.font = UIFont.systemFont(ofSize: 17, weight: .semibold)
        titleLabel.textColor = Self.chromeInk
        titleLabel.textAlignment = .center
        titleLabel.accessibilityTraits.insert(.header)
        view.addSubview(titleLabel)

        var close = UIButton.Configuration.plain()
        close.image = UIImage(systemName: "xmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold))
        close.baseForegroundColor = Self.chromeInk
        close.background.backgroundColor = Self.chromeFill
        close.background.strokeColor = Self.chromeEdge
        close.background.strokeWidth = 1
        close.background.cornerRadius = 20
        close.background.backgroundInsets = NSDirectionalEdgeInsets(top: 2, leading: 2, bottom: 2, trailing: 2)
        closeButton.configuration = close
        closeButton.accessibilityLabel = "Close camera"
        closeButton.addTarget(self, action: #selector(closeTapped), for: .touchUpInside)
        view.addSubview(closeButton)

        shutter.accessibilityLabel = "Take photo"
        shutter.layer.borderColor = UIColor.white.cgColor
        shutter.layer.borderWidth = 4
        shutterDisc.backgroundColor = .white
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

        guide.alpha = 0
        configureSession()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let bounds = view.bounds
        let safe = view.safeAreaInsets
        let topBar: CGFloat = 60
        let bottomBar: CGFloat = 132
        // The 3:4 photo area, as wide as the screen when it fits between the bars.
        let available = CGRect(x: 0, y: safe.top + topBar, width: bounds.width, height: max(1, bounds.height - safe.top - topBar - safe.bottom - bottomBar))
        let width = min(available.width, available.height * 3 / 4)
        let height = width * 4 / 3
        preview.frame = CGRect(x: available.midX - width / 2, y: available.midY - height / 2, width: width, height: height)
        guide.frame = preview.frame
        let side = width * Self.frameFraction
        guide.frameRect = CGRect(x: (width - side) / 2, y: (height - side) / 2, width: side, height: side)

        closeButton.frame = CGRect(x: safe.left + 14, y: safe.top + 8, width: 44, height: 44)
        titleLabel.frame = CGRect(x: 72, y: safe.top + 8, width: bounds.width - 144, height: 44)

        let shutterSide: CGFloat = 76
        shutter.bounds = CGRect(x: 0, y: 0, width: shutterSide, height: shutterSide)
        shutter.center = CGPoint(x: bounds.midX, y: bounds.height - safe.bottom - bottomBar / 2)
        shutter.layer.cornerRadius = shutterSide / 2
        shutterDisc.bounds = CGRect(x: 0, y: 0, width: shutterSide - 16, height: shutterSide - 16)
        shutterDisc.center = CGPoint(x: shutterSide / 2, y: shutterSide / 2)
        shutterDisc.layer.cornerRadius = (shutterSide - 16) / 2
        flash.frame = preview.frame
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // The frame settles in: a slight scale for the brackets, opacity only under Reduce Motion.
        let reduce = UIAccessibility.isReduceMotionEnabled
        if !reduce { guide.transform = CGAffineTransform(scaleX: 1.03, y: 1.03) }
        UIView.animate(withDuration: reduce ? 0.16 : 0.32, delay: 0.04, usingSpringWithDamping: 1, initialSpringVelocity: 0, options: [.allowUserInteraction]) {
            self.guide.alpha = 1
            self.guide.transform = .identity
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        let session = self.session
        sessionQueue.async { if session.isRunning { session.stopRunning() } }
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
                Task { @MainActor in self?.finish(.failed("Camera unavailable. Choose a meal photo from your library.")) }
                return
            }
            session.addInput(input)
            session.addOutput(output)
            session.commitConfiguration()
            session.startRunning()
            Task { @MainActor in self?.shutter.isEnabled = true }
        }
    }

    // MARK: Capture

    @objc private func shutterDown() {
        UIView.animate(withDuration: 0.12, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
            self.shutterDisc.transform = CGAffineTransform(scaleX: 0.9, y: 0.9)
        }
    }

    @objc private func shutterUp() {
        UIView.animate(withDuration: 0.28, delay: 0, usingSpringWithDamping: 0.7, initialSpringVelocity: 0, options: [.allowUserInteraction]) {
            self.shutterDisc.transform = .identity
        }
    }

    @objc private func takePhoto() {
        shutterUp()
        guard !capturing, !finished else { return }
        capturing = true
        shutter.isEnabled = false
        closeButton.isEnabled = false
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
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

    nonisolated func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
        let data = error == nil ? photo.fileDataRepresentation() : nil
        Task { @MainActor [weak self] in self?.captured(data) }
    }

    private func captured(_ data: Data?) {
        guard let data, let image = UIImage(data: data) else {
            finish(.failed("No photo was captured."))
            return
        }
        let fraction = frameShare(of: image.size)
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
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
        finish(.cancelled)
    }

    private func finish(_ outcome: MikeFoodVisionPickerOutcome) {
        guard !finished else { return }
        finished = true
        let session = self.session
        sessionQueue.async { if session.isRunning { session.stopRunning() } }
        let completion = self.completion
        if presentingViewController != nil {
            dismiss(animated: true) { completion(outcome) }
        } else {
            completion(outcome)
        }
    }

    /// Warm frosted chrome shared with the barcode scanner.
    static let chromeFill = UIColor(red: 43.0 / 255, green: 41.0 / 255, blue: 35.0 / 255, alpha: 0.84)
    static let chromeEdge = UIColor(red: 243.0 / 255, green: 238.0 / 255, blue: 231.0 / 255, alpha: 0.12)
    static let chromeInk = UIColor(red: 243.0 / 255, green: 238.0 / 255, blue: 231.0 / 255, alpha: 1)
}

/// A view whose layer is the camera preview.
private final class MikeCameraPreviewView: UIView {
    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
    var videoPreviewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
}

/// The square plate frame: everything outside it dimmed, four crisp corner brackets on it.
private final class MikePlateGuideView: UIView {
    var frameRect: CGRect = .zero { didSet { setNeedsLayout() } }
    private let dim = CAShapeLayer()
    private let corners = CAShapeLayer()

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        dim.fillRule = .evenOdd
        dim.fillColor = UIColor(red: 8.0 / 255, green: 10.0 / 255, blue: 12.0 / 255, alpha: 0.5).cgColor
        corners.fillColor = UIColor.clear.cgColor
        corners.strokeColor = UIColor.white.cgColor
        corners.lineWidth = 3
        corners.lineCap = .round
        corners.lineJoin = .round
        corners.shadowColor = UIColor.black.cgColor
        corners.shadowOpacity = 0.45
        corners.shadowRadius = 1.5
        corners.shadowOffset = CGSize(width: 0, height: 1)
        layer.addSublayer(dim)
        layer.addSublayer(corners)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let outside = UIBezierPath(rect: bounds)
        outside.append(UIBezierPath(roundedRect: frameRect, cornerRadius: 6))
        dim.frame = bounds
        dim.path = outside.cgPath
        corners.frame = bounds
        corners.path = Self.brackets(around: frameRect).cgPath
        CATransaction.commit()
    }

    /// Four L-shaped brackets with rounded outer corners, drawn just outside the frame's edges.
    static func brackets(around rect: CGRect) -> UIBezierPath {
        let r = rect.insetBy(dx: -1, dy: -1)
        let arm = min(34, max(20, r.width * 0.11))
        let radius: CGFloat = 10
        let path = UIBezierPath()
        path.move(to: CGPoint(x: r.minX, y: r.minY + arm))
        path.addLine(to: CGPoint(x: r.minX, y: r.minY + radius))
        path.addArc(withCenter: CGPoint(x: r.minX + radius, y: r.minY + radius), radius: radius, startAngle: .pi, endAngle: 1.5 * .pi, clockwise: true)
        path.addLine(to: CGPoint(x: r.minX + arm, y: r.minY))
        path.move(to: CGPoint(x: r.maxX - arm, y: r.minY))
        path.addLine(to: CGPoint(x: r.maxX - radius, y: r.minY))
        path.addArc(withCenter: CGPoint(x: r.maxX - radius, y: r.minY + radius), radius: radius, startAngle: 1.5 * .pi, endAngle: 2 * .pi, clockwise: true)
        path.addLine(to: CGPoint(x: r.maxX, y: r.minY + arm))
        path.move(to: CGPoint(x: r.maxX, y: r.maxY - arm))
        path.addLine(to: CGPoint(x: r.maxX, y: r.maxY - radius))
        path.addArc(withCenter: CGPoint(x: r.maxX - radius, y: r.maxY - radius), radius: radius, startAngle: 0, endAngle: 0.5 * .pi, clockwise: true)
        path.addLine(to: CGPoint(x: r.maxX - arm, y: r.maxY))
        path.move(to: CGPoint(x: r.minX + arm, y: r.maxY))
        path.addLine(to: CGPoint(x: r.minX + radius, y: r.maxY))
        path.addArc(withCenter: CGPoint(x: r.minX + radius, y: r.maxY - radius), radius: radius, startAngle: 0.5 * .pi, endAngle: .pi, clockwise: true)
        path.addLine(to: CGPoint(x: r.minX, y: r.maxY - arm))
        return path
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
