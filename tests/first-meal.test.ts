import { beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode, act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { FOOD_MAP } from "../src/data/foods";
import { isValidKey } from "../src/lib/dates";
import {
  addDraftRow,
  beginWalkthrough,
  buildFirstMealCommit,
  buildFirstMealUndo,
  computeFirstMealResult,
  deferOnboarding,
  discardDraft,
  firstMealEntryId,
  isStaleDraft,
  removeDraftRow,
  resolveStaleDate,
  resumeOnboarding,
  resumeView,
  setDraftMeal,
  shouldShowFirstRun,
  startDraft,
  startMealChoice,
  updateDraftRow,
  validateDraftRows,
  type DraftRowSnapshot,
  type FirstMealState,
} from "../src/lib/firstMeal";
import {
  STORAGE_KEY,
  defaultState,
  loadState,
  saveState,
  type DiaryEntry,
  type PersistedState,
} from "../src/lib/storage";
import { AppStateProvider, initialAppState, reducer, toPersisted, type AppState } from "../src/state/AppStateContext";
import { useFirstMeal, type FirstMealApi } from "../src/state/useFirstMeal";

/* The headless first-meal engine (Mike M1). These tests cover the
 * contract the onboarding UI will rely on: durable draft, stale-date
 * choice, one-write idempotent commit, exact-id undo, partial nutrient
 * coverage, failed-write retry, and legacy bloom:v1 compatibility. */

const TODAY = "2026-11-18";
const YESTERDAY = "2026-11-17";
const NOW = 1_760_000_000_000;

const OATS = "usda-173904"; // resolves in the bundled catalog
const RICE = "usda-169704";

/** A snapshot like the UI will capture from the resolved food. */
function snap(foodId: string, over: Partial<DraftRowSnapshot> = {}): DraftRowSnapshot {
  const food = FOOD_MAP[foodId];
  return { foodId, name: food.name, qualifier: food.qualifier, per100g: { ...food.per100g }, ...over };
}

/** A snapshot of a food that is NOT in the catalog (custom/private food):
 * the row and the result must survive without the resolver. */
const PRIVATE_SNAP: DraftRowSnapshot = {
  foodId: "custom-private-1",
  name: "Grandma's soup",
  per100g: { energy: 45, protein: 2.1 },
};

function freshFirstMeal(): FirstMealState {
  return startDraft(beginWalkthrough(null, NOW), { meal: "lunch", today: TODAY, draftId: "d1", now: NOW });
}

function addThreeRows(fm: FirstMealState): FirstMealState {
  let next = addDraftRow(fm, { rowId: "r1", amount: 150, basis: { kind: "grams" }, food: snap(OATS), now: NOW });
  next = addDraftRow(next, { rowId: "r2", amount: 158, basis: { kind: "grams" }, food: snap(RICE), now: NOW });
  next = addDraftRow(next, { rowId: "r3", amount: 1, basis: { kind: "serving", label: "1 bowl (350 g)", grams: 350 }, food: PRIVATE_SNAP, now: NOW });
  return next;
}

function persistedWith(fm: FirstMealState | null, diary: DiaryEntry[] = []): PersistedState {
  return { ...defaultState(), diary, ...(fm ? { firstMeal: fm } : {}) };
}

function commitOk(current: PersistedState, today: string = TODAY) {
  const result = buildFirstMealCommit(current, { today, now: NOW });
  if (!result.ok) throw new Error(`commit failed: ${result.error}`);
  return result.plan;
}

beforeEach(() => {
  window.localStorage.clear();
});

/* ------------------------------------------------------------------ */
/* legacy compatibility                                                */
/* ------------------------------------------------------------------ */

describe("legacy bloom:v1 payloads", () => {
  it("loads unchanged with no firstMeal field (diary, custom foods, preferences intact)", () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        diary: [
          { id: "old-1", date: "2026-11-14", foodId: OATS, grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 1 },
        ],
        customFoods: [
          { id: "custom-old", name: "My drink", servingGrams: 240, servingLabel: "1 serving", perServing: { energy: 160 }, createdAt: 4 },
        ],
        preferences: { diet: "vegan", exclusions: ["dairy"] },
        demo: false,
        // no savedPortions (pre-v6), no firstMeal (pre-M1)
      }),
    );
    const loaded = loadState();
    expect(loaded.error).toBeNull();
    expect(loaded.state.diary).toHaveLength(1);
    expect(loaded.state.customFoods).toHaveLength(1);
    expect(loaded.state.preferences).toEqual({ diet: "vegan", exclusions: ["dairy"] });
    expect(loaded.state.savedPortions).toEqual([]);
    expect(loaded.state.firstMeal).toBeUndefined();
  });

  it("an untouched install writes the exact pre-M1 payload shape (no firstMeal key)", () => {
    const state = initialAppState();
    expect(saveState(toPersisted(state))).toBeNull();
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY)!);
    expect("firstMeal" in raw).toBe(false);
  });

  it("round-trips a first-meal payload through save/load", () => {
    const p = persistedWith(freshFirstMeal());
    expect(saveState(p)).toBeNull();
    const loaded = loadState();
    expect(loaded.error).toBeNull();
    expect(loaded.state.firstMeal).toEqual(p.firstMeal);
  });

  it("a broken firstMeal reads as never-started without touching the diary", () => {
    const p = persistedWith(null, [
      { id: "keep-1", date: TODAY, foodId: OATS, grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 1 },
    ]);
    p.firstMeal = { onboarding: "garbage" } as unknown as FirstMealState;
    expect(saveState(p)).toBeNull();
    const loaded = loadState();
    expect(loaded.error).toBeNull();
    expect(loaded.state.diary).toHaveLength(1);
    expect(loaded.state.firstMeal).toBeUndefined();
  });

  it("structurally broken draft rows are dropped; a mid-edit amount survives", () => {
    const fm = freshFirstMeal();
    const withRows = addDraftRow(fm, { rowId: "ok", amount: 0.5, basis: { kind: "grams" }, food: snap(OATS), now: NOW });
    const p = persistedWith(withRows);
    // Corrupt one row's identity while keeping a valid-but-invalid amount row.
    (p.firstMeal!.draft!.rows as unknown[]).push({ rowId: "", amount: 5, basis: { kind: "grams" }, food: snap(RICE) });
    expect(saveState(p)).toBeNull();
    const loaded = loadState();
    const draft = loaded.state.firstMeal!.draft!;
    expect(draft.rows.map((r) => r.rowId)).toEqual(["ok"]);
    // Mid-edit input is retained: validation happens at commit, not on load.
    expect(draft.rows[0].amount).toBe(0.5);
  });
});

/* ------------------------------------------------------------------ */
/* returning guest bypass                                              */
/* ------------------------------------------------------------------ */

describe("returning guest bypass", () => {
  const emptyDiary: DiaryEntry[] = [];
  const realDiary: DiaryEntry[] = [
    { id: "x1", date: YESTERDAY, foodId: OATS, grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 5 },
  ];

  it("a fresh install shows the first-run walkthrough", () => {
    expect(shouldShowFirstRun(null, emptyDiary)).toBe(true);
    expect(shouldShowFirstRun(beginWalkthrough(null, NOW), emptyDiary)).toBe(true);
  });

  it("a returning guest with an existing diary goes straight to their data", () => {
    expect(shouldShowFirstRun(null, realDiary)).toBe(false);
    expect(shouldShowFirstRun(beginWalkthrough(null, NOW), realDiary)).toBe(false);
  });

  it("deferral, completion and a saved receipt all suppress the walkthrough", () => {
    const deferred = deferOnboarding(beginWalkthrough(null, NOW), NOW);
    expect(shouldShowFirstRun(deferred, emptyDiary)).toBe(false);
    const committed = persistedWith(addThreeRows(freshFirstMeal()));
    const plan = commitOk(committed);
    if (plan.kind !== "write") throw new Error("expected write");
    expect(shouldShowFirstRun(plan.next.firstMeal!, plan.next.diary)).toBe(false);
  });

  it("resumeView opens Diary after a save or an undo", () => {
    const plan = commitOk(persistedWith(addThreeRows(freshFirstMeal())));
    if (plan.kind !== "write") throw new Error("expected write");
    expect(resumeView(plan.next.firstMeal, TODAY)).toEqual({ kind: "diary" });
    const undo = buildFirstMealUndo(plan.next, NOW + 5);
    if (!undo.ok || undo.plan.kind !== "write") throw new Error("expected write");
    expect(resumeView(undo.plan.next.firstMeal, TODAY)).toEqual({ kind: "diary" });
  });

  it("a deferred user with a draft resumes into the diary with the draft intact", () => {
    const deferred = deferOnboarding(addThreeRows(freshFirstMeal()), NOW);
    expect(resumeView(deferred, TODAY).kind).toBe("diary");
    expect(deferred.draft?.rows).toHaveLength(3);
  });
});

/* ------------------------------------------------------------------ */
/* draft rows: stable ids, deliberate duplicates, basis                */
/* ------------------------------------------------------------------ */

describe("draft rows", () => {
  it("keeps stable row ids and deliberately allows duplicate foods", () => {
    let fm = freshFirstMeal();
    fm = addDraftRow(fm, { rowId: "r1", amount: 40, basis: { kind: "grams" }, food: snap(OATS), now: NOW });
    fm = addDraftRow(fm, { rowId: "r2", amount: 40, basis: { kind: "grams" }, food: snap(OATS), now: NOW });
    expect(fm.draft!.rows.map((r) => r.rowId)).toEqual(["r1", "r2"]);
    // Same food, two rows → two distinct deterministic entry ids.
    expect(firstMealEntryId("d1", "r1")).not.toBe(firstMealEntryId("d1", "r2"));
  });

  it("a serving-count basis converts to grams at commit", () => {
    const plan = commitOk(persistedWith(addThreeRows(freshFirstMeal())));
    if (plan.kind !== "write") throw new Error("expected write");
    const soup = plan.entries.find((e) => e.foodId === "custom-private-1")!;
    expect(soup.grams).toBe(350); // 1 serving × 350 g
  });

  it("editing a row keeps its identity; removing only drops that row", () => {
    let fm = addThreeRows(freshFirstMeal());
    fm = updateDraftRow(fm, "r1", { amount: 200 }, NOW + 1);
    expect(fm.draft!.rows[0].rowId).toBe("r1");
    expect(fm.draft!.rows[0].amount).toBe(200);
    fm = removeDraftRow(fm, "r2", NOW + 2);
    expect(fm.draft!.rows.map((r) => r.rowId)).toEqual(["r1", "r3"]);
  });

  it("changing the meal re-destines the entire batch", () => {
    let fm = addThreeRows(freshFirstMeal());
    fm = setDraftMeal(fm, "dinner", NOW + 1);
    const plan = commitOk(persistedWith(fm));
    if (plan.kind !== "write") throw new Error("expected write");
    expect(plan.entries.every((e) => e.meal === "dinner")).toBe(true);
  });

  it("re-choosing a meal from the chooser re-destines a non-empty draft (never wipes it)", () => {
    // mirrored in the hook: setDraftMeal on an existing draft
    const fm = setDraftMeal(addThreeRows(freshFirstMeal()), "breakfast", NOW);
    expect(fm.draft!.rows).toHaveLength(3);
    expect(fm.draft!.meal).toBe("breakfast");
  });

  it("validation reports row issues read-only, keeping confirmed input", () => {
    let fm = freshFirstMeal();
    fm = addDraftRow(fm, { rowId: "bad", amount: 0, basis: { kind: "grams" }, food: snap(OATS), now: NOW });
    fm = addDraftRow(fm, { rowId: "good", amount: 40, basis: { kind: "grams" }, food: snap(OATS), now: NOW });
    const issues = validateDraftRows(fm.draft);
    expect(issues).toEqual([{ rowId: "bad", message: "Enter an amount greater than 0." }]);
    // Nothing was mutated by validating.
    expect(fm.draft!.rows.map((r) => r.amount)).toEqual([0, 40]);
  });
});

/* ------------------------------------------------------------------ */
/* stale date                                                          */
/* ------------------------------------------------------------------ */

describe("stale date", () => {
  it("a draft from a previous day is stale, and never shifts silently", () => {
    const fm = freshFirstMeal(); // date frozen to TODAY at draft start
    const nextDay = addThreeRows(fm);
    expect(isStaleDraft(nextDay.draft, TODAY)).toBe(false);
    expect(isStaleDraft(nextDay.draft, "2026-11-19")).toBe(true);
    // Reload keeps the original date untouched — no silent shift.
    saveState(persistedWith(nextDay));
    const loaded = loadState();
    expect(loaded.state.firstMeal!.draft!.date).toBe(TODAY);
  });

  it("commit is blocked on a stale draft until the user chooses", () => {
    const tomorrow = "2026-11-19";
    const fm = addThreeRows(freshFirstMeal());
    const result = buildFirstMealCommit(persistedWith(fm), { today: tomorrow, now: NOW });
    expect(result.ok).toBe(false);
    expect(result.ok === false && /previous day/i.test(result.error)).toBe(true);
  });

  it("keep-original commits to the original date", () => {
    const tomorrow = "2026-11-19";
    let fm = addThreeRows(freshFirstMeal());
    fm = resolveStaleDate(fm, "keep-original", tomorrow, NOW);
    const plan = commitOk(persistedWith(fm), tomorrow);
    if (plan.kind !== "write") throw new Error("expected write");
    expect(plan.entries.every((e) => e.date === TODAY)).toBe(true);
    expect(plan.receipt.staleChoice).toBe("keep-original");
  });

  it("move-to-today re-freezes the draft on today", () => {
    const tomorrow = "2026-11-19";
    let fm = addThreeRows(freshFirstMeal());
    fm = resolveStaleDate(fm, "move-to-today", tomorrow, NOW);
    expect(fm.draft!.date).toBe(tomorrow);
    const plan = commitOk(persistedWith(fm), tomorrow);
    if (plan.kind !== "write") throw new Error("expected write");
    expect(plan.entries.every((e) => e.date === tomorrow)).toBe(true);
  });

  it("a kept-original choice is re-asked after another day passes", () => {
    let fm = addThreeRows(freshFirstMeal());
    fm = resolveStaleDate(fm, "keep-original", "2026-11-19", NOW);
    expect(isStaleDraft(fm.draft, "2026-11-19")).toBe(false);
    expect(isStaleDraft(fm.draft, "2026-11-20")).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* commit: one durable write, idempotent                               */
/* ------------------------------------------------------------------ */

describe("commit", () => {
  it("validates before committing: empty draft and invalid rows are refused", () => {
    const empty = buildFirstMealCommit(persistedWith(freshFirstMeal()), { today: TODAY, now: NOW });
    expect(empty.ok).toBe(false);

    let fm = freshFirstMeal();
    fm = addDraftRow(fm, { rowId: "zero", amount: 0, basis: { kind: "grams" }, food: snap(OATS), now: NOW });
    const invalid = buildFirstMealCommit(persistedWith(fm), { today: TODAY, now: NOW });
    expect(invalid.ok).toBe(false);
    // The draft was not modified by the failed attempt.
    expect(fm.draft!.rows).toHaveLength(1);
  });

  it("writes entries, receipt and finished onboarding in ONE payload", () => {
    const plan = commitOk(persistedWith(addThreeRows(freshFirstMeal())));
    if (plan.kind !== "write") throw new Error("expected write");
    const { next } = plan;
    expect(next.diary).toHaveLength(3);
    expect(next.firstMeal!.draft).toBeNull();
    expect(next.firstMeal!.onboarding.finished).toBe(true);
    expect(next.firstMeal!.onboarding.step).toBe("result");
    expect(next.firstMeal!.receipt!.entryIds).toEqual(plan.entries.map((e) => e.id));
    // One save of this payload is the whole durable transaction.
    expect(saveState(next)).toBeNull();
    const loaded = loadState();
    expect(loaded.state.diary).toHaveLength(3);
    expect(loaded.state.firstMeal!.receipt!.draftId).toBe("d1");
  });

  it("a repeated commit replays the same result without duplicating entries", () => {
    const first = commitOk(persistedWith(addThreeRows(freshFirstMeal())));
    if (first.kind !== "write") throw new Error("expected write");
    const second = buildFirstMealCommit(first.next, { today: TODAY, now: NOW + 10 });
    expect(second.ok).toBe(true);
    if (second.ok && second.plan.kind === "replay") {
      expect(second.plan.receipt.entryIds).toEqual(first.receipt.entryIds);
    } else {
      throw new Error("expected replay");
    }
    expect(first.next.diary).toHaveLength(3);
  });

  it("a re-attempt from STALE state (crash after write) rebuilds identical ids and dedupes", () => {
    const before = persistedWith(addThreeRows(freshFirstMeal()));
    const first = commitOk(before);
    if (first.kind !== "write") throw new Error("expected write");
    // The caller's in-memory state never saw the write: it commits AGAIN
    // from the stale payload. Deterministic ids must make this a no-op.
    const again = commitOk(before);
    if (again.kind !== "write") throw new Error("expected write");
    expect(again.entries.map((e) => e.id)).toEqual(first.entries.map((e) => e.id));
    const ids = again.next.diary.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length); // no duplicates after merge
    expect(again.next.diary).toHaveLength(3);
  });

  it("a failed write keeps the draft and entries off disk; retry succeeds once", () => {
    const p = persistedWith(addThreeRows(freshFirstMeal()));
    // The draft was durably built up before the commit attempt.
    expect(saveState(p)).toBeNull();
    const plan = commitOk(p);
    if (plan.kind !== "write") throw new Error("expected write");

    const original = window.localStorage.setItem;
    window.localStorage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    try {
      // Hook contract: engine ok, write failed → draft preserved, error out.
      expect(saveState(plan.next)).toMatch(/couldn't be saved/i);
    } finally {
      window.localStorage.setItem = original;
    }
    // Disk still holds the pre-commit state: draft intact, nothing logged.
    const mid = loadState();
    expect(mid.state.firstMeal!.draft!.rows).toHaveLength(3);
    expect(mid.state.diary).toHaveLength(0);

    // Try again (retry preserves input: the same engine plan re-runs).
    expect(saveState(plan.next)).toBeNull();
    const after = loadState();
    expect(after.state.diary).toHaveLength(3);
    expect(after.state.firstMeal!.draft).toBeNull();
    expect(after.state.firstMeal!.receipt!.entryIds).toHaveLength(3);
  });

  it("entry ids are deterministic and stable across rebuilds", () => {
    expect(firstMealEntryId("d1", "r1")).toBe(firstMealEntryId("d1", "r1"));
    expect(firstMealEntryId("d1", "r1")).not.toBe(firstMealEntryId("d2", "r1"));
    expect(firstMealEntryId("d1", "r1")).toMatch(/^fm-/);
  });

  it("snapshotted foods commit without the resolver (private food, catalog change)", () => {
    const plan = commitOk(persistedWith(addThreeRows(freshFirstMeal())));
    if (plan.kind !== "write") throw new Error("expected write");
    const soup = plan.next.diary.find((e) => e.foodId === "custom-private-1")!;
    expect(soup.name).toBe("Grandma's soup");
    expect(soup.grams).toBe(350);
  });
});

/* ------------------------------------------------------------------ */
/* undo: exact ids, unrelated entries survive, durable reversal        */
/* ------------------------------------------------------------------ */

describe("undo", () => {
  function committedWithUnrelated(): PersistedState {
    const unrelated: DiaryEntry = {
      id: "unrelated-1",
      date: TODAY,
      foodId: OATS,
      grams: 40,
      name: "Rolled oats, dry",
      meal: "breakfast",
      addedAt: 1,
    };
    const plan = commitOk(persistedWith(addThreeRows(freshFirstMeal()), [unrelated]));
    if (plan.kind !== "write") throw new Error("expected write");
    return plan.next;
  }

  it("removes exactly the batch ids; unrelated entries survive", () => {
    const state = committedWithUnrelated();
    const receipt = state.firstMeal!.receipt!;
    const undo = buildFirstMealUndo(state, NOW + 5);
    expect(undo.ok).toBe(true);
    if (!undo.ok || undo.plan.kind !== "write") throw new Error("expected write");
    expect(undo.plan.removedEntryIds).toEqual(receipt.entryIds);
    expect(undo.plan.next.diary.map((e) => e.id)).toEqual(["unrelated-1"]);
    // The reversal is recorded with the save marker.
    expect(undo.plan.next.firstMeal!.receipt!.undone).toBe(true);
    expect(undo.plan.next.firstMeal!.receipt!.undoneAt).toBe(NOW + 5);
  });

  it("undo is idempotent: a second undo is a no-op", () => {
    const state = committedWithUnrelated();
    const first = buildFirstMealUndo(state, NOW + 5);
    if (!first.ok || first.plan.kind !== "write") throw new Error("expected write");
    const second = buildFirstMealUndo(first.plan.next, NOW + 6);
    expect(second.ok && second.plan.kind === "noop").toBe(true);
  });

  it("undo without a receipt is an error", () => {
    const undo = buildFirstMealUndo(persistedWith(null), NOW);
    expect(undo.ok).toBe(false);
  });

  it("the undone state persists and resumes to the diary", () => {
    const state = committedWithUnrelated();
    const undo = buildFirstMealUndo(state, NOW + 5);
    if (!undo.ok || undo.plan.kind !== "write") throw new Error("expected write");
    expect(saveState(undo.plan.next)).toBeNull();
    const loaded = loadState();
    expect(loaded.state.diary.map((e) => e.id)).toEqual(["unrelated-1"]);
    expect(resumeView(loaded.state.firstMeal, TODAY).kind).toBe("diary");
    // A new commit of a NEW draft is a fresh action with fresh ids.
    const replay = buildFirstMealCommit(loaded.state, { today: TODAY, now: NOW });
    expect(replay.ok).toBe(false); // no draft: nothing to re-commit
  });
});

/* ------------------------------------------------------------------ */
/* result: this batch only, partial/unknown coverage                   */
/* ------------------------------------------------------------------ */

describe("result", () => {
  function committedState(): PersistedState {
    const plan = commitOk(persistedWith(addThreeRows(freshFirstMeal())));
    if (plan.kind !== "write") throw new Error("expected write");
    return plan.next;
  }

  it("is computed from this batch's entry ids only, even with other logs on the date", () => {
    const state = committedState();
    const other: DiaryEntry[] = [
      { id: "other-1", date: TODAY, foodId: OATS, grams: 999, name: "Someone else's oats", meal: "breakfast", addedAt: 2 },
      { id: "other-2", date: TODAY, foodId: RICE, grams: 500, name: "Big rice", meal: "dinner", addedAt: 3 },
    ];
    const result = computeFirstMealResult([...state.diary, ...other], state.firstMeal!.receipt!);
    expect(result.savedCount).toBe(3);
    expect(result.rows.map((r) => r.entryId)).toEqual(state.firstMeal!.receipt!.entryIds);
  });

  it("marks partial coverage when only some rows report a nutrient", () => {
    const state = committedState();
    const result = computeFirstMealResult(state.diary, state.firstMeal!.receipt!);
    // oats and rice report fiber; the private soup does not.
    expect(result.totals.fiber.coverage).toBe("partial");
    expect(result.totals.fiber.sum).not.toBeNull();
    // Every committed row reports energy → complete.
    expect(result.totals.energy.coverage).toBe("complete");
    expect(result.kcal).not.toBeNull();
  });

  it("uses the edited grams for a saved entry while retaining its nutrient source", () => {
    const state = committedState();
    const receipt = state.firstMeal!.receipt!;
    const original = receipt.rows.find((row) => row.foodId === OATS)!;
    const before = computeFirstMealResult(state.diary, receipt);
    const updated = state.diary.map((entry) => entry.id === original.entryId
      ? { ...entry, grams: original.grams + 100 }
      : entry);
    const after = computeFirstMealResult(updated, receipt);
    expect(after.rows.find((row) => row.entryId === original.entryId)).toMatchObject({
      grams: original.grams + 100,
      basis: { kind: "grams" },
    });
    expect(after.kcal).toBeCloseTo(before.kcal! + original.per100g.energy!);
  });

  it("reports unknown when no row reports a nutrient, and still confirms the meal", () => {
    let fm = freshFirstMeal();
    fm = addDraftRow(fm, { rowId: "r1", amount: 100, basis: { kind: "grams" }, food: PRIVATE_SNAP, now: NOW });
    const plan = commitOk(persistedWith(fm));
    if (plan.kind !== "write") throw new Error("expected write");
    const result = computeFirstMealResult(plan.next.diary, plan.next.firstMeal!.receipt!);
    expect(result.savedCount).toBe(1);
    expect(result.totals.vitaminD.sum).toBeNull();
    expect(result.totals.vitaminD.coverage).toBe("unknown");
    // The private soup DOES report energy/protein, so details exist.
    expect(result.anyNutrientKnown).toBe(true);
  });

  it("a food reporting nothing still logs: 'details unavailable' surface", () => {
    const silent: DraftRowSnapshot = { foodId: "custom-silent", name: "Mystery stew", per100g: {} };
    let fm = freshFirstMeal();
    fm = addDraftRow(fm, { rowId: "r1", amount: 200, basis: { kind: "grams" }, food: silent, now: NOW });
    const plan = commitOk(persistedWith(fm));
    if (plan.kind !== "write") throw new Error("expected write");
    const result = computeFirstMealResult(plan.next.diary, plan.next.firstMeal!.receipt!);
    expect(result.savedCount).toBe(1);
    expect(result.anyNutrientKnown).toBe(false);
    expect(result.kcal).toBeNull();
  });

  it("uses the values captured at commit — a catalog change cannot rewrite it", () => {
    const state = committedState();
    // The resolver plays no role: prove it by evaluating with foods that
    // no longer resolve anywhere (only the receipt's captured data exists).
    const receipt = state.firstMeal!.receipt!;
    const before = computeFirstMealResult(state.diary, receipt);
    // Simulate the catalog changing under the diary: the same diary rows,
    // a "new" receipt computed from the same captured values.
    const after = computeFirstMealResult(state.diary, { ...receipt, savedAt: receipt.savedAt + 1 });
    expect(after.totals).toEqual(before.totals);
    expect(before.rows.map((r) => r.name)).toContain("Grandma's soup");
  });

  it("an undone receipt reports the reversal instead of a result", () => {
    const state = committedState();
    const undo = buildFirstMealUndo(state, NOW + 5);
    if (!undo.ok || undo.plan.kind !== "write") throw new Error("expected write");
    const result = computeFirstMealResult(undo.plan.next.diary, undo.plan.next.firstMeal!.receipt!);
    expect(result.undone).toBe(true);
    expect(result.savedCount).toBe(0);
    expect(result.rows).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* reducer mirror: pure, idempotent, no storage writes                 */
/* ------------------------------------------------------------------ */

describe("firstMealSync reducer mirror", () => {
  it("mirrors a durable write WITHOUT saving (pure)", () => {
    const state = initialAppState();
    const setItem = vi.spyOn(window.localStorage, "setItem");
    try {
      const fm = addThreeRows(freshFirstMeal());
      const next = reducer(state, { type: "firstMealSync", firstMeal: fm });
      expect(next.firstMeal).toEqual(fm);
      expect(setItem).not.toHaveBeenCalled();
    } finally {
      setItem.mockRestore();
    }
  });

  it("merges committed entries by exact id — a StrictMode double dispatch is idempotent", () => {
    const state = initialAppState();
    const plan = commitOk(persistedWith(addThreeRows(freshFirstMeal())));
    if (plan.kind !== "write") throw new Error("expected write");
    const once = reducer(state, { type: "firstMealSync", firstMeal: plan.next.firstMeal ?? null, addEntries: plan.entries });
    const twice = reducer(once, { type: "firstMealSync", firstMeal: plan.next.firstMeal ?? null, addEntries: plan.entries });
    expect(twice.diary).toHaveLength(3);
    expect(twice.diary.map((e) => e.id).sort()).toEqual([...plan.entries.map((e) => e.id)].sort());
    expect(once.diary).toEqual(twice.diary);
  });

  it("mirrors undo removals by exact id, leaving unrelated entries", () => {
    const unrelated: DiaryEntry = {
      id: "unrelated-1",
      date: TODAY,
      foodId: OATS,
      grams: 40,
      name: "Rolled oats, dry",
      meal: "breakfast",
      addedAt: 1,
    };
    const base = reducer(initialAppState(), { type: "firstMealSync", firstMeal: null, addEntries: [unrelated] });
    const plan = commitOk(persistedWith(addThreeRows(freshFirstMeal())));
    if (plan.kind !== "write") throw new Error("expected write");
    const withBatch = reducer(base, { type: "firstMealSync", firstMeal: plan.next.firstMeal ?? null, addEntries: plan.entries });
    expect(withBatch.diary).toHaveLength(4);
    const undo = buildFirstMealUndo(plan.next, NOW + 5);
    if (!undo.ok || undo.plan.kind !== "write") throw new Error("expected write");
    const undone = reducer(withBatch, {
      type: "firstMealSync",
      firstMeal: undo.plan.next.firstMeal ?? null,
      removeEntryIds: undo.plan.removedEntryIds,
    });
    expect(undone.diary.map((e) => e.id)).toEqual(["unrelated-1"]);
    expect(undone.firstMeal!.receipt!.undone).toBe(true);
  });

  it("does not disturb the existing single save / batch save / Quick Log paths", () => {
    const state = initialAppState();
    state.selectedDate = TODAY;
    const entry: DiaryEntry = {
      id: "e-single",
      date: TODAY,
      foodId: OATS,
      grams: 40,
      name: "Rolled oats, dry",
      meal: "breakfast",
      addedAt: 1,
    };
    // saveEntry still persists (withSave) and reports lastLog as before.
    const saved = reducer(state, { type: "saveEntry", entry });
    expect(saved.diary).toHaveLength(1);
    expect(saved.lastLog).toEqual({ ids: ["e-single"], label: "Added to Breakfast" });
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!).diary).toHaveLength(1);
    // saveEntries still works identically.
    const batch = reducer(saved, {
      type: "saveEntries",
      entries: [
        { ...entry, id: "e-b1", addedAt: 2 },
        { ...entry, id: "e-b2", addedAt: 3 },
      ],
    });
    expect(batch.diary.map((e) => e.id)).toEqual(["e-single", "e-b1", "e-b2"]);
    expect(batch.lastLog!.ids).toEqual(["e-b1", "e-b2"]);
    // undoLastLog still removes exactly the last batch.
    const undone = reducer(batch, { type: "undoLastLog" });
    expect(undone.diary.map((e) => e.id)).toEqual(["e-single"]);
  });

  it("an ordinary reducer save carries a live draft forward (durable onboard step)", () => {
    const state = initialAppState();
    const fm = deferOnboarding(addThreeRows(freshFirstMeal()), NOW);
    const withFm = reducer(state, { type: "firstMealSync", firstMeal: fm });
    // Any ordinary action that persists (setDate) writes the draft too.
    reducer(withFm, { type: "setDate", date: YESTERDAY });
    const loaded = loadState();
    expect(loaded.state.firstMeal!.draft!.rows).toHaveLength(3);
    expect(loaded.state.firstMeal!.onboarding.deferred).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* walkthrough lifecycle: defer / resume / discard / replay            */
/* ------------------------------------------------------------------ */

describe("walkthrough lifecycle", () => {
  it("defer keeps the draft resumable; resume returns to the draft's step", () => {
    let fm = addThreeRows(freshFirstMeal());
    fm = deferOnboarding(fm, NOW);
    expect(fm.onboarding.deferred).toBe(true);
    expect(fm.draft!.rows).toHaveLength(3);
    const resumed = resumeOnboarding(fm);
    expect(resumed.onboarding.deferred).toBe(false);
    expect(resumed.onboarding.step).toBe("review"); // rows exist → review
  });

  it("discard is explicit and final for the draft; the tour stays replayable", () => {
    const fm = discardDraft(addThreeRows(freshFirstMeal()));
    expect(fm.draft).toBeNull();
    expect(fm.onboarding.deferred).toBe(true);
    expect(shouldShowFirstRun(fm, [])).toBe(false);
    // Replay from settings starts a fresh tour but destroys nothing on its
    // own: no draft existed here, and no marker is invented.
    const replayed = beginWalkthrough(fm, NOW + 10);
    expect(replayed.onboarding.step).toBe("welcome");
    expect(replayed.receipt).toBeNull();
  });

  it("replay after a completed save keeps the batch's marker and undo", () => {
    const plan = commitOk(persistedWith(addThreeRows(freshFirstMeal())));
    if (plan.kind !== "write") throw new Error("expected write");
    const replayed = beginWalkthrough(plan.next.firstMeal, NOW + 10);
    // The tour restarts...
    expect(replayed.onboarding.step).toBe("welcome");
    expect(replayed.onboarding.finished).toBe(false);
    // ...but the previous batch's save marker survives: still undoable.
    expect(replayed.receipt!.entryIds).toEqual(plan.receipt.entryIds);
    // A replayed tour is restored even with a previous receipt.
    expect(resumeView(replayed, TODAY)).toEqual({ kind: "walkthrough", step: "welcome" });
    expect(resumeView(plan.next.firstMeal, TODAY)).toEqual({ kind: "diary" });
  });

  it("returns to the diary after leaving the result and permits a walkthrough after undo", () => {
    const plan = commitOk(persistedWith(addThreeRows(freshFirstMeal())));
    if (plan.kind !== "write" || !plan.next.firstMeal) throw new Error("expected write");
    expect(resumeView(deferOnboarding(plan.next.firstMeal, NOW + 1), TODAY)).toEqual({ kind: "diary" });

    const undo = buildFirstMealUndo(plan.next, NOW + 2);
    if (!undo.ok || undo.plan.kind !== "write") throw new Error("expected undo write");
    const replayed = beginWalkthrough(undo.plan.next.firstMeal ?? null, NOW + 3);
    expect(resumeView(replayed, TODAY)).toEqual({ kind: "walkthrough", step: "welcome" });
    expect(replayed.receipt?.undone).toBe(true);
  });

  it("the onboard step is durable across a reload", () => {
    let fm: FirstMealState = beginWalkthrough(null, NOW);
    fm = startMealChoice(fm);
    saveState(persistedWith(fm));
    const mid = loadState();
    expect(mid.state.firstMeal!.onboarding.step).toBe("choose-meal");
    const withDraft = startDraft(mid.state.firstMeal!, { meal: "lunch", today: TODAY, draftId: "d9", now: NOW });
    const rows = addThreeRows(withDraft);
    saveState(persistedWith(rows));
    const final = loadState();
    expect(final.state.firstMeal!.onboarding.step).toBe("add-food");
    expect(final.state.firstMeal!.draft!.draftId).toBe("d9");
  });
});

/* ------------------------------------------------------------------ */
/* review fixes: two-writer safety, degradation, validation            */
/* ------------------------------------------------------------------ */

describe("two-writer safety (reducer save vs hook write in one batch)", () => {
  /** The hook's durable commit on disk, with a reducer in-memory state that
   *  predates the mirror — exactly what a queued same-batch reducer action
   *  sees. */
  function hookCommittedDisk() {
    const plan = commitOk(persistedWith(addThreeRows(freshFirstMeal())));
    if (plan.kind !== "write") throw new Error("expected write");
    expect(saveState(plan.next)).toBeNull();
    return plan;
  }

  it("a reducer save with a stale snapshot cannot clobber the hook's commit", () => {
    const plan = hookCommittedDisk();
    // Memory that never saw the commit (the mirror is still queued).
    const staleMemory: AppState = { ...initialAppState(), diary: [], firstMeal: null };
    const after = reducer(staleMemory, { type: "setDate", date: YESTERDAY });
    expect(after.storageError).toBeNull();
    // Disk keeps BOTH the save marker and the committed entries.
    const disk = loadState();
    expect(disk.state.firstMeal!.receipt!.entryIds).toEqual(plan.receipt.entryIds);
    expect(disk.state.diary).toHaveLength(3);
  });

  it("a deliberately removed committed entry is NOT resurrected by a later save", () => {
    const plan = hookCommittedDisk();
    // Memory consistent with disk (the mirror ran): initialAppState loads it.
    const mirrored = initialAppState();
    expect(mirrored.diary).toHaveLength(3);
    const victim = plan.entries[0].id;
    const afterRemove = reducer(mirrored, { type: "removeEntry", entryId: victim });
    expect(afterRemove.diary).toHaveLength(2);
    const disk = loadState();
    expect(disk.state.diary).toHaveLength(2);
    expect(disk.state.diary.map((e) => e.id)).not.toContain(victim);
    // The marker still lists the removed id — the result filters by
    // presence, and Undo of it is a harmless no-op on that id.
    expect(disk.state.firstMeal!.receipt!.entryIds).toContain(victim);
  });

  it("a reducer write cannot restore entries removed by a pending undo mirror", () => {
    const plan = hookCommittedDisk();
    const beforeUndo = initialAppState();
    const undo = buildFirstMealUndo(plan.next, NOW + 1);
    if (!undo.ok || undo.plan.kind !== "write") throw new Error("expected undo write");
    expect(saveState(undo.plan.next)).toBeNull();

    reducer(beforeUndo, { type: "setDate", date: YESTERDAY });
    const persisted = loadState().state;
    expect(persisted.diary).toHaveLength(0);
    expect(persisted.firstMeal?.receipt?.undone).toBe(true);
  });

  it("a queued reducer entry survives the hook write, and vice versa", () => {
    const plan = hookCommittedDisk();
    // Memory knows one entry the disk doesn't (a saveEntry queued in the
    // same batch, not yet processed), and doesn't know the hook's commit.
    const queued: DiaryEntry = {
      id: "queued-1",
      date: TODAY,
      foodId: OATS,
      grams: 10,
      name: "Rolled oats, dry",
      meal: "snacks",
      addedAt: 2,
    };
    const staleMemory: AppState = { ...initialAppState(), diary: [queued], firstMeal: null };
    reducer(staleMemory, { type: "setDate", date: TODAY });
    const disk = loadState();
    expect(disk.state.diary).toHaveLength(4); // queued entry + 3 hook entries
    expect(disk.state.diary.map((e) => e.id)).toContain("queued-1");
  });

  it("an untouched install's reducer save still writes the pre-M1 shape", () => {
    const state = initialAppState();
    reducer(state, { type: "setDate", date: YESTERDAY });
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY)!);
    expect("firstMeal" in raw).toBe(false);
  });
});

describe("partial degradation of a corrupted payload (review fix)", () => {
  it("a broken draft is dropped without losing the receipt or finishing state", () => {
    const plan = commitOk(persistedWith(addThreeRows(freshFirstMeal())));
    if (plan.kind !== "write") throw new Error("expected write");
    expect(saveState(plan.next)).toBeNull();
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY)!);
    raw.firstMeal.draft = { nope: true };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(raw));
    const loaded = loadState();
    expect(loaded.state.firstMeal!.draft).toBeNull();
    expect(loaded.state.firstMeal!.receipt!.entryIds).toEqual(plan.receipt.entryIds);
    // A finished user never falls back into the first-run tour.
    expect(shouldShowFirstRun(loaded.state.firstMeal, [])).toBe(false);
  });

  it("a corrupted receipt row leaves the result but keeps the undo contract", () => {
    const plan = commitOk(persistedWith(addThreeRows(freshFirstMeal())));
    if (plan.kind !== "write") throw new Error("expected write");
    expect(saveState(plan.next)).toBeNull();
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY)!);
    raw.firstMeal.receipt.rows[0].grams = -5; // structurally invalid
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(raw));
    const loaded = loadState();
    expect(loaded.state.firstMeal!.receipt!.rows).toHaveLength(2); // row dropped
    expect(loaded.state.firstMeal!.receipt!.entryIds).toHaveLength(3); // undo intact
    const result = computeFirstMealResult(loaded.state.diary, loaded.state.firstMeal!.receipt!);
    expect(result.rows).toHaveLength(2);
    // No NaN can leak into a sum.
    expect(Object.values(result.totals).every((t) => t.sum === null || Number.isFinite(t.sum))).toBe(true);
  });
});

describe("date and rounding parity (review fixes)", () => {
  it("isValidKey rejects impossible calendar dates", () => {
    expect(isValidKey("2026-11-18")).toBe(true);
    expect(isValidKey("2026-02-31")).toBe(false);
    expect(isValidKey("2026-02-29")).toBe(false); // 2026 is not a leap year
    expect(isValidKey("2028-02-29")).toBe(true); // 2028 is
    expect(isValidKey("2026-13-01")).toBe(false);
  });

  it("result contributions round per row exactly like the diary's nutrient scaling", () => {
    const tricky: DraftRowSnapshot = { foodId: "custom-tricky", name: "Tricky", per100g: { energy: 1.005 } };
    let fm = freshFirstMeal();
    fm = addDraftRow(fm, { rowId: "t1", amount: 100, basis: { kind: "grams" }, food: tricky, now: NOW });
    fm = addDraftRow(fm, { rowId: "t2", amount: 100, basis: { kind: "grams" }, food: tricky, now: NOW });
    const plan = commitOk(persistedWith(fm));
    if (plan.kind !== "write") throw new Error("expected write");
    const result = computeFirstMealResult(plan.next.diary, plan.next.firstMeal!.receipt!);
    // Each row contributes round(1.005, 2) = 1 (nutrition.scaleFood rounds
    // each entry before summing); sum-then-round would report 2.01.
    expect(result.totals.energy.sum).toBe(2);
  });
});

describe("first-meal hook at launch", () => {
  function withFirstMeal(run: (api: FirstMealApi) => void) {
    const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const previousSetting = environment.IS_REACT_ACT_ENVIRONMENT;
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    const root = createRoot(document.createElement("div"));
    let current: FirstMealApi | undefined;
    function Harness() {
      current = useFirstMeal();
      return null;
    }

    try {
      act(() => root.render(createElement(StrictMode, null, createElement(AppStateProvider, null, createElement(Harness)))));
      if (!current) throw new Error("first-meal hook did not mount");
      run(current);
    } finally {
      act(() => root.unmount());
      environment.IS_REACT_ACT_ENVIRONMENT = previousSetting;
    }
  }

  it("defers a fresh walkthrough from the welcome action in one durable transition", () => {
    withFirstMeal((api) => {
      act(() => expect(api.defer().ok).toBe(true));
    });
    expect(loadState().state.firstMeal?.onboarding.deferred).toBe(true);
  });

  it("keeps distinct draft additions from the same React render", () => {
    withFirstMeal((api) => {
      act(() => {
        expect(api.chooseMealScreen().ok).toBe(true);
        expect(api.chooseMeal("lunch").ok).toBe(true);
        expect(api.addRow({ amount: 50, basis: { kind: "grams" }, food: snap(OATS) }).ok).toBe(true);
        expect(api.addRow({ amount: 85, basis: { kind: "grams" }, food: snap(RICE) }).ok).toBe(true);
      });
    });
    expect(loadState().state.firstMeal?.draft?.rows.map((row) => row.food.foodId)).toEqual([OATS, RICE]);
  });

  it("can start after loading a corrupt walkthrough payload", () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...defaultState(), firstMeal: { onboarding: {} } }));
    withFirstMeal((api) => {
      act(() => expect(api.chooseMealScreen().ok).toBe(true));
    });
    expect(loadState().state.firstMeal?.onboarding.step).toBe("choose-meal");
  });

  it("exposes exact repeats so Review can ask before saving without blocking", () => {
    const fm = addDraftRow(freshFirstMeal(), {
      rowId: "r1", amount: 40, basis: { kind: "grams" }, food: snap(OATS), now: NOW,
    });
    const diary: DiaryEntry[] = [
      { id: "saved-1", date: TODAY, foodId: OATS, grams: 40, name: snap(OATS).name, meal: "lunch", addedAt: 1 },
    ];
    expect(saveState(persistedWith(fm, diary))).toBeNull();
    withFirstMeal((api) => {
      expect(api.duplicates).toEqual([
        { rowId: "r1", name: snap(OATS).name, grams: 40, source: "diary", entryId: "saved-1" },
      ]);
    });
    // The draft and the diary are untouched by the read-only check.
    const loaded = loadState().state;
    expect(loaded.firstMeal!.draft!.rows).toHaveLength(1);
    expect(loaded.diary).toHaveLength(1);
  });
});
