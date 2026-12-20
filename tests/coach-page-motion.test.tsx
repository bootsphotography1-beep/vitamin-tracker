// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { TrainingProvider, useTraining } from "../src/components/train/TrainingContext";
import { TrainScreen } from "../src/components/train/TrainScreen";
import { QuickEntry } from "../src/components/train/QuickEntry";
import { CoachChat } from "../src/components/train/CoachChat";
import { Offer, Introduction, PremiumDraft } from "../src/components/train/CoachScreens";
import { todayKey } from "../src/lib/dates";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import { initialTraining } from "../src/lib/train/workout";
import {
  COACH_ENABLED,
  QUICK_LOG_ENABLED,
  setCoachEnabled,
  setQuickLogEnabled,
} from "../src/lib/mikeFeatures";

/* Build 162: the full-screen Coach chat, premium draft, intro/reward and
 * Quick log/Coach offer leave through the shared useExitGhost "page" pattern
 * (an inert, aria-hidden copy that preserves scroll and respects reduced
 * motion) instead of unmounting in one frame, and every one is a labelled
 * modal dialog. Preview routing only bypasses the paywall when Coach is
 * enabled AND a gateway is configured. */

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

/** Capture the TrainingContext `show` navigator so tests can change pages. */
let capturedShow: ((p: "mealEntry" | "workoutEntry" | "intro" | "offer" | "chat" | "quick" | "reward" | null) => void) | null = null;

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

  it("Offer (coach source) renders as a labelled modal dialog", () => {
    const view = renderApp(createElement(Offer, { source: "coach" }));
    try {
      const dialog = document.body.querySelector<HTMLElement>(".tr-offer");
      expect(dialog).toBeTruthy();
      expect(dialog!.getAttribute("role")).toBe("dialog");
      expect(dialog!.getAttribute("aria-modal")).toBe("true");
      expect(dialog!.getAttribute("aria-label")).toBe("Coach");
    } finally {
      view.unmount();
    }
  });

  it("Offer (quick source) renders as a labelled modal dialog", () => {
    const view = renderApp(createElement(Offer, { source: "quick" }));
    try {
      const dialog = document.body.querySelector<HTMLElement>(".tr-offer");
      expect(dialog).toBeTruthy();
      expect(dialog!.getAttribute("role")).toBe("dialog");
      expect(dialog!.getAttribute("aria-modal")).toBe("true");
      expect(dialog!.getAttribute("aria-label")).toBe("Quick log");
    } finally {
      view.unmount();
    }
  });

  it("Introduction renders as a labelled modal dialog", () => {
    const view = renderApp(createElement(Introduction));
    try {
      const dialog = document.body.querySelector<HTMLElement>(".tr-intro");
      expect(dialog).toBeTruthy();
      expect(dialog!.getAttribute("role")).toBe("dialog");
      expect(dialog!.getAttribute("aria-modal")).toBe("true");
      expect(dialog!.getAttribute("aria-label")).toBe("Meet Coach");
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
      expect(ghost!.style.transform).toBe("translate3d(24px, 0px, 0px)");
      expect(ghost!.style.opacity).toBe("0");
      finishPageGhost();
      expect(document.body.querySelector(".mike-exit-ghost")).toBeNull();
    } finally {
      view.unmount();
    }
  });

  it("Offer leaves an inert, aria-hidden ghost that preserves .tr-scroll scroll", () => {
    const view = renderApp(createElement(Offer, { source: "coach" }));
    try {
      const offer = document.body.querySelector<HTMLElement>(".tr-offer")!;
      const scroll = offer.querySelector<HTMLElement>(".tr-scroll")!;
      scroll.scrollTop = 80;

      act(() => view.root.unmount());

      const ghost = document.body.querySelector<HTMLElement>(".mike-exit-ghost");
      expect(ghost).toBeTruthy();
      expect(ghost!.getAttribute("aria-hidden")).toBe("true");
      expect(ghost!.inert).toBe(true);
      const ghostScroll = ghost!.querySelector<HTMLElement>(".tr-scroll");
      expect(ghostScroll).toBeTruthy();
      expect(ghostScroll!.scrollTop).toBe(80);
      finishPageGhost();
      expect(document.body.querySelector(".mike-exit-ghost")).toBeNull();
    } finally {
      view.unmount();
    }
  });

  it("Introduction leaves an inert, aria-hidden ghost that preserves .tr-scroll scroll", () => {
    const view = renderApp(createElement(Introduction));
    try {
      const intro = document.body.querySelector<HTMLElement>(".tr-intro")!;
      const scroll = intro.querySelector<HTMLElement>(".tr-scroll")!;
      scroll.scrollTop = 60;

      act(() => view.root.unmount());

      const ghost = document.body.querySelector<HTMLElement>(".mike-exit-ghost");
      expect(ghost).toBeTruthy();
      expect(ghost!.getAttribute("aria-hidden")).toBe("true");
      expect(ghost!.inert).toBe(true);
      const ghostScroll = ghost!.querySelector<HTMLElement>(".tr-scroll");
      expect(ghostScroll).toBeTruthy();
      expect(ghostScroll!.scrollTop).toBe(60);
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
    const view = renderApp(createElement(Offer, { source: "coach" }));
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

describe("intro copy uses sentence-case Quick log", () => {
  it("Introduction benefits list says 'Quick log', not 'Quick Log'", () => {
    const view = renderApp(createElement(Introduction));
    try {
      const intro = document.body.querySelector<HTMLElement>(".tr-intro")!;
      const text = intro.textContent ?? "";
      expect(text).toContain("Quick log on Today");
      expect(text).not.toContain("Quick Log");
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
    seedEarnedReward();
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

  it("TrainOverlays renders Offer (not CoachChat) for chat when not premium", () => {
    const view = renderApp(createElement(ShowCapture));
    try {
      act(() => capturedShow!("chat"));
      // Coach enabled, not premium -> Offer.
      expect(document.body.querySelector(".tr-offer")).toBeTruthy();
      expect(document.body.querySelector(".coach-chat")).toBeNull();
    } finally {
      view.unmount();
    }
  });
});
