import Foundation

// The running workout as the watch knows it. Foundation only: the iPhone app compiles this file too,
// and WatchWorkoutTests checks it without Xcode. TypeScript counterpart: src/lib/train/watchWorkout.ts.
// All times are epoch milliseconds; rest lengths are seconds.

/// Everything the iPhone tells the watch, copy included, in the language Mike runs in.
struct WatchWorkoutState: Codable, Equatable {
    struct Labels: Codable, Equatable {
        var idleTitle = "No workout running"
        var idleBody = "Start one in Mike on iPhone and it shows up here."
        var empty = "Add an exercise on iPhone."
        var log = "Log set"
        var weight = "Weight"
        var reps = "Reps"
        var rest = "Rest"
        var restUp = "Rest is up"
        /// "{time}" is the length of the rest.
        var restBody = "{time} of rest done. Time for your next set."
        var skip = "Skip"
        var less = "−15s"
        var more = "+15s"
        var lessLabel = "Take off 15 seconds"
        var moreLabel = "Add 15 seconds"
        var next = "Next"
        var last = "This is the last set."
        var done = "All sets done"
        var doneBody = "Finish the workout on iPhone."
        var progress = "{done} of {total} sets"
    }

    enum Load: String, Codable {
        /// Bodyweight only.
        case none
        /// Bodyweight, with extra weight if you like.
        case added
        case required
    }

    struct PlannedSet: Codable, Equatable, Identifiable {
        let id: String
        let liftId: String
        let exercise: String
        let detail: String
        var weight: Double?
        var reps: Int
        /// Nothing is known about this set, so it follows the one logged before it.
        let carry: Bool
        var unit: String
        var unitLabel: String
        let load: Load
        let step: Double
        let maxWeight: Double
        let rest: Double
    }

    struct Rest: Codable, Equatable {
        let setId: String
        var endAt: Double
        var seconds: Double

        /// Share of the rest still to go, 1 to 0.
        func progress(at now: Double) -> Double {
            seconds > 0 ? min(1, max(0, (endAt - now) / (seconds * 1000))) : 0
        }
    }

    struct Workout: Codable, Equatable {
        let id: String
        let name: String
        var done: Int
        let total: Int
        /// Open sets in the order they come up.
        var sets: [PlannedSet]
        var rest: Rest?
    }

    let v: Int
    var labels = Labels()
    var restStep = 15.0
    var restSound = true
    var restTone = "classic-bell"
    var restVolume = 1.0
    var workout: Workout?
    var applied: [String] = []

    init(workout: Workout? = nil) {
        v = 1
        self.workout = workout
    }

    /// Nil for a shape this version does not know, so a newer iPhone app cannot draw nonsense here.
    init?(json: String) {
        guard let state = try? JSONDecoder().decode(WatchWorkoutState.self, from: Data(json.utf8)), state.v == 1 else { return nil }
        self = state
    }
}

/// One thing done on the wrist.
struct WatchAction: Codable, Equatable {
    enum Kind: String, Codable { case complete, adjustRest, skipRest }

    let id: String
    let draftId: String
    let setId: String
    let at: Double
    let kind: Kind
    var weight: Double?
    var reps: Int?
    var unit: String?
    var delta: Double?
    /// When the rest ends after this action, 0 for no rest. Lets the iPhone set its alert and
    /// Live Activity while its web view sleeps.
    var restEnd = 0.0

    static func encode(_ actions: [WatchAction]) -> String {
        (try? JSONEncoder().encode(actions)).map { String(decoding: $0, as: UTF8.self) } ?? "[]"
    }

    static func decode(_ json: String) -> [WatchAction] {
        (try? JSONDecoder().decode([WatchAction].self, from: Data(json.utf8))) ?? []
    }
}

/// Keys of the messages between the two apps. The heart rate messages (`ready`, `token`, `stop`…) are
/// older and keep their own; a context always carries both, because a new one replaces the last whole.
enum WatchMessage {
    static let actions = "actions"
    static let state = "state"
    static let revision = "rev"
}

extension WatchWorkoutState.Workout {
    /// The longest rest the iPhone accepts (59:59).
    private static let longestRest = 3_599_000.0

    /// The same steps `applyWatchActions` takes on the iPhone.
    mutating func apply(_ action: WatchAction) {
        switch action.kind {
        case .complete:
            guard let index = sets.firstIndex(where: { $0.id == action.setId }) else { return }
            let set = sets.remove(at: index)
            done += 1
            for i in sets.indices where sets[i].liftId == set.liftId && sets[i].carry {
                sets[i].weight = action.weight
                sets[i].reps = action.reps ?? sets[i].reps
                sets[i].unit = action.unit ?? sets[i].unit
                sets[i].unitLabel = set.unitLabel
            }
            // The lift just worked on stays in front.
            sets = sets.filter { $0.liftId == set.liftId } + sets.filter { $0.liftId != set.liftId }
            if set.rest > 0, (rest.map { $0.endAt - $0.seconds * 1000 } ?? 0) <= action.at {
                rest = .init(setId: set.id, endAt: action.at + set.rest * 1000, seconds: set.rest)
            }
        case .skipRest:
            if rest?.setId == action.setId { rest = nil }
        case .adjustRest:
            guard var current = rest, current.setId == action.setId, current.endAt > action.at else { return }
            let end = min(action.at + Self.longestRest, current.endAt + (action.delta ?? 0) * 1000)
            guard end > action.at else { rest = nil; return }
            // The full length moves with the end, so the ring keeps its proportion.
            current.seconds = max(((end - action.at) / 1000).rounded(.up), current.seconds + (end - current.endAt) / 1000)
            current.endAt = end
            rest = current
        }
    }
}

/// What the watch holds: the iPhone's last word, and what was done here since. Both survive a relaunch.
/// An action stays until the iPhone lists it as applied, so nothing logged out of range is lost.
struct WatchWorkoutModel: Codable, Equatable {
    enum Field: String, Codable { case weight, reps }

    /// Values dialled in for a set that is not logged yet.
    private struct Edit: Codable, Equatable {
        let from: WatchWorkoutState.PlannedSet
        var weight: Double?
        var reps: Int
    }

    private(set) var state = WatchWorkoutState()
    private(set) var pending: [WatchAction] = []
    private var revision = 0.0
    private var edit: Edit?

    var labels: WatchWorkoutState.Labels { state.labels }

    /// The iPhone's workout with everything done here on top.
    var workout: WatchWorkoutState.Workout? {
        guard var workout = state.workout else { return nil }
        for action in pending { workout.apply(action) }
        if let edit, let index = workout.sets.firstIndex(where: { $0.id == edit.from.id }) {
            workout.sets[index].weight = edit.weight
            workout.sets[index].reps = edit.reps
        }
        return workout
    }

    /// The running rest. A rest with no set after it has nothing to wait for.
    func rest(at now: Double) -> WatchWorkoutState.Rest? {
        guard let workout, !workout.sets.isEmpty, let rest = workout.rest, rest.endAt > now else { return nil }
        return rest
    }

    /// False for a state older than the one shown: a context and a message can arrive out of order.
    @discardableResult
    mutating func receive(_ next: WatchWorkoutState, revision: Double) -> Bool {
        guard revision > self.revision else { return false }
        self.revision = revision
        state = next
        pending.removeAll { $0.draftId != next.workout?.id || next.applied.contains($0.id) }
        // Changed on the iPhone meanwhile, or gone: the newer word wins.
        if let from = edit?.from, base(from.id) != from { edit = nil }
        return true
    }

    /// A set as it stands without the values being dialled in.
    private func base(_ id: String) -> WatchWorkoutState.PlannedSet? {
        var copy = self
        copy.edit = nil
        return copy.workout?.sets.first { $0.id == id }
    }

    /// Moves a value of the current set. `steps` counts in taps; the crown moves in halves for weight.
    mutating func nudge(_ field: Field, steps: Double) {
        guard let id = workout?.sets.first?.id, let from = base(id) else { return }
        var next = edit?.from.id == id ? edit! : Edit(from: from, weight: from.weight, reps: from.reps)
        switch field {
        case .reps:
            next.reps = min(999, max(1, next.reps + Int(steps.rounded())))
        case .weight:
            guard from.load != .none else { return }
            next.weight = min(from.maxWeight, max(0, (next.weight ?? 0) + steps * from.step))
        }
        edit = next
    }

    /// Logs the current set. Nil when a lift that needs a weight has none.
    mutating func complete(at now: Double, id: String = UUID().uuidString) -> WatchAction? {
        guard let workout, let set = workout.sets.first else { return nil }
        let weight = set.load == .none ? nil : set.weight.flatMap { $0 > 0 ? $0 : nil }
        guard weight != nil || set.load != .required else { return nil }
        defer { edit = nil }
        return add(WatchAction(id: id, draftId: workout.id, setId: set.id, at: now, kind: .complete,
                               weight: weight, reps: set.reps, unit: set.unit), now: now)
    }

    mutating func adjustRest(by delta: Double, at now: Double, id: String = UUID().uuidString) -> WatchAction? {
        guard let workout, let rest = rest(at: now) else { return nil }
        return add(WatchAction(id: id, draftId: workout.id, setId: rest.setId, at: now, kind: .adjustRest, delta: delta), now: now)
    }

    mutating func skipRest(at now: Double, id: String = UUID().uuidString) -> WatchAction? {
        guard let workout, let rest = rest(at: now) else { return nil }
        return add(WatchAction(id: id, draftId: workout.id, setId: rest.setId, at: now, kind: .skipRest), now: now)
    }

    private mutating func add(_ action: WatchAction, now: Double) -> WatchAction {
        var action = action
        pending.append(action)
        if let end = workout?.rest?.endAt, end > now { action.restEnd = end }
        pending[pending.count - 1] = action
        return action
    }
}

/// The iPhone's side: what the watch sent and the web view has not acknowledged, in the order it was done.
struct WatchActionQueue: Codable, Equatable {
    private(set) var actions: [WatchAction] = []

    /// Returns the actions that were not here yet. The watch repeats itself until it hears back.
    mutating func receive(_ incoming: [WatchAction]) -> [WatchAction] {
        let known = Set(actions.map(\.id))
        let fresh = incoming.filter { !known.contains($0.id) }
        actions = (actions + fresh).sorted { $0.at < $1.at }
        return fresh
    }

    mutating func acknowledge(_ ids: [String]) {
        actions.removeAll { ids.contains($0.id) }
    }
}
