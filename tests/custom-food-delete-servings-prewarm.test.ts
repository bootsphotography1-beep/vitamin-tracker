/* Custom-food delete semantics, servings parsing, and search prewarm.
 * Built against the code as it stands (worktree feat-mike-barcode-search):
 *  - reducer deleteCustomFood: unused -> gone, referenced -> archived:true,
 *    unknown id or already-archived -> unchanged (src/state/AppStateContext.tsx).
 *  - reducer restoreCustomFood: the exact record comes back, not archived.
 *  - parseServings (src/components/CustomMealSheet.tsx): >0, <=100, two
 *    decimals, "1,5" reads as 1.5.
 *  - warmSearchIndex / isSearchIndexWarm (src/lib/search.ts): warms a fresh
 *    array slice by slice, an already-aborted signal stops before indexing. */
import { describe, expect, it } from "vitest";
import { parseServings } from "../src/components/CustomMealSheet";
import { FOODS } from "../src/data/foods";
import type { Food } from "../src/data/foodTypes";
import { filterFoods, isSearchIndexWarm, warmSearchIndex } from "../src/lib/search";
import type { CustomFood, DiaryEntry } from "../src/lib/storage";
import { initialAppState, reducer, type AppState } from "../src/state/AppStateContext";

const food = (id: string, name = "Test oats"): CustomFood => ({
  id,
  name,
  servingGrams: 40,
  servingLabel: "serving",
  perServing: { energy: 150, protein: 5 },
});

const entry = (id: string, foodId: string): DiaryEntry => ({
  id,
  date: "2026-12-16",
  foodId,
  grams: 40,
  name: "Test oats",
  meal: "breakfast",
  addedAt: 1000,
});

/** A hand-built state, the way the reducer is exercised in the existing
 * suites: initialAppState() spread with just the fields under test. The
 * reducer's withSave path persists through the localStorage polyfill. */
const stateWith = (over: Partial<AppState>): AppState => ({ ...initialAppState(), ...over });

describe("reducer · deleteCustomFood", () => {
  it("removes an unused custom food from customFoods", () => {
    const state = stateWith({ customFoods: [food("custom-a"), food("custom-b")] });
    const next = reducer(state, { type: "deleteCustomFood", id: "custom-a" });
    expect(next.customFoods.map((c) => c.id)).toEqual(["custom-b"]);
  });

  it("keeps a custom food referenced by a diary entry, but archived", () => {
    const used = food("custom-used");
    const state = stateWith({
      customFoods: [used, food("custom-free")],
      diary: [entry("e1", "custom-used")],
    });
    const next = reducer(state, { type: "deleteCustomFood", id: "custom-used" });
    expect(next.customFoods.map((c) => c.id)).toEqual(["custom-used", "custom-free"]);
    expect(next.customFoods[0]).toEqual({ ...used, archived: true });
    expect(next.diary).toEqual(state.diary);
  });

  it("returns the state unchanged for an unknown id", () => {
    const state = stateWith({ customFoods: [food("custom-a")] });
    const next = reducer(state, { type: "deleteCustomFood", id: "custom-missing" });
    expect(next.customFoods).toEqual(state.customFoods);
    expect(next).toEqual(state);
  });

  it("returns the state unchanged for an already archived food", () => {
    const archived = { ...food("custom-gone"), archived: true };
    const state = stateWith({ customFoods: [archived, food("custom-a")] });
    const next = reducer(state, { type: "deleteCustomFood", id: "custom-gone" });
    expect(next.customFoods).toEqual(state.customFoods);
    expect(next).toEqual(state);
  });
});

describe("reducer · restoreCustomFood", () => {
  it("puts the exact deleted record back, not archived", () => {
    const original = food("custom-undo", "Undo oats");
    const state = stateWith({ customFoods: [original] });
    const deleted = reducer(state, { type: "deleteCustomFood", id: "custom-undo" });
    expect(deleted.customFoods).toEqual([]);
    const restored = reducer(deleted, { type: "restoreCustomFood", food: original });
    expect(restored.customFoods).toEqual([original]);
    expect(restored.customFoods[0].archived).toBeUndefined();
  });

  it("unarchives a referenced food restored over its archived copy", () => {
    const original = food("custom-back", "Back oats");
    const state = stateWith({
      customFoods: [original],
      diary: [entry("e1", "custom-back")],
    });
    const deleted = reducer(state, { type: "deleteCustomFood", id: "custom-back" });
    expect(deleted.customFoods[0].archived).toBe(true);
    const restored = reducer(deleted, { type: "restoreCustomFood", food: original });
    expect(restored.customFoods).toEqual([original]);
  });
});

describe("parseServings", () => {
  it("accepts whole, comma-decimal, and dot-decimal numbers", () => {
    expect(parseServings("2")).toBe(2);
    expect(parseServings("1,5")).toBe(1.5);
    expect(parseServings("0.333")).toBe(0.33);
    expect(parseServings("100")).toBe(100);
  });

  it("rejects zero, negatives, empty, non-numbers, and above 100", () => {
    expect(parseServings("0")).toBeNull();
    expect(parseServings("-1")).toBeNull();
    expect(parseServings("")).toBeNull();
    expect(parseServings("   ")).toBeNull();
    expect(parseServings("abc")).toBeNull();
    expect(parseServings("101")).toBeNull();
  });
});

describe("warmSearchIndex / isSearchIndexWarm", () => {
  /** Fresh Food objects, never the shared FOODS references: the index cache
   * is a WeakMap keyed by object identity, and other suites warm FOODS. */
  const freshFoods = (): Food[] =>
    FOODS.slice(0, 6).map((f) => ({ ...f, per100g: { ...f.per100g }, servings: [...f.servings] }));

  it("warms a fresh array, then filterFoods matches on it", async () => {
    const foods = freshFoods();
    expect(isSearchIndexWarm(foods)).toBe(false);
    const count = await warmSearchIndex(foods, { sliceMs: 1, yieldTo: () => Promise.resolve() });
    expect(count).toBe(foods.length);
    expect(isSearchIndexWarm(foods)).toBe(true);
    // The first curated food is a plain query the ranking must surface.
    const results = filterFoods(foods, FOODS[0].name.toLowerCase(), "all");
    expect(results.length).toBeGreaterThan(0);
    expect(results.map((f) => f.id)).toContain(FOODS[0].id);
  });

  it("resolves with 0 and stays cold when the signal is already aborted", async () => {
    const foods = freshFoods();
    const controller = new AbortController();
    controller.abort();
    const count = await warmSearchIndex(foods, { signal: controller.signal });
    // The loop checks `signal.aborted` before indexing each food, so an
    // already-aborted signal indexes nothing and skips the vocabulary sort.
    expect(count).toBe(0);
    expect(isSearchIndexWarm(foods)).toBe(false);
  });
});
