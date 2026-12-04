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
///                   | `{ status: "cancelled" | "unavailable" }`
///   - `cancelScan()` -> void
/// Design: Figma EZYeeAQZ3xFsG8owT7WDih (camera 122:3017); viewfinder is now a single
/// dark scrim with one clear cutout (MikeBarcodeScrimView). All titles,
/// permission failures, manual fallback and confirmation stay in the web
/// overlay; this file only owns the live platform preview and its Cancel.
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
        case unavailable(reason: String? = nil)

        var payload: [String: Any] {
            switch self {
            case .matched(let digits, let format):
                var value: [String: Any] = ["status": "matched", "digits": digits]
                if let format { value["format"] = format }
                return value
            case .cancelled:
                return ["status": "cancelled"]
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

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        updateScanRegion?()
    }

    override func accessibilityPerformEscape() -> Bool {
        onEscape?()
        return true
    }
}

// MARK: - Viewfinder scrim

/// The ONE visual target of the scanner: a semi-transparent dark scrim over the
/// whole camera image with a single clear rounded square cut out of it. The
/// cutout rect is the same rect handed to `DataScannerViewController
/// .regionOfInterest` (see `cutoutRect(in:)`), so what the user sees as the
/// target is exactly where barcodes are read. Nothing is drawn inside the
/// cutout: no border, brackets or inner square.
private final class MikeBarcodeScrimView: UIView {
    static let cutoutCornerRadius: CGFloat = 20
    /// Dark Stone & Tide scanner ground (#131F24) at 62% — dims, never hides.
    static let scrimColor = UIColor(red: 19.0 / 255, green: 31.0 / 255, blue: 36.0 / 255, alpha: 0.62)

    /// Centered square, ~62% of the width (capped by height on short screens).
    static func cutoutRect(in bounds: CGRect) -> CGRect {
        let side = min(bounds.width * 0.62, bounds.height * 0.4)
        return CGRect(
            x: bounds.midX - side / 2,
            y: bounds.midY - side / 2,
            width: side,
            height: side
        )
    }

    private let shape = CAShapeLayer()

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        backgroundColor = .clear
        shape.fillRule = .evenOdd
        shape.fillColor = Self.scrimColor.cgColor
        layer.addSublayer(shape)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func layoutSubviews() {
        super.layoutSubviews()
        shape.frame = bounds
        let path = UIBezierPath(rect: bounds)
        path.append(UIBezierPath(
            roundedRect: Self.cutoutRect(in: bounds),
            cornerRadius: Self.cutoutCornerRadius
        ))
        shape.path = path.cgPath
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
    private var torchEnabled = false
    private var pendingRead: (value: String, at: Date)?
    private var fallbackWork: DispatchWorkItem?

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
            isGuidanceEnabled: true,
            // The cutout is the only target mark: no per-barcode highlight box inside it.
            isHighlightingEnabled: false
        )
        scanner.delegate = self
        self.scanner = scanner

        // Dedicated full-screen container with proper containment and edge pins.
        let container = MikeBarcodeScannerContainerViewController()
        container.modalPresentationStyle = .fullScreen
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
        addTorchButton(to: container)

        addCancelButton(to: container)
        self.container = container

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
                }
            }
        }
    }

    /// A circular SF Symbol X close button matching Mike's unified close icon.
    private func addCancelButton(to container: UIViewController) {
        var config = UIButton.Configuration.plain()
        let symbol = UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold)
        config.image = UIImage(systemName: "xmark", withConfiguration: symbol)
        config.baseForegroundColor = .label
        config.background.backgroundColor = UIColor.systemBackground.withAlphaComponent(0.78)
        config.background.cornerRadius = 22
        let button = UIButton(configuration: config)
        button.accessibilityLabel = "Close barcode scanner"
        button.translatesAutoresizingMaskIntoConstraints = false
        button.addTarget(self, action: #selector(cancelTapped), for: .touchUpInside)

        container.view.addSubview(button)
        NSLayoutConstraint.activate([
            button.topAnchor.constraint(equalTo: container.view.safeAreaLayoutGuide.topAnchor, constant: 12),
            button.trailingAnchor.constraint(equalTo: container.view.safeAreaLayoutGuide.trailingAnchor, constant: -16),
            button.widthAnchor.constraint(equalToConstant: 44),
            button.heightAnchor.constraint(equalToConstant: 44)
        ])
    }

    @objc private func cancelTapped() {
        finish(.cancelled)
    }

    /// Full-bleed scrim with the single clear cutout; sits above the camera and
    /// below the torch and close buttons so both stay fully legible and tappable.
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

    private func addTorchButton(to container: UIViewController) {
        guard AVCaptureDevice.default(for: .video)?.hasTorch == true else { return }
        var config = UIButton.Configuration.filled()
        config.image = UIImage(systemName: "flashlight.off.fill")
        config.cornerStyle = .capsule
        let button = UIButton(configuration: config)
        button.translatesAutoresizingMaskIntoConstraints = false
        button.accessibilityLabel = "Toggle flashlight"
        button.addTarget(self, action: #selector(toggleTorch(_:)), for: .touchUpInside)
        container.view.addSubview(button)
        NSLayoutConstraint.activate([
            button.topAnchor.constraint(equalTo: container.view.safeAreaLayoutGuide.topAnchor, constant: 12),
            button.leadingAnchor.constraint(equalTo: container.view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            button.widthAnchor.constraint(equalToConstant: 44), button.heightAnchor.constraint(equalToConstant: 44)
        ])
    }

    @objc private func toggleTorch(_ sender: UIButton) {
        guard let device = AVCaptureDevice.default(for: .video), device.hasTorch else { return }
        torchEnabled.toggle()
        do { try device.lockForConfiguration(); device.torchMode = torchEnabled ? .on : .off; device.unlockForConfiguration() } catch { return }
        sender.setImage(UIImage(systemName: torchEnabled ? "flashlight.on.fill" : "flashlight.off.fill"), for: .normal)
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
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: work)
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

    private func setTorch(_ enabled: Bool) {
        guard let device = AVCaptureDevice.default(for: .video), device.hasTorch else { return }
        do { try device.lockForConfiguration(); device.torchMode = enabled ? .on : .off; device.unlockForConfiguration() } catch { }
        torchEnabled = enabled
    }

    private func finish(_ result: MikeBarcodePlugin.ScanResult) {
        guard !finished else { return }
        finished = true
        fallbackWork?.cancel()
        setTorch(false)

        if let scanner {
            if scanner.isScanning { scanner.stopScanning() }
            scanner.delegate = nil
            scanner.willMove(toParent: nil)
            scanner.view.removeFromSuperview()
            scanner.removeFromParent()
        }
        if let container {
            if container.presentingViewController != nil {
                container.dismiss(animated: true)
            }
        }
        // If presentation was still animating, its completion dismisses.
        self.container = nil
        self.scanner = nil

        completion(result)
    }
}
