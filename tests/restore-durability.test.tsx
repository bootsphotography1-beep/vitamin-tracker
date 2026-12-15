import { act } from "react";
import { createRoot } from "react-dom/client";
import { FOOD_MAP } from "../src/data/foods";
import { addDraftRow, beginWalkthrough, buildFirstMealCommit, startDraft } from "../src/lib/firstMeal";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultState, loadState, readRawState, saveState, STORAGE_KEY, type DiaryEntry } from "../src/lib/storage";
import {
  AppStateProvider,
  initialAppState,
  reducer,
  useAppState,
  useDiaryRecovery,
  type AppState,
} from "../src/state/AppStateContext";
import { useFirstMeal, type FirstMealApi } from "../src/state/useFirstMeal";

function entry(id: string, addedAt = 1): DiaryEntry {
  return { id, date: "2026-11-16", foodId: "usda-173944", grams: 118, amount: 118, unit: "g", name: "Banana", meal: "snacks", addedAt };
}

describe("explicit restore: durable before publish, explicit-only marker", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    localStorage.clear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("marks restored rows transiently and clears the mark when leaving the date or view", () => {
    const state: AppState = { ...initialAppState(), selectedDate: "2026-11-16", diary: [entry("a", 5)] };
    const restored = reducer(state, { type: "restoredEntries", entries: [entry("b", 1)] });
    expect(restored.diary.map((e) => e.id)).toEqual(["b", "a"]);
    expect(restored.restoredEntryIds).toEqual(["b"]);
    expect(restored.logReward).toBeNull();
    // Repeat is idempotent and keeps the mark.
    const again = reducer(restored, { type: "restoredEntries", entries: [entry("b", 1)] });
    expect(again.diary).toHaveLength(2);
    // An ordinary diary change ends the mark.
    const removed = reducer(restored, { type: "removeEntry", entryId: "a" });
    expect(removed.restoredEntryIds).toBeUndefined();
    expect(reducer(restored, { type: "setDate", date: "2026-11-15" }).restoredEntryIds).toBeUndefined();
    expect(reducer(restored, { type: "navigate", view: "recommendations" }).restoredEntryIds).toBeUndefined();
  });

  it("marks a silent first-meal restore and the undoToast restore", () => {
    const state: AppState = { ...initialAppState(), selectedDate: "2026-11-16", diary: [] };
    const silent = reducer(state, { type: "firstMealSync", firstMeal: null, addEntries: [entry("x")], silent: true });
    expect(silent.restoredEntryIds).toEqual(["x"]);
    expect(silent.logReward).toBeNull();
    const removal = reducer({ ...initialAppState(), selectedDate: "2026-11-16", diary: [entry("y")] }, { type: "removeEntry", entryId: "y" });
    expect(reducer(removal, { type: "undoToast" }).restoredEntryIds).toEqual(["y"]);
  });

  async function mount() {
    const seen: {
      state: AppState | null;
      recovery: ReturnType<typeof useDiaryRecovery> | null;
      dispatch: ReturnType<typeof useAppState>["dispatch"] | null;
    } = { state: null, recovery: null, dispatch: null };
    function Probe() {
      const { state, dispatch } = useAppState();
      seen.state = state;
      seen.dispatch = dispatch;
      seen.recovery = useDiaryRecovery();
      return null;
    }
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () => {
      root.render(<AppStateProvider><Probe /></AppStateProvider>);
    });
    return { seen, unmount: () => act(async () => root.unmount()) };
  }

  it("writes first, then shows the row; a repeat is idempotent", async () => {
    expect(saveState({ ...defaultState(), diary: [entry("a", 5), entry("c", 3)] })).toBeNull();
    const { seen, unmount } = await mount();
    await act(async () => { seen.dispatch!({ type: "setDate", date: "2026-11-16" }); });
    await act(async () => {
      expect(seen.recovery!.restoreEntry(entry("b", 1))).toEqual({ ok: true, error: null });
    });
    // Durable already, and visible, in the same turn.
    expect(readRawState()!.diary.map((e) => e.id)).toEqual(["b", "c", "a"]);
    expect(seen.state!.diary.map((e) => e.id)).toEqual(["b", "c", "a"]);
    expect(seen.state!.restoredEntryIds).toEqual(["b"]);
    expect(seen.state!.logReward).toBeNull();
    await act(async () => { seen.recovery!.restoreEntry(entry("b", 1)); });
    expect(readRawState()!.diary.filter((e) => e.id === "b")).toHaveLength(1);
    expect(seen.state!.diary.filter((e) => e.id === "b")).toHaveLength(1);
    await unmount();
  });

  it("a second delete before any later tick can never be resurrected on disk", async () => {
    expect(saveState({ ...defaultState() })).toBeNull();
    const { seen, unmount } = await mount();
    const row = entry("r", 1);
    await act(async () => { seen.recovery!.restoreEntry(row); });
    expect(seen.state!.diary.map((e) => e.id)).toEqual(["r"]);
    await act(async () => { seen.dispatch!({ type: "removeEntry", entryId: "r" }); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
    expect(seen.state!.diary).toEqual([]);
    expect(readRawState()!.diary).toEqual([]);
    await unmount();
  });

  it("keeps a newer on-disk version of a row and mirrors that version", async () => {
    const newer = { ...entry("b", 1), grams: 250 };
    expect(saveState({ ...defaultState(), diary: [newer, entry("a", 5)] })).toBeNull();
    const { seen, unmount } = await mount();
    await act(async () => {
      seen.dispatch!({ type: "reloadDiary", diary: [entry("a", 5)] });
    });
    await act(async () => { seen.recovery!.restoreEntry(entry("b", 1)); });
    expect(readRawState()!.diary.find((e) => e.id === "b")!.grams).toBe(250);
    expect(seen.state!.diary.find((e) => e.id === "b")!.grams).toBe(250);
    await unmount();
  });

  it("a failed write changes nothing, shows no row, and stays retryable", async () => {
    expect(saveState({ ...defaultState(), diary: [entry("a", 5)] })).toBeNull();
    const { seen, unmount } = await mount();
    await act(async () => { seen.dispatch!({ type: "setDate", date: "2026-11-16" }); });
    const original = window.localStorage.setItem;
    window.localStorage.setItem = () => { throw new Error("quota"); };
    let outcome: ReturnType<typeof seen.recovery.restoreEntries> | null = null;
    await act(async () => { outcome = seen.recovery!.restoreEntries([entry("b", 1), entry("c", 2)]); });
    expect(outcome!.ok).toBe(false);
    expect(seen.state!.diary.map((e) => e.id)).toEqual(["a"]);
    expect(seen.state!.restoredEntryIds).toBeUndefined();
    window.localStorage.setItem = original;
    await act(async () => {
      expect(seen.recovery!.restoreEntries([entry("b", 1), entry("c", 2)]).ok).toBe(true);
    });
    expect(readRawState()!.diary.map((e) => e.id)).toEqual(["b", "c", "a"]);
    expect(seen.state!.diary.map((e) => e.id)).toEqual(["b", "c", "a"]);
    expect(seen.state!.restoredEntryIds).toEqual(["b", "c"]);
    expect(localStorage.getItem(STORAGE_KEY)).toContain('"c"');
    await unmount();
  });

  it("first meal: undo then restore is one durable transaction, exact rows, no reward, no second add", async () => {
    const NOW = 1_760_000_000_000;
    const food = FOOD_MAP["usda-173904"];
    let fm = startDraft(beginWalkthrough(null, NOW), { meal: "lunch", today: "2026-11-18", draftId: "d1", now: NOW });
    fm = addDraftRow(fm, {
      rowId: "r1", amount: 150, basis: { kind: "grams" }, now: NOW,
      food: { foodId: food.id, name: food.name, qualifier: food.qualifier, per100g: { ...food.per100g } },
    });
    const commit = buildFirstMealCommit({ ...defaultState(), firstMeal: fm }, { today: "2026-11-18", now: NOW });
    if (!commit.ok || commit.plan.kind !== "write") throw new Error("expected commit write");
    expect(saveState(commit.plan.next)).toBeNull();
    const removed = commit.plan.entries.map((e) => ({ ...e }));
    const ids = removed.map((e) => e.id).sort();

    const seen: { state: AppState | null; api: FirstMealApi | null; dispatch: ReturnType<typeof useAppState>["dispatch"] | null } = { state: null, api: null, dispatch: null };
    function Probe() {
      const app = useAppState();
      seen.state = app.state;
      seen.dispatch = app.dispatch;
      seen.api = useFirstMeal();
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => { root.render(<AppStateProvider><Probe /></AppStateProvider>); });
    await act(async () => { seen.dispatch!({ type: "setDate", date: removed[0].date }); });
    await act(async () => { expect(seen.api!.undo().ok).toBe(true); });
    expect(seen.state!.diary).toHaveLength(0);
    const draftId = loadState().state.firstMeal!.receipt!.draftId;
    await act(async () => { expect(seen.api!.restore(removed, draftId)).toEqual({ ok: true, error: null }); });
    expect(loadState().state.diary.map((e) => e.id).sort()).toEqual(ids);
    expect(seen.state!.diary.map((e) => e.id).sort()).toEqual(ids);
    expect(loadState().state.firstMeal!.receipt!.undone).toBeFalsy();
    expect(seen.state!.restoredEntryIds).toEqual(expect.arrayContaining(ids));
    expect(seen.state!.logReward).toBeNull();
    await act(async () => { expect(seen.api!.restore(removed, draftId).ok).toBe(true); });
    expect(loadState().state.diary).toHaveLength(ids.length);
    expect(seen.state!.diary).toHaveLength(ids.length);
    await act(async () => root.unmount());
  });
});
