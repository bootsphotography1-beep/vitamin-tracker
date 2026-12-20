// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { TrainingProvider } from "../src/components/train/TrainingContext";
import { TrainScreen } from "../src/components/train/TrainScreen";
import { QuickEntry } from "../src/components/train/QuickEntry";
import { todayKey } from "../src/lib/dates";
import {
  COACH_ENABLED,
  QUICK_LOG_ENABLED,
  coachEnabled,
  quickLogEnabled,
  setCoachEnabled,
  setQuickLogEnabled,
} from "../src/lib/mikeFeatures";

function renderApp(node: React.ReactNode): { host: HTMLElement; root: Root; unmount: () => void } {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prev = env.IS_REACT_ACT_ENVIRONMENT;
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(
      createElement(
        PremiumProvider,
        null,
        createElement(
          AppStateProvider,
          null,
          createElement(TrainingProvider, { suspended: false }, node),
        ),
      ),
    );
  });
  return {
    host,
    root,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
      env.IS_REACT_ACT_ENVIRONMENT = prev;
    },
  };
}

describe("Coach and Quick Log under-construction gating", () => {
  const fetchSpy = vi.fn();
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.clear();
    setCoachEnabled(COACH_ENABLED);
    setQuickLogEnabled(QUICK_LOG_ENABLED);
    fetchSpy.mockReset();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    setCoachEnabled(COACH_ENABLED);
    setQuickLogEnabled(QUICK_LOG_ENABLED);
    globalThis.fetch = originalFetch;
    document.body.innerHTML = "";
  });

  it("defaults both Coach and Quick Log flags to disabled", () => {
    expect(COACH_ENABLED).toBe(false);
    expect(QUICK_LOG_ENABLED).toBe(false);
    expect(coachEnabled()).toBe(false);
    expect(quickLogEnabled()).toBe(false);
  });

  it("shows Under construction with the headband-and-dumbbell mascot when opening Coach, without paywall or LLM calls", () => {
    const view = renderApp(createElement(TrainScreen));
    try {
      const coachAvatar = view.host.querySelector<HTMLButtonElement>('button[aria-label="Coach"]');
      expect(coachAvatar).toBeTruthy();

      act(() => {
        coachAvatar!.click();
      });

      const dialog = document.body.querySelector<HTMLElement>(".tr-construction");
      expect(dialog).toBeTruthy();
      expect(dialog!.textContent).toContain("Under construction");
      expect(dialog!.textContent).toContain("Back to Train");
      expect(dialog!.textContent).not.toMatch(/Start 7-day free trial|Lift with Coach|Meet Coach|Message Coach/);
      expect(dialog!.querySelector("textarea")).toBeNull();

      const lightImg = dialog!.querySelector<HTMLImageElement>("img.v7-art-light");
      const darkImg = dialog!.querySelector<HTMLImageElement>("img.v7-art-dark");
      expect(lightImg?.getAttribute("src")).toContain("coach-light.svg");
      expect(darkImg?.getAttribute("src")).toContain("coach-dark.svg");

      expect(fetchSpy).not.toHaveBeenCalled();

      // Dismiss via primary button
      const backBtn = dialog!.querySelector<HTMLButtonElement>("button.tr-primary");
      expect(backBtn).toBeTruthy();
      act(() => {
        backBtn!.click();
      });
      expect(document.body.querySelector(".tr-construction")).toBeNull();
    } finally {
      view.unmount();
    }
  });

  it("opens Under construction from the Train Coach card and supports left-edge swipe back", () => {
    const view = renderApp(createElement(TrainScreen));
    try {
      const coachCard = Array.from(view.host.querySelectorAll<HTMLButtonElement>("button.tr-card")).find(
        (btn) => btn.textContent?.includes("Coach") && btn.textContent?.includes("Under construction"),
      );
      expect(coachCard).toBeTruthy();

      act(() => {
        coachCard!.click();
      });

      const dialog = document.body.querySelector<HTMLElement>(".tr-construction");
      expect(dialog).toBeTruthy();

      // Simulate left-edge swipe back (no WAAPI in happy-dom -> closes immediately on commit)
      const makeTouch = (clientX: number, clientY: number) => ({ identifier: 1, clientX, clientY });
      act(() => {
        const start = new Event("touchstart", { bubbles: true, cancelable: true }) as unknown as TouchEvent;
        Object.defineProperty(start, "touches", { value: [makeTouch(12, 200)] });
        dialog!.dispatchEvent(start);

        const move = new Event("touchmove", { bubbles: true, cancelable: true }) as unknown as TouchEvent;
        Object.defineProperty(move, "touches", { value: [makeTouch(180, 204)] });
        dialog!.dispatchEvent(move);

        const end = new Event("touchend", { bubbles: true, cancelable: true }) as unknown as TouchEvent;
        Object.defineProperty(end, "changedTouches", { value: [makeTouch(180, 204)] });
        dialog!.dispatchEvent(end);
      });

      expect(document.body.querySelector(".tr-construction")).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  it("shows Under construction with the same mascot when opening Quick Log on Today, without paywall or LLM calls", () => {
    const view = renderApp(createElement(QuickEntry, { date: todayKey() }));
    try {
      const entry = view.host.querySelector<HTMLButtonElement>("button.tr-quick");
      expect(entry).toBeTruthy();
      expect(entry!.textContent).toContain("Quick Log");
      expect(entry!.textContent).toContain("Under construction");
      expect(entry!.textContent).not.toContain("Unlock with Premium");

      act(() => {
        entry!.click();
      });

      const dialog = document.body.querySelector<HTMLElement>(".tr-construction");
      expect(dialog).toBeTruthy();
      expect(dialog!.textContent).toContain("Under construction");
      expect(dialog!.textContent).toContain("Back to Today");
      expect(dialog!.textContent).not.toMatch(/Start 7-day free trial|Lift with Coach|Automatic logging/);
      expect(dialog!.querySelector("textarea")).toBeNull();

      const lightImg = dialog!.querySelector<HTMLImageElement>("img.v7-art-light");
      const darkImg = dialog!.querySelector<HTMLImageElement>("img.v7-art-dark");
      expect(lightImg?.getAttribute("src")).toContain("coach-light.svg");
      expect(darkImg?.getAttribute("src")).toContain("coach-dark.svg");

      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  it("restores Coach and Quick Log flows when the flags are flipped back on", () => {
    setCoachEnabled(true);
    setQuickLogEnabled(true);

    const trainView = renderApp(createElement(TrainScreen));
    try {
      const coachAvatar = trainView.host.querySelector<HTMLButtonElement>('button[aria-label="Coach"]');
      act(() => {
        coachAvatar!.click();
      });
      expect(document.body.querySelector(".tr-intro")).toBeTruthy();
      expect(document.body.querySelector(".tr-construction")).toBeNull();
    } finally {
      trainView.unmount();
    }

    const quickView = renderApp(createElement(QuickEntry, { date: todayKey() }));
    try {
      const entry = quickView.host.querySelector<HTMLButtonElement>("button.tr-quick");
      // Quick Log is free for everyone (Fin, 2026-12-20): no lock, no Premium offer.
      expect(entry!.textContent).toContain("Type or say what you ate");
      expect(entry!.textContent).not.toContain("Unlock with Premium");
      act(() => {
        entry!.click();
      });
      expect(document.body.querySelector(".local-log")).toBeTruthy();
      expect(document.body.querySelector(".tr-offer")).toBeNull();
      expect(document.body.querySelector(".tr-construction")).toBeNull();
    } finally {
      quickView.unmount();
    }
  });
});
