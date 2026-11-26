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
/// Design: Figma EZYeeAQZ3xFsG8owT7WDih (camera 122:3017). All titles,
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
        case unavailable

        var payload: [String: Any] {
            switch self {
            case .matched(let digits, let format):
                var value: [String: Any] = ["status": "matched", "digits": digits]
                if let format { value["format"] = format }
                return value
            case .cancelled:
                return ["status": "cancelled"]
            case .unavailable:
                return ["status": "unavailable"]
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
                  DataScannerViewController.isSupported,
                  DataScannerViewController.isAvailable else {
                call.resolve(ScanResult.unavailable.payload)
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

    override func accessibilityPerformEscape() -> Bool {
        onEscape?()
        return true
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
            finish(.unavailable)
            return
        }

        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .denied, .restricted:
            finish(.unavailable)
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                Task { @MainActor in
                    guard let self, !self.finished else { return }
                    if granted {
                        self.present(on: presenter)
                    } else {
                        self.finish(.unavailable)
                    }
                }
            }
        case .authorized:
            present(on: presenter)
        @unknown default:
            present(on: presenter)
        }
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
            qualityLevel: .accurate,
            recognizesMultipleItems: false,
            isHighFrameRateTrackingEnabled: false,
            isPinchToZoomEnabled: true,
            isGuidanceEnabled: true,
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
                    self.finish(.unavailable)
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

    // MARK: DataScannerViewControllerDelegate

    func dataScanner(_ dataScanner: DataScannerViewController,
                     didAdd addedItems: [RecognizedItem],
                     allItems: [RecognizedItem]) {
        for item in addedItems {
            guard case .barcode(let barcode) = item,
                  let payload = barcode.payloadStringValue,
                  let match = Self.decode(payload: payload, symbology: barcode.observation.symbology)
            else { continue }
            finish(.matched(digits: match.digits, format: match.format))
            return
        }
    }

    func dataScanner(_ dataScanner: DataScannerViewController,
                     becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable) {
        finish(.unavailable)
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
