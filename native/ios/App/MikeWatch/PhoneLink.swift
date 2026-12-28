import Foundation
@preconcurrency import WatchConnectivity

/// The watch's end of the line to Mike on iPhone. A WCSession has one delegate, so the workout and
/// live heart rate share this one. iPhone counterpart: WatchLink.swift.
@MainActor
final class PhoneLink: NSObject {
    static let shared = PhoneLink()

    weak var heartRate: HeartRateSession?
    /// The iPhone's workout, and the number that says how recent it is.
    var onState: ((WatchWorkoutState, Double) -> Void)?
    /// Everything done here that the iPhone has not confirmed.
    var pending: () -> [WatchAction] = { [] }

    func activate() {
        let session = WCSession.default
        session.delegate = self
        if session.activationState != .activated { session.activate() }
    }

    /// Sends what is pending and asks for the workout as it stands. Always everything: a repeat is
    /// ignored by id, and an action can never overtake the one before it.
    func sync() {
        let session = WCSession.default
        guard session.activationState == .activated else { return }
        let actions = pending()
        let message = [WatchMessage.actions: WatchAction.encode(actions)]
        guard session.isReachable else { queue(message, empty: actions.isEmpty); return }
        session.sendMessage(message, replyHandler: { reply in
            DispatchQueue.main.async { self.receive(reply) }
        }, errorHandler: { _ in
            DispatchQueue.main.async { self.queue(message, empty: actions.isEmpty) }
        })
    }

    /// Out of reach: the system delivers it when the iPhone is back, even if Mike is closed by then.
    private func queue(_ message: [String: String], empty: Bool) {
        guard !empty else { return }
        let session = WCSession.default
        // The newest one holds everything the older ones do.
        for transfer in session.outstandingUserInfoTransfers where transfer.userInfo[WatchMessage.actions] != nil { transfer.cancel() }
        session.transferUserInfo(message)
    }

    private func receive(_ message: [String: Any]) {
        if let stop = message["stop"] as? String { heartRate?.received(stop: stop) }
        guard let json = message[WatchMessage.state] as? String, let revision = message[WatchMessage.revision] as? Double,
              let state = WatchWorkoutState(json: json) else { return }
        onState?(state, revision)
    }
}

extension PhoneLink: WCSessionDelegate {
    nonisolated func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        DispatchQueue.main.async {
            if state == .activated {
                self.receive(session.receivedApplicationContext)
                self.sync()
            }
            self.heartRate?.activated(state == .activated)
        }
    }

    nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
        DispatchQueue.main.async { if session.isReachable { self.sync() } }
    }

    nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        DispatchQueue.main.async { self.receive(message) }
    }

    nonisolated func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) {
        DispatchQueue.main.async { self.receive(context) }
    }
}
