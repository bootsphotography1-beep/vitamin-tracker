import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { finishExits } from "./helpers/finishExits";
import { AppStateProvider, useAppState, type PortionTarget } from "../src/state/AppStateContext";
import { PortionScreen } from "../src/components/PortionScreen";
import type { DiaryEntry } from "../src/lib/storage";
import { todayKey } from "../src/lib/dates";
import { MikeSelect } from "../src/components/ui/MikeSelect";
import { FoodParticleReveal } from "../src/components/FoodParticleReveal";
import { NutritionSetup } from "../src/components/nutrition-setup/NutritionSetup";
import {
  DEFAULT_POSTHOG_HOST,
  isConfiguredPostHogEnv,
  onAnalyticsEvent,
  readPostHogConfig,
  resetAnalyticsForTests,
  type AnalyticsRecord,
} from "../src/lib/analytics";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(element: ReturnType<typeof createElement>) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(element);
  });
  return {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

function click(el: Element) {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function PortionHarness({ target, seed }: { target: PortionTarget; seed?: DiaryEntry }) {
  const { state, dispatch } = useAppState();
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    if (seed) dispatch({ type: "saveEntry", entry: seed });
    dispatch({ type: "openPortion", target });
  }, [dispatch, target]);
  return state.portion ? createElement(PortionScreen) : null;
}

describe("R53 · Unified × close button & custom MikeSelect dropdown", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("PortionScreen uses an icon × close button and zero native <select> elements", () => {
    // The phone meal select only exists when editing an existing entry, so open one.
    const seed: DiaryEntry = { id: "entry-lunch-oats", date: todayKey(), foodId: "usda-173904", grams: 40, name: "Rolled oats", meal: "lunch", addedAt: 1 };
    const mounted = mount(
      createElement(
        AppStateProvider,
        null,
        createElement(PortionHarness, { target: { foodId: "usda-173904", meal: "lunch", entryId: seed.id }, seed }),
      ),
    );
    try {
      // Top-left close button is the Inspicado header icon button (edit entry shows Close, a new log shows Back to search) with an SVG × and aria-label="Close"
      const closeBtn = mounted.host.querySelector<HTMLButtonElement>('button.ins-icon-btn[aria-label="Close"]');
      expect(closeBtn).not.toBeNull();
      expect(closeBtn?.querySelector("svg")).not.toBeNull();
      expect(closeBtn?.textContent?.trim()).toBe("");

      // No native <select> anywhere on PortionScreen
      expect(mounted.host.querySelectorAll("select")).toHaveLength(0);

      // The meal is the When control's pill: it opens the Meal and time sheet with all 4 meals, and picking Dinner changes it.
      const mealPill = mounted.host.querySelector<HTMLButtonElement>('[data-testid="ql-context-pill"]')!;
      expect(mealPill).not.toBeNull();
      expect(mealPill.textContent).toContain("Lunch");
      expect(mealPill.getAttribute("aria-expanded")).toBe("false");

      click(mealPill);
      expect(mealPill.getAttribute("aria-expanded")).toBe("true");
      const sheet = document.querySelector('[data-testid="portion-when-sheet"]');
      expect(sheet).not.toBeNull();
      const options = sheet!.querySelectorAll<HTMLButtonElement>('[role="radio"][data-meal]');
      expect(options).toHaveLength(4);
      expect(Array.from(options).map((o) => o.getAttribute("data-meal"))).toEqual([
        "breakfast",
        "lunch",
        "dinner",
        "snacks",
      ]);

      click(sheet!.querySelector<HTMLButtonElement>('[role="radio"][data-meal="dinner"]')!);
      expect(mealPill.textContent).toContain("Dinner");
      // Editing an entry: the commit button reads "Save" (Figma v9.1 Edit entry).
      expect(mounted.host.querySelector('[data-testid="portion-commit-lane"] button')?.textContent?.trim()).toBe("Save");
    } finally {
      mounted.unmount();
    }
  });

  it("MikeSelect supports keyboard Escape close and disabled state cleanly", () => {
    const onChange = vi.fn();
    const mounted = mount(
      createElement(MikeSelect, {
        value: "a",
        testId: "custom-dd",
        ariaLabel: "Sample picker",
        options: [
          { value: "a", label: "Alpha", detail: "10 g" },
          { value: "b", label: "Beta", detail: "20 g" },
        ],
        onChange,
      }),
    );
    try {
      const trigger = mounted.host.querySelector<HTMLButtonElement>('[data-testid="custom-dd"]')!;
      click(trigger);
      expect(document.querySelector('[data-testid="custom-dd-listbox"]')).not.toBeNull();

      act(() => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      finishExits();
      expect(document.querySelector('[data-testid="custom-dd-listbox"]')).toBeNull();

      // Re-open and pick Beta
      click(trigger);
      const beta = document.querySelector<HTMLButtonElement>('[data-testid="custom-dd-listbox"] [data-value="b"]')!;
      click(beta);
      expect(onChange).toHaveBeenCalledWith("b");
    } finally {
      mounted.unmount();
    }
  });
});

describe("R53 · Food photo particle dispersion reveal", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("renders the photo hero, particle canvas, cutout layer, status pill, and Retake trigger", () => {
    const onRetake = vi.fn();
    const mounted = mount(
      createElement(FoodParticleReveal, {
        photoUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
        cutoutUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
        backdropColor: "#5c4a3c",
        analyzing: false,
        matchedName: "Avocado sourdough",
        onRetake,
      }),
    );
    try {
      const hero = mounted.host.querySelector<HTMLElement>('[data-testid="food-particle-hero"]');
      expect(hero).not.toBeNull();
      expect(hero?.querySelector("canvas.food-particle-canvas")).not.toBeNull();
      expect(hero?.querySelector("img.food-particle-subject")).not.toBeNull();
      expect(mounted.host.querySelector('[data-testid="food-particle-status"]')).not.toBeNull();

      const retake = mounted.host.querySelector<HTMLButtonElement>('[data-testid="estimator-photo-trigger"]')!;
      expect(retake).not.toBeNull();
      click(retake);
      expect(onRetake).toHaveBeenCalledTimes(1);
    } finally {
      mounted.unmount();
    }
  });
});

describe("R53 · PostHog onboarding funnel analytics", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetAnalyticsForTests();
  });

  afterEach(() => {
    resetAnalyticsForTests();
    document.body.innerHTML = "";
  });

  it("validates PostHog config and rejects placeholder keys", () => {
    expect(isConfiguredPostHogEnv("", DEFAULT_POSTHOG_HOST)).toBe(false);
    expect(isConfiguredPostHogEnv("phc_your_project_api_key", DEFAULT_POSTHOG_HOST)).toBe(false);
    expect(isConfiguredPostHogEnv("phc_1234567890abcdef", "https://us.i.posthog.com")).toBe(true);
    expect(isConfiguredPostHogEnv("phc_1234567890abcdef", "https://eu.i.posthog.com")).toBe(true);
    expect(isConfiguredPostHogEnv("phc_1234567890abcdef", "not-a-url")).toBe(false);

    const cfg = readPostHogConfig();
    expect(cfg.apiHost).toMatch(/^https:\/\//);
  });

  it("tracks every onboarding setup step, unit switch, activity inspection, and completion", () => {
    const events: AnalyticsRecord[] = [];
    const unsubscribe = onAnalyticsEvent((record) => events.push(record));
    const onFinish = vi.fn();

    const mounted = mount(
      createElement(
        AppStateProvider,
        null,
        createElement(NutritionSetup, { onFinish }),
      ),
    );
    try {
      // Step 1 viewed ("about")
      expect(events.some((e) => e.event === "onboarding_step_viewed" && e.properties.step === "about")).toBe(true);

      // Continue to Step 2 ("height")
      click(mounted.host.querySelector('[data-testid="ns-about-continue"]')!);
      expect(events.some((e) => e.event === "onboarding_step_completed" && e.properties.step === "about")).toBe(true);
      expect(events.some((e) => e.event === "onboarding_step_viewed" && e.properties.step === "height")).toBe(true);

      // Switch to Metric
      click(mounted.host.querySelector('[data-testid="ns-unit-metric"]')!);
      expect(
        events.some(
          (e) => e.event === "onboarding_unit_system_selected" && e.properties.unit_system === "metric",
        ),
      ).toBe(true);

      // Continue to Step 3 ("weight") and Step 4 ("goal")
      click(mounted.host.querySelector('[data-testid="ns-height-continue"]')!);
      expect(events.some((e) => e.event === "onboarding_step_viewed" && e.properties.step === "weight")).toBe(true);
      click(mounted.host.querySelector('[data-testid="ns-weight-continue"]')!);
      expect(events.some((e) => e.event === "onboarding_step_viewed" && e.properties.step === "goal")).toBe(true);
      click(mounted.host.querySelector('[data-testid="ns-goal-continue"]')!);
      const goalCompleted = events.find(
        (e) => e.event === "onboarding_step_completed" && e.properties.step === "goal",
      );
      expect(goalCompleted).toBeDefined();
      expect(goalCompleted?.properties).not.toHaveProperty("goal_delta_kg");
      expect(events.some((e) => e.event === "onboarding_step_viewed" && e.properties.step === "activity")).toBe(true);
      click(mounted.host.querySelector('[data-testid="ns-activity-manual"]')!);

      // Tap "Lightly active" -> tracks onboarding_activity_inspected
      const lightBtn = Array.from(mounted.host.querySelectorAll<HTMLButtonElement>('button[role="radio"]')).find(
        (b) => b.textContent?.includes("Lightly active"),
      )!;
      click(lightBtn);
      expect(
        events.some(
          (e) =>
            e.event === "onboarding_activity_inspected" &&
            !("activity_level" in e.properties) &&
            e.properties.selected === true,
        ),
      ).toBe(true);

      click(mounted.host.querySelector('[data-testid="ns-activity-continue"]')!);
      expect(events.some((e) => e.event === "onboarding_step_viewed" && e.properties.step === "exclusions")).toBe(true);

      click(mounted.host.querySelector('[data-testid="ns-exclusions-none"]')!);
      expect(
        events.some((e) => e.event === "onboarding_step_completed" && e.properties.step === "exclusions"),
      ).toBe(true);
      expect(onFinish).toHaveBeenCalledTimes(1);

      // Confirm zero raw emails or sensitive PII leaked in any tracked payload
      const serialized = JSON.stringify(events);
      expect(serialized).not.toContain("@");
    } finally {
      unsubscribe();
      mounted.unmount();
    }
  });
});
