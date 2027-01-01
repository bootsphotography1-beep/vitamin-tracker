import UIKit
import WebKit
import Capacitor
import Security
import UserNotifications
import WidgetKit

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

/// WKWebView puts a "previous / next / done" bar above the keyboard for every web field. Mike's fields stand
/// alone, so the arrows do nothing useful and the bar sat on a black band that cut the sheet off. UIKit asks
/// the web view for its `inputAccessoryView`; returning nil removes the bar. A tap outside the field still
/// closes the keyboard, which matters for the number pads (they have no return key). The workout logger never
/// raises this keyboard for weight and reps: it has its own number pad (SetKeypad.tsx).
private final class MikeWebView: WKWebView {
    override var inputAccessoryView: UIView? { nil }
}

/// The Capacitor bridge view controller for Mike.
///
/// It exists for one reason: the `MikeHealth`, `MikeHeartStrap` and `MikeBarcode` plugins ship
/// inside the APP target, not inside a plugin package. App-local plugins are
/// therefore not in Capacitor's auto-registration list, so the bridge has to
/// be told about them by hand. Registering them here means each plugin is
/// registered on BOTH paths that can create the bridge — the storyboard's
/// initial view controller and the one this scene delegate installs — so
/// `window.Capacitor.Plugins.MikeHealth`, `...MikeHeartStrap` and `...MikeBarcode` exist either way.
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
        // "splash": the web cold-start splash has painted under the veil, so the
        // veil can lift. The app itself is not up yet, so queued deep links wait
        // for the app's own (empty) first-paint message.
        let splashOnly = (message.body as? String) == "splash"
        DispatchQueue.main.async { [weak self] in
            self?.controller?.dismissLaunchVeil()
            self?.controller?.refreshSafeAreaInsets()
            if !splashOnly { self?.controller?.onAppReady?() }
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

/// Keychain-backed anonymous install identifier and signed-in account UUID.
/// Persists across app launches, WKWebView storage eviction and reinstalls on
/// the same device. Holds only opaque UUIDs already declared in PrivacyInfo
/// (`DeviceID` / `UserID`, never PII or health data); rotated/cleared on an
/// explicit user sign-out or account deletion.
final class MikeAnalyticsInstallId: NSObject, WKScriptMessageHandler {
    private static let service = "com.bootsphotography.Mike.analytics"
    private static let account = "anonymous_install_id"
    private static let identifiedUserAccount = "identified_user_id"
    private static let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._:-")

    static func read() -> String? {
        readKeychainValue(account: account)
    }

    static func write(_ id: String) {
        writeKeychainValue(id, account: account)
    }

    static func readIdentifiedUserId() -> String? {
        guard let value = readKeychainValue(account: identifiedUserAccount),
              UUID(uuidString: value) != nil else {
            return nil
        }
        return value
    }

    static func writeIdentifiedUserId(_ id: String) {
        let clean = id.trimmingCharacters(in: .whitespacesAndNewlines)
        guard UUID(uuidString: clean) != nil else { return }
        writeKeychainValue(clean, account: identifiedUserAccount)
    }

    static func clearIdentifiedUserId() {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: identifiedUserAccount,
        ]
        SecItemDelete(query as CFDictionary)
    }

    private static func readKeychainValue(account: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        guard status == errSecSuccess,
              let data = item as? Data,
              let value = String(data: data, encoding: .utf8),
              isValid(value) else {
            return nil
        }
        return value
    }

    private static func writeKeychainValue(_ id: String, account: String) {
        guard isValid(id), let data = id.data(using: .utf8) else { return }
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let updateStatus = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if updateStatus == errSecItemNotFound {
            var addQuery = query
            for (k, v) in attributes { addQuery[k] = v }
            SecItemAdd(addQuery as CFDictionary, nil)
        }
    }

    private static func isValid(_ value: String) -> Bool {
        if value.hasPrefix("$device:") { return UUID(uuidString: String(value.dropFirst(8))) != nil }
        guard value.count >= 4 && value.count <= 128 else { return false }
        return value.unicodeScalars.allSatisfy { allowed.contains($0) }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame,
              let body = message.body as? [String: Any],
              let id = body["id"] as? String else { return }
        Self.write(id.trimmingCharacters(in: .whitespacesAndNewlines))
    }
}

final class MikeBridgeViewController: CAPBridgeViewController {
    var onAppReady: (() -> Void)?

    fileprivate static var launchCanvasColor: UIColor {
        UIColor { trait in
            trait.userInterfaceStyle == .dark
                ? UIColor(red: 0, green: 0, blue: 0, alpha: 1)
                : UIColor(red: 1, green: 1, blue: 1, alpha: 1)
        }
    }

    private let safeAreaHandler = MikeSafeArea()
    private let firstPaintHandler = MikeFirstPaint()
    private let analyticsInstallIdHandler = MikeAnalyticsInstallId()
    private var launchVeilView: UIView?
    private var launchMarkView: UIImageView?
    private var launchVeilFallback: DispatchWorkItem?
    private var launchSequenceDone = false
    private var webFirstPaintReady = false
    private var launchVeilDismissed = false
    private var launchRevealAnnounced = false
    /// Set when a cold start arrived from a widget (`mike://today` and the like), `mike://log`, `mike://gaps` or a Mike notification, so the web splash plays its compressed 0.75x opening.
    var launchedFromDeepLink = false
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

    // AC12: the Sleep page's two landscape islands ask `MikeOrientation` for a real
    // landscape screen and hand the app back to portrait when they close. The lock
    // is one shared flag (`MikeOrientationLock`), read here and by the app delegate,
    // so the two masks UIKit intersects can never disagree. Every other screen keeps
    // `.portrait` on iPhone, so turning the phone sideways there changes nothing.
    // iPad is never narrowed — it keeps `UISupportedInterfaceOrientations~ipad`.
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        MikeOrientationLock.currentMask
    }

    override var preferredInterfaceOrientationForPresentation: UIInterfaceOrientation {
        !isPad && MikeOrientationLock.isLandscape ? .landscapeRight : .portrait
    }

    /// Autorotation stays ON and the mask does the locking: while the iPhone mask is
    /// `.portrait` the phone still cannot rotate, and while it is `.landscape` the
    /// plugin's programmatic geometry request (and the rotate back to portrait when
    /// the island closes) is honoured instead of being dropped.
    override var shouldAutorotate: Bool {
        true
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

        // Mike's app-icon mark at rest: the veil
        // shows the static first frame of the web cold-start splash (theme
        // canvas and the mark at 132 pt in one transparent 176 x 176
        // image) and nothing else, so the system LaunchScreen.storyboard, this
        // veil and the first WKWebView frame are the same picture. It sits at
        // the centre of the screen and starts to move once the veil lifts.
        // Images: scripts/make-launch-mark.mjs.
        //
        // Two images, one picture: "LaunchMarkVeil" holds the sRGB pixels
        // (tagged sRGB; UIKit and the web view colour-manage them identically).
        // "LaunchMark", which the system LaunchScreen.storyboard draws,
        // holds the same picture with its pixels converted sRGB -> Display P3:
        // the launch-screen renderer draws image pixels as Display P3 without
        // colour matching, so it needs P3 numbers to land on the same colours
        // (measured on a signed Release build: mascot (65,224,172) in the web
        // view; the sRGB pixels came out (0,227,168) in the launch screen, the
        // P3 pixels come out (63,223,171)).
        let markView = UIImageView(image: UIImage(named: "LaunchMarkVeil"))
        markView.contentMode = .scaleAspectFit
        markView.translatesAutoresizingMaskIntoConstraints = false

        veil.addSubview(markView)
        view.addSubview(veil)

        NSLayoutConstraint.activate([
            veil.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            veil.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            veil.topAnchor.constraint(equalTo: view.topAnchor),
            veil.bottomAnchor.constraint(equalTo: view.bottomAnchor),

            markView.centerXAnchor.constraint(equalTo: veil.centerXAnchor),
            markView.centerYAnchor.constraint(equalTo: veil.centerYAnchor),
            markView.widthAnchor.constraint(equalToConstant: 176),
            markView.heightAnchor.constraint(equalToConstant: 176),
        ])

        launchVeilView = veil
        launchMarkView = markView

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
        performLaunchReveal()
    }

    /// The web layer posts "splash" from its second animation frame, before
    /// that frame is necessarily on screen in this process. Dissolving the veil
    /// that instant could fade it into the empty canvas for several frames and
    /// then pop the splash in (measured on cold simulator launches: the mark
    /// faded, 2 to 12 blank frames, then the splash or the finished Welcome
    /// ring appeared). So the veil only starts to lift once a snapshot of the
    /// web view shows the splash (anything but the bare canvas) where the ring
    /// is. The reveal is announced to the web layer in the same main-thread turn
    /// the dissolve starts, so t = 0 of the web motion is when the veil starts to lift; announcing it
    /// first ran the web timeline for the length of the snapshot poll (100 ms or
    /// more) hidden under the opaque veil. A 1 s bound keeps a stuck web view
    /// from holding the veil.
    private func performLaunchReveal() {
        var lifted = false
        let lift: () -> Void = { [weak self] in
            guard !lifted else { return }
            lifted = true
            self?.announceLaunchReveal {}
            self?.dissolveLaunchVeil()
        }
        whenWebSplashIsPainted(attempt: 0, then: lift)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0, execute: lift)
    }

    /// Polls (every 50 ms, at most 16 times) a small snapshot of the web view's
    /// ring box until it holds something other than the canvas colour.
    private func whenWebSplashIsPainted(attempt: Int, then done: @escaping () -> Void) {
        guard let webView, attempt < 16 else { return done() }
        let configuration = WKSnapshotConfiguration()
        let side: CGFloat = 176
        configuration.rect = CGRect(
            x: webView.bounds.midX - side / 2,
            y: webView.bounds.midY - side / 2,
            width: side,
            height: side
        )
        configuration.snapshotWidth = 44
        let canvas = Self.launchCanvasColor.resolvedColor(with: webView.traitCollection)
        webView.takeSnapshot(with: configuration) { [weak self] image, _ in
            DispatchQueue.main.async {
                if let image, Self.snapshotHasInk(image, canvas: canvas) {
                    done()
                    return
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                    guard let self else { return done() }
                    self.whenWebSplashIsPainted(attempt: attempt + 1, then: done)
                }
            }
        }
    }

    /// True when enough pixels differ from the canvas colour to be the ring.
    private static func snapshotHasInk(_ image: UIImage, canvas: UIColor) -> Bool {
        guard let cgImage = image.cgImage else { return true }
        let width = 44
        let height = 44
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                data: &pixels, width: width, height: height, bitsPerComponent: 8,
                bytesPerRow: width * 4, space: space,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else { return true }
        context.draw(cgImage, in: CGRect(x: 0, y: 0, width: width, height: height))
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        canvas.getRed(&r, green: &g, blue: &b, alpha: &a)
        let cr = Int(r * 255), cg = Int(g * 255), cb = Int(b * 255)
        var differing = 0
        for index in stride(from: 0, to: pixels.count, by: 4) {
            let delta = abs(Int(pixels[index]) - cr) + abs(Int(pixels[index + 1]) - cg) + abs(Int(pixels[index + 2]) - cb)
            if delta > 24 { differing += 1 }
        }
        return differing > 30
    }

    private func dissolveLaunchVeil() {
        guard let veil = launchVeilView else { return }
        launchVeilView = nil
        launchMarkView = nil
        if UIAccessibility.isReduceMotionEnabled {
            veil.removeFromSuperview()
            return
        }
        // Release touch blocking as soon as the app becomes visible during fade-out.
        // The web splash underneath is laid out identically (same image, same
        // place), so this is a plain dissolve with no movement; the first-launch
        // hand-off waits for it to finish before the ring starts to glide.
        veil.isUserInteractionEnabled = false
        UIView.animate(withDuration: 0.24, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
            veil.alpha = 0
        } completion: { _ in
            veil.removeFromSuperview()
        }
    }

    /// Tells the web layer the veil is lifting, so the cold-start splash starts
    /// its own motion (the hop, the wordmark's letter-by-letter reveal) where it
    /// can be seen instead of under the opaque veil. Sent once; the flag also
    /// covers a splash that mounts after the event.
    private func announceLaunchReveal(completion: @escaping () -> Void) {
        guard !launchRevealAnnounced, let webView else {
            completion()
            return
        }
        launchRevealAnnounced = true
        let deepLinkLine = launchedFromDeepLink ? "window.__mikeLaunchDeepLink = true;\n" : ""
        webView.evaluateJavaScript("""
        (() => {
          \(deepLinkLine)window.__mikeLaunchReveal = true;
          window.dispatchEvent(new Event('mike:launch-reveal'));
        })();
        """) { _, _ in
            DispatchQueue.main.async(execute: completion)
        }
    }

    /// Mike's own web view, so the form accessory bar can be turned off (see `MikeWebView`).
    override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        MikeWebView(frame: frame, configuration: configuration)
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
            installAnalyticsInstallId(in: webView)
            installKeyboardVisibility(in: webView)
            installScrollLock(in: webView)
            installSafeArea(in: webView)
            configureScrollView(in: webView)
        }
        bridge?.registerPluginInstance(MikeHealthPlugin())
        bridge?.registerPluginInstance(MikeHeartStrapPlugin())
        bridge?.registerPluginInstance(MikeBarcodePlugin())
        bridge?.registerPluginInstance(MikeFoodVisionPlugin())
        bridge?.registerPluginInstance(MikeFoundationModelsPlugin())
        bridge?.registerPluginInstance(MikeTier0Plugin())
        bridge?.registerPluginInstance(MikeNotificationsPlugin())
        bridge?.registerPluginInstance(MikeWorkoutPlugin())
        bridge?.registerPluginInstance(MikeWatchPlugin())
        bridge?.registerPluginInstance(MikeAuthPlugin())
        bridge?.registerPluginInstance(MikeSpeechPlugin())
        bridge?.registerPluginInstance(MikeSharePlugin())
        bridge?.registerPluginInstance(MikeOrientationPlugin())
        bridge?.registerPluginInstance(MikeRevenueCatPlugin())
        bridge?.registerPluginInstance(MikeDiagnosticsPlugin())
        // The web layer only offers "Fullscreen tutorial" when this plugin is there.
        if #available(iOS 18, *) { bridge?.registerPluginInstance(MikeTutorialPlugin()) }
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

    private func pushSafeAreaInsets(immediate: Bool = false, force: Bool = false) {
        safeAreaDebounce?.cancel()
        let apply = { [weak self] in
            guard let self = self, let webView = self.webView else { return }
            let insets = self.currentSafeAreaInsets()
            if !force && insets.top == self.lastSafeTop && insets.bottom == self.lastSafeBottom { return }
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

    func refreshSafeAreaInsets() {
        pushSafeAreaInsets(immediate: true, force: true)
    }

    private func installAnalyticsInstallId(in webView: WKWebView) {
        let content = webView.configuration.userContentController
        content.add(analyticsInstallIdHandler, name: "mikeAnalyticsId")
        let storedLiteral: String
        if let existing = MikeAnalyticsInstallId.read(),
           let encoded = try? JSONSerialization.data(withJSONObject: [existing]),
           let json = String(data: encoded, encoding: .utf8) {
            storedLiteral = "\(json)[0]"
        } else {
            storedLiteral = "null"
        }
        // Xcode Cloud can change CFBundleVersion after the web bundle is built.
        // Inject the installed values before even the first foreground event.
        let release = [
            "version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
            "build": Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""
        ]
        let releaseJSON = (try? JSONSerialization.data(withJSONObject: release))
            .flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        content.addUserScript(WKUserScript(
            source: "window.__mikeAnalyticsInstallId = \(storedLiteral); window.__mikeRelease = \(releaseJSON);",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))
    }

    func publishAppLifecycle(state: String) {
        guard state == "foreground" || state == "background" else { return }
        webView?.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('mike:app-lifecycle', { detail: { state: '\(state)' } }));",
            completionHandler: nil
        )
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
                        // Fields only ever grow: under 16px, iOS zooms the page when one is focused (app.css).
                        root.style.setProperty("--mike-field-adjust", Math.max(100, settings.textPercent) + "%");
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

/// A deep link waiting for (or handed to) the web view.
private enum MikeDeepLink {
    case log(meal: String?)
    case gaps(note: String?)
    /// A page of Mike with nothing over it: today, macros or micros.
    case page(String)
    /// Train: the page of this week's stats, the muscles, or its Start card. Never starts a workout.
    case train(page: String)
}

private final class MikeMealDeepLinkHandler: NSObject, NotificationHandlerProtocol {
    weak var sceneDelegate: SceneDelegate?

    /// Meal check-ins show while Mike is open. A nutrient nudge does not: the person is already in the app.
    func willPresent(notification: UNNotification) -> UNNotificationPresentationOptions {
        let request = notification.request
        if request.identifier == MikeRestAlert.identifier,
           let endAt = request.content.userInfo["endAt"] as? Double {
            // Delivery can cross the resume boundary. Only one player owns this deadline.
            return MikeRestAlert.systemOwnsBell(endAt: endAt) ? [.sound] : []
        }
        return notification.request.content.categoryIdentifier == MikeNotificationsPlugin.categoryIdentifier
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
    private var pendingMealDeepLinks: [MikeDeepLink] = []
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
    func sceneDidBecomeActive(_ scene: UIScene) {
        MikeRestRinger.letGo()
        let controller = window?.rootViewController as? MikeBridgeViewController
        controller?.refreshSafeAreaInsets()
    }

    func sceneWillResignActive(_ scene: UIScene) {
        MikeRestRinger.hold()
        let controller = window?.rootViewController as? MikeBridgeViewController
        controller?.resetKeyboardState(notifyWeb: false)
    }

    func sceneWillEnterForeground(_ scene: UIScene) {
        MikeRestAlert.setForeground(true)
        (window?.rootViewController as? MikeBridgeViewController)?.publishAppLifecycle(state: "foreground")
    }

    func sceneDidEnterBackground(_ scene: UIScene) {
        MikeRestAlert.setForeground(false)
        let controller = window?.rootViewController as? MikeBridgeViewController
        controller?.publishAppLifecycle(state: "background")
        controller?.resetKeyboardState(notifyWeb: true)
        WidgetCenter.shared.reloadAllTimelines()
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

    /// Accepted links: `mike://today`, `mike://macros`, `mike://micros`, `mike://train?page=<stats|muscles|start>` (the widgets),
    /// `mike://log`, `mike://log?meal=<slot>`, `mike://gaps` and `mike://gaps?note=<opaque id>` (a nutrient nudge; the id never
    /// names a nutrient). Anything else is ignored.
    private func handleURL(_ url: URL) {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              components.scheme == "mike",
              components.path.isEmpty, components.user == nil, components.port == nil, components.fragment == nil else { return }
        let query = components.queryItems ?? []
        switch components.host {
        case "today", "macros", "micros":
            if query.isEmpty, let page = components.host {
                queueOrDispatch(.page(page))
            }
        case "train":
            if query.count == 1, query[0].name == "page", let page = query[0].value, ["stats", "muscles", "start"].contains(page) {
                queueOrDispatch(.train(page: page))
            }
        case "log":
            if query.isEmpty {
                queueOrDispatch(.log(meal: nil))
            } else if query.count == 1, query[0].name == "meal", let meal = query[0].value,
                      ["breakfast", "lunch", "dinner", "snacks"].contains(meal) {
                queueOrDispatch(.log(meal: meal))
            }
        case "gaps":
            if query.isEmpty {
                queueOrDispatch(.gaps(note: nil))
            } else if query.count == 1, query[0].name == "note", let note = query[0].value,
                      MikeNotificationsPlugin.isOpaqueNoteID(note) {
                queueOrDispatch(.gaps(note: note))
            }
        default:
            return
        }
    }

    fileprivate func handleNotificationResponse(_ response: UNNotificationResponse) {
        let request = response.notification.request
        let action = response.actionIdentifier
        let category = request.content.categoryIdentifier
        if category == MikeNotificationsPlugin.nutrientCategoryIdentifier {
            guard action == UNNotificationDefaultActionIdentifier,
                  handledNotificationIDs.insert(request.identifier).inserted else { return }
            if let link = request.content.userInfo["deepLink"] as? String, let url = URL(string: link) {
                handleURL(url)
            } else {
                queueOrDispatch(.gaps(note: nil))
            }
            return
        }
        guard category == MikeNotificationsPlugin.categoryIdentifier,
              action == UNNotificationDefaultActionIdentifier || action == MikeNotificationsPlugin.logMealActionIdentifier,
              handledNotificationIDs.insert(request.identifier).inserted else { return }
        if let link = request.content.userInfo["deepLink"] as? String, let url = URL(string: link) {
            handleURL(url)
        } else {
            queueOrDispatch(.log(meal: nil))
        }
    }

    private func queueOrDispatch(_ link: MikeDeepLink) {
        if isAppReady, let controller = window?.rootViewController as? MikeBridgeViewController,
           let webView = controller.webView {
            dispatchDeepLink(link, webView: webView)
        } else {
            (window?.rootViewController as? MikeBridgeViewController)?.launchedFromDeepLink = true
            pendingMealDeepLinks.append(link)
        }
    }

    private func flushPendingDeepLinks() {
        guard let controller = window?.rootViewController as? MikeBridgeViewController,
              let webView = controller.webView else { return }
        isAppReady = true
        for link in pendingMealDeepLinks {
            dispatchDeepLink(link, webView: webView)
        }
        pendingMealDeepLinks.removeAll()
    }

    private func dispatchDeepLink(_ link: MikeDeepLink, webView: WKWebView) {
        switch link {
        case .page(let route):
            webView.callAsyncJavaScript(
                "window.dispatchEvent(new CustomEvent('mike:deep-link', { detail: { route } }));",
                arguments: ["route": route], in: nil, in: .page, completionHandler: nil
            )
        case .train(let page):
            webView.callAsyncJavaScript(
                "window.dispatchEvent(new CustomEvent('mike:deep-link', { detail: { route: 'train', page } }));",
                arguments: ["page": page], in: nil, in: .page, completionHandler: nil
            )
        case .log(let meal):
            webView.callAsyncJavaScript(
                "window.dispatchEvent(new CustomEvent('mike:deep-link', { detail: { meal } }));",
                arguments: ["meal": (meal as Any?) ?? NSNull()],
                in: nil, in: .page, completionHandler: nil
            )
        case .gaps(let note):
            webView.callAsyncJavaScript(
                "window.dispatchEvent(new CustomEvent('mike:deep-link', { detail: { route: 'gaps', note } }));",
                arguments: ["note": (note as Any?) ?? NSNull()],
                in: nil, in: .page, completionHandler: nil
            )
        }
    }
}
