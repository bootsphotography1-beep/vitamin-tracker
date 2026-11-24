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
import { signUpWithEmail } from "../src/lib/supabaseAuth";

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
    const dairyChip = Array.from(mounted.host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Dairy");
    expect(dairyChip).toBeDefined();
    act(() => dairyChip!.click());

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
