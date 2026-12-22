import Foundation

/// The bpm simulation the recorder tests share: hr += (target - hr) / 20 per
/// 1 s sample, starting at 80; 60 s of 80 first, then sets of 40 s toward 140
/// with recovery toward 80 between them.
private struct TestCurve {
    private(set) var samples: [(t: Double, bpm: Double)] = []
    private var hr = 80.0
    private var t: Double

    init(start: Double) {
        t = start
    }

    mutating func hold(_ target: Double, seconds: Int) {
        for _ in 0..<seconds {
            hr += (target - hr) / 20
            samples.append((t, hr))
            t += 1_000
        }
    }
}

private let testT0 = 1_700_000_000_000.0

private func testWorkout(_ targets: [(String, Double)], draftId: String = "draft-1",
                         strapId: String = "strap-1", restEnd: Double = 0,
                         merged: [String] = []) -> NativeWorkout {
    NativeWorkout(draftId: draftId, strapId: strapId, start: testT0,
                  targets: targets.map { NativeWorkout.Target(rowId: $0.0, rest: $0.1) },
                  restEnd: restEnd, restSound: true, merged: merged)
}

/// In-memory persistence plus deterministic set ids for the recorder tests.
/// The recorder's closures keep the store alive.
private final class TestStore {
    var data: Data?
    private var counter: Int

    init(idBase: Int = 0, data: Data? = nil) {
        counter = idBase
        self.data = data
    }

    func makeRecorder() -> WorkoutSetRecorder {
        WorkoutSetRecorder(load: { self.data }, save: { self.data = $0 }, makeId: {
            self.counter += 1
            return "set-\(self.counter)"
        })
    }
}

/// Plain-Swift checks for WorkoutSetRecorder and HeartRateReadingGate (no
/// XCTest, so this also compiles on Linux). Returns the number of failed
/// checks, printing each failure with its name.
func runRecorderTests() -> Int {
    var failures = 0

    func check(_ name: String, _ condition: Bool) {
        if !condition {
            failures += 1
            print("FAIL: \(name)")
        }
    }

    let T0 = testT0
    let threeHours = 3 * 3_600_000.0
    let threeRows: [(String, Double)] = [("row-a", 90), ("row-b", 90), ("row-c", 90)]

    func makeArmedRecorder(_ targets: [(String, Double)] = [("row-a", 90), ("row-b", 90)]) -> WorkoutSetRecorder {
        let recorder = TestStore().makeRecorder()
        recorder.setWorkout(testWorkout(targets), now: T0)
        return recorder
    }

    func effortCurve(efforts: Int, rest: Int = 90, trailing: Int = 0) -> TestCurve {
        var curve = TestCurve(start: T0)
        curve.hold(80, seconds: 60)
        for _ in 0..<efforts {
            curve.hold(140, seconds: 40)
            curve.hold(80, seconds: rest)
        }
        curve.hold(80, seconds: trailing)
        return curve
    }

    func feed(_ recorder: WorkoutSetRecorder, _ samples: [(t: Double, bpm: Double)])
        -> [(t: Double, change: WorkoutSetRecorder.Change)] {
        var changes: [(t: Double, change: WorkoutSetRecorder.Change)] = []
        for sample in samples {
            if let change = recorder.ingest(t: sample.t, bpm: sample.bpm) {
                changes.append((sample.t, change))
            }
        }
        return changes
    }

    func setsOf(_ changes: [(t: Double, change: WorkoutSetRecorder.Change)])
        -> [(t: Double, set: DetectedSet, restEnd: Double)] {
        var sets: [(t: Double, set: DetectedSet, restEnd: Double)] = []
        for (t, change) in changes {
            if case let .set(set, restEnd: restEnd) = change {
                sets.append((t, set, restEnd))
            }
        }
        return sets
    }

    func restEndedCount(_ changes: [(t: Double, change: WorkoutSetRecorder.Change)]) -> Int {
        var count = 0
        for (_, change) in changes {
            if case .restEnded = change { count += 1 }
        }
        return count
    }

    // MARK: - A set is logged to the first target and backdated
    do {
        let recorder = makeArmedRecorder([("row-a", 90)])
        let sets = setsOf(feed(recorder, effortCurve(efforts: 1, rest: 60).samples))
        check("one set is logged", sets.count == 1)
        if let logged = sets.first {
            check("the set lands on the first target", logged.set.rowId == "row-a")
            check("the set carries the draft id", logged.set.draftId == "draft-1")
            check("the set is backdated into the effort",
                  logged.set.at >= T0 + 60_000 && logged.set.at <= T0 + 115_000)
            check("the set is backdated before its detection", logged.set.at < logged.t)
            check("the set starts the row's rest", logged.restEnd == logged.set.at + 90_000)
            check("the recorder restEnd matches the change", recorder.restEnd == logged.restEnd)
            check("the recorder lists the set", recorder.sets == [logged.set])
        }
    }

    // MARK: - Three sets across exact 90 s rests while locked (no setWorkout calls)
    do {
        let recorder = makeArmedRecorder(threeRows)
        let changes = feed(recorder, effortCurve(efforts: 3, trailing: 60).samples)
        let sets = setsOf(changes)
        check("three sets are logged while locked", sets.count == 3)
        check("no rest is ended early", restEndedCount(changes) == 0)
        for (index, logged) in sets.enumerated() {
            let effortStart = T0 + Double(60 + 130 * index) * 1_000
            let effortEnd = effortStart + 40_000
            check("set \(index + 1) lands on row \(threeRows[index].0)",
                  logged.set.rowId == threeRows[index].0)
            check("set \(index + 1) is backdated into its effort",
                  logged.set.at >= effortStart && logged.set.at <= effortEnd + 15_000)
            check("set \(index + 1) is detected during the recovery",
                  logged.t > effortEnd - 1_000 && logged.t <= effortEnd + 45_000)
            check("set \(index + 1) restEnd is at + 90 s", logged.restEnd == logged.set.at + 90_000)
        }
        check("the recorder lists all three sets", recorder.sets == sets.map { $0.set })
    }

    // MARK: - Targets run out
    do {
        let recorder = makeArmedRecorder([("row-a", 90)])
        let sets = setsOf(feed(recorder, effortCurve(efforts: 2, trailing: 60).samples))
        check("only one set is logged after the targets run out", sets.count == 1)
        if let logged = sets.first {
            check("the logged set is the only target", logged.set.rowId == "row-a")
        }
        check("the recorder lists one set", recorder.sets.count == 1)
    }

    // MARK: - Persistence round trip through a new recorder
    do {
        let store = TestStore()
        let recorder = store.makeRecorder()
        let armed = testWorkout([("row-a", 90), ("row-b", 90)])
        recorder.setWorkout(armed, now: T0)
        let sets = setsOf(feed(recorder, effortCurve(efforts: 1, rest: 60).samples))
        if let logged = sets.first, let savedData = store.data {
            check("a set is logged before saving", sets.count == 1)
            let restored = TestStore(idBase: 100, data: savedData).makeRecorder()
            check("the workout is restored", restored.workout == armed)
            check("the sets are restored", restored.sets == [logged.set])
            check("restEnd is restored", restored.restEnd == logged.restEnd)
            check("endedRest is restored", restored.endedRest == 0)
            // The logged row is not a target again; the next set lands on row-b.
            var next = TestCurve(start: T0 + 300_000)
            next.hold(80, seconds: 60)
            next.hold(140, seconds: 40)
            next.hold(80, seconds: 90)
            let more = setsOf(feed(restored, next.samples))
            check("one more set is logged after the restore", more.count == 1)
            if let second = more.first {
                check("the restored recorder targets the next row", second.set.rowId == "row-b")
                check("the restored recorder mints a new id", second.set.id != logged.set.id)
            }
        } else {
            check("a set is logged and saved before the round trip", false)
        }
    }

    // MARK: - Corrupt data is treated as nothing armed
    do {
        let garbage = TestStore(data: Data("not json".utf8)).makeRecorder()
        check("corrupt data disarms the workout", garbage.workout == nil)
        check("corrupt data clears the sets", garbage.sets.isEmpty)
        check("corrupt data clears restEnd", garbage.restEnd == 0)
        check("corrupt data clears endedRest", garbage.endedRest == 0)
        check("a disarmed recorder ingests nothing", garbage.ingest(t: T0 + 1_000, bpm: 80) == nil)

        let wrongVersion = TestStore(data: Data(
            #"{"version":99,"workout":null,"sets":[],"restEnd":0,"endedRest":0}"#.utf8
        )).makeRecorder()
        check("an unknown version disarms the workout", wrongVersion.workout == nil)
        check("an unknown version clears the sets", wrongVersion.sets.isEmpty)
    }

    // MARK: - Acknowledgement through merged
    do {
        let recorder = makeArmedRecorder()
        var curve = effortCurve(efforts: 1, rest: 60)
        let first = setsOf(feed(recorder, curve.samples))
        if let logged = first.first {
            let acknowledged = testWorkout([("row-b", 90)], restEnd: logged.set.at + 90_000,
                                           merged: [logged.set.id])
            recorder.setWorkout(acknowledged, now: T0 + 160_000)
            check("the acknowledged set is dropped", recorder.sets.isEmpty)
            check("the snapshot restEnd is taken", recorder.restEnd == logged.set.at + 90_000)
            check("endedRest stays cleared", recorder.endedRest == 0)
            // Re-sending the same snapshot changes nothing.
            recorder.setWorkout(acknowledged, now: T0 + 161_000)
            check("re-acknowledgement is idempotent",
                  recorder.sets.isEmpty && recorder.restEnd == logged.set.at + 90_000)
            // The next set lands on the next row.
            curve.hold(80, seconds: 30)
            curve.hold(140, seconds: 40)
            curve.hold(80, seconds: 90)
            let rest = setsOf(feed(recorder, Array(curve.samples.dropFirst(160))))
            check("one set is logged after the acknowledgement", rest.count == 1)
            if let second = rest.first {
                check("the next set lands on the next row", second.set.rowId == "row-b")
                check("the next set has a new id", second.set.id != logged.set.id)
            }
            check("only the new set is pending", recorder.sets == rest.map { $0.set })
        } else {
            check("a set is logged before acknowledging", false)
        }
    }

    // MARK: - A stale snapshot keeps the native rest and never re-targets a logged row
    do {
        let recorder = makeArmedRecorder()
        var curve = effortCurve(efforts: 1, rest: 60)
        let first = setsOf(feed(recorder, curve.samples))
        if let logged = first.first {
            let nativeRestEnd = recorder.restEnd
            // JS has not applied anything yet: same targets, no timer, nothing merged.
            recorder.setWorkout(testWorkout([("row-a", 90), ("row-b", 90)]), now: T0 + 160_000)
            check("the stale snapshot keeps the native restEnd", recorder.restEnd == nativeRestEnd)
            check("the stale snapshot keeps the pending set", recorder.sets == [logged.set])
            check("the stale snapshot keeps endedRest", recorder.endedRest == 0)
            curve.hold(80, seconds: 30)
            curve.hold(140, seconds: 40)
            curve.hold(80, seconds: 90)
            let rest = setsOf(feed(recorder, Array(curve.samples.dropFirst(160))))
            check("one more set is logged after the stale snapshot", rest.count == 1)
            if let second = rest.first {
                check("a logged row is never re-targeted", second.set.rowId == "row-b")
            }
            check("both sets stay pending", recorder.sets.map { $0.rowId } == ["row-a", "row-b"])
        } else {
            check("a set is logged before the stale snapshot", false)
        }
    }

    // MARK: - endedRest lifecycle
    do {
        // Armed while a rest JS started manually is still running.
        let recorder = TestStore().makeRecorder()
        let manualRest = T0 + 300_000
        recorder.setWorkout(testWorkout([("row-a", 90)], restEnd: manualRest), now: T0)
        let curve = effortCurve(efforts: 1, rest: 90)
        // Feed until the new effort ends the running rest early.
        var restEndedAt: Double?
        var fedCount = 0
        for sample in curve.samples {
            fedCount += 1
            guard let change = recorder.ingest(t: sample.t, bpm: sample.bpm) else { continue }
            switch change {
            case .restEnded:
                restEndedAt = sample.t
            case .set:
                check("the rest ends before any set completes", false)
            }
            break
        }
        if let endedAt = restEndedAt {
            check("the effort ends the running rest", recorder.endedRest == manualRest)
            check("restEnd clears when the rest ends", recorder.restEnd == 0)
            check("the effort arrives during the effort",
                  endedAt >= T0 + 60_000 && endedAt <= T0 + 100_000)
            // JS has not yet applied the early end: the snapshot still carries it.
            recorder.setWorkout(testWorkout([("row-a", 90)], restEnd: manualRest), now: endedAt + 1_000)
            check("an unapplied early end keeps restEnd at 0", recorder.restEnd == 0)
            check("an unapplied early end keeps endedRest", recorder.endedRest == manualRest)
            // JS applies the early end: the snapshot's restEnd differs from endedRest.
            recorder.setWorkout(testWorkout([("row-a", 90)]), now: endedAt + 2_000)
            check("an applied early end keeps restEnd at 0", recorder.restEnd == 0)
            check("an applied early end clears endedRest", recorder.endedRest == 0)
            // The effort in progress still completes as a set on the first target.
            let rest = setsOf(feed(recorder, Array(curve.samples.dropFirst(fedCount))))
            check("the effort completes as one set", rest.count == 1)
            if let logged = rest.first {
                check("the set lands on the first target", logged.set.rowId == "row-a")
                check("the set is backdated into the effort",
                      logged.set.at >= T0 + 60_000 && logged.set.at <= T0 + 115_000)
                check("the set starts a fresh rest", logged.restEnd == logged.set.at + 90_000)
            }
        } else {
            check("an effort during a running rest ends it", false)
        }
    }

    // MARK: - Undo returns the row as a target and the next set is new
    do {
        let recorder = makeArmedRecorder()
        var curve = effortCurve(efforts: 1, rest: 60)
        let first = setsOf(feed(recorder, curve.samples))
        if let logged = first.first {
            // JS acknowledges the set...
            recorder.setWorkout(testWorkout([("row-b", 90)], restEnd: logged.set.at + 90_000,
                                            merged: [logged.set.id]), now: T0 + 160_000)
            check("the acknowledged set is dropped before the undo", recorder.sets.isEmpty)
            // ...then the person undoes it: the row returns as a target.
            recorder.setWorkout(testWorkout([("row-a", 90), ("row-b", 90)],
                                            merged: [logged.set.id]), now: T0 + 161_000)
            check("the undo keeps the acknowledgement", recorder.sets.isEmpty)
            check("the undo takes the snapshot restEnd", recorder.restEnd == 0)
            curve.hold(80, seconds: 30)
            curve.hold(140, seconds: 40)
            curve.hold(80, seconds: 90)
            let rest = setsOf(feed(recorder, Array(curve.samples.dropFirst(160))))
            check("one set is logged after the undo", rest.count == 1)
            if let second = rest.first {
                check("the undo makes the row a target again", second.set.rowId == "row-a")
                check("the re-logged set has a new id", second.set.id != logged.set.id)
            }
        } else {
            check("a set is logged before the undo", false)
        }
    }

    // MARK: - A changed first target cancels the effort in progress
    do {
        // Control: without the target change both efforts complete.
        let control = makeArmedRecorder()
        let controlSets = setsOf(feed(control, effortCurve(efforts: 2).samples))
        check("the control logs both efforts", controlSets.count == 2)
        if let firstControl = controlSets.first {
            check("the control logs the first row first", firstControl.set.rowId == "row-a")
        }

        // The first target changes 20 s into the first effort.
        let recorder = makeArmedRecorder()
        let curve = effortCurve(efforts: 2)
        _ = feed(recorder, Array(curve.samples.prefix(80)))
        recorder.setWorkout(testWorkout([("row-b", 90)]), now: T0 + 80_000)
        let rest = setsOf(feed(recorder, Array(curve.samples.dropFirst(80))))
        check("only one set is logged after the target change", rest.count == 1)
        if let logged = rest.first {
            // Without the cancel the first effort would have logged at ~101 s.
            check("the cancelled effort never logs", logged.set.at >= T0 + 190_000)
            check("the later effort is backdated into its own effort", logged.set.at <= T0 + 245_000)
            check("the later effort lands on the new first target", logged.set.rowId == "row-b")
        }
    }

    // MARK: - A different draftId or strapId starts over
    do {
        let recorder = makeArmedRecorder([("row-a", 90)])
        _ = feed(recorder, effortCurve(efforts: 1, rest: 60).samples)
        check("a set is logged before re-arming", recorder.sets.count == 1)

        recorder.setWorkout(testWorkout([("row-x", 60)], draftId: "d2", strapId: "s1",
                                        restEnd: T0 + 500_000), now: T0 + 200_000)
        check("a new draft drops the pending sets", recorder.sets.isEmpty)
        check("a new draft clears endedRest", recorder.endedRest == 0)
        check("a new draft takes the snapshot restEnd", recorder.restEnd == T0 + 500_000)
        check("a new draft replaces the workout", recorder.workout?.draftId == "d2")

        recorder.setWorkout(testWorkout([("row-y", 60)], draftId: "d2", strapId: "s2"),
                            now: T0 + 201_000)
        check("a new strap drops the pending sets", recorder.sets.isEmpty)
        check("a new strap takes the snapshot restEnd", recorder.restEnd == 0)
        check("a new strap replaces the workout", recorder.workout?.strapId == "s2")

        var next = TestCurve(start: T0 + 300_000)
        next.hold(80, seconds: 60)
        next.hold(140, seconds: 40)
        next.hold(80, seconds: 90)
        let sets = setsOf(feed(recorder, next.samples))
        check("the new strap logs one set", sets.count == 1)
        if let logged = sets.first {
            check("the set lands on the new target", logged.set.rowId == "row-y")
            check("the set carries the new draft", logged.set.draftId == "d2")
        }
    }

    // MARK: - Null clears everything saved
    do {
        let store = TestStore()
        let recorder = store.makeRecorder()
        recorder.setWorkout(testWorkout([("row-a", 90)]), now: T0)
        _ = feed(recorder, effortCurve(efforts: 1, rest: 60).samples)
        check("a set is logged before disarming", recorder.sets.count == 1)
        check("data is saved before disarming", store.data != nil)

        recorder.setWorkout(nil, now: T0 + 200_000)
        check("null disarms the workout", recorder.workout == nil)
        check("null clears the pending sets", recorder.sets.isEmpty)
        check("null clears restEnd", recorder.restEnd == 0)
        check("null clears endedRest", recorder.endedRest == 0)
        check("null clears the saved data", store.data == nil)
        check("a disarmed recorder ingests nothing", recorder.ingest(t: T0 + 201_000, bpm: 80) == nil)
    }

    // MARK: - Reading gate
    do {
        var gate = HeartRateReadingGate()
        check("the first packet passes", gate.accept(at: 1_000))
        check("normal 1 Hz passes",
              gate.accept(at: 2_000) && gate.accept(at: 3_000) && gate.accept(at: 10_000))
        // A suspension, then the backlog burst iOS delivers in one go.
        check("the gap after a suspension is rejected", !gate.accept(at: 70_000))
        check("burst packet 1 is rejected", !gate.accept(at: 70_050))
        check("burst packet 2 is rejected", !gate.accept(at: 70_100))
        check("burst packet 3 is rejected", !gate.accept(at: 70_200))
        check("a normal packet inside the window is rejected", !gate.accept(at: 70_700))
        check("live packets resume after the window", gate.accept(at: 71_300))
        check("normal 1 Hz still passes", gate.accept(at: 72_300))
        // Time going backwards resets the gate.
        check("a later packet passes", gate.accept(at: 80_000))
        check("time going backwards resets and passes", gate.accept(at: 75_000))
        check("the reset gate keeps passing", gate.accept(at: 76_000))
        // reset() makes the next packet first again.
        var other = HeartRateReadingGate()
        check("a fresh gate passes its first packet", other.accept(at: 0))
        check("a fresh gate rejects a gap", !other.accept(at: 100_000))
        other.reset()
        check("reset makes the next packet first", other.accept(at: 100_500))
    }

    // MARK: - Reading gate: a connected band must never be starved
    do {
        // A band that reports only every 12 s: one reading is spent proving
        // the gap is its cadence and not a backlog, the rest pass.
        var slow = HeartRateReadingGate()
        let slowPassed = (0..<10).filter { slow.accept(at: 1_000 + Double($0) * 12_000) }.count
        check("a slow band is not starved (\(slowPassed)/10)", slowPassed == 9)

        // Both traits can occur together. A duplicate must not reset the
        // slow cadence, or every reading after the first gets discarded.
        var slowPairs = HeartRateReadingGate()
        var delivered = 0
        for second in 0..<10 {
            let t = 1_000 + Double(second) * 12_000
            if slowPairs.accept(at: t) { delivered += 1 }
            check("a slow duplicate is filtered", !slowPairs.accept(at: t + 40))
        }
        check("slow pairs resume after the first gap", delivered == 9)
        check("a third packet is filtered", !slowPairs.accept(at: 109_080))
        check("a burst resets slow cadence", !slowPairs.accept(at: 121_000))

        // A band that sends each reading twice, 40 ms apart: one of each pair.
        var paired = HeartRateReadingGate()
        var pairedPassed = 0
        for second in 0..<10 {
            let t = 1_000 + Double(second) * 1_000
            if paired.accept(at: t) { pairedPassed += 1 }
            if paired.accept(at: t + 40) { pairedPassed += 1 }
        }
        check("a paired-packet band is not starved (\(pairedPassed)/10)", pairedPassed == 10)

        // The same band after a suspension recovers within a few seconds.
        var resumed = 0
        for second in 0..<10 {
            let t = 100_000 + Double(second) * 1_000
            if resumed == 0, second < 1 { check("the gap is still rejected", !paired.accept(at: t)) }
            else if paired.accept(at: t) { resumed += 1 }
            _ = paired.accept(at: t + 40)
        }
        check("a paired-packet band recovers after a gap (\(resumed))", resumed >= 6)

        // One suspension in a 1 Hz stream still drops its whole backlog.
        var stream = HeartRateReadingGate()
        check("stream runs", stream.accept(at: 1_000) && stream.accept(at: 2_000))
        let backlog = (0..<60).filter { stream.accept(at: 60_000 + Double($0) * 20) }.count
        check("a long backlog is dropped (\(backlog))", backlog == 0)
        check("live readings resume", stream.accept(at: 63_500))
    }

    // MARK: - 2A37 packets
    do {
        check("uint8 bpm", HeartRateMeasurement.bpm([0x00, 72]) == 72)
        check("uint16 bpm", HeartRateMeasurement.bpm([0x01, 0x2C, 0x01]) == 300)
        check("contact detected", HeartRateMeasurement.bpm([0x06, 72]) == 72)
        // Contact supported but never reported as detected, with a real rate.
        check("a rate without the contact bit still counts", HeartRateMeasurement.bpm([0x04, 72]) == 72)
        check("RR and energy fields are skipped", HeartRateMeasurement.bpm([0x1C, 72, 1, 0, 0x40, 0x03]) == 72)
        check("zero is no reading", HeartRateMeasurement.bpm([0x04, 0]) == nil)
        check("clipped packets", HeartRateMeasurement.bpm([]) == nil && HeartRateMeasurement.bpm([0]) == nil
              && HeartRateMeasurement.bpm([0x01, 72]) == nil)
    }

    // MARK: - isStale
    do {
        let recorder = TestStore().makeRecorder()
        check("nothing armed is stale", recorder.isStale(now: T0))
        recorder.setWorkout(testWorkout([("row-a", 90)]), now: T0)
        check("freshly armed is not stale", !recorder.isStale(now: T0 + threeHours - 1_000))
        check("armed for 3 hours is stale", recorder.isStale(now: T0 + threeHours))
        recorder.setWorkout(testWorkout([("row-a", 90)]), now: T0 + 1_000_000)
        check("a setWorkout call refreshes the clock",
              !recorder.isStale(now: T0 + 1_000_000 + threeHours - 1_000))
        check("3 hours after the call is stale", recorder.isStale(now: T0 + 1_000_000 + threeHours))

        // A detected set refreshes the clock too.
        let other = TestStore().makeRecorder()
        other.setWorkout(testWorkout([("row-a", 90)]), now: T0)
        var detectedAt: Double?
        for sample in effortCurve(efforts: 1, rest: 60).samples {
            guard let change = other.ingest(t: sample.t, bpm: sample.bpm) else { continue }
            switch change {
            case .set:
                detectedAt = sample.t
            case .restEnded:
                check("no rest ends in the isStale curve", false)
            }
            break
        }
        if let at = detectedAt {
            check("a detected set refreshes the clock", !other.isStale(now: at + threeHours - 1_000))
            check("3 hours after the set is stale", other.isStale(now: at + threeHours))
        } else {
            check("a set is detected for the isStale check", false)
        }
        other.setWorkout(nil, now: T0 + 500_000)
        check("disarmed is stale again", other.isStale(now: T0 + 500_000))
    }

    // MARK: - connectionLost cancels the effort in progress
    do {
        let curve = effortCurve(efforts: 1, rest: 90)
        // Control: without the dropout the effort completes.
        let control = makeArmedRecorder([("row-a", 90)])
        check("the control logs the effort", setsOf(feed(control, curve.samples)).count == 1)

        // The connection drops 20 s into the effort.
        let recorder = makeArmedRecorder([("row-a", 90)])
        _ = feed(recorder, Array(curve.samples.prefix(80)))
        recorder.connectionLost()
        let rest = setsOf(feed(recorder, Array(curve.samples.dropFirst(80))))
        check("the dropped effort never logs", rest.isEmpty)
        check("no set is pending after the dropout", recorder.sets.isEmpty)
    }

    return failures
}
