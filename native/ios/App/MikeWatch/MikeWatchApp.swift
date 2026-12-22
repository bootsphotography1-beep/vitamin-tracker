import SwiftUI
import HealthKit
import WatchKit
import WatchConnectivity
import CoreMotion

@main
struct MikeWatchApp: App {
    @WKApplicationDelegateAdaptor(WorkoutDelegate.self) private var workout

    var body: some Scene {
        WindowGroup {
            ScrollView {
                VStack(spacing: 8) {
                    Image(systemName: "heart.fill").foregroundStyle(.pink)
                    Text(workout.status).multilineTextAlignment(.center).monospacedDigit()
                    if workout.active {
                        if let estimate = workout.estimate {
                            Text(estimate).font(.caption).monospacedDigit()
                        }
                        if workout.canCount {
                            Button(workout.counting ? "End set" : "Count wrist reps") {
                                WKInterfaceDevice.current().play(.click)
                                workout.toggleCounting()
                            }
                        }
                        Button("Stop sharing", role: .destructive) {
                            WKInterfaceDevice.current().play(.click)
                            workout.stop()
                        }
                    }
                }
                .padding(.horizontal, 4)
                .animation(.timingCurve(0.65, 0, 0.35, 1, duration: 0.22), value: workout.counting)
            }
        }
    }
}

@MainActor
final class WorkoutDelegate: NSObject, WKApplicationDelegate, ObservableObject {
    @Published private(set) var status = "Choose Apple Watch in Train settings and start a workout on iPhone."
    @Published private(set) var active = false
    private let motion = CMMotionManager()
    private var reps = WristReps()
    private var setID = UUID()
    @Published private(set) var counting = false
    @Published private(set) var canCount = false
    @Published private(set) var estimate: String?

    func toggleCounting() {
        if counting { endCounting(); return }
        guard canCount, motion.isDeviceMotionAvailable else { return }
        reps = WristReps()
        counting = true
        estimate = "Move your wrist through each rep"
        let id = UUID()
        setID = id
        motion.deviceMotionUpdateInterval = 1.0 / 25
        motion.startDeviceMotionUpdates(to: .main) { [weak self] sample, error in
            let rate = sample?.rotationRate
            let time = sample?.timestamp
            let failed = error != nil
            Task { @MainActor in
                guard let self, self.counting, self.setID == id else { return }
                guard !failed, let rate, let time else {
                    self.endCounting()
                    self.estimate = "Wrist motion unavailable"
                    return
                }
                let previous = self.reps.count
                self.reps.sample(time: time, rate: SIMD3(rate.x, rate.y, rate.z))
                if self.reps.count != previous {
                    self.estimate = "Estimated reps · \(self.reps.count)"
                }
            }
        }
    }

    private func endCounting() {
        motion.stopDeviceMotionUpdates()
        counting = false
        if reps.count == 0 { estimate = "No full rotations detected" }
    }

    private let store = HKHealthStore()
    private let rate = HKQuantityType(.heartRate)
    private var configuration: HKWorkoutConfiguration?
    private var workout: HKWorkoutSession?
    private var builder: HKLiveWorkoutBuilder?
    private var token: String?
    private var pendingStop: String?
    private var request = UUID()
    private var timeout: Task<Void, Never>?

    // Stop the sensor if Health never supplies readings or the phone disappears.
    // A successful sample acknowledgement renews the session.
    private func armTimeout() {
        timeout?.cancel()
        let id = request
        timeout = Task { [weak self] in
            do { try await Task.sleep(nanoseconds: 120_000_000_000) }
            catch { return }
            // A stale timeout must never stop a newer session.
            guard let self, id == self.request else { return }
            self.stop("Check heart rate access and the connection to iPhone.")
        }
    }

    func handle(_ workoutConfiguration: HKWorkoutConfiguration) {
        stop()
        configuration = workoutConfiguration
        status = "Connecting to Mike…"
        active = true
        // Armed from launch so a stalled activation, handshake or
        // authorization cannot leave the active UI up indefinitely.
        armTimeout()
        let channel = WCSession.default
        channel.delegate = self
        if channel.activationState == .activated { connect() }
        else { channel.activate() }
    }

    private func connect() {
        guard active, token == nil, let configuration else { return }
        self.configuration = nil
        let id = request
        WCSession.default.sendMessage(["ready": true], replyHandler: { response in
            DispatchQueue.main.async {
                guard id == self.request else { return }
                guard let token = response["token"] as? String,
                      WCSession.default.receivedApplicationContext["stop"] as? String != token,
                      self.pendingStop != token
                else { self.stop(); return }
                self.pendingStop = nil
                self.token = token
                self.authorize(configuration, token: token)
            }
        }, errorHandler: { _ in
            DispatchQueue.main.async { if id == self.request { self.stop("Open Mike on iPhone and try again.") } }
        })
    }

    private func authorize(_ configuration: HKWorkoutConfiguration, token: String) {
        status = "Checking Health access…"
        let type = HKObjectType.workoutType()
        store.requestAuthorization(toShare: [type], read: [rate]) { success, _ in
            DispatchQueue.main.async {
                guard self.token == token else { return }
                guard success, self.store.authorizationStatus(for: type) == .sharingAuthorized else {
                    self.stop("Allow workout access in Health.")
                    return
                }
                do {
                    let session = try HKWorkoutSession(healthStore: self.store, configuration: configuration)
                    let builder = session.associatedWorkoutBuilder()
                    builder.dataSource = HKLiveWorkoutDataSource(healthStore: self.store, workoutConfiguration: configuration)
                    self.workout = session
                    self.builder = builder
                    session.delegate = self
                    builder.delegate = self
                    self.canCount = self.motion.isDeviceMotionAvailable
                    self.status = "Waiting for heart rate"
                    let start = Date()
                    self.armTimeout()
                    session.startActivity(with: start)
                    builder.beginCollection(withStart: start) { ok, _ in
                        DispatchQueue.main.async {
                            if !ok, self.token == token { self.stop("Couldn’t start heart rate.") }
                        }
                    }
                } catch {
                    self.stop("Couldn’t start the workout.")
                }
            }
        }
    }

    func stop(_ message: String = "Start a workout in Mike on iPhone.") {
        timeout?.cancel()
        timeout = nil
        request = UUID()
        configuration = nil
        pendingStop = nil
        if let token {
            WCSession.default.sendMessage(["token": token, "ended": true], replyHandler: { _ in })
        }
        token = nil
        endCounting()
        canCount = false
        estimate = nil
        workout?.end()
        workout = nil
        // Mike owns the workout log. Do not create a second, incomplete Health workout.
        if let builder {
            builder.endCollection(withEnd: Date()) { _, _ in builder.discardWorkout() }
        }
        builder = nil
        active = false
        status = message
    }
}

extension WorkoutDelegate: WCSessionDelegate {
    nonisolated func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        DispatchQueue.main.async {
            if state == .activated { self.connect() }
            else { self.stop("Couldn’t connect to iPhone.") }
        }
    }

    nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        guard let stopped = message["stop"] as? String else { return }
        DispatchQueue.main.async {
            if self.token == stopped { self.stop() }
            // A stop during the handshake arrives before the token is known;
            // remember it so a late reply cannot start a stopped session.
            else if self.active, self.token == nil { self.pendingStop = stopped }
        }
    }

    nonisolated func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) {
        self.session(session, didReceiveMessage: context)
    }
}

extension WorkoutDelegate: HKWorkoutSessionDelegate, HKLiveWorkoutBuilderDelegate {
    nonisolated func workoutSession(_ session: HKWorkoutSession, didChangeTo state: HKWorkoutSessionState,
                                    from previousState: HKWorkoutSessionState, date: Date) {
        guard state == .ended else { return }
        DispatchQueue.main.async { if session === self.workout { self.stop() } }
    }

    nonisolated func workoutSession(_ session: HKWorkoutSession, didFailWithError error: Error) {
        DispatchQueue.main.async { if session === self.workout { self.stop("Workout interrupted.") } }
    }

    nonisolated func workoutBuilderDidCollectEvent(_ workoutBuilder: HKLiveWorkoutBuilder) {}

    nonisolated func workoutBuilder(_ builder: HKLiveWorkoutBuilder, didCollectDataOf types: Set<HKSampleType>) {
        DispatchQueue.main.async {
            guard builder === self.builder, let token = self.token, types.contains(self.rate),
                  let stats = builder.statistics(for: self.rate),
                  let time = stats.mostRecentQuantityDateInterval()?.start,
                  let bpm = stats.mostRecentQuantity()?.doubleValue(for: HKUnit.count().unitDivided(by: .minute())),
                  bpm.isFinite, (30...220).contains(bpm) else { return }
            self.status = "\(Int(bpm.rounded())) bpm"
            WCSession.default.sendMessage(["token": token, "t": time.timeIntervalSince1970 * 1000, "bpm": bpm],
                replyHandler: { response in
                    DispatchQueue.main.async {
                        guard self.token == token else { return }
                        guard response["token"] as? String == token else { self.stop(); return }
                        self.armTimeout()
                    }
                }, errorHandler: { _ in
                    DispatchQueue.main.async { if self.token == token { self.status = "Reconnecting to iPhone…" } }
                })
        }
    }
}
