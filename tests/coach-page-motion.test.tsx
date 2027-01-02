// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { AuthProvider } from "../src/state/AuthContext";
import { TrainingProvider, useTraining } from "../src/components/train/TrainingContext";
import { TrainScreen } from "../src/components/train/TrainScreen";
import { CoachChat } from "../src/components/train/CoachChat";
import { PremiumDraft, UnderConstruction } from "../src/components/train/CoachScreens";
import { writeStoredSession } from "../src/lib/supabaseAuth";
import { resetFeatureFlagsForTests, setFeatureFlagOverridesForTests } from "../src/lib/featureFlags";
import {
  COACH_ENABLED,
  QUICK_LOG_ENABLED,
  setCoachChatEnabled,
  setCoachEnabled,
  setQuickLogEnabled,
} from "../src/lib/mikeFeatures";

/* Build 162: the full-screen Coach chat and premium draft leave through the
 * shared useExitGhost "page" pattern (an inert, aria-hidden copy that preserves
 * scroll and respects reduced motion) instead of unmounting in one frame, and
 * every Coach page (including the calm unavailable screen) is a labelled modal
 * dialog. The onboarding redesign removed the intro/reward and offer pages:
 * non-Premium people get the Mike Pro paywall while upgrades are on sale and the
 * unavailable screen while they are off. */

/** happy-dom does not load the app stylesheets, so .tr-full has no
 *  position:fixed and playExitGhost would bail. Inject the one rule the
 *  exit-ghost path depends on. */
function injectPageStyles() {
  const style = document.createElement("style");
  style.textContent = ".tr-full{position:fixed;top:0;left:0;right:0;bottom:0;display:flex;flex-direction:column;}";
  document.head.appendChild(style);
  return style;
}

function renderApp(node: ReactNode): { host: HTMLElement; root: Root; unmount: () => void } {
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

/** Capture the TrainingContext `show` navigator so tests can change pages. */
let capturedShow: ((p: "mealEntry" | "workoutEntry" | "chat" | "quick" | null) => void) | null = null;

function ShowCapture() {
  const { show } = useTraining();
  capturedShow = show;
  return null;
}

/** Stub the Web Animations API so playExitGhost will copy the leaving node. */
function stubAnimate() {
  (HTMLElement.prototype as unknown as { animate: unknown }).animate = vi.fn(() => ({
    finished: Promise.resolve(),
  }));
}

function removeAnimate() {
  delete (HTMLElement.prototype as unknown as { animate?: unknown }).animate;
}

/** Finish a page exit ghost the way a browser would: transitionend on opacity. */
function finishPageGhost() {
  const ghost = document.querySelector<HTMLElement>(".mike-exit-ghost");
  if (!ghost) return;
  act(() => {
    ghost.dispatchEvent(Object.assign(new Event("transitionend"), { propertyName: "opacity" }));
  });
}

let pageStyle: HTMLStyleElement | undefined;

beforeEach(() => {
  setCoachChatEnabled(true); // Hidden in the app for now; these cover the screens behind it.
  localStorage.clear();
  setCoachEnabled(COACH_ENABLED);
  setQuickLogEnabled(QUICK_LOG_ENABLED);
  capturedShow = null;
  stubAnimate();
  pageStyle = injectPageStyles();
});

afterEach(() => {
  setCoachEnabled(COACH_ENABLED);
  setQuickLogEnabled(QUICK_LOG_ENABLED);
  resetFeatureFlagsForTests();
  removeAnimate();
  pageStyle?.remove();
  pageStyle = undefined;
  document.body.innerHTML = "";
});

describe("Coach full-screen pages are labelled modal dialogs", () => {
  it("CoachChat renders as a labelled modal dialog", () => {
    const view = renderApp(createElement(CoachChat));
    try {
      const dialog = document.body.querySelector<HTMLElement>(".coach-chat");
      expect(dialog).toBeTruthy();
      expect(dialog!.getAttribute("role")).toBe("dialog");
      expect(dialog!.getAttribute("aria-modal")).toBe("true");
      expect(dialog!.getAttribute("aria-label")).toBe("Coach");
    } finally {
      view.unmount();
    }
  });

  it("the unavailable screen (upgrades off sale) renders as a labelled modal dialog", () => {
    const view = renderApp(createElement(UnderConstruction, { source: "coach", reason: "unavailable" }));
    try {
      const dialog = document.body.querySelector<HTMLElement>('[data-testid="coach-unavailable"]');
      expect(dialog).toBeTruthy();
      expect(dialog!.getAttribute("role")).toBe("dialog");
      expect(dialog!.getAttribute("aria-modal")).toBe("true");
      expect(dialog!.getAttribute("aria-label")).toBe("Coach not available");
    } finally {
      view.unmount();
    }
  });

  it("the Quick Log unavailable screen is labelled for Quick Log", () => {
    const view = renderApp(createElement(UnderConstruction, { source: "quick", reason: "unavailable" }));
    try {
      const dialog = document.body.querySelector<HTMLElement>('[data-testid="quick-unavailable"]');
      expect(dialog).toBeTruthy();
      expect(dialog!.getAttribute("aria-label")).toBe("Quick Log not available");
      expect(dialog!.textContent).toContain("Quick Log is included for founding members.");
    } finally {
      view.unmount();
    }
  });

  it("PremiumDraft renders as a labelled modal dialog", () => {
    const view = renderApp(createElement(PremiumDraft));
    try {
      const dialog = document.body.querySelector<HTMLElement>(".tr-editor");
      expect(dialog).toBeTruthy();
      expect(dialog!.getAttribute("role")).toBe("dialog");
      expect(dialog!.getAttribute("aria-modal")).toBe("true");
      expect(dialog!.getAttribute("aria-label")).toBe("Coach draft");
    } finally {
      view.unmount();
    }
  });
});

describe("Coach full-screen pages leave an inert exit ghost on unmount", () => {
  it("CoachChat leaves an inert, aria-hidden ghost that preserves .coach-log scroll", () => {
    const view = renderApp(createElement(CoachChat));
    try {
      const chat = document.body.querySelector<HTMLElement>(".coach-chat")!;
      const log = chat.querySelector<HTMLElement>(".coach-log")!;
      log.scrollTop = 120;

      act(() => view.root.unmount());

      const ghost = document.body.querySelector<HTMLElement>(".mike-exit-ghost");
      expect(ghost).toBeTruthy();
      expect(ghost!.getAttribute("aria-hidden")).toBe("true");
      expect(ghost!.inert).toBe(true);
      expect(ghost!.querySelector("[id]")).toBeNull();
      expect(ghost!.querySelector("[data-testid]")).toBeNull();
      // Scroll position is preserved on the cloned .coach-log.
      const ghostLog = ghost!.querySelector<HTMLElement>(".coach-log");
      expect(ghostLog).toBeTruthy();
      expect(ghostLog!.scrollTop).toBe(120);
      // The ghost slides right and fades (page exit).
      expect(ghost!.style.transform).toBe(`translate3d(${window.innerWidth}px, 0px, 0px)`);
      expect(ghost!.style.opacity).toBe("0");
      finishPageGhost();
      expect(document.body.querySelector(".mike-exit-ghost")).toBeNull();
    } finally {
      view.unmount();
    }
  });

  it("PremiumDraft leaves an inert, aria-hidden ghost", () => {
    const view = renderApp(createElement(PremiumDraft));
    try {
      act(() => view.root.unmount());

      const ghost = document.body.querySelector<HTMLElement>(".mike-exit-ghost");
      expect(ghost).toBeTruthy();
      expect(ghost!.getAttribute("aria-hidden")).toBe("true");
      expect(ghost!.inert).toBe(true);
      finishPageGhost();
      expect(document.body.querySelector(".mike-exit-ghost")).toBeNull();
    } finally {
      view.unmount();
    }
  });

  it("the ghost does not re-trigger actions: inert and stripped of ids/test ids", () => {
    const view = renderApp(createElement(PremiumDraft));
    try {
      act(() => view.root.unmount());

      const ghost = document.body.querySelector<HTMLElement>(".mike-exit-ghost")!;
      expect(ghost).toBeTruthy();
      expect(ghost.inert).toBe(true);
      expect(ghost.querySelector("[id]")).toBeNull();
      expect(ghost.querySelector("[data-testid]")).toBeNull();
      finishPageGhost();
    } finally {
      view.unmount();
    }
  });
});

describe("preview routing respects the coach flag and gateway", () => {
  it("TrainScreen avatar shows Under construction when coach is disabled", () => {
    setCoachEnabled(false);
    const view = renderApp(createElement(TrainScreen));
    try {
      act(() => view.host.querySelector<HTMLButtonElement>('button[aria-label="Coach"]')!.click());
      expect(document.body.querySelector(".tr-construction")).toBeTruthy();
      expect(document.body.querySelector(".coach-chat")).toBeNull();
    } finally {
      view.unmount();
    }
  });

  it("TrainOverlays does not render CoachChat for the chat page when coach is disabled", () => {
    setCoachEnabled(false);
    const view = renderApp(createElement(ShowCapture));
    try {
      act(() => capturedShow!("chat"));
      expect(document.body.querySelector(".tr-construction")).toBeTruthy();
      expect(document.body.querySelector(".coach-chat")).toBeNull();
    } finally {
      view.unmount();
    }
  });

  it("TrainOverlays renders PremiumDraft (not CoachChat) for chat when premium and no gateway", () => {
    seedFoundingMember();
    const view = renderApp(createElement(ShowCapture));
    try {
      act(() => capturedShow!("chat"));
      // Coach enabled, premium, no gateway configured in tests -> PremiumDraft.
      expect(document.body.querySelector(".tr-editor")).toBeTruthy();
      expect(document.body.querySelector(".coach-chat")).toBeNull();
    } finally {
      view.unmount();
    }
  });

  it("TrainOverlays renders the calm unavailable screen (not CoachChat or a paywall) for chat when not premium and upgrades are off sale", () => {
    const view = renderApp(createElement(ShowCapture));
    try {
      act(() => capturedShow!("chat"));
      expect(document.body.querySelector('[data-testid="coach-unavailable"]')).toBeTruthy();
      expect(document.body.querySelector(".mike-pro")).toBeNull();
      expect(document.body.querySelector(".coach-chat")).toBeNull();
    } finally {
      view.unmount();
    }
  });

  it("TrainOverlays renders the Mike Pro paywall (not CoachChat) for chat when not premium and upgrades are on sale", () => {
    setFeatureFlagOverridesForTests({ paywall_enabled: true });
    const view = renderApp(createElement(ShowCapture));
    try {
      act(() => capturedShow!("chat"));
      expect(document.body.querySelector('dialog.mike-pro[data-placement="coach"]')).toBeTruthy();
      expect(document.body.querySelector(".coach-chat")).toBeNull();
    } finally {
      view.unmount();
    }
  });
});
