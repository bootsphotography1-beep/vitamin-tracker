// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { NutritionSetup } from "../src/components/nutrition-setup/NutritionSetup";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(node: ReactElement) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  return {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

function withProviders(node: ReactElement) {
  return createElement(
    AuthProvider,
    null,
    createElement(AppStateProvider, null, createElement(ReminderProvider, null, node)),
  );
}

describe("Onboarding progress bar monotonicity and reduced-motion rules", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("keeps the same .ns-progress-fill node mounted and updates scaleX monotonically across Next and Back", () => {
    const setup = mount(withProviders(createElement(NutritionSetup, { onFinish: () => {} })));
    try {
      const fill = setup.host.querySelector<HTMLElement>(".ns-progress-fill");
      expect(fill).not.toBeNull();
      expect(fill?.style.transform).toBe(`scaleX(${1 / 6})`);

      // Next: profile -> height
      act(() => setup.host.querySelector<HTMLButtonElement>('[data-testid="ns-about-continue"]')!.click());
      expect(setup.host.querySelector<HTMLElement>(".ns-progress-fill")).toBe(fill);
      expect(fill?.style.transform).toBe(`scaleX(${2 / 6})`);

      // Next: height -> weight
      act(() => setup.host.querySelector<HTMLButtonElement>('[data-testid="ns-height-continue"]')!.click());
      expect(setup.host.querySelector<HTMLElement>(".ns-progress-fill")).toBe(fill);
      expect(fill?.style.transform).toBe(`scaleX(${3 / 6})`);

      // Back: weight -> height
      act(() => setup.host.querySelector<HTMLButtonElement>('[data-testid="ns-back"]')!.click());
      expect(setup.host.querySelector<HTMLElement>(".ns-progress-fill")).toBe(fill);
      expect(fill?.style.transform).toBe(`scaleX(${2 / 6})`);
    } finally {
      setup.unmount();
    }
  });

  it("disables progress bar transitions under data-motion=\"still\" and prefers-reduced-motion", () => {
    const progressCss = readFileSync(resolve("src/styles/onboarding-progress.css"), "utf8");
    expect(progressCss).toMatch(/transition:\s*transform calc\(420ms/);
    expect(progressCss).toMatch(/\[data-motion="still"\][^{]+\{\s*transition: none/);
    expect(progressCss).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[^}]+transition: none/);
    const motionCss = readFileSync(resolve("src/styles/onboarding-motion.css"), "utf8");
    expect(motionCss).toMatch(
      /\.fm-overlay\.fm-journey\[data-motion="still"\]\s*:is\([^)]*\.fm-progress > span[^)]*\.ns-progress-fill[^)]*\)\s*\{\s*transition:\s*none;\s*\}/,
    );

    const appCss = readFileSync(resolve("src/styles/app.css"), "utf8");
    expect(appCss).toMatch(/\.ns-progress-fill\s*\{\s*transition:\s*none;\s*\}/);
    expect(appCss).toMatch(/\.fm-progress > span[\s\S]*?transition:\s*none\s*!important;/);
  });

  /** Mounts the setup behind a native iOS bridge whose availability answer is
   *  held back until `answerAvailability` calls it — the delayed
   *  `MikeHealth.availability()` resolution of the native shell. */
  function mountWithDelayedBridge() {
    let answer: (available: boolean) => void = () => {};
    const availability = new Promise<{ available: boolean }>((resolve) => {
      answer = (available: boolean) => resolve({ available });
    });
    vi.stubGlobal("Capacitor", {
      getPlatform: () => "ios",
      isNativePlatform: () => true,
      Plugins: { MikeHealth: { availability: () => availability } },
    });
    const setup = mount(withProviders(createElement(NutritionSetup, { onFinish: () => {} })));
    return { setup, answerAvailability: answer };
  }

  it("never moves the bar backward when a delayed native iOS availability answer adds the Health step", async () => {
    const { setup, answerAvailability } = mountWithDelayedBridge();
    try {
      const fill = setup.host.querySelector<HTMLElement>(".ns-progress-fill")!;
      expect(fill).not.toBeNull();
      // The offer starts optimistically counted (1 of 7), so the bar begins
      // where the delayed answer will confirm it — no backward jump is left.
      expect(fill.style.transform).toBe(`scaleX(${1 / 7})`);

      // The bridge answers late: available. The ratio must not change.
      await act(async () => {
        answerAvailability(true);
      });
      expect(fill.style.transform).toBe(`scaleX(${1 / 7})`);

      // Forward navigation keeps climbing from the settled 7-step count.
      const seen: number[] = [1 / 7];
      const ratioOf = () => Number(/^scaleX\(([\d.]+)\)$/.exec(fill.style.transform)?.[1]);
      act(() => setup.host.querySelector<HTMLButtonElement>('[data-testid="ns-about-continue"]')!.click());
      seen.push(ratioOf());
      expect(fill.style.transform).toBe(`scaleX(${2 / 7})`);
      act(() => setup.host.querySelector<HTMLButtonElement>('[data-testid="ns-height-continue"]')!.click());
      seen.push(ratioOf());
      act(() => setup.host.querySelector<HTMLButtonElement>('[data-testid="ns-weight-continue"]')!.click());
      seen.push(ratioOf());
      // The forward walk is strictly non-decreasing.
      for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
      // Weight -> the Health offer (4 of 7), never a dip back to 3 of 6.
      expect(setup.host.querySelector('[data-testid="nutrition-setup"]')?.getAttribute("data-step")).toBe("health");
      expect(fill.style.transform).toBe(`scaleX(${4 / 7})`);
    } finally {
      setup.unmount();
      vi.unstubAllGlobals();
    }
  });

  it("moves the bar only forward when a delayed native iOS answer says Health is unavailable", async () => {
    const { setup, answerAvailability } = mountWithDelayedBridge();
    try {
      const fill = setup.host.querySelector<HTMLElement>(".ns-progress-fill")!;
      expect(fill).not.toBeNull();
      // Optimistic start: the Health step is counted (1 of 7).
      expect(fill.style.transform).toBe(`scaleX(${1 / 7})`);

      // The bridge answers late: unavailable. One step fewer, so the SAME
      // first step now covers a slightly LARGER ratio — forward, never backward.
      await act(async () => {
        answerAvailability(false);
      });
      expect(fill.style.transform).toBe(`scaleX(${1 / 6})`);

      // And navigation carries on from the settled 6-step count.
      act(() => setup.host.querySelector<HTMLButtonElement>('[data-testid="ns-about-continue"]')!.click());
      expect(fill.style.transform).toBe(`scaleX(${2 / 6})`);
    } finally {
      setup.unmount();
      vi.unstubAllGlobals();
    }
  });
});
