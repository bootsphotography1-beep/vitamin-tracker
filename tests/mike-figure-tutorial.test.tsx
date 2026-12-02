// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot, type Root } from "react-dom/client";
import { foodPhotoFor, firstFoodPhoto } from "../src/lib/foodPhotos";
import {
  POST_ONBOARDING_HELP_KEY,
  dismissPostOnboardingHelp,
  resetPostOnboardingHelp,
  shouldShowPostOnboardingHelp,
} from "../src/lib/foodScalePicks";
import { MIKE_FIGURE_EXPRESSIONS, MikeFigure } from "../src/components/motion/MikeFigure";
import { SpotlightTutorial, TUTORIAL_STEPS } from "../src/components/SpotlightTutorial";
import { PostOnboardingHelpCoach } from "../src/components/PostOnboardingHelpCoach";
import * as haptics from "../src/lib/haptics";
import { cssSection } from "./cssSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FIGURE_CSS = cssSection("mike-figure");
const HELP_CSS = cssSection("mike-help");

describe("food photos", () => {
  it("maps the bundled photos to their foods", () => {
    expect(foodPhotoFor("Guacamole cups")).toMatch(/guacamole-cup/);
    expect(foodPhotoFor({ id: "guac-cups" })).toMatch(/guacamole-cup/);
    expect(foodPhotoFor("Pumpkin seeds · 30 g")).toMatch(/pumpkin-seeds/);
    expect(foodPhotoFor("Greek yogurt + kiwi")).toMatch(/greek-yogurt-kiwi/);
    expect(foodPhotoFor({ id: "greek-yogurt-kiwi" })).toMatch(/greek-yogurt-kiwi/);
    expect(foodPhotoFor("Yogurt with berries and oats")).toMatch(/yogurt-berries-oats/);
    expect(foodPhotoFor("Salmon spinach bowl")).toMatch(/salmon-spinach/);
    expect(foodPhotoFor("Salmon rice bowl")).toMatch(/salmon-bowl/);
  });

  it("returns null when no photo exists, so callers draw the neutral glyph", () => {
    expect(foodPhotoFor("Chicken thigh")).toBeNull();
    expect(foodPhotoFor("Salmon")).toBeNull();
    expect(foodPhotoFor("Plain yogurt")).toBeNull();
    expect(foodPhotoFor("")).toBeNull();
    expect(foodPhotoFor(undefined)).toBeNull();
  });

  it("firstFoodPhoto takes the first candidate that has a photo", () => {
    expect(firstFoodPhoto(["Chicken", "Guacamole", null])).toMatch(/guacamole-cup/);
    expect(firstFoodPhoto(["Chicken", undefined])).toBeNull();
  });
});

describe("MikeFigure", () => {
  it("renders all six expressions as the original green mascot, labelled", () => {
    expect(MIKE_FIGURE_EXPRESSIONS).toEqual(["happy", "wave", "celebrate", "curious", "sleepy", "thinking"]);
    for (const expression of MIKE_FIGURE_EXPRESSIONS) {
      const markup = renderToStaticMarkup(<MikeFigure expression={expression} size={60} />);
      expect(markup).toContain(`aria-label="Mike, ${expression}"`);
      expect(markup).toContain(`data-expression="${expression}"`);
      expect(markup).toContain("<svg");
      expect(markup).toContain("mike-mascot");
    }
  });

  it("uses the Thinking pose for the thinking state and honours size and className", () => {
    const markup = renderToStaticMarkup(<MikeFigure expression="thinking" size={48} className="extra" />);
    expect(markup).toContain('data-expression="thinking"');
    expect(markup).toContain("extra");
    expect(markup).toContain("width:48px");
  });

  it("bobs 2px over 4s, blinks every 6s and hops 6px, then is static under reduced motion", () => {
    expect(FIGURE_CSS).toMatch(/@keyframes mike-figure-bob[\s\S]*translateY\(-2px\)/);
    expect(FIGURE_CSS).toMatch(/animation: mike-figure-bob 4s/);
    expect(FIGURE_CSS).toMatch(/animation: mike-figure-blink 6s/);
    expect(FIGURE_CSS).toMatch(/@keyframes mike-figure-hop[\s\S]*translateY\(-6px\)/);
    expect(FIGURE_CSS).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*animation: none !important/);
  });

  it("keeps the figure CSS on tokens, with no gradients or hard-coded hex colours", () => {
    expect(FIGURE_CSS).not.toMatch(/gradient\(/);
    expect(FIGURE_CSS).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    expect(FIGURE_CSS).not.toMatch(/backdrop-filter/);
  });

  it("hops and fires a light haptic on tap", () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(haptics, "haptic");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => root.render(<MikeFigure expression="happy" />));
    const figure = container.querySelector<HTMLElement>('[role="img"]')!;
    act(() => figure.click());
    expect(spy).toHaveBeenCalledWith("light");
    act(() => {
      vi.runOnlyPendingTimers();
    });
    act(() => root.unmount());
    container.remove();
    spy.mockRestore();
    vi.useRealTimers();
  });
});

describe("post-onboarding tutorial flag", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => window.localStorage.clear());

  it("replay resets the flag to pending after the tutorial was seen", () => {
    dismissPostOnboardingHelp();
    expect(window.localStorage.getItem(POST_ONBOARDING_HELP_KEY)).toBe("seen");
    expect(shouldShowPostOnboardingHelp()).toBe(false);
    resetPostOnboardingHelp();
    expect(shouldShowPostOnboardingHelp()).toBe(true);
  });
});

describe("SpotlightTutorial", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const card = () => document.querySelector<HTMLElement>('[data-testid="spotlight-card"]');
  const next = () => document.querySelector<HTMLButtonElement>('[data-testid="spotlight-next"]')!;
  const skip = () => document.querySelector<HTMLButtonElement>('[data-testid="spotlight-skip"]')!;

  it("has exactly four steps covering score, calories and macros, midday check-in and + logging", () => {
    expect(TUTORIAL_STEPS).toHaveLength(4);
    expect(TUTORIAL_STEPS.map((step) => step.target)).toEqual([
      '[data-tour="score-ring"]',
      '[data-tour="calories-macros"]',
      '[data-tour="midday-checkin"]',
      '[data-tour="log-plus"]',
    ]);
    expect(TUTORIAL_STEPS.map((step) => step.pose)).toEqual(["wave", "happy", "curious", "celebrate"]);
  });

  it("walks through four steps with Next, then finishes on Start logging", () => {
    const onFinish = vi.fn();
    const spy = vi.spyOn(haptics, "haptic");
    act(() => root.render(<SpotlightTutorial onFinish={onFinish} />));

    expect(card()?.dataset.step).toBe("1");
    expect(document.body.textContent).toContain("1 of 4");
    act(() => next().click());
    expect(card()?.dataset.step).toBe("2");
    act(() => next().click());
    expect(card()?.dataset.step).toBe("3");
    act(() => next().click());
    expect(card()?.dataset.step).toBe("4");
    expect(next().textContent).toBe("Start logging");
    expect(onFinish).not.toHaveBeenCalled();
    act(() => next().click());
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith("light");
    spy.mockRestore();
  });

  it("Skip finishes immediately from any step", () => {
    const onFinish = vi.fn();
    act(() => root.render(<SpotlightTutorial onFinish={onFinish} />));
    act(() => next().click());
    act(() => skip().click());
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it("the post-onboarding coach shows once and restarts from step 1 when replayed", () => {
    const onDismiss = vi.fn();
    act(() => root.render(<PostOnboardingHelpCoach onDismiss={onDismiss} />));
    act(() => next().click());
    act(() => next().click());
    expect(card()?.dataset.step).toBe("3");
    act(() => {
      window.dispatchEvent(new Event("mike:open-tutorial"));
    });
    expect(card()?.dataset.step).toBe("1");
    act(() => skip().click());
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("keeps the dialog usable without a Today anchor, with no spotlight hole", () => {
    act(() => root.render(<SpotlightTutorial onFinish={() => {}} />));
    expect(document.querySelector('[data-testid="spotlight-hole"]')).toBeNull();
    expect(card()?.getAttribute("role")).toBe("dialog");
  });

  it("keeps the tutorial CSS on tokens, with no gradients or hard-coded colours in the new rules", () => {
    const tourRules = HELP_CSS.slice(HELP_CSS.indexOf("Spotlight tutorial"));
    expect(tourRules).not.toMatch(/gradient\(/);
    expect(tourRules).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    expect(tourRules).not.toMatch(/backdrop-filter/);
  });
});
