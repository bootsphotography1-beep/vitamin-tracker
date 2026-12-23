import { beforeEach, describe, expect, it } from "vitest";
import {
  applyRoutineDiff,
  applyRoutineDiffToTraining,
  diffRoutineSession,
  type RoutineDiff,
} from "../src/lib/train/routineDiff";
import type { CustomPlan } from "../src/lib/train/plans";
import type { LoggedSet, WeightUnit, WorkoutSession } from "../src/lib/train/types";
import type { Training } from "../src/lib/train/workout";

const PLAN_NOW = "2026-11-01T09:00:00.000Z";
const SESSION_END = "2026-12-01T10:00:00.000Z";
let seq = 0;

function planSet(weight: string, reps: string, rest = 90, id?: string) {
  return { id: id ?? `ps-${++seq}`, weight, reps, rest };
}

function makePlan(partial: Partial<CustomPlan> = {}): CustomPlan {
  return {
    id: "plan-1",
    name: "Push day",
    unit: "kg",
    exercises: [
      {
        id: "pe-1",
        exerciseId: "barbell-bench-press",
        note: "Pause on the chest",
        sets: [planSet("60", "8", 120, "ps-1"), planSet("60", "8", 120, "ps-2")],
      },
      {
        id: "pe-2",
        exerciseId: "incline-dumbbell-press",
        sets: [planSet("20", "10", 90, "ps-3")],
      },
    ],
    createdAt: PLAN_NOW,
    updatedAt: PLAN_NOW,
    ...partial,
  };
}

function loggedSet(
  amount: number | null,
  reps: number,
  unit: WeightUnit = "kg",
  kind: LoggedSet["kind"] = "working",
  id?: string,
): LoggedSet {
  return {
    id: id ?? `ls-${++seq}`,
    kind,
    load: amount === null ? null : { amount, unit },
    reps,
    completedAt: "2026-12-01T09:30:00.000Z",
  };
}

function makeSession(
  exercises: WorkoutSession["exercises"],
  opts: { id?: string; customPlanId?: string; endedAt?: string | null } = {},
): WorkoutSession {
  return {
    id: opts.id ?? "session-1",
    customPlanId: opts.customPlanId === undefined ? "plan-1" : opts.customPlanId,
    startedAt: "2026-12-01T09:00:00.000Z",
    endedAt: opts.endedAt === undefined ? SESSION_END : opts.endedAt,
    date: "2026-12-01",
    exercises,
    deload: false,
    updatedAt: SESSION_END,
    editVersion: 1,
    deletedAt: null,
  };
}

/** A session that matches makePlan() exactly: same exercises, sets, reps, weights. */
function matchingSession(): WorkoutSession {
  return makeSession([
    {
      exerciseId: "barbell-bench-press",
      slotId: "pe-1",
      sets: [loggedSet(60, 8, "kg", "working", "ls-1"), loggedSet(60, 8, "kg", "working", "ls-2")],
    },
    {
      exerciseId: "incline-dumbbell-press",
      slotId: "pe-2",
      sets: [loggedSet(20, 10, "kg", "working", "ls-3")],
    },
  ]);
}

let idSeq = 0;
const newId = () => `new-${++idSeq}`;
beforeEach(() => { idSeq = 0; });

describe("diffRoutineSession", () => {
  it("produces no changes for a session that matches the plan", () => {
    const diff = diffRoutineSession(makePlan(), matchingSession());
    expect(diff.stale).toBe(false);
    expect(diff.staleReason).toBeUndefined();
    expect(diff.exercises).toEqual([]);
    expect(diff.sets).toEqual([]);
    expect(diff.planId).toBe("plan-1");
    expect(diff.sessionId).toBe("session-1");
  });

  it("flags an unlinked session as stale with no changes", () => {
    const diff = diffRoutineSession(makePlan(), makeSession([], { customPlanId: "plan-other" }));
    expect(diff.stale).toBe(true);
    expect(diff.staleReason).toBe("unlinked");
    expect(diff.exercises).toEqual([]);
    expect(diff.sets).toEqual([]);
  });

  it("flags a plan edited after the session as stale but still computes changes", () => {
    const plan = makePlan({ updatedAt: "2026-12-02T09:00:00.000Z" });
    const session = makeSession([
      {
        exerciseId: "barbell-bench-press",
        slotId: "pe-1",
        sets: [loggedSet(60, 8), loggedSet(60, 8)],
      },
      { exerciseId: "incline-dumbbell-press", slotId: "pe-2", sets: [loggedSet(20, 12)] },
    ]);
    const diff = diffRoutineSession(plan, session);
    expect(diff.stale).toBe(true);
    expect(diff.staleReason).toBe("plan-updated-after-session");
    expect(diff.sets.map(c => c.id)).toEqual(["reps:pe-2:ps-3"]);
  });

  it("detects a swap by stable slot id, keeping set targets comparable", () => {
    const session = makeSession([
      {
        exerciseId: "machine-chest-press",
        slotId: "pe-1",
        swappedFrom: "barbell-bench-press",
        sets: [loggedSet(60, 8), loggedSet(60, 8)],
      },
      { exerciseId: "incline-dumbbell-press", slotId: "pe-2", sets: [loggedSet(20, 10)] },
    ]);
    const diff = diffRoutineSession(makePlan(), session);
    expect(diff.exercises).toEqual([
      {
        id: "swap:pe-1",
        kind: "swap",
        planExerciseId: "pe-1",
        sessionExerciseIndex: 0,
        plannedExerciseId: "barbell-bench-press",
        actualExerciseId: "machine-chest-press",
      },
    ]);
    expect(diff.sets).toEqual([]);
  });

  it("detects added exercises, with seeds converted into the plan unit", () => {
    const session = makeSession([
      {
        exerciseId: "barbell-bench-press",
        slotId: "pe-1",
        sets: [loggedSet(60, 8), loggedSet(60, 8)],
      },
      { exerciseId: "incline-dumbbell-press", slotId: "pe-2", sets: [loggedSet(20, 10)] },
      {
        exerciseId: "rope-triceps-pushdown",
        note: "Added mid-workout",
        sets: [loggedSet(25, 12, "lb"), loggedSet(null, 15)],
      },
    ]);
    const diff = diffRoutineSession(makePlan(), session);
    const added = diff.exercises.find(c => c.kind === "added");
    expect(added).toMatchObject({
      id: "added:2",
      sessionExerciseIndex: 2,
      actualExerciseId: "rope-triceps-pushdown",
      actualSets: 2,
      note: "Added mid-workout",
    });
    // 25 lb -> kg: roundHalf(25 * 0.45359237) = roundHalf(11.34) = 11.5
    expect(added?.seedSets).toEqual([
      { weight: "11.5", reps: "12", kind: "working" },
      { weight: "", reps: "15", kind: "working" },
    ]);
  });

  it("treats a repeated slot id as an added exercise, not a second match", () => {
    const session = makeSession([
      { exerciseId: "barbell-bench-press", slotId: "pe-1", sets: [loggedSet(60, 8), loggedSet(60, 8)] },
      { exerciseId: "incline-dumbbell-press", slotId: "pe-2", sets: [loggedSet(20, 10)] },
      { exerciseId: "barbell-bench-press", slotId: "pe-1", sets: [loggedSet(60, 6)] },
    ]);
    const diff = diffRoutineSession(makePlan(), session);
    expect(diff.exercises.filter(c => c.kind === "added").map(c => c.id)).toEqual(["added:2"]);
    expect(diff.exercises.some(c => c.kind === "removed")).toBe(false);
  });

  it("detects removed exercises, including ones with only warm-up sets logged", () => {
    const session = makeSession([
      {
        exerciseId: "barbell-bench-press",
        slotId: "pe-1",
        sets: [loggedSet(60, 8), loggedSet(60, 8)],
      },
      // pe-2 only warmed up: counts as not performed, like planFromSession.
      { exerciseId: "incline-dumbbell-press", slotId: "pe-2", sets: [loggedSet(10, 10, "kg", "warmup")] },
    ]);
    const diff = diffRoutineSession(makePlan(), session);
    expect(diff.exercises).toEqual([
      {
        id: "removed:pe-2",
        kind: "removed",
        planExerciseId: "pe-2",
        plannedExerciseId: "incline-dumbbell-press",
        plannedSets: 1,
      },
    ]);
  });

  it("detects set-count differences and ignores warm-up sets in the count", () => {
    const session = makeSession([
      {
        exerciseId: "barbell-bench-press",
        slotId: "pe-1",
        sets: [loggedSet(40, 10, "kg", "warmup"), loggedSet(60, 8), loggedSet(60, 6), loggedSet(55, 10)],
      },
      { exerciseId: "incline-dumbbell-press", slotId: "pe-2", sets: [loggedSet(20, 10)] },
    ]);
    const diff = diffRoutineSession(makePlan(), session);
    const count = diff.exercises.find(c => c.kind === "set-count");
    expect(count).toMatchObject({ id: "sets:pe-1", planExerciseId: "pe-1", plannedSets: 2, actualSets: 3 });
    expect(count?.seedSets).toHaveLength(3);
    // The shared prefix still compares per set: set 3 has no plan counterpart.
    expect(diff.sets.map(c => c.id)).toEqual(["reps:pe-1:ps-2"]);
  });

  it("reports reps and weight changes per set with stable ids", () => {
    const session = makeSession([
      {
        exerciseId: "barbell-bench-press",
        slotId: "pe-1",
        sets: [loggedSet(62.5, 8), loggedSet(60, 6)],
      },
      { exerciseId: "incline-dumbbell-press", slotId: "pe-2", sets: [loggedSet(20, 10)] },
    ]);
    const diff = diffRoutineSession(makePlan(), session);
    expect(diff.sets).toEqual([
      {
        id: "weight:pe-1:ps-1",
        planExerciseId: "pe-1",
        planSetId: "ps-1",
        setIndex: 0,
        field: "weight",
        planned: "60",
        actual: "62.5",
        loggedUnit: "kg",
      },
      {
        id: "reps:pe-1:ps-2",
        planExerciseId: "pe-1",
        planSetId: "ps-2",
        setIndex: 1,
        field: "reps",
        planned: "8",
        actual: "6",
      },
    ]);
  });

  it("converts mixed-unit logs before comparing, so equal loads produce no change", () => {
    // 220 lb is 99.79 kg, which rounds to the planned 100 kg.
    const plan = makePlan({
      exercises: [
        { id: "pe-1", exerciseId: "barbell-bench-press", sets: [planSet("100", "5", 90, "ps-1")] },
      ],
    });
    const session = makeSession([
      { exerciseId: "barbell-bench-press", slotId: "pe-1", sets: [loggedSet(220, 5, "lb")] },
    ]);
    expect(diffRoutineSession(plan, session).sets).toEqual([]);

    // 225 lb rounds to 102 kg: a real difference, flagged with the logged unit.
    const heavier = makeSession([
      { exerciseId: "barbell-bench-press", slotId: "pe-1", sets: [loggedSet(225, 5, "lb")] },
    ]);
    const diff = diffRoutineSession(plan, heavier);
    expect(diff.sets).toEqual([
      expect.objectContaining({
        id: "weight:pe-1:ps-1",
        field: "weight",
        planned: "100",
        actual: "102",
        loggedUnit: "lb",
      }),
    ]);
  });

  it("treats a missing load as an empty target, and a planned weight with no load as a change", () => {
    const plan = makePlan({
      exercises: [
        { id: "pe-1", exerciseId: "push-up", sets: [planSet("", "12", 90, "ps-1")] },
        { id: "pe-2", exerciseId: "barbell-bench-press", sets: [planSet("60", "8", 90, "ps-2")] },
      ],
    });
    const session = makeSession([
      { exerciseId: "push-up", slotId: "pe-1", sets: [loggedSet(null, 12)] },
      { exerciseId: "barbell-bench-press", slotId: "pe-2", sets: [loggedSet(null, 8)] },
    ]);
    const diff = diffRoutineSession(plan, session);
    expect(diff.sets).toEqual([
      expect.objectContaining({ id: "weight:pe-2:ps-2", planned: "60", actual: "" }),
    ]);
  });

  it("compares typed amounts numerically, so '60' and '60.0' are equal", () => {
    const plan = makePlan({
      exercises: [
        { id: "pe-1", exerciseId: "barbell-bench-press", sets: [planSet("60.0", "08", 90, "ps-1")] },
      ],
    });
    const session = makeSession([
      { exerciseId: "barbell-bench-press", slotId: "pe-1", sets: [loggedSet(60, 8)] },
    ]);
    expect(diffRoutineSession(plan, session).sets).toEqual([]);
  });

  it("lists exercise changes in plan order, then additions in session order", () => {
    const session = makeSession([
      { exerciseId: "rope-triceps-pushdown", sets: [loggedSet(25, 12)] },
      { exerciseId: "machine-chest-press", slotId: "pe-1", sets: [loggedSet(60, 8), loggedSet(60, 8)] },
    ]);
    const diff = diffRoutineSession(makePlan(), session);
    expect(diff.exercises.map(c => c.id)).toEqual(["swap:pe-1", "removed:pe-2", "added:0"]);
  });
});

describe("applyRoutineDiff", () => {
  it("returns the same plan object when nothing is selected", () => {
    const plan = makePlan();
    const diff = diffRoutineSession(plan, matchingSession());
    expect(applyRoutineDiff(plan, diff, new Set())).toBe(plan);
  });

  it("refuses a diff that names another plan", () => {
    const plan = makePlan();
    const diff: RoutineDiff = {
      planId: "plan-other",
      sessionId: "session-1",
      planUpdatedAt: PLAN_NOW,
      stale: false,
      exercises: [{ id: "removed:pe-1", kind: "removed", planExerciseId: "pe-1" }],
      sets: [],
    };
    expect(applyRoutineDiff(plan, diff, new Set(["removed:pe-1"]))).toBe(plan);
  });

  it("applies only the selected changes and leaves the rest untouched", () => {
    const plan = makePlan();
    const session = makeSession([
      {
        exerciseId: "machine-chest-press",
        slotId: "pe-1",
        sets: [loggedSet(62.5, 8), loggedSet(60, 6)],
      },
      { exerciseId: "incline-dumbbell-press", slotId: "pe-2", sets: [loggedSet(20, 10)] },
    ]);
    const diff = diffRoutineSession(plan, session);
    // Select only the reps change, not the swap or the weight change.
    const next = applyRoutineDiff(plan, diff, new Set(["reps:pe-1:ps-2"]), { now: new Date("2026-12-05T09:00:00Z"), newId });
    expect(next.exercises[0].exerciseId).toBe("barbell-bench-press");
    expect(next.exercises[0].sets[0].weight).toBe("60");
    expect(next.exercises[0].sets[1].reps).toBe("6");
    expect(next.updatedAt).toBe("2026-12-05T09:00:00.000Z");
    // The input plan is not mutated.
    expect(plan.exercises[0].sets[1].reps).toBe("8");
    expect(plan.updatedAt).toBe(PLAN_NOW);
  });

  it("applies a swap while preserving the exercise id, sets, note and position", () => {
    const plan = makePlan();
    const session = makeSession([
      { exerciseId: "machine-chest-press", slotId: "pe-1", sets: [loggedSet(60, 8), loggedSet(60, 8)] },
      { exerciseId: "incline-dumbbell-press", slotId: "pe-2", sets: [loggedSet(20, 10)] },
    ]);
    const diff = diffRoutineSession(plan, session);
    const next = applyRoutineDiff(plan, diff, new Set(["swap:pe-1"]), { now: new Date("2026-12-05T09:00:00Z"), newId });
    expect(next.exercises.map(e => e.id)).toEqual(["pe-1", "pe-2"]);
    expect(next.exercises[0]).toMatchObject({
      id: "pe-1",
      exerciseId: "machine-chest-press",
      note: "Pause on the chest",
    });
    expect(next.exercises[0].sets.map(s => s.id)).toEqual(["ps-1", "ps-2"]);
    expect(next.id).toBe("plan-1");
    expect(next.name).toBe("Push day");
    expect(next.unit).toBe("kg");
    expect(next.createdAt).toBe(PLAN_NOW);
  });

  it("applies a removal without disturbing the order of the others", () => {
    const plan = makePlan();
    const session = makeSession([
      { exerciseId: "barbell-bench-press", slotId: "pe-1", sets: [loggedSet(60, 8), loggedSet(60, 8)] },
    ]);
    const diff = diffRoutineSession(plan, session);
    const next = applyRoutineDiff(plan, diff, new Set(["removed:pe-2"]), { now: new Date("2026-12-05T09:00:00Z"), newId });
    expect(next.exercises.map(e => e.id)).toEqual(["pe-1"]);
  });

  it("grows sets from the logged seeds, keeping existing ids and inheriting rest", () => {
    const plan = makePlan();
    const session = makeSession([
      {
        exerciseId: "barbell-bench-press",
        slotId: "pe-1",
        sets: [loggedSet(60, 8), loggedSet(60, 8), loggedSet(55, 10, "kg", "drop")],
      },
      { exerciseId: "incline-dumbbell-press", slotId: "pe-2", sets: [loggedSet(20, 10)] },
    ]);
    const diff = diffRoutineSession(plan, session);
    const next = applyRoutineDiff(plan, diff, new Set(["sets:pe-1"]), { now: new Date("2026-12-05T09:00:00Z"), newId });
    const sets = next.exercises[0].sets;
    expect(sets.map(s => s.id)).toEqual(["ps-1", "ps-2", "new-1"]);
    expect(sets[2]).toMatchObject({ kind: "drop", weight: "55", reps: "10", rest: 120 });
    // Existing sets keep their targets; only the count change was selected.
    expect(sets[0]).toMatchObject({ weight: "60", reps: "8", rest: 120 });
  });

  it("shrinks sets by dropping the trailing ones", () => {
    const plan = makePlan();
    const session = makeSession([
      { exerciseId: "barbell-bench-press", slotId: "pe-1", sets: [loggedSet(60, 8)] },
      { exerciseId: "incline-dumbbell-press", slotId: "pe-2", sets: [loggedSet(20, 10)] },
    ]);
    const diff = diffRoutineSession(plan, session);
    const next = applyRoutineDiff(plan, diff, new Set(["sets:pe-1"]), { now: new Date("2026-12-05T09:00:00Z"), newId });
    expect(next.exercises[0].sets.map(s => s.id)).toEqual(["ps-1"]);
  });

  it("updates a single set's weight, preserving its id, kind and rest", () => {
    const plan = makePlan();
    const session = makeSession([
      { exerciseId: "barbell-bench-press", slotId: "pe-1", sets: [loggedSet(62.5, 8), loggedSet(60, 8)] },
      { exerciseId: "incline-dumbbell-press", slotId: "pe-2", sets: [loggedSet(20, 10)] },
    ]);
    const diff = diffRoutineSession(plan, session);
    const next = applyRoutineDiff(plan, diff, new Set(["weight:pe-1:ps-1"]), { now: new Date("2026-12-05T09:00:00Z"), newId });
    expect(next.exercises[0].sets[0]).toEqual({ id: "ps-1", weight: "62.5", reps: "8", rest: 120 });
    expect(next.exercises[0].sets[1]).toEqual({ id: "ps-2", weight: "60", reps: "8", rest: 120 });
  });

  it("appends added exercises with fresh ids, converted weights and the session note", () => {
    const plan = makePlan();
    const session = makeSession([
      { exerciseId: "barbell-bench-press", slotId: "pe-1", sets: [loggedSet(60, 8), loggedSet(60, 8)] },
      { exerciseId: "incline-dumbbell-press", slotId: "pe-2", sets: [loggedSet(20, 10)] },
      { exerciseId: "rope-triceps-pushdown", note: "Finisher", sets: [loggedSet(25, 12, "lb")] },
    ]);
    const diff = diffRoutineSession(plan, session);
    const next = applyRoutineDiff(plan, diff, new Set(["added:2"]), { now: new Date("2026-12-05T09:00:00Z"), newId });
    expect(next.exercises.map(e => e.id)).toEqual(["pe-1", "pe-2", "new-1"]);
    expect(next.exercises[2]).toEqual({
      id: "new-1",
      exerciseId: "rope-triceps-pushdown",
      note: "Finisher",
      sets: [{ id: "new-2", kind: "working", weight: "11.5", reps: "12", rest: 90 }],
    });
  });

  it("skips selected changes whose exercise or set no longer exists", () => {
    const plan = makePlan({ exercises: [] });
    const diff: RoutineDiff = {
      planId: "plan-1",
      sessionId: "session-1",
      planUpdatedAt: PLAN_NOW,
      stale: false,
      exercises: [{ id: "swap:pe-9", kind: "swap", planExerciseId: "pe-9", actualExerciseId: "push-up" }],
      sets: [
        { id: "reps:pe-9:ps-9", planExerciseId: "pe-9", planSetId: "ps-9", setIndex: 0, field: "reps", planned: "8", actual: "6" },
      ],
    };
    expect(applyRoutineDiff(plan, diff, new Set(["swap:pe-9", "reps:pe-9:ps-9"]))).toBe(plan);
  });

  it("applies everything selected in one pass", () => {
    const plan = makePlan();
    const session = makeSession([
      { exerciseId: "machine-chest-press", slotId: "pe-1", sets: [loggedSet(62.5, 6)] },
      { exerciseId: "rope-triceps-pushdown", sets: [loggedSet(25, 12)] },
    ]);
    const diff = diffRoutineSession(plan, session);
    const all = new Set([...diff.exercises.map(c => c.id), ...diff.sets.map(c => c.id)]);
    const next = applyRoutineDiff(plan, diff, all, { now: new Date("2026-12-05T09:00:00Z"), newId });
    expect(next.exercises[0]).toMatchObject({ id: "pe-1", exerciseId: "machine-chest-press" });
    expect(next.exercises[0].sets).toEqual([{ id: "ps-1", weight: "62.5", reps: "6", rest: 120 }]);
    expect(next.exercises.map(e => e.exerciseId)).toEqual(["machine-chest-press", "rope-triceps-pushdown"]);
  });
});

describe("applyRoutineDiffToTraining", () => {
  const otherPlan = makePlan({ id: "plan-2", name: "Pull day" });

  function makeTraining(plans: CustomPlan[]): Training {
    return { plans } as unknown as Training;
  }

  it("replaces the same plan in place, without duplicates and in the same position", () => {
    const plan = makePlan();
    const training = makeTraining([otherPlan, plan]);
    const session = makeSession([
      { exerciseId: "barbell-bench-press", slotId: "pe-1", sets: [loggedSet(60, 8), loggedSet(60, 8)] },
    ]);
    const diff = diffRoutineSession(plan, session);
    const next = applyRoutineDiffToTraining(training, diff, new Set(["removed:pe-2"]), {
      now: new Date("2026-12-05T09:00:00Z"),
      newId,
    });
    expect(next.plans).toHaveLength(2);
    expect(next.plans[0]).toBe(otherPlan);
    expect(next.plans[1].id).toBe("plan-1");
    expect(next.plans[1].exercises.map(e => e.id)).toEqual(["pe-1"]);
    expect(next.plans.filter(p => p.id === "plan-1")).toHaveLength(1);
    // The input training is not mutated.
    expect(training.plans[1].exercises).toHaveLength(2);
  });

  it("returns the same training when the plan is absent", () => {
    const training = makeTraining([otherPlan]);
    const diff = diffRoutineSession(makePlan(), matchingSession());
    expect(applyRoutineDiffToTraining(training, diff, new Set(["removed:pe-2"]))).toBe(training);
  });

  it("returns the same training when nothing selected applies", () => {
    const plan = makePlan();
    const training = makeTraining([plan]);
    const diff = diffRoutineSession(plan, matchingSession());
    expect(applyRoutineDiffToTraining(training, diff, new Set())).toBe(training);
  });
});

describe("source routine safety", () => {
  it("ignores unfinished and deleted sessions and refuses an outdated preview", () => {
    const plan = makePlan();
    const session = matchingSession();
    session.exercises.pop();
    for (const change of [{ endedAt: null }, { deletedAt: SESSION_END }]) {
      expect(diffRoutineSession(plan, { ...session, ...change }).exercises).toEqual([]);
    }
    const diff = diffRoutineSession(plan, session);
    const edited = { ...plan, updatedAt: SESSION_END };
    expect(applyRoutineDiff(edited, diff, new Set(["removed:pe-2"]))).toBe(edited);
  });

  it("preserves planned warm-ups and pairs only working targets when shrinking", () => {
    const plan = makePlan();
    const warmup = { ...planSet("10", "5"), kind: "warmup" as const };
    plan.exercises[0].sets.unshift(warmup);
    const session = matchingSession();
    session.exercises[0].sets = [loggedSet(20, 5, "kg", "warmup"), loggedSet(60, 9)];
    const diff = diffRoutineSession(plan, session);
    expect(diff.sets.map(c => c.id)).toEqual(["reps:pe-1:ps-1"]);
    const updated = applyRoutineDiff(plan, diff, new Set(["sets:pe-1", "reps:pe-1:ps-1"]));
    expect(updated.exercises[0].sets).toEqual([warmup, { ...plan.exercises[0].sets[1], reps: "9" }]);
  });
});
