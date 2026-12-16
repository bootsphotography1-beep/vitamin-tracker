import { describe, expect, it } from "vitest";
import { addCustomExercise, allExercises, byId, customExercise, initialTraining, readTraining, replaceSession } from "../src/lib/train/workout";
import { exercises } from "../src/lib/train/catalog";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import type { WorkoutSession } from "../src/lib/train/types";

describe("custom exercises", () => {
  it("builds one from a typed name, muscle and equipment", () => {
    const e = customExercise({ name: "  landmine   row ", primary: "upper-back", equipment: "barbell" }, "custom-abc")!;
    expect(e).toMatchObject({ id: "custom-abc", name: "Landmine row", primary: ["upper-back"], equipment: ["barbell"],
      pattern: "horizontal-pull", loadKind: "barbell", media: null, cues: [] });
  });

  it("refuses a blank name", () => {
    expect(customExercise({ name: "   ", primary: "chest", equipment: "machine" })).toBeNull();
  });

  it("adds it to Train and makes it resolvable by id", () => {
    const e = customExercise({ name: "Sled push", primary: "quads", equipment: "machine" }, "custom-sled")!;
    const t = addCustomExercise(initialTraining(), e);
    expect(t.customExercises?.map(x => x.id)).toEqual(["custom-sled"]);
    expect(byId.get("custom-sled")?.name).toBe("Sled push");
    expect(allExercises(t)).toHaveLength(exercises.length + 1);
  });

  it("survives a reload, including a draft that uses it", () => {
    const e = customExercise({ name: "Belt squat", primary: "quads", equipment: "machine" }, "custom-belt")!;
    byId.delete("custom-belt");
    const t = { ...addCustomExercise(initialTraining(), e) };
    byId.delete("custom-belt");
    const draft = { id: "d1", unit: "kg", start: Date.now(), name: "Legs",
      lifts: [{ id: "l1", slot: { id: "s1", exerciseId: "custom-belt", role: "accessory", sets: 3, reps: { min: 8, max: 12 }, rest: 90, scheme: "double" }, rows: [] }] };
    localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...t, draft }));
    const back = readTraining();
    expect(back.draft?.lifts[0].slot.exerciseId).toBe("custom-belt");
    expect(byId.get("custom-belt")?.name).toBe("Belt squat");
    localStorage.removeItem(COACH_STORAGE_KEY);
  });

  it("never overwrites a catalog exercise", () => {
    const fake = { ...exercises[0], id: exercises[0].id, name: "Hijack" };
    addCustomExercise(initialTraining(), fake);
    expect(byId.get(exercises[0].id)?.name).toBe(exercises[0].name);
  });
});

describe("replaceSession (Edit workout)", () => {
  const base: WorkoutSession = {
    id: "s1", startedAt: "2026-12-13T10:00:00.000Z", endedAt: "2026-12-13T11:00:00.000Z", date: "2026-12-13", name: "Full body A",
    exercises: [
      { exerciseId: "leg-press", slotId: "a", sets: [
        { id: "r1", kind: "working", reps: 6, load: { amount: 95, unit: "kg" }, completedAt: "2026-12-13T10:10:00.000Z" },
        { id: "r2", kind: "working", reps: 6, load: { amount: 95, unit: "kg" }, completedAt: "2026-12-13T10:14:00.000Z" }] },
      { exerciseId: "plank", slotId: "b", sets: [
        { id: "r3", kind: "working", reps: 1, load: null, completedAt: "2026-12-13T10:40:00.000Z" }] }
    ],
    deload: false, updatedAt: "2026-12-13T11:00:00.000Z", editVersion: 1, deletedAt: null
  } as WorkoutSession;

  it("keeps id and dates, bumps the version and stores the edited sets in their typed unit", () => {
    const edited = structuredClone(base);
    edited.exercises[0].sets[0].load = { amount: 210, unit: "lb" };
    edited.date = "2030-01-01";
    const [out] = replaceSession([base], edited, "2026-12-16T09:00:00.000Z");
    expect(out).toMatchObject({ id: "s1", date: "2026-12-13", startedAt: base.startedAt, endedAt: base.endedAt,
      editVersion: 2, updatedAt: "2026-12-16T09:00:00.000Z" });
    expect(out.exercises[0].sets[0].load).toEqual({ amount: 210, unit: "lb" });
  });

  it("drops emptied sets, then exercises with no sets left", () => {
    const edited = structuredClone(base);
    edited.exercises[0].sets[1].reps = 0;
    edited.exercises[1].sets[0].reps = 0;
    const [out] = replaceSession([base], edited);
    expect(out.exercises).toHaveLength(1);
    expect(out.exercises[0].sets.map(s => s.id)).toEqual(["r1"]);
  });

  it("leaves other sessions alone", () => {
    const other = { ...base, id: "s2" };
    const out = replaceSession([base, other], { ...base, name: "Renamed" });
    expect(out[1]).toBe(other);
    expect(out[0].name).toBe("Renamed");
  });
});

describe("custom exercises in plans", () => {
  it("name and start like catalog ones", async () => {
    const { newPlan, newPlanExercise, newPlanSet, planSummary, draftFromPlan } = await import("../src/lib/train/plans");
    const e = customExercise({ name: "Cossack squat", primary: "adductors", equipment: "bodyweight" }, "custom-cossack")!;
    addCustomExercise(initialTraining(), e);
    const plan = newPlan("kg");
    plan.name = "Mobility";
    const ex = newPlanExercise("custom-cossack");
    ex.sets = [newPlanSet()];
    plan.exercises = [ex];
    expect(planSummary(plan)).toContain("Cossack squat");
    expect(draftFromPlan(plan, "kg", []).lifts.map(l => l.slot.exerciseId)).toEqual(["custom-cossack"]);
  });
});
