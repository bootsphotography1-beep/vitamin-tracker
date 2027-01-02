// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { AuthProvider } from "../src/state/AuthContext";
import { TrainingProvider, useTraining } from "../src/components/train/TrainingContext";
import { TrainScreen } from "../src/components/train/TrainScreen";
import { MikeProPaywall } from "../src/components/premium/MikeProPaywall";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import { writeStoredSession } from "../src/lib/supabaseAuth";
import { resetFeatureFlagsForTests, setFeatureFlagOverridesForTests } from "../src/lib/featureFlags";
import {
  COACH_ENABLED,
  QUICK_LOG_ENABLED,
  setCoachChatEnabled,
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
        AuthProvider,
        null,
        createElement(
          PremiumProvider,
          null,
          createElement(
            AppStateProvider,
            null,
            createElement(TrainingProvider, { suspended: false }, node),
          ),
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

/** A grandfathered founding member: `premium` is true without a subscription. */
function seedFoundingMember() {
  writeStoredSession({
    accessToken: "local-founder",
    refreshToken: "local-refresh",
    expiresAt: Date.now() + 3600_000,
    user: { id: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", email: "founder@example.com", foundingPremiumClaimedAt: "2026-12-01T10:00:00.000Z" },
  });
  // Founding Premium now comes from the Supabase mike_pro row, not account metadata.
  localStorage.setItem("mike:entitlements:v1", JSON.stringify({ userId: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", rows: [{ entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null }], fetchedAt: Date.now() }));
}

/** Open the redesigned Mike Pro paywall (web: no RevenueCat plugin, so nothing can be bought). */
function openPaywall(placement: "offer" | "ai_food_scan" | "coach", onClose = vi.fn()) {
  const view = renderApp(createElement(MikeProPaywall, { placement, onClose }));
  const dialog = document.body.querySelector<HTMLElement>("dialog.mike-pro");
  return { view, dialog: dialog!, onClose };
}

describe("Coach honest fallback when purchases and gateway are not configured", () => {
  const fetchSpy = vi.fn();
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    setCoachChatEnabled(true); // Hidden in the app for now; these cover the screens behind it.
    localStorage.clear();
    setCoachEnabled(COACH_ENABLED);
    setQuickLogEnabled(QUICK_LOG_ENABLED);
    fetchSpy.mockReset();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    setCoachEnabled(COACH_ENABLED);
    setQuickLogEnabled(QUICK_LOG_ENABLED);
    resetFeatureFlagsForTests();
    globalThis.fetch = originalFetch;
    document.body.innerHTML = "";
  });

  it("the Mike Pro paywall shows no fabricated prices, no trial promises and no purchase CTA without a store", () => {
    const { view, dialog } = openPaywall("coach");
    try {
      expect(dialog).toBeTruthy();
      const text = dialog.textContent ?? "";
      // No fabricated prices or trial promises: prices only ever come from the App Store.
      expect(text).not.toMatch(/\$\d/);
      expect(text).not.toMatch(/7 days? free/i);
      expect(text).not.toMatch(/free trial/i);
      expect(text).not.toMatch(/Save \d+%/i);
      expect(text).not.toMatch(/Start \d+-day/i);
      // Honest copy about where purchases happen
      expect(text).toContain("Subscriptions are available in the Mike iOS app.");
      expect(dialog.querySelector('button[aria-label="Close"]')).toBeTruthy();
      expect(Array.from(dialog.querySelectorAll("button")).some(b => b.textContent === "Restore purchases")).toBe(true);
      // No plan picker and no purchase CTA
      expect(dialog.querySelector(".pro-plans")).toBeNull();
      expect(dialog.querySelector(".pro-cta")).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  it("the Mike Pro paywall restore button shows an honest result when the store is unavailable", async () => {
    const { view, dialog } = openPaywall("ai_food_scan");
    try {
      const restoreBtn = Array.from(dialog.querySelectorAll("button")).find(b => b.textContent === "Restore purchases")!;
      await act(async () => {
        restoreBtn.click();
      });
      // On the web there is no RevenueCat plugin, so restore cannot run.
      expect(dialog.querySelector('[role="status"].pro-message')?.textContent).toBe("Restore purchases in the Mike iOS app.");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  it("the Mike Pro paywall close button dismisses it", async () => {
    vi.useFakeTimers();
    const { view, dialog, onClose } = openPaywall("offer");
    try {
      act(() => dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
      expect(dialog.getAttribute("data-closing")).toBe("true");
      act(() => { vi.advanceTimersByTime(400); });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      view.unmount();
    }
  });

  it("with upgrades off sale, a free account's Coach avatar opens a calm unavailable screen, not a paywall", () => {
    const view = renderApp(createElement(TrainScreen));
    try {
      act(() => view.host.querySelector<HTMLButtonElement>('button[aria-label="Coach"]')!.click());
      const screen = document.body.querySelector<HTMLElement>('[data-testid="coach-unavailable"]');
      expect(screen).toBeTruthy();
      const text = screen!.textContent ?? "";
      expect(text).toContain("Coach is included for founding members.");
      expect(text).not.toMatch(/\$\d|free trial|Get Mike Pro/i);
      expect(document.body.querySelector(".mike-pro")).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  });

  it("PremiumDraft has no Send button, shows honest status, and retains the draft", () => {
    seedFoundingMember();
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
    seedFoundingMember();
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
    seedFoundingMember();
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
    // Mike Pro paywall
    const paywall = openPaywall("coach");
    try {
      expect(paywall.dialog.textContent ?? "").not.toMatch(/on this device/i);
    } finally {
      paywall.view.unmount();
    }
    // Coach unavailable (upgrades off sale)
    const view2 = renderApp(createElement(TrainScreen));
    try {
      act(() => view2.host.querySelector<HTMLButtonElement>('button[aria-label="Coach"]')!.click());
      const screen = document.body.querySelector<HTMLElement>('[data-testid="coach-unavailable"]');
      expect(screen).toBeTruthy();
      expect(screen!.textContent ?? "").not.toMatch(/on this device/i);
    } finally {
      view2.unmount();
    }
    // PremiumDraft
    seedFoundingMember();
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

  it("with upgrades on sale, the Train avatar offers Mike Pro with the Coach pitch", () => {
    setFeatureFlagOverridesForTests({ paywall_enabled: true });
    const view = renderApp(createElement(TrainScreen));
    try {
      act(() => view.host.querySelector<HTMLButtonElement>('button[aria-label="Coach"]')!.click());
      const dialog = document.body.querySelector<HTMLElement>('dialog.mike-pro[data-placement="coach"]');
      expect(dialog).toBeTruthy();
      expect(dialog!.textContent).toContain("Know what to lift next");
      expect(dialog!.textContent).toContain("Personal coaching");
      expect(document.body.querySelector('[data-testid="coach-unavailable"]')).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      view.unmount();
      resetFeatureFlagsForTests();
    }
  });

  it("disabled Coach flag shows Under construction from the avatar, no paywall or chat", () => {
    setCoachEnabled(false);
    const view = renderApp(createElement(TrainScreen));
    try {
      const coachAvatar = view.host.querySelector<HTMLButtonElement>('button[aria-label="Coach"]');
      act(() => coachAvatar!.click());
      expect(document.body.querySelector(".tr-construction")).toBeTruthy();
      expect(document.body.querySelector('[data-testid="coach-unavailable"]')).toBeNull();
      expect(document.body.querySelector(".mike-pro")).toBeNull();
      expect(document.body.querySelector(".tr-editor")).toBeNull();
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
    setCoachChatEnabled(true); // Hidden in the app for now; these cover the screens behind it.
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
