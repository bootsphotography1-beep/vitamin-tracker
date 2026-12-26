import Foundation

// tests/watch-workout.test.tsx writes the state fixture from the real TypeScript and applies the action
// fixture with it, so these checks hold both sides to one shape and one outcome.

var failures = 0
func check(_ condition: Bool, _ what: String, line: Int = #line) {
    if !condition { failures += 1; print("FAILED line \(line): \(what)") }
}
func load(_ index: Int) -> String {
    let path = CommandLine.arguments[index]
    guard let text = try? String(contentsOfFile: path, encoding: .utf8) else { print("cannot read \(path)"); exit(2) }
    return text
}

let stateJSON = load(1)
guard let state = WatchWorkoutState(json: stateJSON), let start = state.workout else { print("the state does not decode"); exit(1) }
/// The moment the fixture was made, a minute into the workout.
let now = 1_800_000_060_000.0
func model() -> WatchWorkoutModel {
    var m = WatchWorkoutModel()
    m.receive(state, revision: 1)
    return m
}
func changed(_ change: (inout WatchWorkoutState) -> Void) -> WatchWorkoutState {
    var next = state
    change(&next)
    return next
}

// The TypeScript state.
check(start.sets.map(\.id) == ["bench-2", "bench-3", "pull-1", "plank-1"], "open sets in order: \(start.sets.map(\.id))")
check(start.sets[0].weight == 80 && start.sets[0].reps == 8 && start.sets[0].unitLabel == "kg", "values of the next set")
check(start.sets.map(\.load) == [.required, .required, .added, .none], "kinds of load")
check(start.done == 1 && start.total == 5, "progress")
check(WatchWorkoutState(json: stateJSON.replacingOccurrences(of: "\"v\": 1", with: "\"v\": 2")) == nil, "a newer shape is refused")
check(WatchWorkoutState(json: "{}") == nil, "junk is refused")

// Logging: the set leaves, the rest starts, and the next set follows the one just done.
var m = model()
m.nudge(.weight, steps: 1)
m.nudge(.weight, steps: -0.5)
m.nudge(.reps, steps: 2)
check(m.workout?.sets.first?.weight == 81.25 && m.workout?.sets.first?.reps == 10, "dialled values")
let first = m.complete(at: now, id: "a1")
check(first?.weight == 81.25 && first?.reps == 10 && first?.unit == "kg" && first?.setId == "bench-2", "the action carries what was shown")
check(first?.restEnd == now + 120_000, "and when its rest ends")
check(m.workout?.sets.first?.id == "bench-3" && m.workout?.done == 2, "the next set comes up")
check(m.workout?.sets.first?.weight == 81.25 && m.workout?.sets.first?.reps == 10, "an unknown set takes the last one's values")
check(m.rest(at: now)?.setId == "bench-2" && m.rest(at: now + 120_000) == nil, "the rest runs and ends")

// Rest controls.
check(m.adjustRest(by: 15, at: now + 1000, id: "a2")?.restEnd == now + 135_000, "+15")
check(m.rest(at: now)?.seconds == 135, "the full length moves along")
check(m.adjustRest(by: -15, at: now + 2000, id: "a3")?.restEnd == now + 120_000, "-15")
check(m.rest(at: now)?.progress(at: now + 60_000) == 0.5, "halfway")
check(m.skipRest(at: now + 3000, id: "a4")?.restEnd == 0 && m.rest(at: now + 3000) == nil, "skip")
check(m.skipRest(at: now + 3000) == nil && m.adjustRest(by: 15, at: now + 3000) == nil, "nothing left to skip or change")

// A set started from the wrist while a value was being dialled keeps the value.
m.nudge(.reps, steps: -3)
check(m.workout?.sets.first?.reps == 7, "dialled during the pause")

// The iPhone answers. Until it lists an action, the watch keeps showing it.
var late = model()
_ = late.complete(at: now, id: "a1")
late.receive(state, revision: 2)
check(late.pending.count == 1 && late.workout?.sets.first?.id == "bench-3", "a state without the action does not undo it")
late.receive(changed { $0.applied = ["a1"]; $0.workout?.sets.removeFirst(); $0.workout?.done = 2 }, revision: 3)
check(late.pending.isEmpty && late.workout?.sets.first?.id == "bench-3" && late.workout?.done == 2, "acknowledged")
check(!late.receive(state, revision: 2) && late.workout?.done == 2, "an older state arriving late is ignored")

// The iPhone turned the set down: it comes back.
var refused = model()
_ = refused.complete(at: now, id: "a1")
refused.receive(changed { $0.applied = ["a1"] }, revision: 2)
check(refused.workout?.sets.first?.id == "bench-2", "a refused set is open again")

// Changing the same set on the iPhone wins over a value being dialled; another change does not.
var dialled = model()
dialled.nudge(.reps, steps: 1)
dialled.receive(changed { $0.workout?.sets[1].reps = 3 }, revision: 2)
check(dialled.workout?.sets.first?.reps == 9, "another set changed")
dialled.receive(changed { $0.workout?.sets[0].reps = 5 }, revision: 3)
check(dialled.workout?.sets.first?.reps == 5, "this set changed")

// Limits.
var limits = model()
limits.nudge(.weight, steps: -1000)
check(limits.workout?.sets.first?.weight == 0 && limits.complete(at: now) == nil, "a bench press needs a weight")
limits.nudge(.weight, steps: 100_000)
limits.nudge(.reps, steps: -1000)
check(limits.workout?.sets.first?.weight == 600 && limits.workout?.sets.first?.reps == 1, "ends of the scale")
_ = limits.complete(at: now, id: "1"); _ = limits.complete(at: now, id: "2")
let pullUp = limits.complete(at: now, id: "3")
check(pullUp?.setId == "pull-1" && pullUp != nil && pullUp?.weight == nil, "a pull-up without extra weight")
limits.nudge(.weight, steps: 1)
check(limits.workout?.sets.first?.weight == nil, "a plank has no weight")
_ = limits.complete(at: now, id: "4")
check(limits.workout?.sets.isEmpty == true && limits.workout?.done == 5 && limits.rest(at: now) == nil, "all done, nothing to rest for")
check(limits.complete(at: now) == nil, "nothing left to log")

// Another workout, or none, drops what belonged to the old one.
var over = model()
_ = over.complete(at: now, id: "a1")
over.receive(changed { $0.workout = nil }, revision: 2)
check(over.workout == nil && over.pending.isEmpty, "the workout ended")

// It all survives a relaunch.
let saved = try! JSONEncoder().encode(m)
check((try? JSONDecoder().decode(WatchWorkoutModel.self, from: saved)) == m, "saved and restored")

// The iPhone's queue.
var queue = WatchActionQueue()
let sent = WatchAction.decode(WatchAction.encode(m.pending))
check(sent == m.pending && sent.count == 4, "actions survive the trip")
check(queue.receive(Array(sent.reversed())).count == 4 && queue.receive(sent).isEmpty, "a repeat is not news")
check(queue.actions.map(\.id) == ["a1", "a2", "a3", "a4"], "in the order they were done")
queue.acknowledge(["a1", "a3"])
check(queue.actions.map(\.id) == ["a2", "a4"], "acknowledged ones leave")

// The same actions, the same outcome as applyWatchActions.
struct Script: Decodable {
    struct Expected: Decodable { let open: [String]; let done: Int; let restEnd: Double; let seconds: Double }
    let actions: [WatchAction]
    let expected: Expected
}
do {
    let script = try JSONDecoder().decode(Script.self, from: Data(load(2).utf8))
    var workout = start
    for action in script.actions { workout.apply(action) }
    check(workout.sets.map(\.id) == script.expected.open && workout.done == script.expected.done, "same sets as TypeScript")
    check(workout.rest?.endAt == script.expected.restEnd && workout.rest?.seconds == script.expected.seconds, "same rest as TypeScript: \(String(describing: workout.rest))")
} catch { check(false, "the action fixture does not decode: \(error)") }

print(failures == 0 ? "Watch workout tests passed." : "\(failures) watch workout check(s) failed.")
exit(failures == 0 ? EXIT_SUCCESS : EXIT_FAILURE)
