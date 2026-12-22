import AVFoundation
import Capacitor
import Foundation
import UIKit
import Vision
import VisionKit

/// Mike — headless native barcode bridge, iOS.
///
/// Mirrors the app-local placement and registration of `MikeHealthPlugin`:
/// this plugin ships inside the APP target and is registered by hand in
/// `MikeBridgeViewController.capacitorDidLoad()` (SceneDelegate.swift).
///
/// Web contract: `src/lib/nativeBarcode.ts`
///   - `startScan()` -> `{ status: "matched", digits, format? }`
///                   | `{ status: "cancelled" | "manual" | "unavailable" }`
///     ("manual": the person tapped Type barcode; the web shows the typed-barcode page.)
///   - `cancelScan()` -> void
/// The Precision frame and VisionKit share one target. The web layer owns
/// permission failures, manual fallback, lookup and confirmation.
///
/// Rules this file keeps, on purpose:
///   * NOTHING IS ASKED FOR UNTIL `startScan()` IS CALLED. No permission
///     prompt, no scanner, no camera session exists at load time.
///   * NO CAMERA IMAGE LEAVES THE DEVICE. Only the decoded digit string is
///     returned. `capturePhoto()` is never called; nothing is logged, written
///     to disk, or uploaded.
///   * FORMAT COMES FROM THE DECODER, NEVER FROM A GUESS. The symbology plus
///     the digit count distinguish EAN-8 from UPC-E and UPC-A from EAN-13.
///     Leading zeros are preserved because the payload is never converted to
///     an integer.
///   * EVERY PATH STOPS AND DISMISSES: a match, Cancel, `cancelScan()`, a
///     second `startScan()`, app backgrounding, scanner unavailability and
///     plugin teardown. One scan is active at a time; a new start cancels the
///     previous one. Every `startScan()` promise resolves exactly once.
@objc(MikeBarcodePlugin)
public final class MikeBarcodePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeBarcodePlugin"
    public let jsName = "MikeBarcode"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "startScan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelScan", returnType: CAPPluginReturnPromise)
    ]

    /// Result of one scan, encoded as the exact JS union in the contract.
    fileprivate enum ScanResult {
        case matched(digits: String, format: String?)
        case cancelled
        case manual
        case unavailable(reason: String? = nil)

        var payload: [String: Any] {
            switch self {
            case .matched(let digits, let format):
                var value: [String: Any] = ["status": "matched", "digits": digits]
                if let format { value["format"] = format }
                return value
            case .cancelled:
                return ["status": "cancelled"]
            case .manual:
                return ["status": "manual"]
            case .unavailable(let reason):
                var value: [String: Any] = ["status": "unavailable"]
                if let reason { value["reason"] = reason }
                return value
            }
        }
    }

    /// Unique id per scan so a late completion from a cancelled scan cannot
    /// resolve the promise of a newer one.
    private var scanID: UInt64 = 0
    private var activeCall: CAPPluginCall?
    /// Closure owning the (iOS 16-only) session. Kept as a plain closure so
    /// this class stays available on the app's iOS 15 deployment target.
    private var stopActiveScan: (() -> Void)?

    // MARK: - Lifecycle

    public override func load() {
        super.load()
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(appDidEnterBackground),
            name: UIApplication.didEnterBackgroundNotification,
            object: nil
        )
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
        // A live preview must never outlive the bridge, even on teardown.
        let stop = stopActiveScan
        if let stop {
            DispatchQueue.main.async { stop() }
        }
    }

    @objc private func appDidEnterBackground() {
        Task { @MainActor [weak self] in
            self?.endActiveScan()
        }
    }

    // MARK: - Plugin methods

    /// Present the platform barcode scanner and resolve with exactly one
    /// `{ status: ... }` value. Nothing is requested before this call.
    @objc func startScan(_ call: CAPPluginCall) {
        Task { @MainActor [weak self] in
            guard let self else { return }

            // A concurrent start replaces (and cancels) any active scan.
            self.endActiveScan()

            guard #available(iOS 16.0, *),
                  DataScannerViewController.isSupported else {
                call.resolve(ScanResult.unavailable().payload)
                return
            }

            self.scanID += 1
            let id = self.scanID
            self.activeCall = call

            let session = MikeBarcodeScannerSession { [weak self] result in
                Task { @MainActor in
                    guard let self, self.scanID == id else { return }
                    self.finishActiveScan(with: result)
                }
            }
            self.stopActiveScan = { session.cancel() }
            session.start(from: self.bridge?.viewController)
        }
    }

    /// Abort an active scan. Resolves its `startScan()` as cancelled and
    /// tears the preview down; safe to call when nothing is active.
    @objc func cancelScan(_ call: CAPPluginCall) {
        Task { @MainActor [weak self] in
            self?.endActiveScan()
            call.resolve()
        }
    }

    // MARK: - Coordination

    /// Cancel and tear down whatever is active, resolving its promise as
    /// cancelled. Used by concurrent starts, explicit cancel, background and
    /// teardown.
    @MainActor
    private func endActiveScan() {
        stopActiveScan?()
        stopActiveScan = nil
        if let call = activeCall {
            activeCall = nil
            call.resolve(ScanResult.cancelled.payload)
        }
    }

    /// Resolve the one active promise with a terminal result.
    @MainActor
    private func finishActiveScan(with result: ScanResult) {
        guard let call = activeCall else { return }
        activeCall = nil
        stopActiveScan = nil
        call.resolve(result.payload)
    }
}

// MARK: - Scanner container

private final class MikeBarcodeScannerContainerViewController: UIViewController {
    var onEscape: (() -> Void)?
    var updateScanRegion: (() -> Void)?
    weak var alignmentHint: UILabel?

    /// Build 158: the container is always opaque. Without a background, any frame where the camera
    /// view is not drawing (starting up, or torn out during dismissal) showed the scrim, scan line,
    /// Flashlight and Type barcode floating transparently over the web page underneath.
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        view.isOpaque = true
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        alignmentHint?.isHidden = view.bounds.height < 440
        updateScanRegion?()
    }

    override func accessibilityPerformEscape() -> Bool {
        onEscape?()
        return true
    }
}

// MARK: - Viewfinder scrim

/// The ONE visual target of the scanner: a black 55% scrim over the whole
/// camera image with a single clear rounded cutout (280 x 150 pt, radius 16).
/// The cutout rect is the same rect handed to `DataScannerViewController
/// .regionOfInterest` (see `cutoutRect(in:)`), so what the user sees as the
/// target is exactly where barcodes are read. Inside the cutout the only mark
/// is a teal scan line sweeping top <-> bottom (static, pulsing line when
/// Reduce Motion is on).
private final class MikeBarcodeScrimView: UIView {
    static let cutoutSize = CGSize(width: 280, height: 150)
    static let cutoutCornerRadius: CGFloat = 16
    static let scrimColor = UIColor.black.withAlphaComponent(0.55)
    /// Mike teal #5CC6CC.
    static let scanLineColor = UIColor(red: 92.0 / 255, green: 198.0 / 255, blue: 204.0 / 255, alpha: 1)
    static let scanLineThickness: CGFloat = 2
    /// The line stops short of the rounded corners and fades out towards both ends.
    static let scanLineInset: CGFloat = 12
    static let sweepDuration: CFTimeInterval = 1.6

    /// Centered 280 x 150 (clamped to the bounds on very small screens).
    static func cutoutRect(in bounds: CGRect) -> CGRect {
        let width = min(cutoutSize.width, 0.78 * bounds.width)
        let height = min(cutoutSize.height, bounds.height)
        return CGRect(
            x: bounds.midX - width / 2,
            y: bounds.midY - height / 2,
            width: width,
            height: height
        )
    }

    private let shape = CAShapeLayer()
    private let corners = CAShapeLayer()
    /// Clips the scan line to the rounded cutout, with the same path that cuts the scrim.
    private let lineClip = CALayer()
    private let lineClipShape = CAShapeLayer()
    private let line = CALayer()
    private let lineCore = CAGradientLayer()
    private var laidOutCutout: CGRect = .zero

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        backgroundColor = .clear
        shape.fillRule = .evenOdd
        shape.fillColor = Self.scrimColor.cgColor
        layer.addSublayer(shape)

        lineClip.masksToBounds = true
        lineClip.mask = lineClipShape
        layer.addSublayer(lineClip)

        let teal = Self.scanLineColor
        let ends: [NSNumber] = [0, 0.16, 0.84, 1]
        lineCore.colors = [teal.withAlphaComponent(0), teal, teal, teal.withAlphaComponent(0)].map(\.cgColor)
        lineCore.locations = ends
        lineCore.startPoint = CGPoint(x: 0, y: 0.5)
        lineCore.endPoint = CGPoint(x: 1, y: 0.5)
        corners.strokeColor = UIColor(red: 1, green: 0.98, blue: 0.95, alpha: 1).cgColor
        corners.fillColor = nil
        corners.lineWidth = 2.5
        corners.lineCap = .round
        layer.addSublayer(corners)
        line.addSublayer(lineCore)
        lineClip.addSublayer(line)

        NotificationCenter.default.addObserver(
            self,
            selector: #selector(restartScanLineAnimation),
            name: UIAccessibility.reduceMotionStatusDidChangeNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(restartScanLineAnimation),
            name: UIApplication.didBecomeActiveNotification,
            object: nil
        )
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    deinit { NotificationCenter.default.removeObserver(self) }

    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        shape.frame = bounds
        let cutout = Self.cutoutRect(in: bounds)
        let path = UIBezierPath(rect: bounds)
        path.append(UIBezierPath(roundedRect: cutout, cornerRadius: Self.cutoutCornerRadius))
        shape.path = path.cgPath

        guard cutout != laidOutCutout else { return }
        laidOutCutout = cutout
        corners.frame = cutout
        // Four short arcs leave the long edges clear for the printed bars.
        let marks = UIBezierPath()
        let radius = Self.cutoutCornerRadius
        for (x, y, start) in [(radius, radius, CGFloat.pi),
                              (cutout.width - radius, radius, 1.5 * CGFloat.pi),
                              (cutout.width - radius, cutout.height - radius, 0),
                              (radius, cutout.height - radius, 0.5 * CGFloat.pi)] {
            let center = CGPoint(x: x, y: y)
            let end = start + CGFloat.pi / 2
            let tail: CGFloat = 13
            marks.move(to: CGPoint(x: x + radius * cos(start) + tail * sin(start),
                                   y: y + radius * sin(start) - tail * cos(start)))
            marks.addArc(withCenter: center, radius: radius, startAngle: start, endAngle: end, clockwise: true)
            marks.addLine(to: CGPoint(x: x + radius * cos(end) - tail * sin(end),
                                      y: y + radius * sin(end) + tail * cos(end)))
        }
        corners.path = marks.cgPath
        lineClip.frame = cutout
        lineClipShape.frame = lineClip.bounds
        lineClipShape.path = UIBezierPath(roundedRect: lineClip.bounds, cornerRadius: Self.cutoutCornerRadius).cgPath
        line.bounds = CGRect(x: 0, y: 0, width: max(0, cutout.width - Self.scanLineInset * 2), height: Self.scanLineThickness)
        lineCore.frame = line.bounds
        restartScanLineAnimation()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window != nil { restartScanLineAnimation() }
    }

    /// (Re)start the line's motion. Core Animation drops running animations
    /// when the app backgrounds, so this is also called on becoming active.
    @objc private func restartScanLineAnimation() {
        line.removeAllAnimations()
        let cutout = laidOutCutout
        guard cutout.height > Self.scanLineInset * 2 else { return }
        let half = Self.scanLineInset

        if UIAccessibility.isReduceMotionEnabled {
            // Static line, centered, 50% opacity, gently pulsing.
            line.position = CGPoint(x: cutout.width / 2, y: cutout.height / 2)
            line.opacity = 0.5
            let pulse = CABasicAnimation(keyPath: "opacity")
            pulse.fromValue = 0.5
            pulse.toValue = 0.2
            pulse.duration = Self.sweepDuration
            pulse.autoreverses = true
            pulse.repeatCount = .infinity
            pulse.timingFunction = CAMediaTimingFunction(controlPoints: 0.65, 0, 0.35, 1)
            line.add(pulse, forKey: "pulse")
            return
        }

        line.opacity = 1
        line.position = CGPoint(x: cutout.width / 2, y: half)
        let sweep = CABasicAnimation(keyPath: "position.y")
        sweep.fromValue = half
        sweep.toValue = cutout.height - half
        sweep.duration = Self.sweepDuration
        sweep.autoreverses = true
        sweep.repeatCount = .infinity
        sweep.timingFunction = CAMediaTimingFunction(controlPoints: 0.65, 0, 0.35, 1)
        line.add(sweep, forKey: "sweep")
    }
}

// MARK: - Torch

/// The scanner's flashlight, switched by the person (Flashlight button). Every AVCaptureDevice call
/// (lockForConfiguration can block while the scanner's capture session reconfigures) runs on a private
/// serial queue, never on the main thread. `stop()` always forces the torch off.
///
/// Fin, 2026-12-20: "whenever I open the barcode scanner and turn the flashlight on, the camera freezes and stops
/// working". Root cause: this class used to lock `AVCaptureDevice.default(for: .video)`, which is the PHYSICAL
/// wide-angle camera. DataScannerViewController does not stream from that device on iPhones with more than one back
/// camera: it runs the back VIRTUAL device (triple, dual wide or dual camera) so it can zoom and switch to the
/// ultra-wide for close-up codes. Switching the torch on a constituent camera underneath a running virtual device
/// stalls the capture stream (Apple developer forums 817977, and 773581 for the ultra-wide case): the preview froze and
/// VisionKit stopped reporting barcodes, with no error to recover from. iPads, with one back camera, never froze.
/// The torch is now switched on the same device the scanner streams from, chosen in the order VisionKit prefers.
private final class MikeTorch {
    private let queue = DispatchQueue(label: "mike.barcode.torch", qos: .userInitiated)

    /// The back cameras DataScannerViewController can stream from, best first: a virtual device when the iPhone has
    /// one, else the single wide-angle camera. Keep this order: it must name the device the scanner is using.
    static let scannerDeviceTypes: [AVCaptureDevice.DeviceType] = [
        .builtInTripleCamera,
        .builtInDualWideCamera,
        .builtInDualCamera,
        .builtInWideAngleCamera
    ]

    static func scannerDevice() -> AVCaptureDevice? {
        for type in scannerDeviceTypes {
            if let device = AVCaptureDevice.default(type, for: .video, position: .back) { return device }
        }
        return nil
    }

    /// Looked up once, on the torch queue, and reused for every switch of this scan.
    private lazy var device: AVCaptureDevice? = MikeTorch.scannerDevice()

    /// True when the scanner's camera has a torch it can switch.
    static var isAvailable: Bool {
        guard let device = scannerDevice() else { return false }
        return device.hasTorch && device.isTorchModeSupported(.on)
    }

    /// Switch the torch; `completion` gets the state the hardware actually reached, on the main queue.
    func set(_ on: Bool, completion: @escaping (Bool) -> Void) {
        queue.async { [self] in
            let reached = apply(on ? .on : .off)
            DispatchQueue.main.async { completion(reached == .on) }
        }
    }

    func stop() {
        queue.async { [self] in _ = apply(.off) }
    }

    private func apply(_ mode: AVCaptureDevice.TorchMode) -> AVCaptureDevice.TorchMode {
        guard let device, device.hasTorch, device.isTorchModeSupported(mode) else { return .off }
        // Already there (a repeated tap, or off at teardown): never lock the camera for nothing.
        guard device.torchMode != mode else { return mode }
        // Too hot or otherwise unavailable: report what the hardware has.
        if mode == .on && !device.isTorchAvailable { return device.torchMode }
        do {
            try device.lockForConfiguration()
            defer { device.unlockForConfiguration() }
            device.torchMode = mode
            return mode
        } catch {
            return device.torchMode
        }
    }
}

// MARK: - iOS 16 scanner session

/// Owns the VisionKit scanner and all of its iOS 16-only types. Isolated to
/// the main actor: every callback, teardown and UI change happens there.
@available(iOS 16.0, *)
@MainActor
private final class MikeBarcodeScannerSession: NSObject, DataScannerViewControllerDelegate {
    private let completion: (MikeBarcodePlugin.ScanResult) -> Void
    private var scanner: DataScannerViewController?
    private var container: MikeBarcodeScannerContainerViewController?
    private var finished = false
    private var starting = false
    private let torch = MikeTorch()
    private var torchOn = false
    /// Bumped on every Flashlight tap; a torch result only counts when it answers the newest tap.
    private var torchRequest: UInt64 = 0
    private weak var torchButton: UIButton?
    private var pendingRead: (value: String, at: Date)?
    /// How long a single valid read waits for a confirming second read before it is accepted.
    static let singleReadConfirmDelay: TimeInterval = 0.12
    private var fallbackWork: DispatchWorkItem?

    /// Covers the camera, the scrim and the tools until the camera delivers a picture, then lifts off them as one.
    private var cover: UIView?
    private var spinner: UIActivityIndicatorView?
    private var cameraObserver: NSObjectProtocol?
    /// The session has started; its first frames reach the screen a moment later.
    static let firstFrameDelay: TimeInterval = 0.12
    /// Never keep the person waiting on a camera that does not report in.
    static let revealFallback: TimeInterval = 1.6
    static let revealDuration: TimeInterval = 0.42

    init(completion: @escaping (MikeBarcodePlugin.ScanResult) -> Void) {
        self.completion = completion
    }

    /// Check platform support and camera permission, then present. The
    /// permission prompt (if any) is only triggered from here — i.e. only
    /// after an explicit `startScan()`.
    func start(from presenter: UIViewController?) {
        guard !starting, !finished else { return }
        starting = true

        guard let presenter else {
            finish(.unavailable())
            return
        }

        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .denied, .restricted:
            finish(.unavailable(reason: "permission_denied"))
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                Task { @MainActor in
                    guard let self, !self.finished else { return }
                    if granted {
                        self.presentIfAvailable(on: presenter)
                    } else {
                        self.finish(.unavailable(reason: "permission_denied"))
                    }
                }
            }
        case .authorized:
            presentIfAvailable(on: presenter)
        @unknown default:
            presentIfAvailable(on: presenter)
        }
    }

    private func presentIfAvailable(on presenter: UIViewController) {
        guard DataScannerViewController.isAvailable else { finish(.unavailable()); return }
        present(on: presenter)
    }

    func cancel() {
        finish(.cancelled)
    }

    // MARK: Presentation

    private func present(on presenter: UIViewController) {
        guard !finished else { return }

        let types: Set<DataScannerViewController.RecognizedDataType> = [
            .barcode(symbologies: [.ean8, .upce, .ean13, .itf14])
        ]
        let scanner = DataScannerViewController(
            recognizedDataTypes: types,
            qualityLevel: .balanced,
            recognizesMultipleItems: true,
            isHighFrameRateTrackingEnabled: true,
            isPinchToZoomEnabled: true,
            isGuidanceEnabled: false,
            // The cutout is the only target mark: no per-barcode highlight box inside it.
            isHighlightingEnabled: false
        )
        scanner.delegate = self
        self.scanner = scanner

        // Dedicated full-screen container with proper containment and edge pins.
        let container = MikeBarcodeScannerContainerViewController()
        container.modalPresentationStyle = .fullScreen
        // The whole opaque scanner fades as one piece, in and out, so no part of its
        // chrome ever travels over the web content on its own.
        container.modalTransitionStyle = .crossDissolve
        container.onEscape = { [weak self] in
            self?.finish(.cancelled)
        }
        container.updateScanRegion = { [weak scanner, weak container] in
            guard let scanner, let container, container.view.bounds.width > 0, container.view.bounds.height > 0 else { return }
            // Capture area == the visible cutout (scanner view is pinned edge to edge).
            scanner.regionOfInterest = MikeBarcodeScrimView.cutoutRect(in: container.view.bounds)
        }

        container.addChild(scanner)
        scanner.view.translatesAutoresizingMaskIntoConstraints = false
        container.view.addSubview(scanner.view)
        NSLayoutConstraint.activate([
            scanner.view.leadingAnchor.constraint(equalTo: container.view.leadingAnchor),
            scanner.view.trailingAnchor.constraint(equalTo: container.view.trailingAnchor),
            scanner.view.topAnchor.constraint(equalTo: container.view.topAnchor),
            scanner.view.bottomAnchor.constraint(equalTo: container.view.bottomAnchor)
        ])
        scanner.didMove(toParent: container)
        addScrim(to: container)
        addToolButtons(to: container)
        // Above the camera and its overlay, below the close button and the title.
        addCover(to: container)
        addCancelButton(to: container)
        self.container = container
        revealWhenCameraRuns()

        presenter.present(container, animated: true) { [weak self] in
            Task { @MainActor in
                guard let self else { return }
                // Cancelled while the presentation was animating: dismiss now.
                if self.finished {
                    container.dismiss(animated: false)
                    if self.container === container { self.container = nil }
                    if self.scanner === scanner { self.scanner = nil }
                    return
                }
                do {
                    if !scanner.isScanning {
                        try scanner.startScanning()
                    }
                } catch {
                    self.finish(.unavailable())
                    return
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + Self.revealFallback) { [weak self] in
                    self?.revealCamera()
                }
                // Camera is running: the Flashlight button can now switch the torch.
                self.torchButton?.isEnabled = true
            }
        }
    }

    // MARK: Reveal

    /// Build 168: the overlay used to stand over a black screen for about a second before the camera popped in
    /// under it. Now the scanner opens dark with only Close and the title; camera, scrim, scan line and tools
    /// then appear together. The cover sits over the camera view rather than hiding it, so VisionKit always
    /// sees a visible view.
    private func addCover(to container: UIViewController) {
        let cover = UIView()
        cover.backgroundColor = .black
        cover.translatesAutoresizingMaskIntoConstraints = false
        let spinner = UIActivityIndicatorView(style: .medium)
        spinner.color = Self.chromeInk
        spinner.alpha = 0
        spinner.translatesAutoresizingMaskIntoConstraints = false
        cover.addSubview(spinner)
        container.view.addSubview(cover)
        NSLayoutConstraint.activate([
            cover.leadingAnchor.constraint(equalTo: container.view.leadingAnchor),
            cover.trailingAnchor.constraint(equalTo: container.view.trailingAnchor),
            cover.topAnchor.constraint(equalTo: container.view.topAnchor),
            cover.bottomAnchor.constraint(equalTo: container.view.bottomAnchor),
            spinner.centerXAnchor.constraint(equalTo: cover.centerXAnchor),
            spinner.centerYAnchor.constraint(equalTo: cover.centerYAnchor)
        ])
        spinner.startAnimating()
        // Only a slow camera gets a spinner; a quick one goes straight to the picture.
        UIViewPropertyAnimator(duration: 0.3, controlPoint1: CGPoint(x: 0.65, y: 0),
            controlPoint2: CGPoint(x: 0.35, y: 1)) { spinner.alpha = 0.7 }.startAnimation(afterDelay: 0.45)
        self.cover = cover
        self.spinner = spinner
    }

    /// VisionKit has no "preview is live" callback; its capture session does post the standard notification.
    private func revealWhenCameraRuns() {
        cameraObserver = NotificationCenter.default.addObserver(
            forName: .AVCaptureSessionDidStartRunning, object: nil, queue: .main
        ) { [weak self] _ in
            DispatchQueue.main.asyncAfter(deadline: .now() + Self.firstFrameDelay) { [weak self] in
                self?.revealCamera()
            }
        }
    }

    private func stopWaitingForCamera() {
        if let cameraObserver { NotificationCenter.default.removeObserver(cameraObserver) }
        cameraObserver = nil
    }

    private func revealCamera() {
        stopWaitingForCamera()
        guard !finished, let cover else { return }
        self.cover = nil
        spinner?.stopAnimating()
        spinner = nil
        // Mike's S-curve: cubic-bezier(0.65, 0, 0.35, 1).
        let fade = UIViewPropertyAnimator(
            duration: Self.revealDuration,
            controlPoint1: CGPoint(x: 0.65, y: 0), controlPoint2: CGPoint(x: 0.35, y: 1)
        ) { cover.alpha = 0 }
        fade.addCompletion { _ in cover.removeFromSuperview() }
        fade.startAnimation()
    }

    /// New UI chrome (2026-12-17): the scanner is always dark, so its controls use the warm frosted
    /// capsule of the + log menu (#2B2923 at 84%, hairline #F3EEE7 at 12%) with warm off-white ink,
    /// in light and dark alike. Replaces the white systemBackground close and the cool white-16% tools.
    static let chromeFill = UIColor(red: 43.0 / 255, green: 41.0 / 255, blue: 35.0 / 255, alpha: 0.84)
    static let chromeEdge = UIColor(red: 243.0 / 255, green: 238.0 / 255, blue: 231.0 / 255, alpha: 0.12)
    static let chromeInk = UIColor(red: 243.0 / 255, green: 238.0 / 255, blue: 231.0 / 255, alpha: 1)
    /// Warm off-white "on" pill (#F2EFEA) with near-black ink (#151412), as the dock pill and hero buttons.
    static let chromeOn = UIColor(red: 242.0 / 255, green: 239.0 / 255, blue: 234.0 / 255, alpha: 1)
    static let chromeOnInk = UIColor(red: 21.0 / 255, green: 20.0 / 255, blue: 18.0 / 255, alpha: 1)

    /// A round SF Symbol X close at the top left with "Scan barcode" centred beside it, like the
    /// refreshed sheets (Custom food, Log food): 40 pt round control inside a 44 pt tap target.
    private func addCancelButton(to container: UIViewController) {
        var config = UIButton.Configuration.plain()
        let symbol = UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold)
        config.image = UIImage(systemName: "xmark", withConfiguration: symbol)
        config.baseForegroundColor = Self.chromeInk
        config.background.backgroundColor = Self.chromeFill
        config.background.strokeColor = Self.chromeEdge
        config.background.strokeWidth = 1
        config.background.cornerRadius = 20
        config.background.backgroundInsets = NSDirectionalEdgeInsets(top: 2, leading: 2, bottom: 2, trailing: 2)
        let button = UIButton(configuration: config)
        button.accessibilityLabel = "Close barcode scanner"
        Self.addPressFeedback(to: button)
        button.translatesAutoresizingMaskIntoConstraints = false
        button.addTarget(self, action: #selector(cancelTapped), for: .touchUpInside)

        container.view.addSubview(button)
        NSLayoutConstraint.activate([
            button.topAnchor.constraint(equalTo: container.view.safeAreaLayoutGuide.topAnchor, constant: 12),
            button.leadingAnchor.constraint(equalTo: container.view.safeAreaLayoutGuide.leadingAnchor, constant: 14),
            button.widthAnchor.constraint(equalToConstant: 44),
            button.heightAnchor.constraint(equalToConstant: 44)
        ])

        let title = UILabel()
        title.text = "Scan barcode"
        title.font = UIFont.systemFont(ofSize: 17, weight: .semibold)
        title.textColor = Self.chromeInk
        title.accessibilityTraits.insert(.header)
        title.translatesAutoresizingMaskIntoConstraints = false
        container.view.addSubview(title)
        NSLayoutConstraint.activate([
            title.centerXAnchor.constraint(equalTo: container.view.centerXAnchor),
            title.centerYAnchor.constraint(equalTo: button.centerYAnchor)
        ])
    }

    @objc private func cancelTapped() {
        finish(.cancelled)
    }

    /// Flashlight and Type barcode, side by side under the cutout: quiet translucent capsules with an SF Symbol
    /// beside a short label, a light haptic and a press scale on touch. Flashlight only shows when the camera has a torch.
    private func addToolButtons(to container: MikeBarcodeScannerContainerViewController) {
        let stack = UIStackView()
        stack.axis = .horizontal
        stack.spacing = 10
        stack.alignment = .center
        stack.distribution = .fillEqually
        stack.translatesAutoresizingMaskIntoConstraints = false

        if MikeTorch.isAvailable {
            let flashlight = Self.toolButton(symbol: "flashlight.off.fill", title: "Flashlight")
            flashlight.accessibilityLabel = "Turn flashlight on"
            flashlight.accessibilityTraits.insert(.button)
            // Enabled once the camera is running (see present).
            flashlight.isEnabled = false
            flashlight.addTarget(self, action: #selector(torchTapped), for: .touchUpInside)
            Self.addPressFeedback(to: flashlight)
            stack.addArrangedSubview(flashlight)
            torchButton = flashlight
        }

        let manual = Self.toolButton(symbol: "keyboard", title: "Type barcode")
        manual.accessibilityLabel = "Type barcode"
        manual.addTarget(self, action: #selector(manualTapped), for: .touchUpInside)
        Self.addPressFeedback(to: manual)
        stack.addArrangedSubview(manual)

        let hint = UILabel()
        hint.text = "Fit the barcode inside the frame."
        hint.font = .systemFont(ofSize: 14, weight: .medium)
        hint.textColor = Self.chromeInk
        hint.shadowColor = UIColor.black.withAlphaComponent(0.6)
        hint.shadowOffset = CGSize(width: 0, height: 1)
        hint.textAlignment = .center
        hint.adjustsFontSizeToFitWidth = true
        hint.minimumScaleFactor = 0.8
        hint.translatesAutoresizingMaskIntoConstraints = false
        container.view.addSubview(hint)
        container.view.addSubview(stack)
        let halfHeight = MikeBarcodeScrimView.cutoutSize.height / 2
        let guide = container.view.safeAreaLayoutGuide
        let preferredTop = stack.topAnchor.constraint(equalTo: container.view.centerYAnchor, constant: halfHeight + 28)
        preferredTop.priority = .defaultHigh
        NSLayoutConstraint.activate([
            hint.centerXAnchor.constraint(equalTo: container.view.centerXAnchor),
            hint.widthAnchor.constraint(lessThanOrEqualTo: guide.widthAnchor, constant: -28),
            hint.bottomAnchor.constraint(equalTo: container.view.centerYAnchor, constant: -halfHeight - 24),
            stack.centerXAnchor.constraint(equalTo: container.view.centerXAnchor),
            preferredTop,
            stack.bottomAnchor.constraint(lessThanOrEqualTo: guide.bottomAnchor, constant: -4),
            stack.widthAnchor.constraint(equalToConstant: stack.arrangedSubviews.count > 1 ? 290 : 140)
        ])
        // Short landscape displays already have a title above the frame.
        container.alignmentHint = hint
    }

    private static func toolButton(symbol: String, title: String) -> UIButton {
        var config = UIButton.Configuration.plain()
        config.image = UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 19, weight: .semibold))
        config.imagePlacement = .leading
        config.imagePadding = 6
        var label = AttributedString(title)
        label.font = UIFont.systemFont(ofSize: 13, weight: .semibold)
        config.attributedTitle = label
        config.baseForegroundColor = Self.chromeInk
        config.background.backgroundColor = Self.chromeFill
        config.background.strokeColor = Self.chromeEdge
        config.background.strokeWidth = 1
        config.background.cornerRadius = 25
        config.contentInsets = NSDirectionalEdgeInsets(top: 10, leading: 8, bottom: 10, trailing: 8)
        let button = UIButton(configuration: config)
        button.heightAnchor.constraint(greaterThanOrEqualToConstant: 50).isActive = true
        return button
    }

    private static func addPressFeedback(to button: UIButton) {
        func press(_ action: UIAction, _ down: Bool) {
            guard let view = action.sender as? UIView else { return }
            let animator = UIViewPropertyAnimator(duration: down ? 0.12 : 0.2,
                controlPoint1: CGPoint(x: 0.65, y: 0), controlPoint2: CGPoint(x: 0.35, y: 1)) {
                view.alpha = down ? 0.78 : 1
                view.transform = down && !UIAccessibility.isReduceMotionEnabled
                    ? CGAffineTransform(scaleX: 0.96, y: 0.96) : .identity
            }
            animator.startAnimation()
        }
        button.addAction(UIAction { press($0, true) }, for: .touchDown)
        let release = UIAction { press($0, false) }
        button.addAction(release, for: .touchUpInside)
        button.addAction(release, for: .touchUpOutside)
        button.addAction(release, for: .touchCancel)
    }

    /// The button answers at once with the state the person asked for; the switch itself runs on the torch queue.
    /// Taps queue in order there, and only the newest one's result can correct the button, so quick double taps
    /// never leave the icon and the hardware disagreeing.
    @objc private func torchTapped() {
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        torchRequest &+= 1
        let request = torchRequest
        let wanted = !torchOn
        torchOn = wanted
        renderTorch(on: wanted)
        torch.set(wanted) { [weak self] reached in
            guard let self, !self.finished, self.torchRequest == request else { return }
            if reached != wanted {
                self.torchOn = reached
                self.renderTorch(on: reached)
            }
            self.keepScanning()
        }
    }

    private func renderTorch(on: Bool) {
        guard let button = torchButton else { return }
        var config = button.configuration
        config?.image = UIImage(
            systemName: on ? "flashlight.on.fill" : "flashlight.off.fill",
            withConfiguration: UIImage.SymbolConfiguration(pointSize: 19, weight: .semibold)
        )
        config?.baseForegroundColor = on ? Self.chromeOnInk : Self.chromeInk
        config?.background.backgroundColor = on ? Self.chromeOn : Self.chromeFill
        config?.background.strokeColor = on ? UIColor.clear : Self.chromeEdge
        let dissolve = CATransition()
        dissolve.type = .fade
        dissolve.duration = 0.18
        dissolve.timingFunction = CAMediaTimingFunction(controlPoints: 0.65, 0, 0.35, 1)
        button.layer.add(dissolve, forKey: "torch")
        button.configuration = config
        button.accessibilityLabel = on ? "Turn flashlight off" : "Turn flashlight on"
    }

    /// Detection must outlive a torch switch: if the scanner stopped while the camera reconfigured, start it again.
    private func keepScanning() {
        guard !finished, let scanner, !scanner.isScanning else { return }
        try? scanner.startScanning()
    }

    @objc private func manualTapped() {
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        finish(.manual)
    }

    /// Full-bleed scrim with the single clear cutout; sits above the camera and
    /// below the close button so it stays fully legible and tappable.
    private func addScrim(to container: UIViewController) {
        let scrim = MikeBarcodeScrimView()
        scrim.translatesAutoresizingMaskIntoConstraints = false
        container.view.addSubview(scrim)
        NSLayoutConstraint.activate([
            scrim.leadingAnchor.constraint(equalTo: container.view.leadingAnchor),
            scrim.trailingAnchor.constraint(equalTo: container.view.trailingAnchor),
            scrim.topAnchor.constraint(equalTo: container.view.topAnchor),
            scrim.bottomAnchor.constraint(equalTo: container.view.bottomAnchor)
        ])
    }

    // MARK: DataScannerViewControllerDelegate

    func dataScanner(_ dataScanner: DataScannerViewController,
                     didAdd addedItems: [RecognizedItem],
                     allItems: [RecognizedItem]) {
        for item in addedItems {
            guard case .barcode(let barcode) = item,
                  let payload = barcode.payloadStringValue,
                  let match = Self.decode(payload: payload, symbology: barcode.observation.symbology)
            else { continue }
            accept(match)
            return
        }
    }

    func dataScanner(_ dataScanner: DataScannerViewController,
                     didUpdate updatedItems: [RecognizedItem],
                     allItems: [RecognizedItem]) {
        for item in updatedItems {
            guard case .barcode(let barcode) = item, let payload = barcode.payloadStringValue,
                  let match = Self.decode(payload: payload, symbology: barcode.observation.symbology) else { continue }
            accept(match)
            return
        }
    }

    private func accept(_ match: (digits: String, format: String?)) {
        guard Self.hasValidCheckDigit(match.digits, format: match.format) else { return }
        let now = Date()
        if let pendingRead, pendingRead.value == match.digits, now.timeIntervalSince(pendingRead.at) <= 0.6 {
            fallbackWork?.cancel()
            finish(.matched(digits: match.digits, format: match.format))
            return
        }
        pendingRead = (match.digits, now)
        fallbackWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self, !self.finished, self.pendingRead?.value == match.digits else { return }
            self.finish(.matched(digits: match.digits, format: match.format))
        }
        fallbackWork = work
        // A second identical read (high-frame-rate tracking sends one within a frame or two) answers at once; a
        // lone read with a valid GS1 check digit is accepted after this short wait (was 0.25 s).
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.singleReadConfirmDelay, execute: work)
    }

    private static func hasValidCheckDigit(_ digits: String, format: String?) -> Bool {
        if format == "upc_e" {
            guard digits.count == 8, let expanded = expandUpce(digits) else { return false }
            return hasGs1Check(expanded)
        }
        let expected = format == "ean8" ? 8 : format == "upc12" ? 12 : format == "ean13" ? 13 : format == "gtin14" ? 14 : 0
        return digits.count == expected && hasGs1Check(digits)
    }

    private static func hasGs1Check(_ digits: String) -> Bool {
        guard digits.count > 1, let check = digits.last?.wholeNumberValue else { return false }
        let sum = digits.dropLast().reversed().enumerated().reduce(0) { total, item in
            total + (item.element.wholeNumberValue ?? 0) * (item.offset.isMultiple(of: 2) ? 3 : 1)
        }
        return (10 - sum % 10) % 10 == check
    }

    private static func expandUpce(_ code: String) -> String? {
        let d = Array(code).compactMap(\.wholeNumberValue)
        guard d.count == 8, d[0] == 0 || d[0] == 1 else { return nil }
        let body: [Int]
        switch d[6] {
        case 0...2: body = [d[1], d[2], d[6], 0, 0, 0, 0, d[3], d[4], d[5]]
        case 3: body = [d[1], d[2], d[3], 0, 0, 0, 0, 0, d[4], d[5]]
        case 4: body = [d[1], d[2], d[3], d[4], 0, 0, 0, 0, 0, d[5]]
        default: body = [d[1], d[2], d[3], d[4], d[5], 0, 0, 0, 0, d[6]]
        }
        return String(d[0]) + body.map(String.init).joined() + String(d[7])
    }

    func dataScanner(_ dataScanner: DataScannerViewController,
                     becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable) {
        finish(.unavailable())
    }

    // MARK: Decoding

    /// The declared symbology decides the format; the digit count disambiguates
    /// UPC-A (12) from EAN-13 (13). ASCII filtering drops whitespace or dashes
    /// but never drops a leading zero.
    private static func decode(payload: String,
                               symbology: VNBarcodeSymbology) -> (digits: String, format: String?)? {
        let digits = payload.filter { $0 >= "0" && $0 <= "9" }
        guard !digits.isEmpty else { return nil }

        let format: String?
        switch symbology {
        case .ean8:
            format = digits.count == 8 ? "ean8" : nil
        case .upce:
            format = digits.count == 8 ? "upc_e" : nil
        case .itf14:
            format = digits.count == 14 ? "gtin14" : nil
        case .ean13:
            switch digits.count {
            case 12: format = "upc12"
            case 13: format = "ean13"
            default: format = nil
            }
        default:
            format = nil
        }
        guard format != nil else { return nil }
        return (digits, format)
    }

    // MARK: Teardown — every path stops scanning and dismisses.

    private func finish(_ result: MikeBarcodePlugin.ScanResult) {
        guard !finished else { return }
        finished = true
        fallbackWork?.cancel()
        stopWaitingForCamera()
        torch.stop()

        let detach: () -> Void = { [scanner] in
            guard let scanner else { return }
            scanner.willMove(toParent: nil)
            scanner.view.removeFromSuperview()
            scanner.removeFromParent()
        }
        if let scanner {
            if scanner.isScanning { scanner.stopScanning() }
            scanner.delegate = nil
        }
        // The camera view stays inside the opaque container until the fade-out has finished
        // (build 158: tearing it out first left the chrome see-through over the results).
        if let container, container.presentingViewController != nil {
            container.dismiss(animated: true, completion: detach)
        } else {
            detach()
        }
        // If presentation was still animating, its completion dismisses.
        self.container = nil
        self.scanner = nil

        completion(result)
    }
}
