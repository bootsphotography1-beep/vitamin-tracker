import { orderedFoods, makeFoodOrder, sanitizeFoodOrders } from "../src/lib/diaryFoodOrder";
import { describe, expect, it, vi } from "vitest";
import { defaultState, readRawState, saveState, type DiaryEntry } from "../src/lib/storage";
import { emptyShadow, observeLocal } from "../src/lib/sync/adapter";
import { getFoodResolver } from "../src/lib/foods";
import { initialAppState, reducer } from "../src/state/AppStateContext";

const date = "2026-12-11";
const timestamp = new Date(`${date}T08:15:00`).getTime();
const banana: DiaryEntry = {
  id: "banana", date, meal: "breakfast", foodId: "usda-173944",
  name: "Banana", grams: 118, amount: 118, unit: "g", addedAt: timestamp,
};
const older: DiaryEntry = { ...banana, id: "older", meal: "snacks", addedAt: timestamp - 60_000 };
const newer: DiaryEntry = { ...banana, id: "newer", meal: "snacks", addedAt: timestamp + 60_000 };
const move = { type: "moveEntry", entryId: banana.id, date, from: "breakfast", meal: "snacks" } as const;

function seed(diary = [older, banana, newer]) {
  expect(saveState({ ...defaultState(), diary })).toBeNull();
  return initialAppState();
}

describe("moving a logged meal entry", () => {
  it("saves only the meal, keeps the chronological slot, and reloads without a new-log event", () => {
    const state = seed();
    const next = reducer(state, move);
    expect(next.diary).toEqual([older, { ...banana, meal: "snacks" }, newer]);
    expect(readRawState()?.diary).toEqual(next.diary);
    expect(initialAppState().diary).toEqual(next.diary);
    expect(next.pendingLogMotion).toBeNull();
    expect(next.logReward).toBeNull();
    expect(next.logReward).toBeNull();
    expect(next.toast).toBeNull();
  });

  it("queues a single normal sync edit with the same entry identity, time and grams", () => {
    const state = seed();
    const next = reducer(state, move);
    const shadow = emptyShadow();
    const ctx = { lookupFor: getFoodResolver, now: timestamp + 120_000 };
    const original = observeLocal(shadow, null, state, ctx).entries.find((entry) => entry.clientEntryId === banana.id);
    const changes = observeLocal(shadow, state, next, { ...ctx, now: ctx.now + 1 });
    expect(changes.customFoods).toEqual([]);
    expect(changes.entries).toEqual([{
      ...original, meal: "snacks", editVersion: 2, updatedAt: new Date(ctx.now + 1).toISOString(),
    }]);
  });

  it("ignores the source meal, a stale source and a row that was removed", () => {
    const state = seed();
    expect(reducer(state, { ...move, meal: "breakfast" })).toBe(state);
    expect(reducer(state, { ...move, from: "lunch" })).toBe(state);
    expect(reducer(state, { ...move, date: "2026-12-10" })).toBe(state);
    expect(reducer(state, { ...move, entryId: "missing" })).toBe(state);
    saveState({ ...defaultState(), diary: [older, newer] });
    expect(reducer(state, move)).toBe(state);
    expect(readRawState()?.diary).toEqual([older, newer]);
  });

  it("retains an amount and timestamp edited by another tab during the drag", () => {
    const state = seed();
    const edited = { ...banana, grams: 120, amount: 120, addedAt: timestamp + 120_000 };
    saveState({ ...defaultState(), diary: [older, newer, edited] });
    const next = reducer(state, move);
    expect(next.diary).toEqual([older, newer, { ...edited, meal: "snacks" }]);
    expect(initialAppState().diary).toEqual(next.diary);
  });

  it("leaves the meal and the durable diary unchanged if storage refuses the edit", () => {
    const state = seed();
    const write = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("disk full"); });
    try {
      const next = reducer(state, move);
      expect(next.diary).toBe(state.diary);
      expect(next.toast).toMatchObject({ kind: "error", sticky: true });
      expect(readRawState()?.diary).toEqual(state.diary);
    } finally {
      write.mockRestore();
    }
  });
});

describe("food order within a meal", () => {
  const snack = { ...banana, meal: "snacks" } as const;
  const supplement = { ...snack, id: "dose", foodId: "supp-other" };
  const rows = [older, snack, supplement, newer];
  const ids = [older.id, snack.id, newer.id];
  const action = { type: "reorderFood", date, meal: "snacks", entryId: older.id, ids, slot: 2 } as const;
  const displayed = (s: ReturnType<typeof seed>) => orderedFoods(
    s.diary.filter((r) => r.meal === "snacks" && r.id !== supplement.id), s.foodOrders,
  ).map((r) => r.id);

  it("moves down and up across reloads without changing diary rows, supplements, rewards or timestamps", () => {
    const start = seed(rows);
    const next = reducer(start, action);
    expect(next.diary).toBe(start.diary);
    expect(readRawState()?.diary).toEqual(rows);
    expect(next.logReward).toBeNull();
    expect(displayed(initialAppState())).toEqual(["banana", "newer", "older"]);
    expect(displayed(reducer(start, action))).toEqual(displayed(next)); // StrictMode replay
    const up = reducer(next, { ...action, ids: displayed(next), slot: 0 });
    expect(displayed(up)).toEqual(ids);
    expect(displayed(initialAppState())).toEqual(ids);
    expect(up.foodOrders).toHaveLength(1);
  });

  it("keeps manual order when a food arrives from breakfast and another leaves", () => {
    const start = seed();
    const sorted = reducer(start, { ...action, ids: ["older", "newer"], slot: 1 });
    const arrived = reducer(sorted, move);
    expect(displayed(arrived)).toEqual(["newer", "banana", "older"]);
    const left = reducer(arrived, { ...move, from: "snacks", meal: "lunch", entryId: newer.id });
    expect(displayed(left)).toEqual(["older", "banana"]);
    expect(initialAppState().diary.find((r) => r.id === newer.id)).toEqual({ ...newer, meal: "lunch" });
  });

  it("ignores no-ops, invalid slots, stale membership and storage failures", () => {
    const start = seed(rows);
    for (const slot of [0, -1, 3, 1.5]) expect(reducer(start, { ...action, slot })).toBe(start);
    expect(reducer(start, { ...action, entryId: supplement.id })).toBe(start);
    const write = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("disk full"); });
    try {
      const failed = reducer(start, action);
      expect(failed.toast).toMatchObject({ kind: "error" });
      expect(displayed(failed)).toEqual(ids);
    } finally {
      write.mockRestore();
    }
    seed([older, newer]);
    expect(reducer(start, action)).toBe(start);
    expect(readRawState()?.foodOrders).toBeUndefined();
  });

  it("preserves a concurrent quantity edit and the order through an unrelated stale tab write", () => {
    const start = seed(rows);
    const tab = seed([older, { ...snack, grams: 123 }, supplement, newer]);
    const next = reducer(start, action);
    expect(next.diary.find((r) => r.id === snack.id)?.grams).toBe(123);
    const other = reducer(tab, { type: "removeEntry", entryId: supplement.id });
    expect(displayed(other)).toEqual(["banana", "newer", "older"]);
    expect(displayed(initialAppState())).toEqual(displayed(other));
  });

  it("scopes opaque references to the day and meal and handles replacement sync ids", () => {
    const order = makeFoodOrder(date, "snacks", ids.slice().reverse());
    expect(JSON.stringify(order)).not.toContain("banana");
    expect(sanitizeFoodOrders([null, { ...order, rows: [12] }, order])).toEqual([order]);
    const foods = [older, { ...snack, id: "banana~abcdefgh.1" }, newer];
    expect(orderedFoods(foods, [order])).toEqual(foods.slice().reverse());
    for (const patch of [{ date: "2026-12-10" }, { meal: "lunch" as const }]) {
      const elsewhere = foods.map((r) => ({ ...r, ...patch }));
      expect(orderedFoods(elsewhere, [order])).toEqual(elsewhere);
    }
  });
});
