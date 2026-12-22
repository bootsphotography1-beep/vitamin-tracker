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
///
/// It must never starve a connected band. Only a long gap opens a flush window,
/// the window has a hard end, and a band whose normal cadence is slower than
/// the gap limit is recognised after one reading.
struct HeartRateReadingGate {
    private static let longGap = 10_000.0
    private static let tooClose = 150.0
    private static let quiet = 1_000.0
    private static let maxFlush = 3_000.0

    private var lastT: Double?
    private var lastAccepted: Double?
    private var rejectUntil = 0.0
    private var flushEnd = 0.0
    /// The previous reading also followed a long gap. A band may send one
    /// duplicate per reading, even at a slow cadence.
    private var slowCadence = false
    private var mayBeDuplicate = false

    init() {}

    mutating func accept(at now: Double) -> Bool {
        if let lastT, now < lastT {
            // Time going backwards: drop everything known; this packet is first.
            reset()
        }
        defer { self.lastT = now }
        if let lastT {
            let gap = now - lastT
            if gap > Self.longGap {
                mayBeDuplicate = true
                if !slowCadence {
                    // A backlog may be flushing: reject until it goes quiet.
                    slowCadence = true
                    rejectUntil = now + Self.quiet
                    flushEnd = now + Self.maxFlush
                    return false
                }
            } else {
                // Still reject the duplicate below. A third packet is a
                // burst, so the next long gap must open a fresh flush window.
                if !mayBeDuplicate || gap >= Self.tooClose { slowCadence = false }
                mayBeDuplicate = false
                if now < rejectUntil {
                    if gap < Self.tooClose { rejectUntil = min(now + Self.quiet, flushEnd) }
                    return false
                }
            }
        }
        // Two packets for one reading: keep the first, and nothing more.
        if let lastAccepted, now - lastAccepted < Self.tooClose { return false }
        lastAccepted = now
        return true
    }

    mutating func reset() {
        self = HeartRateReadingGate()
    }
}

/// The standard 2A37 Heart Rate Measurement packet.
enum HeartRateMeasurement {
    /// Flags bit 0 selects a uint8 or a little-endian uint16 bpm right after
    /// the flags byte. Returns nil for clipped packets and for a zero reading.
    ///
    /// The sensor contact bits are ignored on purpose: a band that sends a rate
    /// has measured one, and an optical band that never sets the contact bit
    /// would otherwise stay connected without a single reading. A band that is
    /// off the wrist reports zero or a flat rate, and neither logs a set.
    static func bpm(_ bytes: [UInt8]) -> Int? {
        guard bytes.count >= 2 else { return nil }
        let bpm: Int
        if bytes[0] & 0x01 != 0 {
            guard bytes.count >= 3 else { return nil }
            bpm = Int(bytes[1]) | (Int(bytes[2]) << 8)
        } else {
            bpm = Int(bytes[1])
        }
        return bpm > 0 ? bpm : nil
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

// MARK: - Wearable scan matching and retry backoff
// Pure support types for HeartStrapEngine's BLE scan. Foundation-only on
// purpose, so HeartRateTests compiles and checks them without the app target.

/// What one BLE advertisement during the wearable scan is allowed to be.
enum WearableAdvertisementMatch: Equatable {
    /// Advertises the standard heart rate service (180D).
    case heartRate
    /// A known heart rate brand seen by name only, with no 180D in the
    /// advertisement: listable, but connecting may find no heart rate service.
    case brandNameOnly
    /// A scale (Fitbit Aria Air): never listable as a heart rate wearable.
    case unsupportedScale
    /// Anything else: never listed.
    case none
}

struct WearableScanMatcher {
    /// The standard Bluetooth heart rate service, as CBUUID.uuidString reports it.
    static let heartRateServiceUUID = "180D"

    /// Small documented list of heart rate brands whose primary advertisement
    /// may omit 180D (it can sit in the scan response, the overflow or the
    /// solicited lists only). "Google Fitbit" is spelled out even though
    /// "fitbit" already matches it, to document the screenless Fitbit Air band.
    static let heartRateBrandNames = ["whoop", "fitbit", "google fitbit"]

    /// Fitbit Aria Air is a bathroom scale: proprietary BLE protocol, no
    /// public UUIDs or payload docs, and no heart rate service. Mike cannot
    /// read weight from it directly and must never pair it as a wearable.
    /// Whole words only, and nothing else in the name: "Maria's MacBook" and
    /// "Aria's iPhone" are not scales.
    static let scaleWords: Set<String> = ["google", "fitbit", "aria", "air", "2"]

    static func isScale(_ lowered: String) -> Bool {
        let words = lowered.split(whereSeparator: { !$0.isLetter && !$0.isNumber }).map(String.init)
        return words.contains("aria") && words.allSatisfy { scaleWords.contains($0) }
    }

    /// Classifies one advertisement. Service UUIDs arrive as strings
    /// (CBUUID.uuidString) so this type stays Foundation-only. Scale names are
    /// checked before brand names because "Fitbit Aria Air" contains both
    /// "aria" and "fitbit".
    static func match(serviceUUIDs: [String], name: String?) -> WearableAdvertisementMatch {
        if serviceUUIDs.contains(where: { $0.caseInsensitiveCompare(heartRateServiceUUID) == .orderedSame }) {
            return .heartRate
        }
        let lowered = (name ?? "").lowercased()
        if isScale(lowered) { return .unsupportedScale }
        if heartRateBrandNames.contains(where: { lowered.contains($0) }) { return .brandNameOnly }
        return .none
    }
}

/// Exponential backoff for retrying a wanted strap: starts at `initial`,
/// doubles per attempt up to `maximum`, and reset() returns to `initial`.
/// Used with 2 s growing to 60 s so a reconnect is never a tight loop.
struct RetryBackoff {
    let initial: TimeInterval
    let maximum: TimeInterval
    private(set) var current: TimeInterval

    init(initial: TimeInterval = 2, maximum: TimeInterval = 60) {
        self.initial = initial
        self.maximum = maximum
        current = initial
    }

    /// The delay to wait before the next attempt; grows the backoff after.
    mutating func next() -> TimeInterval {
        let delay = current
        current = min(current * 2, maximum)
        return delay
    }

    mutating func reset() {
        current = initial
    }
}
