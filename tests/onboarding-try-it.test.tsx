import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { FirstMealFlow } from "../src/components/firstmeal/FirstMealFlow";
import { FirstMealChooseMeal } from "../src/components/firstmeal/FirstMealChooseMeal";
import { FirstMealWelcome } from "../src/components/firstmeal/FirstMealWelcome";
import { MealNutrientRing, RING_START_MS } from "../src/components/firstmeal/MealNutrientRing";
import { SigninScreen } from "../src/components/SigninScreen";
import * as feedback from "../src/lib/haptics";
import * as sound from "../src/lib/sfx";
import {
  onAnalyticsEvent,
  resetAnalyticsForTests,
  type AnalyticsRecord,
} from "../src/lib/analytics";

/* Integrated breakfast onboarding:
 * - Welcome keeps "Get started" and "Already have an account? Sign in" with no "Try it" shortcut.
 * - FirstMealChooseMeal pre-selects Breakfast (still changeable) and invites logging breakfast as part of setup.
 * - Full walkthrough (Get started -> Name -> NutritionSetup -> ChooseMeal -> AddFood -> Review -> Result -> Sign up)
 *   lands on the sign-up screen with the meal summary and "Keep your <meal>" framing, while Sign in stays available. */

let mounted: { host: HTMLElement; unmount: () => void } | undefined;

function mount(node: ReactNode): { host: HTMLElement; unmount: () => void } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => root.render(node));
  const handle = {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
  mounted = handle;
  return handle;
}

function withProviders(node: ReactNode) {
  return createElement(
    AuthProvider,
    null,
    createElement(AppStateProvider, null, createElement(ReminderProvider, null, node)),
  );
}

async function settle(): Promise<void> {
  await act(async () => {
    await vi.dynamicImportSettled();
  });
}

function setInputValue(el: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function click(host: HTMLElement, testId: string): void {
  const node = host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  expect(node, `missing ${testId}`).not.toBeNull();
  act(() => node!.click());
}

/** Welcome → "Log your first meal": the first run opens straight on the
 *  food step, on the meal that fits the (pinned 5:30 pm) clock. */
async function reachAddFood(host: HTMLElement): Promise<void> {
  click(host, "fm-get-started");
  await settle();
  expect(host.querySelector('[data-testid="fm-name-step"]')).toBeNull();
  expect(host.querySelector('[data-testid="fm-choose-meal"]')).toBeNull();
  expect(host.querySelector('[data-testid="fm-add-food"]')).not.toBeNull();
}

/** Reduce Motion: "Building your day" shows finished and hands over after 600 ms. */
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

async function wait(ms: number): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

/** Targets come after the meal: four questions (about; height and weight on
 *  one screen; goal; activity, ending with the slider), then "Building your
 *  day" and the reveal. There is no exclusions step and no skip. */
async function answerTargets(host: HTMLElement, options: { gender?: "female" | "male" } = {}): Promise<void> {
  expect(host.querySelector('[data-testid="nutrition-setup"]')).not.toBeNull();
  if (options.gender) click(host, `ns-gender-${options.gender}`);
  click(host, "ns-about-continue");
  expect(host.querySelector('[data-testid="nutrition-setup"]')?.getAttribute("data-step")).toBe("height");
  click(host, "ns-height-continue");
  click(host, "ns-goal-continue");
  click(host, "ns-activity-option-moderate");
  click(host, "ns-activity-continue");
  await settle();
  expect(host.querySelector('[data-testid="ns-exclusions-none"]')).toBeNull();
}

/** Wait out "Building your day" (finished at once under Reduce Motion). */
async function waitForReveal(host: HTMLElement): Promise<void> {
  expect(host.querySelector('[data-testid="fm-targets-building"]')).not.toBeNull();
  await wait(750);
  expect(host.querySelector('[data-testid="fm-targets-reveal"]')).not.toBeNull();
}

/** Add one oat breakfast/lunch food from Search -> Portion -> Review -> Save -> Result. */
async function logFirstFoodToResult(host: HTMLElement): Promise<void> {
  await settle();
  expect(host.querySelector('[data-testid="fm-add-food"]')).not.toBeNull();

  click(host, "fm-add-another-food");
  const searchInput = host.querySelector<HTMLInputElement>('input[placeholder="Search foods"]');
  expect(searchInput).not.toBeNull();
  setInputValue(searchInput!, "oat");
  await settle();

  const firstFood = host.querySelector<HTMLButtonElement>(".food-row.search-result");
  expect(firstFood).not.toBeNull();
  act(() => firstFood!.click());

  expect(host.querySelector('[data-testid="fm-portion"]')).not.toBeNull();
  const addButton = host.querySelector<HTMLButtonElement>('[data-testid="portion-commit-lane"] button');
  expect(addButton).not.toBeNull();
  act(() => addButton!.click());

  expect(host.querySelector('[data-testid="fm-add-food"]')).not.toBeNull();
  // The first run saves straight from the food step (no review page).
  expect(host.querySelector('[data-testid="fm-review-meal"]')).toBeNull();
  click(host, "fm-save-meal");
  await settle();
  expect(host.querySelector('[data-testid="fm-result"]')).not.toBeNull();
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  resetAnalyticsForTests();
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  window.localStorage.clear();
  resetAnalyticsForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Welcome screen removes the separate try-it path", () => {
  it("renders Get started and Sign in without any Try it entry", () => {
    const { host } = mount(
      createElement(FirstMealWelcome, {
        onExit: () => {},
        onGetStarted: () => {},
        onSignIn: () => {},
        onStartMeal: () => {},
        onPersonalize: () => {},
        personalizeRef: { current: null },
        settled: true,
        fromYou: false,
        profileSaved: false,
      }),
    );

    expect(host.querySelector('[data-testid="fm-get-started"]')?.textContent?.trim()).toBe("Get started");
    expect(host.querySelector("h1")?.textContent).toBe("Mike tracks all 28 vitamins and minerals.");
    expect(host.querySelector(".lf-subline")).toBeNull();
    expect(host.querySelector('[data-testid="fm-welcome-signin"]')?.textContent?.trim()).toBe(
      "Already have an account? Sign in",
    );
    expect(host.querySelector('[data-testid="fm-welcome-try"]')).toBeNull();
    expect(host.textContent).not.toMatch(/try it/i);
  });

  it("never exposes try-it inside FirstMealFlow on first launch", async () => {
    const { host } = mount(withProviders(createElement(FirstMealFlow, {})));
    await settle();

    expect(host.querySelector('[data-testid="fm-welcome"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="fm-welcome-try"]')).toBeNull();
    expect(host.querySelector('[data-testid="fm-try-it"]')).toBeNull();
    expect(host.textContent).not.toMatch(/try it/i);
  });
});

describe("Onboarding meal step pre-selects Breakfast", () => {
  it("pre-selects Breakfast with setup-integrated copy and still lets the user switch meals", () => {
    const onChoose = vi.fn();
    const { host } = mount(
      withProviders(createElement(FirstMealChooseMeal, { onBack: () => {}, onChoose, onExit: () => {} })),
    );

    const breakfast = host.querySelector<HTMLButtonElement>('[data-testid="fm-meal-breakfast"]')!;
    const lunch = host.querySelector<HTMLButtonElement>('[data-testid="fm-meal-lunch"]')!;
    const confirm = host.querySelector<HTMLButtonElement>('[data-testid="fm-log-a-meal-confirm"]')!;

    expect(breakfast.getAttribute("aria-checked")).toBe("true");
    expect(breakfast.classList.contains("fm-option-selected")).toBe(true);
    expect(lunch.getAttribute("aria-checked")).toBe("false");
    expect(host.textContent).toContain("Start with breakfast as part of setup");
    // The food scale tip moved into Ask Mike.
    expect(host.querySelector('[data-testid="fm-food-scale-tip"]')).toBeNull();
    expect(confirm.disabled).toBe(false);
    expect(confirm.textContent?.trim()).toBe("Log breakfast");

    // Switching to another meal remains one tap away and updates the primary CTA.
    act(() => lunch.click());
    expect(breakfast.getAttribute("aria-checked")).toBe("false");
    expect(lunch.getAttribute("aria-checked")).toBe("true");
    expect(confirm.textContent?.trim()).toBe("Log lunch");

    act(() => confirm.click());
    expect(onChoose).toHaveBeenCalledWith("lunch");
  });
});

describe("Integrated onboarding flow: meal first, then targets, then sign-up", () => {
  it("lights the meal's qualifying segments 60 ms apart, then plays the success cue", () => {
    vi.useFakeTimers();
    const haptic = vi.spyOn(feedback, "haptic").mockImplementation(() => {});
    const cue = vi.spyOn(sound, "cue").mockImplementation(() => {});
    try {
      const { host } = mount(createElement(MealNutrientRing, {
        percents: [0, 45, null, 5, 30, 16],
        size: 232,
        label: "Lit 3 of 28 vitamins and minerals",
        celebrate: true,
      }));
      expect(host.querySelectorAll(".fmr-seg-lit")).toHaveLength(3);
      expect(host.querySelectorAll(".fmr-particle")).toHaveLength(9);
      act(() => vi.advanceTimersByTime(RING_START_MS));
      expect(haptic.mock.calls).toEqual([["selection"]]);
      act(() => vi.advanceTimersByTime(59));
      expect(haptic).toHaveBeenCalledTimes(1);
      act(() => vi.advanceTimersByTime(61));
      expect(haptic.mock.calls).toEqual([["selection"], ["selection"], ["selection"]]);
      expect(cue).not.toHaveBeenCalled();
      act(() => vi.runOnlyPendingTimers());
      expect(cue.mock.calls).toEqual([["success"]]);
    } finally {
      haptic.mockRestore();
      cue.mockRestore();
      vi.useRealTimers();
    }
  });

  it("flows Log your first meal -> dinner preset -> log -> result -> targets -> Keep your dinner sign-up", async () => {
    const events: AnalyticsRecord[] = [];
    const unsubscribe = onAnalyticsEvent((record) => events.push(record));
    reduceMotion();

    try {
      const { host } = mount(withProviders(createElement(FirstMealFlow, {})));
      await settle();
      await reachAddFood(host);
      await logFirstFoodToResult(host);

      expect(host.querySelector('[data-testid="fm-result"] h1')?.textContent).toBe("Dinner logged.");
      expect(host.querySelector('[data-testid="fm-meal-ring"] svg')?.getAttribute("aria-label")).toMatch(/^Lit \d+ of 28 vitamins and minerals$/);
      expect(host.querySelector('[data-testid="fm-next-hint"]')).toBeNull();
      expect(host.querySelector(".fm-result-facts")).toBeNull();
      expect(host.querySelector('[data-testid="fm-jump-to-meal"]')).toBeNull();
      expect(host.querySelector('[data-testid="fm-undo"]')).not.toBeNull();
      const chips = Array.from(host.querySelectorAll<HTMLElement>(".fm-result-chips li"));
      expect(chips.length).toBeGreaterThan(0);
      expect(chips.length).toBeLessThanOrEqual(4);
      expect(chips.map((chip) => Number(chip.textContent?.match(/(\d+)%$/)?.[1])))
        .toEqual(chips.map((chip) => Number(chip.textContent?.match(/(\d+)%$/)?.[1])).sort((a, b) => b - a));
      expect(chips.every((chip) => chip.style.getPropertyValue("--fm-chip-tint").startsWith("var(--fam-"))).toBe(true);
      click(host, "fm-set-targets");
      await settle();
      await answerTargets(host);
      await waitForReveal(host);
      click(host, "fm-targets-continue");
      await settle();

      expect(host.querySelector('[data-testid="signin-account-card"]')).not.toBeNull();
      expect(host.querySelector("h1")?.textContent).toBe("Create your account");
      // The four questions always save a profile, so the account keeps the targets too.
      expect(host.querySelector(".screen-sub")?.textContent).toBe("Keep your dinner and your targets, and use Mike on any device.");
      expect(host.querySelector('[data-testid="fm-keep-card"]')?.textContent).toContain("Dinner · 1 food saved");

      expect(host.querySelector<HTMLElement>('[data-testid="signin-account-card"]')?.hidden).toBe(true);
      click(host, "signin-use-email");
      expect(host.querySelector<HTMLElement>('[data-testid="signin-account-card"]')?.hidden).toBe(false);
      const tabs = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
      const signinTab = tabs.find((tab) => tab.textContent?.trim() === "Sign in")!;
      act(() => signinTab.click());
      expect(host.querySelector("h1")?.textContent).toBe("Sign in");
      expect(host.querySelector('[data-testid="fm-keep-card"]')?.textContent).toContain("Dinner · 1 food saved");

      expect(events.some((e) => e.event === "onboarding_welcome_action" && e.properties.action === "get_started")).toBe(true);
      expect(events.some((e) => e.event === "onboarding_step_viewed" && e.properties.step === "choose_meal")).toBe(false);
      expect(events.some((e) => e.event === "onboarding_step_viewed" && e.properties.step === "name")).toBe(false);
      expect(events.some((e) => e.event === "onboarding_first_meal_logged" && e.properties.meal_slot === "dinner")).toBe(true);
      expect(events.some((e) => e.event === "onboarding_step_viewed" && e.properties.step === "account")).toBe(true);
    } finally {
      unsubscribe();
    }
  });

  it("shows search and barcode actions in order (no camera) and lets search add a food", async () => {
    const { host } = mount(withProviders(createElement(FirstMealFlow, {})));
    await settle();
    await reachAddFood(host);

    const actions = Array.from(host.querySelectorAll(".fm-search-pill, .food-v3-method"));
    expect(actions.map((action) => action.getAttribute("data-testid"))).toEqual([
      "fm-add-another-food", "fm-scan-barcode",
    ]);
    expect(host.querySelector('[data-testid="fm-quick-picks"]')).toBeNull();
    expect(host.querySelector('[data-testid="fm-save-meal"]')).toBeNull();

    click(host, "fm-add-another-food");
    setInputValue(host.querySelector<HTMLInputElement>('input[placeholder="Search foods"]')!, "oat");
    await settle();
    act(() => host.querySelector<HTMLButtonElement>(".food-row.search-result")!.click());
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="portion-commit-lane"] button')!.click());
    expect(host.querySelectorAll('[data-testid="fm-draft-row"]')).toHaveLength(1);
    expect(host.querySelector<HTMLButtonElement>('[data-testid="fm-save-meal"]')?.disabled).toBe(false);
    expect(host.querySelector('[data-testid="fm-save-meal"]')?.textContent).toBe("Save dinner");
  });

  it("skips targets on the result and offers the account before Today", async () => {
    const { host } = mount(withProviders(createElement(FirstMealFlow, {})));
    await settle();
    await reachAddFood(host);
    await logFirstFoodToResult(host);

    click(host, "fm-skip-account");
    await settle();
    expect(host.querySelector('[data-testid="nutrition-setup"]')).toBeNull();
    expect(host.querySelector("h1")?.textContent).toBe("Create your account");
    click(host, "signin-skip-account");
    expect(host.querySelector('[data-testid="signin-skip-confirm"]')).toBeNull();
    expect(host.querySelector('[data-testid="fm-journey-starts"]')).toBeNull();
  });

  it("includes targets in sign-up subcopy when the targets step saved a profile", async () => {
    reduceMotion();
    const { host } = mount(withProviders(createElement(FirstMealFlow, {})));
    await settle();
    await reachAddFood(host);
    await logFirstFoodToResult(host);
    click(host, "fm-set-targets");
    await settle();

    await answerTargets(host, { gender: "male" });

    // A saved profile ends on the person's own day before the account.
    await waitForReveal(host);
    const reveal = host.querySelector('[data-testid="fm-targets-reveal"]');
    expect(reveal).not.toBeNull();
    // No title and no note: the calories, the macro split, and the meal's ring.
    expect(reveal?.textContent).not.toContain("Your day, set.");
    expect(reveal?.querySelector('[data-testid="fm-targets-kcal"]')?.textContent).toMatch(/^\d[\d,]*$/);
    expect(reveal?.querySelector('[data-testid="fm-targets-macros"]')).not.toBeNull();
    expect(reveal?.querySelector('[data-testid="fm-targets-micros"]')).not.toBeNull();
    click(host, "fm-targets-continue");
    await settle();

    expect(host.querySelector('[data-testid="signin-account-card"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="fm-keep-card"]')?.textContent).toContain("your targets");
    expect(host.querySelector(".screen-sub")?.textContent).toBe(
      "Keep your dinner and your targets, and use Mike on any device.",
    );
  });

  it("does not change SigninScreen signup subtitle behavior outside onboarding mode", () => {
    const { host } = mount(
      withProviders(createElement(SigninScreen, { initialMode: "signup", subtitle: "Hidden outside onboarding" })),
    );

    expect(host.querySelector("h1")?.textContent).toBe("Create your account");
    expect(host.querySelector(".screen-sub")).toBeNull();
  });
});
