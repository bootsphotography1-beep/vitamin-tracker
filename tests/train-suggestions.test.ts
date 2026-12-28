import { afterEach, describe, expect, it } from "vitest";
import {
  acceptHint,
  countedSets,
  hintForNewRow,
  lastSets,
  rowCounts,
  withHints,
} from "../src/lib/train/suggestions";
import { byId, canComplete, finishDraft, type Draft, type Lift, type Row } from "../src/lib/train/workout";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import { readTraining, initialTraining } from "../src/lib/train/workout";
import type { LoggedSet, WorkoutSession } from "../src/lib/train/types";

let seq = 0;
const uid = (p: string) => `${p}-${++seq}`;

function set(amount: number | null, reps: number, opts: { unit?: "kg" | "lb"; kind?: LoggedSet["kind"] } = {}): LoggedSet {
  return {
    id: uid("set"),
    kind: opts.kind ?? "working",
    load: amount === null ? null : { amount, unit: opts.unit ?? "kg" },
    reps,
    completedAt: "2026-12-01T10:00:00.000Z",
  };
}

function session(
  id: string,
  endedAt: string | null,
  opts: {
    date?: string;
    deletedAt?: string | null;
    exercises?: WorkoutSession["exercises"];
  } = {},
): WorkoutSession {
  const date = opts.date ?? "2026-12-01";
  return {
    id,
    startedAt: `${date}T09:00:00.000Z`,
    endedAt,
    date,
    exercises: opts.exercises ?? [{ exerciseId: "barbell-bench-press", sets: [set(100, 5)] }],
    deload: false,
    updatedAt: endedAt ?? `${date}T10:00:00.000Z`,
    editVersion: 1,
    deletedAt: opts.deletedAt ?? null,
  };
}

const bench = (sets: LoggedSet[]) => [{ exerciseId: "barbell-bench-press", sets }];

function row(partial: Partial<Row> = {}): Row {
  return { id: uid("row"), kind: "working", weight: "", reps: "", rest: 90, ...partial };
}

function lift(rows: Row[], exerciseId = "barbell-bench-press"): Lift {
  return {
    id: uid("lift"),
    slot: {
      id: uid("slot"),
      exerciseId,
      role: "main",
      sets: rows.length,
      reps: { min: 6, max: 12 },
      targetRir: 2,
      restSeconds: 90,
      progression: "double",
    },
    rows,
  };
}

function draftOf(lifts: Lift[], unit: "kg" | "lb" = "kg"): Draft {
  return { id: uid("draft"), name: "Workout", start: Date.now(), unit, lifts };
}

afterEach(() => {
  localStorage.clear();
});

describe("lastSets: newest live session wins", () => {
  it("picks the newest finished session with the exercise, regardless of array order", () => {
    const older = session("old", "2026-12-01T10:00:00.000Z", { exercises: bench([set(80, 5)]) });
    const newer = session("new", "2026-12-08T10:00:00.000Z", { date: "2026-12-08", exercises: bench([set(100, 6)]) });
    expect(lastSets("barbell-bench-press", [older, newer])?.map((s) => s.load?.amount)).toEqual([100]);
    expect(lastSets("barbell-bench-press", [newer, older])?.map((s) => s.load?.amount)).toEqual([100]);
  });

  it("ignores deleted sessions and falls back to the older live one", () => {
    const older = session("old", "2026-12-01T10:00:00.000Z", { exercises: bench([set(80, 5)]) });
    const deletedNewer = session("del", "2026-12-08T10:00:00.000Z", {
      date: "2026-12-08",
      deletedAt: "2026-12-09T10:00:00.000Z",
      exercises: bench([set(200, 5)]),
    });
    expect(lastSets("barbell-bench-press", [older, deletedNewer])?.map((s) => s.load?.amount)).toEqual([80]);
  });

  it("ignores unfinished sessions (endedAt null)", () => {
    const older = session("old", "2026-12-01T10:00:00.000Z", { exercises: bench([set(80, 5)]) });
    const unfinished = session("unf", null, { date: "2026-12-08", exercises: bench([set(200, 5)]) });
    expect(lastSets("barbell-bench-press", [older, unfinished])?.map((s) => s.load?.amount)).toEqual([80]);
  });

  it("copied workouts use newer working sets for Previous and added rows", () => {
    const chosen = session("chosen", "2026-12-01T10:00:00.000Z", { exercises: bench([set(70, 7)]) });
    const newer = session("new", "2026-12-08T10:00:00.000Z", { date: "2026-12-08", exercises: bench([set(100, 6)]) });
    const sets = lastSets("barbell-bench-press", [chosen, newer], "chosen");
    expect(sets?.map((s) => [s.load?.amount, s.reps])).toEqual([[100, 6]]);
  });

  it("returns null when nothing matches", () => {
    expect(lastSets("leg-press", [session("s", "2026-12-01T10:00:00.000Z")])).toBeNull();
    expect(lastSets("barbell-bench-press", [])).toBeNull();
  });
});

describe("withHints", () => {
  it("last session values become hints; typed fields stay empty", () => {
    const s = session("s", "2026-12-01T10:00:00.000Z", { exercises: bench([set(100, 5), set(100, 6)]) });
    const out = withHints(lift([row(), row()]), [s], "kg");
    expect(out.rows[0]).toMatchObject({ weight: "", reps: "", hint: { weight: "100", reps: "5", unit: "kg" } });
    expect(out.rows[1].hint).toEqual({ weight: "100", reps: "6", unit: "kg" });
  });

  it("fewer previous sets than rows: the last set repeats", () => {
    const s = session("s", "2026-12-01T10:00:00.000Z", { exercises: bench([set(100, 5)]) });
    const out = withHints(lift([row(), row(), row()]), [s], "kg");
    expect(out.rows.map((r) => r.hint)).toEqual([
      { weight: "100", reps: "5", unit: "kg" },
      { weight: "100", reps: "5", unit: "kg" },
      { weight: "100", reps: "5", unit: "kg" },
    ]);
  });

  it("a hint keeps the unit it was logged in, never converted (28 kg in an lbs workout)", () => {
    const s = session("s", "2026-12-01T10:00:00.000Z", { exercises: bench([set(28, 8)]) });
    const out = withHints(lift([row()]), [s], "lb");
    expect(out.rows[0].hint).toEqual({ weight: "28", reps: "8", unit: "kg" });
  });

  it("plan hints are used when there is no history; rows stay empty", () => {
    const out = withHints(lift([row(), row()]), [], "kg", {
      planned: [
        { id: "p1", weight: "60", reps: "10", rest: 90 },
        { id: "p2", weight: "62.5", reps: "8", rest: 90 },
      ],
      planUnit: "kg",
    });
    expect(out.rows[0]).toMatchObject({ weight: "", reps: "" });
    expect(out.rows[0].hint).toEqual({ weight: "60", reps: "10", unit: "kg" });
    expect(out.rows[1].hint).toEqual({ weight: "62.5", reps: "8", unit: "kg" });
  });

  it("plan hints keep the plan's unit; history beats plan hints", () => {
    const fromPlan = withHints(lift([row()]), [], "lb", {
      planned: [{ id: "p1", weight: "30", reps: "8", rest: 90 }],
      planUnit: "kg",
    });
    expect(fromPlan.rows[0].hint).toEqual({ weight: "30", reps: "8", unit: "kg" });

    const s = session("s", "2026-12-01T10:00:00.000Z", { exercises: bench([set(100, 5)]) });
    const both = withHints(lift([row()]), [s], "kg", {
      planned: [{ id: "p1", weight: "60", reps: "10", rest: 90 }],
      planUnit: "kg",
    });
    expect(both.rows[0].hint).toEqual({ weight: "100", reps: "5", unit: "kg" });
  });

  it("no history and no plan: no hint attached", () => {
    const out = withHints(lift([row()]), [], "kg");
    expect(out.rows[0].hint).toBeUndefined();
  });
});

describe("hintForNewRow", () => {
  it("uses the next set from last time when there is one", () => {
    const s = session("s", "2026-12-01T10:00:00.000Z", { exercises: bench([set(100, 5), set(90, 6)]) });
    const l = lift([row({ weight: "100", reps: "5", done: "2026-12-08T10:00:00.000Z" })]);
    expect(hintForNewRow(l, [s], "kg")).toEqual({ weight: "90", reps: "6", unit: "kg" });
  });

  it("past the previous sets it falls back to the row above's values", () => {
    const s = session("s", "2026-12-01T10:00:00.000Z", { exercises: bench([set(100, 5)]) });
    const l = lift([row({ weight: "100", reps: "5" }), row({ weight: "95", reps: "4" })]);
    expect(hintForNewRow(l, [s], "kg")).toEqual({ weight: "95", reps: "4", unit: "kg" });
  });
});

describe("acceptHint", () => {
  const hint = { weight: "100", reps: "5", unit: "kg" };

  it("fills only empty fields and keeps typed values", () => {
    expect(acceptHint(row({ hint }))).toMatchObject({ weight: "100", reps: "5" });
    expect(acceptHint(row({ weight: "90", hint }))).toMatchObject({ weight: "90", reps: "5" });
    expect(acceptHint(row({ reps: "7", hint }))).toMatchObject({ weight: "100", reps: "7" });
    expect(acceptHint(row({ weight: "90", reps: "7", hint }))).toMatchObject({ weight: "90", reps: "7" });
  });

  it("a typed weight keeps the workout's unit; only an accepted hint weight carries its own", () => {
    const lbHint = { weight: "185", reps: "6", unit: "lb" as const };
    expect(acceptHint(row({ hint: lbHint }))).toMatchObject({ weight: "185", unit: "lb", reps: "6" });
    expect(acceptHint(row({ weight: "84", hint: lbHint })).unit).toBeUndefined();
  });

  it("a row without a hint is returned unchanged", () => {
    const r = row({ weight: "90" });
    expect(acceptHint(r)).toBe(r);
  });
});

describe("a hint alone never counts", () => {
  const hint = { weight: "66", reps: "8", unit: "lb" as const };

  it("rowCounts is false for a hint-only row, even if marked done", () => {
    expect(rowCounts(row({ hint }))).toBe(false);
    expect(rowCounts(row({ hint, done: "2026-12-08T10:00:00.000Z" }))).toBe(false);
  });

  it("countedSets excludes hint-only rows", () => {
    const d = draftOf([
      lift([
        row({ hint, done: "2026-12-08T10:00:00.000Z" }),
        row({ weight: "66", reps: "8", done: "2026-12-08T10:00:00.000Z" }),
      ]),
    ]);
    expect(countedSets(d)).toBe(1);
  });

  it("finishDraft returns null for a hint-only row that was never accepted", () => {
    const d = draftOf([lift([row({ hint, done: "2026-12-08T10:00:00.000Z" })])], "lb");
    expect(finishDraft(d)).toBeNull();
    // Also null when not done at all.
    expect(finishDraft(draftOf([lift([row({ hint })])], "lb"))).toBeNull();
  });

  it("after acceptHint + done, finishDraft stores exactly the accepted amount in the draft unit", () => {
    const accepted = { ...acceptHint(row({ hint })), done: "2026-12-08T10:00:00.000Z" };
    const d = draftOf([lift([accepted])], "lb");
    expect(rowCounts(accepted)).toBe(true);
    expect(countedSets(d)).toBe(1);
    const finished = finishDraft(d);
    expect(finished).not.toBeNull();
    // 66 exactly as accepted (not 66.138... full-precision conversion of 30 kg).
    expect(finished!.exercises[0].sets[0].load).toEqual({ amount: 66, unit: "lb" });
    expect(finished!.exercises[0].sets[0].reps).toBe(8);
  });

  it("stored units are never rewritten: ✓ on a kg hint in an lbs workout stores 30 kg", () => {
    const s = session("s", "2026-12-01T10:00:00.000Z", { exercises: bench([set(30, 8)]) });
    const snapshot = JSON.stringify(s);
    const hinted = withHints(lift([row({ hint: undefined })]), [s], "lb");
    const accepted = { ...acceptHint(hinted.rows[0]), done: "2026-12-08T10:00:00.000Z" };
    expect(accepted).toMatchObject({ weight: "30", unit: "kg" });
    const finished = finishDraft(draftOf([lift([accepted])], "lb"));
    expect(finished!.exercises[0].sets[0].load).toEqual({ amount: 30, unit: "kg" });
    expect(JSON.stringify(s)).toBe(snapshot);
    expect(s.exercises[0].sets[0].load).toEqual({ amount: 30, unit: "kg" });
  });
});

describe("canComplete", () => {
  const benchEx = byId.get("barbell-bench-press")!;
  const pushUp = byId.get("push-up")!;
  const pullUp = byId.get("pull-up")!;
  const curl = byId.get("dumbbell-bicep-curl")!;

  it("loaded exercise: needs reps 1-999 and a positive weight within the limit", () => {
    expect(canComplete(row({ weight: "100", reps: "5" }), benchEx, "kg")).toBe(true);
    expect(canComplete(row({ weight: "", reps: "5" }), benchEx, "kg")).toBe(false);
    expect(canComplete(row({ weight: "0", reps: "5" }), benchEx, "kg")).toBe(false);
    expect(canComplete(row({ weight: "100", reps: "0" }), benchEx, "kg")).toBe(false);
    expect(canComplete(row({ weight: "100", reps: "1000" }), benchEx, "kg")).toBe(false);
    expect(canComplete(row({ weight: "100", reps: "5.5" }), benchEx, "kg")).toBe(false);
    expect(canComplete(row({ weight: "600", reps: "5" }), benchEx, "kg")).toBe(true);
    expect(canComplete(row({ weight: "601", reps: "5" }), benchEx, "kg")).toBe(false);
    // Limit applies in kg after conversion: 1322 lb = 599.65 kg ok, 1323 lb = 600.10 kg not.
    expect(canComplete(row({ weight: "1322", reps: "5" }), benchEx, "lb")).toBe(true);
    expect(canComplete(row({ weight: "1323", reps: "5" }), benchEx, "lb")).toBe(false);
  });

  it("dumbbell limit is 200 kg", () => {
    expect(canComplete(row({ weight: "200", reps: "10" }), curl, "kg")).toBe(true);
    expect(canComplete(row({ weight: "201", reps: "10" }), curl, "kg")).toBe(false);
  });

  it("bodyweight needs only reps; bodyweight-plus allows an empty weight", () => {
    expect(canComplete(row({ reps: "12" }), pushUp, "kg")).toBe(true);
    expect(canComplete(row({ reps: "0" }), pushUp, "kg")).toBe(false);
    expect(canComplete(row({ reps: "8" }), pullUp, "kg")).toBe(true);
    expect(canComplete(row({ weight: "10", reps: "8" }), pullUp, "kg")).toBe(true);
  });
});

describe("finishDraft basics", () => {
  it("returns null for an empty draft and for a draft with an undone row", () => {
    expect(finishDraft(draftOf([]))).toBeNull();
    expect(finishDraft(draftOf([lift([row({ weight: "100", reps: "5" })])]))).toBeNull();
  });

  it("a fully done draft finishes with typed amounts in the draft unit", () => {
    const d = draftOf([lift([row({ weight: "100", reps: "5", done: "2026-12-08T10:00:00.000Z" })])]);
    const finished = finishDraft(d);
    expect(finished).not.toBeNull();
    expect(finished!.deletedAt).toBeNull();
    expect(finished!.exercises[0].sets[0]).toMatchObject({
      reps: 5,
      load: { amount: 100, unit: "kg" },
      completedAt: "2026-12-08T10:00:00.000Z",
    });
  });
});

describe("initialTraining / readTraining", () => {
  it("initialTraining starts empty with unit-derived increments", () => {
    const t = initialTraining();
    expect(t.v).toBe(1);
    expect(t.sessions).toEqual([]);
    expect(t.plans).toEqual([]);
    expect(t.settings.enabled).toBe(true);
    expect(["kg", "lb"]).toContain(t.settings.unit);
    expect(t.settings.increments).toBeDefined();
  });

  it("readTraining falls back to initial when storage is empty or invalid", () => {
    expect(readTraining().sessions).toEqual([]);
    localStorage.setItem(COACH_STORAGE_KEY, "not json{");
    expect(readTraining().v).toBe(1);
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ v: 2, sessions: [], settings: {} }));
    expect(readTraining().v).toBe(1);
    expect(readTraining().sessions).toEqual([]);
  });

  it("readTraining round-trips stored sessions and plans", () => {
    const t = initialTraining();
    t.sessions = [session("s1", "2026-12-01T10:00:00.000Z")];
    t.plans = [
      {
        id: "plan-1",
        name: "Push",
        unit: "kg",
        exercises: [],
        createdAt: "2026-12-01T09:00:00.000Z",
        updatedAt: "2026-12-01T09:00:00.000Z",
      },
    ];
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(t));
    const read = readTraining();
    expect(read.sessions.map((s) => s.id)).toEqual(["s1"]);
    expect(read.plans.map((p) => p.id)).toEqual(["plan-1"]);
  });

  it("readTraining rejects a draft referencing an unknown exercise", () => {
    const t = initialTraining();
    t.draft = {
      id: "d1",
      name: "Workout",
      start: Date.now(),
      unit: "kg",
      lifts: [
        {
          id: "l1",
          slot: {
            id: "slot-1",
            exerciseId: "no-such-exercise",
            role: "main",
            sets: 1,
            reps: { min: 6, max: 12 },
            targetRir: 2,
            restSeconds: 90,
            progression: "double",
          },
          rows: [],
        },
      ],
    };
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(t));
    // Falls back to a clean initial training (no draft).
    expect(readTraining().draft).toBeUndefined();
  });
});
