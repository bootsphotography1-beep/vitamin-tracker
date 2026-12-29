import Capacitor
import MikeExercise3D
import UIKit

/// Mike — the fullscreen 3D exercise tutorial. JS counterpart: `src/lib/nativeTutorial.ts`.
///
///   - `open({ lift, body, theme, words })` -> `{}` once the person has closed it.
///
/// Only registered on iOS 18 and later. Nothing 3D is loaded until `open`, and all of it goes on close.
@available(iOS 18, *)
@objc(MikeTutorialPlugin)
public final class MikeTutorialPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeTutorialPlugin"
    public let jsName = "MikeTutorial"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise)
    ]

    @objc func open(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let root = self?.bridge?.viewController else {
                call.reject("There is no screen to open the tutorial on.", "NO_WINDOW")
                return
            }
            var top = root
            while let next = top.presentedViewController { top = next }
            // A second tap while it opens changes nothing.
            guard !(top is LiftTutorial) else {
                call.reject("The tutorial is already open.", "ALREADY_OPEN")
                return
            }
            do {
                let tutorial = try LiftTutorial(
                    lift: call.getString("lift") ?? "",
                    body: call.getString("body").flatMap(LiftBody.init) ?? .male,
                    words: LiftWords(call.getObject("words") ?? [:]),
                    onClose: { call.resolve() }
                )
                switch call.getString("theme") {
                case "dark": tutorial.overrideUserInterfaceStyle = .dark
                case "light": tutorial.overrideUserInterfaceStyle = .light
                default: break
                }
                top.present(tutorial, animated: true)
            } catch {
                call.reject("There is no tutorial for this exercise.", "NO_TUTORIAL", error)
            }
        }
    }
}
