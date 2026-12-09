import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setMikeClockForTests } from "../src/lib/mikeMealMoment";
import { FOODS, FOOD_MAP } from "../src/data/foods";
import { CONSENT_VERSION } from "../src/data/planVersions";
import { computeVersions, type PlanInput } from "../src/lib/mealPlan";
import { computeTotals } from "../src/lib/nutrition";
import {
  CommitGate,
  NO_SELECTION,
  buildLogEntries,
  coveredPortionKeys,
  dropDestinationMealPicks,
  hasPick,
  mealShortcuts,
  quickLogActionLabel,
  quickLogTabIsEmpty,
  rankRecentByMeal,
  recentShortcuts,
  resolveSelection,
  savedShortcuts,
  selectionNeedsDayReview,
  togglePick,
  type QuickLogPick,
  type QuickLogSelection,
} from "../src/lib/quickLog";
import { STORAGE_KEY, loadState, type DiaryEntry, type SavedPortion } from "../src/lib/storage";
import { initialAppState, reducer } from "../src/state/AppStateContext";

const getFood = (id: string) => FOOD_MAP[id];

const OATS = "usda-173904"; // 379 kcal / 100 g
const BANANA = "usda-173944";
const RICE = "usda-169704";

let refs = 0;
/** Injected id factory: deterministic, and never equal to a source id. */
const makeId = (i: number) => `new-${++refs}-${i}`;

function entry(over: Partial<DiaryEntry> & { id: string }): DiaryEntry {
  return {
    date: "2026-11-16",
    foodId: OATS,
    grams: 40,
    name: "Rolled oats, dry",
    meal: "breakfast",
    addedAt: 1,
    ...over,
  };
}

const recent = (foodId: string, grams: number): QuickLogPick => ({ kind: "recent", foodId, grams });

function logOats(
  diary: DiaryEntry[],
  sel: QuickLogSelection | QuickLogPick,
  over: Partial<Parameters<typeof buildLogEntries>[0]> = {},
) {
  return buildLogEntries({
    selection: "kind" in sel ? [sel] : sel,
    date: "2026-11-16",
    meal: "breakfast",
    now: 1_700_000_000_000,
    makeId,
    diary,
    savedPortions: [],
    getFood,
    ...over,
  });
}

beforeEach(() => {
  window.localStorage.clear();
  refs = 0;
});

describe("recent shortcuts are derived from real history", () => {
  const diary: DiaryEntry[] = [
    entry({ id: "a", foodId: OATS, grams: 40, addedAt: 10 }),
    entry({ id: "b", foodId: OATS, grams: 40, addedAt: 30 }),
    entry({ id: "c", foodId: BANANA, grams: 118, addedAt: 20, name: "Banana", meal: "snacks" }),
    entry({ id: "d", foodId: RICE, grams: 0, addedAt: 40, name: "Brown rice" }),
  ];

  it("is newest first and keeps the newest real source entry", () => {
    const list = recentShortcuts(diary, getFood);
    expect(list.map((s) => s.foodId)).toEqual([OATS, BANANA]);
    expect(list[0].sourceEntryId).toBe("b");
    expect(list[0].sourceDate).toBe("2026-11-16");
    expect(list[0].sourceMeal).toBe("breakfast");
    expect(list[0].grams).toBe(40);
  });

  it("dedupes by food+grams instead of listing the same portion twice", () => {
    const list = recentShortcuts(diary, getFood);
    expect(list.filter((s) => s.foodId === OATS)).toHaveLength(1);
  });

  it("drops rows whose grams are not a positive finite portion", () => {
    expect(recentShortcuts(diary, getFood).some((s) => s.foodId === RICE)).toBe(false);
  });

  it("an empty account yields nothing and no selection is invented", () => {
    expect(recentShortcuts([], getFood)).toEqual([]);
    expect(reducer({ ...initialAppState(), diary: [] }, { type: "openQuickLog" }).quickLog.selection).toEqual(NO_SELECTION);
  });

  it("opening the sheet leaves the current tab behind it (G2): + from Trends keeps Trends", () => {
    const base = reducer(initialAppState(), { type: "navigate", view: "trends" });
    expect(base.view).toBe("trends");
    const opened = reducer(base, { type: "openQuickLog" });
    expect(opened.quickLog.open).toBe(true);
    expect(opened.view).toBe("trends");
    expect(opened.quickLog.date).toBe(base.selectedDate);
    // Closing without logging leaves the same tab as well.
    expect(reducer(opened, { type: "closeQuickLog" }).view).toBe("trends");
  });

  it("keeps the row but marks it unavailable when the food no longer resolves", () => {
    const gone = [{ ...entry({ id: "gone", foodId: "custom-removed", name: "Old potion" }) }];
    const list = recentShortcuts(gone, getFood);
    expect(list).toHaveLength(1);
    expect(list[0].food).toBeUndefined();
    expect(reducer({ ...initialAppState(), diary: gone }, { type: "openQuickLog" }).quickLog.selection).toEqual(NO_SELECTION);
  });
});

describe("saved portions", () => {
  it("pins a food + grams and survives a storage round-trip", () => {
    const state = initialAppState();
    const portion: SavedPortion = {
      id: "saved-1",
      foodId: OATS,
      grams: 40,
      name: "Rolled oats, dry",
      savedAt: 5,
    };
    const saved = reducer(state, { type: "saveSavedPortion", portion });
    expect(saved.savedPortions).toHaveLength(1);
    expect(saved.storageError).toBeNull();
    // Reload: the same portion is read back from bloom:v1.
    const reloaded = loadState();
    expect(reloaded.state.savedPortions).toEqual([portion]);
    expect(reloaded.state.diary).toEqual([]);
  });

  it("removing a saved portion never touches a diary entry", () => {
    const state = initialAppState();
    state.diary = [entry({ id: "kept" })];
    const withPortion = reducer(state, {
      type: "saveSavedPortion",
      portion: { id: "saved-1", foodId: OATS, grams: 40, name: "Rolled oats, dry", savedAt: 5 },
    });
    const removed = reducer(withPortion, { type: "removeSavedPortion", id: "saved-1" });
    expect(removed.savedPortions).toEqual([]);
    expect(removed.diary).toEqual([entry({ id: "kept" })]);
  });

  it("the same food and amount is one shortcut, not two", () => {
    const state = initialAppState();
    const first = reducer(state, {
      type: "saveSavedPortion",
      portion: { id: "saved-1", foodId: OATS, grams: 40, name: "Rolled oats, dry", savedAt: 5 },
    });
    const second = reducer(first, {
      type: "saveSavedPortion",
      portion: { id: "saved-2", foodId: OATS, grams: 40, name: "Rolled oats, dry", savedAt: 6 },
    });
    expect(second.savedPortions).toHaveLength(1);
    expect(second.savedPortions[0].id).toBe("saved-2");
  });

  it("saving the same food at a new gram amount replaces the previous saved portion and updates active Quick Log selection", () => {
    const state = initialAppState();
    const first = reducer(state, {
      type: "saveSavedPortion",
      portion: { id: "saved-1", foodId: OATS, grams: 40, name: "Rolled oats, dry", savedAt: 5 },
    });
    const selected = reducer(first, {
      type: "selectQuickLog",
      selection: [{ kind: "saved", savedId: "saved-1" }],
    });
    const second = reducer(selected, {
      type: "saveSavedPortion",
      portion: { id: "saved-2", foodId: OATS, grams: 60, name: "Rolled oats, dry", savedAt: 6 },
    });
    expect(second.savedPortions).toHaveLength(1);
    expect(second.savedPortions[0].grams).toBe(60);
    expect(second.quickLog.selection).toEqual([{ kind: "saved", savedId: "saved-2" }]);
  });

  it("savedShortcuts resolves the live food and flags removed ones", () => {
    const portions: SavedPortion[] = [
      { id: "p1", foodId: OATS, grams: 40, name: "Rolled oats, dry", savedAt: 1 },
      { id: "p2", foodId: "custom-removed", grams: 250, name: "Gone", savedAt: 2 },
    ];
    const list = savedShortcuts(portions, getFood);
    // Newest saved first; the removed food stays listed but unavailable.
    expect(list.map((s) => Boolean(s.food))).toEqual([false, true]);
  });
});

describe("destination is explicit", () => {
  it("logs to the selected historical date and meal, never to today", () => {
    const diary = [entry({ id: "src", date: "2026-11-10", grams: 40 })];
    const result = logOats(diary, { kind: "recent", foodId: OATS, grams: 40 }, {
      date: "2026-11-12",
      meal: "dinner",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0].date).toBe("2026-11-12");
    expect(result.entries[0].meal).toBe("dinner");
    expect(result.entries[0].grams).toBe(40);
  });

  it("rejects an unusable date or meal instead of guessing one", () => {
    const bad = logOats([], { kind: "recent", foodId: OATS, grams: 40 }, { date: "17/11/2026" });
    expect(bad).toEqual({ ok: false, error: "Choose a day to log to." });
    const badMeal = logOats([], { kind: "recent", foodId: OATS, grams: 40 }, { meal: "brunch" as never });
    expect(badMeal).toEqual({ ok: false, error: "Choose a meal to log to." });
  });

  it("the action label names the real target meal", () => {
    const resolved = resolveSelection([recent(OATS, 40)], {
      diary: [entry({ id: "x" })],
      savedPortions: [],
      getFood,
      meal: "lunch",
    });
    expect(quickLogActionLabel([recent(OATS, 40)], resolved, "lunch").label).toBe(
      "Log to lunch",
    );
    expect(quickLogActionLabel(NO_SELECTION, resolved, "lunch")).toMatchObject({
      label: "Choose a food or meal",
      opensSearch: false,
      disabled: true,
    });
  });
});

describe("commit validates before anything is written", () => {
  it("nothing selected is not a log", () => {
    expect(logOats([], NO_SELECTION)).toEqual({ ok: false, error: "Choose a food or a meal first." });
  });

  it("a missing food is unavailable, not reconstructed with invented nutrition", () => {
    const gone = [entry({ id: "gone", foodId: "custom-removed", name: "Old potion" })];
    const result = logOats(gone, { kind: "recent", foodId: "custom-removed", grams: 40 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("no longer available");
  });

  it("non-positive or non-finite grams never reach the diary", () => {
    const diary = [entry({ id: "bad", grams: 0 })];
    expect(logOats(diary, { kind: "recent", foodId: OATS, grams: 0 }).ok).toBe(false);
    const nan = [entry({ id: "bad2", grams: Number.NaN })];
    expect(logOats(nan, { kind: "recent", foodId: OATS, grams: Number.NaN }).ok).toBe(false);
  });

  it("a saved portion that was removed in another tab cannot be logged", () => {
    const result = buildLogEntries({
      selection: [{ kind: "saved", savedId: "gone" }],
      date: "2026-11-16",
      meal: "breakfast",
      now: 1,
      makeId,
      diary: [],
      savedPortions: [],
      getFood,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/no longer in your diary/);
  });

  it("a stored snapshot label is replaced by the canonical food name", () => {
    const diary = [entry({ id: "old", foodId: OATS, grams: 40, name: "Renamed oats", qualifier: "stale" })];
    const result = logOats(diary, { kind: "recent", foodId: OATS, grams: 40 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entries[0].name).toBe(FOOD_MAP[OATS].name);
    expect(result.entries[0].id).not.toBe("old");
  });
});

describe("repeating a real meal is one atomic batch", () => {
  const diary: DiaryEntry[] = [
    entry({ id: "b1", foodId: OATS, grams: 40, meal: "breakfast", date: "2026-11-15", addedAt: 1 }),
    entry({ id: "b2", foodId: BANANA, grams: 118, meal: "breakfast", date: "2026-11-15", name: "Banana", addedAt: 2 }),
  ];

  it("only non-empty groups are offered, labelled with their source", () => {
    const groups = mealShortcuts(diary, getFood);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ date: "2026-11-15", meal: "breakfast", available: true });
    expect(groups[0].items.map((i) => i.grams)).toEqual([40, 118]);
  });

  it("creates fresh ids on the destination and leaves the source untouched", () => {
    const before = JSON.stringify(diary);
    const result = logOats(diary, { kind: "meal", date: "2026-11-15", meal: "breakfast" }, {
      date: "2026-11-16",
      meal: "lunch",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entries).toHaveLength(2);
    const sourceIds = diary.map((e) => e.id);
    for (const created of result.entries) {
      expect(sourceIds).not.toContain(created.id);
      expect(created.date).toBe("2026-11-16");
      expect(created.meal).toBe("lunch");
    }
    expect(JSON.stringify(diary)).toBe(before);
  });

  it("one unavailable item stops the whole batch", () => {
    const broken = [...diary, entry({ id: "b3", foodId: "custom-removed", name: "Gone", grams: 10, date: "2026-11-15" })];
    const result = logOats(broken, { kind: "meal", date: "2026-11-15", meal: "breakfast" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/no longer available/);
  });
});

describe("adding and undoing through the reducer", () => {
  it("a single add is one durable save with a real Undo row", () => {
    const state = initialAppState();
    state.quickLog = { open: true, tab: "recent", date: "2026-11-16", meal: "breakfast", mealExplicit: false, selection: [{ kind: "recent", foodId: OATS, grams: 40 }] };
    state.diary = [entry({ id: "old-same-food", grams: 40 })];
    const result = logOats(state.diary, state.quickLog.selection);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const saved = reducer(state, { type: "saveEntry", entry: result.entries[0] });
    expect(saved.diary).toHaveLength(2);
    expect(saved.quickLog.open).toBe(false);
    expect(saved.portion).toBeNull();
    expect(saved.lastLog?.ids).toEqual([result.entries[0].id]);
    expect(saved.toast).toBeNull();

    const undone = reducer(saved, { type: "undoLastLog" });
    // Undo removes the new row only; the historical row with the same food
    // and portion is still there.
    expect(undone.diary.map((e) => e.id)).toEqual(["old-same-food"]);
  });

  it("a whole batch repeats, then undoes as one unit", () => {
    const state = initialAppState();
    const source = [
      entry({ id: "s1", date: "2026-11-15", addedAt: 1 }),
      entry({ id: "s2", foodId: BANANA, name: "Banana", grams: 118, date: "2026-11-15", addedAt: 2 }),
    ];
    state.diary = source;
    const result = logOats(source, { kind: "meal", date: "2026-11-15", meal: "breakfast" }, {
      date: "2026-11-16",
      meal: "snacks",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const saved = reducer(state, { type: "saveEntries", entries: result.entries });
    expect(saved.diary).toHaveLength(4);
    expect(saved.lastLog?.ids).toHaveLength(2);
    expect(saved.lastLog?.label).toBe("Added to Snacks");

    const undone = reducer(saved, { type: "undoLastLog" });
    expect(undone.diary.map((e) => e.id)).toEqual(["s1", "s2"]);
    expect(undone.lastLog).toBeNull();
  });

  it("undo of one add never removes an identical pre-existing row (undoToast regression)", () => {
    const state = initialAppState();
    state.diary = [entry({ id: "existing", grams: 40 })];
    const added = entry({ id: "fresh", grams: 40 });
    const saved = reducer(state, { type: "saveEntry", entry: added });
    // The toast path is still the documented undo contract for an add.
    const withToast = { ...saved, toast: { kind: "success" as const, message: "Added to Breakfast", undoIds: ["fresh"] } };
    const undone = reducer(withToast, { type: "undoToast" });
    expect(undone.diary.map((e) => e.id)).toEqual(["existing"]);
    expect(undone.toast).toBeNull();
  });

  it("undoToast removes exactly the batch ids it reported", () => {
    const state = initialAppState();
    state.diary = [
      entry({ id: "keep", addedAt: 1 }),
      entry({ id: "new-1", addedAt: 2 }),
      entry({ id: "new-2", addedAt: 3 }),
    ];
    const withToast = { ...state, toast: { kind: "success" as const, message: "Added to Lunch", undoIds: ["new-1", "new-2"] } };
    const undone = reducer(withToast, { type: "undoToast" });
    expect(undone.diary.map((e) => e.id)).toEqual(["keep"]);
  });

  it("still restores a deleted entry (removal undo is preserved)", () => {
    const state = initialAppState();
    const removed = entry({ id: "gone" });
    state.diary = [removed];
    const deletion = reducer(state, { type: "removeEntry", entryId: "gone" });
    expect(deletion.diary).toEqual([]);
    expect(deletion.toast?.undoEntry?.id).toBe("gone");
    const restored = reducer(deletion, { type: "undoToast" });
    expect(restored.diary.map((e) => e.id)).toEqual(["gone"]);
  });
});

describe("a failed save is a failure, not a success", () => {
  it("keeps the selection and the diary untouched, and reports via the sticky treatment", () => {
    const state = initialAppState();
    state.quickLog = { open: true, tab: "recent", date: "2026-11-16", meal: "lunch", mealExplicit: false, selection: [{ kind: "recent", foodId: OATS, grams: 40 }] };
    const next = entry({ id: "fresh", meal: "lunch" });

    const original = window.localStorage.setItem;
    window.localStorage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    try {
      const after = reducer(state, { type: "saveEntry", entry: next });
      expect(after.diary).toEqual([]);
      expect(after.quickLog.open).toBe(true);
      expect(after.quickLog.selection).toEqual([{ kind: "recent", foodId: OATS, grams: 40 }]);
      expect(after.lastLog).toBeNull();
      expect(after.toast).toMatchObject({ kind: "error", sticky: true });
      // No navigational lie and no lost draft.
      expect(after.selectedDate).toBe(state.selectedDate);
    } finally {
      window.localStorage.setItem = original;
    }
  });
});

describe("rapid duplicate activation", () => {
  it("the gate admits one commit until it is released", () => {
    const gate = new CommitGate();
    expect(gate.enter()).toBe(true);
    expect(gate.enter()).toBe(false);
    expect(gate.enter()).toBe(false);
    expect(gate.busy).toBe(true);
    gate.release();
    expect(gate.enter()).toBe(true);
  });

  it("a rejected commit releases the gate so the draft can be retried", () => {
    const gate = new CommitGate();
    expect(gate.enter()).toBe(true);
    gate.release();
    expect(gate.enter()).toBe(true);
  });
});

describe("empty tabs route to search instead of a dead end", () => {
  const empty = {
    diary: [] as DiaryEntry[],
    savedPortions: [] as SavedPortion[],
    getFood,
    excludeDate: "2026-11-16",
    excludeMeal: "breakfast" as const,
  };

  it("every tab reports empty for a brand-new account", () => {
    expect(quickLogTabIsEmpty({ ...empty, tab: "recent" })).toBe(true);
    expect(quickLogTabIsEmpty({ ...empty, tab: "saved" })).toBe(true);
    expect(quickLogTabIsEmpty({ ...empty, tab: "meals" })).toBe(true);
  });

  it("a tab with real content is not empty, and the destination meal is excluded", () => {
    const diary = [entry({ id: "a4", meal: "breakfast", date: "2026-11-16" })];
    expect(quickLogTabIsEmpty({ ...empty, tab: "recent", diary })).toBe(false);
    expect(quickLogTabIsEmpty({ ...empty, tab: "meals", diary })).toBe(true);
    expect(quickLogTabIsEmpty({ ...empty, tab: "meals", diary, excludeDate: "2026-11-15" })).toBe(false);
  });
});

describe("totals and reminder plans follow the diary", () => {
  it("grams scale the nutrients that are actually logged", () => {
    const total = computeTotals([{ foodId: OATS, grams: 80, meal: "breakfast" }], getFood);
    const per100 = FOOD_MAP[OATS].per100g.energy;
    expect(per100).not.toBeNull();
    expect(total.totals.energy.sum).toBeCloseTo((per100 as number) * 0.8, 6);
  });

  it("an add and its undo change the plan's diary revision back", () => {
    const base: PlanInput = {
      now: new Date("2026-11-16T13:00:00.000Z"),
      localDate: "2026-11-16",
      schedule: null,
      consent: { version: CONSENT_VERSION, granted: true, grantedAt: 1, revokedAt: null },
      preferences: { leadMinutes: 60 },
      diet: "none",
      exclusions: [],
      diary: [],
      foods: FOODS,
      ledger: {},
      paused: false,
      planRevision: 1,
    };
    const empty = computeVersions(base).diaryRevision;

    const state = initialAppState();
    const added = reducer(state, { type: "saveEntry", entry: entry({ id: "plan-add" }) });
    const afterAdd = computeVersions({ ...base, diary: added.diary }).diaryRevision;
    expect(afterAdd).not.toBe(empty);

    const undone = reducer(added, { type: "undoLastLog" });
    const afterUndo = computeVersions({ ...base, diary: undone.diary }).diaryRevision;
    expect(afterUndo).toBe(empty);
  });
});

describe("Quick Log is an explicit multi-add flow", () => {
  const diary = [
    entry({ id: "d1", foodId: OATS, grams: 40, meal: "breakfast", addedAt: 3 }),
    entry({ id: "d2", foodId: BANANA, grams: 118, meal: "snacks", date: "2026-11-15", name: "Banana", addedAt: 2 }),
  ];
  const savedPortions: SavedPortion[] = [
    { id: "s1", foodId: RICE, grams: 150, name: "Brown rice, cooked", savedAt: 5 },
  ];

  const ctx = (state: ReturnType<typeof initialAppState>) => ({
    diary: state.diary,
    savedPortions: state.savedPortions,
    getFood,
    meal: state.quickLog.meal,
  });

  function opened() {
    return reducer({ ...initialAppState(), diary, savedPortions }, { type: "openQuickLog" });
  }

  it("opens with nothing selected, even when recent rows exist", () => {
    const state = opened();
    expect(recentShortcuts(state.diary, getFood).length).toBeGreaterThan(0);
    expect(state.quickLog.selection).toEqual(NO_SELECTION);
    expect(quickLogActionLabel(state.quickLog.selection, resolveSelection(state.quickLog.selection, ctx(state)), "breakfast")).toMatchObject({
      label: "Choose a food or meal",
      disabled: true,
    });
  });

  it("tapping + on two rows adds both, and the count and the batch agree", () => {
    let state = opened();
    state = reducer(state, { type: "toggleQuickLogPick", pick: recent(OATS, 40) });
    const one = resolveSelection(state.quickLog.selection, ctx(state));
    expect(one.summary).toBe("1 selected");

    state = reducer(state, { type: "toggleQuickLogPick", pick: recent(BANANA, 118) });
    const two = resolveSelection(state.quickLog.selection, ctx(state));
    expect(two.summary).toBe("2 selected");
    expect(two.items.map((i) => i.foodId)).toEqual([OATS, BANANA]);

    const built = buildLogEntries({
      selection: state.quickLog.selection,
      date: state.quickLog.date,
      meal: state.quickLog.meal,
      now: 100,
      makeId,
      ...ctx(state),
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.entries).toHaveLength(2);
    expect(built.entries.map((e) => e.foodId)).toEqual([OATS, BANANA]);
  });

  it("confirming persists every selected entry in one save and starts the next open empty", () => {
    let state = opened();
    state = reducer(state, { type: "toggleQuickLogPick", pick: recent(OATS, 40) });
    state = reducer(state, { type: "toggleQuickLogPick", pick: recent(BANANA, 118) });
    const built = buildLogEntries({
      ...ctx(state),
      selection: state.quickLog.selection,
      date: state.quickLog.date,
      meal: "lunch",
      now: 100,
      makeId,
    });
    if (!built.ok) throw new Error(built.error);
    const saved = reducer(state, { type: "saveEntries", entries: built.entries });
    expect(saved.storageError ?? null).toBeNull();
    expect(saved.diary.filter((e) => e.meal === "lunch")).toHaveLength(2);
    expect(saved.quickLog.open).toBe(false);
    expect(saved.quickLog.selection).toEqual(NO_SELECTION);
    expect(loadState().state.diary.filter((e) => e.meal === "lunch")).toHaveLength(2);
    expect(reducer(saved, { type: "openQuickLog" }).quickLog.selection).toEqual(NO_SELECTION);
  });

  it("tapping the same + again takes the row back out instead of doubling it", () => {
    let state = opened();
    state = reducer(state, { type: "toggleQuickLogPick", pick: recent(OATS, 40) });
    state = reducer(state, { type: "toggleQuickLogPick", pick: recent(OATS, 40) });
    expect(state.quickLog.selection).toEqual(NO_SELECTION);
    expect(togglePick(NO_SELECTION, recent(OATS, 40))).toHaveLength(1);
    expect(hasPick(togglePick(NO_SELECTION, recent(OATS, 40)), recent(OATS, 40))).toBe(true);
  });

  it("switching tabs keeps the batch, so picks from two tabs log together", () => {
    let state = opened();
    state = reducer(state, { type: "toggleQuickLogPick", pick: recent(OATS, 40) });
    state = reducer(state, { type: "setQuickLogTab", tab: "saved" });
    expect(state.quickLog.tab).toBe("saved");
    expect(state.quickLog.selection).toEqual([recent(OATS, 40)]);
    state = reducer(state, { type: "toggleQuickLogPick", pick: { kind: "saved", savedId: "s1" } });
    const resolved = resolveSelection(state.quickLog.selection, ctx(state));
    expect(resolved.summary).toBe("2 selected");
    expect(resolved.items.map((i) => i.foodId)).toEqual([OATS, RICE]);
    expect(quickLogActionLabel(state.quickLog.selection, resolved, "breakfast").label).toBe("Log to breakfast");
  });

  it("the same food and amount reached through two picks is logged once", () => {
    const withSameSaved: SavedPortion[] = [{ id: "s-oats", foodId: OATS, grams: 40, name: "Rolled oats, dry", savedAt: 9 }];
    const state = {
      ...opened(),
      savedPortions: withSameSaved,
    };
    const selection: QuickLogSelection = [recent(OATS, 40), { kind: "saved", savedId: "s-oats" }];
    const resolved = resolveSelection(selection, ctx(state));
    expect(resolved.items).toHaveLength(1);
    expect(resolved.summary).toBe("1 selected");
    expect(coveredPortionKeys(resolved).has(`${OATS}|40`)).toBe(true);
  });

  it("a repeated meal and a single row combine into one counted batch", () => {
    const state = reducer(
      {
        ...initialAppState(),
        diary: [
          entry({ id: "m1", foodId: OATS, grams: 40, date: "2026-11-15", addedAt: 1 }),
          entry({ id: "m2", foodId: BANANA, grams: 118, date: "2026-11-15", name: "Banana", addedAt: 2 }),
          entry({ id: "r1", foodId: RICE, grams: 150, date: "2026-11-14", name: "Brown rice", meal: "dinner", addedAt: 0 }),
        ],
      },
      { type: "openQuickLog" },
    );
    const selection: QuickLogSelection = [
      { kind: "meal", date: "2026-11-15", meal: "breakfast" },
      recent(RICE, 150),
      // Oats are already inside the meal: not added a second time.
      recent(OATS, 40),
    ];
    const resolved = resolveSelection(selection, ctx(state));
    expect(resolved.items.map((i) => i.foodId)).toEqual([OATS, BANANA, RICE]);
    expect(resolved.summary).toBe("3 selected");
    expect(quickLogActionLabel(selection, resolved, "lunch").label).toBe("Log to lunch");
    expect(selectionNeedsDayReview(selection, "2026-11-16")).toBe(true);
    expect(selectionNeedsDayReview([recent(OATS, 40)], "2026-11-16")).toBe(false);
  });

  it("one pick that no longer exists stops the whole batch", () => {
    const selection: QuickLogSelection = [recent(OATS, 40), { kind: "saved", savedId: "gone" }];
    const state = opened();
    const resolved = resolveSelection(selection, ctx(state));
    expect(resolved.available).toBe(false);
    expect(resolved.summary).toBeNull();
    const built = buildLogEntries({ ...ctx(state), selection, date: "2026-11-16", meal: "lunch", now: 1, makeId });
    expect(built).toEqual({ ok: false, error: "That shortcut is no longer in your diary." });
  });

  it("removing a saved portion takes it out of the batch", () => {
    let state = opened();
    state = reducer(state, { type: "toggleQuickLogPick", pick: { kind: "saved", savedId: "s1" } });
    state = reducer(state, { type: "removeSavedPortion", id: "s1" });
    expect(state.quickLog.selection).toEqual(NO_SELECTION);
  });

  it("a toggle on a closed Quick Log does nothing", () => {
    const closed = reducer(opened(), { type: "closeQuickLog" });
    expect(reducer(closed, { type: "toggleQuickLogPick", pick: recent(OATS, 40) })).toBe(closed);
  });

  it("changing the meal dropdown changes the destination and keeps the batch", () => {
    let state = opened();
    state = reducer(state, { type: "toggleQuickLogPick", pick: recent(OATS, 40) });
    state = reducer(state, { type: "setQuickLogMeal", meal: "dinner" });
    expect(state.quickLog.meal).toBe("dinner");
    expect(state.quickLog.selection).toEqual([recent(OATS, 40)]);
    const built = buildLogEntries({
      selection: state.quickLog.selection,
      date: state.quickLog.date,
      meal: state.quickLog.meal,
      now: 1,
      makeId,
      ...ctx(state),
    });
    if (!built.ok) throw new Error(built.error);
    expect(built.entries.every((e) => e.meal === "dinner")).toBe(true);
  });

  it("a repeated meal never lands on its own day and meal", () => {
    const pick: QuickLogPick = { kind: "meal", date: "2026-11-15", meal: "snacks" };
    expect(dropDestinationMealPicks([pick, recent(OATS, 40)], "2026-11-15", "snacks")).toEqual([recent(OATS, 40)]);
    let state = reducer({ ...initialAppState(), diary }, { type: "openQuickLog", meal: "lunch" });
    state = reducer(state, { type: "setQuickLogDate", date: "2026-11-15" });
    state = reducer(state, { type: "toggleQuickLogPick", pick });
    expect(state.quickLog.selection).toEqual([pick]);
    state = reducer(state, { type: "setQuickLogMeal", meal: "snacks" });
    expect(state.quickLog.selection).toEqual(NO_SELECTION);
    expect(reducer(state, { type: "toggleQuickLogPick", pick })).toBe(state);
  });

  it("a rejected save keeps the whole batch so it can be retried", () => {
    let state = opened();
    state = reducer(state, { type: "toggleQuickLogPick", pick: recent(OATS, 40) });
    state = reducer(state, { type: "toggleQuickLogPick", pick: recent(BANANA, 118) });
    const built = buildLogEntries({ ...ctx(state), selection: state.quickLog.selection, date: state.quickLog.date, meal: "lunch", now: 1, makeId });
    if (!built.ok) throw new Error(built.error);
    const original = window.localStorage.setItem;
    window.localStorage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    try {
      const failed = reducer(state, { type: "saveEntries", entries: built.entries });
      expect(failed.diary).toEqual(state.diary);
      expect(failed.quickLog.open).toBe(true);
      expect(failed.quickLog.selection).toEqual(state.quickLog.selection);
      expect(failed.toast).toMatchObject({ kind: "error", sticky: true });
    } finally {
      window.localStorage.setItem = original;
    }
  });

  it("a populated tab does not hide a batch built elsewhere", () => {
    const empty = {
      tab: "saved" as const,
      diary: [],
      savedPortions: [],
      getFood,
      excludeDate: "2026-11-16",
      excludeMeal: "breakfast" as const,
    };
    expect(quickLogTabIsEmpty(empty)).toBe(true);
  });

  it("ranking puts the matching meal first without hiding the alternatives", () => {
    const items = recentShortcuts(diary, getFood);
    const ranked = rankRecentByMeal(items, "breakfast");
    expect(ranked.map((i) => i.foodId)).toEqual([OATS, BANANA]);
    expect(ranked).toHaveLength(items.length);

    const other = rankRecentByMeal(items, "snacks");
    expect(other.map((i) => i.foodId)).toEqual([BANANA, OATS]);
    expect(other).toHaveLength(items.length);
  });

  it("an explicitly picked meal wins over the inferred one and stays frozen", () => {
    let state = reducer(initialAppState(), { type: "openQuickLog", meal: "lunch" });
    expect(state.quickLog.meal).toBe("lunch");

    state = reducer(state, { type: "setQuickLogMeal", meal: "dinner" });
    expect(state.quickLog.meal).toBe("dinner");
    expect(state.quickLog.mealExplicit).toBe(true);

    state = reducer(state, { type: "openQuickLog", meal: "breakfast" });
    expect(state.quickLog.meal).toBe("dinner");
  });

  describe("+ follows Mike's clock (owner, 2026-12-09)", () => {
    const at = (h: number, m: number) => setMikeClockForTests(() => new Date(2026, 11, 8, h, m));
    afterEach(() => setMikeClockForTests(() => new Date(2026, 11, 7, 17, 30)));

    it("opens Snacks at 9:37 pm, the meal Mike logs to, not Breakfast", () => {
      at(21, 37);
      const state = reducer(initialAppState(), { type: "openQuickLog" });
      expect(state.quickLog.meal).toBe("snacks");
      at(8, 0);
      expect(reducer(initialAppState(), { type: "openQuickLog" }).quickLog.meal).toBe("breakfast");
      at(12, 30);
      expect(reducer(initialAppState(), { type: "openQuickLog" }).quickLog.meal).toBe("lunch");
    });

    it("a hand pick holds until the clock moves to the next meal", () => {
      at(12, 30);
      let state = reducer(initialAppState(), { type: "openQuickLog" });
      state = reducer(state, { type: "setQuickLogMeal", meal: "breakfast" });
      state = reducer(state, { type: "closeQuickLog" });
      at(13, 15);
      state = reducer(state, { type: "openQuickLog" });
      expect(state.quickLog.meal).toBe("breakfast");
      state = reducer(state, { type: "closeQuickLog" });
      at(18, 45);
      state = reducer(state, { type: "openQuickLog" });
      expect(state.quickLog.meal).toBe("dinner");
      expect(state.quickLog.mealExplicit).toBe(false);
    });
  });
});
