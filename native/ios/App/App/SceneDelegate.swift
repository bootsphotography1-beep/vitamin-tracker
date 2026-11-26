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
private final class MikeSafeArea: NSObject, WKScriptMessageHandlerWithReply {
    weak var controller: MikeBridgeViewController?
    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        guard message.frameInfo.isMainFrame else {
            replyHandler(nil, "Safe area is available to the app frame only.")
            return
        }
        let insets = controller?.currentSafeAreaInsets() ?? .zero
        replyHandler([
            "top": Double(insets.top),
            "bottom": Double(insets.bottom),
        ], nil)
    }
}

private final class MikeFirstPaint: NSObject, WKScriptMessageHandler {
    weak var controller: MikeBridgeViewController?
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame else { return }
        DispatchQueue.main.async { [weak self] in
            self?.controller?.dismissLaunchVeil()
        }
    }
}

final class MikeBridgeViewController: CAPBridgeViewController {
    private static var launchCanvasColor: UIColor {
        UIColor(named: "LaunchCanvas") ?? UIColor { traits in
            traits.userInterfaceStyle == .dark
                ? UIColor(red: 0.0745, green: 0.1216, blue: 0.1412, alpha: 1.0)
                : UIColor(red: 0.9647, green: 0.9686, blue: 0.9569, alpha: 1.0)
        }
    }

    private let safeAreaHandler = MikeSafeArea()
    private let firstPaintHandler = MikeFirstPaint()
    private var launchVeilView: UIView?
    private var launchMikeView: UIImageView?
    private var launchShadowView: UIView?
    private var launchWordmarkLabel: UILabel?
    private var launchVeilFallback: DispatchWorkItem?
    private var launchSequenceDone = false
    private var webFirstPaintReady = false
    private var launchVeilDismissed = false
    private var safeAreaDebounce: DispatchWorkItem?
    private var scrollOffsetObservation: NSKeyValueObservation?
    private var lastSafeTop: CGFloat = -1
    private var lastSafeBottom: CGFloat = -1

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        .portrait
    }

    override var preferredInterfaceOrientationForPresentation: UIInterfaceOrientation {
        .portrait
    }

    override var shouldAutorotate: Bool {
        false
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Self.launchCanvasColor
        installLaunchVeilIfNeeded()
    }

    private func installLaunchVeilIfNeeded() {
        guard !launchVeilDismissed, launchVeilView == nil else { return }
        let veil = UIView()
        veil.backgroundColor = Self.launchCanvasColor
        // Block touches while the opaque launch choreography covers the WebView
        // so taps never activate hidden controls before the reveal begins.
        veil.isUserInteractionEnabled = true
        veil.translatesAutoresizingMaskIntoConstraints = false

        let shadow = UIView()
        shadow.backgroundColor = UIColor { traits in
            traits.userInterfaceStyle == .dark
                ? UIColor.black.withAlphaComponent(0.32)
                : UIColor(red: 0.06, green: 0.17, blue: 0.25, alpha: 0.14)
        }
        shadow.layer.cornerRadius = 8
        shadow.translatesAutoresizingMaskIntoConstraints = false

        let walkA = UIImage(named: "LaunchMikeWalkA") ?? UIImage(named: "LaunchMark")
        let walkB = UIImage(named: "LaunchMikeWalkB") ?? walkA
        let thumbsUp = UIImage(named: "LaunchMikeThumbsUp") ?? walkA

        let mike = UIImageView(image: UIAccessibility.isReduceMotionEnabled ? thumbsUp : walkA)
        mike.contentMode = .scaleAspectFit
        mike.translatesAutoresizingMaskIntoConstraints = false

        let wordmark = UILabel()
        wordmark.text = "Mike"
        wordmark.font = UIFont.systemFont(ofSize: 30, weight: .heavy)
        wordmark.textAlignment = .center
        wordmark.textColor = UIColor { traits in
            traits.userInterfaceStyle == .dark
                ? UIColor.white
                : UIColor(red: 0.0627, green: 0.1686, blue: 0.2471, alpha: 1.0)
        }
        wordmark.translatesAutoresizingMaskIntoConstraints = false

        veil.addSubview(shadow)
        veil.addSubview(mike)
        veil.addSubview(wordmark)
        view.addSubview(veil)

        NSLayoutConstraint.activate([
            veil.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            veil.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            veil.topAnchor.constraint(equalTo: view.topAnchor),
            veil.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            mike.centerXAnchor.constraint(equalTo: veil.centerXAnchor),
            mike.centerYAnchor.constraint(equalTo: veil.centerYAnchor, constant: -14),
            mike.widthAnchor.constraint(equalToConstant: 136),
            mike.heightAnchor.constraint(equalToConstant: 126),

            shadow.centerXAnchor.constraint(equalTo: mike.centerXAnchor),
            shadow.topAnchor.constraint(equalTo: mike.bottomAnchor, constant: -6),
            shadow.widthAnchor.constraint(equalToConstant: 78),
            shadow.heightAnchor.constraint(equalToConstant: 14),

            wordmark.centerXAnchor.constraint(equalTo: veil.centerXAnchor),
            wordmark.bottomAnchor.constraint(equalTo: veil.safeAreaLayoutGuide.bottomAnchor, constant: -36),
        ])

        launchVeilView = veil
        launchMikeView = mike
        launchShadowView = shadow
        launchWordmarkLabel = wordmark

        if UIAccessibility.isReduceMotionEnabled {
            launchSequenceDone = true
            return
        }

        // Duolingo-inspired dynamic cold-start choreography:
        // 1. Mike strides briskly in from the left with bouncy footsteps.
        // 2. Arrives center with a playful squash-and-stretch spring hop into
        //    his beaming thumbs-up pose while "Mike" glides up cleanly below.
        // 3. Smoothly zoom-fades into the already-painted live app.
        let startX: CGFloat = -190
        mike.transform = CGAffineTransform(translationX: startX, y: 0).rotated(by: 0.05)
        mike.alpha = 0
        shadow.transform = CGAffineTransform(translationX: startX, y: 0).scaledBy(x: 0.65, y: 0.65)
        shadow.alpha = 0
        wordmark.transform = CGAffineTransform(translationX: 0, y: 18)
        wordmark.alpha = 0

        if let a = walkA, let b = walkB {
            mike.animationImages = [a, b]
            mike.animationDuration = 0.24
            mike.startAnimating()
        }

        // Phase 1: Bouncy walk-in across 3 lively footsteps (0.0s -> 0.56s)
        UIView.animateKeyframes(withDuration: 0.56, delay: 0.02, options: [.calculationModeCubic]) {
            UIView.addKeyframe(withRelativeStartTime: 0.0, relativeDuration: 0.16) {
                mike.alpha = 1
                shadow.alpha = 1
                mike.transform = CGAffineTransform(translationX: -145, y: -12).rotated(by: 0.06)
                shadow.transform = CGAffineTransform(translationX: -145, y: 0).scaledBy(x: 0.78, y: 0.78)
            }
            UIView.addKeyframe(withRelativeStartTime: 0.16, relativeDuration: 0.18) {
                mike.transform = CGAffineTransform(translationX: -100, y: 2).rotated(by: -0.02)
                shadow.transform = CGAffineTransform(translationX: -100, y: 0).scaledBy(x: 0.96, y: 0.96)
            }
            UIView.addKeyframe(withRelativeStartTime: 0.34, relativeDuration: 0.18) {
                mike.transform = CGAffineTransform(translationX: -58, y: -13).rotated(by: 0.06)
                shadow.transform = CGAffineTransform(translationX: -58, y: 0).scaledBy(x: 0.80, y: 0.80)
            }
            UIView.addKeyframe(withRelativeStartTime: 0.52, relativeDuration: 0.18) {
                mike.transform = CGAffineTransform(translationX: -20, y: 2).rotated(by: -0.02)
                shadow.transform = CGAffineTransform(translationX: -20, y: 0).scaledBy(x: 0.98, y: 0.98)
            }
            UIView.addKeyframe(withRelativeStartTime: 0.70, relativeDuration: 0.18) {
                mike.transform = CGAffineTransform(translationX: 4, y: -14).rotated(by: 0.03)
                shadow.transform = CGAffineTransform(translationX: 4, y: 0).scaledBy(x: 0.82, y: 0.82)
            }
            UIView.addKeyframe(withRelativeStartTime: 0.88, relativeDuration: 0.12) {
                mike.transform = CGAffineTransform(translationX: 0, y: 4).scaledBy(x: 1.08, y: 0.91)
                shadow.transform = CGAffineTransform(scaleX: 1.12, y: 1.0)
            }
        } completion: { [weak self] _ in
            guard let self, !self.launchVeilDismissed else { return }
            mike.stopAnimating()
            mike.animationImages = nil
            mike.image = thumbsUp

            // Phase 2: Spring-overshoot hop into cheerful thumbs-up + bottom wordmark rise
            UIView.animate(
                withDuration: 0.42,
                delay: 0,
                usingSpringWithDamping: 0.56,
                initialSpringVelocity: 0.8,
                options: []
            ) {
                mike.transform = .identity
                shadow.transform = .identity
                wordmark.transform = .identity
                wordmark.alpha = 1
            } completion: { [weak self] _ in
                guard let self else { return }
                // Brief joyful beat so the thumbs-up reads cleanly before revealing the app
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.16) { [weak self] in
                    guard let self else { return }
                    self.launchSequenceDone = true
                    self.completeLaunchRevealIfReady()
                }
            }
        }
    }

    func dismissLaunchVeil() {
        webFirstPaintReady = true
        completeLaunchRevealIfReady()
    }

    private func completeLaunchRevealIfReady(force: Bool = false) {
        guard !launchVeilDismissed else { return }
        guard force || (webFirstPaintReady && launchSequenceDone) else { return }
        launchVeilDismissed = true
        launchVeilFallback?.cancel()
        launchVeilFallback = nil
        guard let veil = launchVeilView else { return }
        let mike = launchMikeView
        launchVeilView = nil
        launchMikeView = nil
        launchShadowView = nil
        launchWordmarkLabel = nil
        // Release touch blocking as soon as the app becomes visible during fade-out.
        veil.isUserInteractionEnabled = false
        UIView.animate(withDuration: 0.26, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
            veil.alpha = 0
            if !UIAccessibility.isReduceMotionEnabled {
                mike?.transform = CGAffineTransform(scaleX: 1.08, y: 1.08)
            }
        } completion: { _ in
            veil.removeFromSuperview()
        }
    }

    /// Called by Capacitor once the bridge exists and before the web view
    /// loads, which is exactly the moment a plugin has to be registered.
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        if let webView {
            let canvas = Self.launchCanvasColor
            webView.isOpaque = false
            webView.backgroundColor = canvas
            webView.scrollView.backgroundColor = canvas
            webView.underPageBackgroundColor = canvas
            firstPaintHandler.controller = self
            webView.configuration.userContentController.add(firstPaintHandler, name: "mikeFirstPaint")
            installAccessibilitySettings(in: webView)
            installKeyboardVisibility(in: webView)
            installSafeArea(in: webView)
            configureScrollView(in: webView)
        }
        bridge?.registerPluginInstance(MikeHealthPlugin())
        bridge?.registerPluginInstance(MikeBarcodePlugin())
        bridge?.registerPluginInstance(MikeFoodVisionPlugin())
        bridge?.registerPluginInstance(MikeFoundationModelsPlugin())
    }

    func currentSafeAreaInsets() -> UIEdgeInsets {
        if view.safeAreaInsets.top > 0 || view.safeAreaInsets.bottom > 0 {
            return view.safeAreaInsets
        }
        if let windowInsets = view.window?.safeAreaInsets,
           windowInsets.top > 0 || windowInsets.bottom > 0 {
            return windowInsets
        }
        if let sceneWindow = UIApplication.shared.connectedScenes
            .compactMap({ $0 as? UIWindowScene })
            .first?.windows.first(where: { $0.isKeyWindow }),
           sceneWindow.safeAreaInsets.top > 0 || sceneWindow.safeAreaInsets.bottom > 0 {
            return sceneWindow.safeAreaInsets
        }
        return view.safeAreaInsets
    }

    private func installSafeArea(in webView: WKWebView) {
        safeAreaHandler.controller = self
        let content = webView.configuration.userContentController
        content.addScriptMessageHandler(safeAreaHandler, contentWorld: .page, name: "mikeSafeArea")
        content.addUserScript(WKUserScript(source: """
            (() => {
                function set(top, bottom) {
                    const root = document.documentElement;
                    if (!root) return;
                    root.style.setProperty("--mike-safe-top", top + "px");
                    root.style.setProperty("--mike-safe-bottom", bottom + "px");
                }
                function pull() {
                    try {
                        window.webkit.messageHandlers.mikeSafeArea.postMessage(null).then((r) => {
                            if (r) set(r.top, r.bottom);
                        }).catch(() => {});
                    } catch (e) {}
                }
                window.addEventListener("mike:safe-area", (e) => {
                    if (e && e.detail) set(e.detail.top, e.detail.bottom);
                });
                if (document.documentElement) pull();
                else window.addEventListener("DOMContentLoaded", pull, { once: true });
            })();
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    private func configureScrollView(in webView: WKWebView) {
        webView.allowsBackForwardNavigationGestures = false
        let sv = webView.scrollView
        sv.bounces = false
        sv.alwaysBounceVertical = false
        sv.alwaysBounceHorizontal = false
        sv.showsHorizontalScrollIndicator = false
        sv.showsVerticalScrollIndicator = false
        sv.contentInsetAdjustmentBehavior = .never
        // All scrolling happens inside inner DOM scroll containers (.scroll-viewport,
        // .estimator-scroll, .fm-overlay, .mike-nt-scroll). Locking the outer WKWebView
        // scrollView prevents iOS from panning contentOffset.y when a keyboard opens inside
        // a modal and leaving the top bar stuck underneath the status bar after dismissal.
        sv.isScrollEnabled = false
        sv.minimumZoomScale = 1.0
        sv.maximumZoomScale = 1.0
        if sv.zoomScale != 1.0 {
            sv.setZoomScale(1.0, animated: false)
        }
        if sv.contentOffset != .zero {
            sv.setContentOffset(.zero, animated: false)
        }
        // Block-based KVO auto-invalidates on deinit and never double-registers
        // across repeated viewDidAppear calls (e.g. after camera/library dismissal).
        if scrollOffsetObservation == nil {
            scrollOffsetObservation = sv.observe(\.contentOffset, options: [.new]) { scrollView, _ in
                if scrollView.zoomScale <= 1.01 && (scrollView.contentOffset.x != 0 || scrollView.contentOffset.y != 0) {
                    scrollView.contentOffset = .zero
                }
            }
        }
    }

    private func pushSafeAreaInsets(immediate: Bool = false) {
        safeAreaDebounce?.cancel()
        let apply = { [weak self] in
            guard let self = self, let webView = self.webView else { return }
            let insets = self.currentSafeAreaInsets()
            if insets.top == self.lastSafeTop && insets.bottom == self.lastSafeBottom { return }
            self.lastSafeTop = insets.top
            self.lastSafeBottom = insets.bottom
            let script = """
            (() => {
              const root = document.documentElement;
              if (!root) return;
              root.style.setProperty("--mike-safe-top", "\(insets.top)px");
              root.style.setProperty("--mike-safe-bottom", "\(insets.bottom)px");
              window.dispatchEvent(new CustomEvent("mike:safe-area", { detail: { top: \(insets.top), bottom: \(insets.bottom) } }));
            })();
            """
            webView.evaluateJavaScript(script, completionHandler: nil)
        }
        if immediate {
            apply()
            return
        }
        let work = DispatchWorkItem(block: apply)
        safeAreaDebounce = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.04, execute: work)
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        pushSafeAreaInsets(immediate: lastSafeTop < 0)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        if let veil = launchVeilView {
            view.bringSubviewToFront(veil)
        }
        pushSafeAreaInsets(immediate: lastSafeTop < 0)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if let webView {
            configureScrollView(in: webView)
        }
        if !launchVeilDismissed && launchVeilFallback == nil {
            let work = DispatchWorkItem { [weak self] in
                self?.completeLaunchRevealIfReady(force: true)
            }
            launchVeilFallback = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 4.5, execute: work)
        }
        pushSafeAreaInsets(immediate: true)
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
        if !visible {
            if webView.scrollView.zoomScale != 1.0 {
                webView.scrollView.setZoomScale(1.0, animated: false)
            }
            if webView.scrollView.contentOffset != .zero {
                webView.scrollView.setContentOffset(.zero, animated: false)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) { [weak webView] in
                guard let sv = webView?.scrollView else { return }
                if sv.zoomScale != 1.0 {
                    sv.setZoomScale(1.0, animated: false)
                }
                if sv.contentOffset != .zero {
                    sv.setContentOffset(.zero, animated: false)
                }
            }
        }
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
        scrollOffsetObservation?.invalidate()
    }
}

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        let launchCanvas = UIColor(named: "LaunchCanvas") ?? UIColor { traits in
            traits.userInterfaceStyle == .dark
                ? UIColor(red: 0.0745, green: 0.1216, blue: 0.1412, alpha: 1.0)
                : UIColor(red: 0.9647, green: 0.9686, blue: 0.9569, alpha: 1.0)
        }
        window = UIWindow(windowScene: windowScene)
        window?.backgroundColor = launchCanvas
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
