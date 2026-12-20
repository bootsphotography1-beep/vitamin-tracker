import AVFoundation
import Capacitor
import Foundation
import PhotosUI
import UIKit
import Vision
import VisionKit
#if canImport(FoundationModels)
import FoundationModels
#endif

/// Mike — Tier 0 logging helpers that run on the iPhone and cost nothing.
///
/// App-local Capacitor plugin, registered by hand next to `MikeBarcodePlugin`
/// in `MikeBridgeViewController.capacitorDidLoad()` (SceneDelegate.swift).
/// Barcode scanning itself stays in `MikeBarcodePlugin`
/// (`DataScannerViewController`); this plugin reports whether it can run.
///
/// Web contract: `src/lib/nativeTier0.ts`
///   - `availability()` ->
///       `{ barcodeScanner: Bool, textRecognition: Bool, foundationModels: Bool, foundationModelsReason: String }`
///   - `readNutritionLabel({ source: "camera" | "library" })` ->
///       `{ status: "read", lines: [String] }`
///     | `{ status: "cancelled" | "permission_denied" | "camera_unavailable" | "error", message? }`
///     The web layer parses the lines with regex (`parseNutritionLabel`).
///   - `parseFoodPhrase({ text })` ->
///       `{ status: "parsed", items: [{ name, quantity, unit, grams }] }`
///     | `{ status: "unavailable", reason }` | `{ status: "error", message }`
///
/// Rules this file keeps:
///   * Nothing leaves the iPhone. No image is stored, logged or uploaded; only
///     recognized text lines and parsed food names return to the web layer.
///   * Camera permission is requested only when the person taps to scan a label.
///   * Builds on older SDKs: `RecognizeTextRequest` (iOS 18 SDK) sits behind
///     `#if compiler(>=6.0)` plus `#available(iOS 18.0, *)`, with
///     `VNRecognizeTextRequest` as the fallback; Foundation Models sits behind
///     `#if canImport(FoundationModels)` plus `@available(iOS 26.0, *)`;
///     `DataScannerViewController` behind `#available(iOS 16.0, *)`.
@objc(MikeTier0Plugin)
public final class MikeTier0Plugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeTier0Plugin"
    public let jsName = "MikeTier0"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "availability", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readNutritionLabel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "parseFoodPhrase", returnType: CAPPluginReturnPromise)
    ]

    private var activeCall: CAPPluginCall?
    private var activeCoordinator: MikeTier0PickerCoordinator?

    // MARK: - Availability

    @objc func availability(_ call: CAPPluginCall) {
        Task { @MainActor in
            var barcode = false
            if #available(iOS 16.0, *) {
                barcode = DataScannerViewController.isSupported && DataScannerViewController.isAvailable
            }
            let (models, reason) = Self.foundationModelsAvailability()
            call.resolve([
                "barcodeScanner": barcode,
                "textRecognition": true,
                "foundationModels": models,
                "foundationModelsReason": reason
            ])
        }
    }

    private static func foundationModelsAvailability() -> (Bool, String) {
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
            switch SystemLanguageModel.default.availability {
            case .available:
                return (true, "available")
            case .unavailable(let reason):
                switch reason {
                case .deviceNotEligible: return (false, "deviceNotEligible")
                case .appleIntelligenceNotEnabled: return (false, "appleIntelligenceNotEnabled")
                case .modelNotReady: return (false, "modelNotReady")
                @unknown default: return (false, "unavailable")
                }
            @unknown default:
                return (false, "unavailable")
            }
        }
        return (false, "osUnsupported")
        #else
        return (false, "frameworkUnavailable")
        #endif
    }

    // MARK: - Nutrition label OCR

    @objc func readNutritionLabel(_ call: CAPPluginCall) {
        let source = (call.getString("source") ?? "camera").lowercased()
        Task { @MainActor [weak self] in
            guard let self else { return }
            guard self.activeCall == nil,
                  let presenter = self.bridge?.viewController,
                  presenter.presentedViewController == nil else {
                call.resolve(["status": "error", "message": "Couldn’t open the camera. Try again."])
                return
            }
            if source == "camera" {
                guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
                    call.resolve(["status": "camera_unavailable"])
                    return
                }
                guard await Self.cameraAllowed() else {
                    call.resolve(["status": "permission_denied"])
                    return
                }
            }
            self.activeCall = call
            let coordinator = MikeTier0PickerCoordinator { [weak self] outcome in
                Task { @MainActor in self?.finishPick(outcome) }
            }
            self.activeCoordinator = coordinator
            if source == "camera" {
                let picker = UIImagePickerController()
                picker.sourceType = .camera
                picker.delegate = coordinator
                picker.modalPresentationStyle = .fullScreen
                presenter.present(picker, animated: true)
            } else {
                var config = PHPickerConfiguration()
                config.filter = .images
                config.selectionLimit = 1
                let picker = PHPickerViewController(configuration: config)
                picker.delegate = coordinator
                presenter.present(picker, animated: true)
            }
        }
    }

    private static func cameraAllowed() async -> Bool {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: return true
        case .notDetermined: return await AVCaptureDevice.requestAccess(for: .video)
        default: return false
        }
    }

    @MainActor
    private func finishPick(_ outcome: MikeTier0PickerOutcome) {
        guard let call = activeCall else { return }
        activeCall = nil
        activeCoordinator = nil
        switch outcome {
        case .cancelled:
            call.resolve(["status": "cancelled"])
        case .failed:
            call.resolve(["status": "error", "message": "Couldn’t read that photo. Try again."])
        case .picked(let image):
            Task.detached(priority: .userInitiated) {
                let lines = await MikeLabelReader.lines(in: image)
                await MainActor.run {
                    if let lines, !lines.isEmpty {
                        call.resolve(["status": "read", "lines": lines])
                    } else {
                        call.resolve(["status": "error", "message": "No label text found. Try a closer photo in good light."])
                    }
                }
            }
        }
    }

    // MARK: - Food phrases (Foundation Models)

    @objc func parseFoodPhrase(_ call: CAPPluginCall) {
        let text = (call.getString("text") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, text.count <= 300 else {
            call.resolve(["status": "error", "message": "Type a shorter entry."])
            return
        }
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
            guard case .available = SystemLanguageModel.default.availability else {
                call.resolve(["status": "unavailable", "reason": Self.foundationModelsAvailability().1])
                return
            }
            Task {
                do {
                    let parsed = try await MikeTier0Phrases.parse(text)
                    call.resolve(["status": "parsed", "items": parsed])
                } catch {
                    call.resolve(["status": "error", "message": "Couldn’t read that entry."])
                }
            }
            return
        }
        #endif
        call.resolve(["status": "unavailable", "reason": Self.foundationModelsAvailability().1])
    }
}

// MARK: - Foundation Models phrase parser

#if canImport(FoundationModels)
@available(iOS 26.0, *)
@Generable
struct MikeTier0FoodLine {
    @Guide(description: "Each food the person named, in the order typed. Leave out drinks of plain water.")
    var items: [MikeTier0FoodItem]
}

@available(iOS 26.0, *)
@Generable
struct MikeTier0FoodItem {
    @Guide(description: "Plain food name in lowercase, like 'scrambled eggs' or 'greek yogurt'. Keep a brand only if typed.")
    var name: String
    @Guide(description: "The amount the person typed, or 1 when none was typed.")
    var quantity: Double
    @Guide(description: "The unit the person typed: g, oz, cup, tbsp, tsp, slice, piece, or an empty string.")
    var unit: String
    @Guide(description: "Best estimate of the edible weight in grams.", .range(1...3000))
    var grams: Int
}

@available(iOS 26.0, *)
enum MikeTier0Phrases {
    static let instructions = """
    You split one typed food log line into foods with amounts. \
    Only list foods the person typed. Never add foods. \
    Never give calories or nutrients.
    """

    static func parse(_ text: String) async throws -> [[String: Any]] {
        let session = LanguageModelSession(instructions: instructions)
        let line = try await withThrowingTaskGroup(of: MikeTier0FoodLine.self) { group in
            group.addTask {
                try await session.respond(
                    to: text,
                    generating: MikeTier0FoodLine.self,
                    options: GenerationOptions(temperature: 0.1, maximumResponseTokens: 300)
                ).content
            }
            group.addTask {
                try await Task.sleep(nanoseconds: 6_000_000_000)
                throw CancellationError()
            }
            guard let first = try await group.next() else { throw CancellationError() }
            group.cancelAll()
            return first
        }
        return line.items.prefix(15).compactMap { (item: MikeTier0FoodItem) -> [String: Any]? in
            let name = item.name.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !name.isEmpty, name.count <= 60, item.grams > 0, item.grams <= 3000 else { return nil }
            return [
                "name": name,
                "quantity": item.quantity.isFinite && item.quantity > 0 ? item.quantity : 1,
                "unit": String(item.unit.prefix(12)),
                "grams": item.grams
            ]
        }
    }
}
#endif

// MARK: - Label text recognition

enum MikeLabelReader {
    /// Recognized text lines, top to bottom. Uses the Swift `RecognizeTextRequest`
    /// on iOS 18+ (when built with the iOS 18 SDK) and `VNRecognizeTextRequest` otherwise.
    static func lines(in image: UIImage) async -> [String]? {
        guard let cgImage = normalized(image).cgImage else { return nil }
        #if compiler(>=6.0)
        if #available(iOS 18.0, *) {
            var request = RecognizeTextRequest()
            request.recognitionLevel = .accurate
            request.usesLanguageCorrection = false
            if let observations = try? await request.perform(on: cgImage) {
                // Observations arrive in reading order.
                return observations
                    .compactMap { $0.topCandidates(1).first?.string }
                    .prefix(120)
                    .map { String($0.prefix(120)) }
            }
            return nil
        }
        #endif
        return legacyLines(in: cgImage)
    }

    private static func legacyLines(in cgImage: CGImage) -> [String]? {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = false
        let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
        do {
            try handler.perform([request])
        } catch {
            return nil
        }
        let observations = request.results ?? []
        return observations
            .sorted { $0.boundingBox.origin.y > $1.boundingBox.origin.y }
            .compactMap { $0.topCandidates(1).first?.string }
            .prefix(120)
            .map { String($0.prefix(120)) }
    }

    /// Upright pixels at most 2048 px on the long edge.
    private static func normalized(_ image: UIImage) -> UIImage {
        let size = image.size
        guard size.width > 0, size.height > 0 else { return image }
        let scale = min(1.0, 2048 / max(size.width, size.height))
        let target = CGSize(width: max(1, (size.width * scale).rounded()), height: max(1, (size.height * scale).rounded()))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: target, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: target))
        }
    }
}

// MARK: - Picker coordinator

private enum MikeTier0PickerOutcome {
    case picked(UIImage)
    case cancelled
    case failed
}

private final class MikeTier0PickerCoordinator: NSObject,
    UIImagePickerControllerDelegate,
    UINavigationControllerDelegate,
    PHPickerViewControllerDelegate
{
    private let completion: (MikeTier0PickerOutcome) -> Void
    private var completed = false

    init(completion: @escaping (MikeTier0PickerOutcome) -> Void) {
        self.completion = completion
    }

    private func finish(_ outcome: MikeTier0PickerOutcome) {
        guard !completed else { return }
        completed = true
        completion(outcome)
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        picker.dismiss(animated: true) { self.finish(.cancelled) }
    }

    func imagePickerController(
        _ picker: UIImagePickerController,
        didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
    ) {
        let image = info[.originalImage] as? UIImage
        picker.dismiss(animated: true) { self.finish(image.map { .picked($0) } ?? .failed) }
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let provider = results.first?.itemProvider else {
            finish(.cancelled)
            return
        }
        guard provider.canLoadObject(ofClass: UIImage.self) else {
            finish(.failed)
            return
        }
        provider.loadObject(ofClass: UIImage.self) { [weak self] object, _ in
            DispatchQueue.main.async {
                self?.finish((object as? UIImage).map { .picked($0) } ?? .failed)
            }
        }
    }
}
