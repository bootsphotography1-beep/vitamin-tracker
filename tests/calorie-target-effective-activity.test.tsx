import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FOOD_MAP } from "../src/data/foods";
import { NUTRIENT_MAP, type NutrientId } from "../src/data/nutrients";
import { askMike, type MikeChatContext } from "../src/lib/mikeChat";
import { computeTotals, type DiaryEntryLike, type NutrientTotal } from "../src/lib/nutrition";
import {
  deriveActivityFromWorkouts,
  setAppleHealthActivityOverrideEnabled,
  writeStoredAppleHealthWorkoutSummary,
  type AppleHealthWorkoutSummary,
} from "../src/lib/appleHealth";
import {
  loadProfile,
  saveProfile,
  type NutritionProfile,
} from "../src/lib/nutrientReference";
import {
  calorieFloorFor,
  estimateNutritionTargets,
  GENERAL_REFERENCE_KCAL,
  resolveEnergyTarget,
  type ActivityLevel,
} from "../src/lib/nutritionTargets";
import {
  buildDiaryNutrientPreview,
  selectDiaryTargets,
} from "../src/components/diaryNutrientPreviewModel";
import {
  useNutritionProfile,
  type NutritionProfileApi,
} from "../src/components/reference/useNutritionProfile";

import { afterEach as __logOnlyAfterEach, beforeEach as __logOnlyBeforeEach } from "vitest";
import { setMikeAnswersEnabled as __setMikeAnswers, setMikeRecipesEnabled as __setMikeRecipes } from "../src/lib/mikeFeatures";

// Mike's AI answers and recipe ideas are switched off in the app (logging only,
// owner 2026-12-09). This suite covers that dormant capability, so it turns
// both on for its own tests and back off afterwards.
__logOnlyBeforeEach(() => { __setMikeAnswers(true); __setMikeRecipes(true); });
__logOnlyAfterEach(() => { __setMikeAnswers(false); __setMikeRecipes(false); });


/* Regressions for the reported "suggested calories stay at 2,000 even with a
 * very active life" bug. The suggestion must follow the EFFECTIVE activity
 * (Apple Health derived while opted in, otherwise the stored manual choice),
 * the same resolution must reach the Diary target bars and Mike's answer, and
 * an incomplete profile must never be dressed up as personalized. */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const complete: NutritionProfile = { age: 30, heightCm: 175, weightKg: 70, sex: "male" };
const manualSedentary: NutritionProfile = { ...complete, activity: "sedentary" };
const manualVeryActive: NutritionProfile = { ...complete, activity: "very-active" };
const manualEnergy = estimateNutritionTargets(manualSedentary)!.energy;
const veryActiveEnergy = estimateNutritionTargets(manualVeryActive)!.energy;

/** The ready summary from tests/apple-health-decides-activity.test.tsx, with
 *  the active-energy reading that test uses for its "very-active" case. */
const trained: AppleHealthWorkoutSummary = {
  status: "ready", days: 14, workoutCount: 8, totalMinutes: 320,
  workoutsPerWeek: 4, avgDailyActiveKcal: 400, lastWorkoutIso: "2026-11-25T14:00:00Z",
};
const veryActiveSummary: AppleHealthWorkoutSummary = {
  ...trained, workoutCount: 1, workoutsPerWeek: 0.5, totalMinutes: 15, avgDailyActiveKcal: 800,
};

function totalsFor(values: Partial<Record<NutrientId, number>>): Record<NutrientId, NutrientTotal> {
  const out = {} as Record<NutrientId, NutrientTotal>;
  for (const id of Object.keys(NUTRIENT_MAP) as NutrientId[]) {
    out[id] = {
      id,
      label: NUTRIENT_MAP[id].label,
      unit: NUTRIENT_MAP[id].unit,
      sum: values[id] ?? null,
      complete: true,
    };
  }
  return out;
}

/** The Diary's board day: 1,382 kcal, 86 g protein, 119 g carbs, 32 g fat. */
const boardDay = totalsFor({ energy: 1382, protein: 86, carbohydrates: 119, totalFat: 32 });

function mountHook(): { api: () => NutritionProfileApi; unmount: () => void } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  let api: NutritionProfileApi | undefined;

  function Probe() {
    api = useNutritionProfile();
    return null;
  }

  act(() => root.render(createElement(Probe)));

  return {
    api: () => {
      if (!api) throw new Error("the profile hook did not mount");
      return api;
    },
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

let mounted: ReturnType<typeof mountHook> | null = null;

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function turnOverrideOn(): void {
  act(() => {
    writeStoredAppleHealthWorkoutSummary(veryActiveSummary);
    setAppleHealthActivityOverrideEnabled(true);
  });
}

function turnOverrideOff(): void {
  act(() => setAppleHealthActivityOverrideEnabled(false));
}

describe("the daily calorie suggestion follows the effective activity", () => {
  it("uses the manual level, takes the Apple Health level while opted in, and restores the manual one", () => {
    expect(deriveActivityFromWorkouts(veryActiveSummary)).toBe("very-active");
    expect(manualEnergy).toBe(2_000);
    expect(veryActiveEnergy).toBeGreaterThan(manualEnergy);
    saveProfile(manualSedentary);
    mounted = mountHook();

    expect(mounted.api().loaded).toBe(true);
    expect(mounted.api().effectiveActivity).toBe("sedentary");
    expect(mounted.api().targets?.energy).toBe(manualEnergy);

    turnOverrideOn();
    expect(mounted.api().appleHealthActivity).toBe("very-active");
    expect(mounted.api().effectiveActivity).toBe("very-active");
    expect(mounted.api().targets?.energy).toBe(veryActiveEnergy);
    expect(mounted.api().targets).toEqual(estimateNutritionTargets({
      ...manualSedentary, activity: "very-active",
    }));

    turnOverrideOff();
    expect(mounted.api().effectiveActivity).toBe("sedentary");
    expect(mounted.api().targets?.energy).toBe(manualEnergy);
    // Turning the override off never overwrites the person's own choice.
    expect(loadProfile().profile.activity).toBe("sedentary");
  });

  it("persists a manual activity edit and suggests the new number after a reload", () => {
    saveProfile(manualSedentary);
    mounted = mountHook();
    expect(mounted.api().targets?.energy).toBe(manualEnergy);

    let error: string | null | undefined;
    act(() => {
      error = mounted!.api().update({ ...complete, activity: "very-active" });
    });
    expect(error).toBeNull();
    expect(mounted.api().targets?.energy).toBe(veryActiveEnergy);
    expect(loadProfile().profile.activity).toBe("very-active");

    mounted.unmount();
    mounted = mountHook();
    expect(mounted.api().targets?.energy).toBe(veryActiveEnergy);
  });

  it("keeps a manual cut goal as a real energy override above the published floor", () => {
    saveProfile(manualVeryActive);
    mounted = mountHook();
    const maintain = mounted.api().targets!.energy;

    let error: string | null | undefined;
    act(() => {
      error = mounted!.api().update({ ...complete, activity: "very-active", goal: "cut" });
    });
    expect(error).toBeNull();
    const cut = mounted.api().targets!.energy;
    expect(cut).toBeLessThan(maintain);
    expect(cut).toBeGreaterThanOrEqual(calorieFloorFor("male"));
    expect(cut).toBe(estimateNutritionTargets({ ...manualVeryActive, goal: "cut" })!.energy);
    expect(loadProfile().profile.goal).toBe("cut");
  });

  it("has no energy target at all in track-only mode", () => {
    saveProfile({ ...manualVeryActive, goal: "track-only" });
    mounted = mountHook();

    expect(mounted.api().targets).toBeNull();
    const resolution = resolveEnergyTarget(loadProfile().profile, mounted.api().effectiveActivity);
    expect(resolution.basis).toBe("none");
    expect(resolution.energy).toBeNull();
    expect(resolution.targets).toBeNull();
  });
});

describe("no personalized number is invented for an incomplete profile", () => {
  it("falls back to the 2,000 kcal population reference in the hook, Diary and resolver", () => {
    saveProfile({ activity: "very-active" });
    mounted = mountHook();
    const profile = loadProfile().profile;

    expect(mounted.api().targets).toBeNull();
    const resolution = resolveEnergyTarget(profile, mounted.api().effectiveActivity);
    expect(resolution.basis).toBe("reference");
    expect(resolution.energy).toBe(GENERAL_REFERENCE_KCAL);
    expect(resolution.energy).toBe(2_000);
    expect(resolution.targets).toBeNull();

    const selected = selectDiaryTargets(profile, resolution.targets);
    expect(selected.energy).toBe(2_000);

    const preview = buildDiaryNutrientPreview(boardDay, profile, resolution.targets);
    expect(preview.usesPersonalizedTargets).toBe(false);
    expect(preview.targetBars[0].text).toBe("1,382 / 2,000 kcal");
    expect(buildDiaryNutrientPreview(boardDay, profile).usesPersonalizedTargets).toBe(false);
  });
});

describe("the Diary energy bar reads the targets passed in", () => {
  it("uses the hook's effective-activity targets, and the stored estimate when no targets are passed", () => {
    saveProfile(manualSedentary);
    mounted = mountHook();
    expect(mounted.api().targets?.energy).toBe(manualEnergy);
    turnOverrideOn();
    expect(mounted.api().targets?.energy).toBe(veryActiveEnergy);

    const storedProfile = loadProfile().profile;
    const hookTargets = mounted.api().targets!;
    const withHookTargets = buildDiaryNutrientPreview(boardDay, storedProfile, hookTargets);
    expect(withHookTargets.usesPersonalizedTargets).toBe(true);
    expect(withHookTargets.targetBars[0].id).toBe("energy");
    expect(withHookTargets.targetBars[0].slug).toBe("energy");
    expect(withHookTargets.targetBars[0].label).toBe("Energy");
    expect(withHookTargets.targetBars[0].text).toBe(`1,382 / ${veryActiveEnergy.toLocaleString("en-US")} kcal`);
    expect(withHookTargets.targetBars[0].text).toContain("2,850 kcal");
    expect(withHookTargets.targetBars[0].percent).toBe(Math.round((1382 / veryActiveEnergy) * 100));
    expect(withHookTargets.targetBars[0].fillPercent).toBe(withHookTargets.targetBars[0].percent);
    expect(withHookTargets.targetBars[0].overTarget).toBe(false);
    // The selector trusts the targets it is handed, not the stored profile.
    expect(selectDiaryTargets(storedProfile, hookTargets)).toEqual(hookTargets);
    expect(selectDiaryTargets(storedProfile, hookTargets).energy).toBe(veryActiveEnergy);

    const withoutTargets = buildDiaryNutrientPreview(boardDay, storedProfile);
    expect(withoutTargets.usesPersonalizedTargets).toBe(true);
    expect(withoutTargets.targetBars[0].text).toBe("1,382 / 2,000 kcal");
    expect(withoutTargets.targetBars[0].percent).toBe(69);
  });
});

describe("Mike's daily-target answer uses the same energy resolution", () => {
  const oats = FOOD_MAP["usda-173904"]!;
  const entries: DiaryEntryLike[] = [{ foodId: oats.id, grams: 100, meal: "breakfast" }];
  const totals = computeTotals(entries, (id) => FOOD_MAP[id]).totals;

  beforeEach(() => {
    // The daily-target route is local; no recipe/network call may leak into it.
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled in tests"));
  });

  function contextFor(profile: NutritionProfile, effective?: ActivityLevel | null): MikeChatContext {
    const resolution = resolveEnergyTarget(profile, effective);
    return {
      foodNames: [oats.name],
      totals,
      targets: resolution.targets,
      energyBasis: resolution.basis,
      lowNutrients: [],
    };
  }

  const ask = (prompt: string, ctx: MikeChatContext) =>
    askMike({ prompt, context: ctx, diet: "none", exclusions: [], timeAware: false });

  it("quotes the very-active number with a thousands separator, unlike the sedentary answer", async () => {
    const active = await ask("How many calories should I eat a day?", contextFor(manualVeryActive));
    const sedentary = await ask("How many calories should I eat a day?", contextFor(manualSedentary));

    expect(active.reply).toContain(veryActiveEnergy.toLocaleString("en-US"));
    expect(active.reply).toContain("2,850");
    expect(active.reply).toContain("profile and activity");
    expect(active.reply).toContain("general suggestion, not medical advice");
    expect(sedentary.reply).toContain("2,000");
    expect(active.reply).not.toBe(sedentary.reply);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("names the population reference for an incomplete profile and track-only for track-only", async () => {
    const incomplete = await ask(
      "How many calories should I eat a day?",
      contextFor({ activity: "very-active" }, "very-active"),
    );
    expect(incomplete.reply).toContain("population reference");
    expect(incomplete.reply).toContain("2,000");
    expect(incomplete.reply).not.toContain("daily target is about");

    const trackOnly = await ask(
      "How many calories should I eat a day?",
      contextFor({ ...manualVeryActive, goal: "track-only" }),
    );
    expect(trackOnly.reply).toContain("track-only");
    expect(trackOnly.reply).not.toContain("daily target is about");
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
