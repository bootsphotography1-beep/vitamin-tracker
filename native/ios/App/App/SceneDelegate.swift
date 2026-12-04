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

/// iPad only (R6-NATIVE): the page tells native when its document is scroll-locked (a modal, drawer or
/// the context panel set `html { overflow-y: hidden }` in desktop.css). A message with `reset: true` is
/// posted by every new document (reload, navigation, web-content-process restart) so no keyboard or
/// lock state survives into it.
private final class MikeScrollLock: NSObject, WKScriptMessageHandler {
    weak var controller: MikeBridgeViewController?
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let body = message.body as? [String: Any] else { return }
        let locked = (body["locked"] as? Bool) ?? false
        let reset = (body["reset"] as? Bool) ?? false
        DispatchQueue.main.async { [weak self] in
            if reset { self?.controller?.resetKeyboardState(notifyWeb: false) }
            self?.controller?.setPadScrollLocked(locked)
        }
    }
}

final class MikeBridgeViewController: CAPBridgeViewController {
    var onAppReady: (() -> Void)?

    fileprivate static var launchCanvasColor: UIColor {
        if let named = UIColor(named: "LaunchCanvas") { return named }
        return UIColor { trait in
            trait.userInterfaceStyle == .dark
                ? UIColor(red: 0.054902, green: 0.062745, blue: 0.070588, alpha: 1.0)
                : UIColor(red: 0.956863, green: 0.960784, blue: 0.964706, alpha: 1.0)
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
    // iPad only: while the keyboard is up, WKWebView lets the scroll view pan by the keyboard's inset
    // (about 400 pt) even when a modal has locked the page (html overflow hidden), which drags a
    // fixed sheet out of place. The pan is clamped to the document's own range (or the offset the page
    // already had when the keyboard opened, if the document is locked).
    private var padKeyboardVisible = false
    private var padKeyboardBaseOffsetY: CGFloat = 0
    // iPad only: while the page reports a scroll lock (open modal / drawer) the WebView's scroll view
    // takes no user scrolling, so a swipe on the backdrop cannot pan the page (and with it, with the
    // keyboard up, the fixed sheet). WebKit's own programmatic reveal of a focused field still works.
    private let scrollLockHandler = MikeScrollLock()
    private var padScrollLocked = false
    private var lastSafeTop: CGFloat = -1
    private var lastSafeBottom: CGFloat = -1

    // iPhone stays portrait-only; iPad rotates freely (matches Info.plist).
    private var isPad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        isPad ? .all : .portrait
    }

    override var preferredInterfaceOrientationForPresentation: UIInterfaceOrientation {
        .portrait
    }

    override var shouldAutorotate: Bool {
        isPad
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

        // Stone & Tide splash (HANDOFF §5): one soft accent-soft glow (260 x 260,
        // #12292B dark / #E3F1F2 light) behind the 150 x 150 LaunchMark. The mark
        // sits at centerY - 38, exactly where LaunchScreen.storyboard and the web
        // cold-start splash put it, so nothing moves between the three layers.
        let auraContainer = UIView()
        auraContainer.translatesAutoresizingMaskIntoConstraints = false
        auraContainer.isUserInteractionEnabled = false

        let glowColor = UIColor { trait in
            trait.userInterfaceStyle == .dark
                ? UIColor(red: 0.070588, green: 0.160784, blue: 0.168627, alpha: 1.0) // #12292B
                : UIColor(red: 0.890196, green: 0.945098, blue: 0.949020, alpha: 1.0) // #E3F1F2
        }
        let glow = CAGradientLayer()
        glow.type = .radial
        glow.colors = [
            glowColor.resolvedColor(with: traitCollection).cgColor,
            glowColor.resolvedColor(with: traitCollection).withAlphaComponent(0).cgColor,
        ]
        glow.locations = [0.35, 1]
        glow.startPoint = CGPoint(x: 0.5, y: 0.5)
        glow.endPoint = CGPoint(x: 1.0, y: 1.0)
        glow.frame = CGRect(x: 0, y: 0, width: 260, height: 260)
        auraContainer.layer.addSublayer(glow)

        let markView = UIImageView(image: UIImage(named: "LaunchMark"))
        markView.contentMode = .scaleAspectFit
        markView.translatesAutoresizingMaskIntoConstraints = false

        veil.addSubview(auraContainer)
        veil.addSubview(markView)
        view.addSubview(veil)

        NSLayoutConstraint.activate([
            veil.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            veil.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            veil.topAnchor.constraint(equalTo: view.topAnchor),
            veil.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            // Glow is centred on the mascot + wordmark group (centerY - 18).
            auraContainer.centerXAnchor.constraint(equalTo: veil.centerXAnchor),
            auraContainer.centerYAnchor.constraint(equalTo: veil.centerYAnchor, constant: -18),
            auraContainer.widthAnchor.constraint(equalToConstant: 260),
            auraContainer.heightAnchor.constraint(equalToConstant: 260),

            markView.centerXAnchor.constraint(equalTo: veil.centerXAnchor),
            markView.centerYAnchor.constraint(equalTo: veil.centerYAnchor, constant: -38),
            markView.widthAnchor.constraint(equalToConstant: 150),
            markView.heightAnchor.constraint(equalToConstant: 150),
        ])

        launchVeilView = veil
        launchMarkView = markView
        launchAuraView = auraContainer

        // No intro animation and no minimum hold of its own: the web cold-start
        // splash owns the 600 ms minimum, so the veil only waits for web first
        // paint and then dissolves. (No double hold, no jump.)
        launchSequenceDone = true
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
        launchMarkView = nil
        launchAuraView = nil
        if UIAccessibility.isReduceMotionEnabled {
            veil.removeFromSuperview()
            return
        }
        // Release touch blocking as soon as the app becomes visible during fade-out.
        // The web splash underneath is laid out identically, so this is a plain
        // dissolve with no movement.
        veil.isUserInteractionEnabled = false
        UIView.animate(withDuration: 0.24, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
            veil.alpha = 0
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
            installScrollLock(in: webView)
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

    /// iPhone: the phone shell scrolls an inner DOM element (.scroll-viewport), so the WKWebView's own
    /// scroll view stays locked and pinned at the origin.
    /// iPad (R5-NATIVESCROLL): the desktop/tablet shell (>= 768 pt, always the case on iPad because
    /// UIRequiresFullScreen disables Split View and Slide Over) scrolls the DOCUMENT (desktop.css,
    /// 3a4ab99), which is the WKWebView's scroll view. So on iPad it is enabled: vertical only, with the
    /// system rubber band and momentum, no horizontal pan, no zoom. The safe area stays with CSS
    /// (--safe-top), so the automatic content inset stays .never (no double top inset).
    private func configureScrollView(in webView: WKWebView) {
        webView.allowsBackForwardNavigationGestures = false
        let sv = webView.scrollView
        sv.showsHorizontalScrollIndicator = false
        sv.showsVerticalScrollIndicator = false
        sv.contentInsetAdjustmentBehavior = .never
        sv.alwaysBounceHorizontal = false
        sv.minimumZoomScale = 1.0
        sv.maximumZoomScale = 1.0
        if isPad {
            sv.isScrollEnabled = !padScrollLocked
            sv.bounces = true
            sv.alwaysBounceVertical = false
            sv.isDirectionalLockEnabled = true
            sv.keyboardDismissMode = .none
        } else {
            sv.bounces = false
            sv.alwaysBounceVertical = false
            // All scrolling happens inside inner DOM scroll containers (.scroll-viewport,
            // .estimator-scroll, .fm-overlay, .mike-nt-scroll). Locking the outer WKWebView
            // scrollView prevents iOS from panning contentOffset.y when a keyboard opens inside
            // a modal and leaving the top bar stuck underneath the status bar after dismissal.
            sv.isScrollEnabled = false
        }
        if sv.zoomScale != 1.0 {
            sv.setZoomScale(1.0, animated: false)
        }
        if !isPad && sv.contentOffset != .zero {
            sv.setContentOffset(.zero, animated: false)
        }
        // Block-based KVO auto-invalidates on deinit and never double-registers
        // across repeated viewDidAppear calls (e.g. after camera/library dismissal).
        // iPhone pins the origin; iPad lets the document scroll vertically and only pins x.
        if scrollOffsetObservation == nil {
            scrollOffsetObservation = sv.observe(\.contentOffset, options: [.new]) { [weak self] scrollView, _ in
                guard scrollView.zoomScale <= 1.01 else { return }
                if let self, self.isPad {
                    var target = scrollView.contentOffset
                    if target.x != 0 { target.x = 0 }
                    if !self.padScrollLocked && self.padKeyboardVisible {
                        let documentMaxY = scrollView.contentSize.height - scrollView.bounds.height
                        let maxY = max(documentMaxY, self.padKeyboardBaseOffsetY)
                        if target.y > maxY { target.y = maxY }
                    }
                    if target != scrollView.contentOffset { scrollView.contentOffset = target }
                } else if scrollView.contentOffset.x != 0 || scrollView.contentOffset.y != 0 {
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
    private func installScrollLock(in webView: WKWebView) {
        guard isPad else { return } // iPhone never scrolls the document: nothing to freeze, nothing injected.
        scrollLockHandler.controller = self
        let content = webView.configuration.userContentController
        content.add(scrollLockHandler, name: "mikeScrollLock")
        content.addUserScript(WKUserScript(source: """
            (() => {
                const handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.mikeScrollLock;
                if (!handler) return;
                let last = null;
                let queued = false;
                function post(locked, reset) {
                    try { handler.postMessage({ locked: locked, reset: reset }); } catch (e) {}
                }
                function check() {
                    queued = false;
                    const root = document.documentElement;
                    if (!root) return;
                    const locked = getComputedStyle(root).overflowY === "hidden";
                    if (locked !== last) { last = locked; post(locked, false); }
                }
                function schedule() {
                    if (queued) return;
                    queued = true;
                    requestAnimationFrame(check);
                }
                // A new document: drop any keyboard or lock state native still holds.
                post(false, true);
                new MutationObserver(schedule).observe(document, {
                    childList: true, subtree: true, attributes: true,
                    attributeFilter: ["open", "aria-modal", "data-context-open", "hidden"],
                });
                window.addEventListener("resize", schedule);
                window.addEventListener("load", schedule);
                window.addEventListener("pageshow", schedule);
                schedule();
            })();
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    /// Called from the page (MikeScrollLock). The offset is taken when the lock begins.
    func setPadScrollLocked(_ locked: Bool) {
        guard isPad else { return }
        padScrollLocked = locked
        webView?.scrollView.isScrollEnabled = !locked
    }

    /// Forget the iPad keyboard clamp (the keyboard may be gone while the scene is away, and a new
    /// document starts without one). `notifyWeb` also tells the page the keyboard is closed.
    func resetKeyboardState(notifyWeb: Bool) {
        padKeyboardVisible = false
        padKeyboardBaseOffsetY = 0
        guard notifyWeb, isPad, let webView = webView else { return }
        // Backgrounding with the keyboard up can leave WebKit's visual viewport shifted when the
        // keyboard returns (the sheet's Close ends up above the screen). End editing now so the page
        // comes back with the keyboard closed and its viewport whole; the user taps the field again.
        view.endEditing(true)
        webView.evaluateJavaScript("""
        (() => {
          window.__mikeKeyboardVisible = false;
          window.dispatchEvent(new CustomEvent('mike:keyboard', { detail: { visible: false } }));
        })();
        """, completionHandler: nil)
    }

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
        if isPad {
            if visible && !padKeyboardVisible {
                padKeyboardBaseOffsetY = webView.scrollView.contentOffset.y
            }
            padKeyboardVisible = visible
        }
        if !visible {
            if webView.scrollView.zoomScale != 1.0 {
                webView.scrollView.setZoomScale(1.0, animated: false)
            }
            // iPad scrolls the document, so the page keeps its place when the keyboard closes.
            let pinOrigin = !isPad
            if pinOrigin && webView.scrollView.contentOffset != .zero {
                webView.scrollView.setContentOffset(.zero, animated: false)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) { [weak webView] in
                guard let sv = webView?.scrollView else { return }
                if sv.zoomScale != 1.0 {
                    sv.setZoomScale(1.0, animated: false)
                }
                if pinOrigin && sv.contentOffset != .zero {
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

    /// The keyboard clamp must not outlive the keyboard: resign active drops the native clamp only
    /// (a transient resign, e.g. Control Center, can leave the keyboard up); entering the background
    /// also tells the page the keyboard is closed.
    func sceneWillResignActive(_ scene: UIScene) {
        (window?.rootViewController as? MikeBridgeViewController)?.resetKeyboardState(notifyWeb: false)
    }

    func sceneDidEnterBackground(_ scene: UIScene) {
        (window?.rootViewController as? MikeBridgeViewController)?.resetKeyboardState(notifyWeb: true)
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
