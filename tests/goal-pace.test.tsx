import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { NutritionSetup } from "../src/components/nutrition-setup/NutritionSetup";
import { GoalPacePanel } from "../src/components/nutrition-setup/GoalPacePanel";
import {
  estimateNutritionTargets,
  goalPaceBand,
  estimateGoalTimeline,
  GOAL_PACE_MIN_KG,
  GOAL_PACE_MAX_KG,
  GOAL_PACE_STEP_KG,
} from "../src/lib/nutritionTargets";
import {
  cleanProfile,
  loadProfile,
  saveProfile,
  type NutritionProfile,
} from "../src/lib/nutrientReference";
import { saveUnitSystem } from "../src/components/nutrition-setup/units";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(node: ReactNode): { host: HTMLElement; unmount: () => void } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => root.render(node));
  return { host, unmount: () => { act(() => root.unmount()); host.remove(); } };
}

function withProviders(node: ReactNode) {
  return createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(ReminderProvider, null, node)));
}

function setInputValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
  act(() => { setter.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); });
}

let mounted: ReturnType<typeof mount> | null = null;

beforeEach(() => { window.localStorage.clear(); document.body.innerHTML = ""; });
afterEach(() => { mounted?.unmount(); mounted = null; });

describe("goalPaceBand", () => {
  it("classifies cut paces", () => {
    expect(goalPaceBand("cut", 0.15)).toBe("gentle");
    expect(goalPaceBand("cut", 0.25)).toBe("recommended");
    expect(goalPaceBand("cut", 0.45)).toBe("recommended");
    expect(goalPaceBand("cut", 0.65)).toBe("recommended");
    expect(goalPaceBand("cut", 0.8)).toBe("ambitious");
  });
  it("classifies gain paces", () => {
    expect(goalPaceBand("gain", 0.1)).toBe("gentle");
    expect(goalPaceBand("gain", 0.15)).toBe("recommended");
    expect(goalPaceBand("gain", 0.25)).toBe("recommended");
    expect(goalPaceBand("gain", 0.4)).toBe("recommended");
    expect(goalPaceBand("gain", 0.5)).toBe("ambitious");
  });
});

describe("estimateGoalTimeline", () => {
  it("computes weeks, targetDate, formattedDate", () => {
    const from = new Date(2026, 5, 1);
    const res = estimateGoalTimeline(4.5, 0.45, from);
    expect(res.weeks).toBe(10);
    const expected = new Date(from.getTime());
    expected.setDate(expected.getDate() + 10 * 7);
    expect(res.targetDate.getTime()).toBe(expected.getTime());
    expect(res.formattedDate).toBe(new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(expected));
  });
});

describe("estimateNutritionTargets pace-aware", () => {
  const base: NutritionProfile = { sex: "male", age: 35, heightCm: 180, weightKg: 80, activity: "moderate" };
  it("identical when goalPaceKgPerWeek omitted", () => {
    const a = estimateNutritionTargets({ ...base, goal: "cut", goalDeltaKg: -4.5 });
    const b = estimateNutritionTargets({ ...base, goal: "cut" });
    expect(b).toEqual(a);
    const m = estimateNutritionTargets(base);
    expect(estimateNutritionTargets({ ...base, goal: "maintain" })).toEqual(m);
    const g = estimateNutritionTargets({ ...base, goal: "gain", goalDeltaKg: 4.5 });
    expect(estimateNutritionTargets({ ...base, goal: "gain" })).toEqual(g);
  });
  it("pace-aware cut applies floor", () => {
    const t = estimateNutritionTargets({ ...base, goal: "cut", goalPaceKgPerWeek: 1.0 })!;
    const paceKcal = Math.round((1.0 * 7700) / 7);
    const maint = 2700;
    const expected = Math.max(Math.round((maint - paceKcal) / 50) * 50, 1500);
    expect(t.energy).toBe(expected);
  });
  it("pace-aware gain caps surplus", () => {
    const t = estimateNutritionTargets({ ...base, goal: "gain", goalPaceKgPerWeek: 1.0 })!;
    const paceKcal = Math.round((1.0 * 7700) / 7);
    const surplus = Math.min(600, Math.max(150, paceKcal));
    const maint = 2700;
    const expected = Math.round((maint + surplus) / 50) * 50;
    expect(t.energy).toBe(expected);
  });
  it("honest null when incomplete", () => {
    expect(estimateNutritionTargets({ goal: "cut", goalPaceKgPerWeek: 0.45 })).toBeNull();
  });
});

describe("cleanProfile clamping goalPaceKgPerWeek", () => {
  it("clamps and rounds", () => {
    expect(cleanProfile({ goalPaceKgPerWeek: 2.0 }).goalPaceKgPerWeek).toBe(1.0);
    expect(cleanProfile({ goalPaceKgPerWeek: 0.01 }).goalPaceKgPerWeek).toBe(0.15);
    expect(cleanProfile({ goalPaceKgPerWeek: 0.456 }).goalPaceKgPerWeek).toBe(0.46);
  });
});

describe("GoalPacePanel rendering", () => {
  it("renders orb, weekly, date, slider interaction updates badge", () => {
    const onPaceChange = vi.fn();
    mounted = mount(createElement(GoalPacePanel, {
      goal: "cut", units: "metric", magnitudeKg: 4.5, paceKgPerWeek: 0.45,
      onPaceChange, calories: 2300, sex: "male",
    }));
    expect(mounted.host.querySelector('[data-testid="ns-goal-pace-calories"]')?.textContent).toContain("2,300");
    expect(mounted.host.querySelector('[data-testid="ns-goal-pace-weekly"]')?.textContent).toBe("−0.45 kg");
    expect(mounted.host.querySelector('[data-testid="ns-goal-pace-date"]')).not.toBeNull();
    expect(mounted.host.querySelector('[data-testid="ns-goal-pace-badge"]')?.textContent).toBe("Recommended rate");

    // honest dash when calories null + live pace-delta cue
    expect(mounted.host.querySelector('[data-testid="ns-goal-pace-delta"]')).toBeNull();
    mounted.unmount();
    mounted = mount(createElement(GoalPacePanel, {
      goal: "cut", units: "metric", magnitudeKg: 4.5, paceKgPerWeek: 0.45,
      onPaceChange, calories: null,
    }));
    expect(mounted.host.querySelector('[data-testid="ns-goal-pace-calories"]')?.textContent).toBe("—");
    expect(mounted.host.textContent).toContain("Set details for calories");
    expect(mounted.host.querySelector('[data-testid="ns-goal-pace-delta"]')?.textContent).toBe(
      "Daily pace adjustment: −495 kcal/day",
    );

    // disclosures + aria-controls match (cut)
    const howBtn = mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-goal-pace-how"]')!;
    expect(howBtn.getAttribute("aria-expanded")).toBe("false");
    act(() => howBtn.click());
    expect(howBtn.getAttribute("aria-expanded")).toBe("true");
    const advBtn = mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-goal-pace-advanced"]')!;
    expect(advBtn.getAttribute("aria-controls")).toBe("ns-goal-pace-advanced-body");
    act(() => advBtn.click());
    expect(mounted.host.querySelector("#ns-goal-pace-advanced-body")).not.toBeNull();
    expect(mounted.host.textContent).toContain("Protein 25% · Carbs 45% · Fat 30%");

    // pace-delta updates with pace and goal
    mounted.unmount();
    mounted = mount(createElement(GoalPacePanel, {
      goal: "gain", units: "metric", magnitudeKg: 4.5, paceKgPerWeek: 0.3,
      onPaceChange, calories: null,
    }));
    expect(mounted.host.querySelector('[data-testid="ns-goal-pace-delta"]')?.textContent).toBe(
      "Daily pace adjustment: +330 kcal/day",
    );

    // slider interaction + Gentle pace + boundary positioning at 0.15
    mounted.unmount();
    mounted = mount(createElement(GoalPacePanel, {
      goal: "cut", units: "metric", magnitudeKg: 4.5, paceKgPerWeek: 0.15,
      onPaceChange, calories: 2500,
    }));
    const gentleBadge = mounted.host.querySelector<HTMLElement>('[data-testid="ns-goal-pace-badge"]')!;
    expect(gentleBadge.textContent).toBe("Gentle pace");
    expect(gentleBadge.style.left).toBe("0%");
    expect(gentleBadge.style.transform).toBe("translateX(-0%)");
    const slider = mounted.host.querySelector<HTMLInputElement>('[data-testid="ns-goal-pace-slider"]')!;
    setInputValue(slider, "0.9");
    expect(onPaceChange).toHaveBeenCalledWith(0.9);

    // Ambitious pace badge state + boundary positioning at 1.0
    mounted.unmount();
    mounted = mount(createElement(GoalPacePanel, {
      goal: "cut", units: "metric", magnitudeKg: 4.5, paceKgPerWeek: 1.0,
      onPaceChange, calories: 1900,
    }));
    const ambitiousBadge = mounted.host.querySelector<HTMLElement>('[data-testid="ns-goal-pace-badge"]')!;
    expect(ambitiousBadge.textContent).toBe("Ambitious pace");
    expect(ambitiousBadge.style.left).toBe("100%");
    expect(ambitiousBadge.style.transform).toBe("translateX(-100%)");

    // gain mode
    mounted.unmount();
    // The cut-mode step above opened "Advanced settings", and that is now remembered
    // across remounts. Forget it so this step starts from a fresh, closed panel.
    window.localStorage.clear();
    mounted = mount(createElement(GoalPacePanel, {
      goal: "gain", units: "metric", magnitudeKg: 4.5, paceKgPerWeek: 0.25,
      onPaceChange, calories: 2950,
    }));
    expect(mounted.host.querySelector(".ns-pace-prompt")?.textContent).toContain("gain 4.5 kg");
    expect(mounted.host.querySelector('[data-testid="ns-goal-pace-weekly"]')?.textContent).toBe("+0.25 kg");
    expect(mounted.host.querySelector('[data-testid="ns-goal-pace-badge"]')?.textContent).toBe("Recommended rate");
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-goal-pace-advanced"]')!.click());
    expect(mounted.host.textContent).toContain("Protein 25% · Carbs 50% · Fat 25%");
  });
});

describe("NutritionSetup goal step renders GoalPacePanel", () => {
  it("renders panel on cut and persists goalPaceKgPerWeek on continue", () => {
    saveUnitSystem("metric");
    const onFinish = vi.fn();
    mounted = mount(withProviders(createElement(NutritionSetup, { onFinish })));
    const ageInput = mounted.host.querySelector<HTMLInputElement>('input[data-testid="ns-age-input"]')!;
    setInputValue(ageInput, "32");
    const femaleBtn = Array.from(mounted.host.querySelectorAll<HTMLButtonElement>('[role="radio"]')).find((b) => b.textContent?.trim() === "Female")!;
    act(() => femaleBtn.click());
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-about-continue"]')!.click());
    // height skip
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-height-skip"]')!.click());
    // weight skip
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-weight-skip"]')!.click());
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-goal-cut"]')!.click());
    expect(mounted.host.querySelector('[data-testid="ns-goal-pace-panel"]')).not.toBeNull();
    expect(mounted.host.querySelector('[data-testid="ns-goal-wheel"]')).not.toBeNull();
    // change slider
    const slider = mounted.host.querySelector<HTMLInputElement>('[data-testid="ns-goal-pace-slider"]')!;
    act(() => { const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!; s.call(slider, "0.3"); slider.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => mounted!.host.querySelector<HTMLButtonElement>('[data-testid="ns-goal-continue"]')!.click());
    const saved = loadProfile().profile;
    expect(saved.goal).toBe("cut");
    expect(saved.goalPaceKgPerWeek).toBe(0.3);
  });
});
