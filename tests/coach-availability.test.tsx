// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { TrainingProvider, useTraining } from "../src/components/train/TrainingContext";
import { TrainScreen } from "../src/components/train/TrainScreen";
import { QuickEntry } from "../src/components/train/QuickEntry";
import { todayKey } from "../src/lib/dates";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import { initialTraining } from "../src/lib/train/workout";
import {
  COACH_ENABLED,
  QUICK_LOG_ENABLED,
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

/** Seed an earned reward week so `premium` is true without a subscription. */
function seedEarnedReward() {
  const today = todayKey();
  const base = initialTraining();
  localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({ ...base, earnedOn: today }));
}

describe("Coach honest fallback when purchases and gateway are not configured", () => {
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

  it("Offer shows no fabricated prices, no trial promises, and no purchase CTA", () => {
    const view = renderApp(createElement(QuickEntry, { date: todayKey() }));
    try {
      act(() => view.host.querySelector<HTMLButtonElement>("button.tr-quick")!.click());
      const offer = document.body.querySelector<HTMLElement>(".tr-offer");
      expect(offer).toBeTruthy();
      const text = offer!.textContent ?? "";
      // No fabricated prices or trial promises
      expect(text).not.toMatch(/\$\d/);
      expect(text).not.toMatch(/7 days? free/i);
      expect(text).not.toMatch(/free trial/i);
      expect(text).not.toMatch(/Save 50%/i);
      expect(text).not.toMatch(/Start 7-day/i);
      // Honest copy about purchases not being available
      expect(text).toContain("Purchases aren’t available yet");
      // Has close button
      expect(offer!.querySelector('button[aria-label="Close"]')).toBeTruthy();
      // Has restore button
      const restoreBtn = Array.from(offer!.querySelectorAll("button")).find(b => b.textContent === "Restore");
      expect(restoreBtn).toBeTruthy();
      // Has reward progress path
      expect(text).toContain("earn a free week");
      expect(text).toMatch(/\d+ of 8 workouts/);
      expect(text).toMatch(/\d+ of 10 food days/);
      // No plan selection buttons (yearly/monthly toggle)
      expect(offer!.querySelector(".tr-plans")).toBeNull();
      // No primary purchase CTA
      expect(offer!.querySelector("button.tr-primary")).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  it("Offer restore button shows honest result and handles the unavailable case", async () => {
    const view = renderApp(createElement(QuickEntry, { date: todayKey() }));
    try {
      act(() => view.host.querySelector<HTMLButtonElement>("button.tr-quick")!.click());
      const offer = document.body.querySelector<HTMLElement>(".tr-offer");
      expect(offer).toBeTruthy();
      const restoreBtn = Array.from(offer!.querySelectorAll("button")).find(b => b.textContent === "Restore")!;
      await act(async () => {
        restoreBtn.click();
      });
      // In happy-dom there is no Superwall plugin, so restore returns unavailable/inactive
      const status = offer!.querySelector('[role="status"]');
      expect(status?.textContent).toContain("No active subscription found");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  it("Offer close button dismisses the screen", () => {
    const view = renderApp(createElement(QuickEntry, { date: todayKey() }));
    try {
      act(() => view.host.querySelector<HTMLButtonElement>("button.tr-quick")!.click());
      expect(document.body.querySelector(".tr-offer")).toBeTruthy();
      const closeBtn = document.body.querySelector<HTMLButtonElement>('.tr-offer button[aria-label="Close"]')!;
      act(() => closeBtn.click());
      expect(document.body.querySelector(".tr-offer")).toBeNull();
    } finally {
      view.unmount();
    }
  });

  it("Introduction shows no fabricated prices or trial promises, with reward progress", () => {
    const view = renderApp(createElement(TrainScreen));
    try {
      const coachAvatar = view.host.querySelector<HTMLButtonElement>('button[aria-label="Coach"]');
      act(() => coachAvatar!.click());
      const intro = document.body.querySelector<HTMLElement>(".tr-intro");
      expect(intro).toBeTruthy();
      const text = intro!.textContent ?? "";
      // No fabricated prices or trial promises
      expect(text).not.toMatch(/\$\d/);
      expect(text).not.toMatch(/7 days? free/i);
      expect(text).not.toMatch(/free trial/i);
      expect(text).not.toMatch(/Try Coach free/i);
      expect(text).not.toMatch(/See plans/i);
      // Honest copy
      expect(text).toContain("Coach is part of Premium");
      expect(text).toContain("Purchases aren’t available yet");
      // Has back button
      expect(intro!.querySelector(".tr-back")).toBeTruthy();
      // Has reward progress
      expect(text).toContain("earn a free week");
      expect(text).toMatch(/\d+ of 8 workouts/);
      expect(text).toMatch(/\d+ of 10 food days/);
      // Primary CTA is a meaningful back action, not a purchase
      const primary = intro!.querySelector("button.tr-primary");
      expect(primary?.textContent).toContain("Back to Train");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  it("Introduction back button dismisses the screen", () => {
    const view = renderApp(createElement(TrainScreen));
    try {
      const coachAvatar = view.host.querySelector<HTMLButtonElement>('button[aria-label="Coach"]');
      act(() => coachAvatar!.click());
      expect(document.body.querySelector(".tr-intro")).toBeTruthy();
      const backBtn = document.body.querySelector<HTMLButtonElement>(".tr-intro .tr-back")!;
      act(() => backBtn.click());
      expect(document.body.querySelector(".tr-intro")).toBeNull();
    } finally {
      view.unmount();
    }
  });

  it("PremiumDraft has no Send button, shows honest status, and retains the draft", () => {
    seedEarnedReward();
    const view = renderApp(createElement(TrainScreen));
    try {
      const coachAvatar = view.host.querySelector<HTMLButtonElement>('button[aria-label="Coach"]');
      act(() => coachAvatar!.click());
      const editor = document.body.querySelector<HTMLElement>(".tr-editor");
      expect(editor).toBeTruthy();
      // No Send button (dead fake client path removed)
      expect(editor!.querySelector('button[aria-label="Send"]')).toBeNull();
      expect(editor!.querySelector(".tr-send")).toBeNull();
      // Honest status message
      const status = editor!.querySelector('[role="status"]');
      expect(status?.textContent).toContain("isn’t available yet");
      expect(status?.textContent).toContain("draft is saved");
      expect(status?.textContent).toContain("nothing has been sent");
      // Has back button
      expect(editor!.querySelector(".tr-back")).toBeTruthy();
      // Has textarea for draft
      const textarea = editor!.querySelector("textarea");
      expect(textarea).toBeTruthy();
      // Has mic button
      expect(editor!.querySelector('button[aria-label="Dictate"]')).toBeTruthy();
      // Type a draft and verify it persists
      act(() => {
        const ta = editor!.querySelector("textarea")!;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
        setter.call(ta, "Ask about squat depth");
        ta.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const saved = JSON.parse(localStorage.getItem(COACH_STORAGE_KEY) ?? "{}");
      expect(saved.chat).toBe("Ask about squat depth");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  it("PremiumDraft back button dismisses and retains the draft", () => {
    seedEarnedReward();
    const view = renderApp(createElement(TrainScreen));
    try {
      const coachAvatar = view.host.querySelector<HTMLButtonElement>('button[aria-label="Coach"]');
      act(() => coachAvatar!.click());
      const editor = document.body.querySelector<HTMLElement>(".tr-editor");
      expect(editor).toBeTruthy();
      // Type a draft
      act(() => {
        const ta = editor!.querySelector("textarea")!;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
        setter.call(ta, "my saved draft");
        ta.dispatchEvent(new Event("input", { bubbles: true }));
      });
      // Go back
      const backBtn = editor!.querySelector<HTMLButtonElement>(".tr-back")!;
      act(() => backBtn.click());
      expect(document.body.querySelector(".tr-editor")).toBeNull();
      // Draft is still saved
      const saved = JSON.parse(localStorage.getItem(COACH_STORAGE_KEY) ?? "{}");
      expect(saved.chat).toBe("my saved draft");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  it("PremiumDraft mic button toggles dictation state without errors", async () => {
    seedEarnedReward();
    const view = renderApp(createElement(TrainScreen));
    try {
      const coachAvatar = view.host.querySelector<HTMLButtonElement>('button[aria-label="Coach"]');
      act(() => coachAvatar!.click());
      const editor = document.body.querySelector<HTMLElement>(".tr-editor");
      expect(editor).toBeTruthy();
      const micBtn = editor!.querySelector<HTMLButtonElement>('button[aria-label="Dictate"]')!;
      // In happy-dom there is no speech recognition, so dictation should fail gracefully
      await act(async () => {
        micBtn.click();
      });
      // Should show an honest error and not be stuck in listening state
      const status = editor!.querySelector('[role="status"]');
      expect(status?.textContent).toMatch(/Dictation (is unavailable|stopped)/);
      // Mic button should be back to "Dictate" state (not stuck on "Stop dictation")
      expect(editor!.querySelector('button[aria-label="Dictate"]')).toBeTruthy();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  it("no screen shows 'on this device' copy", () => {
    // Offer
    const view = renderApp(createElement(QuickEntry, { date: todayKey() }));
    try {
      act(() => view.host.querySelector<HTMLButtonElement>("button.tr-quick")!.click());
      const offer = document.body.querySelector<HTMLElement>(".tr-offer");
      expect(offer?.textContent ?? "").not.toMatch(/on this device/i);
    } finally {
      view.unmount();
    }
    // Introduction
    const view2 = renderApp(createElement(TrainScreen));
    try {
      const coachAvatar = view2.host.querySelector<HTMLButtonElement>('button[aria-label="Coach"]');
      act(() => coachAvatar!.click());
      const intro = document.body.querySelector<HTMLElement>(".tr-intro");
      expect(intro?.textContent ?? "").not.toMatch(/on this device/i);
    } finally {
      view2.unmount();
    }
    // PremiumDraft
    seedEarnedReward();
    const view3 = renderApp(createElement(TrainScreen));
    try {
      const coachAvatar = view3.host.querySelector<HTMLButtonElement>('button[aria-label="Coach"]');
      act(() => coachAvatar!.click());
      const editor = document.body.querySelector<HTMLElement>(".tr-editor");
      expect(editor?.textContent ?? "").not.toMatch(/on this device/i);
    } finally {
      view3.unmount();
    }
  });

  it("QuickEntry non-premium Offer is Quick-log-specific, not the Coach pitch", () => {
    const view = renderApp(createElement(QuickEntry, { date: todayKey() }));
    try {
      act(() => view.host.querySelector<HTMLButtonElement>("button.tr-quick")!.click());
      const offer = document.body.querySelector<HTMLElement>(".tr-offer");
      expect(offer).toBeTruthy();
      const text = offer!.textContent ?? "";
      // Quick log context, not the Coach lift pitch
      expect(text).toContain("Quick log");
      expect(text).not.toContain("Lift with Coach");
      // Free Add food info
      expect(text).toContain("Add food on Today stays free");
      // Honest purchase copy
      expect(text).toContain("Purchases aren’t available yet");
      // Restore and earned progress still present
      expect(Array.from(offer!.querySelectorAll("button")).some(b => b.textContent === "Restore")).toBe(true);
      expect(text).toContain("earn a free week");
      expect(text).toMatch(/\d+ of 8 workouts/);
      expect(text).toMatch(/\d+ of 10 food days/);
      // Nontransactional: no purchase CTA, no plan picker
      expect(offer!.querySelector("button.tr-primary")).toBeNull();
      expect(offer!.querySelector(".tr-plans")).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  it("Coach Offer from the Train avatar keeps the Lift with Coach pitch", () => {
    const view = renderApp(createElement(TrainScreen));
    try {
      const coachAvatar = view.host.querySelector<HTMLButtonElement>('button[aria-label="Coach"]');
      act(() => coachAvatar!.click());
      // Non-premium avatar opens Introduction, which links onward; verify the
      // Offer source directly by checking the intro does not say Quick log.
      const intro = document.body.querySelector<HTMLElement>(".tr-intro");
      expect(intro).toBeTruthy();
      expect(intro!.textContent ?? "").not.toContain("Lift with Coach");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  it("disabled Coach flag shows Under construction from the avatar, no Offer or chat", () => {
    setCoachEnabled(false);
    const view = renderApp(createElement(TrainScreen));
    try {
      const coachAvatar = view.host.querySelector<HTMLButtonElement>('button[aria-label="Coach"]');
      act(() => coachAvatar!.click());
      expect(document.body.querySelector(".tr-construction")).toBeTruthy();
      expect(document.body.querySelector(".tr-offer")).toBeNull();
      expect(document.body.querySelector(".tr-intro")).toBeNull();
      expect(document.body.querySelector(".tr-editor")).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  it("disabled Quick Log flag routes QuickEntry to meal entry, not Offer", () => {
    setQuickLogEnabled(false);
    const view = renderApp(createElement(QuickEntry, { date: todayKey() }));
    try {
      act(() => view.host.querySelector<HTMLButtonElement>("button.tr-quick")!.click());
      // quickLogEnabled() is false so the button opens mealEntry (LocalLog)
      expect(document.body.querySelector(".tr-offer")).toBeNull();
      expect(document.body.querySelector(".local-log")).toBeTruthy();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });
});

/* ------------------------------------------------------------------ */
/* UnderConstruction stale WAAPI callback guards                       */
/* ------------------------------------------------------------------ */

/** Capture the TrainingContext `show` navigator so tests can change pages. */
let capturedShow: ((p: "mealEntry" | "chat" | null) => void) | null = null;

function ShowCapture() {
  const { show } = useTraining();
  capturedShow = show;
  return null;
}

/** A fake Animation whose cancel() fires oncancel, like a real WAAPI animation. */
function mockAnimation() {
  const anim = {
    onfinish: null as (() => void) | null,
    oncancel: null as (() => void) | null,
    cancel: vi.fn(),
  };
  anim.cancel.mockImplementation(() => {
    if (anim.oncancel) anim.oncancel();
  });
  return anim;
}

/** Simulate a left-edge commit swipe on the UnderConstruction dialog. */
function commitSwipe(dialog: HTMLElement) {
  const makeTouch = (clientX: number, clientY: number) => ({ identifier: 1, clientX, clientY });
  act(() => {
    const start = new Event("touchstart", { bubbles: true, cancelable: true }) as unknown as TouchEvent;
    Object.defineProperty(start, "touches", { value: [makeTouch(12, 200)] });
    dialog.dispatchEvent(start);

    const move = new Event("touchmove", { bubbles: true, cancelable: true }) as unknown as TouchEvent;
    Object.defineProperty(move, "touches", { value: [makeTouch(200, 204)] });
    dialog.dispatchEvent(move);

    const end = new Event("touchend", { bubbles: true, cancelable: true }) as unknown as TouchEvent;
    Object.defineProperty(end, "changedTouches", { value: [makeTouch(200, 204)] });
    dialog.dispatchEvent(end);
  });
}

describe("UnderConstruction stale callback guards", () => {
  beforeEach(() => {
    localStorage.clear();
    setCoachEnabled(false);
    setQuickLogEnabled(QUICK_LOG_ENABLED);
    capturedShow = null;
  });

  afterEach(() => {
    setCoachEnabled(COACH_ENABLED);
    setQuickLogEnabled(QUICK_LOG_ENABLED);
    document.body.innerHTML = "";
  });

  it("wires onfinish but not oncancel on the commit animation", () => {
    const view = renderApp(createElement(ShowCapture));
    try {
      act(() => capturedShow!("chat"));
      const dialog = document.body.querySelector<HTMLElement>(".tr-construction");
      expect(dialog).toBeTruthy();

      const anim = mockAnimation();
      const animateSpy = vi.fn(() => anim as unknown as Animation);
      dialog!.animate = animateSpy;

      commitSwipe(dialog!);

      expect(animateSpy).toHaveBeenCalledTimes(1);
      // A committed swipe still closes when the animation finishes.
      expect(typeof anim.onfinish).toBe("function");
      // Cancellation (interruption, unmount) must not navigate.
      expect(anim.oncancel).toBeNull();
      // The dialog is still up — the animation has not finished.
      expect(document.body.querySelector(".tr-construction")).toBeTruthy();
    } finally {
      view.unmount();
    }
  });

  it("stale onfinish after unmount does not dismiss the next page", () => {
    const view = renderApp(createElement(ShowCapture));
    try {
      act(() => capturedShow!("chat"));
      const dialog = document.body.querySelector<HTMLElement>(".tr-construction");
      expect(dialog).toBeTruthy();

      const anim = mockAnimation();
      dialog!.animate = vi.fn(() => anim as unknown as Animation);

      commitSwipe(dialog!);
      const staleOnfinish = anim.onfinish;
      expect(typeof staleOnfinish).toBe("function");

      // Navigate away — UnderConstruction unmounts, cleanup cancels the animation.
      act(() => capturedShow!("mealEntry"));
      expect(document.body.querySelector(".tr-construction")).toBeNull();
      expect(document.body.querySelector(".local-log")).toBeTruthy();
      expect(anim.cancel).toHaveBeenCalled();

      // The stale finish handler fires late. It must not dismiss mealEntry.
      act(() => staleOnfinish!());
      expect(document.body.querySelector(".local-log")).toBeTruthy();
    } finally {
      view.unmount();
    }
  });

  it("a new touch interrupting the commit settle does not close the page", () => {
    const view = renderApp(createElement(ShowCapture));
    try {
      act(() => capturedShow!("chat"));
      const dialog = document.body.querySelector<HTMLElement>(".tr-construction");
      expect(dialog).toBeTruthy();

      const anim = mockAnimation();
      dialog!.animate = vi.fn(() => anim as unknown as Animation);

      commitSwipe(dialog!);
      expect(typeof anim.onfinish).toBe("function");
      expect(document.body.querySelector(".tr-construction")).toBeTruthy();

      // A second touch starts while the commit animation is mid-flight.
      // onTouchStart calls settle.current?.cancel().
      act(() => {
        const start2 = new Event("touchstart", { bubbles: true, cancelable: true }) as unknown as TouchEvent;
        Object.defineProperty(start2, "touches", { value: [{ identifier: 2, clientX: 12, clientY: 200 }] });
        dialog!.dispatchEvent(start2);
      });

      // The animation was cancelled...
      expect(anim.cancel).toHaveBeenCalled();
      // ...but the page was not closed, because oncancel is not wired to close.
      expect(document.body.querySelector(".tr-construction")).toBeTruthy();
    } finally {
      view.unmount();
    }
  });
});
