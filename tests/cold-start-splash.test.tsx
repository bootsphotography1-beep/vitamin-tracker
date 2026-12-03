import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COLD_START_FADE_MS,
  COLD_START_MIN_MS,
  ColdStartSplash,
  resetColdStartSplashForTest,
  shouldShowColdStartSplash,
} from "../src/components/ColdStartSplash";

const SPLASH = '[data-testid="cold-start-splash"]';
let host: HTMLDivElement;
let root: Root;

function mockReducedMotion(reduced: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduced && query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  }));
}

function render(ready: boolean, onDone?: () => void) {
  act(() => root.render(<ColdStartSplash ready={ready} onDone={onDone} hold={false} />));
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

const splash = () => host.querySelector(SPLASH);

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  mockReducedMotion(false);
  resetColdStartSplashForTest();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("cold-start splash", () => {
  it("exports the spec timings", () => {
    expect(COLD_START_MIN_MS).toBe(600);
    expect(COLD_START_FADE_MS).toBe(240);
  });

  it("shows the canvas, mascot, wordmark and three dots", () => {
    render(false);
    expect(splash()).not.toBeNull();
    expect(host.querySelector(".cold-start-splash__glow")).not.toBeNull();
    expect(host.querySelector('[data-testid="cold-start-mascot"] svg')).not.toBeNull();
    expect(host.querySelector(".cold-start-splash__wordmark")?.textContent).toBe("Mike");
    expect(host.querySelectorAll(".cold-start-splash__dot")).toHaveLength(3);
  });

  it.each([0, 100])("holds the minimum 600 ms even when the app is ready at %i ms", (readyAt) => {
    render(false);
    advance(readyAt);
    render(true);
    advance(COLD_START_MIN_MS - readyAt - 1);
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
    advance(1);
    expect(splash()?.getAttribute("data-phase")).toBe("fading");
  });

  it("holds past 600 ms until ready becomes true", () => {
    render(false);
    advance(COLD_START_MIN_MS + 2000);
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
    render(true);
    expect(splash()?.getAttribute("data-phase")).toBe("fading");
  });

  it("cross-fades out in 240 ms before unmounting", () => {
    const onDone = vi.fn();
    render(true, onDone);
    advance(COLD_START_MIN_MS);
    const el = splash() as HTMLElement;
    expect(el.getAttribute("data-phase")).toBe("fading");
    expect(el.style.transitionDuration).toBe("240ms");
    advance(COLD_START_FADE_MS - 1);
    expect(splash()).not.toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    advance(1);
    expect(splash()).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("stays up while held (?splash=1)", () => {
    act(() => root.render(<ColdStartSplash ready hold />));
    advance(COLD_START_MIN_MS + COLD_START_FADE_MS + 5000);
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
  });

  it("skips the splash completely on a warm launch", () => {
    expect(shouldShowColdStartSplash()).toBe(true);
    render(true);
    advance(COLD_START_MIN_MS);
    advance(COLD_START_FADE_MS);
    expect(splash()).toBeNull();
    expect(shouldShowColdStartSplash()).toBe(false);

    // A remount in the same JS context is a warm launch.
    const onDone = vi.fn();
    act(() => root.unmount());
    root = createRoot(host);
    render(false, onDone);
    expect(splash()).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("is still under Reduce Motion", () => {
    mockReducedMotion(true);
    render(false);
    expect(splash()?.getAttribute("data-motion")).toBe("still");
    expect(splash()?.classList.contains("is-still")).toBe(true);
  });

  it("animates when Reduce Motion is off", () => {
    render(false);
    expect(splash()?.getAttribute("data-motion")).toBe("animated");
    expect(splash()?.classList.contains("is-still")).toBe(false);
  });
});

describe("cold-start splash styles", () => {
  const css = readFileSync("src/styles/cold-start-splash.css", "utf8");

  it("has no rules or borders", () => {
    expect(css).not.toContain("--mike-rule");
    expect(css).not.toMatch(/border(?:-(?:top|bottom|left|right))?\s*:\s*(?!0|none)/);
  });

  it("stills the hop and pulse under prefers-reduced-motion", () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*cold-start-splash__mascot[\s\S]*animation: none/);
    expect(css).toContain("260px");
    expect(css).toContain("blur(40px)");
  });
});
