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
