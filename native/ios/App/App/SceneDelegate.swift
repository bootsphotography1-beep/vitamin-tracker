import UIKit
import WebKit
import Capacitor

private final class MikeAccessibilitySettings: NSObject, WKScriptMessageHandlerWithReply {
    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        guard message.frameInfo.isMainFrame else {
            replyHandler(nil, "Accessibility settings are available to the app frame only.")
            return
        }
        let scale = UIFontMetrics(forTextStyle: .body).scaledValue(for: 17) / 17
        replyHandler([
            "textPercent": Double(scale * 100),
            "largeText": scale > 1.25,
            "voiceOver": UIAccessibility.isVoiceOverRunning,
        ], nil)
    }
}

/// The Capacitor bridge view controller for Mike.
///
/// It exists for one reason: the `MikeHealth` and `MikeBarcode` plugins ship
/// inside the APP target, not inside a plugin package. App-local plugins are
/// therefore not in Capacitor's auto-registration list, so the bridge has to
/// be told about them by hand. Registering them here means each plugin is
/// registered on BOTH paths that can create the bridge — the storyboard's
/// initial view controller and the one this scene delegate installs — so
/// `window.Capacitor.Plugins.MikeHealth` and `...MikeBarcode` exist either way.
///
/// The class is deliberately NOT renamed with `@objc(...)`: the storyboard
/// refers to it as `customModule="App"`, which resolves the Objective-C
/// runtime name "App.MikeBridgeViewController" — the name Swift gives this
/// class in the app module.
final class MikeBridgeViewController: CAPBridgeViewController {
    /// Called by Capacitor once the bridge exists and before the web view
    /// loads, which is exactly the moment a plugin has to be registered.
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        if let webView {
            if let canvas = UIColor(named: "LaunchCanvas") {
                webView.backgroundColor = canvas
                webView.scrollView.backgroundColor = canvas
                webView.underPageBackgroundColor = canvas
            }
            installAccessibilitySettings(in: webView)
            installKeyboardVisibility(in: webView)
        }
        bridge?.registerPluginInstance(MikeHealthPlugin())
        bridge?.registerPluginInstance(MikeBarcodePlugin())
        bridge?.registerPluginInstance(MikeFoodVisionPlugin())
    }

    private func installAccessibilitySettings(in webView: WKWebView) {
        let content = webView.configuration.userContentController
        content.addScriptMessageHandler(MikeAccessibilitySettings(), contentWorld: .page, name: "mikeAccessibility")
        content.addUserScript(WKUserScript(source: """
            (() => {
                function update() {
                    window.webkit.messageHandlers.mikeAccessibility.postMessage(null).then((settings) => {
                        const root = document.documentElement;
                        root.style.setProperty("--mike-text-adjust", settings.textPercent + "%");
                        root.toggleAttribute("data-mike-large-text", settings.largeText);
                        root.toggleAttribute("data-mike-voice-over", settings.voiceOver);
                    }).catch(() => {});
                }
                window.addEventListener("mike:accessibility-settings", update);
                if (document.documentElement) update();
                else window.addEventListener("DOMContentLoaded", update, { once: true });
            })();
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true))

        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(refreshAccessibilitySettings), name: UIContentSizeCategory.didChangeNotification, object: nil)
        center.addObserver(self, selector: #selector(refreshAccessibilitySettings), name: UIAccessibility.voiceOverStatusDidChangeNotification, object: nil)
        center.addObserver(self, selector: #selector(refreshAccessibilitySettings), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    @objc private func refreshAccessibilitySettings() {
        webView?.evaluateJavaScript("window.dispatchEvent(new Event('mike:accessibility-settings'))")
    }

    /* Round 9 · the real software-keyboard lifecycle. WebKit can shorten AND
     * pan the visual viewport so far that `innerHeight` equals
     * `visualViewport.height`; a web-only height delta then reports the
     * keyboard closed while it covers the lower third of the screen. UIKit's
     * keyboard frame is the trustworthy signal. Only a LOCAL keyboard with a
     * real on-screen frame counts: a hardware keyboard never hides the footer
     * or the single commit control. */
    private func installKeyboardVisibility(in webView: WKWebView) {
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(keyboardFrameDidChange(_:)),
            name: UIResponder.keyboardWillChangeFrameNotification,
            object: nil
        )
    }

    @objc private func keyboardFrameDidChange(_ note: Notification) {
        guard let webView = webView else { return }
        guard let info = note.userInfo,
              let frame = (info[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
        let isLocal = (info[UIResponder.keyboardIsLocalUserInfoKey] as? NSNumber)?.boolValue ?? true
        let window = webView.window
        let endInWindow = window?.convert(frame, from: nil) ?? frame
        let webViewInWindow = window.flatMap { webView.convert(webView.bounds, to: $0) } ?? webView.bounds
        let visible = isLocal && frame.height > 0 && endInWindow.minY < webViewInWindow.maxY - 8
        let flag = visible ? "true" : "false"
        let script = """
        (() => {
          window.__mikeKeyboardVisible = \(flag);
          window.dispatchEvent(new CustomEvent('mike:keyboard', { detail: { visible: \(flag) } }));
        })();
        """
        webView.evaluateJavaScript(script, completionHandler: nil)
    }

    deinit {
        NotificationCenter.default.removeObserver(self, name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
    }
}

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = MikeBridgeViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
