import Foundation
import UIKit
import WatchConnectivity

/// The iPhone's end of the line to Mike on Apple Watch. A WCSession has one delegate and one
/// application context, so everything goes through here: the running workout (MikeWatchPlugin) and
/// live heart rate (WatchHeartRate). Runs from launch, because the watch can wake Mike in the
/// background with no web view to answer. Main queue only.
final class WatchLink: NSObject, WCSessionDelegate {
    static let shared = WatchLink()

    private static let stateKey = "mike.watch.state"
    private static let queueKey = "mike.watch.actions"
    /// How long a wake keeps the web view running so it can apply what arrived.
    private static let wakeSeconds = 8.0

    /// The watch did something. The web view reads `pendingActions` when it hears this, on launch and
    /// when the page shows again.
    // Also refresh the bridge on pairing changes, even with an empty action queue.
    var onActions: (() -> Void)?
    weak var heartRate: WatchHeartRate?

    private let defaults = UserDefaults.standard
    private var state: String?
    private var revision = 0.0
    private var stop: String?
    private var queue = WatchActionQueue()

    private override init() {
        super.init()
        state = defaults.string(forKey: Self.stateKey)
        if let data = defaults.data(forKey: Self.queueKey), let saved = try? JSONDecoder().decode(WatchActionQueue.self, from: data) {
            queue = saved
        }
    }

    func activate() {
        guard isSupported else { return }
        let session = WCSession.default
        session.delegate = self
        if session.activationState != .activated { session.activate() }
    }

    // MARK: - Workout

    var pendingActions: [WatchAction] { queue.actions }

    func acknowledge(_ ids: [String]) {
        queue.acknowledge(ids)
        saveQueue()
    }

    func publish(_ state: String) {
        self.state = state
        defaults.set(state, forKey: Self.stateKey)
        send(workoutMessage())
    }

    private func saveQueue() {
        defaults.set(try? JSONEncoder().encode(queue), forKey: Self.queueKey)
    }

    /// Numbered by the clock and always upwards, so the watch can drop one that arrives late.
    private func workoutMessage() -> [String: Any] {
        guard let state else { return [:] }
        revision = max(revision + 1, (Date().timeIntervalSince1970 * 1000).rounded())
        return [WatchMessage.state: state, WatchMessage.revision: revision]
    }

    private func receive(_ actions: [WatchAction]) {
        let fresh = queue.receive(actions)
        guard let last = fresh.last else { return }
        saveQueue()
        if MainActor.assumeIsolated({ UIApplication.shared.applicationState != .active }) { applyWhileAsleep(last) }
        onActions?()
    }

    /// The web view may not run until Mike is opened, but the alert at the end of the rest and the
    /// Live Activity cannot wait for that. Same as a set the strap detects on a locked phone.
    private func applyWhileAsleep(_ last: WatchAction) {
        MainActor.assumeIsolated { Self.stayAwake() }
        guard let current = state.flatMap(WatchWorkoutState.init(json:)), current.workout?.id == last.draftId,
              !current.applied.contains(last.id) else { return } // A copy that arrives late must not bring back an old rest.
        MikeRestAlert.set(endAt: last.restEnd, sound: current.restSound)
        if #available(iOS 17.0, *) { MikeWorkoutActivity.setRest(endAt: last.restEnd) }
    }

    @MainActor
    private static func stayAwake() {
        var taskID = UIBackgroundTaskIdentifier.invalid
        let end: @MainActor () -> Void = {
            guard taskID != .invalid else { return }
            UIApplication.shared.endBackgroundTask(taskID)
            taskID = .invalid
        }
        taskID = UIApplication.shared.beginBackgroundTask(expirationHandler: { MainActor.assumeIsolated(end) })
        DispatchQueue.main.asyncAfter(deadline: .now() + wakeSeconds) { end() }
    }

    // MARK: - Heart rate

    var isSupported: Bool { WCSession.isSupported() }
    var isActivated: Bool { isSupported && WCSession.default.activationState == .activated }
    var hasWatchApp: Bool { isActivated && WCSession.default.isPaired && WCSession.default.isWatchAppInstalled }

    /// A delayed stop must never end a later session, so it names the one it is for.
    func stopHeartRate(token: String) {
        stop = token
        send(["stop": token])
    }

    // MARK: - Sending

    /// The context waits for a watch that is asleep and is always the full picture. The message
    /// reaches an open watch app right away.
    private func send(_ message: [String: Any]) {
        guard isActivated, !message.isEmpty else { return }
        let session = WCSession.default
        if session.isPaired, session.isWatchAppInstalled {
            var full = workoutMessage()
            if let stop { full["stop"] = stop }
            try? session.updateApplicationContext(full)
        }
        if session.isReachable { session.sendMessage(message, replyHandler: nil) }
    }

    // MARK: - WCSessionDelegate

    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        DispatchQueue.main.async {
            self.heartRate?.activated(state == .activated)
            if state == .activated {
                self.send(self.workoutMessage())
                self.onActions?()
            }
        }
    }

    func sessionDidBecomeInactive(_ session: WCSession) {}

    /// The person switched to another watch.
    func sessionDidDeactivate(_ session: WCSession) {
        DispatchQueue.main.async {
            self.heartRate?.activated(false)
            session.activate()
        }
    }

    /// Mike was just installed on the watch, or a watch was paired.
    func sessionWatchStateDidChange(_ session: WCSession) {
        DispatchQueue.main.async {
            self.send(self.workoutMessage())
            self.onActions?()
        }
    }

    func session(_ session: WCSession, didReceiveMessage message: [String: Any],
                 replyHandler: @escaping ([String: Any]) -> Void) {
        DispatchQueue.main.async {
            if let json = message[WatchMessage.actions] as? String {
                // The reply is the workout as it stands, which is also how a watch that just opened gets it.
                replyHandler(self.workoutMessage())
                self.receive(WatchAction.decode(json))
            } else if let heartRate = self.heartRate {
                heartRate.handle(message, reply: replyHandler)
            } else {
                replyHandler([:])
            }
        }
    }

    /// Sent while the iPhone was out of reach.
    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        guard let json = userInfo[WatchMessage.actions] as? String else { return }
        DispatchQueue.main.async { self.receive(WatchAction.decode(json)) }
    }
}
