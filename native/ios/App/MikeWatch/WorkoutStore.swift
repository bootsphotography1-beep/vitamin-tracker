import AVFoundation
import Foundation
import UserNotifications
import WatchKit

/// The workout on the wrist: what to show now, what a tap does, and the signal when a rest is up.
@MainActor
final class WorkoutStore: NSObject, ObservableObject {
    enum Phase: Equatable {
        case idle
        /// A workout that was started blank.
        case empty
        case set(String)
        case rest(WatchWorkoutState.Rest)
        /// A moment to see that the rest is over before the next set takes its place.
        case restUp
        case done
    }

    private static let modelKey = "mike.watch.model"
    private static let alertId = "mike-rest" // The iPhone's id, so both alerts are one and the same.
    /// A rest that ended longer ago than this passes in silence, as on iPhone.
    private static let lateMs = 1500.0
    private static let restUpMs = 1200.0

    @Published private(set) var model = WatchWorkoutModel()
    @Published private(set) var phase = Phase.idle

    private var running: (workoutId: String, rest: WatchWorkoutState.Rest)?
    private var restUpUntil = 0.0
    private var isActive = false
    private var wake: Task<Void, Never>?
    private var alertEnd = 0.0
    private var alertTask: Task<Void, Never>?
    private var alertsAllowed = false
    private var chime: AVAudioPlayer?
    private weak var link: PhoneLink?
    private var isDemo = false

    static var now: Double { (Date().timeIntervalSince1970 * 1000).rounded() }

    override init() {
        super.init()
        if let data = UserDefaults.standard.data(forKey: Self.modelKey),
           let saved = try? JSONDecoder().decode(WatchWorkoutModel.self, from: data) {
            model = saved
        }
    }

    func connect(to link: PhoneLink) {
        self.link = link
        link.pending = { [weak self] in self?.model.pending ?? [] }
        link.onState = { [weak self] state, revision in
            guard let self, self.model.receive(state, revision: revision) else { return }
            self.changed()
        }
        UNUserNotificationCenter.current().delegate = self
        refresh()
    }

    /// The person looks at the watch again: catch up with the clock and with the iPhone.
    func setActive(_ active: Bool) {
        isActive = active
        guard active else { return }
        refresh()
        link?.sync()
    }

    // MARK: - What a tap does

    func nudge(_ field: WatchWorkoutModel.Field, steps: Double, haptic: Bool) {
        model.nudge(field, steps: steps)
        // The crown has its own clicks.
        if haptic { play(.click) }
    }

    /// False when the set still needs a weight.
    @discardableResult
    func completeSet() -> Bool {
        guard model.complete(at: Self.now) != nil else { play(.failure); return false }
        play(.success)
        send()
        return true
    }

    func adjustRest(by delta: Double) {
        guard model.adjustRest(by: delta, at: Self.now) != nil else { return }
        if model.rest(at: Self.now) == nil { endRest() } else { play(.click) }
        send()
    }

    func skipRest() {
        guard model.skipRest(at: Self.now) != nil else { return }
        running = nil
        play(.click)
        send()
    }

    private func send() {
        changed()
        link?.sync()
    }

    private func changed() {
        if !isDemo { UserDefaults.standard.set(try? JSONEncoder().encode(model), forKey: Self.modelKey) }
        refresh()
    }

    // MARK: - The clock

    private func refresh() {
        let now = Self.now
        let workout = model.workout
        let rest = model.rest(at: now)
        if rest == nil, let last = running, last.workoutId == workout?.id, workout?.sets.isEmpty == false,
           abs(now - last.rest.endAt) < Self.lateMs {
            endRest()
        }
        running = rest.flatMap { rest in workout.map { ($0.id, rest) } }

        let next: Phase
        if let workout, let set = workout.sets.first {
            next = rest.map(Phase.rest) ?? (restUpUntil > now ? .restUp : .set(set.id))
        } else {
            next = workout.map { $0.total > 0 ? .done : .empty } ?? .idle
        }
        if next != phase { phase = next }
        setAlert(rest)

        wake?.cancel()
        guard let due = rest?.endAt ?? (restUpUntil > now ? restUpUntil : nil) else { return }
        wake = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(max(0, due - Self.now) * 1_000_000))
            guard !Task.isCancelled else { return }
            self?.refresh()
        }
    }

    /// The tap on the wrist and the chime. With the wrist down the alert does both, so stay quiet
    /// then, unless alerts are off and heart rate happens to keep Mike running.
    private func endRest() {
        running = nil
        restUpUntil = Self.now + Self.restUpMs
        guard isActive || !alertsAllowed else { return }
        play(.notification)
        guard model.state.restSound, let url = chimeURL else { return }
        // Ambient follows the watch's silent mode and never stops music.
        try? AVAudioSession.sharedInstance().setCategory(.ambient)
        chime = try? AVAudioPlayer(contentsOf: url)
        chime?.volume = Float(min(1, max(0, model.state.restVolume)))
        chime?.play()
    }

    /// The sound chosen in Train settings, or the classic bell.
    private var chimeURL: URL? {
        Bundle.main.url(forResource: "rest-\(model.state.restTone)", withExtension: "wav")
            ?? Bundle.main.url(forResource: "rest-chime", withExtension: "wav")
    }

    private func play(_ haptic: WKHapticType) {
        WKInterfaceDevice.current().play(haptic)
    }

    // MARK: - The alert for when the wrist is down

    private func setAlert(_ rest: WatchWorkoutState.Rest?) {
        #if DEBUG
        if UserDefaults.standard.string(forKey: "mikeAuto") != nil { return } // Nobody is there to answer the question.
        #endif
        let end = rest?.endAt ?? 0
        guard end != alertEnd, !isDemo else { return }
        alertEnd = end
        let previous = alertTask
        let labels = model.labels, sound = model.state.restSound
        // One after the other, so the last change is the one that stands.
        alertTask = Task { [weak self] in
            await previous?.value
            guard let self, self.alertEnd == end else { return }
            let center = UNUserNotificationCenter.current()
            center.removePendingNotificationRequests(withIdentifiers: [Self.alertId])
            guard let rest else { return }
            // Asks the first time only, and never when the iPhone already has an answer.
            self.alertsAllowed = (try? await center.requestAuthorization(options: [.alert, .sound])) ?? false
            let interval = (end - Self.now) / 1000
            guard self.alertsAllowed, self.alertEnd == end, interval >= 1 else { return }
            let content = UNMutableNotificationContent()
            content.title = labels.restUp
            let length = Int(rest.seconds.rounded(.up))
            content.body = labels.restBody.replacingOccurrences(of: "{time}", with: String(format: "%d:%02d", length / 60, length % 60))
            // watchOS has only its own sound here. It is also what taps the wrist.
            if sound { content.sound = .default }
            try? await center.add(UNNotificationRequest(
                identifier: Self.alertId, content: content,
                trigger: UNTimeIntervalNotificationTrigger(timeInterval: interval, repeats: false)))
        }
    }
}

extension WorkoutStore: UNUserNotificationCenterDelegate {
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                            withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        DispatchQueue.main.async {
            // On screen the ring, the tap and the chime already say it.
            completionHandler(self.isActive ? [] : [.banner, .sound])
        }
    }
}

#if DEBUG
extension WorkoutStore {
    /// `-mikeDemo set|rest|up|start|next|done|empty|idle` fills the watch without an iPhone, for simulator pictures.
    /// `-mikeAuto complete` logs the first set by itself once there is a workout, to follow one through to the iPhone.
    func showDemo() -> Bool {
        let defaults = UserDefaults.standard
        if defaults.string(forKey: "mikeAuto") == "complete" {
            Task {
                repeat { try? await Task.sleep(nanoseconds: 3_000_000_000) } while model.workout?.sets.isEmpty != false
                completeSet()
            }
        }
        guard let demo = defaults.string(forKey: "mikeDemo") else { return false }
        isDemo = true
        model = WatchWorkoutModel()
        func set(_ lift: String, _ name: String, _ index: Int, _ weight: Double?, _ reps: Int,
                 load: WatchWorkoutState.Load = .required) -> WatchWorkoutState.PlannedSet {
            .init(id: "\(lift)-\(index)", liftId: lift, exercise: name, detail: "Set \(index) of 3", weight: weight, reps: reps,
                  carry: false, unit: "kg", unitLabel: "kg", load: load, step: 2.5, maxWeight: 600, rest: 90)
        }
        let sets = [set("bench", "Barbell bench press", 2, 82.5, 8), set("bench", "Barbell bench press", 3, 82.5, 8)]
            + (1...3).map { set("row", "Seated cable row", $0, 60, 10) } + (1...3).map { set("dip", "Dip", $0, nil, 12, load: .added) }
        let rest = WatchWorkoutState.Rest(setId: "bench-1", endAt: Self.now + 68_000, seconds: 90)
        var state = WatchWorkoutState(workout: demo == "idle" ? nil : .init(
            id: "demo", name: "Push", done: demo == "done" ? 9 : demo == "empty" ? 0 : 1, total: demo == "empty" ? 0 : 9,
            sets: ["done", "empty"].contains(demo) ? [] : sets, rest: demo == "rest" ? rest : nil))
        state.restSound = false
        if demo == "up" { restUpUntil = Self.now + 60_000 }
        if demo == "start" { // A workout that starts on iPhone while Mike is open here.
            model.receive(.init(workout: nil), revision: 0.5)
            Task { try? await Task.sleep(nanoseconds: 1_500_000_000); model.receive(state, revision: 1); refresh() }
        } else {
            model.receive(state, revision: 1)
        }
        refresh()
        return true
    }
}
#endif
