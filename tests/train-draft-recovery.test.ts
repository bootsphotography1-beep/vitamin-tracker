// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import { exercises } from "../src/lib/train/catalog";
import {
  addCustomExercise, byId, customExercise, finishDraft, initialTraining, newLift, newRow,
  readTraining, startDraft, type Draft, type Training,
} from "../src/lib/train/workout";
import { SET_KINDS } from "../src/lib/train/types";
import { newRecords } from "../src/lib/train/progress";
import { sessionVolume } from "../src/lib/train/stats";
import { draftFromPlan } from "../src/lib/train/plans";
import type { CustomPlan } from "../src/lib/train/plans";
import type { WorkoutSession } from "../src/lib/train/types";

const DAY = 24 * 60 * 60 * 1000;

function storedSession(id: string): WorkoutSession {
  return {
    id, startedAt: "2026-12-01T09:00:00Z", endedAt: "2026-12-01T10:00:00Z", date: "2026-12-01",
    exercises: [{ exerciseId: "barbell-bench-press", sets: [
      { id: id + "-set", kind: "working", load: { amount: 60, unit: "kg" }, reps: 8, completedAt: "2026-12-01T09:30:00Z" },
    ] }],
    deload: false, updatedAt: "2026-12-01T10:00:00Z", editVersion: 1, deletedAt: null,
  };
}

function storedPlan(id: string): CustomPlan {
  const at = "2026-12-01T08:00:00.000Z";
  return { id, name: "Push day", unit: "kg", createdAt: at, updatedAt: at,
    exercises: [{ id: id + "-ex", exerciseId: "barbell-bench-press",
      sets: [{ id: id + "-set", weight: "60", reps: "8", rest: 90 }] }] };
}

/** A draft with one healthy lift carrying a logged set, the way a real session looks mid-workout. */
function healthyDraft(): Draft {
  const draft = startDraft("kg");
  const lift = newLift("barbell-bench-press");
  lift.rows[0].weight = "60";
  lift.rows[0].reps = "8";
  lift.rows[0].done = new Date().toISOString();
  return { ...draft, lifts: [lift] };
}

/** Training state with real history, settings and plans, plus the given draft. */
function storedTraining(draft: unknown): Training {
  const base = initialTraining();
  return { ...base,
    settings: { ...base.settings, unit: "lb", restTimerSound: false },
    sessions: [storedSession("s1"), storedSession("s2")],
    plans: [storedPlan("plan-1")],
    draft: draft as Draft,
  };
}

function seed(value: unknown) {
  localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(value));
}

afterEach(() => {
  localStorage.removeItem(COACH_STORAGE_KEY);
});

describe("readTraining draft recovery", () => {
  it("keeps set types through plans, recovery and finish, with working-only records", () => {
    const plan = storedPlan("mixed");
    const exercise = plan.exercises[0];
    exercise.sets = SET_KINDS.map(kind => ({ ...exercise.sets[0], id: kind, kind }));
    const draft = draftFromPlan(plan, "kg", []);
    expect(draft.lifts[0].rows.map(r => r.kind)).toEqual(SET_KINDS);
    for (const row of draft.lifts[0].rows) {
      row.done = new Date().toISOString();
      row.weight = row.kind === "working" ? "50" : "100";
      row.reps = "5";
    }
    seed(storedTraining(draft));
    const session = finishDraft(readTraining().draft!)!;
    seed({ ...initialTraining(), sessions: [session] });
    const saved = readTraining().sessions[0];
    expect(saved.exercises[0].sets.map(s => s.kind)).toEqual(SET_KINDS);
    expect(sessionVolume(saved, "kg")).toBe(2250);
    expect(newRecords(saved, []).map(record => record.value)).toEqual([50, 250, 250]);
  });

  it("keeps sessions, settings and plans when one draft lift is malformed (slot missing)", () => {
    const draft = healthyDraft();
    const corrupt = newLift("push-up") as unknown as Record<string, unknown>;
    delete corrupt.slot;
    seed(storedTraining({ ...draft, lifts: [...draft.lifts, corrupt] }));

    const read = readTraining();
    expect(read.sessions.map(s => s.id)).toEqual(["s1", "s2"]);
    expect(read.settings.unit).toBe("lb");
    expect(read.settings.restTimerSound).toBe(false);
    expect(read.plans.map(p => p.id)).toEqual(["plan-1"]);
    expect(read.draft?.lifts.map(l => l.slot.exerciseId)).toEqual(["barbell-bench-press"]);
    expect(read.draft?.lifts[0].rows[0]).toMatchObject({ weight: "60", reps: "8" });
    expect(read.draft?.lifts[0].rows[0].done).toBeTruthy();
  });

  it("drops a lift referencing an unknown exercise without erasing the training log", () => {
    const draft = healthyDraft();
    const unknown = newLift("push-up");
    unknown.slot.exerciseId = "no-such-exercise";
    seed(storedTraining({ ...draft, lifts: [...draft.lifts, unknown] }));

    const read = readTraining();
    expect(read.sessions.map(s => s.id)).toEqual(["s1", "s2"]);
    expect(read.plans.map(p => p.id)).toEqual(["plan-1"]);
    expect(read.draft?.lifts.map(l => l.slot.exerciseId)).toEqual(["barbell-bench-press"]);
  });

  it("drops a draft whose every lift is corrupt but preserves the rest of the record", () => {
    const draft = healthyDraft();
    const corrupt = newLift("push-up") as unknown as Record<string, unknown>;
    delete corrupt.slot;
    seed(storedTraining({ ...draft, lifts: [corrupt] }));

    const read = readTraining();
    expect(read.draft).toBeUndefined();
    expect(read.sessions.map(s => s.id)).toEqual(["s1", "s2"]);
    expect(read.settings.unit).toBe("lb");
    expect(read.plans.map(p => p.id)).toEqual(["plan-1"]);
  });

  it("filters corrupt rows but keeps the logged rows around them", () => {
    const draft = healthyDraft();
    const lift = draft.lifts[0];
    const good2 = newRow(90);
    good2.weight = "55";
    good2.reps = "6";
    lift.rows.push({ id: 42, weight: null, reps: 8, rest: "90" } as never, good2, null as never);
    seed(storedTraining(draft));

    const read = readTraining();
    expect(read.draft?.lifts).toHaveLength(1);
    const rows = read.draft!.lifts[0].rows;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ weight: "60", reps: "8" });
    expect(rows[1]).toMatchObject({ weight: "55", reps: "6" });
    expect(read.sessions.map(s => s.id)).toEqual(["s1", "s2"]);
  });

  it("drops timers and active-lift references that point at removed lifts", () => {
    const draft = healthyDraft();
    const doomed = newLift("push-up");
    doomed.slot.exerciseId = "no-such-exercise";
    const rowId = draft.lifts[0].rows[0].id;
    seed(storedTraining({ ...draft,
      lifts: [...draft.lifts, doomed],
      activeLiftId: doomed.id,
      timer: { id: doomed.rows[0].id, endAt: Date.now() + 60_000, seconds: 60 },
    }));

    const read = readTraining();
    expect(read.draft?.lifts.map(l => l.id)).toEqual([draft.lifts[0].id]);
    expect(read.draft?.activeLiftId).toBeUndefined();
    expect(read.draft?.timer).toBeUndefined();
    expect(read.sessions).toHaveLength(2);

    // A timer tied to a surviving row and still running is kept.
    seed(storedTraining({ ...draft, timer: { id: rowId, endAt: Date.now() + 60_000, seconds: 60 } }));
    expect(readTraining().draft?.timer).toMatchObject({ id: rowId, seconds: 60 });
  });

  it("drops stale and malformed timers, but keeps one that only just ended", () => {
    const draft = healthyDraft();
    const rowId = draft.lifts[0].rows[0].id;
    // Long past: a stale leftover, dropped.
    seed(storedTraining({ ...draft, timer: { id: rowId, endAt: Date.now() - 60_000, seconds: 60 } }));
    expect(readTraining().draft?.timer).toBeUndefined();

    seed(storedTraining({ ...draft, timer: { id: rowId, endAt: "soon", seconds: 60 } as never }));
    expect(readTraining().draft?.timer).toBeUndefined();

    seed(storedTraining({ ...draft, timer: { id: rowId, endAt: Date.now() + 60_000, seconds: -5 } }));
    expect(readTraining().draft?.timer).toBeUndefined();

    // Just ended, inside the logger's rest-is-up grace window: kept.
    seed(storedTraining({ ...draft, timer: { id: rowId, endAt: Date.now() - 100, seconds: 1 } }));
    expect(readTraining().draft?.timer).toMatchObject({ id: rowId, seconds: 1 });

    // The logged work and the rest of the record survive either way.
    expect(readTraining().sessions).toHaveLength(2);
    expect(readTraining().draft?.lifts[0].rows[0].done).toBeTruthy();
  });

  it("preserves a legitimate blank draft started today", () => {
    const blank = { id: "d-blank", name: "Workout", unit: "kg", start: Date.now(), lifts: [] };
    seed(storedTraining(blank));
    const read = readTraining();
    expect(read.draft?.id).toBe("d-blank");
    expect(read.draft?.lifts).toEqual([]);
    expect(read.sessions).toHaveLength(2);
  });

  it("keeps the existing blank-start policy after sanitizing", () => {
    // Untouched pre-blank-start draft: dropped even when one of its lifts is corrupt.
    const legacy = healthyDraft();
    legacy.lifts[0].rows[0].weight = "";
    legacy.lifts[0].rows[0].reps = "";
    legacy.lifts[0].rows[0].done = undefined;
    const corrupt = newLift("push-up") as unknown as Record<string, unknown>;
    delete corrupt.slot;
    const { blankStartVersion: _drop, ...legacyState } = storedTraining({ ...legacy, lifts: [...legacy.lifts, corrupt] });
    seed(legacyState);
    expect(readTraining().draft).toBeUndefined();
    expect(readTraining().sessions).toHaveLength(2);

    // Untouched draft abandoned yesterday: dropped.
    const stale = { ...healthyDraft(), start: Date.now() - DAY };
    stale.lifts[0].rows[0].weight = "";
    stale.lifts[0].rows[0].reps = "";
    stale.lifts[0].rows[0].done = undefined;
    seed(storedTraining(stale));
    expect(readTraining().draft).toBeUndefined();

    // Same stale draft with a logged set: preserved so real work is never lost.
    const staleLogged = { ...healthyDraft(), start: Date.now() - DAY };
    seed(storedTraining(staleLogged));
    expect(readTraining().draft?.id).toBe(staleLogged.id);
  });

  it("still falls back to initialTraining when the whole record is unusable", () => {
    localStorage.setItem(COACH_STORAGE_KEY, "not json{");
    expect(readTraining().sessions).toEqual([]);
    seed({ v: 2, sessions: [], settings: {} });
    expect(readTraining().v).toBe(1);
    expect(readTraining().sessions).toEqual([]);
  });
});

describe("readTraining custom exercise recovery", () => {
  it("registers valid custom exercises and keeps draft lifts that use them", () => {
    const e = customExercise({ name: "Belt squat", primary: "quads", equipment: "machine" }, "custom-belt")!;
    const draft = healthyDraft();
    const customLift = newLift("custom-belt");
    seed({ ...storedTraining({ ...draft, lifts: [...draft.lifts, customLift] }),
      customExercises: [e] });

    const read = readTraining();
    expect(read.customExercises?.map(x => x.id)).toEqual(["custom-belt"]);
    expect(byId.get("custom-belt")?.name).toBe("Belt squat");
    expect(read.draft?.lifts.map(l => l.slot.exerciseId)).toEqual(["barbell-bench-press", "custom-belt"]);
  });

  it("ignores corrupt custom entries and never overwrites the catalog", () => {
    const e = customExercise({ name: "Sled push", primary: "quads", equipment: "machine" }, "custom-sled")!;
    const catalogBefore = byId.get(exercises[0].id)?.name;
    seed({ ...storedTraining(healthyDraft()), customExercises: [
      e,
      { id: "custom-bad", name: "Bad" },                       // missing loadKind, pattern, ...
      { ...e, id: "custom-no-load", loadKind: undefined },     // corrupt functional field
      { ...exercises[0], id: exercises[0].id, name: "Hijack" },// catalog id, not custom-
      null, "x", 42,
    ] });

    const read = readTraining();
    expect(read.customExercises?.map(x => x.id)).toEqual(["custom-sled"]);
    expect(byId.get("custom-sled")?.name).toBe("Sled push");
    expect(byId.has("custom-bad")).toBe(false);
    expect(byId.has("custom-no-load")).toBe(false);
    expect(byId.get(exercises[0].id)?.name).toBe(catalogBefore);
    expect(read.sessions).toHaveLength(2);
  });

  it("stops resolving old custom ids after an account erasure and reload", () => {
    const e = customExercise({ name: "Cossack squat", primary: "adductors", equipment: "bodyweight" }, "custom-cossack")!;
    addCustomExercise(initialTraining(), e);
    expect(byId.has("custom-cossack")).toBe(true);

    // Account erased: the store is empty on the next read.
    localStorage.removeItem(COACH_STORAGE_KEY);
    const erased = readTraining();
    expect(erased.customExercises ?? []).toEqual([]);
    expect(byId.has("custom-cossack")).toBe(false);
    // The catalog is untouched.
    expect(byId.get("push-up")?.name).toBeTruthy();

    // A legitimate registration on the fresh account resolves again.
    const fresh = customExercise({ name: "Landmine row", primary: "upper-back", equipment: "barbell" }, "custom-landmine")!;
    seed({ ...initialTraining(), customExercises: [fresh] });
    const read = readTraining();
    expect(read.customExercises?.map(x => x.id)).toEqual(["custom-landmine"]);
    expect(byId.get("custom-landmine")?.name).toBe("Landmine row");
    expect(byId.has("custom-cossack")).toBe(false);
  });

  it("drops draft lifts whose custom exercise is no longer stored", () => {
    const draft = healthyDraft();
    const gone = newLift("custom-gone");
    seed(storedTraining({ ...draft, lifts: [...draft.lifts, gone] }));

    const read = readTraining();
    expect(read.draft?.lifts.map(l => l.slot.exerciseId)).toEqual(["barbell-bench-press"]);
    expect(read.sessions).toHaveLength(2);
    expect(read.plans.map(p => p.id)).toEqual(["plan-1"]);
  });
});
