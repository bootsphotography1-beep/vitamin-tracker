import { beforeEach, describe, expect, it } from "vitest";
import { FOOD_MAP } from "../src/data/foods";
import {
  addDraftRow,
  beginWalkthrough,
  buildFirstMealCommit,
  buildFirstMealRestore,
  buildFirstMealUndo,
  computeDraftNutrientTotals,
  computeFirstMealResult,
  deferOnboarding,
  findDuplicateRows,
  isStaleDraft,
  replayOnboarding,
  resumeOnboarding,
  resumeView,
  setDraftMeal,
  startDraft,
  type DraftRowSnapshot,
  type FirstMealState,
} from "../src/lib/firstMeal";
import { defaultState, saveState, loadState, type PersistedState } from "../src/lib/storage";
import { initialAppState, reducer } from "../src/state/AppStateContext";
import {
  deferLabel,
  fromThisMealLabel,
  portionLabel,
  reviewNutrientLabel,
  undoRemovalAnnouncement,
  undoRemovalDescription,
} from "../src/components/firstmeal/firstMealFormat";

/* Recovery + review regressions from the M1 four-test audit. Pure engine
 * checks; the browser flows live in tests/e2e/m1-first-meal.spec.ts. */

const TODAY = "2026-11-18";
const YESTERDAY = "2026-11-17";
const NOW = 1_760_000_000_000;
const OATS = "usda-173904";

function snap(foodId: string): DraftRowSnapshot {
  const food = FOOD_MAP[foodId];
  return { foodId, name: food.name, qualifier: food.qualifier, per100g: { ...food.per100g } };
}

function draftWithRows(date = TODAY): FirstMealState {
  let fm = startDraft(beginWalkthrough(null, NOW), { meal: "lunch", today: date, draftId: "d1", now: NOW });
  fm = addDraftRow(fm, { rowId: "r1", amount: 150, basis: { kind: "grams" }, food: snap(OATS), now: NOW });
  return fm;
}

function persisted(fm: FirstMealState): PersistedState {
  return { ...defaultState(), firstMeal: fm };
}

beforeEach(() => {
  window.localStorage.clear();
});

describe("replay reopens the durable draft", () => {
  it.each([
    ["Intro Tour", () => replayOnboarding(draftWithRows(), NOW)],
    ["Today resume card", () => resumeOnboarding(deferOnboarding(draftWithRows(), NOW))],
  ])("commits a reloaded draft from %s directly to the diary with its undo receipt", (_origin, openDraft) => {
    expect(saveState(persisted(openDraft()))).toBeNull();
    const reloaded = loadState().state;
    const result = buildFirstMealCommit(reloaded, { today: TODAY, now: NOW });
    if (!result.ok || result.plan.kind !== "write") throw new Error("expected commit write");

    const { next, receipt } = result.plan;
    expect(next.firstMeal?.onboarding.deferred).toBe(true);
    expect(resumeView(next.firstMeal ?? null, TODAY)).toEqual({ kind: "diary" });
    expect(next.diary.map((row) => row.id)).toEqual(receipt.entryIds);
    const undo = buildFirstMealUndo(next, NOW + 1);
    if (!undo.ok || undo.plan.kind !== "write") throw new Error("expected undo write");
    expect(undo.plan.next.diary).toEqual([]);
  });

  it("reopens a deferred, non-empty draft at its natural step with all input intact", () => {
    const deferred = deferOnboarding(draftWithRows(), NOW);
    expect(deferred.onboarding.deferred).toBe(true);
    const reopened = replayOnboarding(deferred, NOW + 10);
    expect(reopened.onboarding.deferred).toBe(false);
    expect(reopened.onboarding.step).toBe("review");
    expect(reopened.draft?.draftId).toBe("d1");
    expect(reopened.draft?.date).toBe(TODAY);
    expect(reopened.draft?.meal).toBe("lunch");
    expect(reopened.draft?.rows).toHaveLength(1);
  });

  it("an empty deferred draft reopens at add-food, not welcome", () => {
    const empty = startDraft(beginWalkthrough(null, NOW), { meal: "snacks", today: TODAY, draftId: "d2", now: NOW });
    const reopened = replayOnboarding(deferOnboarding(empty, NOW), NOW + 1);
    expect(reopened.onboarding.step).toBe("add-food");
    expect(reopened.draft?.rows).toHaveLength(0);
  });

  it("a repeated / same-screen replay keeps reopening the same draft", () => {
    const once = replayOnboarding(deferOnboarding(draftWithRows(), NOW), NOW + 1);
    const twice = replayOnboarding(once, NOW + 2);
    expect(twice.onboarding.step).toBe("review");
    expect(twice.onboarding.deferred).toBe(false);
    expect(twice.draft?.draftId).toBe("d1");
    expect(twice.draft?.rows).toHaveLength(1);
  });

  it("an active (not deferred) draft is not reset to welcome by a replay", () => {
    const active = draftWithRows();
    expect(active.onboarding.deferred).toBe(false);
    const replayed = replayOnboarding(active, NOW + 1);
    expect(replayed.onboarding.step).toBe("review");
    expect(replayed.draft?.draftId).toBe("d1");
  });

  it("a stale draft keeps its original date and stale flag when reopened", () => {
    const stale = deferOnboarding(draftWithRows(YESTERDAY), NOW);
    const reopened = replayOnboarding(stale, NOW + 1);
    expect(reopened.draft?.date).toBe(YESTERDAY);
    expect(isStaleDraft(reopened.draft, TODAY)).toBe(true);
    expect(reopened.onboarding.step).toBe("review");
  });

  it("a draftless walkthrough (incl. explicit discard) still starts fresh", () => {
    const fresh = replayOnboarding(beginWalkthrough(null, NOW), NOW + 1);
    expect(fresh.onboarding.step).toBe("welcome");
    expect(fresh.draft).toBeNull();
    expect(fresh.receipt).toBeNull();
  });

  it("reopening does not invent or destroy a previous save marker", () => {
    const plan = buildFirstMealCommit(persisted(draftWithRows()), { today: TODAY, now: NOW });
    if (!plan.ok || plan.plan.kind !== "write") throw new Error("expected commit write");
    const saved = plan.plan.next.firstMeal!;
    // A post-save replay has no draft → clean tour, but the receipt survives.
    const replayed = replayOnboarding(saved, NOW + 5);
    expect(replayed.onboarding.step).toBe("welcome");
    expect(replayed.receipt?.draftId).toBe(saved.receipt?.draftId);
    // Save/load keeps the persisted decision loadable across relaunch.
    expect(saveState(persisted(deferOnboarding(replayed, NOW + 6)))).toBeNull();
    expect(loadState().state.firstMeal?.receipt?.undone).toBe(false);
  });
});

describe("review nutrient totals share the result aggregation", () => {
  it("draft totals equal the saved result totals for the same rows", () => {
    const fm = draftWithRows();
    const draftTotals = computeDraftNutrientTotals(fm.draft);
    const plan = buildFirstMealCommit(persisted(fm), { today: TODAY, now: NOW });
    if (!plan.ok || plan.plan.kind !== "write") throw new Error("expected commit write");
    const result = computeFirstMealResult(plan.plan.next.diary, plan.plan.next.firstMeal!.receipt!);
    expect(draftTotals.totals).toEqual(result.totals);
    expect(draftTotals.anyNutrientKnown).toBe(true);
  });

  it("an empty or unknown-only draft reports unknown coverage, not zeros", () => {
    expect(computeDraftNutrientTotals(null).anyNutrientKnown).toBe(false);
    const silent: DraftRowSnapshot = { foodId: "custom-silent", name: "Mystery stew", per100g: {} };
    let fm = startDraft(beginWalkthrough(null, NOW), { meal: "lunch", today: TODAY, draftId: "d3", now: NOW });
    fm = addDraftRow(fm, { rowId: "r1", amount: 100, basis: { kind: "grams" }, food: silent, now: NOW });
    const totals = computeDraftNutrientTotals(fm.draft);
    expect(totals.anyNutrientKnown).toBe(false);
    expect(totals.totals.energy.coverage).toBe("unknown");
    expect(totals.totals.energy.sum).toBeNull();
  });
});

describe("first-meal copy corrections", () => {
  it("does not repeat a gram weight already present in a serving label", () => {
    expect(portionLabel(1, { kind: "serving", label: "1 bowl (350 g)", grams: 350 })).toBe("1 bowl (350 g)");
    expect(portionLabel(2, { kind: "serving", label: "Serving", grams: 85 })).toBe("2 × Serving (85 g)");
    expect(portionLabel(85, { kind: "grams" })).toBe("85 g");
  });

  it("reads a single portion in words, never '1 × 1 medium (118 g)'", () => {
    expect(portionLabel(1, { kind: "serving", label: "1 medium (118 g)", grams: 118 })).toBe("1 medium (118 g)");
    // A label without its own count still gets a plain "1", not the multiplier.
    expect(portionLabel(1, { kind: "serving", label: "medium", grams: 118 })).toBe("1 medium (118 g)");
    expect(portionLabel(2, { kind: "serving", label: "1 medium (118 g)", grams: 118 })).toBe("2 × 1 medium (118 g)");
  });

  it("shortens only the five review labels", () => {
    expect(reviewNutrientLabel("carbohydrates", "Total carbohydrates")).toBe("Carbs");
    expect(reviewNutrientLabel("totalFat", "Total fat")).toBe("Fat");
    expect(reviewNutrientLabel("protein", "Protein")).toBe("Protein");
    expect(reviewNutrientLabel("energy", "Energy")).toBe("Energy");
    expect(reviewNutrientLabel("fiber", "Fiber")).toBe("Fiber");
    expect(reviewNutrientLabel("vitaminC", "Vitamin C")).toBe("Vitamin C");
  });

  it("says 'Save for later' only when a draft exists to keep", () => {
    expect(deferLabel(true)).toBe("Save for later");
    expect(deferLabel(false)).toBe("Do this later");
  });

  it("uses the plural for snacks in the result heading", () => {
    expect(fromThisMealLabel("snacks")).toBe("From these snacks");
    expect(fromThisMealLabel("lunch")).toBe("From this lunch");
  });

  it("names the real portion in the shared undo prompt and keeps a batch count", () => {
    expect(undoRemovalDescription([{ name: "Banana", grams: 60 }])).toBe(
      "Banana · 60 g will be removed from today’s log.",
    );
    expect(undoRemovalDescription([{ name: "Banana", grams: 118.4 }])).toBe(
      "Banana · 118.4 g will be removed from today’s log.",
    );
    expect(undoRemovalDescription([
      { name: "Banana", grams: 60 },
      { name: "Oats", grams: 40 },
      { name: "Milk", grams: 200 },
    ])).toBe("3 foods from this save will be removed from today’s log.");
  });

  it("announces the completed scoped removal without claiming an unsaved one", () => {
    expect(undoRemovalAnnouncement([{ name: "Banana", grams: 60 }])).toBe(
      "Banana · 60 g was removed from today’s log.",
    );
    expect(undoRemovalAnnouncement([
      { name: "Banana", grams: 60 },
      { name: "Oats", grams: 40 },
    ])).toBe("2 foods from this save were removed from today’s log.");
  });
});

describe("exact duplicate warning (advisory, never a block)", () => {
  function withRow(amount: number, rowId = "r1", meal: "lunch" | "dinner" = "lunch") {
    let fm = startDraft(beginWalkthrough(null, NOW), { meal: "lunch", today: TODAY, draftId: "d1", now: NOW });
    fm = addDraftRow(fm, { rowId, amount, basis: { kind: "grams" }, food: snap(OATS), now: NOW });
    return meal === "lunch" ? fm : setDraftMeal(fm, meal, NOW);
  }

  it("flags an exact food/gram/meal/date match against a saved diary entry", () => {
    const diary = [
      { id: "saved-1", date: TODAY, foodId: OATS, grams: 150, name: snap(OATS).name, meal: "lunch", addedAt: 1 },
    ];
    expect(findDuplicateRows(withRow(150).draft, diary)).toEqual([
      { rowId: "r1", name: snap(OATS).name, grams: 150, source: "diary", entryId: "saved-1" },
    ]);
  });

  it("a different portion, meal or date is a legitimate repeat and is NOT flagged", () => {
    const diary = [
      { id: "a", date: TODAY, foodId: OATS, grams: 100, name: snap(OATS).name, meal: "lunch", addedAt: 1 },
      { id: "b", date: TODAY, foodId: OATS, grams: 150, name: snap(OATS).name, meal: "dinner", addedAt: 2 },
      { id: "c", date: YESTERDAY, foodId: OATS, grams: 150, name: snap(OATS).name, meal: "lunch", addedAt: 3 },
    ];
    // 150 g lunch: matches nothing (100 g is a different portion; dinner and
    // yesterday differ in meal/date).
    expect(findDuplicateRows(withRow(150).draft, diary)).toEqual([]);
  });

  it("detects an exact twin inside the draft but keeps deliberate portions distinct", () => {
    let fm = withRow(150, "r1");
    fm = addDraftRow(fm, { rowId: "r2", amount: 150, basis: { kind: "grams" }, food: snap(OATS), now: NOW });
    fm = addDraftRow(fm, { rowId: "r3", amount: 90, basis: { kind: "grams" }, food: snap(OATS), now: NOW });
    const warnings = findDuplicateRows(fm.draft, []);
    expect(warnings).toEqual([
      { rowId: "r2", name: snap(OATS).name, grams: 150, source: "draft", otherRowId: "r1" },
    ]);
    // A deliberate second portion (90 g) is never mistaken for a repeat.
    expect(warnings.some((w) => w.rowId === "r3")).toBe(false);
  });

  it("an empty draft has no warnings; the check never mutates the draft", () => {
    const empty = startDraft(beginWalkthrough(null, NOW), { meal: "lunch", today: TODAY, draftId: "d4", now: NOW });
    expect(findDuplicateRows(empty.draft, [])).toEqual([]);
    const fm = withRow(150);
    const before = JSON.stringify(fm.draft);
    findDuplicateRows(fm.draft, [{ id: "s", date: TODAY, foodId: OATS, grams: 150, name: "x", meal: "lunch", addedAt: 1 }]);
    expect(JSON.stringify(fm.draft)).toBe(before);
  });

  it("an acknowledged repeat still commits exactly once (save idempotency preserved)", () => {
    const fm = withRow(150);
    const diary = [{ id: "saved-1", date: TODAY, foodId: OATS, grams: 150, name: "x", meal: "lunch", addedAt: 1 }];
    expect(findDuplicateRows(fm.draft, diary)).toHaveLength(1);
    const plan = buildFirstMealCommit(persisted(fm), { today: TODAY, now: NOW });
    expect(plan.ok).toBe(true);
    if (!plan.ok || plan.plan.kind !== "write") throw new Error("expected commit write");
    expect(plan.plan.entries).toHaveLength(1);
    // The chosen food is still logged; warnings cannot erase a legitimate row.
    expect(plan.plan.entries[0].name).toBe(snap(OATS).name);
  });
});

/* ------------------------------------------------------------------ */
/* Round 7 · ordinary-log checkpoint + scoped removal restore          */
/* ------------------------------------------------------------------ */

describe("restore an undone walkthrough meal", () => {
  function savedState() {
    const plan = buildFirstMealCommit(persisted(draftWithRows()), { today: TODAY, now: NOW });
    if (!plan.ok || plan.plan.kind !== "write") throw new Error("expected commit write");
    return plan.plan.next;
  }

  function undoneState(saved: PersistedState) {
    const plan = buildFirstMealUndo(saved, NOW + 1);
    if (!plan.ok || plan.plan.kind !== "write") throw new Error("expected undo write");
    return { next: plan.plan.next, receipt: saved.firstMeal!.receipt! };
  }

  it("restores the receipt and the EXACT current row snapshots in one payload", () => {
    const saved = savedState();
    const { next: undone, receipt } = undoneState(saved);
    const removed = saved.diary
      .filter((e) => receipt.entryIds.includes(e.id))
      // The real current row may have been edited after the save: restore that
      // snapshot, not a rebuilt receipt row.
      .map((e) => ({ ...e, grams: e.grams + 5, meal: "dinner" as const }));

    const plan = buildFirstMealRestore(undone, removed, receipt.draftId);
    expect(plan.ok).toBe(true);
    if (!plan.ok || plan.plan.kind !== "write") throw new Error("expected restore write");
    expect(plan.plan.restoredEntryIds).toEqual(receipt.entryIds);
    expect(plan.plan.next.diary).toHaveLength(removed.length);
    expect(plan.plan.next.diary[0].grams).toBe(removed[0].grams);
    expect(plan.plan.next.diary[0].meal).toBe("dinner");
    expect(plan.plan.next.firstMeal!.receipt!.undone).toBe(false);
    expect(plan.plan.next.firstMeal!.receipt!.undoneAt).toBeNull();
  });

  it("is harmless when the receipt is intact (replay / repeated activation)", () => {
    const saved = savedState();
    const receipt = saved.firstMeal!.receipt!;
    const rows = saved.diary.filter((e) => receipt.entryIds.includes(e.id));
    const plan = buildFirstMealRestore(saved, rows, receipt.draftId);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.plan.kind).toBe("noop");
  });

  it("is harmless when the rows are already back after a successful restore", () => {
    const saved = savedState();
    const { next: undone, receipt } = undoneState(saved);
    const rows = saved.diary.filter((e) => receipt.entryIds.includes(e.id));
    const first = buildFirstMealRestore(undone, rows, receipt.draftId);
    if (!first.ok || first.plan.kind !== "write") throw new Error("expected restore write");
    const second = buildFirstMealRestore(first.plan.next, rows, receipt.draftId);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.plan.kind).toBe("noop");
  });

  it("rejects a stale payload from a different batch or mismatched ids", () => {
    const saved = savedState();
    const { next: undone, receipt } = undoneState(saved);
    const rows = saved.diary.filter((e) => receipt.entryIds.includes(e.id));
    expect(buildFirstMealRestore(undone, rows, "another-draft").ok).toBe(false);
    expect(buildFirstMealRestore(undone, [{ ...rows[0], id: "not-in-this-batch" }], receipt.draftId).ok).toBe(false);
  });

  it("preserves unrelated entries and later drafts", () => {
    const saved = savedState();
    const receipt = saved.firstMeal!.receipt!;
    const unrelated = {
      id: "unrelated", date: TODAY, foodId: OATS, grams: 40,
      name: "Rolled oats, dry", meal: "breakfast", addedAt: 1,
    };
    const withUnrelated: PersistedState = {
      ...saved,
      diary: [...saved.diary, unrelated],
      foodLogDraft: {
        step: "search", query: "banana", tab: "all", food: null, amount: "", mode: "grams",
        servingLabel: "", servingGrams: 0, meal: "lunch", date: TODAY, quickLog: true, updatedAt: 2,
      },
    };
    const undone = buildFirstMealUndo(withUnrelated, NOW + 1);
    if (!undone.ok || undone.plan.kind !== "write") throw new Error("expected undo write");
    const rows = saved.diary.filter((e) => receipt.entryIds.includes(e.id));
    const plan = buildFirstMealRestore(undone.plan.next, rows, receipt.draftId);
    if (!plan.ok || plan.plan.kind !== "write") throw new Error("expected restore write");
    expect(plan.plan.next.diary.some((e) => e.id === unrelated.id)).toBe(true);
    expect(plan.plan.next.foodLogDraft).toEqual(withUnrelated.foodLogDraft);
    expect(plan.plan.next.diary).toHaveLength(rows.length + 1);
  });
});

describe("old unfinished food logs are dropped, never rendered", () => {
  const legacy = {
    step: "search", query: "oats", tab: "all", food: null, amount: "", mode: "grams",
    servingLabel: "", servingGrams: 0, meal: "lunch", date: YESTERDAY, quickLog: true, updatedAt: 1,
  };

  it("an old payload with a draft loads without a draft in memory", () => {
    window.localStorage.clear();
    window.localStorage.setItem("bloom:v1", JSON.stringify({ ...defaultState(), foodLogDraft: legacy, foodLogDrafts: [legacy] }));
    const state = initialAppState();
    expect("foodLogDrafts" in state).toBe(false);
    expect("activeFoodLogDraftId" in state).toBe(false);
    const loaded = loadState().state as PersistedState;
    expect(loaded.foodLogDraft).toBeUndefined();
    expect(loaded.foodLogDrafts).toBeUndefined();
  });

  it("a malformed draft field never crashes the load", () => {
    window.localStorage.clear();
    window.localStorage.setItem("bloom:v1", JSON.stringify({ ...defaultState(), foodLogDraft: "nope", foodLogDrafts: { a: 1 } }));
    expect(() => initialAppState()).not.toThrow();
  });

  it("the next save drops the old draft from disk and keeps the diary", () => {
    window.localStorage.clear();
    window.localStorage.setItem("bloom:v1", JSON.stringify({ ...defaultState(), foodLogDraft: legacy, foodLogDrafts: [legacy] }));
    const state = reducer(initialAppState(), {
      type: "saveEntry",
      entry: { id: "added", date: TODAY, foodId: OATS, grams: 60, name: "Rolled oats, dry", meal: "lunch", addedAt: NOW },
    });
    expect(state.diary).toHaveLength(1);
    const raw = JSON.parse(window.localStorage.getItem("bloom:v1") as string) as Record<string, unknown>;
    expect(raw.foodLogDraft).toBeUndefined();
    expect(raw.foodLogDrafts).toBeUndefined();
  });
});

describe("restore after reload and after an injected failure", () => {
  function savedAndUndone() {
    const plan = buildFirstMealCommit(persisted(draftWithRows()), { today: TODAY, now: NOW });
    if (!plan.ok || plan.plan.kind !== "write") throw new Error("expected commit write");
    const saved = plan.plan.next;
    const receipt = saved.firstMeal!.receipt!;
    const undone = buildFirstMealUndo(saved, NOW + 1);
    if (!undone.ok || undone.plan.kind !== "write") throw new Error("expected undo write");
    return { saved, receipt, undone: undone.plan.next };
  }

  it("restores exact row ids/values from a reloaded payload and keeps unrelated data", () => {
    window.localStorage.clear();
    const { saved, receipt, undone } = savedAndUndone();
    const unrelated = {
      id: "unrelated", date: TODAY, foodId: OATS, grams: 40,
      name: "Rolled oats, dry", meal: "breakfast", addedAt: 1,
    };
    saveState({ ...undone, diary: [...undone.diary, unrelated] });
    const reloaded = loadState().state;

    // Current snapshots, possibly edited after the save, are what must return.
    const rows = saved.diary
      .filter((e) => receipt.entryIds.includes(e.id))
      .map((e) => ({ ...e, grams: e.grams + 5, meal: "dinner" as const }));
    const plan = buildFirstMealRestore(reloaded, rows, receipt.draftId);
    expect(plan.ok).toBe(true);
    if (!plan.ok || plan.plan.kind !== "write") throw new Error("expected restore write");
    saveState(plan.plan.next);
    const after = loadState().state;
    expect(after.diary.find((e) => e.id === receipt.entryIds[0])).toEqual(rows[0]);
    expect(after.diary.some((e) => e.id === unrelated.id)).toBe(true);
    expect(after.firstMeal?.receipt?.undone).toBe(false);
    expect(after.firstMeal?.receipt?.undoneAt).toBeNull();
  });

  it("a failed write keeps the removal retryable; the retry is idempotent", () => {
    window.localStorage.clear();
    const { saved, receipt, undone } = savedAndUndone();
    saveState(undone);
    const rows = saved.diary.filter((e) => receipt.entryIds.includes(e.id));

    const originalSetItem = window.localStorage.setItem;
    let fail = true;
    window.localStorage.setItem = function (key: string, value: string) {
      if (key === "bloom:v1" && fail) { fail = false; throw new Error("injected quota"); }
      return originalSetItem.call(this, key, value);
    };
    try {
      const plan = buildFirstMealRestore(loadState().state, rows, receipt.draftId);
      if (!plan.ok || plan.plan.kind !== "write") throw new Error("expected restore write");
      expect(saveState(plan.plan.next)).not.toBeNull();
      // The failed write left the removal in place.
      expect(loadState().state.firstMeal?.receipt?.undone).toBe(true);

      const retry = buildFirstMealRestore(loadState().state, rows, receipt.draftId);
      if (!retry.ok || retry.plan.kind !== "write") throw new Error("expected retry write");
      expect(saveState(retry.plan.next)).toBeNull();
      expect(loadState().state.diary.find((e) => e.id === receipt.entryIds[0])).toEqual(rows[0]);
    } finally {
      window.localStorage.setItem = originalSetItem;
    }

    // A second activation after success is harmless.
    const again = buildFirstMealRestore(loadState().state, rows, receipt.draftId);
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.plan.kind).toBe("noop");
  });
});

describe("opening search", () => {
  it("a global Add food route leaves the effective meal to the search surface", () => {
    window.localStorage.clear();
    const opened = reducer(initialAppState(), { type: "openSearch" });
    // No meal was supplied: the search surface resolves the same effective
    // meal (explicit → Quick Log → breakfast) that it hands to the editor.
    expect(opened.search.meal).toBeUndefined();
    expect(opened.search.open).toBe(true);
  });
});
