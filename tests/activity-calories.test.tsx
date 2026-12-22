/* Calorie recommendations by activity level: the pure function must equal the
 * estimator for every level, and the Daily targets card must let the person
 * pick a level, leave a manual goal for the recommendation with Undo, see the
 * Apple Health case, and add missing body details. */
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DailyTargetsScreen } from "../src/components/nutrition-setup/DailyTargetsScreen";
import { YouScreen } from "../src/components/more/YouScreen";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { loadProfile, saveProfile, type NutritionProfile } from "../src/lib/nutrientReference";
import {
  ACTIVITY_OPTIONS,
  calorieFloorFor,
  estimateNutritionTargets,
  recommendedCaloriesByActivity,
  type ActivityLevel,
} from "../src/lib/nutritionTargets";
import {
  deriveActivityFromWorkouts,
  setAppleHealthActivityOverrideEnabled,
  writeStoredAppleHealthWorkoutSummary,
  type AppleHealthWorkoutSummary,
} from "../src/lib/appleHealth";
import { groupThousands } from "../src/lib/format";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BODY: NutritionProfile = { sex: "male", age: 30, heightCm: 175, weightKg: 70, activity: "sedentary" };

const veryActiveSummary: AppleHealthWorkoutSummary = {
  status: "ready", days: 14, workoutCount: 1, totalMinutes: 15,
  workoutsPerWeek: 0.5, avgDailyActiveKcal: 800, lastWorkoutIso: "2026-11-25T14:00:00Z",
};

let mounted: { root: Root; host: HTMLElement } | undefined;
function mount(node: ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(createElement(UndoToastProvider, null, createElement(AuthProvider, null, createElement(AppStateProvider, null, node)))));
  mounted = { root, host };
  return host;
}

const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const click = (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  act(() => (el as HTMLElement).click());
};

function screen(props: Partial<{ onClose: () => void; onOpenGoals: () => void }> = {}) {
  return mount(createElement(DailyTargetsScreen, {
    onClose: props.onClose ?? (() => undefined),
    onOpenGoals: props.onOpenGoals ?? (() => undefined),
  }));
}

beforeEach(() => {
  window.localStorage.clear();
  saveProfile(BODY);
});

afterEach(() => {
  vi.restoreAllMocks();
  setAppleHealthActivityOverrideEnabled(false);
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.host.remove();
    mounted = undefined;
  }
  document.body.innerHTML = "";
  window.localStorage.clear();
});

describe("recommendedCaloriesByActivity", () => {
  it("equals the estimator for every activity level, same goal and pace", () => {
    const profile: NutritionProfile = { ...BODY, goal: "cut", goalPaceKgPerWeek: 0.45 };
    const recommended = recommendedCaloriesByActivity(profile);
    expect(recommended).not.toBeNull();
    for (const option of ACTIVITY_OPTIONS) {
      const expected = estimateNutritionTargets({ ...profile, activity: option.id })!.energy;
      expect(recommended![option.id]).toBe(expected);
    }
  });

  it("ignores a manual calorie goal", () => {
    const manual: NutritionProfile = { ...BODY, calorieMode: "manual", manualCalories: 2750 };
    const recommended = recommendedCaloriesByActivity(manual)!;
    expect(recommended).not.toBeNull();
    // The recommendation is the automatic estimate, not the person's 2,750.
    for (const option of ACTIVITY_OPTIONS) {
      const expected = estimateNutritionTargets({ ...BODY, activity: option.id })!.energy;
      expect(recommended[option.id]).toBe(expected);
      expect(recommended[option.id]).not.toBe(2750);
    }
    // And the levels still differ from each other.
    expect(recommended.sedentary).not.toBe(recommended["very-active"]);
  });

  it("is null when body details are missing or the goal is track-only", () => {
    expect(recommendedCaloriesByActivity({ activity: "sedentary" })).toBeNull();
    expect(recommendedCaloriesByActivity({ ...BODY, age: undefined })).toBeNull();
    expect(recommendedCaloriesByActivity({ ...BODY, heightCm: undefined })).toBeNull();
    expect(recommendedCaloriesByActivity({ ...BODY, weightKg: undefined })).toBeNull();
    expect(recommendedCaloriesByActivity({ ...BODY, goal: "track-only" })).toBeNull();
  });

  it("never falls under the published floors and rises with activity", () => {
    const small: NutritionProfile = { sex: "female", age: 80, heightCm: 150, weightKg: 40, goal: "cut", goalPaceKgPerWeek: 1 };
    const recommended = recommendedCaloriesByActivity(small)!;
    const floor = calorieFloorFor("female");
    for (const option of ACTIVITY_OPTIONS) {
      expect(recommended[option.id]).toBeGreaterThanOrEqual(floor);
    }
    const levels = ACTIVITY_OPTIONS.map((option) => recommended[option.id]);
    for (let i = 1; i < levels.length; i++) {
      expect(levels[i]).toBeGreaterThanOrEqual(levels[i - 1]);
    }
  });
});

describe("Daily targets: the recommendation card", () => {
  it("lists every level with its kcal and checks the level in effect", () => {
    screen();
    const card = q("dt-reco");
    expect(card).toBeTruthy();
    const recommended = recommendedCaloriesByActivity(BODY)!;
    for (const option of ACTIVITY_OPTIONS) {
      const row = q(`dt-reco-${option.id}`)!;
      expect(row.textContent).toContain(`${groupThousands(recommended[option.id])} kcal`);
      expect(row.getAttribute("aria-checked")).toBe(String(option.id === "sedentary"));
    }
    expect(q("dt-reco-use")).toBeNull(); // automatic goal: no Use button
  });

  it("choosing a level updates the profile activity with a manual source", () => {
    screen();
    click(q("dt-reco-moderate"));
    const stored = loadProfile().profile;
    expect(stored.activity).toBe("moderate");
    expect(stored.activitySource).toBe("manual");
    expect(q("dt-reco-moderate")!.getAttribute("aria-checked")).toBe("true");
    expect(q("dt-reco-sedentary")!.getAttribute("aria-checked")).toBe("false");
  });

  it("shows what is missing with a button to add the details", () => {
    saveProfile({ activity: "sedentary" });
    const onOpenGoals = vi.fn();
    screen({ onOpenGoals });
    const missing = q("dt-reco-missing");
    expect(missing).toBeTruthy();
    expect(missing!.textContent).toContain("age");
    expect(missing!.textContent).toContain("height");
    expect(missing!.textContent).toContain("weight");
    expect(q("dt-reco")).toBeNull();
    click(q("dt-reco-add"));
    expect(onOpenGoals).toHaveBeenCalled();
  });

  it("shows no card for a track-only goal", () => {
    saveProfile({ ...BODY, goal: "track-only" });
    screen();
    expect(q("dt-reco")).toBeNull();
    expect(q("dt-reco-missing")).toBeNull();
  });

  it("lets a manual goal return to the recommended kcal with Undo", () => {
    saveProfile({ ...BODY, calorieMode: "manual", manualCalories: 2000 });
    screen();
    const recommended = recommendedCaloriesByActivity({ ...BODY, calorieMode: "manual", manualCalories: 2000 })!;
    const useButton = q("dt-reco-use")!;
    expect(useButton.textContent).toContain(`Use ${groupThousands(recommended.sedentary)} kcal`);
    click(useButton);
    // Back to automatic: the manual number is gone and the estimate applies.
    const stored = loadProfile().profile;
    expect(stored.calorieMode).toBeUndefined();
    expect(stored.manualCalories).toBeUndefined();
    expect(q("dt-calorie-goal")!.textContent).toContain(`${groupThousands(recommended.sedentary)} kcal`);
    expect(q("dt-reco-use")).toBeNull();
    // Undo restores the manual goal.
    expect(q("undo-toast")).toBeTruthy();
    click(q("undo-toast-action"));
    const restored = loadProfile().profile;
    expect(restored.calorieMode).toBe("manual");
    expect(restored.manualCalories).toBe(2000);
  });

  it("says when Apple Health decides the activity and does not let a tap change it silently", () => {
    writeStoredAppleHealthWorkoutSummary(veryActiveSummary);
    setAppleHealthActivityOverrideEnabled(true);
    screen();
    const derived = deriveActivityFromWorkouts(veryActiveSummary)!;
    expect(derived).toBeTruthy();
    expect(q("dt-reco-health")!.textContent).toContain("Apple Health sets your activity level.");
    // The level in effect is the derived one, and the rows say they are disabled.
    expect(q(`dt-reco-${derived}`)!.getAttribute("aria-checked")).toBe("true");
    expect(q("dt-reco-sedentary")!.getAttribute("aria-disabled")).toBe("true");
    // A tap shows the explanation instead of silently doing nothing.
    click(q("dt-reco-sedentary"));
    expect(loadProfile().profile.activity).toBe("sedentary"); // the stored manual choice is untouched
    expect(q(`dt-reco-${derived}`)!.getAttribute("aria-checked")).toBe("true");
  });
});

describe("You: the Activity sheet shows each level's kcal", () => {
  it("adds the estimated kcal as the option detail", () => {
    mount(createElement(YouScreen, { onBack: () => undefined, onOpenDailyTargets: () => undefined }));
    click(q("you-activity-row"));
    expect(q("you-activity-sheet")).toBeTruthy();
    const recommended = recommendedCaloriesByActivity(BODY)!;
    for (const option of ACTIVITY_OPTIONS) {
      const row = q(`mo-choice-${option.id}`)!;
      expect(row.textContent).toContain(`${groupThousands(recommended[option.id])} kcal`);
    }
  });

  it("omits the detail when the body details cannot produce an estimate", () => {
    saveProfile({ activity: "sedentary" });
    mount(createElement(YouScreen, { onBack: () => undefined, onOpenDailyTargets: () => undefined }));
    click(q("you-activity-row"));
    expect(q("you-activity-sheet")).toBeTruthy();
    expect(q("mo-choice-sedentary")!.textContent).not.toContain("kcal");
  });
});
