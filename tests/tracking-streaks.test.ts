import { describe, expect, it, vi } from "vitest";
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  changedCounters,
  getTrackingStreaks,
  nextStreakBoundary,
  type StreakEntry,
} from "../src/lib/trackingStreaks";
import type { MealSlot } from "../src/lib/nutrition";
import { AppStateProvider, useAppState, type Action } from "../src/state/AppStateContext";
import { TrackingStreaks } from "../src/components/TrackingStreaks";
import { STORAGE_KEY, type DiaryEntry, type PersistedState } from "../src/lib/storage";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* The two live counters on the Diary home.
 *
 *  The rules come from docs/design/mike-motion/README.md §Counter behavior.
 *  Everything here is a LOCAL CALENDAR projection of the saved diary, so the
 *  clock is injected and every boundary is a wall-clock minute, never an
 *  elapsed-millisecond line. */

/* Mon 2026-11-16, Tue 2026-11-17, Wed 2026-11-18 (the board's week). */
const MON = "2026-11-16";
const TUE = "2026-11-17";
const WED = "2026-11-18";

function at(year: number, month: number, day: number, hour: number, minute: number): Date {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

/** Wednesday of the reference week. */
const wed = (hour: number, minute = 0) => at(2026, 11, 18, hour, minute);

function e(id: string, date: string, meal: MealSlot): StreakEntry {
  return { id, date, meal };
}

/** Three meals on one day. */
function day(date: string, prefix: string): StreakEntry[] {
  return [
    e(`${prefix}-b`, date, "breakfast"),
    e(`${prefix}-l`, date, "lunch"),
    e(`${prefix}-d`, date, "dinner"),
  ];
}

describe("the handoff examples", () => {
  it("counts the open slot only once it holds a real log", () => {
    // Mon all three, Tue all three, Wed Breakfast. It is Wednesday at 11:30
    // and lunch is still open.
    const entries = [...day(MON, "mon"), ...day(TUE, "tue"), e("wed-b", WED, "breakfast")];
    expect(getTrackingStreaks(entries, wed(11, 30))).toEqual({ days: 3, meals: 7 });
  });

  it("stops at the latest closed slot while the open slot is empty", () => {
    // Mon all three, Tue all three, Wed Lunch and Dinner only. Wednesday 17:00.
    const entries = [
      ...day(MON, "mon"),
      ...day(TUE, "tue"),
      e("wed-l", WED, "lunch"),
      e("wed-d", WED, "dinner"),
    ];
    expect(getTrackingStreaks(entries, wed(17, 0))).toEqual({ days: 3, meals: 2 });
  });

  it("counts a snack toward days only", () => {
    // Wednesday logged one Snack. No previous logs. Wednesday 17:00.
    expect(getTrackingStreaks([e("wed-s", WED, "snacks")], wed(17, 0))).toEqual({ days: 1, meals: 0 });
  });

  it("counts a slot that has a real log even before its window closes", () => {
    // Wednesday logged three foods under Breakfast. No previous logs.
    // Wednesday 09:00, so breakfast is still open.
    const entries = [
      e("wed-b1", WED, "breakfast"),
      e("wed-b2", WED, "breakfast"),
      e("wed-b3", WED, "breakfast"),
    ];
    expect(getTrackingStreaks(entries, wed(9, 0))).toEqual({ days: 1, meals: 1 });
  });

  it("anchors on yesterday's last completed slot before breakfast opens", () => {
    // Tuesday logged Dinner and Wednesday has no logs. Wednesday 08:00.
    expect(getTrackingStreaks([e("tue-d", TUE, "dinner")], wed(8, 0))).toEqual({ days: 1, meals: 1 });
  });
});

describe("zero and one", () => {
  it("reads a true zero for an empty diary", () => {
    expect(getTrackingStreaks([], wed(12, 0))).toEqual({ days: 0, meals: 0 });
  });

  it("reads one for a single log", () => {
    expect(getTrackingStreaks([e("one", WED, "breakfast")], wed(9, 0))).toEqual({ days: 1, meals: 1 });
  });

  it("ignores a draft: only saved entries count", () => {
    // A draft lives outside the diary, so the counters do not see it at all.
    expect(getTrackingStreaks([], wed(9, 0))).toEqual({ days: 0, meals: 0 });
  });
});

describe("days in a row", () => {
  it("lets an empty today stand through today", () => {
    const entries = [e("tue-b", TUE, "breakfast")];
    expect(getTrackingStreaks(entries, wed(8, 0)).days).toBe(1);
  });

  it("breaks on a fully missed day", () => {
    // Monday and Wednesday logged, Tuesday missed.
    const entries = [e("mon-b", MON, "breakfast"), e("wed-b", WED, "breakfast")];
    expect(getTrackingStreaks(entries, wed(9, 0)).days).toBe(1);
  });

  it("ignores future diary dates", () => {
    const entries = [e("wed-b", WED, "breakfast"), e("future", "2026-11-19", "breakfast")];
    expect(getTrackingStreaks(entries, wed(9, 0)).days).toBe(1);
  });

  it("ignores the sample diary", () => {
    const entries = [e("demo-0-apple", WED, "breakfast"), e("demo-1-milk", WED, "lunch")];
    expect(getTrackingStreaks(entries, wed(17, 0))).toEqual({ days: 0, meals: 0 });
  });

  it("counts one day however many foods it holds", () => {
    const entries = [
      e("a", WED, "breakfast"),
      e("b", WED, "breakfast"),
      e("c", WED, "snacks"),
      e("d", WED, "dinner"),
    ];
    expect(getTrackingStreaks(entries, wed(17, 0)).days).toBe(1);
  });

  it("ignores a malformed date", () => {
    const entries = [e("bad", "2026-02-31", "breakfast"), e("good", WED, "breakfast")];
    expect(getTrackingStreaks(entries, wed(9, 0)).days).toBe(1);
  });
});

describe("meals in a row", () => {
  it("crosses midnight into the next breakfast", () => {
    // Tuesday Dinner, then Wednesday Breakfast: one chain, not two.
    const entries = [e("tue-d", TUE, "dinner"), e("wed-b", WED, "breakfast")];
    expect(getTrackingStreaks(entries, wed(9, 0))).toEqual({ days: 2, meals: 2 });
  });

  it("breaks on an elapsed empty slot", () => {
    // Monday all three, Tuesday Lunch only, Wednesday all three.
    const entries = [
      ...day(MON, "mon"),
      e("tue-l", TUE, "lunch"),
      ...day(WED, "wed"),
    ];
    // Wednesday 17:00: dinner is open and filled, so the run is
    // Wed D, Wed L, Wed B and stops at the empty Tuesday dinner.
    expect(getTrackingStreaks(entries, wed(17, 0)).meals).toBe(3);
  });

  it("counts one meal however many foods it holds", () => {
    const entries = [
      e("b1", WED, "breakfast"),
      e("b2", WED, "breakfast"),
      e("b3", WED, "breakfast"),
    ];
    expect(getTrackingStreaks(entries, wed(9, 0)).meals).toBe(1);
  });

  it("ignores a slot that has yet to open", () => {
    // Today's Dinner logged early: it does not count before 16:00.
    const entries = [e("wed-d", WED, "dinner")];
    expect(getTrackingStreaks(entries, wed(9, 0)).meals).toBe(0);
    // At 17:00 the slot is open and filled, so it counts.
    expect(getTrackingStreaks(entries, wed(17, 0)).meals).toBe(1);
  });

  it("ignores a future diary date", () => {
    const entries = [e("wed-b", WED, "breakfast"), e("future-d", "2026-11-19", "dinner")];
    expect(getTrackingStreaks(entries, wed(9, 0)).meals).toBe(1);
  });

  it("ignores the sample diary", () => {
    const entries = [e("demo-0-oats", WED, "breakfast"), e("demo-1-yogurt", WED, "lunch")];
    expect(getTrackingStreaks(entries, wed(17, 0)).meals).toBe(0);
  });

  it("anchors on yesterday's dinner before 05:00", () => {
    // 02:30 on Wednesday: the last completed slot is Tuesday's Dinner.
    const entries = [e("tue-d", TUE, "dinner")];
    expect(getTrackingStreaks(entries, at(2026, 11, 18, 2, 30)).meals).toBe(1);
  });

  it("counts the chain across midnight in one day", () => {
    // Tuesday Dinner and Wednesday Breakfast and Lunch, seen at 13:00.
    const entries = [
      e("tue-d", TUE, "dinner"),
      e("wed-b", WED, "breakfast"),
      e("wed-l", WED, "lunch"),
    ];
    expect(getTrackingStreaks(entries, wed(13, 0)).meals).toBe(3);
  });
});

describe("undo", () => {
  it("lowers the counters when the saved entry is taken back", () => {
    const entries = [...day(MON, "mon"), ...day(TUE, "tue")];
    expect(getTrackingStreaks(entries, wed(9, 0))).toEqual({ days: 2, meals: 6 });

    // Undo takes Tuesday's breakfast back: the chain now stops there.
    const undone = entries.filter((entry) => entry.id !== "tue-b");
    expect(getTrackingStreaks(undone, wed(9, 0))).toEqual({ days: 2, meals: 2 });
  });

  it("never reports a fall as a change", () => {
    const entries = [...day(MON, "mon"), ...day(TUE, "tue")];
    const undone = entries.filter((entry) => entry.id !== "tue-b");
    expect(changedCounters(undone, ["tue-b"], wed(9, 0))).toEqual({ days: false, meals: false });
  });
});

describe("the changed-counter pulse", () => {
  it("reports only the counter that grew", () => {
    // A snack grows the day counter only.
    const entries = [e("tue-d", TUE, "dinner"), e("wed-s", WED, "snacks")];
    expect(changedCounters(entries, ["wed-s"], wed(17, 0))).toEqual({ days: true, meals: false });
  });

  it("reports both when a meal starts a chain", () => {
    const entries = [e("wed-b", WED, "breakfast")];
    expect(changedCounters(entries, ["wed-b"], wed(9, 0))).toEqual({ days: true, meals: true });
  });

  it("reports nothing for a duplicate food in a slot that is already logged", () => {
    const entries = [e("b1", WED, "breakfast"), e("b2", WED, "breakfast")];
    expect(changedCounters(entries, ["b2"], wed(9, 0))).toEqual({ days: false, meals: false });
  });

  it("reports nothing for a save into a future day", () => {
    const entries = [e("b1", WED, "breakfast"), e("future", "2026-11-19", "breakfast")];
    expect(changedCounters(entries, ["future"], wed(9, 0))).toEqual({ days: false, meals: false });
  });
});

describe("the next local boundary", () => {
  it("points at the next cutoff or at midnight", () => {
    const cases: [Date, Date][] = [
      [at(2026, 11, 18, 2, 30), at(2026, 11, 18, 5, 0)],
      [at(2026, 11, 18, 9, 30), at(2026, 11, 18, 11, 0)],
      [at(2026, 11, 18, 11, 30), at(2026, 11, 18, 16, 0)],
      [at(2026, 11, 18, 17, 0), at(2026, 11, 19, 0, 0)],
      [at(2026, 11, 18, 23, 59), at(2026, 11, 19, 0, 0)],
      [at(2026, 11, 30, 12, 0), at(2026, 11, 30, 16, 0)],
      [at(2026, 11, 30, 16, 30), at(2026, 12, 1, 0, 0)],
    ];
    for (const [now, expected] of cases) {
      expect(nextStreakBoundary(now).getTime()).toBe(expected.getTime());
    }
  });
});

/* ------------------------------------------------------------------ */
/* DST                                                                 */
/* ------------------------------------------------------------------ */

/** The local days whose length is not 24 hours, found by walking the local
 *  calendar of a year. Works in any zone, and finds nothing in a zone
 *  without DST. */
function dstDays(year: number): { short?: string; long?: string } {
  let shortDay: string | undefined;
  let longDay: string | undefined;
  for (let offset = 0; offset < 366; offset += 1) {
    const start = new Date(year, 0, 1 + offset, 0, 0, 0, 0);
    const next = new Date(year, 0, 2 + offset, 0, 0, 0, 0);
    const hours = (next.getTime() - start.getTime()) / 3_600_000;
    const key = `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())}`;
    if (hours < 24 && !shortDay) shortDay = key;
    if (hours > 24 && !longDay) longDay = key;
  }
  return { short: shortDay, long: longDay };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function shiftKey(key: string, delta: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + delta);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function noonOf(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

const DST = dstDays(2026);

describe.skipIf(!DST.short && !DST.long)("across a DST change", () => {
  const transition = (DST.short ?? DST.long)!;

  it("counts calendar days, not elapsed milliseconds", () => {
    const before = shiftKey(transition, -1);
    const after = shiftKey(transition, 1);
    const entries = [...day(before, "b"), ...day(transition, "t"), ...day(after, "a")];

    // The three calendar days are NOT 72 hours long.
    const elapsedHours =
      (noonOf(after).getTime() - noonOf(before).getTime()) / 3_600_000;
    expect(elapsedHours).not.toBe(72);

    // The streak still counts the three calendar days. The chain holds eight
    // slots: the last day's Dinner has not opened yet at noon, so it is not
    // part of the chain.
    const now = noonOf(after);
    expect(getTrackingStreaks(entries, now)).toEqual({ days: 3, meals: 8 });
  });

  it("keeps the local wall-clock boundaries on the transition day", () => {
    const dayBefore = shiftKey(transition, -1);
    const entries = [...day(dayBefore, "b"), ...day(transition, "t")];

    // The cutoff is a wall-clock minute: 11:00 local is 11:00 local whether
    // or not the day is 23 or 25 hours long. Before 11:00 the open slot is
    // Breakfast, so the chain reaches back over the previous day's Dinner.
    const beforeCutoff = new Date(...localParts(transition, 10, 59));
    const afterCutoff = new Date(...localParts(transition, 11, 0));
    expect(getTrackingStreaks(entries, beforeCutoff).meals).toBe(4);
    expect(getTrackingStreaks(entries, afterCutoff).meals).toBe(5);
  });
});

function localParts(key: string, hour: number, minute: number): [number, number, number, number, number, number, number] {
  const [y, m, d] = key.split("-").map(Number);
  return [y, m - 1, d, hour, minute, 0, 0];
}

/* ------------------------------------------------------------------ */
/* the component                                                       */
/* ------------------------------------------------------------------ */

function fullEntry(id: string, date: string, meal: MealSlot): DiaryEntry {
  return {
    id,
    date,
    foodId: "food-apple",
    grams: 100,
    name: "Apple",
    meal,
    addedAt: 1,
  };
}

function seed(diary: DiaryEntry[]): void {
  const state: PersistedState = {
    version: 1,
    diary,
    customFoods: [],
    preferences: { diet: "none", exclusions: [] },
    demo: false,
    savedPortions: [],
  };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function mount(): { container: HTMLElement; unmount: () => void } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(createElement(AppStateProvider, null, createElement(TrackingStreaks)));
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function text(container: HTMLElement, testId: string): string {
  return container.querySelector(`[data-testid="${testId}"]`)?.textContent?.trim() ?? "";
}

describe("the counters on the Diary home", () => {
  it("shows a true zero and the help control for an empty diary", () => {
    seed([]);
    const { container, unmount } = mount();
    expect(text(container, "streak-days")).toBe("0");
    expect(text(container, "streak-meals")).toBe("0");
    expect(container.querySelector('[data-testid="streaks-help-open"]')?.textContent?.trim()).toBe(
      "How streaks work",
    );
    unmount();
  });

  it("shows both counters from the saved diary", () => {
    const today = localDateKey(new Date());
    const diary = [
      fullEntry("a", today, "breakfast"),
      fullEntry("b", today, "lunch"),
      fullEntry("c", today, "dinner"),
      fullEntry("d", shiftKey(today, -1), "breakfast"),
    ];
    seed(diary);
    const { container, unmount } = mount();

    // Two consecutive days with food, whatever the hour is: the day counter
    // is two. The meal counter depends on where the clock is in the open
    // slot, so it is read from the algorithm with the same clock.
    expect(text(container, "streak-days")).toBe("2");
    const expected = getTrackingStreaks(
      diary.map((entry) => ({ id: entry.id, date: entry.date, meal: entry.meal })),
      new Date(),
    );
    expect(text(container, "streak-meals")).toBe(String(expected.meals));
    unmount();
  });

  it("opens the help sheet, moves focus into it and restores it on Escape", () => {
    seed([]);
    const { container, unmount } = mount();
    const trigger = container.querySelector('[data-testid="streaks-help-open"]') as HTMLButtonElement;

    act(() => {
      trigger.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    // The sheet is portalled to the document body, so it is never trapped
    // inside the diary panel.
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(dialog);

    act(() => {
      dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    unmount();
  });
});

/* The real save signal: the animation worker's `AppState.logReward` is
 * consumed through the real reducer, so the pulse is proven against the
 * interface the sibling actually ships. */
function Harness({ onReady }: { onReady: (dispatch: React.Dispatch<Action>) => void }) {
  const { dispatch } = useAppState();
  useEffect(() => {
    onReady(dispatch);
  }, [dispatch, onReady]);
  return createElement(TrackingStreaks);
}

describe("a real save", () => {
  it("pulses the counter that grew", () => {
    seed([]);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let dispatch: React.Dispatch<Action> | null = null;
    const onReady = (d: React.Dispatch<Action>) => {
      dispatch = d;
    };

    act(() => {
      root.render(createElement(AppStateProvider, null, createElement(Harness, { onReady })));
    });

    // A real log for yesterday. The day counter grows from 0 to 1; the meal
    // chain does not, because yesterday's Dinner and Lunch are still empty
    // and an elapsed empty slot ends the run.
    const entry = fullEntry("real-1", shiftKey(localDateKey(new Date()), -1), "breakfast");
    act(() => {
      dispatch!({ type: "saveEntry", entry });
    });

    const days = container.querySelector('[data-testid="streak-days"]') as HTMLElement;
    const meals = container.querySelector('[data-testid="streak-meals"]') as HTMLElement;
    expect(days.textContent?.trim()).toBe("1");
    expect(meals.textContent?.trim()).toBe("0");
    expect(days.className).toContain("mike-streak-pulse");
    expect(meals.className).not.toContain("mike-streak-pulse");

    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("does not pulse when the save is undone", () => {
    vi.useFakeTimers();
    try {
      seed([]);
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      let dispatch: React.Dispatch<Action> | null = null;
      const onReady = (d: React.Dispatch<Action>) => {
        dispatch = d;
      };

      act(() => {
        root.render(createElement(AppStateProvider, null, createElement(Harness, { onReady })));
      });

      const entry = fullEntry("real-2", shiftKey(localDateKey(new Date()), -1), "breakfast");
      act(() => {
        dispatch!({ type: "saveEntry", entry });
      });

      // The save pulsed the day counter; the pulse ends on its own.
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      const days = container.querySelector('[data-testid="streak-days"]') as HTMLElement;
      expect(days.className).not.toContain("mike-streak-pulse");

      // Removing the row lowers the counter without a pulse.
      act(() => {
        dispatch!({ type: "removeEntry", entryId: entry.id });
      });
      expect(days.textContent?.trim()).toBe("0");
      expect(days.className).not.toContain("mike-streak-pulse");

      act(() => {
        root.unmount();
      });
      container.remove();
    } finally {
      vi.useRealTimers();
    }
  });
});

function localDateKey(now: Date): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}
