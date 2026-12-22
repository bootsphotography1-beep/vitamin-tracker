import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { NutritionSetup } from "../src/components/nutrition-setup/NutritionSetup";
import { NutritionProfileEditor } from "../src/components/nutrition-setup/NutritionProfileEditor";
import { useNutritionProfile, type NutritionProfileApi } from "../src/components/reference/useNutritionProfile";
import { buildDiaryNutrientPreview, selectDiaryTargets } from "../src/components/diaryNutrientPreviewModel";
import { buildBackupJson, parseBackupJson } from "../src/lib/dataExport";
import { defaultState } from "../src/lib/storage";
import { askMike, type MikeChatContext } from "../src/lib/mikeChat";
import { FOOD_MAP } from "../src/data/foods";
import { NUTRIENT_MAP, type NutrientId } from "../src/data/nutrients";
import { computeTotals, type NutrientTotal } from "../src/lib/nutrition";
import { cleanProfile, loadProfile, saveProfile, type NutritionProfile } from "../src/lib/nutrientReference";
import {
  MANUAL_CALORIES_MAX,
  MANUAL_CALORIES_MESSAGE,
  MANUAL_CALORIES_MIN,
  estimateNutritionTargets,
  manualCalorieGoal,
  parseManualCalories,
  resolveEnergyTarget,
} from "../src/lib/nutritionTargets";
import {
  setAppleHealthActivityOverrideEnabled,
  writeStoredAppleHealthWorkoutSummary,
  type AppleHealthWorkoutSummary,
} from "../src/lib/appleHealth";
import { MacroTotals } from "../src/components/MacroTotals";
import { saveUnitSystem } from "../src/components/nutrition-setup/units";

import { afterEach as __logOnlyAfterEach, beforeEach as __logOnlyBeforeEach } from "vitest";
import { setMikeAnswersEnabled as __setMikeAnswers, setMikeRecipesEnabled as __setMikeRecipes } from "../src/lib/mikeFeatures";

// Mike's AI answers and recipe ideas are switched off in the app (logging only,
// owner 2026-12-09). This suite covers that dormant capability, so it turns
// both on for its own tests and back off afterwards.
__logOnlyBeforeEach(() => { __setMikeAnswers(true); __setMikeRecipes(true); });
__logOnlyAfterEach(() => { __setMikeAnswers(false); __setMikeRecipes(false); });


(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BODY: NutritionProfile = { sex: "male", age: 30, heightCm: 175, weightKg: 70, activity: "sedentary" };
const veryActiveSummary: AppleHealthWorkoutSummary = {
  status: "ready", days: 14, workoutCount: 1, totalMinutes: 15,
  workoutsPerWeek: 0.5, avgDailyActiveKcal: 800, lastWorkoutIso: "2026-11-25T14:00:00Z",
};

function dayTotals(): Record<NutrientId, NutrientTotal> {
  const totals = {} as Record<NutrientId, NutrientTotal>;
  for (const id of Object.keys(NUTRIENT_MAP) as NutrientId[]) {
    totals[id] = { id, label: NUTRIENT_MAP[id].label, unit: NUTRIENT_MAP[id].unit, sum: id === "energy" ? 1000 : null, complete: true };
  }
  return totals;
}

function mount(node: ReactNode): { host: HTMLElement; unmount: () => void } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => root.render(createElement(AuthProvider, null, createElement(AppStateProvider, null, node))));
  return { host, unmount: () => { act(() => root.unmount()); host.remove(); } };
}

const byTestId = (host: HTMLElement, id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
function click(host: HTMLElement, id: string) {
  const node = byTestId(host, id);
  expect(node, `missing ${id}`).not.toBeNull();
  act(() => node!.click());
}
function type(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
  act(() => { setter.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); });
}
const input = (host: HTMLElement, id: string) => byTestId(host, id) as HTMLInputElement;
function submit(host: HTMLElement) {
  const form = host.querySelector("form");
  expect(form).not.toBeNull();
  act(() => { form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
}

let mounted: ReturnType<typeof mount> | null = null;
beforeEach(() => { window.localStorage.clear(); document.body.innerHTML = ""; saveUnitSystem("metric"); });
afterEach(() => { mounted?.unmount(); mounted = null; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("the stored calorie goal", () => {
  it("defaults every legacy profile to automatic and stores nothing extra", () => {
    const legacy = cleanProfile({ ...BODY, goal: "cut", goalDeltaKg: -4.5 });
    expect(legacy.calorieMode).toBeUndefined();
    expect(legacy.manualCalories).toBeUndefined();
    expect(manualCalorieGoal(legacy)).toBeNull();
    expect(resolveEnergyTarget(legacy).basis).toBe("personalized");
  });

  it("keeps a valid whole manual number exactly, even a non-multiple of 50", () => {
    expect(cleanProfile({ calorieMode: "manual", manualCalories: 2137 })).toEqual({ calorieMode: "manual", manualCalories: 2137 });
    expect(cleanProfile({ calorieMode: "manual", manualCalories: "1999" }).manualCalories).toBe(1999);
    expect(cleanProfile({ calorieMode: "manual", manualCalories: MANUAL_CALORIES_MIN }).manualCalories).toBe(MANUAL_CALORIES_MIN);
    expect(cleanProfile({ calorieMode: "manual", manualCalories: MANUAL_CALORIES_MAX }).manualCalories).toBe(MANUAL_CALORIES_MAX);
  });

  it("drops unusable manual data back to automatic instead of guessing a number", () => {
    for (const bad of [MANUAL_CALORIES_MIN - 1, MANUAL_CALORIES_MAX + 1, 2000.5, "abc", "", null, undefined, -2000, Number.NaN]) {
      const cleaned = cleanProfile({ ...BODY, calorieMode: "manual", manualCalories: bad });
      expect(cleaned.calorieMode, String(bad)).toBeUndefined();
      expect(cleaned.manualCalories, String(bad)).toBeUndefined();
      expect(parseManualCalories(bad)).toBeNull();
    }
    // A stray number with no manual mode is not a goal.
    expect(cleanProfile({ ...BODY, manualCalories: 2100 }).manualCalories).toBeUndefined();
    expect(cleanProfile({ ...BODY, calorieMode: "auto", manualCalories: 2100 }).calorieMode).toBeUndefined();
  });

  it("round-trips through storage, sync documents and the data export", () => {
    const profile: NutritionProfile = { ...BODY, goal: "cut", goalDeltaKg: -4.5, calorieMode: "manual", manualCalories: 2137 };
    expect(saveProfile(profile)).toBeNull();
    expect(loadProfile().profile).toEqual(cleanProfile(profile));
    expect(loadProfile().profile.manualCalories).toBe(2137);

    const json = buildBackupJson(defaultState(), profile, { weightLog: [], dayContext: {} });
    const parsed = parseBackupJson(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.backup.profile?.calorieMode).toBe("manual");
      expect(parsed.backup.profile?.manualCalories).toBe(2137);
    }
  });
});

describe("the effective calorie target", () => {
  it("manual works with no body measurements and is not rounded", () => {
    const profile: NutritionProfile = { calorieMode: "manual", manualCalories: 2137 };
    const targets = estimateNutritionTargets(profile)!;
    expect(targets.energy).toBe(2137);
    expect([targets.protein, targets.carbohydrates, targets.totalFat]).toEqual([107, 263, 73]);
    expect(4 * targets.protein + 4 * targets.carbohydrates + 9 * targets.totalFat).toBe(2137);
    const resolution = resolveEnergyTarget(profile);
    expect(resolution).toEqual({ basis: "manual", energy: 2137, targets });
  });

  it("keeps the macro policy of the chosen goal, and stays fixed when weight, goal pace and activity change", () => {
    const manual: NutritionProfile = { ...BODY, goal: "cut", goalDeltaKg: -9, calorieMode: "manual", manualCalories: 1850 };
    const cut = estimateNutritionTargets(manual)!;
    expect(cut.energy).toBe(1850);
    expect([cut.protein, cut.carbohydrates, cut.totalFat]).toEqual([116, 207, 62]);
    expect(4 * cut.protein + 4 * cut.carbohydrates + 9 * cut.totalFat).toBe(1850);
    for (const changed of [
      { ...manual, weightKg: 95, activity: "very-active" as const },
      { ...manual, goalDeltaKg: -2, goalPaceKgPerWeek: 0.9 },
      { ...manual, age: 60, heightCm: 150 },
    ]) {
      expect(estimateNutritionTargets(changed)!.energy).toBe(1850);
      expect(resolveEnergyTarget(changed, "very-active").energy).toBe(1850);
      expect(resolveEnergyTarget(changed, "very-active").basis).toBe("manual");
    }
  });

  it("automatic still follows activity, and switching back to it recomputes the estimate", () => {
    const auto = estimateNutritionTargets(BODY)!;
    const active = resolveEnergyTarget(BODY, "very-active");
    expect(active.basis).toBe("personalized");
    expect(active.energy!).toBeGreaterThan(auto.energy);
    const switchedBack = cleanProfile({ ...BODY, calorieMode: "auto", manualCalories: 2137 });
    expect(estimateNutritionTargets(switchedBack)).toEqual(auto);
  });

  it("track-only keeps no calorie target even when a manual goal is stored", () => {
    const profile: NutritionProfile = { ...BODY, goal: "track-only", calorieMode: "manual", manualCalories: 2400 };
    expect(estimateNutritionTargets(profile)).toBeNull();
    expect(resolveEnergyTarget(profile)).toEqual({ basis: "none", energy: null, targets: null });
    expect(manualCalorieGoal(profile)).toBeNull();
    // Stored profiles never keep a manual number under track-only.
    const cleaned = cleanProfile(profile);
    expect(cleaned.goal).toBe("track-only");
    expect(cleaned.calorieMode).toBeUndefined();
    expect(cleaned.manualCalories).toBeUndefined();
  });

  it("flags manual targets so surfaces do not call them a suggestion", () => {
    expect(estimateNutritionTargets({ calorieMode: "manual", manualCalories: 2137 })!.manual).toBe(true);
    expect(estimateNutritionTargets(BODY)!.manual).toBeUndefined();
    const manual = estimateNutritionTargets({ calorieMode: "manual", manualCalories: 2137 })!;
    mounted = mount(createElement(MacroTotals, { totals: dayTotals(), variant: "headline", suggested: manual }));
    expect(byTestId(mounted.host, "macro-suggested-energy")?.textContent).toBe("Your daily calorie goal · 2,137 kcal");
    mounted.unmount();
    mounted = mount(createElement(MacroTotals, { totals: dayTotals(), variant: "headline", suggested: estimateNutritionTargets(BODY)! }));
    expect(byTestId(mounted.host, "macro-suggested-energy")?.textContent).toContain("Suggested daily intake");
  });

  it("reaches the Diary targets the same way", () => {
    const profile: NutritionProfile = { calorieMode: "manual", manualCalories: 2137 };
    expect(selectDiaryTargets(profile).energy).toBe(2137);
    const totals = {} as Record<NutrientId, NutrientTotal>;
    for (const id of Object.keys(NUTRIENT_MAP) as NutrientId[]) {
      totals[id] = { id, label: NUTRIENT_MAP[id].label, unit: NUTRIENT_MAP[id].unit, sum: id === "energy" ? 1000 : null, complete: true };
    }
    const preview = buildDiaryNutrientPreview(totals, profile);
    expect(preview.usesPersonalizedTargets).toBe(true);
    expect(preview.targetBars[0].text).toBe("1,000 / 2,137 kcal");
  });

  it("is read by Mike's daily-target answer as the person's own goal, not an estimate", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network disabled in tests"));
    const oats = FOOD_MAP["usda-173904"]!;
    const profile: NutritionProfile = { calorieMode: "manual", manualCalories: 2137 };
    const resolution = resolveEnergyTarget(profile);
    const ctx: MikeChatContext = {
      foodNames: [oats.name],
      totals: computeTotals([{ foodId: oats.id, grams: 100, meal: "breakfast" }], (id) => FOOD_MAP[id]).totals,
      targets: resolution.targets,
      energyBasis: resolution.basis,
      lowNutrients: [],
    };
    const reply = await askMike({ prompt: "How many calories should I eat a day?", context: ctx, diet: "none", exclusions: [], timeAware: false });
    expect(reply.reply).toContain("2,137");
    expect(reply.reply).toContain("set yourself");
    expect(reply.reply).not.toContain("estimated from your profile");
    expect(reply.reply).not.toContain("medical advice");
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

function mountHook(): { api: () => NutritionProfileApi; unmount: () => void } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  let api: NutritionProfileApi | undefined;
  function Probe() { api = useNutritionProfile(); return null; }
  act(() => root.render(createElement(Probe)));
  return { api: () => api!, unmount: () => { act(() => root.unmount()); host.remove(); } };
}

describe("the shared profile hook", () => {
  it("rejects an unusable manual number instead of silently saving automatic", () => {
    const hook = mountHook();
    let message: string | null = null;
    act(() => { message = hook.api().update({ ...BODY, calorieMode: "manual", manualCalories: "20.5" }); });
    expect(message).toBe(MANUAL_CALORIES_MESSAGE);
    expect(loadProfile().profile).toEqual({});
    hook.unmount();
  });

  it("stays fixed on activity and Apple Health changes while manual, and follows them again on automatic", () => {
    saveProfile({ ...BODY, calorieMode: "manual", manualCalories: 2137 });
    const hook = mountHook();
    expect(hook.api().targets?.energy).toBe(2137);

    act(() => { hook.api().update({ ...hook.api().profile, activity: "very-active" }); });
    expect(hook.api().targets?.energy).toBe(2137);

    act(() => {
      writeStoredAppleHealthWorkoutSummary(veryActiveSummary);
      setAppleHealthActivityOverrideEnabled(true);
    });
    expect(hook.api().effectiveActivity).toBe("very-active");
    expect(hook.api().targets?.energy).toBe(2137);

    act(() => { hook.api().update({ ...hook.api().profile, calorieMode: undefined, manualCalories: undefined }); });
    expect(hook.api().targets?.energy).toBe(estimateNutritionTargets({ ...BODY, activity: "very-active" })!.energy);
    expect(loadProfile().profile.calorieMode).toBeUndefined();
    hook.unmount();
  });
});

describe("Settings: Nutrition profile editor", () => {
  const open = () => { mounted = mount(createElement(NutritionProfileEditor, { onClose: vi.fn() })); return mounted.host; };

  it("shows Automatic selected for a legacy profile and no manual input", () => {
    saveProfile({ ...BODY, goal: "cut" });
    const host = open();
    expect(byTestId(host, "ns-profile-calorie-mode-auto")?.getAttribute("aria-checked")).toBe("true");
    expect(byTestId(host, "ns-profile-calorie-mode-manual")?.getAttribute("aria-checked")).toBe("false");
    expect(byTestId(host, "ns-profile-calorie-manual-input")).toBeNull();
  });

  it("saves a whole manual number exactly with no body measurements, and reopens on it", () => {
    const host = open();
    click(host, "ns-profile-calorie-mode-manual");
    const field = input(host, "ns-profile-calorie-manual-input");
    expect(host.querySelector(`label[for="${field.id}"]`)?.textContent).toContain("kcal");
    expect(field.getAttribute("aria-describedby")).toBeTruthy();
    type(field, "2137");
    expect(byTestId(host, "nutrition-profile-preview")?.textContent).toContain("2,137 kcal per day");
    expect(byTestId(host, "nutrition-profile-preview")?.textContent).toContain("Your daily calorie goal");
    submit(host);
    expect(loadProfile().profile).toEqual({ calorieMode: "manual", manualCalories: 2137 });
    expect(resolveEnergyTarget(loadProfile().profile).basis).toBe("manual");

    mounted!.unmount();
    const reopened = open();
    expect(byTestId(reopened, "ns-profile-calorie-mode-manual")?.getAttribute("aria-checked")).toBe("true");
    expect(input(reopened, "ns-profile-calorie-manual-input").value).toBe("2137");
  });

  it("explains an invalid number inline, focuses it, and saves nothing", () => {
    saveProfile(BODY);
    const host = open();
    click(host, "ns-profile-calorie-mode-manual");
    for (const bad of ["", "abc", "20.5", "799", "6001"]) {
      type(input(host, "ns-profile-calorie-manual-input"), bad);
      submit(host);
      const error = byTestId(host, "ns-profile-calorie-manual-error");
      expect(error?.textContent, bad).toBe(MANUAL_CALORIES_MESSAGE);
      expect(error?.getAttribute("role")).toBe("alert");
      expect(input(host, "ns-profile-calorie-manual-input").getAttribute("aria-invalid")).toBe("true");
      expect(loadProfile().profile).toEqual(cleanProfile(BODY));
    }
    type(input(host, "ns-profile-calorie-manual-input"), "1900");
    expect(byTestId(host, "ns-profile-calorie-manual-error")).toBeNull();
  });

  it("switches back to automatic and removes the manual number", () => {
    saveProfile({ ...BODY, calorieMode: "manual", manualCalories: 2137 });
    const host = open();
    expect(input(host, "ns-profile-calorie-manual-input").value).toBe("2137");
    click(host, "ns-profile-calorie-mode-auto");
    submit(host);
    const stored = loadProfile().profile;
    expect(stored.calorieMode).toBeUndefined();
    expect(stored.manualCalories).toBeUndefined();
    expect(estimateNutritionTargets(stored)!.energy).toBe(estimateNutritionTargets(BODY)!.energy);
  });

  it("can still save track-only after Manual was toggled with no number typed", () => {
    saveProfile(BODY);
    const onClose = vi.fn();
    mounted = mount(createElement(NutritionProfileEditor, { onClose }));
    const host = mounted.host;
    click(host, "ns-profile-calorie-mode-manual");
    type(input(host, "ns-profile-calorie-manual-input"), "");
    click(host, "ns-profile-goal-track-only");
    submit(host);
    expect(onClose).toHaveBeenCalled();
    const stored = loadProfile().profile;
    expect(stored.goal).toBe("track-only");
    expect(stored.calorieMode).toBeUndefined();
    expect(stored.manualCalories).toBeUndefined();
  });

  it("drops a stored manual goal when the person moves to track-only", () => {
    saveProfile({ ...BODY, calorieMode: "manual", manualCalories: 2200 });
    const host = open();
    click(host, "ns-profile-goal-track-only");
    submit(host);
    const stored = loadProfile().profile;
    expect(stored).toMatchObject({ goal: "track-only" });
    expect(stored.manualCalories).toBeUndefined();
  });

  it("hides the calorie choice for track-only and keeps the profile free of a target", () => {
    saveProfile({ ...BODY, goal: "track-only" });
    const host = open();
    expect(byTestId(host, "ns-profile-calorie-field")).toBeNull();
    submit(host);
    expect(resolveEnergyTarget(loadProfile().profile).basis).toBe("none");
  });
});

describe("Onboarding: FirstMealFlow nutrition setup, goal step", () => {
  const open = (initialStep: "goal" | "weight" = "goal", onFinish = vi.fn()) => {
    mounted = mount(createElement(NutritionSetup, { initialStep, onFinish }));
    return mounted.host;
  };
  const stepOf = (host: HTMLElement) => byTestId(host, "nutrition-setup")?.getAttribute("data-step");

  it("starts on Automatic and Skip leaves the stored goal alone", () => {
    saveProfile({ ...BODY, calorieMode: "manual", manualCalories: 2137 });
    const host = open();
    expect(byTestId(host, "ns-goal-calorie-mode-manual")?.getAttribute("aria-checked")).toBe("true");
    click(host, "ns-goal-calorie-mode-auto");
    click(host, "ns-goal-skip");
    expect(loadProfile().profile.manualCalories).toBe(2137);
    expect(stepOf(host)).toBe("activity");
  });

  it("saves a manual goal with no biometrics and carries it to the activity step", () => {
    const host = open();
    expect(byTestId(host, "ns-goal-calorie-mode-auto")?.getAttribute("aria-checked")).toBe("true");
    click(host, "ns-goal-calorie-mode-manual");
    type(input(host, "ns-goal-calorie-manual-input"), "2137");
    click(host, "ns-goal-continue");
    expect(stepOf(host)).toBe("activity");
    expect(loadProfile().profile).toEqual({ calorieMode: "manual", manualCalories: 2137 });
    expect(byTestId(host, "nutrition-profile-preview")?.textContent).toContain("2,137 kcal per day");
    expect(byTestId(host, "nutrition-profile-preview")?.textContent).toContain("Your daily calorie goal");
    // Choosing an activity level afterwards never moves the manual goal.
    click(host, "ns-activity-manual");
    click(host, "ns-activity-option-very-active");
    expect(byTestId(host, "nutrition-profile-preview")?.textContent).toContain("2,137 kcal per day");
  });

  it("blocks Continue on an invalid number with an inline error and persists nothing", () => {
    const host = open();
    click(host, "ns-goal-calorie-mode-manual");
    for (const bad of ["", "12.5", "50", "9000", "abc"]) {
      type(input(host, "ns-goal-calorie-manual-input"), bad);
      click(host, "ns-goal-continue");
      expect(stepOf(host), bad).toBe("goal");
      expect(byTestId(host, "ns-goal-calorie-manual-error")?.textContent, bad).toBe(MANUAL_CALORIES_MESSAGE);
      expect(loadProfile().profile.calorieMode).toBeUndefined();
    }
  });

  it("keeps the manual goal when the person walks back, and reopen restores it; switching to automatic clears it", () => {
    const host = open();
    click(host, "ns-goal-calorie-mode-manual");
    type(input(host, "ns-goal-calorie-manual-input"), "1850");
    click(host, "ns-goal-continue");
    click(host, "ns-back");
    expect(stepOf(host)).toBe("goal");
    expect(input(host, "ns-goal-calorie-manual-input").value).toBe("1850");

    mounted!.unmount();
    const reopened = open();
    expect(input(reopened, "ns-goal-calorie-manual-input").value).toBe("1850");
    click(reopened, "ns-goal-calorie-mode-auto");
    click(reopened, "ns-goal-continue");
    expect(loadProfile().profile.calorieMode).toBeUndefined();
    expect(loadProfile().profile.manualCalories).toBeUndefined();
  });

  it("starts the manual number from the automatic estimate when one exists, and it stays exactly what was typed", () => {
    saveProfile(BODY);
    const host = open();
    click(host, "ns-goal-calorie-mode-manual");
    expect(input(host, "ns-goal-calorie-manual-input").value).toBe(String(estimateNutritionTargets(BODY)!.energy));
    type(input(host, "ns-goal-calorie-manual-input"), "2111");
    click(host, "ns-goal-continue");
    expect(loadProfile().profile).toMatchObject({ ...BODY, calorieMode: "manual", manualCalories: 2111 });
    expect(estimateNutritionTargets(loadProfile().profile)!.energy).toBe(2111);
  });

  it("hides the calorie choice for track-only and stores no manual number under it", () => {
    const host = open();
    click(host, "ns-goal-calorie-mode-manual");
    type(input(host, "ns-goal-calorie-manual-input"), "2137");
    click(host, "ns-goal-track-only");
    expect(byTestId(host, "ns-goal-calorie-field")).toBeNull();
    click(host, "ns-goal-continue");
    expect(stepOf(host)).toBe("activity");
    const stored = loadProfile().profile;
    expect(stored.goal).toBe("track-only");
    expect(stored.calorieMode).toBeUndefined();
    expect(stored.manualCalories).toBeUndefined();
  });

  it("Skip on the goal step leaves the stored goal and calories untouched through to the end", () => {
    saveProfile({ ...BODY, calorieMode: "manual", manualCalories: 1900 });
    const host = open();
    click(host, "ns-goal-cut");
    click(host, "ns-goal-calorie-mode-auto");
    click(host, "ns-goal-skip");
    click(host, "ns-activity-manual");
    click(host, "ns-activity-option-light");
    const next = byTestId(host, "ns-activity-continue");
    expect(next).not.toBeNull();
    click(host, "ns-activity-continue");
    expect(stepOf(host)).toBe("exclusions");
    const stored = loadProfile().profile;
    expect(stored.goal).toBeUndefined();
    expect(stored).toMatchObject({ calorieMode: "manual", manualCalories: 1900 });
  });

  it("a manual goal chosen at the goal step survives the weight step on the way", () => {
    saveProfile({ ...BODY, calorieMode: "manual", manualCalories: 2137 });
    const host = open("weight");
    click(host, "ns-weight-continue");
    expect(loadProfile().profile.manualCalories).toBe(2137);
  });
});
