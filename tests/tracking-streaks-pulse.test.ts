import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { TrackingStreaks } from "../src/components/TrackingStreaks";
import type { MealSlot } from "../src/lib/nutrition";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* The changed-counter pulse.
 *
 *  The pulse is driven ONLY by the transient save signal that the animation
 *  worker owns on AppState (docs/design/mike-motion/subagent-prompts.md §
 *  Shared save signal). It does not exist on AppState yet, so the state is
 *  mocked here: the component reads `logReward` structurally, which keeps
 *  the counters working before and after that interface lands.
 *
 *  The clock is faked, so the open slot (and therefore the anchor of the
 *  meal chain) is the same in every run. */

const { state } = vi.hoisted(() => ({
  state: { diary: [] as { id: string; date: string; meal: MealSlot }[], logReward: null as unknown },
}));

vi.mock("../src/state/AppStateContext", () => ({
  useAppState: () => ({ state, dispatch: () => {} }),
}));

const WED = "2026-11-18";
const TUE = "2026-11-17";

function entry(id: string, date: string, meal: MealSlot) {
  return { id, date, meal };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function localKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

interface Mounted {
  container: HTMLElement;
  rerender: () => void;
  unmount: () => void;
}

function mount(): Mounted {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const render = () => {
    act(() => {
      root.render(createElement(TrackingStreaks));
    });
  };
  render();
  return {
    container,
    rerender: render,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function pulsing(container: HTMLElement, testId: string): boolean {
  const el = container.querySelector(`[data-testid="${testId}"]`);
  return el?.className.includes("mike-streak-pulse") ?? false;
}

function value(container: HTMLElement, testId: string): string {
  return container.querySelector(`[data-testid="${testId}"]`)?.textContent?.trim() ?? "";
}

beforeEach(() => {
  vi.useFakeTimers();
  // Wednesday 09:40: the Breakfast slot is open and filled.
  vi.setSystemTime(new Date(2026, 10, 18, 9, 40, 0, 0));
  state.diary = [entry("wed-b", localKey(new Date(2026, 10, 18)), "breakfast")];
  state.logReward = null;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the changed-counter pulse", () => {
  it("pulses only the counter that grew", () => {
    // 09:40: Breakfast is open. The Lunch slot opens at 11:00.
    vi.setSystemTime(new Date(2026, 10, 18, 12, 0, 0, 0));
    const { container, rerender, unmount } = mount();
    expect(value(container, "streak-days")).toBe("1");
    expect(value(container, "streak-meals")).toBe("1");

    // A real save: a second food under Lunch. Meals grows to 2, days stays.
    state.diary = [...state.diary, entry("wed-l", localKey(new Date(2026, 10, 18)), "lunch")];
    state.logReward = { id: "reward-1", kind: "regular", entryIds: ["wed-l"] };
    rerender();

    expect(value(container, "streak-meals")).toBe("2");
    expect(pulsing(container, "streak-meals")).toBe(true);
    expect(pulsing(container, "streak-days")).toBe(false);
    expect(value(container, "streak-reward-pill")).toBe("+1 meal");
    expect(container.querySelector(".mike-streaks-card-gloss")).not.toBeNull();
    unmount();
  });

  it("pulses the day counter when a new day is logged", () => {
    const { container, rerender, unmount } = mount();

    // A backfill for yesterday: the day streak grows, the meal chain does not.
    state.diary = [...state.diary, entry("tue-b", TUE, "breakfast")];
    state.logReward = { id: "reward-2", kind: "regular", entryIds: ["tue-b"] };
    rerender();

    expect(value(container, "streak-days")).toBe("2");
    expect(pulsing(container, "streak-days")).toBe(true);
    expect(pulsing(container, "streak-meals")).toBe(false);
    expect(value(container, "streak-reward-pill")).toBe("+1 day");
    unmount();
  });

  it("does not pulse for a duplicate food in a slot that is already logged", () => {
    const { container, rerender, unmount } = mount();

    state.diary = [...state.diary, entry("wed-b2", localKey(new Date(2026, 10, 18)), "breakfast")];
    state.logReward = { id: "reward-3", kind: "regular", entryIds: ["wed-b2"] };
    rerender();

    expect(value(container, "streak-days")).toBe("1");
    expect(value(container, "streak-meals")).toBe("1");
    expect(pulsing(container, "streak-days")).toBe(false);
    expect(pulsing(container, "streak-meals")).toBe(false);
    expect(container.querySelector('[data-testid="streak-reward-pill"]')).toBeNull();
    unmount();
  });

  it("does not pulse a counter that was already set when the Diary opened", () => {
    // Reopening the Diary with a reward still on the state is not a new save.
    state.logReward = { id: "reward-4", kind: "regular", entryIds: ["wed-b"] };
    const { container, unmount } = mount();
    expect(pulsing(container, "streak-days")).toBe(false);
    expect(pulsing(container, "streak-meals")).toBe(false);
    unmount();
  });

  it("pulses once per reward, and stops after the animation window", () => {
    const { container, rerender, unmount } = mount();

    state.logReward = { id: "reward-5", kind: "regular", entryIds: [] };
    rerender();
    expect(pulsing(container, "streak-days")).toBe(false);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(container.querySelector('[data-testid="streak-reward-pill"]')).toBeNull();
    expect(pulsing(container, "streak-meals")).toBe(false);

    // A save that grows the day counter.
    state.diary = [...state.diary, entry("tue-b", TUE, "breakfast")];
    state.logReward = { id: "reward-6", kind: "regular", entryIds: ["tue-b"] };
    rerender();
    expect(pulsing(container, "streak-days")).toBe(true);

    // The animation ends and the class is removed.
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(pulsing(container, "streak-days")).toBe(false);

    // The SAME reward id never pulses twice.
    rerender();
    expect(pulsing(container, "streak-days")).toBe(false);
    unmount();
  });

  it("never pulses when the diary history changes without a new save", () => {
    const { container, rerender, unmount } = mount();
    // An undo: the entry disappears and the counters fall.
    state.diary = [];
    rerender();
    expect(value(container, "streak-days")).toBe("0");
    expect(value(container, "streak-meals")).toBe("0");
    expect(pulsing(container, "streak-days")).toBe(false);
    expect(pulsing(container, "streak-meals")).toBe(false);
    unmount();
  });

  it("waits for the saved entries before it compares", () => {
    // 12:00: the Lunch slot is open, so a Lunch log grows the meal chain.
    vi.setSystemTime(new Date(2026, 10, 18, 12, 0, 0, 0));
    const { container, rerender, unmount } = mount();

    // The signal arrives one render BEFORE the entries it names.
    state.logReward = { id: "reward-7", kind: "regular", entryIds: ["wed-l"] };
    rerender();
    expect(pulsing(container, "streak-meals")).toBe(false);

    // The entries land: now the comparison is honest and the counter that
    // grew pulses.
    state.diary = [...state.diary, entry("wed-l", localKey(new Date(2026, 10, 18)), "lunch")];
    rerender();
    expect(pulsing(container, "streak-meals")).toBe(true);
    unmount();
  });
});
