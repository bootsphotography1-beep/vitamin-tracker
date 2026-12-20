import Foundation
import HealthKit
import WatchConnectivity

/// One live channel per workout. Only control messages use application context.
/// Heart rate is never queued for later delivery.
final class WatchHeartRate: NSObject, WCSessionDelegate {
    private let store: HKHealthStore
    private var token: String?
    private var pendingLaunch = false
    private var timeout: DispatchWorkItem?
    private var receive: ((Double, Double) -> Void)?
    private var failed: (() -> Void)?

    init(store: HKHealthStore) {
        self.store = store
        super.init()
    }

    func start(receive: @escaping (Double, Double) -> Void, failed: @escaping () -> Void) {
        guard WCSession.isSupported() else { failed(); return }
        self.receive = receive
        self.failed = failed
        token = UUID().uuidString
        pendingLaunch = true
        // Armed from the start so a stalled activation, watch launch or
        // handshake fails instead of waiting forever.
        armTimeout()
        let session = WCSession.default
        session.delegate = self
        if session.activationState == .activated { launch(session) }
        else { session.activate() }
    }

    /// Fail the session when activation, the launch, the handshake or the
    /// readings stall. Every message from the watch renews it, and the token
    /// check keeps a stale timer from failing a newer session.
    private func armTimeout() {
        timeout?.cancel()
        guard let token else { return }
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.token == token else { return }
            self.fail()
        }
        timeout = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 120, execute: work)
    }

    private func launch(_ session: WCSession) {
        guard let token, pendingLaunch else { return }
        pendingLaunch = false
        guard session.isPaired, session.isWatchAppInstalled else { fail(); return }
        let configuration = HKWorkoutConfiguration()
        configuration.activityType = .traditionalStrengthTraining
        configuration.locationType = .indoor
        store.startWatchApp(with: configuration) { [weak self] success, _ in
            DispatchQueue.main.async {
                guard let self, self.token == token, !success else { return }
                self.fail()
            }
        }
    }

    private func fail() {
        failed?()
        stop()
    }

    func stop() {
        timeout?.cancel()
        timeout = nil
        guard let token else { return }
        self.token = nil
        pendingLaunch = false
        receive = nil
        failed = nil
        let session = WCSession.default
        guard session.activationState == .activated else { return }
        // A delayed stop must never terminate a later session.
        let stop = ["stop": token]
        try? session.updateApplicationContext(stop)
        if session.isReachable { session.sendMessage(stop, replyHandler: nil) }
    }

    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        DispatchQueue.main.async { [weak self] in
            if state == .activated { self?.launch(session) }
            else { self?.fail() }
        }
    }

    func sessionDidBecomeInactive(_ session: WCSession) {}
    func sessionDidDeactivate(_ session: WCSession) {
        DispatchQueue.main.async { [weak self] in self?.fail(); session.activate() }
    }

    func session(_ session: WCSession, didReceiveMessage message: [String: Any],
                 replyHandler: @escaping ([String: Any]) -> Void) {
        DispatchQueue.main.async { [weak self] in
            guard let self, let token = self.token else { replyHandler([:]); return }
            if message["ready"] as? Bool == true {
                replyHandler(["token": token])
                self.armTimeout()
                return
            }
            guard message["token"] as? String == token else { replyHandler([:]); return }
            replyHandler(["token": token])
            if message["ended"] as? Bool == true { self.fail(); return }
            self.armTimeout()
            guard let t = message["t"] as? Double, let bpm = message["bpm"] as? Double,
                  t.isFinite, bpm.isFinite, (30...220).contains(bpm) else { return }
            self.receive?(t, bpm)
        }
    }
}
