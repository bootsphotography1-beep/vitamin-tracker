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
///       `{ status: "analyzed", source, model, previewDataUrl, uploadDataUrl?, labels, subjectAreaRatio, suggestedAnchorId, suggestedFineTunePercent, segmentationMethod }`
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
        case .picked(let image):
            let requested = call.getInt("uploadMaxDimension") ?? 0
            let uploadMaxDimension = requested > 0 ? CGFloat(min(max(requested, 512), 1024)) : 0
            Task.detached(priority: .userInitiated) {
                let payload = MikeAppleVisionAnalyzer.analyze(
                    image: image,
                    source: source,
                    uploadMaxDimension: uploadMaxDimension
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
    static func analyze(image: UIImage, source: String, uploadMaxDimension: CGFloat = 0) -> [String: Any] {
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
