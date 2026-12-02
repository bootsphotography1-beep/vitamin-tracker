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

/** Advance from Welcome through Name + NutritionSetup to the Choose Meal step. */
async function reachChooseMeal(host: HTMLElement): Promise<void> {
  click(host, "fm-get-started");
  await settle();
  expect(host.querySelector('[data-testid="fm-name-step"]')).not.toBeNull();

  click(host, "fm-name-continue");
  await settle();
  await passJourney(host);
  expect(host.querySelector('[data-testid="nutrition-setup"]')).not.toBeNull();

  click(host, "ns-skip-for-now");
  click(host, "ns-activity-skip");
  click(host, "ns-exclusions-none");
  await settle();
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

describe("Integrated onboarding flow through meal logging to sign-up", () => {
  it("flows Get started -> setup -> Breakfast pre-selected -> log -> result -> Keep your breakfast sign-up", async () => {
    const events: AnalyticsRecord[] = [];
    const unsubscribe = onAnalyticsEvent((record) => events.push(record));

    try {
      const { host } = mount(withProviders(createElement(FirstMealFlow, {})));
      await settle();

      await reachChooseMeal(host);

      const breakfast = host.querySelector<HTMLButtonElement>('[data-testid="fm-meal-breakfast"]')!;
      expect(breakfast.getAttribute("aria-checked")).toBe("true");

      // Confirm Breakfast directly without having to click a meal option first.
      click(host, "fm-log-a-meal-confirm");
      await logFirstFoodToResult(host);

      expect(host.querySelector('[data-testid="fm-result"] h1')?.textContent).toBe("Breakfast logged.");
      click(host, "fm-create-account");
      await settle();

      expect(host.querySelector('[data-testid="signin-account-card"]')).not.toBeNull();
      expect(host.querySelector("h1")?.textContent).toBe("Keep your breakfast");
      expect(host.querySelector(".screen-sub")?.textContent).toBe(
        "Create your account to keep today’s log.",
      );
      expect(host.querySelector(".signin-receipt")?.textContent).toContain("Breakfast · 1 food saved for today.");

      // Sign-in tab for existing users remains available and toggles cleanly.
      const tabs = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
      const signinTab = tabs.find((tab) => tab.textContent?.trim() === "Sign in")!;
      const signupTab = tabs.find((tab) => tab.textContent?.trim() === "Sign up")!;
      expect(signinTab).toBeDefined();

      act(() => signinTab.click());
      expect(host.querySelector("h1")?.textContent).toBe("Sign in");
      expect(host.querySelector(".screen-sub")?.textContent).toBe("Sign in to pick up where you left off.");
      expect(host.querySelector(".signin-receipt")?.textContent).toContain("Breakfast · 1 food saved for today.");

      act(() => signupTab.click());
      expect(host.querySelector("h1")?.textContent).toBe("Keep your breakfast");
      expect(host.querySelector(".screen-sub")?.textContent).toBe(
        "Create your account to keep today’s log.",
      );

      // Existing onboarding analytics events fire cleanly across the integrated flow.
      expect(events.some((e) => e.event === "onboarding_welcome_action" && e.properties.action === "get_started")).toBe(
        true,
      );
      expect(events.some((e) => e.event === "onboarding_step_viewed" && e.properties.step === "choose_meal")).toBe(true);
      expect(
        events.some(
          (e) =>
            e.event === "onboarding_step_completed" &&
            e.properties.step === "choose_meal" &&
            e.properties.meal_slot === "breakfast",
        ),
      ).toBe(true);
      expect(
        events.some((e) => e.event === "onboarding_first_meal_logged" && e.properties.meal_slot === "breakfast"),
      ).toBe(true);
      expect(events.some((e) => e.event === "onboarding_step_viewed" && e.properties.step === "account")).toBe(true);
    } finally {
      unsubscribe();
    }
  });

  it("frames sign-up honestly when the user switches to Lunch or skips the meal", async () => {
    const { host } = mount(withProviders(createElement(FirstMealFlow, {})));
    await settle();

    await reachChooseMeal(host);
    click(host, "fm-meal-lunch");
    click(host, "fm-log-a-meal-confirm");
    await logFirstFoodToResult(host);

    click(host, "fm-create-account");
    await settle();

    expect(host.querySelector("h1")?.textContent).toBe("Keep your lunch");
    expect(host.querySelector(".screen-sub")?.textContent).toBe(
      "Create your account to keep today’s log.",
    );
    expect(host.querySelector(".signin-receipt")?.textContent).toContain("Lunch · 1 food saved for today.");

    mounted?.unmount();
    mounted = undefined;
    window.localStorage.clear();

    const skipped = mount(withProviders(createElement(FirstMealFlow, {})));
    await settle();
    await reachChooseMeal(skipped.host);
    click(skipped.host, "fm-not-eaten-yet");
    await settle();

    expect(skipped.host.querySelector("h1")?.textContent).toBe("Create your account");
    expect(skipped.host.querySelector(".screen-sub")).toBeNull();
    expect(skipped.host.querySelector(".signin-receipt")).toBeNull();
  });

  it("includes targets in sign-up subcopy only when a nutrition profile was saved (even if firstName was entered)", async () => {
    // 1. Entering only firstName and skipping profile setup keeps the log-only copy.
    const nameOnly = mount(withProviders(createElement(FirstMealFlow, {})));
    await settle();
    click(nameOnly.host, "fm-get-started");
    await settle();

    const nameInput = nameOnly.host.querySelector<HTMLInputElement>('[data-testid="fm-first-name-input"]')!;
    setInputValue(nameInput, "Alex");
    click(nameOnly.host, "fm-name-continue");
    await settle();
    await passJourney(nameOnly.host);
    click(nameOnly.host, "ns-skip-for-now");
    click(nameOnly.host, "ns-activity-skip");
    click(nameOnly.host, "ns-exclusions-none");
    await settle();

    click(nameOnly.host, "fm-log-a-meal-confirm");
    await logFirstFoodToResult(nameOnly.host);
    click(nameOnly.host, "fm-create-account");
    await settle();

    expect(nameOnly.host.querySelector(".screen-sub")?.textContent).toBe(
      "Create your account to keep today’s log.",
    );

    mounted?.unmount();
    mounted = undefined;
    window.localStorage.clear();

    // 2. Completing nutrition profile setup shows the targets copy.
    const withProfile = mount(withProviders(createElement(FirstMealFlow, {})));
    await settle();
    click(withProfile.host, "fm-get-started");
    await settle();
    click(withProfile.host, "fm-name-skip");
    await settle();
    await passJourney(withProfile.host);

    setInputValue(withProfile.host.querySelector<HTMLInputElement>('[data-testid="ns-age-input"]')!, "30");
    const maleRadio = Array.from(withProfile.host.querySelectorAll<HTMLButtonElement>('[role="radio"]'))
      .find((el) => el.textContent?.includes("Male"))!;
    act(() => maleRadio.click());
    click(withProfile.host, "ns-about-continue");

    setInputValue(withProfile.host.querySelector<HTMLInputElement>("#ns-height-ft")!, "5");
    setInputValue(withProfile.host.querySelector<HTMLInputElement>("#ns-height-in")!, "10");
    click(withProfile.host, "ns-height-continue");

    setInputValue(withProfile.host.querySelector<HTMLInputElement>("#ns-weight")!, "170");
    click(withProfile.host, "ns-weight-continue");
    click(withProfile.host, "ns-goal-continue");
    click(withProfile.host, "ns-activity-manual");
    click(withProfile.host, "ns-activity-option-moderate");
    click(withProfile.host, "ns-activity-continue");
    click(withProfile.host, "ns-exclusions-none");
    await settle();

    click(withProfile.host, "fm-log-a-meal-confirm");
    await logFirstFoodToResult(withProfile.host);
    click(withProfile.host, "fm-create-account");
    await settle();

    expect(withProfile.host.querySelector(".screen-sub")?.textContent).toBe(
      "Create your account to keep today’s log and your targets.",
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
