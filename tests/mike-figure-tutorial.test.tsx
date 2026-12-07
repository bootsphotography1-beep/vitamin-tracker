// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot, type Root } from "react-dom/client";
import { foodPhotoFor, firstFoodPhoto } from "../src/lib/foodPhotos";
import { MIKE_FIGURE_EXPRESSIONS, MikeFigure } from "../src/components/motion/MikeFigure";
import * as haptics from "../src/lib/haptics";
import { cssSection } from "./cssSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FIGURE_CSS = cssSection("mike-figure");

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

