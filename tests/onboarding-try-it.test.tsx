import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { FirstMealFlow } from "../src/components/firstmeal/FirstMealFlow";
import { JOURNEY_TIMING } from "../src/components/firstmeal/JourneyStartsMoment";
import { FirstMealChooseMeal } from "../src/components/firstmeal/FirstMealChooseMeal";
import { FirstMealWelcome } from "../src/components/firstmeal/FirstMealWelcome";
import { SigninScreen } from "../src/components/SigninScreen";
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

/** "Hi, <name>. Your journey starts now" plays right after the name step:
 *  skip its intro, press its one button and let it leave. */
async function passJourney(host: HTMLElement): Promise<void> {
  expect(host.querySelector('[data-testid="fm-journey-starts"]'), "journey after name").not.toBeNull();
  const skip = host.querySelector<HTMLElement>('[data-testid="fm-journey-skip"]');
  if (skip) act(() => skip.click());
  expect(host.querySelector('[data-testid="fm-journey-begin"]')?.textContent).toBe("Let’s set you up");
  click(host, "fm-journey-begin");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, JOURNEY_TIMING.exit + 30));
  });
  await settle();
}

/** Onboarding v2: Get started opens the first meal straight away. */
async function reachChooseMeal(host: HTMLElement): Promise<void> {
  click(host, "fm-get-started");
  await settle();
  expect(host.querySelector('[data-testid="fm-name-step"]')).toBeNull();
  expect(host.querySelector('[data-testid="nutrition-setup"]')).toBeNull();
  expect(host.querySelector('[data-testid="fm-choose-meal"]')).not.toBeNull();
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
  click(host, "fm-review-meal");
  await settle();
  expect(host.querySelector('[data-testid="fm-review"]')).not.toBeNull();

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
  vi.unstubAllGlobals();
});

describe("Welcome screen removes the separate try-it path", () => {
  it("renders the v2 first-meal call to action and Sign in without any Try it entry", () => {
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

    expect(host.querySelector('[data-testid="fm-get-started"]')?.textContent?.trim()).toBe("Log my first meal");
    expect(host.querySelector('[data-testid="fm-welcome-signin"]')?.textContent?.trim()).toBe("I already have an account");
    expect(host.querySelector("h1")?.textContent).toBe("Log one meal. See what it does for you.");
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

describe("Onboarding v2 first meal: preset by the clock, one tap or search", () => {
  it("presets the meal from the time of day and lets the person switch it", () => {
    const onChoose = vi.fn();
    const { host } = mount(
      withProviders(createElement(FirstMealChooseMeal, { onBack: () => {}, onChoose, onExit: () => {}, now: new Date(2026, 11, 8, 8, 12) })),
    );

    expect(host.querySelector('[data-testid="fm-meal-preset"]')?.textContent).toBe("It’s 8:12 am, so I picked breakfast.");
    expect(host.querySelector("h1")?.textContent).toBe("What did you have for breakfast?");
    expect(host.querySelector('[data-testid="fm-meal-breakfast"]')).toBeNull(); // the picker opens from the chip

    click(host, "fm-meal-chip");
    const breakfast = host.querySelector<HTMLButtonElement>('[data-testid="fm-meal-breakfast"]')!;
    const lunch = host.querySelector<HTMLButtonElement>('[data-testid="fm-meal-lunch"]')!;
    expect(breakfast.getAttribute("aria-checked")).toBe("true");
    expect(lunch.getAttribute("aria-checked")).toBe("false");

    act(() => lunch.click());
    expect(host.querySelector("h1")?.textContent).toBe("What did you have for lunch?");
    expect(host.querySelector('[data-testid="fm-meal-preset"]')?.textContent).toBe("Logging lunch.");

    click(host, "fm-log-a-meal-confirm");
    expect(onChoose).toHaveBeenCalledWith("lunch");
    // The food scale tip moved into Ask Mike.
    expect(host.querySelector('[data-testid="fm-food-scale-tip"]')).toBeNull();
  });

  it("offers six USDA foods for the meal and logs one serving with one tap", () => {
    const onQuickLog = vi.fn();
    const { host } = mount(
      withProviders(createElement(FirstMealChooseMeal, {
        onBack: () => {}, onChoose: () => {}, onExit: () => {}, onQuickLog, now: new Date(2026, 11, 8, 8, 12),
      })),
    );
    const tiles = Array.from(host.querySelectorAll<HTMLButtonElement>(".fm-quick-tile"));
    expect(tiles).toHaveLength(6);
    const oatmeal = host.querySelector<HTMLButtonElement>('[data-testid="fm-quick-usda-173905"]')!;
    // USDA oatmeal cooked with water: 71 kcal / 100 g × 234 g = 166 kcal.
    expect(oatmeal.textContent).toContain("Oatmeal");
    expect(oatmeal.textContent).toContain("1 bowl · 166 kcal");
    act(() => oatmeal.click());
    expect(onQuickLog).toHaveBeenCalledOnce();
    expect(onQuickLog.mock.calls[0][0]).toBe("breakfast");
    expect(onQuickLog.mock.calls[0][1].serving).toEqual({ label: "Serving (234 g)", grams: 234 });
    // No photo card where the on-device scan can't run (the web).
    expect(host.querySelector('[data-testid="fm-scan-photo"]')).toBeNull();
  });
});

describe("Integrated onboarding v2: meal → result → account → Make it yours → reminder", () => {
  it("flows Get started -> first meal -> search -> result -> Keep your dinner sign-up", async () => {
    const events: AnalyticsRecord[] = [];
    const unsubscribe = onAnalyticsEvent((record) => events.push(record));

    try {
      const { host } = mount(withProviders(createElement(FirstMealFlow, {})));
      await settle();

      await reachChooseMeal(host);
      // The test clock is 5:30 pm: dinner.
      expect(host.querySelector('[data-testid="fm-meal-preset"]')?.textContent).toBe("It’s 5:30 pm, so I picked dinner.");

      click(host, "fm-log-a-meal-confirm");
      await logFirstFoodToResult(host);

      expect(host.querySelector('[data-testid="fm-result"] h1')?.textContent).toMatch(/from your dinner$|^Dinner logged\.$/);
      expect(host.querySelector('[data-testid="fm-create-account"]')?.textContent?.trim()).toBe("Save my progress");
      click(host, "fm-create-account");
      await settle();

      expect(host.querySelector('[data-testid="signin-account-card"]')).not.toBeNull();
      expect(host.querySelector("h1")?.textContent).toBe("Keep your dinner");
      expect(host.querySelector(".screen-sub")?.textContent).toBe(
        "Create a free account so today’s log, your streak and Mike’s notes are backed up and synced.",
      );
      expect(host.querySelector(".signin-receipt")?.textContent).toContain("Dinner · 1 food saved for today.");

      // Sign-in tab for existing users remains available and toggles cleanly.
      const tabs = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
      const signinTab = tabs.find((tab) => tab.textContent?.trim() === "Sign in")!;
      const signupTab = tabs.find((tab) => tab.textContent?.trim() === "Sign up")!;
      act(() => signinTab.click());
      expect(host.querySelector("h1")?.textContent).toBe("Sign in");
      act(() => signupTab.click());
      expect(host.querySelector("h1")?.textContent).toBe("Keep your dinner");

      expect(events.some((e) => e.event === "onboarding_welcome_action" && e.properties.action === "get_started")).toBe(true);
      expect(events.some((e) => e.event === "onboarding_step_viewed" && e.properties.step === "choose_meal")).toBe(true);
      expect(
        events.some((e) => e.event === "onboarding_step_completed" && e.properties.step === "choose_meal" && e.properties.meal_slot === "dinner"),
      ).toBe(true);
      expect(events.some((e) => e.event === "onboarding_first_meal_logged" && e.properties.meal_slot === "dinner")).toBe(true);
      expect(events.some((e) => e.event === "onboarding_step_viewed" && e.properties.step === "account")).toBe(true);
    } finally {
      unsubscribe();
    }
  });

  it("one tap logs the meal, then account → Make it yours → Day 1 streak and reminder → Today", async () => {
    const events: AnalyticsRecord[] = [];
    const unsubscribe = onAnalyticsEvent((record) => events.push(record));
    try {
      const { host } = mount(withProviders(createElement(FirstMealFlow, {})));
      await settle();
      await reachChooseMeal(host);

      const firstTile = host.querySelector<HTMLButtonElement>(".fm-quick-tile")!;
      act(() => firstTile.click());
      await settle();
      expect(host.querySelector('[data-testid="fm-result"]')).not.toBeNull();
      expect(events.some((e) => e.event === "onboarding_first_meal_logged" && e.properties.method === "quick_food")).toBe(true);
      // The meal is in the diary already, before any account.
      const saved = JSON.parse(window.localStorage.getItem("bloom:v1") ?? "{}");
      expect(saved.diary?.length).toBe(1);

      click(host, "fm-create-account");
      await settle();
      click(host, "signin-skip-account");
      await settle();
      click(host, "signin-skip-continue");
      await settle();

      expect(host.querySelector('[data-testid="fm-make-it-yours"]')).not.toBeNull();
      expect(host.textContent).toContain("Make the targets yours");
      expect(host.textContent).not.toContain("Foods to leave out");
      click(host, "fm-make-it-yours-skip");
      await settle();

      expect(host.querySelector('[data-testid="fm-reminder"]')).not.toBeNull();
      expect(host.querySelector('[data-testid="fm-streak-card"]')?.textContent).toContain("Day 1 streak");
      // The web can't deliver a reminder: the screen shows the streak only.
      expect(host.querySelector('[data-testid="fm-reminder-enable"]')).toBeNull();
      expect(host.querySelector('[data-testid="fm-reminder-card"]')).toBeNull();
      click(host, "fm-reminder-continue");
      await settle();
      expect(events.some((e) => e.event === "onboarding_step_viewed" && e.properties.step === "personalize")).toBe(true);
      expect(events.some((e) => e.event === "onboarding_step_viewed" && e.properties.step === "reminders")).toBe(true);
      expect(events.some((e) => e.event === "onboarding_reminder_done")).toBe(true);
      // "Completed" means the whole walkthrough, reported once, at the end.
      const completed = events.filter((e) => e.event === "onboarding_completed");
      expect(completed).toHaveLength(1);
      expect(completed[0].properties).toMatchObject({ had_first_meal: true, auth_mode: "guest_skipped", from_you: false });
    } finally {
      unsubscribe();
    }
  });

  it("Make it yours opens the setup, and the setup ends on the reminder", async () => {
    const { host } = mount(withProviders(createElement(FirstMealFlow, {})));
    await settle();
    await reachChooseMeal(host);
    act(() => host.querySelector<HTMLButtonElement>(".fm-quick-tile")!.click());
    await settle();
    click(host, "fm-create-account");
    await settle();
    click(host, "signin-skip-account");
    await settle();
    click(host, "signin-skip-continue");
    await settle();

    click(host, "fm-make-it-yours-start");
    await settle();
    expect(host.querySelector('[data-testid="nutrition-setup"]')?.getAttribute("data-step")).toBe("profile");
    click(host, "ns-skip-for-now");
    click(host, "ns-activity-skip");
    await settle();
    expect(host.querySelector('[data-testid="nutrition-setup"]')).toBeNull();
    expect(host.querySelector('[data-testid="fm-reminder"]')).not.toBeNull();
  });

  it("skipping the meal never shows the post-meal screens: account, then Today", async () => {
    const { host } = mount(withProviders(createElement(FirstMealFlow, {})));
    await settle();
    await reachChooseMeal(host);
    click(host, "fm-not-eaten-yet");
    await settle();
    click(host, "signin-skip-account");
    await settle();
    click(host, "signin-skip-continue");
    await settle();
    expect(host.querySelector('[data-testid="fm-make-it-yours"]')).toBeNull();
    expect(host.querySelector('[data-testid="fm-reminder"]')).toBeNull();
    expect(host.textContent).not.toContain("Saved. Now let’s make the numbers yours.");
  });

  it("a second tap while the result loads never logs a second meal", async () => {
    const { host } = mount(withProviders(createElement(FirstMealFlow, {})));
    await settle();
    await reachChooseMeal(host);
    const tiles = Array.from(host.querySelectorAll<HTMLButtonElement>(".fm-quick-tile"));
    act(() => {
      tiles[0]!.click();
      tiles[1]!.click();
    });
    await settle();
    const saved = JSON.parse(window.localStorage.getItem("bloom:v1") ?? "{}");
    expect(saved.diary?.length).toBe(1);
  });

  it("frames sign-up honestly when the person skips the meal", async () => {
    const skipped = mount(withProviders(createElement(FirstMealFlow, {})));
    await settle();
    await reachChooseMeal(skipped.host);
    click(skipped.host, "fm-not-eaten-yet");
    await settle();

    expect(skipped.host.querySelector("h1")?.textContent).toBe("Create your account");
    expect(skipped.host.querySelector(".screen-sub")).toBeNull();
    expect(skipped.host.querySelector(".signin-receipt")).toBeNull();
  });

  it("does not change SigninScreen signup subtitle behavior outside onboarding mode", () => {
    const { host } = mount(
      withProviders(createElement(SigninScreen, { initialMode: "signup", subtitle: "Hidden outside onboarding" })),
    );

    expect(host.querySelector("h1")?.textContent).toBe("Create your account");
    expect(host.querySelector(".screen-sub")).toBeNull();
  });
});
