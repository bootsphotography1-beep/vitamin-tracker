import { describe, expect, it, vi } from "vitest";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  HEADER_PULL_CUE_PX,
  HEADER_PULL_MAX_PX,
  HEADER_PULL_THRESHOLD_PX,
  dampedPull,
  refreshCue,
  type PullPhase,
} from "../src/components/motion/headerMascotModel";
import { usePullToHop } from "../src/components/motion/usePullToHop";
import { initialAppState, reducer } from "../src/state/AppStateContext";
import { STORAGE_KEY } from "../src/lib/storage";

/* The pull-to-refresh rules (docs/design/mike-daily-flow/mascot-refresh.md
 * "Mobile pull"). The numbers and the words are the design's; the refresh
 * itself is a RE-READ that never writes. */

describe("the pull", () => {
  it("is damped to 40% of the finger, and never travels further than 48px", () => {
    expect(dampedPull(90)).toBe(36);
    expect(dampedPull(1000)).toBe(HEADER_PULL_MAX_PX);
    // A finger that travels up is not a pull at all.
    expect(dampedPull(-40)).toBe(0);
    expect(dampedPull(0)).toBe(0);
  });

  it("shows the cue with room, and arms the refresh at the threshold", () => {
    // Nothing is said until there is room for the words.
    expect(refreshCue("rest", 40)).toBeNull();
    expect(refreshCue("pulling", HEADER_PULL_CUE_PX - 1)).toBeNull();
    expect(refreshCue("pulling", HEADER_PULL_CUE_PX)).toBe("Pull to refresh");
    expect(refreshCue("pulling", HEADER_PULL_THRESHOLD_PX)).toBe("Release to refresh");
    // The wait has its own words, and the return has none.
    expect(refreshCue("refreshing", 40)).toBe("Refreshing\u2026");
    expect(refreshCue("settling", 40)).toBeNull();
  });
});

describe("the refresh", () => {
  const entry = {
    id: "e2",
    date: "2026-11-19",
    foodId: "usda-173904",
    grams: 40,
    name: "Rolled oats, dry",
    meal: "breakfast" as const,
    addedAt: 2,
  };

  it("re-reads the diary and leaves the person exactly where they were", () => {
    const state = initialAppState();
    state.diary = [{ ...entry, id: "e1" }];
    state.selectedDate = "2026-11-18";
    state.view = "nutrients";
    state.customDraft = { name: "Half an apple", servingGrams: "80", values: {} };
    state.quickLog = { ...state.quickLog, open: true, query: "" };
    state.toast = { kind: "info", message: "Removed Rolled oats, dry" };

    const next = reducer(state, { type: "reloadDiary", diary: [entry] });

    // The diary is the only thing that changed.
    expect(next.diary).toHaveLength(1);
    expect(next.diary[0].id).toBe("e2");
    // The day, the tab, the drafts and the transient state are untouched.
    expect(next.selectedDate).toBe("2026-11-18");
    expect(next.view).toBe("nutrients");
    expect(next.customDraft).toEqual(state.customDraft);
    expect(next.quickLog).toEqual(state.quickLog);
    expect(next.toast).toEqual(state.toast);
  });

  it("never writes: a refresh is a read, not a save", () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, diary: [] }));
    const before = window.localStorage.getItem(STORAGE_KEY);

    const state = initialAppState();
    reducer(state, { type: "reloadDiary", diary: [entry] });

    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(before);
  });
});

/* ------------------------------------------------------------------ */
/* the gesture, in the shell's own words                                 */
/* ------------------------------------------------------------------ */

function renderInto(node: React.ReactNode): { host: HTMLElement; unmount: () => void } {
  const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = environment.IS_REACT_ACT_ENVIRONMENT;
  environment.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => root.render(node));
  return {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
      environment.IS_REACT_ACT_ENVIRONMENT = previous;
    },
  };
}

function touch(el: Element, type: string, x: number, y: number) {
  const point = { identifier: 1, clientX: x, clientY: y };
  const event = new Event(type, { bubbles: true, cancelable: true }) as Event & {
    touches: typeof point[];
    changedTouches: typeof point[];
  };
  event.touches = type === "touchend" || type === "touchcancel" ? [] : [point];
  event.changedTouches = [point];
  act(() => {
    el.dispatchEvent(event);
  });
}

/** The hook, with the shell's own view of it. */
function renderPull(onRefresh?: () => void | boolean | Promise<void | boolean>) {
  const pulls: number[] = [];
  const phases: PullPhase[] = [];
  const settles: boolean[] = [];
  function Harness() {
    const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
    const handlers = usePullToHop({
      scroller,
      onPull: (px) => pulls.push(px),
      onPhase: (phase) => phases.push(phase),
      onRefresh,
      onSettled: (ok) => settles.push(ok),
    });
    return createElement("div", { ref: setScroller, className: "scroll-viewport", ...handlers });
  }
  const { host, unmount } = renderInto(createElement(Harness));
  return {
    scroller: host.querySelector(".scroll-viewport") as HTMLElement,
    pulls,
    phases,
    settles,
    unmount,
  };
}

describe("the gesture", () => {
  it("a tap is not a pull: nothing moves and nothing is refreshed", () => {
    const { scroller, pulls, phases, settles, unmount } = renderPull();
    touch(scroller, "touchstart", 40, 10);
    touch(scroller, "touchend", 40, 10);
    // The page never left its resting place.
    expect(phases).toEqual([]);
    expect(pulls).toEqual([]);
    expect(settles).toEqual([]);
    unmount();
  });

  it("a sideways move is not a pull either", () => {
    const { scroller, phases, settles, unmount } = renderPull();
    touch(scroller, "touchstart", 40, 10);
    touch(scroller, "touchmove", 140, 14);
    touch(scroller, "touchend", 140, 14);
    expect(phases).toEqual([]);
    expect(settles).toEqual([]);
    unmount();
  });

  it("a pull that comes back up below the threshold releases nothing", () => {
    let refreshed = 0;
    const { scroller, phases, settles, unmount } = renderPull(() => {
      refreshed += 1;
      return true;
    });
    // Over the threshold...
    touch(scroller, "touchstart", 40, 10);
    touch(scroller, "touchmove", 40, 100);
    expect(phases).toContain("pulling");
    // ...and back under it: the cue is unarmed, so the release is not a
    // refresh.
    touch(scroller, "touchmove", 40, 70);
    touch(scroller, "touchend", 40, 70);

    expect(refreshed).toBe(0);
    expect(settles).toEqual([]);
    expect(phases).toContain("settling");
    unmount();
  });

  it("a refresh keeps its completion: a stray cancel changes nothing", async () => {
    vi.useFakeTimers();
    let finish: (ok: boolean) => void = () => {};
    const refresh = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    const { scroller, phases, settles, unmount } = renderPull(() => refresh);

    touch(scroller, "touchstart", 40, 10);
    touch(scroller, "touchmove", 40, 100);
    touch(scroller, "touchend", 40, 100);
    expect(phases).toContain("refreshing");

    // A cancel that belongs to no gesture.
    touch(scroller, "touchcancel", 40, 100);
    expect(phases).toContain("refreshing");
    expect(settles).toEqual([]);

    await act(async () => {
      finish(true);
      await refresh;
    });
    expect(phases).toContain("settling");

    await act(async () => {
      vi.advanceTimersByTime(220);
    });
    expect(phases[phases.length - 1]).toBe("rest");
    // The completion arrived.
    expect(settles).toEqual([true]);
    vi.useRealTimers();
    unmount();
  });
});
