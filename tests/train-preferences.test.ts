import { describe, expect, it } from "vitest";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import { equipmentClass } from "../src/lib/train/equipment";
import { planLoad, type LoadingPreferences } from "../src/lib/train/plateCalculator";
import { exerciseLoadPlan, loadingForExercise, quickSwapCandidates, quickSwapPreset, setExerciseLoading, setQuickSwap } from "../src/lib/train/trainPreferences";
import { byId, initialTraining, readTraining, type Training } from "../src/lib/train/workout";
import { localItems } from "../src/lib/train/workoutSync";

const bench = { routineId: "upper", slotId: "press", exerciseId: "barbell-bench-press" };
const reload = (data: Training) => {
  localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(data));
  return readTraining();
};

describe("local Train preferences", () => {
  it("loads the Romanian deadlift with 45s first unless the saved rack runs out", () => {
    const rdl = byId.get("barbell-rdl")!;
    const target = { amount: 345, unit: "lb" } as const;
    const data = initialTraining();
    expect(exerciseLoadPlan(data, rdl, target)).toMatchObject({
      breakdown: { bar: 45, perSide: [45, 45, 45, 10, 5], exact: true },
    });
    const saved = reload(setExerciseLoading(data, rdl.id, {
      unit: "lb", plateInventory: [45, 45, 35, 25, 10, 5],
    }));
    expect(exerciseLoadPlan(saved, rdl, target)).toMatchObject({
      breakdown: { perSide: [45, 45, 35, 25], exact: true },
    });
  });

  it("retains a different loading profile for each exercise, outside workout sync", () => {
    const bar: LoadingPreferences = { unit: "lb", barbellPresetId: "custom", customBar: { amount: 30, unit: "lb" } };
    const sled: LoadingPreferences = { unit: "kg", machinePresetId: "hs-iso-leg-press",
      machineStartingResistance: { amount: 15, unit: "kg" } };
    const data = initialTraining();
    const saved = reload(setExerciseLoading(setExerciseLoading(data, bench.exerciseId, bar), "leg-press", sled));
    expect(loadingForExercise(data, bench.exerciseId)).toBeUndefined();
    expect(loadingForExercise(saved, bench.exerciseId)).toEqual(bar);
    expect(loadingForExercise(saved, "leg-press")).toEqual(sled);
    expect(planLoad(equipmentClass(byId.get("leg-press")!), { amount: 130, unit: "kg" },
      loadingForExercise(saved, "leg-press")!)).toMatchObject({
        kind: "plate-loaded-machine", breakdown: { startTotal: 30, addedPerSleeveTotal: 50, exact: true },
      });
    expect(localItems(saved).size).toBe(0);
    expect(loadingForExercise(reload(setExerciseLoading(saved, bench.exerciseId, null)), bench.exerciseId)).toBeUndefined();
  });

  it("isolates slots and routines and makes a saved backup first until cleared", () => {
    const second = { ...bench, slotId: "second" };
    const data = setQuickSwap(initialTraining(), bench, "push-up");
    const saved = reload(setQuickSwap(data, second, "dumbbell-bench-press"));
    expect(quickSwapPreset(saved, bench)?.id).toBe("push-up");
    expect(quickSwapCandidates(saved, bench)[0].id).toBe("push-up");
    expect(quickSwapPreset(saved, second)?.id).toBe("dumbbell-bench-press");
    expect(quickSwapPreset(saved, { ...bench, routineId: "lower" })).toBeUndefined();
    expect(quickSwapPreset(setQuickSwap(saved, bench, null), bench)).toBeUndefined();
    expect(localItems(saved).size).toBe(0);
    expect(setQuickSwap(saved, bench, bench.exerciseId)).toBe(saved);
    expect(setQuickSwap(saved, bench, "missing")).toBe(saved);
  });

  it("ranks compatible presses and filters excluded exercises and unavailable gear", () => {
    const data = initialTraining();
    const ranked = quickSwapCandidates(data, bench);
    expect(ranked[0].pattern).toBe("horizontal-push");
    expect(ranked[0].primary[0]).toBe("chest");
    expect(equipmentClass(ranked[0])).toBe("barbell");
    expect(ranked.every(e => e.id !== bench.exerciseId && e.primary.includes("chest"))).toBe(true);
    const restricted = setQuickSwap(data, bench, "dumbbell-bench-press");
    restricted.settings = { ...restricted.settings, equipment: ["bodyweight"], excludedExercises: ["push-up"] };
    const candidates = quickSwapCandidates(restricted, bench);
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.every(e => e.id !== "push-up" && e.equipment.every(x => x === "bodyweight"))).toBe(true);
    expect(quickSwapCandidates(data, { ...bench, exerciseId: "missing" })).toEqual([]);
  });
});

it("honors specialty bars, single handles, and a gym-specific machine profile", () => {
  const data = initialTraining();
  const plan = (id: string, state = data) => exerciseLoadPlan(state, byId.get(id)!, { amount: 45, unit: "lb" });
  expect(plan("ez-bar-curl")).toMatchObject({ kind: "barbell", breakdown: { bar: 25 } });
  expect(plan("trap-bar-deadlift")).toMatchObject({ kind: "barbell", breakdown: { bar: 45, barEstimated: true } });
  expect(plan("goblet-squat")).toMatchObject({ kind: "dumbbell-single", breakdown: { achieved: 45 } });
  expect(plan("landmine-press")).toMatchObject({ breakdown: { sleeves: 1, addedPerSleeve: [45] } });
  expect(plan("machine-chest-press").kind).toBe("selectorized-machine");
  expect(plan("machine-chest-press", setExerciseLoading(data, "machine-chest-press", {
    unit: "lb", machinePresetId: "hs-iso-chest-press",
  }))).toMatchObject({ kind: "plate-loaded-machine", breakdown: { startTotal: 14 } });
});
