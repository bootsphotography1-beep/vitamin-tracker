import Capacitor
import Foundation
import UIKit

/// Mike — native iOS share sheet for CSV and JSON backups.
///
/// Web contract: `src/lib/nativeShare.ts`
///   - `shareFile({ filename, mimeType, content })` -> `{ shared: Bool }`
@objc(MikeSharePlugin)
public final class MikeSharePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeSharePlugin"
    public let jsName = "MikeShare"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "shareFile", returnType: CAPPluginReturnPromise),
    ]

    @objc func shareFile(_ call: CAPPluginCall) {
        let rawName = call.getString("filename")?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let baseName = URL(fileURLWithPath: rawName.isEmpty ? "mike-export.txt" : rawName).lastPathComponent
        let safeName = baseName.isEmpty ? "mike-export.txt" : baseName

        guard let content = call.getString("content") else {
            call.reject("Missing export content.", "INVALID_ARGUMENT")
            return
        }

        let tempUrl = FileManager.default.temporaryDirectory
            .appendingPathComponent("\(UUID().uuidString)-\(safeName)")

        do {
            try content.write(to: tempUrl, atomically: true, encoding: .utf8)
        } catch {
            call.reject("Could not write temporary export file.", "WRITE_FAILED", error)
            return
        }

        Task { @MainActor [weak self] in
            guard let self else {
                try? FileManager.default.removeItem(at: tempUrl)
                return
            }
            guard let presenter = self.topPresenter() else {
                try? FileManager.default.removeItem(at: tempUrl)
                call.reject("No active view controller to present the share sheet.", "NO_WINDOW")
                return
            }

            let controller = UIActivityViewController(activityItems: [tempUrl], applicationActivities: nil)
            if let popover = controller.popoverPresentationController {
                popover.sourceView = presenter.view
                popover.sourceRect = CGRect(
                    x: presenter.view.bounds.midX,
                    y: presenter.view.bounds.maxY - 64,
                    width: 1,
                    height: 1
                )
                popover.permittedArrowDirections = [.down, .up]
            }
            controller.completionWithItemsHandler = { _, completed, _, error in
                try? FileManager.default.removeItem(at: tempUrl)
                if let error {
                    call.reject("Sharing could not finish.", "SHARE_FAILED", error)
                    return
                }
                call.resolve(["shared": completed])
            }
            presenter.present(controller, animated: true)
        }
    }

    @MainActor
    private func topPresenter() -> UIViewController? {
        if let vc = bridge?.viewController {
            var top: UIViewController = vc
            while let presented = top.presentedViewController {
                top = presented
            }
            return top
        }
        let scene = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive }
        let root = scene?.windows.first { $0.isKeyWindow }?.rootViewController
        var top = root
        while let presented = top?.presentedViewController {
            top = presented
        }
        return top
    }
}
