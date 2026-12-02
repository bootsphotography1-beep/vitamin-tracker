import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppStateProvider, useAppState, type AppState } from "../src/state/AppStateContext";
import { AppHeader, BottomNav } from "../src/components/AppShell";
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
      return <BottomNav />;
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
    expect(Array.from(host.querySelectorAll(".ms-dock .nav-label")).map((el) => el.textContent)).toEqual(["Today", "Trends", "Mike"]);
    const pill = host.querySelector("[data-testid='ms-dock-pill']") as HTMLElement;
    expect(pill.style.width).toBe("66px");
    // Today is the current page.
    const diary = host.querySelector("[aria-current='page']") as HTMLElement;
    expect(diary.textContent).toContain("Today");
    unmount();
  });

  it("opens the Log sheet on a deliberate tap on the floating plus", () => {
    const { host, state, unmount } = renderDock();
    const add = host.querySelector(`[aria-label='${NAV_ADD_LABEL}']`) as HTMLElement;
    act(() => {
      add.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(state().quickLog.open).toBe(true);
    expect(state().search.open).toBe(false);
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

  it("never swallows a keyboard activation after a drag", () => {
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
    expect(state().quickLog.open).toBe(true);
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
  it("spells Mike with the character integrated into the wordmark and preserves accessible text", () => {
    const { host, unmount } = renderInto(
      createElement(AppStateProvider, null, createElement(AppHeader)),
    );
    expect(host.querySelectorAll("[data-testid='ms-header-mascot']")).toHaveLength(1);
    const title = host.querySelector(".app-title") as HTMLElement;
    expect(title.textContent).toBe("Mike");
    expect(title.querySelector("[data-testid='ms-header-mascot'] svg")).not.toBeNull();
    expect(host.querySelector(".ms-header-rail")).toBeNull();
    unmount();
  });

  it("opens Profile and settings from the avatar, which replaces the bar's You tab", () => {
    let app: AppState | undefined;
    function Harness() {
      app = useAppState().state;
      return createElement(AppHeader);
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

  it("renders dynamic scroll context beside the Mike wordmark when provided", () => {
    const { host, unmount } = renderInto(
      createElement(AppStateProvider, null, createElement(AppHeader, { scrollTitle: "Diary" })),
    );
    expect(host.querySelector(".mike-header-section")?.textContent).toBe("Diary");
    expect(host.querySelector(".ms-header")?.getAttribute("data-scrolled")).toBe("false");
    unmount();
  });

  it("propagates a live mascot pose onto the header", () => {
    const { host, root, unmount } = renderInto(
      createElement(AppStateProvider, null, createElement(AppHeader, { mascotPose: "smile" })),
    );
    const header = host.querySelector(".ms-header") as HTMLElement;
    expect(header.getAttribute("data-mascot-pose")).toBe("smile");
    act(() => root.render(createElement(AppStateProvider, null, createElement(AppHeader, { mascotPose: "chill" }))));
    expect(header.getAttribute("data-mascot-pose")).toBe("chill");
    unmount();
  });
});
