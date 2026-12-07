import Capacitor
import Foundation
import UIKit

/// Mike — the one app-wide orientation lock (AC12).
///
/// Mike is portrait-only on iPhone and rotates freely on iPad (`Info.plist`,
/// `MikeBridgeViewController`). The Sleep page breaks that rule on purpose: its
/// landscape islands (the check-in ring and the cycle graph) are real landscape
/// screens, so the web layer calls `MikeOrientation.lockLandscape()` as one
/// opens and `MikeOrientation.lockPortrait()` when it closes. Every other screen
/// keeps the portrait mask, so turning the phone sideways there still does
/// nothing.
///
/// `MikeOrientationLock` is the single shared flag. The view controller turns it
/// into `supportedInterfaceOrientations`, and UIKit intersects that mask with
/// the app delegate's, so both read the same value and cannot disagree.
/// Main-thread only.
enum MikeOrientationLock {
    /// True from `lockLandscape()` until `lockPortrait()`.
    static var isLandscape: Bool = false

    /// iPhone's mask: portrait unless the web layer asked for landscape.
    /// (`.landscape` keeps both landscape sides usable.)
    static var phoneMask: UIInterfaceOrientationMask {
        isLandscape ? .landscape : .portrait
    }

    /// iPad is never narrowed: it keeps `UISupportedInterfaceOrientations~ipad`.
    static var currentMask: UIInterfaceOrientationMask {
        UIDevice.current.userInterfaceIdiom == .pad ? .all : phoneMask
    }
}

/// Web contract: `window.Capacitor.Plugins.MikeOrientation`
///   - `lockLandscape()` -> `{}` — the app may now use landscape.
///   - `lockPortrait()`  -> `{}` — the app is portrait-only again.
///
/// The web layer owns *why* (it opens/closes the landscape island); this plugin
/// only owns the UIKit side: widen the mask, then ask the window scene for the
/// new geometry.
@objc(MikeOrientationPlugin)
public final class MikeOrientationPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MikeOrientationPlugin"
    public let jsName = "MikeOrientation"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "lockLandscape", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lockPortrait", returnType: CAPPluginReturnPromise),
    ]

    @objc func lockLandscape(_ call: CAPPluginCall) {
        apply(landscape: true, call: call)
    }

    @objc func lockPortrait(_ call: CAPPluginCall) {
        apply(landscape: false, call: call)
    }

    private func apply(landscape: Bool, call: CAPPluginCall) {
        Task { @MainActor [weak self] in
            guard let self else {
                call.resolve()
                return
            }
            // iPad ships every orientation already: there is nothing to narrow
            // and nothing to force, so the lock is a no-op there.
            guard UIDevice.current.userInterfaceIdiom != .pad else {
                MikeOrientationLock.isLandscape = false
                call.resolve()
                return
            }
            let controller = self.bridgeController()
            // The mask flips first: UIKit only honours a geometry request for an
            // orientation the view controller already reports as supported.
            MikeOrientationLock.isLandscape = landscape
            if #available(iOS 16.0, *) {
                controller?.setNeedsUpdateOfSupportedInterfaceOrientations()
            }
            self.requestOrientation(landscape: landscape, from: controller)
            call.resolve()
        }
    }

    /// iOS 16+: ask the window scene for the new geometry.
    /// iOS 15: `requestGeometryUpdate` does not exist, so use the documented
    /// fallback — the device orientation value plus a rotation retry.
    @MainActor
    private func requestOrientation(landscape: Bool, from controller: MikeBridgeViewController?) {
        if #available(iOS 16.0, *) {
            guard let scene = controller?.view.window?.windowScene ?? activeScene() else { return }
            let mask: UIInterfaceOrientationMask = landscape ? .landscape : .portrait
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: mask)) { _ in }
            return
        }
        let target: UIInterfaceOrientation = landscape ? .landscapeRight : .portrait
        UIDevice.current.setValue(target.rawValue, forKey: "orientation")
        UIViewController.attemptRotationToDeviceOrientation()
    }

    @MainActor
    private func bridgeController() -> MikeBridgeViewController? {
        if let controller = bridge?.viewController as? MikeBridgeViewController {
            return controller
        }
        var candidate = activeScene()?.windows.first(where: { $0.isKeyWindow })?.rootViewController
        while let current = candidate {
            if let controller = current as? MikeBridgeViewController { return controller }
            candidate = current.presentedViewController
        }
        return nil
    }

    @MainActor
    private func activeScene() -> UIWindowScene? {
        UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive }
    }
}
