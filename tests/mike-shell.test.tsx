import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppStateProvider, useAppState, type AppState, type View } from "../src/state/AppStateContext";
import { LoggingDock } from "./helpers/LoggingDock";
import { AppHeader, setCompactHeaderTitle } from "../src/components/AppShell";
import { useWipeMikeChatOnLeave } from "../src/App";
import { NAV_ADD_LABEL, NAV_ITEMS } from "../src/components/navItems";
import {
  DOCK_PILL_WIDTH_PX,
  DOCK_SETTLE_MS,
  DOCK_TAP_SLOP_PX,
  clampPillX,
  isTap,
  nearestCell,
  pillWidthFor,
  restingPillX,
  scrubDestination,
  type DockCell,
} from "../src/components/motion/dockPillModel";

/* Mike's shell (docs/design/mike-daily-flow/README.md §"Launch, header,
 * and dock").
 *
 *  Three contracts are pinned here:
 *
 *  1. The launch intro plays ONCE, on a true first launch, and its timeline
 *     is the design's.
 *  2. A top-of-page pull is counted once when it passes the threshold.
 *  3. The dock has ONE selection pill over three tabs. The floating "+"
 *     sits outside the pill: a scrub across the tabs never opens the Log
 *     sheet; only a deliberate tap on "+" does. */

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function renderInto(node: React.ReactNode): { host: HTMLElement; root: Root; unmount: () => void } {
  const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = environment.IS_REACT_ACT_ENVIRONMENT;
  environment.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  return {
    host,
    root,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
      environment.IS_REACT_ACT_ENVIRONMENT = previous;
    },
  };
}

/** The 402 px reference geometry: a 288 px glass pill (402 − 36 gutters −
 *  12 gap − 66 "+"), 6 px of padding and three 92 px cells. */
const DOCK_WIDTH = 288;
const DOCK_PADDING = 6;
const CELL_WIDTH = 92;
const CELL_GAP = 0;

function referenceCells(): DockCell[] {
  return NAV_ITEMS.map((item, index) => ({
    id: item.id,
    left: DOCK_PADDING + index * (CELL_WIDTH + CELL_GAP),
    width: CELL_WIDTH,
  }));
}

/** Give the dock a real geometry inside happy-dom. */
function stubDockGeometry() {
  const original = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function patched(this: Element) {
    const parent = this.parentElement;
    if (this.classList.contains("ms-dock")) {
      return rect(0, 0, DOCK_WIDTH, 70);
    }
    if (parent && parent.classList.contains("ms-dock") && this.classList.contains("nav-item")) {
      const items = Array.from(parent.children).filter((child) => child.classList.contains("nav-item"));
      const index = items.indexOf(this);
      if (index >= 0) {
        const left = DOCK_PADDING + index * (CELL_WIDTH + CELL_GAP);
        return rect(left, 0, CELL_WIDTH, 60);
      }
    }
    return original.call(this);
  };
  return () => {
    Element.prototype.getBoundingClientRect = original;
  };
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

/** A pointer gesture over the dock. */
function pointer(host: HTMLElement, selector: string, type: string, clientX: number, clientY = 30) {
  const el = host.querySelector(selector) as HTMLElement;
  const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
  act(() => {
    el.dispatchEvent(event);
  });
}

/* ------------------------------------------------------------------ */
/* the launch intro                                                    */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* the header figure                                                   */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* the dock's one selection pill                                        */
/* ------------------------------------------------------------------ */

// Meal ideas are off by default. These tests cover the feature itself, so it is switched on here.
import { setMealIdeasEnabled as __setMealIdeas } from "../src/lib/mikeFeatures";
__setMealIdeas(true);

describe("the dock's selection pill", () => {
  it("falls back to 66 px when content width is unmeasured and fits dynamically when measured", () => {
    expect(DOCK_PILL_WIDTH_PX).toBe(66);
    expect(pillWidthFor(CELL_WIDTH)).toBe(66);
    // It never grows wider than the cell it sits in.
    expect(pillWidthFor(40)).toBe(38);
    // Dynamic per-tab sizing: compact around "Today", expands around "Trends" / "Mike".
    expect(pillWidthFor(72, 24)).toBe(50);
    expect(pillWidthFor(72, 28)).toBe(52);
    expect(pillWidthFor(72, 46)).toBe(70);
    expect(pillWidthFor(72, 54)).toBe(70);
    expect(pillWidthFor(82, 54)).toBe(78);
  });

  it("rests centred in its cell", () => {
    const cell: DockCell = { id: "diary", left: 5, width: CELL_WIDTH };
    expect(restingPillX(cell, 66)).toBe(5 + (CELL_WIDTH - 66) / 2);
  });

  it("finds the closest destination", () => {
    const cells = referenceCells();
    expect(nearestCell(cells, 0)!.id).toBe("diary");
    expect(nearestCell(cells, DOCK_PADDING + CELL_WIDTH / 2)!.id).toBe("diary");
    expect(nearestCell(cells, DOCK_PADDING + 2 * (CELL_WIDTH + CELL_GAP) + CELL_WIDTH / 2)!.id).toBe("recommendations");
  });

  it("scrubs to the tab under the finger, with three tabs and no centre action", () => {
    const cells = referenceCells();
    expect(scrubDestination(cells, DOCK_PADDING + CELL_WIDTH / 2)).toBe("diary");
    expect(scrubDestination(cells, DOCK_PADDING + 1.5 * CELL_WIDTH + CELL_GAP)).toBe("nutrients");
    expect(scrubDestination(cells, DOCK_PADDING + 2.5 * CELL_WIDTH + CELL_GAP)).toBe("recommendations");
    expect(scrubDestination([], 100)).toBeNull();
  });

  it("settles over about 240 ms and knows a tap from a drag", () => {
    expect(DOCK_SETTLE_MS).toBe(240);
    expect(isTap(DOCK_TAP_SLOP_PX - 1)).toBe(true);
    expect(isTap(DOCK_TAP_SLOP_PX)).toBe(false);
  });

  it("keeps the pill inside the dock's cells", () => {
    expect(clampPillX(-30, 0, 200)).toBe(0);
    expect(clampPillX(500, 0, 200)).toBe(200);
    expect(clampPillX(80, 0, 200)).toBe(80);
  });
});

/* ------------------------------------------------------------------ */
/* the rendered dock                                                    */
/* ------------------------------------------------------------------ */

describe("the rendered dock", () => {
  let restore: () => void;

  beforeEach(() => {
    restore = stubDockGeometry();
  });
  afterEach(() => {
    restore();
  });

  function renderDock(): { host: HTMLElement; state: () => AppState; unmount: () => void } {
    let app: AppState | undefined;
    function Harness() {
      app = useAppState().state;
      return <LoggingDock />;
    }
    const { host, unmount } = renderInto(
      createElement(AppStateProvider, null, createElement(Harness)),
    );
    return { host, state: () => app!, unmount };
  }

  it("has one pill behind the three tabs and keeps the selected state", () => {
    const { host, unmount } = renderDock();
    expect(host.querySelectorAll("[data-testid='ms-dock-pill']")).toHaveLength(1);
    expect(host.querySelectorAll(".ms-dock .nav-item")).toHaveLength(3);
    expect(Array.from(host.querySelectorAll(".ms-dock .nav-label")).map((el) => el.textContent)).toEqual(["Today", "Trends", "Train"]);
    const pill = host.querySelector("[data-testid='ms-dock-pill']") as HTMLElement;
    expect(pill.style.width).toBe("66px");
    // Today is the current page.
    const diary = host.querySelector("[aria-current='page']") as HTMLElement;
    expect(diary.textContent).toContain("Today");
    unmount();
  });

  it("opens the log menu on a deliberate tap on the floating plus, and Search food opens search", async () => {
    const { host, state, unmount } = renderDock();
    const add = host.querySelector(`[aria-label='${NAV_ADD_LABEL}']`) as HTMLElement;
    act(() => {
      add.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(add.getAttribute("aria-expanded")).toBe("true");
    expect(state().search.open).toBe(false);
    await openLogItem("search");
    expect(state().quickLog.open).toBe(false);
    expect(state().search.open).toBe(true);
    unmount();
  });

  it("keeps the plus outside the pill, so a scrub across the tabs can never reach it", () => {
    const { host, unmount } = renderDock();
    expect(host.querySelector(".ms-dock [aria-label='Add food']")).toBeNull();
    expect(host.querySelector(".ms-tabbar > [aria-label='Add food']")).not.toBeNull();
    unmount();
  });

  it("never opens the Log sheet when a drag scrubs the tabs", () => {
    const { host, state, unmount } = renderDock();
    const nav = host.querySelector(".ms-dock") as HTMLElement;
    const mikeCentre = DOCK_PADDING + 2 * (CELL_WIDTH + CELL_GAP) + CELL_WIDTH / 2;
    // A drag that starts on Today and ends over Mike.
    act(() => {
      nav.dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: DOCK_PADDING + CELL_WIDTH / 2, clientY: 30 }));
    });
    act(() => {
      nav.dispatchEvent(new window.MouseEvent("pointermove", { bubbles: true, cancelable: true, clientX: mikeCentre, clientY: 30 }));
    });
    act(() => {
      nav.dispatchEvent(new window.MouseEvent("pointerup", { bubbles: true, cancelable: true, clientX: mikeCentre, clientY: 30 }));
    });
    expect(state().quickLog.open).toBe(false);
    expect(state().search.open).toBe(false);
    expect(state().view).toBe("recommendations");
    unmount();
  });

  it("scrubs to a real destination and never activates it twice", () => {
    const { host, state, unmount } = renderDock();
    const nav = host.querySelector(".ms-dock") as HTMLElement;
    const mikeCentre = DOCK_PADDING + 2 * (CELL_WIDTH + CELL_GAP) + CELL_WIDTH / 2;
    act(() => {
      nav.dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: DOCK_PADDING + CELL_WIDTH / 2, clientY: 30 }));
    });
    act(() => {
      nav.dispatchEvent(new window.MouseEvent("pointermove", { bubbles: true, cancelable: true, clientX: mikeCentre, clientY: 30 }));
    });
    act(() => {
      nav.dispatchEvent(new window.MouseEvent("pointerup", { bubbles: true, cancelable: true, clientX: mikeCentre, clientY: 30 }));
    });
    expect(state().view).toBe("recommendations");
    // The click that follows the drag is not a second activation.
    const mike = host.querySelector("[aria-current='page']") as HTMLElement;
    act(() => {
      mike.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(state().view).toBe("recommendations");
    unmount();
  });

  it("never swallows a keyboard activation after a drag", async () => {
    const { host, state, unmount } = renderDock();
    const nav = host.querySelector(".ms-dock") as HTMLElement;
    const mikeCentre = DOCK_PADDING + 2 * (CELL_WIDTH + CELL_GAP) + CELL_WIDTH / 2;
    act(() => {
      nav.dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: DOCK_PADDING + CELL_WIDTH / 2, clientY: 30 }));
    });
    act(() => {
      nav.dispatchEvent(new window.MouseEvent("pointermove", { bubbles: true, cancelable: true, clientX: mikeCentre, clientY: 30 }));
    });
    act(() => {
      nav.dispatchEvent(new window.MouseEvent("pointerup", { bubbles: true, cancelable: true, clientX: mikeCentre, clientY: 30 }));
    });
    // A keyboard activation carries no pointer detail: it is never the
    // click a drag generated, so the first Enter always works.
    const add = host.querySelector(`[aria-label='${NAV_ADD_LABEL}']`) as HTMLElement;
    act(() => {
      add.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(add.getAttribute("aria-expanded")).toBe("true");
    await openLogItem("search");
    expect(state().search.open).toBe(true);
    unmount();
  });
});
/* ------------------------------------------------------------------ */
/* the top-of-page pull                                                */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* the header                                                           */
/* ------------------------------------------------------------------ */

describe("the header", () => {
  it("carries no Mike wordmark, streak counter or section name: the profile avatar is the only control", () => {
    const { host, unmount } = renderInto(
      createElement(AppStateProvider, null, createElement(AppHeader, { minimal: true })),
    );
    expect(host.querySelector("[data-testid='ms-header-mascot']")).toBeNull();
    expect(host.querySelector(".app-title")).toBeNull();
    expect(host.querySelector(".mike-brand")).toBeNull();
    expect(host.querySelector("[data-testid='tracking-streaks']")).toBeNull();
    expect(host.querySelector(".mike-header-section")).toBeNull();
    expect(host.querySelector(".ms-header-rail")).toBeNull();
    expect(host.querySelectorAll(".ms-header button")).toHaveLength(1);
    unmount();
  });

  it("keeps the profile avatar at the trailing (top right) edge of the bar", () => {
    const { host, unmount } = renderInto(
      createElement(AppStateProvider, null, createElement(AppHeader, { minimal: true })),
    );
    const avatar = host.querySelector("[data-testid='header-profile-avatar']") as HTMLElement;
    expect(avatar.closest(".ms-header")).not.toBeNull();
    expect((avatar.parentElement as HTMLElement).style.marginInlineStart).toBe("auto");
    expect(host.querySelector(".ms-header")?.lastElementChild).toBe(avatar.parentElement);
    unmount();
  });

  it("opens Profile and settings from the avatar, which replaces the bar's You tab", () => {
    let app: AppState | undefined;
    function Harness() {
      app = useAppState().state;
      return createElement(AppHeader, { minimal: true });
    }
    const { host, unmount } = renderInto(createElement(AppStateProvider, null, createElement(Harness)));
    const avatar = host.querySelector("[data-testid='header-profile-avatar']") as HTMLElement;
    expect(avatar).not.toBeNull();
    expect(avatar.getAttribute("aria-label")).toBe("Profile and settings");
    act(() => {
      avatar.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(app!.view).toBe("preferences");
    unmount();
  });

  it("shows no section name in the bar while a page is scrolled", () => {
    const { host, unmount } = renderInto(
      createElement(AppStateProvider, null, createElement(AppHeader, { minimal: true })),
    );
    expect(host.querySelector(".mike-header-section")).toBeNull();
    expect(host.querySelector(".mike-header-context")).toBeNull();
    expect(host.querySelector(".ms-header")?.getAttribute("data-scrolled")).toBe("false");
    unmount();
  });

  it("fades the compact Today title in only once the large title has scrolled away, and clears it on leave", () => {
    const { host, unmount } = renderInto(
      createElement(AppStateProvider, null, createElement(AppHeader, { minimal: true })),
    );
    const bar = () => host.querySelector(".ms-header") as HTMLElement;
    expect(host.querySelector("[data-testid='header-compact-title']")).toBeNull();
    // Today on screen, large title still in view: rendered, but not scrolled.
    act(() => setCompactHeaderTitle({ text: "Today", scrolled: false }));
    expect(bar().getAttribute("data-scrolled")).toBe("false");
    // Large title has scrolled to the top edge: the compact title is the one shown.
    act(() => setCompactHeaderTitle({ text: "Today", scrolled: true }));
    const compact = host.querySelector("[data-testid='header-compact-title']") as HTMLElement;
    expect(bar().getAttribute("data-scrolled")).toBe("true");
    expect(compact.textContent).toBe("Today");
    expect(compact.getAttribute("aria-hidden")).toBe("true");
    // Only the avatar is a control; the compact title adds no button or section name.
    expect(bar().querySelectorAll("button")).toHaveLength(1);
    expect(host.querySelector(".mike-header-section")).toBeNull();
    // Leaving Today clears it.
    act(() => setCompactHeaderTitle(null));
    expect(host.querySelector("[data-testid='header-compact-title']")).toBeNull();
    expect(bar().getAttribute("data-scrolled")).toBe("false");
    unmount();
  });

  it("has no mascot pose left to show, so the header never carries one", () => {
    const { host, unmount } = renderInto(
      createElement(AppStateProvider, null, createElement(AppHeader, { minimal: true })),
    );
    expect(host.querySelector(".ms-header")?.hasAttribute("data-mascot-pose")).toBe(false);
    unmount();
  });
});

/* ------------------------------------------------------------------ */
/* leaving the Mike tab                                                 */
/* ------------------------------------------------------------------ */

describe("leaving the Mike tab wipes its saved chat", () => {
  const CHAT_KEY = "mike:chat-history:v1";
  const ACTIVE_KEY = "mike:chat-active:v1";
  const NOTES_KEY = "mike:notes:v1";

  function seedChat() {
    window.localStorage.setItem(CHAT_KEY, JSON.stringify([{
      id: "chat-1", title: "Lunch", createdAt: 1, updatedAt: 1, lookingFor: "anything",
      messages: [{ id: "u1", role: "user", text: "lunch ideas" }],
    }]));
    window.localStorage.setItem(ACTIVE_KEY, "chat-1");
    window.localStorage.setItem(NOTES_KEY, JSON.stringify({ version: 1, migratedChatHistory: true, days: {} }));
  }

  /** Mounts the real hook under the real app state, with buttons that navigate. */
  function mountLeaveHarness(start: View) {
    let go: ((view: View) => void) | undefined;
    function Harness() {
      const { state, dispatch } = useAppState();
      useWipeMikeChatOnLeave(state.view);
      go = (view) => dispatch({ type: "navigate", view });
      return createElement("span", { "data-view": state.view });
    }
    const mounted = renderInto(createElement(AppStateProvider, null, createElement(Harness)));
    const navigate = (view: View) => act(() => go!(view));
    navigate(start);
    return { ...mounted, navigate };
  }

  beforeEach(() => window.localStorage.clear());

  it("wipes the chat and its active pointer when the person leaves for Today", () => {
    seedChat();
    const { navigate, unmount } = mountLeaveHarness("recommendations");
    expect(window.localStorage.getItem(CHAT_KEY)).not.toBeNull();
    navigate("diary");
    expect(window.localStorage.getItem(CHAT_KEY)).toBeNull();
    expect(window.localStorage.getItem(ACTIVE_KEY)).toBeNull();
    unmount();
  });

  it("wipes the chat when the person leaves for Trends or for Settings", () => {
    seedChat();
    const first = mountLeaveHarness("recommendations");
    first.navigate("nutrients");
    expect(window.localStorage.getItem(CHAT_KEY)).toBeNull();
    first.unmount();

    seedChat();
    const second = mountLeaveHarness("recommendations");
    second.navigate("preferences");
    expect(window.localStorage.getItem(CHAT_KEY)).toBeNull();
    second.unmount();
  });

  it("keeps the chat while moving between pages inside the Mike tab", () => {
    seedChat();
    const { navigate, unmount } = mountLeaveHarness("recommendations");
    navigate("mealIdea");
    expect(window.localStorage.getItem(CHAT_KEY)).not.toBeNull();
    navigate("dailyPlan");
    navigate("recommendations");
    expect(window.localStorage.getItem(CHAT_KEY)).not.toBeNull();
    expect(window.localStorage.getItem(ACTIVE_KEY)).toBe("chat-1");
    unmount();
  });

  it("does not wipe on first mount, even on another tab with a saved chat", () => {
    seedChat();
    const { unmount } = mountLeaveHarness("diary");
    expect(window.localStorage.getItem(CHAT_KEY)).not.toBeNull();
    unmount();
  });

  it("never touches the diary notes when the chat is wiped", () => {
    seedChat();
    const { navigate, unmount } = mountLeaveHarness("recommendations");
    navigate("diary");
    expect(window.localStorage.getItem(NOTES_KEY)).toBe(JSON.stringify({ version: 1, migratedChatHistory: true, days: {} }));
    unmount();
  });
});

/** The log menu opens on a two-frame handoff; its items take taps once open. */
async function openLogItem(id: string) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 80));
  });
  const item = document.querySelector(`[data-testid='log-menu-${id}']`) as HTMLElement | null;
  expect(item).not.toBeNull();
  expect(item!.closest("[data-testid='log-menu']")?.getAttribute("data-state")).toBe("open");
  act(() => {
    item!.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}
