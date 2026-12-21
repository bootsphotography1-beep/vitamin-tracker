import Foundation

/// The workout JS arms on the strap: the pending working sets in the order they
/// will be logged, the draft's rest timer, and the ids of detected sets JS has
/// already merged (the acknowledgement). All times are epoch milliseconds.
struct NativeWorkout: Codable, Equatable {
    struct Target: Codable, Equatable {
        let rowId: String
        let rest: Double
    }

    var draftId: String
    var strapId: String
    var start: Double
    var targets: [Target]
    var restEnd: Double
    var restSound: Bool
    var merged: [String]
}

/// One set the detector logged against a target row, oldest first. Only
/// unacknowledged sets are kept. No bpm value or device data is ever stored.
struct DetectedSet: Codable, Equatable {
    let id: String
    let draftId: String
    let rowId: String
    let at: Double
}

/// Discards the backlog iOS delivers in one burst after a suspension; a 2A37
/// packet has no timestamp of its own, so the gate watches arrival times.
struct HeartRateReadingGate {
    private var lastT: Double?
    private var rejectUntil = 0.0

    init() {}

    mutating func accept(at now: Double) -> Bool {
        if let lastT, now < lastT {
            // Time going backwards: drop everything known; this packet is first.
            reset()
        }
        defer { self.lastT = now }
        if let lastT {
            let gap = now - lastT
            if gap > 10_000 || gap < 150 {
                // A long gap or a too-close packet means a backlog may be
                // flushing: reject until 1 s after the most recent such packet.
                rejectUntil = now + 1_000
                return false
            }
        }
        return now >= rejectUntil
    }

    mutating func reset() {
        lastT = nil
        rejectUntil = 0
    }
}

/// Logs detected sets against the armed workout while the phone is locked.
/// Not thread safe by design: the engine calls it on the main queue only.
final class WorkoutSetRecorder {
    enum Change: Equatable {
        case set(DetectedSet, restEnd: Double)
        case restEnded
    }

    /// The persisted shape; versioned so an old or unreadable blob disarms.
    private struct PersistedState: Codable {
        let version: Int
        let workout: NativeWorkout?
        let sets: [DetectedSet]
        let restEnd: Double
        let endedRest: Double
        let lastActivity: Double
    }

    private static let persistenceVersion = 1
    /// No setWorkout call and no detected set for this long: abandoned.
    private static let staleAfterMs = 3 * 3_600_000.0

    private let save: (Data?) -> Void
    private let makeId: () -> String
    private var detector: HeartRateDetector
    private var remainingTargets: [NativeWorkout.Target] = []
    /// Last setWorkout call or detected set. Persisted, so a relaunch cannot
    /// revive a forgotten workout.
    private var lastActivity = 0.0

    private(set) var workout: NativeWorkout?
    private(set) var sets: [DetectedSet] = []
    private(set) var endedRest = 0.0
    private(set) var restEnd = 0.0

    init(load: () -> Data?, save: @escaping (Data?) -> Void, makeId: @escaping () -> String = { UUID().uuidString }) {
        self.save = save
        self.makeId = makeId
        detector = Self.makeDetector()
        guard let data = load(),
              let state = try? JSONDecoder().decode(PersistedState.self, from: data),
              state.version == Self.persistenceVersion,
              let workout = state.workout
        else {
            // Unreadable data is treated as nothing armed.
            return
        }
        self.workout = workout
        sets = state.sets
        restEnd = state.restEnd
        endedRest = state.endedRest
        // Row ids in unacknowledged sets are never targets.
        remainingTargets = workout.targets.filter { target in
            !sets.contains { $0.rowId == target.rowId }
        }
        lastActivity = state.lastActivity
    }

    /// Same options as the JS detector in useHeartRate.ts.
    private static func makeDetector() -> HeartRateDetector {
        var options = HeartRateDetectorOptions()
        options.maxGapMs = 12_000
        return HeartRateDetector(options)
    }

    func setWorkout(_ workout: NativeWorkout?, now: Double) {
        lastActivity = now
        guard let workout else {
            // Null disarms and clears everything persisted.
            self.workout = nil
            sets = []
            remainingTargets = []
            restEnd = 0
            endedRest = 0
            detector = Self.makeDetector()
            save(nil)
            return
        }
        if self.workout?.draftId != workout.draftId || self.workout?.strapId != workout.strapId {
            // A different draft or strap starts over: new detector, no pending
            // sets, no endedRest.
            self.workout = workout
            sets = []
            remainingTargets = workout.targets
            restEnd = workout.restEnd
            endedRest = 0
            detector = Self.makeDetector()
            saveState()
            return
        }
        // Same draft and strap: drop pending sets JS has merged.
        let merged = Set(workout.merged)
        sets = sets.filter { !merged.contains($0.id) }
        // Row ids in unacknowledged sets are never targets.
        let loggedRowIds = Set(sets.map { $0.rowId })
        let targets = workout.targets.filter { !loggedRowIds.contains($0.rowId) }
        let firstTargetChanged = targets.first?.rowId != remainingTargets.first?.rowId
        remainingTargets = targets
        self.workout = workout
        if sets.isEmpty {
            if workout.restEnd == endedRest {
                // JS has not yet applied the early end: keep the rest ended.
                restEnd = 0
            } else {
                restEnd = workout.restEnd
                // The snapshot moved past the early end, so it is applied.
                endedRest = 0
            }
        }
        // Otherwise the snapshot is stale: keep the native restEnd/endedRest.
        if firstTargetChanged {
            // A manual check, an edit or a removal: break the effort in progress.
            detector.cancelEffort()
        }
        saveState()
    }

    /// `t` is also "now"; readings are already gated by HeartRateReadingGate.
    func ingest(t: Double, bpm: Double) -> Change? {
        guard let workout else { return nil }
        guard t.isFinite, bpm.isFinite, bpm >= 30, bpm <= 220, t >= workout.start else { return nil }
        // With no target left, keep the detector parked and ignore any event.
        let noTargets = remainingTargets.isEmpty
        let restUntil: Double?
        if noTargets {
            restUntil = t + 1
        } else {
            restUntil = restEnd > t ? restEnd : nil
        }
        let event = detector.push(t: t, bpm: bpm, restUntil: restUntil)
        if noTargets { return nil }
        guard let event else { return nil }
        switch event.kind {
        case .effort:
            // End the rest early only while one is still running.
            guard restEnd > t else { return nil }
            endedRest = restEnd
            restEnd = 0
            saveState()
            return .restEnded
        case .set:
            let target = remainingTargets[0]
            let at = max(event.at, workout.start)
            let detected = DetectedSet(id: makeId(), draftId: workout.draftId, rowId: target.rowId, at: at)
            sets.append(detected)
            remainingTargets.removeFirst()
            // A detected set starts that row's rest; 0 when the rest is 0 or
            // that moment has already passed.
            let end = at + target.rest * 1_000
            restEnd = target.rest > 0 && end > t ? end : 0
            lastActivity = t
            saveState()
            return .set(detected, restEnd: restEnd)
        }
    }

    /// The strap connection dropped: abandon any effort in progress.
    func connectionLost() {
        detector.cancelEffort()
    }

    /// No setWorkout call and no detected set for 3 hours: stop listening in
    /// the background. Nothing armed is always stale.
    func isStale(now: Double) -> Bool {
        guard workout != nil else { return true }
        return now - lastActivity >= Self.staleAfterMs
    }

    private func saveState() {
        let state = PersistedState(version: Self.persistenceVersion, workout: workout,
                                   sets: sets, restEnd: restEnd, endedRest: endedRest,
                                   lastActivity: lastActivity)
        guard let data = try? JSONEncoder().encode(state) else { return }
        save(data)
    }
}
