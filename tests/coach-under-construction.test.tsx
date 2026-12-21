// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { AuthProvider } from "../src/state/AuthContext";
import { writeStoredSession } from "../src/lib/supabaseAuth";
import { resetFeatureFlagsForTests, setFeatureFlagOverridesForTests } from "../src/lib/featureFlags";
import { TrainingProvider } from "../src/components/train/TrainingContext";
import { TrainScreen } from "../src/components/train/TrainScreen";
import { BottomNav } from "../src/components/AppShell";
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

describe("Coach and Quick Log under-construction gating", () => {
  const fetchSpy = vi.fn();
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.clear();
    // These cases cover the under-construction screens, shown while a feature's flag is off.
    setCoachEnabled(false);
    setQuickLogEnabled(false);
    fetchSpy.mockReset();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    setCoachEnabled(COACH_ENABLED);
    setQuickLogEnabled(QUICK_LOG_ENABLED);
    globalThis.fetch = originalFetch;
    document.body.innerHTML = "";
  });

  it("ships with Coach and Quick Log on, so grandfathered Premium members get them (tonight's ship)", () => {
    expect(COACH_ENABLED).toBe(true);
    expect(QUICK_LOG_ENABLED).toBe(true);
    setCoachEnabled(COACH_ENABLED);
    setQuickLogEnabled(QUICK_LOG_ENABLED);
    expect(coachEnabled()).toBe(true);
    expect(quickLogEnabled()).toBe(true);
  });

  it("shows Under construction with the headband-and-dumbbell mascot when opening Coach, without paywall or LLM calls", () => {
    setCoachEnabled(false);
    setQuickLogEnabled(false);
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
    setCoachEnabled(false);
    setQuickLogEnabled(false);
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

  it("omits the Quick Log bubble when the feature is disabled", () => {
    setQuickLogEnabled(false);
    const view = renderApp(createElement(BottomNav));
    try {
      act(() => view.host.querySelector<HTMLButtonElement>('[data-testid="ms-add-button"]')!.click());
      expect(document.querySelector('[data-testid="log-menu-quick-log"]')).toBeNull();
    } finally {
      view.unmount();
    }
  });

  it("with the flags on and the paywall off, a free account gets a calm unavailable screen for Coach and Quick Log", async () => {
    setCoachEnabled(true);
    setQuickLogEnabled(true);

    const trainView = renderApp(createElement(TrainScreen));
    try {
      const coachAvatar = trainView.host.querySelector<HTMLButtonElement>('button[aria-label="Coach"]');
      act(() => {
        coachAvatar!.click();
      });
      const screen = document.body.querySelector<HTMLElement>('[data-testid="coach-unavailable"]');
      expect(screen).toBeTruthy();
      expect(screen!.textContent).toContain("Not available yet");
      expect(screen!.textContent).not.toMatch(/Start 7-day free trial|Unlock with Premium|Get Mike Pro|\$5\/mo|\$30\/yr/);
      // Never a paywall while upgrades are off sale.
      expect(document.body.querySelector(".mike-pro")).toBeNull();
      expect(document.body.querySelector(".pw-upgrade")).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      trainView.unmount();
    }

    // Quick Log is Premium only: a free account can tap it, but gets the calm unavailable screen, never a paywall.
    const quickView = renderApp(createElement(BottomNav));
    try {
      act(() => quickView.host.querySelector<HTMLButtonElement>('[data-testid="ms-add-button"]')!.click());
      const entry = document.querySelector<HTMLButtonElement>('[data-testid="log-menu-quick-log"]');
      expect(entry).not.toBeNull();
      await act(async () => {
        entry!.click();
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(document.body.querySelector('[data-testid="quick-unavailable"]')).toBeTruthy();
      expect(document.body.querySelector(".local-log")).toBeNull();
      expect(document.body.querySelector(".mike-pro")).toBeNull();
    } finally {
      quickView.unmount();
    }
  });

  it("with the paywall on, a free account is offered Mike Pro for Coach instead", () => {
    setCoachEnabled(true);
    setFeatureFlagOverridesForTests({ paywall_enabled: true });
    const trainView = renderApp(createElement(TrainScreen));
    try {
      act(() => {
        trainView.host.querySelector<HTMLButtonElement>('button[aria-label="Coach"]')!.click();
      });
      expect(document.body.querySelector('dialog[data-placement="coach"]')).toBeTruthy();
      expect(document.body.querySelector('[data-testid="coach-unavailable"]')).toBeNull();
    } finally {
      trainView.unmount();
      resetFeatureFlagsForTests();
    }
  });

  it("with the flags on, a grandfathered founding member gets Coach and Quick Log", async () => {
    setCoachEnabled(true);
    setQuickLogEnabled(true);
    writeStoredSession({
      accessToken: "local-founder",
      refreshToken: "local-refresh",
      expiresAt: Date.now() + 3600_000,
      user: { id: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", email: "founder@example.com", foundingPremiumClaimedAt: "2026-12-01T10:00:00.000Z" },
    });
    // Founding Premium now comes from the Supabase mike_pro row, not account metadata.
    localStorage.setItem("mike:entitlements:v1", JSON.stringify({ userId: "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24", rows: [{ entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null }], fetchedAt: Date.now() }));

    const trainView = renderApp(createElement(TrainScreen));
    try {
      const coachAvatar = trainView.host.querySelector<HTMLButtonElement>('button[aria-label="Coach"]');
      act(() => {
        coachAvatar!.click();
      });
      // Premium members go straight to Coach: no paywall, no unavailable screen.
      expect(document.body.querySelector("textarea")).toBeTruthy();
      expect(document.body.querySelector(".mike-pro")).toBeNull();
      expect(document.body.querySelector(".tr-construction")).toBeNull();
    } finally {
      trainView.unmount();
    }

    const quickView = renderApp(createElement(BottomNav));
    try {
      act(() => quickView.host.querySelector<HTMLButtonElement>('[data-testid="ms-add-button"]')!.click());
      const entry = document.querySelector<HTMLButtonElement>('[data-testid="log-menu-quick-log"]');
      expect(entry?.textContent).toContain("Quick Log");
      await act(async () => {
        entry!.click();
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(document.body.querySelector(".local-log")).toBeTruthy();
      expect(document.body.querySelector(".mike-pro")).toBeNull();
      expect(document.body.querySelector(".tr-construction")).toBeNull();
    } finally {
      quickView.unmount();
    }
  });
});
