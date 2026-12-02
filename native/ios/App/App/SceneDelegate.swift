import UIKit
import WebKit
import Capacitor
import UserNotifications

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
            self?.controller?.onAppReady?()
        }
    }
}

final class MikeBridgeViewController: CAPBridgeViewController {
    var onAppReady: (() -> Void)?

    fileprivate static var launchCanvasColor: UIColor {
        if let named = UIColor(named: "LaunchCanvas") { return named }
        return UIColor { trait in
            trait.userInterfaceStyle == .dark
                ? UIColor(red: 0.047059, green: 0.054902, blue: 0.062745, alpha: 1.0)
                : UIColor(red: 0.964706, green: 0.964706, blue: 0.956863, alpha: 1.0)
        }
    }

    private let safeAreaHandler = MikeSafeArea()
    private let firstPaintHandler = MikeFirstPaint()
    private var launchVeilView: UIView?
    private var launchMarkView: UIImageView?
    private var launchAuraView: UIView?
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
        veil.isUserInteractionEnabled = true
        veil.translatesAutoresizingMaskIntoConstraints = false

        // Luma minimal luminous aura: 220x220 container with 3 radial soft lobes.
        let auraContainer = UIView()
        auraContainer.translatesAutoresizingMaskIntoConstraints = false
        auraContainer.isUserInteractionEnabled = false
        auraContainer.alpha = 0
        auraContainer.transform = CGAffineTransform(scaleX: 0.84, y: 0.84)

        let isDark = traitCollection.userInterfaceStyle == .dark
        let coralAlpha: CGFloat = isDark ? 0.42 : 0.50
        let amberAlpha: CGFloat = isDark ? 0.40 : 0.46
        let emeraldAlpha: CGFloat = isDark ? 0.38 : 0.44

        func radialLayer(center: CGPoint, color: UIColor, alpha: CGFloat) -> CAGradientLayer {
            let layer = CAGradientLayer()
            layer.type = .radial
            layer.colors = [color.withAlphaComponent(alpha).cgColor, color.withAlphaComponent(0).cgColor]
            layer.locations = [0, 1]
            layer.startPoint = center
            // Radius reaches only the nearest edge so every edge fades to transparent.
            let minEdge = min(center.x, 1.0 - center.x, center.y, 1.0 - center.y)
            layer.endPoint = CGPoint(x: center.x, y: center.y + minEdge)
            layer.frame = CGRect(x: 0, y: 0, width: 220, height: 220)
            return layer
        }

        let coral = UIColor(red: 1.0, green: 0.4353, blue: 0.3490, alpha: 1.0) // #FF6F59
        let amber = UIColor(red: 0.9608, green: 0.6824, blue: 0.2706, alpha: 1.0) // #F5AE45
        let emerald = UIColor(red: 0.2196, green: 0.8196, blue: 0.5804, alpha: 1.0) // #38D194

        let lobe1 = radialLayer(center: CGPoint(x: 0.35, y: 0.35), color: coral, alpha: coralAlpha)
        let lobe2 = radialLayer(center: CGPoint(x: 0.42, y: 0.66), color: amber, alpha: amberAlpha)
        let lobe3 = radialLayer(center: CGPoint(x: 0.66, y: 0.60), color: emerald, alpha: emeraldAlpha)

        auraContainer.layer.addSublayer(lobe1)
        auraContainer.layer.addSublayer(lobe2)
        auraContainer.layer.addSublayer(lobe3)

        let markView = UIImageView(image: UIImage(named: "LaunchMark"))
        markView.contentMode = .scaleAspectFit
        markView.translatesAutoresizingMaskIntoConstraints = false
        // The mark springs in from 92% while the aura blooms behind it.
        markView.alpha = 0.85
        markView.transform = CGAffineTransform(scaleX: 0.92, y: 0.92)

        veil.addSubview(auraContainer)
        veil.addSubview(markView)
        view.addSubview(veil)

        NSLayoutConstraint.activate([
            veil.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            veil.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            veil.topAnchor.constraint(equalTo: view.topAnchor),
            veil.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            auraContainer.centerXAnchor.constraint(equalTo: veil.centerXAnchor),
            auraContainer.centerYAnchor.constraint(equalTo: veil.centerYAnchor),
            auraContainer.widthAnchor.constraint(equalToConstant: 220),
            auraContainer.heightAnchor.constraint(equalToConstant: 220),

            markView.centerXAnchor.constraint(equalTo: veil.centerXAnchor),
            markView.centerYAnchor.constraint(equalTo: veil.centerYAnchor),
            markView.widthAnchor.constraint(equalToConstant: 104),
            markView.heightAnchor.constraint(equalToConstant: 108),
        ])

        launchVeilView = veil
        launchMarkView = markView
        launchAuraView = auraContainer

        if UIAccessibility.isReduceMotionEnabled {
            launchSequenceDone = true
            auraContainer.alpha = 1
            auraContainer.transform = .identity
            markView.alpha = 1
            markView.transform = .identity
            return
        }

        // Keep the storyboard mark aligned while the aura blooms behind it.
        UIView.animate(withDuration: 0.55, delay: 0, options: [.curveEaseOut]) {
            auraContainer.alpha = 1
            auraContainer.transform = CGAffineTransform(scaleX: 1.04, y: 1.04)
        }
        UIView.animate(
            withDuration: 0.55,
            delay: 0,
            usingSpringWithDamping: 0.82,
            initialSpringVelocity: 0.4,
            options: [.curveEaseOut]
        ) {
            markView.alpha = 1
            markView.transform = .identity
        } completion: { [weak self] _ in
            guard let self, !self.launchVeilDismissed else { return }
            // Hold a brief beat so the bloom lands before the veil dissolves.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self] in
                guard let self, !self.launchVeilDismissed else { return }
                self.launchSequenceDone = true
                self.completeLaunchRevealIfReady()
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
        launchVeilView = nil
        let markView = launchMarkView
        let auraView = launchAuraView
        launchMarkView = nil
        launchAuraView = nil
        if UIAccessibility.isReduceMotionEnabled {
            veil.removeFromSuperview()
            return
        }
        // Release touch blocking as soon as the app becomes visible during fade-out.
        veil.isUserInteractionEnabled = false
        UIView.animate(withDuration: 0.32, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
            veil.alpha = 0
            // A gentle bloom-out: the mark and its aura grow as they dissolve.
            markView?.transform = CGAffineTransform(scaleX: 1.06, y: 1.06)
            auraView?.transform = CGAffineTransform(scaleX: 1.06, y: 1.06)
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
        bridge?.registerPluginInstance(MikeNotificationsPlugin())
        bridge?.registerPluginInstance(MikeAuthPlugin())
        bridge?.registerPluginInstance(MikeSpeechPlugin())
        bridge?.registerPluginInstance(MikeSharePlugin())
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

private final class MikeMealDeepLinkHandler: NSObject, NotificationHandlerProtocol {
    weak var sceneDelegate: SceneDelegate?

    func willPresent(notification: UNNotification) -> UNNotificationPresentationOptions {
        notification.request.content.categoryIdentifier == MikeNotificationsPlugin.categoryIdentifier
            ? [.banner, .list, .sound]
            : []
    }

    func didReceive(response: UNNotificationResponse) {
        DispatchQueue.main.async { [weak self] in
            self?.sceneDelegate?.handleNotificationResponse(response)
        }
    }
}

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private let mealDeepLinkHandler = MikeMealDeepLinkHandler()
    private var pendingMealDeepLinks: [String?] = []
    private var handledNotificationIDs = Set<String>()
    private var isAppReady = false

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.backgroundColor = MikeBridgeViewController.launchCanvasColor
        let controller = MikeBridgeViewController()
        controller.onAppReady = { [weak self] in self?.flushPendingDeepLinks() }
        window?.rootViewController = controller
        window?.makeKeyAndVisible()

        mealDeepLinkHandler.sceneDelegate = self
        controller.bridge?.notificationRouter.localNotificationHandler = mealDeepLinkHandler

        for context in connectionOptions.urlContexts {
            handleURL(context.url)
        }
        if let response = connectionOptions.notificationResponse {
            handleNotificationResponse(response)
        }

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        for context in URLContexts {
            handleURL(context.url)
        }
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }

    private func handleURL(_ url: URL) {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              components.scheme == "mike", components.host == "log",
              components.path.isEmpty, components.user == nil, components.port == nil else { return }
        let query = components.queryItems ?? []
        if query.isEmpty {
            queueOrDispatch(meal: nil)
        } else if query.count == 1, query[0].name == "meal", let meal = query[0].value,
                  ["breakfast", "lunch", "dinner", "snacks"].contains(meal) {
            queueOrDispatch(meal: meal)
        }
    }

    fileprivate func handleNotificationResponse(_ response: UNNotificationResponse) {
        let request = response.notification.request
        let action = response.actionIdentifier
        guard request.content.categoryIdentifier == MikeNotificationsPlugin.categoryIdentifier,
              action == UNNotificationDefaultActionIdentifier || action == MikeNotificationsPlugin.logMealActionIdentifier,
              handledNotificationIDs.insert(request.identifier).inserted else { return }
        if let link = request.content.userInfo["deepLink"] as? String, let url = URL(string: link) {
            handleURL(url)
        } else {
            queueOrDispatch(meal: nil)
        }
    }

    private func queueOrDispatch(meal: String?) {
        if isAppReady, let controller = window?.rootViewController as? MikeBridgeViewController,
           let webView = controller.webView {
            dispatchDeepLink(meal: meal, webView: webView)
        } else {
            pendingMealDeepLinks.append(meal)
        }
    }

    private func flushPendingDeepLinks() {
        guard let controller = window?.rootViewController as? MikeBridgeViewController,
              let webView = controller.webView else { return }
        isAppReady = true
        for meal in pendingMealDeepLinks {
            dispatchDeepLink(meal: meal, webView: webView)
        }
        pendingMealDeepLinks.removeAll()
    }

    private func dispatchDeepLink(meal: String?, webView: WKWebView) {
        webView.callAsyncJavaScript(
            "window.dispatchEvent(new CustomEvent('mike:deep-link', { detail: { meal } }));",
            arguments: ["meal": (meal as Any?) ?? NSNull()],
            in: nil, in: .page, completionHandler: nil
        )
    }
}
