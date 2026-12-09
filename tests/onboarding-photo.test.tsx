import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { FirstMealFlow } from "../src/components/firstmeal/FirstMealFlow";
import { FOODS } from "../src/data/foods";
import type { FoodPhotoEstimatorProps } from "../src/components/FoodPhotoEstimator";
import { onAnalyticsEvent, resetAnalyticsForTests, type AnalyticsRecord } from "../src/lib/analytics";
import { setMikeClockForTests } from "../src/lib/mikeMealMoment";

/* The real sheet needs the camera and Apple Vision. This stand-in plays the
 * part of a photo Apple Vision has read: it offers the two ways out the sheet
 * offers (log it now, or adjust the exact portion) and records its props. */
const seen: FoodPhotoEstimatorProps[] = [];
vi.mock("../src/components/FoodPhotoEstimator", () => ({
  FoodPhotoEstimator: (props: FoodPhotoEstimatorProps) => {
    seen.push(props);
    const recognised = props.foods.find((food) => food.id === "usda-171477") ?? props.foods[0];
    return createElement(
      "div",
      { "data-testid": "food-photo-estimator" },
      createElement("button", { type: "button", "data-testid": "photo-log", onClick: () => props.onDirectLog?.(recognised, 212.4) }, "Log"),
      createElement("button", { type: "button", "data-testid": "photo-adjust", onClick: () => props.onApplyEstimate(recognised, 180) }, "Adjust"),
      createElement("button", { type: "button", "data-testid": "photo-close", onClick: props.onClose }, "Close"),
    );
  },
}));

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
  return createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(ReminderProvider, null, node)));
}

async function settle() {
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function click(host: HTMLElement, testId: string) {
  const node = host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  expect(node, `missing ${testId}`).not.toBeNull();
  act(() => node!.click());
}

async function openFoodStep(): Promise<HTMLElement> {
  const { host } = mount(withProviders(createElement(FirstMealFlow, {})));
  await settle();
  click(host, "fm-get-started");
  await settle();
  expect(host.querySelector('[data-testid="fm-add-food"]')).not.toBeNull();
  return host;
}

beforeEach(() => {
  window.localStorage.clear();
  resetAnalyticsForTests();
  seen.length = 0;
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  window.localStorage.clear();
  resetAnalyticsForTests();
});

describe("Onboarding food step: Snap your meal", () => {
  it("requests the camera directly for this meal", async () => {
    const host = await openFoodStep();
    const tile = host.querySelector('[data-testid="fm-snap-photo"]');
    expect(tile?.textContent).toContain("Snap your dinner");
    expect(tile?.textContent).toContain("Opens your camera");

    click(host, "fm-snap-photo");
    await settle();
    expect(host.querySelector('[data-testid="food-photo-estimator"]')).not.toBeNull();
    const props = seen[seen.length - 1];
    expect(props.startWith).toBe("camera");
    expect(props.mealLabel).toBe("dinner");
    // No multi-item callback: the cloud (Gemini) plate reader stays off, so
    // the meal photo is only ever read on the device.
    expect(props.onLogMany).toBeUndefined();
    expect(props.foods.some((food) => food.id === FOODS[0].id)).toBe(true);

    click(host, "photo-close");
    expect(host.querySelector('[data-testid="food-photo-estimator"]')).toBeNull();
  });

  it("logs the recognised food into the meal by weight and records it", async () => {
    const events: AnalyticsRecord[] = [];
    const stop = onAnalyticsEvent((record) => events.push(record));
    try {
      const host = await openFoodStep();
      click(host, "fm-snap-photo");
      await settle();
      click(host, "photo-log");
      await settle();

      expect(host.querySelector('[data-testid="food-photo-estimator"]')).toBeNull();
      const rows = host.querySelectorAll('[data-testid="fm-draft-row"]');
      expect(rows).toHaveLength(1);
      expect(rows[0].textContent).toContain("212 g");
      expect(events.some((e) => e.event === "onboarding_add_method_tapped" && e.properties.method === "photo")).toBe(true);
      expect(events.some((e) => e.event === "onboarding_photo_logged" && e.properties.meal_slot === "dinner")).toBe(true);
    } finally {
      stop();
    }
  });

  it("opens the portion screen at the estimated grams for an exact adjustment", async () => {
    const host = await openFoodStep();
    click(host, "fm-snap-photo");
    await settle();
    click(host, "photo-adjust");
    await settle();

    expect(host.querySelector('[data-testid="fm-portion"]')).not.toBeNull();
    const amount = host.querySelector<HTMLInputElement>('[data-testid="fm-portion"] input[inputmode="decimal"], [data-testid="fm-portion"] input[type="number"], [data-testid="fm-portion"] input');
    expect(amount?.value).toBe("180");
    const commit = host.querySelector('[data-testid="portion-commit-lane"] button');
    expect(commit?.textContent).toContain("Add to dinner");
    const originalLabel = commit?.textContent;
    // The amount is typed, not dragged: the figure and the calories follow the keys.
    expect(host.querySelector('[data-testid="gram-ruler-scroll"]')).toBeNull();
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(amount!, "200");
      amount!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(amount?.value).toBe("200");
    expect(commit?.textContent).not.toBe(originalLabel);
  });
});

describe("Onboarding food step: named after the time of day", () => {
  it.each([
    [8, "What's in your breakfast?", "Snap your breakfast"],
    [12, "What's in your lunch?", "Snap your lunch"],
    [15, "What's in your snack?", "Snap your snack"],
    [19, "What's in your dinner?", "Snap your dinner"],
    [23, "What's in your snack?", "Snap your snack"],
  ])("at %i:00 asks %s", async (hour, question, snap) => {
    setMikeClockForTests(() => new Date(2026, 11, 7, hour, 0));
    try {
      const host = await openFoodStep();
      expect(host.querySelector(".fm-food-title")?.textContent).toBe(question);
      expect(host.querySelector('[data-testid="fm-snap-photo"]')?.textContent).toContain(snap);
      if (question.includes("snack")) {
        expect(host.querySelector('[data-testid="fm-change-meal"]')?.textContent).toBe("Not a snack? Change meal");
      }
    } finally {
      setMikeClockForTests(() => new Date(2026, 11, 7, 17, 30));
    }
  });
});
