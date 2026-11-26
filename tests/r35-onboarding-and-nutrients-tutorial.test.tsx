import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PreferencesScreen } from "../src/components/PreferencesScreen";
import { NutrientsScreen } from "../src/components/NutrientsScreen";
import { NutritionSetup } from "../src/components/nutrition-setup/NutritionSetup";
import { FirstMealWelcome } from "../src/components/firstmeal/FirstMealWelcome";
import { ReferenceSettings } from "../src/components/reference/ReferenceSettings";
import {
  hasSeenNutrientsTutorial,
  NUTRIENTS_TUTORIAL_SEEN_KEY,
} from "../src/components/EssentialNutrientsTutorial";
import { STORAGE_KEY } from "../src/lib/storage";
import { loadProfile } from "../src/lib/nutrientReference";
import { signUpWithEmail } from "../src/lib/supabaseAuth";
import { QuickLogScreen } from "../src/components/QuickLogScreen";

function mount(node: ReactNode): { host: HTMLElement; unmount: () => void } {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prev = env.IS_REACT_ACT_ENVIRONMENT;
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => root.render(createElement(AuthProvider, null, createElement(AppStateProvider, null, node))));
  return {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
      env.IS_REACT_ACT_ENVIRONMENT = prev;
    },
  };
}

let mounted: ReturnType<typeof mount> | null = null;

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe("R35 — Sample diary removed", () => {
  it("omits Load sample diary from Preferences while keeping Foods to leave out", () => {
    mounted = mount(createElement(PreferencesScreen));
    const text = mounted.host.textContent ?? "";
    expect(text).not.toMatch(/load sample diary/i);
    expect(text).not.toMatch(/try it with sample data/i);
    expect(text).toContain("Foods to leave out");
  });
});

describe("R35 — Decluttered Make it yours & onboarding Foods to leave out", () => {
  it("shows concise Make it yours copy and transitions to Foods to leave out persisting preferences", () => {
    let finished = false;
    mounted = mount(createElement(NutritionSetup, { onFinish: () => { finished = true; } }));
    const step1Text = mounted.host.textContent ?? "";
    expect(step1Text).toContain("Make it yours");
    expect(step1Text).not.toContain("You can log food and see nutrient references without a profile.");
    expect(step1Text).not.toContain("Skip and return to welcome");

    const skipBtn = mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-skip-for-now"]');
    expect(skipBtn).not.toBeNull();
    act(() => skipBtn!.click());

    const step2Text = mounted.host.textContent ?? "";
    expect(step2Text).toContain("Foods to leave out");
    const exclusionsTrigger = mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-exclusions-select"]');
    expect(exclusionsTrigger).not.toBeNull();
    act(() => exclusionsTrigger!.click());
    const dairyOption = document.querySelector<HTMLButtonElement>(
      '[data-testid="ns-exclusions-select-listbox"] [role="option"][data-value="dairy"]',
    );
    expect(dairyOption).not.toBeNull();
    act(() => dairyOption!.click());

    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    expect(saved.preferences?.exclusions).toContain("dairy");
    expect(finished).toBe(false);

    // Continuing from Foods to leave out finishes setup directly (no interrupting Apple Health detour)
    const continueBtn = mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-exclusions-continue"]');
    expect(continueBtn).not.toBeNull();
    act(() => continueBtn!.click());
    expect(finished).toBe(true);
  });

  it("hides redundant Sign in row on You when signed in and keeps ReferenceSettings Back accessible", async () => {
    const signed = await signUpWithEmail("maya@example.com", "mikeapp123");
    expect(signed.ok).toBe(true);
    mounted = mount(createElement(PreferencesScreen));
    const text = mounted.host.textContent ?? "";
    expect(text).toContain("maya@example.com");
    const signInRow = Array.from(mounted.host.querySelectorAll("button.settings-row")).find((b) =>
      b.textContent?.startsWith("Sign in"),
    );
    expect(signInRow).toBeUndefined();

    mounted.unmount();
    let closed = false;
    mounted = mount(
      createElement(ReferenceSettings, {
        profile: {},
        onSave: () => null,
        onClose: () => { closed = true; },
      }),
    );
    const heading = mounted.host.querySelector("h1");
    expect(heading?.textContent).toBe("Nutrient references");
    const backButtons = Array.from(mounted.host.querySelectorAll("button")).filter((b) => b.textContent?.trim() === "Back");
    expect(backButtons.length).toBeGreaterThanOrEqual(2);
    act(() => backButtons[0]!.click());
    expect(closed).toBe(true);
  });

  it("removes guest bypass from first-run Welcome", () => {
    mounted = mount(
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
    const text = mounted.host.textContent ?? "";
    expect(text).toContain("Better eating");
    expect(text).toContain("Get started");
    expect(text).toContain("Already have an account? Sign in");
    expect(text).not.toMatch(/continue as guest/i);
    expect(text).not.toMatch(/go to diary/i);

    const heroCard = mounted.host.querySelector<HTMLButtonElement>('[data-testid="lf-hero-card"]');
    expect(heroCard).not.toBeNull();
    expect(heroCard!.getAttribute("aria-pressed")).toBe("false");
    act(() => heroCard!.click());
    expect(heroCard!.getAttribute("aria-pressed")).toBe("true");
    expect(mounted.host.textContent).toContain("Avocado sourdough");
    expect(mounted.host.textContent).toContain("Sourdough");
    expect(mounted.host.textContent).toContain("136 kcal");
    expect(heroCard!.getAttribute("aria-label")).toContain("Carbs 35 grams, Fat 18 grams, Protein 14 grams");
  });

  it("R41 P0-1 regression: tapping the collapsed hero card always counts to 346 kcal and never loops unattended", () => {
    vi.useFakeTimers();
    try {
      mounted = mount(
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
      const heroCard = mounted.host.querySelector<HTMLButtonElement>('[data-testid="lf-hero-card"]')!;
      // Tap immediately while still in collage state
      act(() => heroCard.click());
      expect(heroCard.getAttribute("aria-pressed")).toBe("true");

      // Advance past the 520 ms calorie roll-up
      act(() => { vi.advanceTimersByTime(800); });
      const kcalEl = mounted.host.querySelector(".lf-hero-kcal strong");
      expect(kcalEl?.textContent).toBe("346");

      // Wait 15 seconds: must NOT auto-collapse unattended (P1-3)
      act(() => { vi.advanceTimersByTime(15_000); });
      expect(heroCard.getAttribute("aria-pressed")).toBe("true");
      expect(kcalEl?.textContent).toBe("346");

      // User tap collapses and re-expanding immediately shows 346 (no 0 kcal glitch)
      act(() => heroCard.click());
      expect(heroCard.getAttribute("aria-pressed")).toBe("false");
      act(() => heroCard.click());
      expect(heroCard.getAttribute("aria-pressed")).toBe("true");
      expect(mounted.host.querySelector(".lf-hero-kcal strong")?.textContent).toBe("346");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("R35 — Essential Nutrients Tutorial", () => {
  it("auto-opens on first Nutrients visit, steps through all 6 essential cards, persists seen flag, and replays on tap", () => {
    expect(hasSeenNutrientsTutorial()).toBe(false);
    mounted = mount(createElement(NutrientsScreen));

    const dialog = document.body.querySelector('[data-testid="nutrients-tutorial"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain("1 of 6");
    expect(dialog!.textContent).toContain("How Mike tracks nutrients");

    // Step through all 6 steps to completion
    for (let step = 1; step <= 5; step++) {
      const nextBtn = Array.from(dialog!.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Next");
      expect(nextBtn).toBeDefined();
      act(() => nextBtn!.click());
    }
    expect(dialog!.textContent).toContain("6 of 6");
    const doneBtn = Array.from(dialog!.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Explore my nutrients");
    expect(doneBtn).toBeDefined();
    act(() => doneBtn!.click());

    expect(document.body.querySelector('[data-testid="nutrients-tutorial"]')).toBeNull();
    expect(window.localStorage.getItem(NUTRIENTS_TUTORIAL_SEEN_KEY)).toBe("1");

    // Replays cleanly via the Essential nutrients guide button
    const replayBtn = mounted.host.querySelector<HTMLButtonElement>('[data-testid="open-nutrients-tutorial"]');
    expect(replayBtn).not.toBeNull();
    act(() => replayBtn!.click());
    expect(document.body.querySelector('[data-testid="nutrients-tutorial"]')).not.toBeNull();
  });
});

describe("R52 — Categorized onboarding with Imperial (ft/in, lb) & Metric (cm, kg) + matching X close", () => {
  it("walks through Age+Gender, Height (ft/in & cm), Weight+Activity, and persists exact metric profile", () => {
    let savedFlag: boolean | null = null;
    mounted = mount(createElement(NutritionSetup, { onFinish: (saved) => { savedFlag = saved; } }));

    // Step 1: About you (Age & Gender only — no height/weight wall)
    const ageTrigger = mounted.host.querySelector<HTMLButtonElement>('button#ns-age[role="combobox"]');
    expect(ageTrigger).not.toBeNull();
    expect(mounted.host.querySelector("#ns-height-ft")).toBeNull();
    expect(mounted.host.querySelector("#ns-weight")).toBeNull();

    const setInput = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      act(() => {
        setter.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    // #ns-age is now a MikeSelect combobox: open it and pick "29 years" from
    // the portalled listbox (options start at 18, so 17 can no longer be typed).
    act(() => ageTrigger!.click());
    const ageOption = document.querySelector<HTMLButtonElement>(
      '[data-testid="ns-age-select-listbox"] [role="option"][data-value="29"]',
    );
    expect(ageOption).not.toBeNull();
    expect(ageOption!.textContent).toContain("29 years");
    act(() => ageOption!.click());
    const maleBtn = Array.from(mounted.host.querySelectorAll<HTMLButtonElement>('[role="radio"]'))
      .find((b) => b.textContent?.trim() === "Male");
    expect(maleBtn).toBeDefined();
    act(() => maleBtn!.click());
    act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-about-continue"]')!.click());

    // Step 2: Height with Imperial (ft & in) default and Metric (cm) toggle
    expect(mounted.host.textContent).toContain("How tall are you?");
    const ftInput = mounted.host.querySelector<HTMLInputElement>("#ns-height-ft")!;
    const inInput = mounted.host.querySelector<HTMLInputElement>("#ns-height-in")!;
    expect(ftInput).not.toBeNull();
    expect(inInput).not.toBeNull();
    setInput(ftInput, "5");
    setInput(inInput, "10");
    // Switching to Metric converts 5 ft 10 in -> ~177.8 cm and switching back keeps 5 ft 10 in
    act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-unit-metric"]')!.click());
    expect(mounted.host.querySelector<HTMLInputElement>("#ns-height-cm")?.value).toBe("177.8");
    act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-unit-imperial"]')!.click());
    expect(mounted.host.querySelector<HTMLInputElement>("#ns-height-ft")?.value).toBe("5");
    expect(mounted.host.querySelector<HTMLInputElement>("#ns-height-in")?.value).toBe("10");
    act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-height-continue"]')!.click());

    // Step 3: Weight & Activity synced to Imperial (lb)
    expect(mounted.host.textContent).toContain("What’s your weight?");
    expect(mounted.host.textContent).toContain("Weight (lb)");
    // Mike stays completely silent until the user clicks an activity level
    expect(mounted.host.querySelector('[data-testid="ns-activity-speech"]')).toBeNull();

    setInput(mounted.host.querySelector<HTMLInputElement>("#ns-weight")!, "165");
    const clickActivity = (label: string) => {
      const btn = Array.from(mounted!.host.querySelectorAll<HTMLButtonElement>('[role="radio"]'))
        .find((b) => b.textContent?.includes(label));
      expect(btn).toBeDefined();
      act(() => btn!.click());
    };

    clickActivity("Mostly sedentary");
    expect(mounted.host.querySelector('[data-testid="ns-activity-speech"]')?.textContent).toContain("desk job");
    clickActivity("Lightly active");
    expect(mounted.host.querySelector('[data-testid="ns-activity-speech"]')?.textContent).toContain("1–3 days");
    clickActivity("Very active");
    expect(mounted.host.querySelector('[data-testid="ns-activity-speech"]')?.textContent).toContain("6–7 days");
    // Clicking the selected activity again deselects it and silences Mike
    clickActivity("Very active");
    expect(mounted.host.querySelector('[data-testid="ns-activity-speech"]')).toBeNull();

    clickActivity("Moderately active");
    expect(mounted.host.querySelector('[data-testid="ns-activity-speech"]')?.textContent).toContain("3–5 days");
    expect(mounted.host.querySelector('[data-testid="nutrition-profile-preview"]')).not.toBeNull();
    act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-weight-continue"]')!.click());

    // Step 4: Exclusions -> finish
    expect(mounted.host.textContent).toContain("Foods to leave out");
    act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-exclusions-none"]')!.click());
    expect(savedFlag).toBe(true);

    const saved = loadProfile().profile;
    expect(saved.age).toBe(29);
    expect(saved.sex).toBe("male");
    expect(Math.round(saved.heightCm ?? 0)).toBe(178);
    expect(Math.round(saved.weightKg ?? 0)).toBe(75);
    expect(saved.activity).toBe("moderate");
  });

  it("renders a matching X close icon button on Quick log with accessible Close label", () => {
    mounted = mount(createElement(QuickLogScreen));
    const closeBtn = mounted.host.querySelector<HTMLButtonElement>('button.mike-close-btn[aria-label="Close"]');
    expect(closeBtn).not.toBeNull();
    expect(closeBtn?.querySelector("svg")).not.toBeNull();
    expect(closeBtn?.textContent?.trim()).toBe("");
  });
});
