import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppStateProvider, useAppState, type AppState } from "../src/state/AppStateContext";
import { AppHeader, BottomNav } from "../src/components/AppShell";
import { usePullToHop } from "../src/components/motion/usePullToHop";
import { NAV_ACTION_ID, NAV_ITEMS } from "../src/components/navItems";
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
import {
  HEADER_PULL_MAX_PX,
  HEADER_PULL_THRESHOLD_PX,
  dampedPull,
  isHopPull,
  isVerticalPull,
} from "../src/components/motion/headerMascotModel";
import {
  LAUNCH_APEX_MS,
  LAUNCH_APEX_PX,
  LAUNCH_FADE_END_MS,
  LAUNCH_FADE_START_MS,
  LAUNCH_INTRO_KEY,
  LAUNCH_LAND_MS,
  LAUNCH_SETTLE_MS,
  LAUNCH_SQUASH_MS,
  hasSeenLaunchIntro,
  launchPhase,
  markLaunchIntroSeen,
  shouldPlayLaunchIntro,
} from "../src/components/motion/launchIntroModel";

/* Mike's shell (docs/design/mike-daily-flow/README.md §"Launch, header,
 * and dock").
 *
 *  Three contracts are pinned here:
 *
 *  1. The launch intro plays ONCE, on a true first launch, and its timeline
 *     is the design's.
 *  2. The header figure follows a pull and hops once above the threshold.
 *  3. The dock has ONE selection pill. A scrub across the centre action
 *     keeps the last real tab and never opens search; only a deliberate
 *     tap opens it. */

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

/** The 390 px reference geometry: a 366 px dock, 5 px of padding, five
 *  69.6 px cells and 2 px of gap between them. */
const DOCK_WIDTH = 366;
const DOCK_PADDING = 5;
const CELL_WIDTH = 69.6;
const CELL_GAP = 2;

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

describe("the launch intro", () => {
  it("runs the design's timeline", () => {
    expect(LAUNCH_FADE_START_MS).toBe(110);
    expect(LAUNCH_FADE_END_MS).toBe(260);
    expect(LAUNCH_SQUASH_MS).toBe(290);
    expect(LAUNCH_APEX_MS).toBe(460);
    expect(LAUNCH_APEX_PX).toBe(34);
    expect(LAUNCH_LAND_MS).toBe(660);
    expect(LAUNCH_SETTLE_MS).toBe(840);
  });

  it("moves through its phases in order", () => {
    expect(launchPhase(0)).toBe("m");
    expect(launchPhase(110)).toBe("assembling");
    expect(launchPhase(259)).toBe("assembling");
    expect(launchPhase(290)).toBe("squash");
    expect(launchPhase(460)).toBe("apex");
    expect(launchPhase(660)).toBe("landing");
    expect(launchPhase(840)).toBe("settled");
  });

  it("plays on a true first launch only", () => {
    expect(
      shouldPlayLaunchIntro({ viewKind: "first-run", shouldShow: true, reducedMotion: false }),
    ).toBe(true);
    // A routine reopening, a replay and a saved-draft launch never play it.
    expect(
      shouldPlayLaunchIntro({ viewKind: "walkthrough", shouldShow: true, reducedMotion: false }),
    ).toBe(false);
    expect(
      shouldPlayLaunchIntro({ viewKind: "draft-resume", shouldShow: true, reducedMotion: false }),
    ).toBe(false);
    expect(
      shouldPlayLaunchIntro({ viewKind: "result", shouldShow: false, reducedMotion: false }),
    ).toBe(false);
    // Reduce Motion never plays it.
    expect(
      shouldPlayLaunchIntro({ viewKind: "first-run", shouldShow: true, reducedMotion: true }),
    ).toBe(false);
  });

  it("is marked once, in its own key, and never touches the diary payload", () => {
    expect(hasSeenLaunchIntro()).toBe(false);
    markLaunchIntroSeen();
    expect(hasSeenLaunchIntro()).toBe(true);
    expect(
      shouldPlayLaunchIntro({ viewKind: "first-run", shouldShow: true, reducedMotion: false }),
    ).toBe(false);
    // The marker is its own key: the app's payload is untouched.
    expect(window.localStorage.getItem("bloom:v1")).toBeNull();
    expect(window.localStorage.getItem(LAUNCH_INTRO_KEY)).toBe("1");
  });
});

/* ------------------------------------------------------------------ */
/* the header figure                                                   */
/* ------------------------------------------------------------------ */

describe("the header figure", () => {
  it("follows a downward pull and nothing else", () => {
    expect(dampedPull(-40)).toBe(0);
    expect(dampedPull(0)).toBe(0);
    expect(dampedPull(100)).toBe(100 * 0.4);
    // The pull is bounded.
    expect(dampedPull(1000)).toBe(HEADER_PULL_MAX_PX);
  });

  it("never treats a horizontal touch as a pull", () => {
    expect(isVerticalPull(60, 10)).toBe(false);
    expect(isVerticalPull(-60, 10)).toBe(false);
    expect(isVerticalPull(4, 30)).toBe(true);
  });

  it("hops once above the threshold and settles below it", () => {
    expect(isHopPull(HEADER_PULL_THRESHOLD_PX)).toBe(true);
    expect(isHopPull(HEADER_PULL_THRESHOLD_PX - 1)).toBe(false);
    expect(isHopPull(0)).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* the dock's one selection pill                                        */
/* ------------------------------------------------------------------ */

describe("the dock's selection pill", () => {
  it("is 66 px wide at the 390 px reference", () => {
    expect(DOCK_PILL_WIDTH_PX).toBe(66);
    expect(pillWidthFor(CELL_WIDTH)).toBe(66);
    // It never grows wider than the cell it sits in.
    expect(pillWidthFor(40)).toBe(38);
  });

  it("rests centred in its cell", () => {
    const cell: DockCell = { id: "diary", left: 5, width: CELL_WIDTH };
    expect(restingPillX(cell, 66)).toBe(5 + (CELL_WIDTH - 66) / 2);
  });

  it("finds the closest destination", () => {
    const cells = referenceCells();
    expect(nearestCell(cells, 0)!.id).toBe("diary");
    expect(nearestCell(cells, 5 + CELL_WIDTH / 2)!.id).toBe("diary");
    expect(nearestCell(cells, 5 + 4 * (CELL_WIDTH + CELL_GAP) + CELL_WIDTH / 2)!.id).toBe("you");
  });

  it("keeps the last real tab when a scrub crosses the centre action", () => {
    const cells = referenceCells();
    const addCentre = 5 + 2 * (CELL_WIDTH + CELL_GAP) + CELL_WIDTH / 2;
    // Crossing Add never selects it and never returns null.
    expect(scrubDestination(cells, addCentre, "nutrients", NAV_ACTION_ID)).toBe("nutrients");
    // A real destination updates as the drag crosses it.
    expect(scrubDestination(cells, 5 + 4 * (CELL_WIDTH + CELL_GAP) + CELL_WIDTH / 2, "nutrients", NAV_ACTION_ID)).toBe("you");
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

  it("has one pill behind the destinations and keeps the selected state", () => {
    const { host, unmount } = renderDock();
    expect(host.querySelectorAll("[data-testid='ms-dock-pill']")).toHaveLength(1);
    const pill = host.querySelector("[data-testid='ms-dock-pill']") as HTMLElement;
    expect(pill.style.width).toBe("66px");
    // The diary is the current page.
    const diary = host.querySelector("[aria-current='page']") as HTMLElement;
    expect(diary.textContent).toContain("Diary");
    unmount();
  });

  it("opens search on a deliberate tap on the centre action", () => {
    const { host, state, unmount } = renderDock();
    const add = host.querySelector("[aria-label='Add food']") as HTMLElement;
    act(() => {
      add.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(state().search.open).toBe(true);
    unmount();
  });

  it("never opens search when a drag crosses the centre action", () => {
    const { host, state, unmount } = renderDock();
    const nav = host.querySelector(".ms-dock") as HTMLElement;
    const addCentre = 5 + 2 * (CELL_WIDTH + CELL_GAP) + CELL_WIDTH / 2;
    // A drag that starts on the diary and ends over Add.
    act(() => {
      nav.dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: 5 + CELL_WIDTH / 2, clientY: 30 }));
    });
    act(() => {
      nav.dispatchEvent(new window.MouseEvent("pointermove", { bubbles: true, cancelable: true, clientX: addCentre, clientY: 30 }));
    });
    act(() => {
      nav.dispatchEvent(new window.MouseEvent("pointerup", { bubbles: true, cancelable: true, clientX: addCentre, clientY: 30 }));
    });
    // The last real tab is still selected, and search never opened.
    expect(state().search.open).toBe(false);
    expect(state().view).toBe("diary");
    unmount();
  });

  it("scrubs to a real destination and never activates it twice", () => {
    const { host, state, unmount } = renderDock();
    const nav = host.querySelector(".ms-dock") as HTMLElement;
    const youCentre = 5 + 4 * (CELL_WIDTH + CELL_GAP) + CELL_WIDTH / 2;
    act(() => {
      nav.dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: 5 + CELL_WIDTH / 2, clientY: 30 }));
    });
    act(() => {
      nav.dispatchEvent(new window.MouseEvent("pointermove", { bubbles: true, cancelable: true, clientX: youCentre, clientY: 30 }));
    });
    act(() => {
      nav.dispatchEvent(new window.MouseEvent("pointerup", { bubbles: true, cancelable: true, clientX: youCentre, clientY: 30 }));
    });
    expect(state().view).toBe("preferences");
    // The click that follows the drag is not a second activation.
    const you = host.querySelector("[aria-current='page']") as HTMLElement;
    act(() => {
      you.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(state().view).toBe("preferences");
    unmount();
  });

  it("never swallows a keyboard activation after a drag", () => {
    const { host, state, unmount } = renderDock();
    const nav = host.querySelector(".ms-dock") as HTMLElement;
    const youCentre = 5 + 4 * (CELL_WIDTH + CELL_GAP) + CELL_WIDTH / 2;
    act(() => {
      nav.dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: 5 + CELL_WIDTH / 2, clientY: 30 }));
    });
    act(() => {
      nav.dispatchEvent(new window.MouseEvent("pointermove", { bubbles: true, cancelable: true, clientX: youCentre, clientY: 30 }));
    });
    act(() => {
      nav.dispatchEvent(new window.MouseEvent("pointerup", { bubbles: true, cancelable: true, clientX: youCentre, clientY: 30 }));
    });
    // A keyboard activation carries no pointer detail: it is never the
    // click a drag generated, so the first Enter always works.
    const add = host.querySelector("[aria-label='Add food']") as HTMLElement;
    act(() => {
      add.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(state().search.open).toBe(true);
    unmount();
  });
});

/* ------------------------------------------------------------------ */
/* the top-of-page pull                                                */
/* ------------------------------------------------------------------ */

describe("the top-of-page pull", () => {
  interface TouchPoint {
    identifier: number;
    clientX: number;
    clientY: number;
  }

  /** A real touch event: the browser's own touch pipeline, pointer
   *  cancellation included. */
  function touch(el: Element, type: string, x: number, y: number) {
    const point: TouchPoint = { identifier: 1, clientX: x, clientY: y };
    const event = new Event(type, { bubbles: true, cancelable: true }) as Event & {
      touches: TouchPoint[];
      changedTouches: TouchPoint[];
    };
    event.touches = type === "touchend" || type === "touchcancel" ? [] : [point];
    event.changedTouches = [point];
    act(() => {
      el.dispatchEvent(event);
    });
  }

  function renderScroller(): {
    host: HTMLElement;
    pulls: number[];
    hops: () => number;
    unmount: () => void;
  } {
    const pulls: number[] = [];
    let hops = 0;
    function Harness() {
      const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
      const handlers = usePullToHop({
        scroller,
        onPull: (px) => pulls.push(px),
        onHop: () => {
          hops += 1;
        },
      });
      return createElement("div", {
        ref: setScroller,
        className: "scroll-viewport",
        ...handlers,
      });
    }
    const { host, unmount } = renderInto(createElement(Harness));
    return { host, pulls, hops: () => hops, unmount };
  }

  it("follows a touch pull and hops once when it is released above the threshold", () => {
    const { host, pulls, hops, unmount } = renderScroller();
    const scroller = host.querySelector(".scroll-viewport") as HTMLElement;
    touch(scroller, "touchstart", 40, 10);
    touch(scroller, "touchmove", 40, 100);
    // The pull follows the finger, damped.
    expect(pulls[pulls.length - 1]).toBe(36);
    touch(scroller, "touchend", 40, 100);
    expect(hops()).toBe(1);
    // The pull always resets when the gesture ends.
    expect(pulls[pulls.length - 1]).toBe(0);
    unmount();
  });

  it("settles without a hop when the pull stays below the threshold", () => {
    const { host, pulls, hops, unmount } = renderScroller();
    const scroller = host.querySelector(".scroll-viewport") as HTMLElement;
    touch(scroller, "touchstart", 40, 10);
    touch(scroller, "touchmove", 40, 40);
    expect(pulls[pulls.length - 1]).toBe(12);
    touch(scroller, "touchend", 40, 40);
    expect(hops()).toBe(0);
    expect(pulls[pulls.length - 1]).toBe(0);
    unmount();
  });

  it("ignores a horizontal touch and always resets on a cancel", () => {
    const { host, pulls, hops, unmount } = renderScroller();
    const scroller = host.querySelector(".scroll-viewport") as HTMLElement;
    touch(scroller, "touchstart", 40, 10);
    touch(scroller, "touchmove", 140, 14);
    // A sideways touch is not a pull.
    expect(pulls[pulls.length - 1]).toBe(0);
    expect(hops()).toBe(0);
    touch(scroller, "touchcancel", 140, 14);
    expect(pulls[pulls.length - 1]).toBe(0);
    unmount();
  });

  it("survives the pointerup the browser sends before the touchend", () => {
    const { host, pulls, hops, unmount } = renderScroller();
    const scroller = host.querySelector(".scroll-viewport") as HTMLElement;
    touch(scroller, "touchstart", 40, 10);
    touch(scroller, "touchmove", 40, 100);
    // The browser's pointerup for the touch arrives BEFORE the touchend.
    const pointer = new window.MouseEvent("pointerup", { bubbles: true, cancelable: true, clientX: 40, clientY: 100 });
    Object.defineProperty(pointer, "pointerType", { value: "touch" });
    Object.defineProperty(pointer, "pointerId", { value: 1 });
    act(() => {
      scroller.dispatchEvent(pointer);
    });
    // The pointer stream never touches the touch gesture.
    expect(pulls[pulls.length - 1]).toBe(36);
    touch(scroller, "touchend", 40, 100);
    expect(hops()).toBe(1);
    expect(pulls[pulls.length - 1]).toBe(0);
    unmount();
  });

  it("still reads a mouse pull with pointer events", () => {
    const { host, pulls, hops, unmount } = renderScroller();
    const scroller = host.querySelector(".scroll-viewport") as HTMLElement;
    const pointer = (type: string, clientX: number, clientY: number) => {
      const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
      Object.defineProperty(event, "pointerType", { value: "mouse" });
      Object.defineProperty(event, "pointerId", { value: 1 });
      act(() => {
        scroller.dispatchEvent(event);
      });
    };
    pointer("pointerdown", 40, 10);
    pointer("pointermove", 40, 100);
    expect(pulls[pulls.length - 1]).toBe(36);
    pointer("pointerup", 40, 100);
    expect(hops()).toBe(1);
    expect(pulls[pulls.length - 1]).toBe(0);
    unmount();
  });
});

/* ------------------------------------------------------------------ */
/* the header                                                           */
/* ------------------------------------------------------------------ */

describe("the header", () => {
  it("shows one standing figure and keeps the wordmark for assistive technology", () => {
    const { host, unmount } = renderInto(
      createElement(AppStateProvider, null, createElement(AppHeader)),
    );
    expect(host.querySelectorAll("[data-testid='ms-header-mascot']")).toHaveLength(1);
    expect(host.querySelector(".app-title")!.textContent).toBe("Mike");
    expect(host.querySelector(".ms-header-rail")).not.toBeNull();
    unmount();
  });

  it("passes the pull and the hop to the figure", () => {
    const { host, unmount } = renderInto(
      createElement(AppStateProvider, null, createElement(AppHeader, { pull: 24, hopId: 2, hopFrom: 24 })),
    );
    const figure = host.querySelector("[data-testid='ms-header-mascot']") as HTMLElement;
    expect(figure.getAttribute("data-ms-pull")).toBe("24");
    expect(figure.getAttribute("data-ms-hop")).toBe("2");
    unmount();
  });
});
