import { replaceSession } from "../src/lib/train/workout";
import { describe, expect, it } from "vitest";
import {
  canSavePlan,
  copyExercises,
  draftFromPlan,
  draftFromSession,
  move,
  newPlan,
  newPlanExercise,
  newPlanSet,
  planFromSession,
  planMinutes,
  planSummary,
  programToCustomPlan,
  type CustomPlan,
} from "../src/lib/train/plans";
import type { LoggedSet, Program, WorkoutSession } from "../src/lib/train/types";

const NOW = new Date("2026-12-14T09:00:00.000Z");
let seq = 0;

function planSet(weight: string, reps: string, rest = 90) {
  return { id: `ps-${++seq}`, weight, reps, rest };
}

function makePlan(partial: Partial<CustomPlan> = {}): CustomPlan {
  return {
    id: "plan-1",
    name: "Push day",
    unit: "kg",
    exercises: [
      {
        id: "pe-1",
        exerciseId: "barbell-back-squat",
        sets: [planSet("100", "5"), planSet("100", "5")],
      },
    ],
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...partial,
  };
}

function loggedSet(amount: number | null, reps: number, unit: "kg" | "lb" = "kg", kind: LoggedSet["kind"] = "working"): LoggedSet {
  return {
    id: `ls-${++seq}`,
    kind,
    load: amount === null ? null : { amount, unit },
    reps,
    completedAt: "2026-12-01T10:00:00.000Z",
  };
}

function makeSession(exercises: WorkoutSession["exercises"], opts: { id?: string; deletedAt?: string | null } = {}): WorkoutSession {
  return {
    id: opts.id ?? "session-1",
    startedAt: "2026-12-01T09:00:00.000Z",
    endedAt: "2026-12-01T10:00:00.000Z",
    date: "2026-12-01",
    exercises,
    deload: false,
    updatedAt: "2026-12-01T10:00:00.000Z",
    editVersion: 1,
    deletedAt: opts.deletedAt ?? null,
  };
}

describe("newPlan / newPlanSet / newPlanExercise", () => {
  it("newPlan starts unnamed, in the given unit, with timestamps from `now`", () => {
    const p = newPlan("lb", NOW);
    expect(p.name).toBe("");
    expect(p.unit).toBe("lb");
    expect(p.exercises).toEqual([]);
    expect(p.createdAt).toBe(NOW.toISOString());
    expect(p.updatedAt).toBe(NOW.toISOString());
    expect(p.id).toBeTruthy();
    expect(newPlan("lb", NOW).id).not.toBe(p.id);
  });

  it("newPlanSet defaults to 90s rest and empty typed fields", () => {
    const s = newPlanSet();
    expect(s).toMatchObject({ weight: "", reps: "", rest: 90 });
    expect(s.id).toBeTruthy();
    expect(newPlanSet(120, "60", "10")).toMatchObject({ weight: "60", reps: "10", rest: 120 });
  });

  it("newPlanExercise builds three empty sets by default", () => {
    const e = newPlanExercise("leg-press");
    expect(e.exerciseId).toBe("leg-press");
    expect(e.sets).toHaveLength(3);
    expect(e.sets.every((s) => s.weight === "" && s.reps === "")).toBe(true);
    expect(newPlanExercise("leg-press", 5, 60).sets.every((s) => s.rest === 60)).toBe(true);
  });
});

describe("canSavePlan", () => {
  it("needs a non-blank name and at least one exercise with a set", () => {
    expect(canSavePlan(makePlan())).toBe(true);
    expect(canSavePlan(makePlan({ name: "" }))).toBe(false);
    expect(canSavePlan(makePlan({ name: "   " }))).toBe(false);
    expect(canSavePlan(makePlan({ exercises: [] }))).toBe(false);
    expect(canSavePlan(makePlan({ exercises: [{ id: "e", exerciseId: "leg-press", sets: [] }] }))).toBe(false);
    expect(canSavePlan(makePlan({ name: "  X  " }))).toBe(true);
  });
});

describe("move", () => {
  it("moves forward and backward without mutating the input", () => {
    const list = ["a", "b", "c", "d"];
    expect(move(list, 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(move(list, 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(move(list, 1, 1)).toEqual(["a", "b", "c", "d"]);
    expect(list).toEqual(["a", "b", "c", "d"]);
  });

  it("clamps the destination and ignores an out-of-range source", () => {
    expect(move(["a", "b", "c"], 0, 99)).toEqual(["b", "c", "a"]);
    expect(move(["a", "b", "c"], 2, -5)).toEqual(["c", "a", "b"]);
    const same = move(["a", "b"], 5, 0);
    expect(same).toEqual(["a", "b"]);
  });
});

describe("planMinutes / planSummary", () => {
  it("planMinutes is ~40s work + rest per set, rounded to 5, minimum 5", () => {
    expect(planMinutes(makePlan({ exercises: [] }))).toBe(5);
    // 2 sets x (40 + 90) = 260s -> round(260/300)=1 -> 5
    expect(planMinutes(makePlan())).toBe(5);
    // 6 sets x (40 + 120) = 960s -> round(3.2)=3 -> 15
    const big = makePlan({
      exercises: [
        {
          id: "e",
          exerciseId: "leg-press",
          sets: Array.from({ length: 6 }, () => planSet("", "", 120)),
        },
      ],
    });
    expect(planMinutes(big)).toBe(15);
  });

  it("planSummary names up to two exercises, then +N more, with minutes", () => {
    const one = makePlan();
    expect(planSummary(one)).toBe("Barbell back squat · 5 min");

    const three = makePlan({
      exercises: [
        { id: "e1", exerciseId: "barbell-back-squat", sets: [planSet("100", "5")] },
        { id: "e2", exerciseId: "machine-chest-press", sets: [planSet("60", "10")] },
        { id: "e3", exerciseId: "incline-dumbbell-press", sets: [planSet("20", "10")] },
      ],
    });
    // 3 sets x 130s = 390s -> round(1.3)=1 -> 5 min
    expect(planSummary(three)).toBe("Barbell back squat, Machine chest press + 1 more · 5 min");
  });

  it("planSummary for an empty plan and for an unknown exercise id", () => {
    expect(planSummary(makePlan({ exercises: [] }))).toBe("No exercises yet · 5 min");
    const unknown = makePlan({
      exercises: [{ id: "e", exerciseId: "no-such-exercise", sets: [planSet("", "")] }],
    });
    expect(planSummary(unknown)).toMatch(/^Exercise · /);
  });
});

describe("draftFromPlan", () => {
  it("rows start empty with plan hints converted from the plan unit to the draft unit", () => {
    const plan = makePlan({
      name: "Legs",
      unit: "kg",
      exercises: [
        {
          id: "pe-1",
          exerciseId: "barbell-back-squat",
          sets: [planSet("30", "8", 120), planSet("28", "8", 120)],
        },
      ],
    });
    const draft = draftFromPlan(plan, "lb", [], Date.now());
    expect(draft.unit).toBe("lb");
    expect(draft.customPlanId).toBe(plan.id);
    expect(draft.name).toBe("Legs");
    expect(draft.lifts).toHaveLength(1);
    const rows = draft.lifts[0].rows;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ weight: "", reps: "", rest: 120, kind: "working" });
    // A kg plan in an lbs workout: hints keep the plan's unit, never converted.
    expect(rows[0].hint).toEqual({ weight: "30", reps: "8", unit: "kg" });
    expect(rows[1].hint).toEqual({ weight: "28", reps: "8", unit: "kg" });
  });

  it("same unit plan hints are exact", () => {
    const plan = makePlan({ unit: "kg" });
    const draft = draftFromPlan(plan, "kg", [], Date.now());
    expect(draft.lifts[0].rows[0].hint).toEqual({ weight: "100", reps: "5", unit: "kg" });
  });

  it("an unnamed plan drafts as 'Workout'", () => {
    const plan = makePlan({ name: "" });
    expect(draftFromPlan(plan, "kg", [], Date.now()).name).toBe("Workout");
  });
});

describe("draftFromSession", () => {
  const source = makeSession(
    [
      {
        exerciseId: "barbell-back-squat",
        slotId: "slot-1",
        sets: [loggedSet(100, 5), loggedSet(90, 6)],
      },
    ],
    { id: "src-1" },
  );

  it("keeps the selected numbers on a timestamp tie, with empty typed fields", () => {
    const tie = makeSession([{ exerciseId: "barbell-back-squat", sets: [loggedSet(200, 1)] }], { id: "tie" });
    const draft = draftFromSession(source, "Copy", "kg", [tie, source]);
    expect(draft.sourceSessionId).toBe("src-1");
    expect(draft.name).toBe("Copy");
    expect(draft.lifts[0].slot.id).toBe("slot-1");
    expect(draft.lifts[0].rows[0]).toMatchObject({ weight: "", reps: "" });
    expect(draft.lifts[0].rows[0].hint).toEqual({ weight: "100", reps: "5", unit: "kg" });
    expect(draft.lifts[0].rows[1].hint).toEqual({ weight: "90", reps: "6", unit: "kg" });
  });

  it("uses the saved four rows after three deletions, even when the latest lift has seven", () => {
    const sets = Array.from({ length: 7 }, (_, i) => loggedSet(80 + i, 8));
    const original = makeSession([{ exerciseId: "leg-press", sets }]);
    const [edited] = replaceSession([original], {
      ...original, exercises: [{ exerciseId: "leg-press", sets: sets.slice(3) }],
    });
    const newer = { ...original, id: "later", endedAt: "2026-12-02T10:00:00.000Z" };
    const preview = copyExercises(edited);
    const [lift] = draftFromSession(edited, "Legs", "kg", [edited, newer]).lifts;
    expect(preview[0].sets).toEqual(sets.slice(3));
    expect(lift.rows).toHaveLength(preview[0].sets.length);
    expect(lift.slot.sets).toBe(4);
    expect(lift.rows.map(r => r.hint?.weight)).toEqual(["80", "81", "82", "83"]);
    expect(original.exercises[0].sets).toHaveLength(7);
  });

  it("finds each lift's latest valid session, repeats its last set and leaves history intact", () => {
    const squat = "barbell-back-squat";
    const legs = makeSession([
      { exerciseId: squat, sets: [loggedSet(70, 8), loggedSet(60, 9), loggedSet(50, 10)] },
      { exerciseId: "leg-press", sets: [loggedSet(150, 5)] },
      { exerciseId: "plank", sets: [loggedSet(null, 30)] },
    ]);
    function later(day: number, exerciseId: string, sets: LoggedSet[]) {
      return { ...makeSession([{ exerciseId, sets }], { id: String(day) }), endedAt: new Date(Date.UTC(2026, 11, day)).toISOString() };
    }
    const history = [
      later(4, squat, [loggedSet(20, 10, "kg", "warmup"), loggedSet(185, 6, "lb"), loggedSet(175, 7, "lb")]),
      later(5, "leg-press", [loggedSet(180, 9)]),
      later(3, squat, [loggedSet(90, 1)]),
      later(6, squat, [loggedSet(25, 5, "kg", "warmup"), loggedSet(99, 0)]),
      { ...later(7, squat, [loggedSet(300, 1)]), deletedAt: NOW.toISOString() },
      { ...later(8, "leg-press", [loggedSet(400, 1)]), endedAt: null },
      legs,
    ];
    const before = structuredClone(history);
    for (const sessions of [history, [...history].reverse()]) {
      const draft = draftFromSession(legs, "Legs", "kg", sessions);
      expect(draft.lifts.map(l => l.rows.map(r => r.hint))).toEqual([
        [{ weight: "185", reps: "6", unit: "lb" }, { weight: "175", reps: "7", unit: "lb" }, { weight: "175", reps: "7", unit: "lb" }],
        [{ weight: "180", reps: "9", unit: "kg" }],
        [{ weight: "", reps: "30", unit: "kg" }],
      ]);
      expect(draft.lifts.flatMap(l => l.rows).every(r => !r.done && !r.weight && !r.reps)).toBe(true);
    }
    expect(history).toEqual(before);
  });

  it("falls back per source block when the only other workout is older", () => {
    const older = { ...source, id: "old", endedAt: "2026-11-30T10:00:00.000Z" };
    const repeated = makeSession([70, 85].map(weight => ({
      exerciseId: "barbell-back-squat", sets: [loggedSet(weight, 6)],
    })));
    const draft = draftFromSession(repeated, "Copy", "kg", [older]);
    expect(draft.lifts.map(l => l.rows[0].hint?.weight)).toEqual(["70", "85"]);
  });

  it("keeps hints in the unit they were logged in, even in an lbs workout", () => {
    const draft = draftFromSession(source, "Copy", "lb", [source], Date.now());
    expect(draft.lifts[0].rows[0].hint).toEqual({ weight: "100", reps: "5", unit: "kg" });
    expect(draft.lifts[0].rows[1].hint).toEqual({ weight: "90", reps: "6", unit: "kg" });
  });

  it("skips exercises with no sets", () => {
    const s = makeSession([
      { exerciseId: "leg-press", sets: [] },
      { exerciseId: "barbell-back-squat", sets: [loggedSet(100, 5)] },
    ]);
    const draft = draftFromSession(s, "Copy", "kg", [s], Date.now());
    expect(draft.lifts.map((l) => l.slot.exerciseId)).toEqual(["barbell-back-squat"]);
  });
});

describe("planFromSession", () => {
  it("keeps typed amounts in the logged (first-load) unit and drops warm-ups", () => {
    const s = makeSession([
      {
        exerciseId: "barbell-back-squat",
        sets: [
          loggedSet(60, 5, "kg", "warmup"),
          loggedSet(100, 5, "kg"),
          loggedSet(102.5, 4, "kg"),
        ],
      },
      { exerciseId: "leg-press", sets: [loggedSet(50, 5, "kg", "warmup")] },
    ]);
    const plan = planFromSession(s, "Legs copy", "lb", NOW);
    expect(plan.name).toBe("Legs copy");
    expect(plan.unit).toBe("kg"); // first load's unit, not the fallback
    expect(plan.exercises).toHaveLength(1); // warm-up-only exercise dropped
    expect(plan.exercises[0].exerciseId).toBe("barbell-back-squat");
    expect(plan.exercises[0].sets.map((x) => [x.weight, x.reps])).toEqual([
      ["100", "5"],
      ["102.5", "4"],
    ]);
  });

  it("sets logged in another unit than the first load are converted, not blanked", () => {
    const s = makeSession([
      {
        exerciseId: "barbell-back-squat",
        sets: [loggedSet(100, 5, "kg"), loggedSet(220, 5, "lb")],
      },
    ]);
    const plan = planFromSession(s, "Mixed", "lb", NOW);
    expect(plan.unit).toBe("kg");
    // 220 lb converts to kg: roundHalf(220 * 0.45359237) = roundHalf(99.79) = 100
    expect(plan.exercises[0].sets.map((x) => [x.weight, x.reps])).toEqual([
      ["100", "5"],
      ["100", "5"],
    ]);
  });

  it("falls back to fallbackUnit when no set has a load", () => {
    const s = makeSession([{ exerciseId: "push-up", sets: [loggedSet(null, 12)] }]);
    const plan = planFromSession(s, "Bodyweight", "lb", NOW);
    expect(plan.unit).toBe("lb");
    expect(plan.exercises[0].sets.map((x) => [x.weight, x.reps])).toEqual([["", "12"]]);
  });
});

describe("programToCustomPlan", () => {
  const program: Program = {
    id: "full-body",
    name: "Full body",
    summary: "Three days a week",
    goal: "muscle",
    level: "beginner",
    daysPerWeek: 3,
    sessionMinutes: 45,
    equipment: ["barbell"],
    days: [
      {
        id: "day-a",
        name: "Full body A",
        slots: [
          { id: "slot-1", exerciseId: "barbell-back-squat", role: "main", sets: 3, reps: { min: 5, max: 8 }, targetRir: 2, restSeconds: 120, progression: "double" },
          { id: "slot-2", exerciseId: "push-up", role: "secondary", sets: 2, reps: { min: 8, max: 12 }, targetRir: 1, restSeconds: 60, progression: "double" },
        ],
      },
      { id: "day-b", name: "Full body B", slots: [] },
    ],
  };

  it("builds a CustomPlan from the shown day with empty weights and slot set counts", () => {
    const plan = programToCustomPlan(program, 0, "kg", NOW);
    expect(plan.unit).toBe("kg");
    expect(plan.name).toContain("Full body A");
    expect(plan.exercises).toHaveLength(2);
    expect(plan.exercises[0].exerciseId).toBe("barbell-back-squat");
    expect(plan.exercises[0].sets).toHaveLength(3);
    expect(plan.exercises[0].sets.every(s => s.weight === "" && s.reps === "5" && s.rest === 120)).toBe(true);
    expect(plan.exercises[1].exerciseId).toBe("push-up");
    expect(plan.exercises[1].sets).toHaveLength(2);
    expect(plan.exercises[1].sets.every(s => s.rest === 60)).toBe(true);
    expect(plan.createdAt).toBe(NOW.toISOString());
  });

  it("falls back to day 0 when the index is out of range", () => {
    const plan = programToCustomPlan(program, 99, "lb", NOW);
    expect(plan.unit).toBe("lb");
    expect(plan.exercises).toHaveLength(2);
  });

  it("produces a saveable plan (name + at least one set)", () => {
    const plan = programToCustomPlan(program, 0, "kg", NOW);
    expect(canSavePlan(plan)).toBe(true);
  });
});
