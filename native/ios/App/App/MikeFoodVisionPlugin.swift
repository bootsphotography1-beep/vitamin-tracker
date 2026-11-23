import AVFoundation
import Capacitor
import CoreImage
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
///   - `checkPermissions()` -> `{ camera, cameraHardwareAvailable, visionOnDeviceAvailable }`
///   - `requestCameraPermission()` -> `{ camera, cameraHardwareAvailable, visionOnDeviceAvailable }`
///   - `captureAndEstimate({ source?: "camera" | "library" })` ->
///       `{ status: "analyzed", source, model, previewDataUrl, labels, subjectAreaRatio, suggestedAnchorId, suggestedFineTunePercent, segmentationMethod }`
///     | `{ status: "cancelled" | "permission_denied" | "camera_unavailable" | "error", permission?, message? }`
///   - `analyzeImage({ base64 })` -> same `"analyzed"` | `"error"` payload
///   - `openAppSettings()` -> `{ opened: Bool }`
///
/// Privacy & on-device guarantees:
///   * Camera permission is requested ONLY when the user explicitly taps Take Photo
///     or `requestCameraPermission()`.
///   * All inference runs 100% on-device using Apple Vision (`VNClassifyImageRequest`
///     + `VNGenerateForegroundInstanceMaskRequest` on iOS 17+ /
///     `VNGenerateAttentionBasedSaliencyImageRequest` fallback).
///   * Photos are never persisted to disk or uploaded off the device.
@objc(MikeFoodVisionPlugin)
public final class MikeFoodVisionPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeFoodVisionPlugin"
    public let jsName = "MikeFoodVision"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "checkPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestCameraPermission", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "captureAndEstimate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "analyzeImage", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openAppSettings", returnType: CAPPluginReturnPromise)
    ]

    private var sessionID: UInt64 = 0
    private var activeCall: CAPPluginCall?
    private var activeCoordinator: MikeFoodVisionPickerCoordinator?

    // MARK: - Permissions

    @objc public override func checkPermissions(_ call: CAPPluginCall) {
        Task { @MainActor in
            let status = Self.cameraPermissionString(AVCaptureDevice.authorizationStatus(for: .video))
            let hardware = UIImagePickerController.isSourceTypeAvailable(.camera)
            call.resolve([
                "camera": status,
                "cameraHardwareAvailable": hardware,
                "visionOnDeviceAvailable": true
            ])
        }
    }

    @objc func requestCameraPermission(_ call: CAPPluginCall) {
        Task { @MainActor in
            let current = AVCaptureDevice.authorizationStatus(for: .video)
            let hardware = UIImagePickerController.isSourceTypeAvailable(.camera)

            switch current {
            case .notDetermined:
                let granted = await withCheckedContinuation { continuation in
                    AVCaptureDevice.requestAccess(for: .video) { allowed in
                        continuation.resume(returning: allowed)
                    }
                }
                call.resolve([
                    "camera": granted ? "granted" : "denied",
                    "cameraHardwareAvailable": hardware,
                    "visionOnDeviceAvailable": true
                ])
            default:
                call.resolve([
                    "camera": Self.cameraPermissionString(current),
                    "cameraHardwareAvailable": hardware,
                    "visionOnDeviceAvailable": true
                ])
            }
        }
    }

    @objc func openAppSettings(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let url = URL(string: UIApplication.openSettingsURLString),
                  UIApplication.shared.canOpenURL(url) else {
                call.resolve(["opened": false])
                return
            }
            let opened = await UIApplication.shared.open(url)
            call.resolve(["opened": opened])
        }
    }

    // MARK: - Capture + On-Device Apple Vision Analysis

    @objc func captureAndEstimate(_ call: CAPPluginCall) {
        let source = (call.getString("source") ?? "camera").lowercased()

        Task { @MainActor [weak self] in
            guard let self else { return }
            self.cancelActiveSession()

            guard let presenter = self.bridge?.viewController else {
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
                        "permission": Self.cameraPermissionString(authStatus),
                        "message": "Camera access is off for Mike. Enable Camera in iOS Settings or choose a photo from your library."
                    ])
                    return
                }

                guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
                    call.resolve([
                        "status": "camera_unavailable",
                        "permission": "granted",
                        "message": "Live camera is not available on this simulator. Choose a meal photo from Photos here, or test live capture on your iPhone in TestFlight."
                    ])
                    return
                }

                self.presentCameraPicker(from: presenter, call: call)
            } else {
                self.presentLibraryPicker(from: presenter, call: call)
            }
        }
    }

    @objc func analyzeImage(_ call: CAPPluginCall) {
        guard let rawBase64 = call.getString("base64"), !rawBase64.isEmpty else {
            call.resolve([
                "status": "error",
                "message": "No image data was provided to Apple Vision."
            ])
            return
        }

        let cleanBase64: String
        if let commaIndex = rawBase64.firstIndex(of: ",") {
            cleanBase64 = String(rawBase64[rawBase64.index(after: commaIndex)...])
        } else {
            cleanBase64 = rawBase64
        }

        guard let data = Data(base64Encoded: cleanBase64, options: .ignoreUnknownCharacters),
              let image = UIImage(data: data) else {
            call.resolve([
                "status": "error",
                "message": "Could not decode image for Apple Vision analysis."
            ])
            return
        }

        Task.detached(priority: .userInitiated) {
            let payload = MikeAppleVisionAnalyzer.analyze(image: image, source: "library")
            await MainActor.run {
                call.resolve(payload)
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

        let coordinator = MikeFoodVisionPickerCoordinator { [weak self] outcome in
            Task { @MainActor in
                guard let self, self.sessionID == id else { return }
                self.handlePickerOutcome(outcome, source: "camera")
            }
        }
        activeCoordinator = coordinator

        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.cameraCaptureMode = .photo
        picker.allowsEditing = false
        picker.delegate = coordinator
        presenter.present(picker, animated: true)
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
        case .picked(let image):
            Task.detached(priority: .userInitiated) {
                let payload = MikeAppleVisionAnalyzer.analyze(image: image, source: source)
                await MainActor.run {
                    call.resolve(payload)
                }
            }
        }
    }

    @MainActor
    private func cancelActiveSession() {
        activeCoordinator = nil
        if let call = activeCall {
            activeCall = nil
            call.resolve(["status": "cancelled"])
        }
    }

    private static func cameraPermissionString(_ status: AVAuthorizationStatus) -> String {
        switch status {
        case .authorized:
            return "granted"
        case .denied:
            return "denied"
        case .restricted:
            return "restricted"
        case .notDetermined:
            return "prompt"
        @unknown default:
            return "prompt"
        }
    }
}

// MARK: - Picker Coordinator

private enum MikeFoodVisionPickerOutcome {
    case picked(UIImage)
    case cancelled
    case failed(String)
}

private final class MikeFoodVisionPickerCoordinator: NSObject,
    UIImagePickerControllerDelegate,
    UINavigationControllerDelegate,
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

    // UIImagePickerControllerDelegate (Live Camera)
    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        picker.dismiss(animated: true) { [weak self] in
            self?.finish(.cancelled)
        }
    }

    func imagePickerController(
        _ picker: UIImagePickerController,
        didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
    ) {
        let image = (info[.editedImage] ?? info[.originalImage]) as? UIImage
        picker.dismiss(animated: true) { [weak self] in
            if let image {
                self?.finish(.picked(image))
            } else {
                self?.finish(.failed("No photo was captured."))
            }
        }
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
                        self.finish(.picked(image))
                    } else {
                        self.finish(.failed(error?.localizedDescription ?? "Could not load selected photo."))
                    }
                }
            }
        }
    }
}

// MARK: - On-Device Apple Vision Analyzer

private enum MikeAppleVisionAnalyzer {
    /// Runs Apple's onboard Vision classification + foreground portion mask
    /// models strictly on-device and returns a JSON-serializable dictionary.
    static func analyze(image: UIImage, source: String) -> [String: Any] {
        let normalized = normalizeImage(image, maxDimension: 1024)
        guard let cgImage = normalized.cgImage else {
            return [
                "status": "error",
                "message": "Could not prepare image for Apple Vision."
            ]
        }

        let handler = VNImageRequestHandler(cgImage: cgImage, orientation: .up, options: [:])

        // 1. On-device image classification (VNClassifyImageRequest)
        let labels = classifyFoodLabels(with: handler)

        // 2. On-device foreground portion segmentation (subject area ratio)
        let (areaRatio, method) = measureForegroundAreaRatio(with: handler)

        // 3. Deterministic area ratio -> visual portion anchor + fine-tune
        let (anchorId, fineTunePercent) = mapSubjectAreaToPortion(areaRatio)

        // 4. Compact in-memory preview for the estimator sheet (never stored to disk)
        let preview = makePreviewDataURL(from: normalized, maxDimension: 640)

        var payload: [String: Any] = [
            "status": "analyzed",
            "source": source,
            "model": "Apple Vision (on-device)",
            "labels": labels,
            "subjectAreaRatio": (areaRatio * 1000).rounded() / 1000,
            "suggestedAnchorId": anchorId,
            "suggestedFineTunePercent": fineTunePercent,
            "segmentationMethod": method
        ]
        if let preview {
            payload["previewDataUrl"] = preview
        }
        return payload
    }

    private static func classifyFoodLabels(with handler: VNImageRequestHandler) -> [[String: Any]] {
        let request = VNClassifyImageRequest()
        do {
            try handler.perform([request])
            guard let observations = request.results else { return [] }
            return observations
                .filter { $0.confidence >= 0.06 }
                .prefix(15)
                .map { obs in
                    [
                        "identifier": obs.identifier.replacingOccurrences(of: "_", with: " "),
                        "confidence": Double((obs.confidence * 1000).rounded() / 1000)
                    ]
                }
        } catch {
            return []
        }
    }

    private static func measureForegroundAreaRatio(with handler: VNImageRequestHandler) -> (Double, String) {
        // Primary: iOS 17+ onboard neural foreground instance mask
        if #available(iOS 17.0, *) {
            let maskRequest = VNGenerateForegroundInstanceMaskRequest()
            do {
                try handler.perform([maskRequest])
                if let observation = maskRequest.results?.first,
                   !observation.allInstances.isEmpty {
                    let maskBuffer = try observation.generateScaledMaskForImage(
                        forInstances: observation.allInstances,
                        from: handler
                    )
                    if let ratio = computePixelMaskCoverage(maskBuffer), ratio >= 0.015 {
                        return (min(max(ratio, 0.03), 0.90), "foreground_mask")
                    }
                }
            } catch {
                // Fall through cleanly to attention-based saliency
            }
        }

        // Fallback: onboard attention-based saliency bounding box coverage
        let saliencyRequest = VNGenerateAttentionBasedSaliencyImageRequest()
        do {
            try handler.perform([saliencyRequest])
            if let observation = saliencyRequest.results?.first,
               let objects = observation.salientObjects,
               !objects.isEmpty {
                let area = objects.reduce(0.0) { partial, obj in
                    partial + Double(obj.boundingBox.width * obj.boundingBox.height)
                }
                if area >= 0.015 {
                    return (min(max(area, 0.03), 0.90), "attention_saliency")
                }
            }
        } catch {
            // Fall through to safe default
        }

        return (0.30, "default_frame")
    }

    private static func computePixelMaskCoverage(_ pixelBuffer: CVPixelBuffer) -> Double? {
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

        if pixelFormat == kCVPixelFormatType_OneComponent32Float {
            for y in Swift.stride(from: 0, to: height, by: stride) {
                let row = baseAddress.advanced(by: y * bytesPerRow).assumingMemoryBound(to: Float32.self)
                for x in Swift.stride(from: 0, to: width, by: stride) {
                    sampled += 1
                    if row[x] >= 0.5 { foreground += 1 }
                }
            }
        } else {
            for y in Swift.stride(from: 0, to: height, by: stride) {
                let row = baseAddress.advanced(by: y * bytesPerRow).assumingMemoryBound(to: UInt8.self)
                for x in Swift.stride(from: 0, to: width, by: stride) {
                    sampled += 1
                    if row[x] >= 128 { foreground += 1 }
                }
            }
        }

        guard sampled > 0 else { return nil }
        return Double(foreground) / Double(sampled)
    }

    /// Maps foreground subject area fraction (0.03..0.90) to one of Mike's 5
    /// visual portion anchors + a transparent fine-tune offset.
    private static func mapSubjectAreaToPortion(_ ratio: Double) -> (String, Int) {
        let clamped = min(max(ratio, 0.03), 0.90)
        if clamped < 0.10 {
            let offset = Int(((clamped - 0.065) / 0.035) * 10.0)
            return ("thumb", min(max(offset, -10), 10))
        }
        if clamped < 0.22 {
            let offset = Int(((clamped - 0.16) / 0.06) * 10.0)
            return ("palm", min(max(offset, -10), 10))
        }
        if clamped < 0.38 {
            let offset = Int(((clamped - 0.30) / 0.08) * 10.0)
            return ("cupped-hand", min(max(offset, -10), 10))
        }
        if clamped < 0.58 {
            let offset = Int(((clamped - 0.48) / 0.10) * 10.0)
            return ("fist", min(max(offset, -10), 10))
        }
        let offset = Int(((clamped - 0.70) / 0.20) * 15.0)
        return ("plate", min(max(offset, -10), 15))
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

    private static func makePreviewDataURL(from image: UIImage, maxDimension: CGFloat) -> String? {
        let resized = normalizeImage(image, maxDimension: maxDimension)
        guard let jpeg = resized.jpegData(compressionQuality: 0.72) else { return nil }
        return "data:image/jpeg;base64,\(jpeg.base64EncodedString())"
    }
}
