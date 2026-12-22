import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { TrainingProvider } from "../src/components/train/TrainingContext";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import { DEFAULT_INCREMENTS } from "../src/lib/coach/rules";
import { formatHeight, formatWeight } from "../src/components/nutrition-setup/units";
import { NutritionSetup } from "../src/components/nutrition-setup/NutritionSetup";
import { AgeWheel, WHEEL_ROW_PX } from "../src/components/nutrition-setup/AgeWheel";
import { GenderSwitch } from "../src/components/nutrition-setup/GenderSwitch";
import { BodyRuler, RULER_TICK_PX } from "../src/components/nutrition-setup/BodyRuler";
import { GoalCardsV3 } from "../src/components/nutrition-setup/GoalCardsV3";
import { ActivitySlider } from "../src/components/nutrition-setup/ActivitySlider";
import { TargetsProgress } from "../src/components/nutrition-setup/TargetsProgress";
import { BuildingYourDay, BUILD_MS, BUILD_REDUCED_MS } from "../src/components/firstmeal/BuildingYourDay";
import { FirstMealTargetsReveal } from "../src/components/firstmeal/FirstMealTargetsReveal";
import {
  recommendedPercents,
  setGrams,
  setPercent,
  toPercentSplit,
  type PercentSplit,
} from "../src/components/nutrition-setup/macroSplitEdit";
import { cleanProfile, loadProfile, saveProfile } from "../src/lib/nutrientReference";
import { customMacroSplit, estimateNutritionTargets, macroGrams } from "../src/lib/nutritionTargets";
import { isAppleHealthActivityOverrideEnabled, isAppleHealthEnabled, writeStoredAppleHealthWorkoutSummary } from "../src/lib/appleHealth";
import * as haptics from "../src/lib/haptics";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { host: HTMLElement; unmount: () => void } | undefined;

function mount(node: ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => root.render(node));
  mounted = { host, unmount: () => { act(() => root.unmount()); host.remove(); } };
  return mounted;
}

function withProviders(node: ReactNode) {
  return createElement(AuthProvider, null, createElement(AppStateProvider, null, node));
}

function byTestId(host: HTMLElement, id: string): HTMLElement | null {
  return host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
}

function click(host: HTMLElement, id: string): void {
  const node = byTestId(host, id);
  expect(node, `missing ${id}`).not.toBeNull();
  act(() => node!.click());
}

function reduceMotion(): void {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: query.includes("prefers-reduced-motion"),
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
  );
}

function scrollTo(el: HTMLElement, axis: "top" | "left", value: number): void {
  act(() => {
    if (axis === "top") el.scrollTop = value;
    else el.scrollLeft = value;
    el.dispatchEvent(new Event("scroll", { bubbles: true }));
  });
}

let hapticSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  window.localStorage.clear();
  hapticSpy = vi.spyOn(haptics, "haptic").mockImplementation(() => undefined);
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  window.localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("macro split editing (pure)", () => {
  const maintain = recommendedPercents("maintain");

  it("turns a fractional split into whole percents that always add up to 100", () => {
    expect(maintain).toEqual({ protein: 20, carbohydrates: 50, totalFat: 30 });
    const odd = toPercentSplit({ protein: 0.333, carbohydrates: 0.333, totalFat: 0.334 });
    expect(odd.protein + odd.carbohydrates + odd.totalFat).toBe(100);
  });

  it("editing a percent rebalances the other two in proportion and keeps 100%", () => {
    const next = setPercent(maintain, "protein", 30); // others held 50/30, share 70
    expect(next.protein).toBe(30);
    expect(next.protein + next.carbohydrates + next.totalFat).toBe(100);
    expect(next.carbohydrates).toBe(44); // 50/80 of 70, rounded
    expect(next.totalFat).toBe(26);
  });

  it("keeps every macro at 5% or more and at most 90%", () => {
    const low = setPercent(maintain, "protein", 0);
    expect(low.protein).toBe(5);
    const high = setPercent(maintain, "carbohydrates", 99);
    expect(high.carbohydrates).toBe(90);
    expect(high.protein).toBeGreaterThanOrEqual(5);
    expect(high.totalFat).toBeGreaterThanOrEqual(5);
    expect(high.protein + high.carbohydrates + high.totalFat).toBe(100);
  });

  it("editing grams keeps the grams typed and rebalances the others (4/4/9 kcal per g)", () => {
    const own = { protein: 0.2, carbohydrates: 0.5, totalFat: 0.3 };
    // 2,000 kcal: 150 g of protein = 600 kcal = 30%.
    const next = setGrams(own, "protein", 150, 2000);
    expect(next.protein).toBeCloseTo(0.3, 9);
    expect(macroGrams(2000, next)).toEqual({ protein: 150, carbohydrates: 215, totalFat: 60 });
    // 100 g of fat = 900 kcal = 45% of 2,000.
    expect(setGrams(own, "totalFat", 100, 2000).totalFat).toBeCloseTo(0.45, 9);
  });
});

describe("a custom macro split on the profile", () => {
  const body = { age: 30, sex: "male" as const, heightCm: 180, weightKg: 80, activity: "moderate" as const };

  it("only accepts a complete, usable split", () => {
    expect(customMacroSplit({ protein: 0.3, carbohydrates: 0.4, totalFat: 0.3 })).not.toBeNull();
    expect(customMacroSplit({ protein: 0.3, carbohydrates: 0.4 })).toBeNull();
    expect(customMacroSplit({ protein: 0.5, carbohydrates: 0.4, totalFat: 0.3 })).toBeNull(); // adds to 120%
    expect(customMacroSplit({ protein: 0.02, carbohydrates: 0.58, totalFat: 0.4 })).toBeNull(); // under 5%
    expect(customMacroSplit("nope")).toBeNull();
  });

  it("is stored, cleaned and read by the targets (Today and My Goals read the same estimate)", () => {
    const base = estimateNutritionTargets(body)!;
    expect(Math.abs(base.protein - (base.energy * 0.2) / 4)).toBeLessThanOrEqual(0.5);

    const message = saveProfile({ ...body, macroSplit: { protein: 0.3, carbohydrates: 0.4, totalFat: 0.3 } });
    expect(message).toBeNull();
    const stored = loadProfile().profile;
    expect(stored.macroSplit?.protein).toBeCloseTo(0.3);
    const next = estimateNutritionTargets(stored)!;
    expect(next.energy).toBe(base.energy); // calories do not move
    expect(next).toEqual({ energy: next.energy, ...macroGrams(next.energy, { protein: 0.3, carbohydrates: 0.4, totalFat: 0.3 }) });
    expect(4 * next.protein + 4 * next.carbohydrates + 9 * next.totalFat).toBe(next.energy);
  });

  it("applies to a manual calorie goal too, and drops an unusable split", () => {
    const manual = { calorieMode: "manual" as const, manualCalories: 2000, macroSplit: { protein: 0.25, carbohydrates: 0.5, totalFat: 0.25 } };
    expect(estimateNutritionTargets(cleanProfile({ ...body, ...manual }))!.protein).toBeCloseTo(125);
    expect(cleanProfile({ ...body, macroSplit: { protein: 0.9, carbohydrates: 0.9, totalFat: 0.9 } }).macroSplit).toBeUndefined();
    expect(cleanProfile({ ...body, goal: "track-only", macroSplit: { protein: 0.3, carbohydrates: 0.4, totalFat: 0.3 } }).macroSplit).toBeUndefined();
  });
});

describe("AgeWheel", () => {
  it("is a spinbutton that ticks once per row and reports the year in the middle", () => {
    const onChange = vi.fn();
    const { host } = mount(createElement(AgeWheel, { value: 30, min: 18, max: 100, onChange }));
    const wheel = byTestId(host, "ns-age-wheel")!;
    expect(wheel.getAttribute("role")).toBe("spinbutton");
    expect(wheel.getAttribute("aria-valuenow")).toBe("30");

    scrollTo(wheel, "top", (34 - 18) * WHEEL_ROW_PX);
    expect(onChange).toHaveBeenLastCalledWith(34);
    expect(hapticSpy).toHaveBeenCalledWith("selection");
    // The centre row reads bold, the ones beside it fade.
    const rows = Array.from(wheel.querySelectorAll<HTMLElement>(".tv3-wheel-row"));
    expect(rows[34 - 18].dataset.distance).toBe("0");
    expect(rows[35 - 18].dataset.distance).toBe("1");
    expect(rows[38 - 18].dataset.distance).toBe("2");
  });

  it("answers the arrow keys", () => {
    const onChange = vi.fn();
    const { host } = mount(createElement(AgeWheel, { value: 30, min: 18, max: 100, onChange }));
    const wheel = byTestId(host, "ns-age-wheel")!;
    act(() => {
      wheel.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith(31);
  });
});

describe("GenderSwitch", () => {
  it("is a radiogroup of three positions and gives a light tap on each change", () => {
    const onChange = vi.fn();
    const { host } = mount(createElement(GenderSwitch, { value: "female", onChange }));
    const group = byTestId(host, "ns-gender-switch")!;
    expect(group.getAttribute("role")).toBe("radiogroup");
    const radios = Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]'));
    expect(radios.map((r) => r.textContent)).toEqual(["Female", "Male", "Other"]);
    expect(radios.map((r) => r.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);

    click(host, "ns-gender-male");
    expect(onChange).toHaveBeenLastCalledWith("male");
    expect(hapticSpy).toHaveBeenCalledWith("light");
    click(host, "ns-gender-none");
    expect(onChange).toHaveBeenLastCalledWith("");
    // The position it is already on is not a change: no callback, no tap.
    hapticSpy.mockClear();
    onChange.mockClear();
    click(host, "ns-gender-female");
    expect(onChange).not.toHaveBeenCalled();
    expect(hapticSpy).not.toHaveBeenCalled();
  });

  it("puts the knob under the chosen position", () => {
    const { host } = mount(createElement(GenderSwitch, { value: "male", onChange: vi.fn() }));
    expect(host.querySelector<HTMLElement>(".tv3-switch-knob")?.style.transform).toBe("translateX(100%)");
  });
});

describe("BodyRuler", () => {
  it("ticks on every step and taps harder on the major ones", () => {
    const onChange = vi.fn();
    const { host } = mount(
      createElement(BodyRuler, {
        min: 48, max: 94, step: 1, value: 66, isMajor: (v: number) => v % 12 === 0,
        onChange, label: "Height", valueText: "5 feet 6 inches", testId: "r",
      }),
    );
    const ruler = host.querySelector<HTMLElement>('[role="slider"]')!;
    expect(ruler.getAttribute("aria-valuenow")).toBe("66");
    expect(ruler.querySelectorAll(".tv3-ruler-tick")).toHaveLength(47);
    expect(ruler.querySelectorAll('.tv3-ruler-tick[data-major="true"]')).toHaveLength(4); // 48, 60, 72, 84

    hapticSpy.mockClear();
    scrollTo(ruler, "left", (67 - 48) * RULER_TICK_PX);
    expect(onChange).toHaveBeenLastCalledWith(67);
    expect(hapticSpy).toHaveBeenLastCalledWith("selection");
    scrollTo(ruler, "left", (72 - 48) * RULER_TICK_PX);
    expect(onChange).toHaveBeenLastCalledWith(72);
    expect(hapticSpy).toHaveBeenLastCalledWith("light");
  });

  it("steps by half a kilogram for the metric weight ruler", () => {
    const onChange = vi.fn();
    const { host } = mount(
      createElement(BodyRuler, {
        min: 30, max: 230, step: 0.5, value: 63.5, isMajor: (v: number) => v % 5 === 0,
        onChange, label: "Weight", valueText: "63.5 kilograms",
      }),
    );
    const ruler = host.querySelector<HTMLElement>('[role="slider"]')!;
    expect(ruler.querySelectorAll(".tv3-ruler-tick")).toHaveLength(401);
    scrollTo(ruler, "left", Math.round((64 - 30) / 0.5) * RULER_TICK_PX);
    expect(onChange).toHaveBeenLastCalledWith(64);
  });
});

describe("GoalCardsV3", () => {
  it("shows four cards, marks the chosen one and taps lightly on a choice", () => {
    const onChange = vi.fn();
    const { host } = mount(createElement(GoalCardsV3, { value: "maintain", onChange }));
    const cards = Array.from(host.querySelectorAll<HTMLElement>('[role="radio"]'));
    expect(cards.map((c) => c.querySelector(".tv3-goal-label")?.textContent)).toEqual([
      "Lose weight", "Maintain", "Gain", "Just track",
    ]);
    expect(byTestId(host, "ns-goal-maintain")?.getAttribute("aria-checked")).toBe("true");
    expect(byTestId(host, "ns-goal-maintain")?.dataset.selected).toBe("true");
    expect(byTestId(host, "ns-goal-gain")?.dataset.dimmed).toBe("true");
    // The trend line is white; no calorie-mode UI lives here.
    expect(host.querySelectorAll(".tv3-goal-trend")).toHaveLength(4);
    expect(host.textContent).not.toMatch(/Automatic|Manual/);

    click(host, "ns-goal-gain");
    expect(onChange).toHaveBeenCalledWith("gain");
    expect(hapticSpy).toHaveBeenCalledWith("light");
  });
});

describe("ActivitySlider", () => {
  it("describes the level under the thumb and ticks per notch", () => {
    const onChange = vi.fn();
    const { host } = mount(createElement(ActivitySlider, { value: "moderate", onChange }));
    const slider = byTestId(host, "ns-activity-track")!;
    expect(slider.getAttribute("role")).toBe("slider");
    expect(byTestId(host, "ns-activity-speech")?.textContent).toContain("Moderately active");
    expect(byTestId(host, "ns-activity-speech")?.textContent).toContain("jogging, cycling, or lifting 3–5 days a week");
    expect(host.querySelectorAll(".tv3-act-notch")).toHaveLength(4);

    click(host, "ns-activity-option-sedentary");
    expect(onChange).toHaveBeenLastCalledWith("sedentary");
    expect(hapticSpy).toHaveBeenCalledWith("selection");
  });

  it("answers the arrow keys", () => {
    const onChange = vi.fn();
    const { host } = mount(createElement(ActivitySlider, { value: "light", onChange }));
    act(() => {
      byTestId(host, "ns-activity-track")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith("moderate");
  });
});

describe("TargetsProgress", () => {
  it("is chapter 3 of the one four-part onboarding bar, and still says N of 4", () => {
    const { host } = mount(createElement(TargetsProgress, { step: 3, total: 4 }));
    const bar = byTestId(host, "ns-progress")!;
    expect(bar.getAttribute("aria-valuetext")).toBe("3 of 4");
    expect(bar.textContent).toBe("3 of 4");
    const fills = Array.from(bar.querySelectorAll<HTMLElement>(".onb-fill")).map((f) => f.style.transform);
    // Two chapters done, the third three quarters in, the fourth not started: always four segments.
    expect(fills).toEqual(["scaleX(1)", "scaleX(1)", "scaleX(0.75)", "scaleX(0)"]);
  });
});

describe("NutritionSetup, first run", () => {
  const firstRunProps = { skipExclusions: true, hideCalorieMode: true };

  function setup(onFinish = vi.fn(), extra: Record<string, unknown> = {}) {
    return { onFinish, ...mount(withProviders(createElement(NutritionSetup, { onFinish, ...firstRunProps, ...extra }))) };
  }

  /** The same setup inside the Train provider, as the app mounts it. */
  function setupInApp() {
    return mount(createElement(AuthProvider, null, createElement(PremiumProvider, null, createElement(AppStateProvider, null,
      createElement(TrainingProvider, { suspended: true }, createElement(NutritionSetup, { onFinish: vi.fn(), ...firstRunProps }))))));
  }
  const pickWeightUnit = (host: HTMLElement, unit: "lb" | "kg") =>
    act(() => byTestId(host, "ns-weight-card")!.querySelector<HTMLButtonElement>(`[data-unit="${unit}"]`)!.click());
  const trainSettings = () => JSON.parse(localStorage.getItem(COACH_STORAGE_KEY)!).settings;

  it("asks lbs or kg with the weight and keeps it for workouts, apart from the height", () => {
    const { host } = setupInApp();
    click(host, "ns-gender-male");
    click(host, "ns-about-continue");
    expect(trainSettings().unit).toBe("lb");

    pickWeightUnit(host, "kg");
    expect(byTestId(host, "ns-weight-value")?.textContent).toBe("63.5 kg");
    expect(byTestId(host, "ns-height-value")?.textContent).toBe("5′ 6″");
    // Feet with kilograms is neither system.
    expect(host.querySelector(".tv3-units [aria-pressed='true']")).toBeNull();
    expect(trainSettings().unit).toBe("kg");
    expect(trainSettings().increments).toEqual(DEFAULT_INCREMENTS.kg);

    click(host, "ns-height-continue");
    expect(loadProfile().profile.weightKg).toBe(63.5);
    expect(formatWeight(80)).toBe("80 kg");
    expect(formatHeight(180)).toContain("ft");

    // Back returns to the same mix, and Imperial puts both back.
    click(host, "ns-back");
    expect(byTestId(host, "ns-weight-value")?.textContent).toBe("63.5 kg");
    click(host, "ns-unit-imperial");
    expect(byTestId(host, "ns-weight-value")?.textContent).toBe("140 lb");
    expect(trainSettings().unit).toBe("lb");
  });

  it("starts in kg on a phone from a kg region and keeps that when nobody touches it", () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["de-DE"]);
    vi.spyOn(navigator, "language", "get").mockReturnValue("de-DE");
    const { host } = setupInApp();
    click(host, "ns-gender-male");
    click(host, "ns-about-continue");
    expect(byTestId(host, "ns-weight-value")?.textContent).toBe("63.5 kg");
    expect(byTestId(host, "ns-height-value")?.textContent).toBe("168 cm");
    click(host, "ns-height-continue");
    expect(trainSettings().unit).toBe("kg");
    expect(formatWeight(80)).toBe("80 kg");
  });

  it("walks four steps with manual activity when HealthKit is unavailable", () => {
    const { host, onFinish } = setup();
    const flow = byTestId(host, "nutrition-setup")!;

    // 1 · Make it yours (sky): title only, a wheel and a three-way switch, no preview.
    expect(flow.dataset.step).toBe("profile");
    expect(flow.dataset.tv3Fam).toBe("sky");
    expect(host.querySelector("h1")?.textContent).toBe("Make it yours");
    expect(host.querySelector(".ns-body")).toBeNull();
    expect(host.querySelector("[data-testid='ns-target-preview']")).toBeNull();
    expect(host.textContent).not.toContain("Your daily targets");
    expect(byTestId(host, "ns-age-wheel")?.getAttribute("aria-valuenow")).toBe("30");
    expect(byTestId(host, "ns-progress")?.textContent).toBe("1 of 4");
    click(host, "ns-gender-male");
    click(host, "ns-about-continue");

    // 2 · Your height and weight (leaf): both rulers on one screen.
    expect(flow.dataset.step).toBe("height");
    expect(flow.dataset.tv3Fam).toBe("leaf");
    expect(host.querySelector("h1")?.textContent).toBe("Your height and weight");
    expect(byTestId(host, "ns-height-value")?.textContent).toBe("5′ 6″");
    expect(byTestId(host, "ns-weight-value")?.textContent).toBe("140 lb");
    expect(host.querySelectorAll(".tv3-ruler")).toHaveLength(2);
    expect(byTestId(host, "ns-progress")?.textContent).toBe("2 of 4");
    // The Imperial/Metric toggle converts both.
    click(host, "ns-unit-metric");
    expect(byTestId(host, "ns-height-value")?.textContent).toBe("168 cm");
    expect(byTestId(host, "ns-weight-value")?.textContent).toBe("63.5 kg");
    click(host, "ns-unit-imperial");
    click(host, "ns-height-continue");

    // 3 · How active are you? (coral): on the web, straight to the slider.
    expect(flow.dataset.step).toBe("activity");
    expect(flow.dataset.tv3Fam).toBe("coral");
    expect(byTestId(host, "ns-activity-slider")).not.toBeNull();
    expect(byTestId(host, "ns-activity-sync")).toBeNull();
    expect(byTestId(host, "ns-activity-manual")).toBeNull();
    expect(host.querySelector("input[type='checkbox'], [role='switch']")).toBeNull();
    expect(byTestId(host, "ns-progress")?.textContent).toBe("3 of 4");
    click(host, "ns-activity-option-light");
    click(host, "ns-activity-continue");

    // 4 · What's your goal? (berry): four cards, no calorie-mode UI.
    expect(flow.dataset.step).toBe("goal");
    expect(flow.dataset.tv3Fam).toBe("berry");
    expect(host.querySelector("h1")?.textContent).toBe("What’s your goal?");
    expect(host.querySelectorAll(".tv3-goal-card")).toHaveLength(4);
    expect(byTestId(host, "ns-goal-maintain")?.getAttribute("aria-checked")).toBe("true");
    expect(host.textContent).not.toMatch(/Automatic|Manual|Calorie goal/);
    expect(byTestId(host, "ns-progress")?.textContent).toBe("4 of 4");
    click(host, "ns-goal-continue");

    // The first run saves what was answered and ends: no exclusions, no Apple Health step.
    expect(onFinish).toHaveBeenCalledWith(true);
    const saved = loadProfile().profile;
    expect(saved.age).toBe(30);
    expect(saved.sex).toBe("male");
    expect(saved.heightCm).toBeCloseTo(167.64, 1);
    expect(saved.weightKg).toBeCloseTo(63.5, 1);
    expect(saved.activity).toBe("light");
  });

  it("Back walks the manual branch in reverse", () => {
    const { host } = setup();
    click(host, "ns-about-continue");
    click(host, "ns-height-continue");
    click(host, "ns-activity-continue");
    expect(byTestId(host, "nutrition-setup")?.dataset.step).toBe("goal");
    click(host, "ns-back");
    expect(byTestId(host, "nutrition-setup")?.dataset.step).toBe("activity");
    click(host, "ns-back");
    expect(byTestId(host, "nutrition-setup")?.dataset.step).toBe("height");
    click(host, "ns-back");
    expect(byTestId(host, "nutrition-setup")?.dataset.step).toBe("profile");
  });

  it("keeps the Settings UI when the first-run signals are not both set", () => {
    const { host } = mount(withProviders(createElement(NutritionSetup, { onFinish: vi.fn() })));
    expect(byTestId(host, "ns-age-input")).not.toBeNull();
    expect(byTestId(host, "ns-age-wheel")).toBeNull();
    expect(byTestId(host, "ns-skip-for-now")).not.toBeNull();
    expect(byTestId(host, "nutrition-setup")?.dataset.tv3).toBeUndefined();
  });

  describe("Apple Health after measurements (native iOS)", () => {
    const trained = {
      status: "ready", days: 14, workoutCount: 8, totalMinutes: 320,
      workoutsPerWeek: 4, avgDailyActiveKcal: 400, lastWorkoutIso: "2026-11-25T14:00:00Z",
    };
    const empty = {
      status: "no_data", days: 14, workoutCount: 0, totalMinutes: 0,
      workoutsPerWeek: 0, avgDailyActiveKcal: null, lastWorkoutIso: null,
    };

    function installHealth(summary: unknown) {
      const requestAccess = vi.fn(async () => undefined);
      const workoutSummary = vi.fn(async () => summary);
      vi.stubGlobal("Capacitor", {
        getPlatform: () => "ios",
        Plugins: { MikeHealth: { requestAccess, workoutSummary, availability: vi.fn(async () => ({ available: true })) } },
      });
      return { requestAccess, workoutSummary };
    }

    function openHealth() {
      const result = setup();
      const { host } = result;
      expect(byTestId(host, "ns-progress")?.textContent).toBe("1 of 5");
      click(host, "ns-about-continue");
      expect(byTestId(host, "ns-progress")?.textContent).toBe("2 of 5");
      click(host, "ns-height-continue");
      expect(byTestId(host, "apple-health-panel")?.dataset.state).toBe("offer");
      expect(byTestId(host, "ns-progress")?.textContent).toBe("3 of 5");
      return result;
    }

    async function link(host: HTMLElement) {
      await act(async () => { byTestId(host, "apple-health-connect")!.click(); });
    }

    it("asks once on tap and jumps directly to the final goal without replacing manual activity", async () => {
      saveProfile({ activity: "light" });
      const { requestAccess, workoutSummary } = installHealth(trained);
      const { host, onFinish } = openHealth();
      expect(requestAccess).not.toHaveBeenCalled();
      expect(workoutSummary).not.toHaveBeenCalled();
      await link(host);
      expect(requestAccess).toHaveBeenCalledOnce();
      expect(workoutSummary).toHaveBeenCalledOnce();
      expect(isAppleHealthEnabled()).toBe(true);
      expect(isAppleHealthActivityOverrideEnabled()).toBe(true);
      expect(byTestId(host, "ns-progress")?.textContent).toBe("4 of 4");
      expect(host.textContent).toContain("Moderately active");
      expect(byTestId(host, "ns-activity-slider")).toBeNull();
      click(host, "ns-back");
      expect(byTestId(host, "apple-health-panel")?.dataset.state).toBe("connected");
      await link(host);
      expect(requestAccess).toHaveBeenCalledOnce();
      click(host, "ns-goal-continue");
      expect(onFinish).toHaveBeenCalledWith(true);
      expect(loadProfile().profile).toMatchObject({ activity: "light", activitySource: "sync" });
    });

    it("declining shows the manual slider next and never requests permission", () => {
      const { requestAccess, workoutSummary } = installHealth(trained);
      const { host, onFinish } = openHealth();
      click(host, "ns-back");
      expect(byTestId(host, "ns-height-card")).not.toBeNull();
      click(host, "ns-height-continue");
      click(host, "apple-health-not-now");
      expect(byTestId(host, "ns-progress")?.textContent).toBe("4 of 5");
      click(host, "ns-activity-option-light");
      click(host, "ns-activity-continue");
      expect(byTestId(host, "ns-progress")?.textContent).toBe("5 of 5");
      click(host, "ns-back");
      expect(byTestId(host, "ns-activity-speech")?.textContent).toContain("Lightly active");
      click(host, "ns-activity-continue");
      click(host, "ns-goal-continue");
      expect(onFinish).toHaveBeenCalledWith(true);
      expect(loadProfile().profile).toMatchObject({ activity: "light", activitySource: "manual" });
      expect(requestAccess).not.toHaveBeenCalled();
      expect(workoutSummary).not.toHaveBeenCalled();
      expect(isAppleHealthEnabled()).toBe(false);
    });

    it("keeps the shortcut for empty Health data, including when setup reopens", async () => {
      const { requestAccess } = installHealth(empty);
      const { host } = openHealth();
      await link(host);
      expect(isAppleHealthEnabled()).toBe(true);
      expect(byTestId(host, "ns-activity-slider")).toBeNull();
      expect(host.textContent).toContain("when activity data is available");
      click(host, "ns-goal-continue");
      expect(loadProfile().profile.activitySource).toBe("sync");
      expect(loadProfile().profile.activity).toBeUndefined();
      mounted!.unmount();
      const again = setup().host;
      click(again, "ns-about-continue");
      click(again, "ns-height-continue");
      expect(byTestId(again, "nutrition-setup")?.dataset.step).toBe("goal");
      expect(byTestId(again, "ns-progress")?.textContent).toBe("3 of 3");
      expect(requestAccess).toHaveBeenCalledOnce();
    });

    it("can switch branches on Back without leaving a stale override", async () => {
      installHealth(trained);
      const { host } = openHealth();
      click(host, "apple-health-not-now");
      click(host, "ns-back");
      await link(host);
      expect(byTestId(host, "ns-progress")?.textContent).toBe("4 of 4");
      click(host, "ns-back");
      click(host, "apple-health-not-now");
      expect(isAppleHealthEnabled()).toBe(false);
      expect(isAppleHealthActivityOverrideEnabled()).toBe(false);
      expect(byTestId(host, "ns-progress")?.textContent).toBe("4 of 5");
      click(host, "ns-activity-continue");
      click(host, "ns-goal-continue");
      expect(loadProfile().profile.activitySource).toBe("manual");
    });

    it("leaves a failed link on the choice with retry and manual options", async () => {
      const { requestAccess } = installHealth(trained);
      requestAccess.mockRejectedValueOnce(new Error("AUTHORIZATION_FAILED"));
      const { host } = openHealth();
      await link(host);
      expect(isAppleHealthEnabled()).toBe(false);
      expect(isAppleHealthActivityOverrideEnabled()).toBe(false);
      expect(byTestId(host, "apple-health-panel")?.dataset.state).toBe("error");
      expect(byTestId(host, "apple-health-not-now")).not.toBeNull();
      await link(host);
      expect(byTestId(host, "nutrition-setup")?.dataset.step).toBe("goal");
    });
  });

  it("does not touch Apple Health on the web", () => {
    const { host } = setup(vi.fn(), { initialStep: "activity" });
    expect(byTestId(host, "ns-activity-reading")).toBeNull();
    expect(byTestId(host, "ns-activity-slider")).not.toBeNull();
  });
});

describe("BuildingYourDay", () => {
  it("fills 28 segments in family colours, ticks the checklist in order, and hands over", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance", "Date"] });
    const onDone = vi.fn();
    const { host } = mount(createElement(BuildingYourDay, { meal: "snack", onDone }));
    expect(host.querySelector("h1")?.textContent).toBe("Building your day");
    expect(host.querySelectorAll(".tv3-build-seg")).toHaveLength(28);
    const colours = Array.from(host.querySelectorAll<SVGElement>(".tv3-build-seg")).map((s) => s.style.stroke);
    expect(colours[0]).toBe("var(--fam-sun)");
    expect(colours[5]).toBe("var(--fam-leaf)");
    expect(colours[14]).toBe("var(--fam-sky)");
    expect(colours[17]).toBe("var(--fam-berry)");
    expect(colours[27]).toBe("var(--fam-coral)");
    expect(Array.from(host.querySelectorAll(".tv3-build-row")).map((r) => r.textContent)).toEqual([
      "Vitamin and mineral targets", "Calories and macros", "Your snack",
    ]);

    // Midway: some of the ring and the first row only.
    act(() => { vi.advanceTimersByTime(BUILD_MS / 2); });
    const mid = Number(byTestId(host, "fm-targets-building")!.dataset.percent);
    expect(mid).toBeGreaterThan(30);
    expect(mid).toBeLessThan(70);
    expect(host.querySelectorAll('.tv3-build-row[data-ticked="true"]').length).toBeGreaterThanOrEqual(1);
    expect(host.querySelectorAll('.tv3-build-row[data-ticked="true"]').length).toBeLessThan(3);
    expect(hapticSpy).toHaveBeenCalledWith("selection");
    expect(onDone).not.toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(BUILD_MS); });
    expect(byTestId(host, "fm-targets-building")?.dataset.percent).toBe("100");
    expect(host.querySelectorAll(".tv3-build-seg[data-on='true']")).toHaveLength(28);
    expect(host.querySelectorAll('.tv3-build-row[data-ticked="true"]')).toHaveLength(3);
    act(() => { vi.advanceTimersByTime(600); });
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("throttles the segment ticks to one per 40 ms", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance", "Date"] });
    mount(createElement(BuildingYourDay, { meal: "lunch", onDone: vi.fn() }));
    act(() => { vi.advanceTimersByTime(BUILD_MS + 50); });
    const ticks = hapticSpy.mock.calls.filter(([kind]) => kind === "selection").length;
    expect(ticks).toBeGreaterThan(10);
    expect(ticks).toBeLessThanOrEqual(28);
    expect(ticks).toBeLessThanOrEqual(Math.floor(BUILD_MS / 40) + 1);
  });

  it("with Reduce Motion shows the finished state and moves on after 600 ms", () => {
    reduceMotion();
    vi.useFakeTimers();
    const onDone = vi.fn();
    const { host } = mount(createElement(BuildingYourDay, { meal: "dinner", onDone }));
    expect(byTestId(host, "fm-targets-building")?.dataset.percent).toBe("100");
    expect(host.querySelectorAll('.tv3-build-row[data-ticked="true"]')).toHaveLength(3);
    act(() => { vi.advanceTimersByTime(BUILD_REDUCED_MS - 1); });
    expect(onDone).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(2); });
    expect(onDone).toHaveBeenCalledOnce();
  });
});

describe("FirstMealTargetsReveal", () => {
  const result = {
    meal: "snacks",
    totals: { vitaminC: { sum: 45 }, iron: { sum: 2 } },
  } as unknown as Parameters<typeof FirstMealTargetsReveal>[0]["result"];

  function reveal() {
    reduceMotion();
    vi.useFakeTimers();
    saveProfile({ age: 30, sex: "male", heightCm: 180, weightKg: 80, activity: "moderate" });
    const onContinue = vi.fn();
    const handle = mount(createElement(FirstMealTargetsReveal, { result, onContinue, continueLabel: "Continue" }));
    expect(byTestId(handle.host, "fm-targets-building")).not.toBeNull();
    act(() => { vi.advanceTimersByTime(BUILD_REDUCED_MS + 10); });
    expect(byTestId(handle.host, "fm-targets-reveal")).not.toBeNull();
    return { ...handle, onContinue };
  }

  const kcalShown = (host: HTMLElement) => {
    const unitG = byTestId(host, "fm-targets-macros")!.dataset.unit === "g";
    const grams = (k: string) => Number(byTestId(host, `fm-macro-${k}-${unitG ? "value" : "secondary"}`)!.textContent!.replace(/\D/g, ""));
    return 4 * grams("protein") + 4 * grams("carbohydrates") + 9 * grams("totalFat");
  };
  const energy = () => estimateNutritionTargets(loadProfile().profile)!.energy;

  it("builds first, then shows the calories and both % and g — no lit N of 28 card, no note", () => {
    const { host, onContinue } = reveal();
    const root = byTestId(host, "fm-targets-reveal")!;
    expect(root.textContent).not.toContain("Your day, set.");
    expect(root.textContent).not.toMatch(/Worked out from|Change it anytime/);
    expect(byTestId(host, "fm-targets-kcal")?.textContent).toBe(energy().toLocaleString("en-US"));
    expect(root.textContent).toContain("calories a day");

    for (const key of ["protein", "carbohydrates", "totalFat"]) {
      const row = byTestId(host, `fm-macro-${key}`)!;
      expect(row.textContent).toMatch(/\d+%/);
      expect(row.textContent).toMatch(/\d+ g/);
    }
    expect(byTestId(host, "fm-macro-protein-value")?.textContent).toBe("20%");
    expect(byTestId(host, "fm-macro-protein-secondary")?.textContent).toBe(`${estimateNutritionTargets(loadProfile().profile)!.protein} g`);
    expect(root.textContent).not.toContain("of 28");
    expect(kcalShown(host)).toBe(energy());
    click(host, "fm-targets-continue");
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it("still shows a calorie number when sex is not given ('prefer not to say')", () => {
    reduceMotion();
    vi.useFakeTimers();
    const body = { age: 30, heightCm: 180, weightKg: 80, activity: "moderate" as const };
    saveProfile(body);
    const handle = mount(createElement(FirstMealTargetsReveal, { result, onContinue: vi.fn(), continueLabel: "Continue" }));
    act(() => { vi.advanceTimersByTime(BUILD_REDUCED_MS + 10); });
    const kcal = byTestId(handle.host, "fm-targets-kcal")?.textContent ?? "";
    expect(kcal).toMatch(/^\d[\d,]*$/);
    // Between the female and male results for the same body.
    const female = estimateNutritionTargets({ ...body, sex: "female" })!.energy;
    const male = estimateNutritionTargets({ ...body, sex: "male" })!.energy;
    const shown = Number(kcal.replace(/,/g, ""));
    expect(shown).toBe(estimateNutritionTargets(loadProfile().profile)!.energy);
    expect(shown).toBeGreaterThanOrEqual(female);
    expect(shown).toBeLessThanOrEqual(male);
  });

  it("edits percent with the steppers, keeps 100%, and saves it on the profile", () => {
    const { host } = reveal();
    click(host, "fm-macro-protein-more");
    click(host, "fm-macro-protein-more");
    expect(byTestId(host, "fm-macro-protein-value")?.textContent).toBe("22%");
    const pcts = ["protein", "carbohydrates", "totalFat"].map((k) =>
      Number(byTestId(host, `fm-macro-${k}-value`)!.textContent!.replace("%", "")),
    );
    expect(pcts.reduce((a, b) => a + b, 0)).toBe(100);

    const stored = loadProfile().profile.macroSplit!;
    expect(stored.protein).toBeCloseTo(0.22, 2);
    expect(stored.protein + stored.carbohydrates + stored.totalFat).toBeCloseTo(1, 3);
    // Today and My Goals read the same estimate.
    const targets = estimateNutritionTargets(loadProfile().profile)!;
    expect(targets.protein).toBeCloseTo((targets.energy * 0.22) / 4, 0);
    expect(targets.energy).toBe(energy());
    expect(hapticSpy).toHaveBeenCalledWith("selection");
  });

  it("types a percent inline and rebalances the others proportionally", () => {
    const { host } = reveal();
    click(host, "fm-macro-protein-value");
    const input = byTestId(host, "fm-macro-protein-input") as HTMLInputElement;
    expect(input).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(input, "30");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(byTestId(host, "fm-macro-protein-value")?.textContent).toBe("30%");
    expect(byTestId(host, "fm-macro-carbohydrates-value")?.textContent).toBe("44%");
    expect(byTestId(host, "fm-macro-totalFat-value")?.textContent).toBe("26%");
    expect(byTestId(host, "fm-macro-protein-input")).toBeNull();
  });

  it("switches to grams, edits grams, and recomputes the percent", () => {
    const { host } = reveal();
    click(host, "fm-macros-unit-g");
    const kcal = energy();
    expect(byTestId(host, "fm-macro-protein-value")?.textContent).toBe(`${estimateNutritionTargets(loadProfile().profile)!.protein} g`);
    expect(byTestId(host, "fm-macro-protein-secondary")?.textContent).toBe("20%");

    click(host, "fm-macro-totalFat-value");
    const input = byTestId(host, "fm-macro-totalFat-input") as HTMLInputElement;
    const grams = Math.round((kcal * 0.4) / 9); // 40% of the energy
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(input, String(grams));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(byTestId(host, "fm-macro-totalFat-secondary")?.textContent).toBe("40%");
    const stored = loadProfile().profile.macroSplit!;
    expect(stored.totalFat).toBeCloseTo(0.4, 2);
    expect(stored.protein + stored.carbohydrates + stored.totalFat).toBeCloseTo(1, 3);
  });

  it("the grams on screen add up to the calories after every kind of edit, and Today shows the same grams", () => {
    const { host } = reveal();
    const same = () => {
      expect(kcalShown(host)).toBe(energy());
      const targets = estimateNutritionTargets(loadProfile().profile)!;
      const unitG = byTestId(host, "fm-targets-macros")!.dataset.unit === "g";
      for (const k of ["protein", "carbohydrates", "totalFat"] as const) {
        expect(byTestId(host, `fm-macro-${k}-${unitG ? "value" : "secondary"}`)!.textContent).toBe(`${targets[k]} g`);
      }
    };
    same();
    for (const unit of ["pct", "g"]) {
      click(host, `fm-macros-unit-${unit}`);
      for (const k of ["protein", "carbohydrates", "totalFat"]) {
        for (const way of ["more", "more", "less"]) {
          const before = byTestId(host, `fm-macro-${k}-value`)!.textContent;
          click(host, `fm-macro-${k}-${way}`);
          expect(byTestId(host, `fm-macro-${k}-value`)!.textContent).not.toBe(before);
          same();
        }
      }
    }
  });

  it("stores no split at all while the numbers are the recommended ones", () => {
    const { host } = reveal();
    click(host, "fm-macro-protein-more");
    expect(loadProfile().profile.macroSplit).toBeDefined();
    click(host, "fm-macro-protein-less");
    expect(loadProfile().profile.macroSplit).toBeUndefined();
  });
});

describe("Apple Health summary does not leak into the web first run", () => {
  it("leaves a stored summary alone when the web setup opens on the activity step", () => {
    writeStoredAppleHealthWorkoutSummary({
      status: "no_data", days: 14, workoutCount: 0, totalMinutes: 0,
      workoutsPerWeek: 0, avgDailyActiveKcal: null, lastWorkoutIso: null,
    });
    const { host } = mount(
      withProviders(createElement(NutritionSetup, { onFinish: vi.fn(), initialStep: "activity", skipExclusions: true, hideCalorieMode: true })),
    );
    expect(byTestId(host, "ns-activity-slider")).not.toBeNull();
  });
});
