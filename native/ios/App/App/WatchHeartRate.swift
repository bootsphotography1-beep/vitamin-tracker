import Foundation
import HealthKit
import WatchConnectivity

/// One live channel per workout. Only control messages use application context.
/// Heart rate is never queued for later delivery.
final class WatchHeartRate: NSObject, WCSessionDelegate {
    private let store: HKHealthStore
    private var token: String?
    private var pendingLaunch = false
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
        let session = WCSession.default
        session.delegate = self
        if session.activationState == .activated { launch(session) }
        else { session.activate() }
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
            if message["ready"] as? Bool == true { replyHandler(["token": token]); return }
            guard message["token"] as? String == token else { replyHandler([:]); return }
            replyHandler(["token": token])
            if message["ended"] as? Bool == true { self.fail(); return }
            guard let t = message["t"] as? Double, let bpm = message["bpm"] as? Double,
                  t.isFinite, bpm.isFinite, (30...220).contains(bpm) else { return }
            self.receive?(t, bpm)
        }
    }
}
