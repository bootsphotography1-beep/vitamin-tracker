import { describe, expect, it } from "vitest";
import { closestModel } from "../src/components/train/LoadHelper";
import { applyRoutineDiff, applyWorkoutImport, barbellBreakdown, diffRoutineSession, equipmentClass, machineBreakdown, machinePresetFor, previewWorkoutImport, quickSwapPreset, resolveBarbell, saveWorkoutImport, setQuickSwap } from "../src/lib/train/engines";
import { isStepUp, nextHint } from "../src/lib/train/nextHint";
import type { CustomPlan } from "../src/lib/train/plans";
import { quickSwapIdeas, quickSwapSlotFor, quickSwapTarget, swapLift, unswapLift } from "../src/lib/train/quickSwap";
import { routineChanges } from "../src/lib/train/routineChanges";
import { fillDays, liftGrowth, rankedLifts, recentWeeks, trainedDays, twelveMonths, weeklyVolumes } from "../src/lib/train/trendsView";
import type { LoggedSet, NextTarget, WorkoutSession } from "../src/lib/train/types";
import { byId, initialTraining, logDetectedSet, mergeDetectedSets, newLift, plans, rowHint, startHintedDraft, type Draft, type Lift } from "../src/lib/train/workout";

const set = (amount: number, reps: number, kind: LoggedSet["kind"] = "working"): LoggedSet =>
  ({ id: Math.random().toString(36), kind, load: amount ? { amount, unit: "kg" } : null, reps, completedAt: "2026-12-01T10:00:00Z" });
const session = (id: string, date: string, exercises: WorkoutSession["exercises"], more: Partial<WorkoutSession> = {}): WorkoutSession =>
  ({ id, date, startedAt: date + "T09:00:00Z", endedAt: date + "T10:00:00Z", updatedAt: date + "T10:00:00Z", editVersion: 1, deletedAt: null, deload: false, exercises, ...more });

describe("next-time hint", () => {
  const last = { weight: "60", unit: "kg" as const, reps: "8" };
  const target = (reason: NextTarget["reason"], amount: number | null, min = 6): NextTarget =>
    ({ exerciseId: "x", load: amount == null ? null : { amount, unit: "kg" }, reps: { min, max: 10 }, sets: 3, reason });

  it("keeps last session's values on both heart-rate paths even when the grey target steps up", () => {
    const base = initialTraining();
    const lift = newLift("barbell-bench-press");
    const draft = { ...startHintedDraft("kg", []), lifts: [lift] };
    const sessions = [session("prior", "2032-01-01", [{ exerciseId: lift.slot.exerciseId, sets: [set(60, 10)] }])];
    const data = { ...base, settings: { ...base.settings, heartRate: true }, sessions, draft };
    const row = lift.rows[0], at = draft.start + 1000;
    expect(Number(rowHint(data, draft, lift, row)?.weight)).toBeGreaterThan(60);
    const live = logDetectedSet(data, draft.id, row.id, at);
    const native = mergeDetectedSets(data, [{ id: "pulse", draftId: draft.id, rowId: row.id, at }], 0, at);
    for (const result of [live, native]) {
      expect(result.draft?.lifts[0].rows[0]).toMatchObject({ weight: "60", reps: "10", autoLogged: true });
    }
  });
  it("steps up weight or reps, and says so", () => {
    expect(nextHint(last, target("add-load", 62.5))).toEqual({ weight: "62.5", unit: "kg", reps: "6" });
    expect(nextHint(last, target("add-reps", 60, 9))).toEqual({ ...last, reps: "9" });
    expect(isStepUp(last, nextHint(last, target("add-load", 62.5)))).toBe(true);
  });
  it("keeps last time's values for back-off sets, no target and no history", () => {
    expect(nextHint({ ...last, weight: "40" }, target("add-load", 62.5))).toMatchObject({ weight: "40", reps: "8" });
    expect(nextHint(last, null)).toBe(last);
    expect(nextHint(undefined, target("add-load", 62.5))).toBeUndefined();
    expect(isStepUp(last, last)).toBe(false);
  });
});

describe("plates and machines", () => {
  it("solves each side, and says when a weight cannot be made", () => {
    expect(barbellBreakdown({ amount: 82.5, unit: "kg" }, { amount: 20, unit: "kg" })).toMatchObject({ perSide: [25, 5, 1.25], exact: true });
    expect(barbellBreakdown({ amount: 81, unit: "kg" }, { amount: 20, unit: "kg" })).toMatchObject({ exact: false, achievedTotal: 80 });
    expect(barbellBreakdown({ amount: 10, unit: "kg" }, { amount: 20, unit: "kg" }).feasible).toBe(false);
    expect(resolveBarbell({ unit: "lb" }).bar).toEqual({ amount: 45, unit: "lb" });
  });
  it("takes the machine's own resistance off before counting plates", () => {
    const own = machinePresetFor({ unit: "lb", machinePresetId: "custom", customMachine: { brandLabel: "Gym 80", model: "", loading: "plate-loaded",
      action: "unilateral", startingResistance: { amount: 25, unit: "lb" } } });
    expect(machineBreakdown({ amount: 140, unit: "lb" }, own)).toMatchObject({ startTotal: 50, addedPerSleeve: [45], exact: true });
    expect(machineBreakdown({ amount: 140, unit: "lb" }, own, { startingResistance: { amount: 0, unit: "lb" } })).toMatchObject({ addedPerSleeve: [45, 25] });
    expect(machinePresetFor({ unit: "lb", machinePresetId: "hs-iso-chest-press" })).toMatchObject({ brand: "hammer-strength", action: "unilateral" });
  });
  it("starts a brand on the model that fits the lift", () => {
    expect(closestModel("hammer-strength", byId.get("leg-press")!).model).toContain("Leg Press");
    expect(closestModel("cybex", byId.get("leg-press")!).brand).toBe("cybex");
  });
  it("only calls a barbell a barbell", () => {
    expect(equipmentClass(byId.get("barbell-back-squat")!)).toBe("barbell");
    expect(equipmentClass(byId.get("leg-press")!)).toBe("plate-loaded-machine");
    expect(equipmentClass(byId.get("dumbbell-bench-press")!)).toBe("dumbbell");
    expect(equipmentClass(byId.get("lat-pulldown")!)).not.toBe("barbell");
  });
});

describe("quick swap", () => {
  const data = initialTraining();
  const program = plans.find(p => p.id === "full-body")!;
  const draft = startHintedDraft("kg", [], program, 0);
  const lift = draft.lifts[0];
  const other = quickSwapIdeas(data, draft, lift)[0];

  it("suggests close stand-ins that are not already in the workout", () => {
    const ideas = quickSwapIdeas(data, draft, lift);
    expect(ideas.length).toBeGreaterThan(0);
    const used = new Set(draft.lifts.map(l => l.slot.exerciseId));
    expect(ideas.some(e => used.has(e.id))).toBe(false);
  });
  it("remembers a backup for the routine's place and offers the way back once it is on", () => {
    const slot = quickSwapSlotFor(data, draft, lift);
    expect(slot).toMatchObject({ routineId: program.id, slotId: lift.slot.id });
    const saved = setQuickSwap(data, slot, other.id);
    expect(quickSwapPreset(saved, slot)?.id).toBe(other.id);
    expect(quickSwapTarget(saved, draft, lift)?.id).toBe(other.id);
    const swapped: Lift = { ...lift, id: "new", slot: { ...lift.slot, exerciseId: other.id } };
    const next = swapLift(draft, lift.id, swapped);
    expect(quickSwapTarget(saved, next, swapped)?.id).toBe(lift.slot.exerciseId);
    expect(setQuickSwap(saved, slot, null).quickSwapBySlot).toEqual({});
  });
  it("keeps finished sets on a swap, and undo restores the lift only while the new one is unused", () => {
    const started: Lift = { ...lift, rows: lift.rows.map((r, i) => i ? r : { ...r, weight: "60", reps: "8", done: "2026-12-01T10:00:00Z" }) };
    const before: Draft = { ...draft, lifts: [started, ...draft.lifts.slice(1)] };
    const replacement: Lift = { ...lift, id: "new", slot: { ...lift.slot, exerciseId: other.id } };
    const next = swapLift(before, lift.id, replacement);
    expect(next.lifts.slice(0, 2).map(l => [l.id, l.rows.length])).toEqual([[lift.id, 1], ["new", lift.rows.length]]);
    expect(unswapLift(next, started, "new").lifts).toEqual(before.lifts);
    const used = { ...next, lifts: next.lifts.map(l => l.id === "new" ? { ...l, rows: l.rows.map(r => ({ ...r, reps: "5" })) } : l) };
    expect(unswapLift(used, started, "new")).toBe(used);
  });
  it("leaves excluded exercises out of the fold-out", () => {
    const filtered = { ...data, settings: { ...data.settings, excludedExercises: [other.id] } };
    const saved = setQuickSwap(filtered, quickSwapSlotFor(data, draft, lift), other.id);
    expect(quickSwapIdeas(saved, draft, lift).map(e => e.id)).not.toContain(other.id);
    expect(quickSwapTarget(saved, draft, lift)).toBeUndefined();
  });
});

describe("update routine", () => {
  const planSet = (id: string, weight: string, reps: string) => ({ id, weight, reps, rest: 90 });
  const plan: CustomPlan = { id: "p", name: "Push", unit: "kg", createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-01T00:00:00Z", exercises: [
    { id: "a", exerciseId: "barbell-bench-press", sets: [planSet("a1", "60", "8"), planSet("a2", "60", "8")] },
    { id: "b", exerciseId: "barbell-overhead-press", sets: [planSet("b1", "", "")] },
    { id: "c", exerciseId: "leg-press", sets: [planSet("c1", "100", "10")] },
  ] };
  const done = session("s", "2026-12-01", [
    { exerciseId: "barbell-bench-press", slotId: "a", sets: [set(20, 10, "warmup"), set(62.5, 8), set(62.5, 7), set(62.5, 7)] },
    { exerciseId: "machine-shoulder-press", slotId: "b", sets: [set(40, 10)] },
    { exerciseId: "cable-triceps-pushdown", sets: [set(20, 12)] },
  ], { customPlanId: "p" });
  const diff = diffRoutineSession(plan, done);
  const groups = routineChanges(plan, diff);
  const change = (key: string, kind: string) => groups.find(g => g.key === key)?.changes.find(c => c.kind === kind);

  it("lists what differed, with doing more ticked and doing less left alone", () => {
    expect(change("a", "weight")).toMatchObject({ on: true, from: "60", to: "62.5" });
    expect(change("a", "sets")).toMatchObject({ on: true, from: "2", to: "3" });
    expect(change("a", "reps")).toMatchObject({ on: false, sets: [2] });
    expect(change("b", "swap")).toMatchObject({ on: true, replaced: "barbell-overhead-press" });
    expect(change("c", "removed")).toMatchObject({ on: false });
    expect(groups.at(-1)).toMatchObject({ exerciseId: "cable-triceps-pushdown", changes: [{ kind: "added", on: true }] });
  });
  it("changes only what is ticked, in place", () => {
    const ticked = new Set(groups.flatMap(g => g.changes).filter(c => c.on).flatMap(c => c.ids));
    const next = applyRoutineDiff(plan, diff, ticked);
    expect(next.id).toBe("p");
    expect(next.exercises.map(e => e.exerciseId)).toEqual(["barbell-bench-press", "machine-shoulder-press", "leg-press", "cable-triceps-pushdown"]);
    expect(next.exercises[0].sets.map(s => [s.weight, s.reps])).toEqual([["62.5", "8"], ["62.5", "8"], ["62.5", "7"]]);
    expect(applyRoutineDiff(plan, diff, new Set())).toBe(plan);
  });
  it("stays quiet when nothing differed or the workout came from elsewhere", () => {
    const same = session("t", "2026-12-01", [{ exerciseId: "barbell-bench-press", slotId: "a", sets: [set(60, 8), set(60, 8)] }], { customPlanId: "p" });
    expect(routineChanges({ ...plan, exercises: [plan.exercises[0]] }, diffRoutineSession({ ...plan, exercises: [plan.exercises[0]] }, same))).toEqual([]);
    expect(routineChanges(plan, diffRoutineSession(plan, { ...done, customPlanId: "other" }))).toEqual([]);
  });
});

describe("workout import", () => {
  const strong = 'Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps\n'
    + '2024-03-04 07:10:00,"Push, heavy",1h 5m,Bench Press (Barbell),1,60,8\n2024-03-04 07:10:00,"Push, heavy",1h 5m,Zercher Carry Thing,1,40,10\n'
    + '2024-03-06 07:10:00,Pull,50m,Bench Press (Barbell),1,62.5,x\n';
  const hevy = 'title,start_time,end_time,description,exercise_title,superset_id,exercise_notes,set_index,set_type,weight_kg,reps\n'
    + 'Legs,"28 Mar 2024, 17:29","28 Mar 2024, 18:40",,Squat (Barbell),,,0,warmup,40,10\nLegs,"28 Mar 2024, 17:29","28 Mar 2024, 18:40",,Squat (Barbell),,,1,normal,100,5\n';
  const fitnotes = 'Date,Exercise,Category,Weight,Weight Unit,Reps\n2024-02-01,Deadlift,Back,140,kgs,5\n';
  const data = initialTraining();

  it("reads each app's export, matches lifts and reports the rest", () => {
    const a = previewWorkoutImport(data, "strong", strong, { defaultUnit: "kg" });
    expect(a).toMatchObject({ workouts: 1, sets: 2, assumedUnitSets: 2, unmatched: ["Zercher Carry Thing"], problems: [{ line: 4, reason: "reps" }] });
    expect(a.sessions[0]).toMatchObject({ name: "Push, heavy", date: "2024-03-04" });
    expect(a.sessions[0].exercises[0].exerciseId).toBe("barbell-bench-press");
    const b = previewWorkoutImport(data, "hevy", hevy);
    expect(b.sessions[0].exercises[0]).toMatchObject({ exerciseId: "barbell-back-squat", sets: [{ kind: "warmup" }, { kind: "working", load: { amount: 100, unit: "kg" } }] });
    expect(previewWorkoutImport(data, "fitnotes", fitnotes)).toMatchObject({ workouts: 1, assumedUnitSets: 0 });
  });
  it("adds once, honors a manual match and refuses the wrong app's file", () => {
    const preview = previewWorkoutImport(data, "strong", strong, { defaultUnit: "kg", matches: new Map([["Zercher Carry Thing", "barbell-back-squat"]]) });
    expect(preview.unmatched).toEqual([]);
    const next = applyWorkoutImport(data, preview);
    expect(next.sessions).toHaveLength(1);
    expect(previewWorkoutImport(next, "strong", strong, { defaultUnit: "kg" })).toMatchObject({ workouts: 0, duplicateWorkouts: 1 });
    expect(applyWorkoutImport(next, preview)).toBe(next);
    expect(previewWorkoutImport(data, "hevy", strong).problems).toEqual([{ line: 1, reason: "header" }]);
  });
  it("adds nothing when the phone is full", () => {
    const preview = previewWorkoutImport(data, "strong", strong, { defaultUnit: "kg" });
    expect(() => saveWorkoutImport(data, preview, { setItem() { throw new Error("QuotaExceededError"); } })).toThrow();
    expect(data.sessions).toHaveLength(0);
  });
});

describe("trends shapes", () => {
  const bench = (amount: number) => [{ exerciseId: "barbell-bench-press", sets: [set(amount, 5)] }];
  const sessions = [session("a", "2026-12-01", bench(60)), session("b", "2026-12-08", bench(62.5)), session("run", "2026-12-08", []),
    session("gone", "2026-12-09", bench(100), { deletedAt: "2026-12-10T00:00:00Z" })];

  it("groups volume by Monday week and leaves deleted workouts out", () => {
    expect(weeklyVolumes(sessions, "2026-12-10", "kg", 3).map(w => [w.start, w.volume, w.workouts]))
      .toEqual([["2026-11-23", 0, 0], ["2026-11-30", 300, 1], ["2026-12-07", 313, 1]]);
    expect(rankedLifts(sessions, "2026-12-10")).toEqual(["barbell-bench-press"]);
  });
  it("marks each day once, lifts before other workouts", () => {
    const days = trainedDays(sessions);
    expect(days.get("2026-12-08")).toMatchObject({ mark: "lift", sessionId: "b" });
    expect(days.has("2026-12-09")).toBe(false);
  });
  it("covers twelve calendar months, leap day included", () => {
    const months = twelveMonths("2028-12-10");
    expect(months).toHaveLength(12);
    expect(months[0].key).toBe("2028-01");
    expect(months[1].days).toHaveLength(29);
    expect(twelveMonths("2026-12-10")[11]).toMatchObject({ key: "2026-12", blanks: 1 });
  });
  it("joins gaps between readings and never guesses past the ends", () => {
    expect(fillDays(["a", "b", "c", "d"], new Map([["b", 10], ["d", 20]]))).toEqual([null, 10, 15, 20]);
    expect(fillDays(["a", "b"], new Map([["a", 1]]))).toEqual([1, null]);
  });
});

describe("lift growth line", () => {
  const lift = (exerciseId: string, amount: number) => ({ exerciseId, sets: [set(amount, 5)] });
  const bench = "barbell-bench-press", squat = "barbell-back-squat", curl = "dumbbell-bicep-curl";

  it("averages each lift against its own first number, week by week, carrying a missed week forward", () => {
    const sessions = [
      session("a", "2026-11-02", [lift(bench, 100), lift(squat, 50)]),
      session("b", "2026-11-09", [lift(bench, 110)]),
      session("c", "2026-11-23", [lift(squat, 60)]),
    ];
    expect(liftGrowth(sessions, "2026-11-25", "kg", "top", []).map(p => [p.date, Math.round(p.value)])).toEqual([
      ["2026-11-02", 100], ["2026-11-09", 105], ["2026-11-16", 105], ["2026-11-23", 115],
    ]);
  });
  it("holds a lift that starts later at 100 and leaves out one trained once", () => {
    const sessions = [
      session("a", "2026-11-02", [lift(bench, 100)]),
      session("b", "2026-11-09", [lift(bench, 120), lift(squat, 80), lift(curl, 40)]),
      session("c", "2026-11-16", [lift(squat, 100)]),
    ];
    expect(liftGrowth(sessions, "2026-11-16", "kg", "top", []).map(p => Math.round(p.value))).toEqual([100, 110, 123]);
  });
  it("counts only the last three months, at most five lifts, and takes a week's best", () => {
    const old = session("old", "2026-06-01", [lift(bench, 10)]);
    const sessions = [old, session("a", "2026-11-02", [lift(bench, 100)]), session("b", "2026-11-09", [lift(bench, 130)]), session("c", "2026-11-11", [lift(bench, 90)])];
    expect(liftGrowth(sessions, "2026-11-11", "kg", "top", []).map(p => p.value)).toEqual([100, 130]);
    const many = ["barbell-bench-press", "barbell-back-squat", "leg-press", "lat-pulldown", "t-bar-row", "dumbbell-bicep-curl"];
    const six = [session("x", "2026-11-02", many.map(id => lift(id, 100))), session("y", "2026-11-09", many.map((id, i) => lift(id, i === 5 ? 700 : 100))),
      ...[1, 2].map(n => session("z" + n, `2026-11-1${n}`, many.slice(0, 5).map(id => lift(id, 100))))];
    expect(liftGrowth(six, "2026-11-12", "kg", "top", []).map(p => p.value)).toEqual([100, 100]);
  });
  it("has a start and an end inside one week, and nothing without two sessions", () => {
    const week = [session("a", "2026-11-02", [lift(bench, 100)]), session("b", "2026-11-05", [lift(bench, 105)])];
    expect(liftGrowth(week, "2026-11-05", "kg", "top", [])).toEqual([{ date: "2026-11-02", value: 100 }, { date: "2026-11-02", value: 105 }]);
    expect(liftGrowth([week[0]], "2026-11-05", "kg", "top", [])).toEqual([]);
    expect(liftGrowth(week, "2026-11-05", "kg", "bw", [])).toEqual([]);
  });
});

describe("the last three months of dots", () => {
  it("runs thirteen Monday weeks up to today, later days left empty", () => {
    const sessions = [session("a", "2026-12-08", [{ exerciseId: "barbell-bench-press", sets: [set(60, 5)] }]), session("run", "2026-12-09", []),
      session("old", "2026-09-01", [])];
    const days = recentWeeks("2026-12-09", sessions, "kg");
    expect(days).toHaveLength(91);
    expect([days[0].date, days.at(-1)!.date]).toEqual(["2026-09-14", "2026-12-13"]);
    expect(new Date(days[0].date + "T12:00").getDay()).toBe(1);
    expect(days.filter(d => d.mark).map(d => [d.date, d.mark])).toEqual([["2026-12-08", "lift"], ["2026-12-09", "other"]]);
    expect(days.find(d => d.date === "2026-12-08")!.intensity).toBe(1);
    expect(days.filter(d => d.later).map(d => d.date)).toEqual(["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
  });
});
