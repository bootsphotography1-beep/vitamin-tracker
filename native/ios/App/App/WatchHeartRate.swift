import Foundation
import HealthKit

/// One live channel per workout, over WatchLink. Only control messages use application context.
/// Heart rate is never queued for later delivery.
final class WatchHeartRate {
    private let store: HKHealthStore
    private var token: String?
    private var pendingLaunch = false
    private var timeout: DispatchWorkItem?
    private var receive: ((Double, Double) -> Void)?
    private var failed: (() -> Void)?

    init(store: HKHealthStore) {
        self.store = store
    }

    func start(receive: @escaping (Double, Double) -> Void, failed: @escaping () -> Void) {
        guard WatchLink.shared.isSupported else { failed(); return }
        self.receive = receive
        self.failed = failed
        token = UUID().uuidString
        pendingLaunch = true
        // Armed from the start so a stalled activation, watch launch or
        // handshake fails instead of waiting forever.
        armTimeout()
        WatchLink.shared.heartRate = self
        if WatchLink.shared.isActivated { launch() }
        else { WatchLink.shared.activate() }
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

    /// The link came up, failed to, or went away with the watch it was for.
    func activated(_ success: Bool) {
        if success { launch() } else { fail() }
    }

    private func launch() {
        guard let token, pendingLaunch else { return }
        pendingLaunch = false
        guard WatchLink.shared.hasWatchApp else { fail(); return }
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
        WatchLink.shared.stopHeartRate(token: token)
    }

    func handle(_ message: [String: Any], reply: @escaping ([String: Any]) -> Void) {
        guard let token else { reply([:]); return }
        if message["ready"] as? Bool == true {
            reply(["token": token])
            armTimeout()
            return
        }
        guard message["token"] as? String == token else { reply([:]); return }
        reply(["token": token])
        if message["ended"] as? Bool == true { fail(); return }
        armTimeout()
        guard let t = message["t"] as? Double, let bpm = message["bpm"] as? Double,
              t.isFinite, bpm.isFinite, (30...220).contains(bpm) else { return }
        receive?(t, bpm)
    }
}
