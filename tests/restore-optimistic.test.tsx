import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultState, flushDurableWrites, readRawState, saveState, STORAGE_KEY, type DiaryEntry } from "../src/lib/storage";
import {
  AppStateProvider,
  initialAppState,
  reducer,
  useAppState,
  useDiaryRecovery,
  type AppState,
  type ToastState,
} from "../src/state/AppStateContext";

function entry(id: string, addedAt = 1): DiaryEntry {
  return { id, date: "2026-11-16", foodId: "usda-173944", grams: 118, name: "Banana", meal: "snacks", addedAt };
}

describe("explicit restore: marker, optimistic UI, deferred durability", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    localStorage.clear();
  });
  afterEach(() => {
    flushDurableWrites();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("marks restored rows transiently and clears the mark on the next diary change", () => {
    const state: AppState = { ...initialAppState(), diary: [entry("a", 5)] };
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
  });

  it("marks a silent first-meal restore and the undoToast restore", () => {
    const state: AppState = { ...initialAppState(), diary: [] };
    const silent = reducer(state, { type: "firstMealSync", firstMeal: null, addEntries: [entry("x")], silent: true });
    expect(silent.restoredEntryIds).toEqual(["x"]);
    expect(silent.logReward).toBeNull();
    const removal = reducer({ ...initialAppState(), diary: [entry("y")] }, { type: "removeEntry", entryId: "y" });
    expect(reducer(removal, { type: "undoToast" }).restoredEntryIds).toEqual(["y"]);
  });

  it("rollback removes only the optimistic rows and re-shows the same removal with its error", () => {
    const toast: ToastState = { kind: "info", message: "Entry removed", undoEntry: entry("r"), removal: { actionLabel: "Restore entry" } };
    const optimistic = reducer({ ...initialAppState(), diary: [entry("keep")] }, { type: "restoredEntries", entries: [entry("r")] });
    const rolled = reducer(optimistic, { type: "restoreRollback", entryIds: ["r"], toast: { ...toast, restoreError: "nope" } });
    expect(rolled.diary.map((e) => e.id)).toEqual(["keep"]);
    expect(rolled.restoredEntryIds).toBeUndefined();
    expect(rolled.toast?.undoEntry?.id).toBe("r");
    expect(rolled.toast?.restoreError).toBe("nope");
  });

  async function mount() {
    const seen: { state: AppState | null; recovery: ReturnType<typeof useDiaryRecovery> | null } = { state: null, recovery: null };
    function Probe() {
      const { state } = useAppState();
      seen.state = state;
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

  it("shows the row at once, writes after the flush, and is idempotent", async () => {
    const seed = { ...defaultState(), diary: [entry("a", 5)] };
    expect(saveState(seed)).toBeNull();
    const { seen, unmount } = await mount();
    const toast: ToastState = { kind: "info", message: "Entry removed", undoEntry: entry("b", 1) };
    await act(async () => {
      expect(seen.recovery!.restoreEntry(entry("b", 1), toast)).toEqual({ ok: true, error: null });
    });
    expect(seen.state!.diary.map((e) => e.id)).toEqual(["b", "a"]);
    expect(seen.state!.restoredEntryIds).toEqual(["b"]);
    expect(readRawState()!.diary.map((e) => e.id)).toEqual(["a"]); // not yet durable
    await act(async () => { flushDurableWrites(); });
    expect(readRawState()!.diary.map((e) => e.id)).toEqual(["b", "a"]);
    await act(async () => {
      seen.recovery!.restoreEntry(entry("b", 1), toast);
      flushDurableWrites();
    });
    expect(readRawState()!.diary.filter((e) => e.id === "b")).toHaveLength(1);
    expect(seen.state!.diary.filter((e) => e.id === "b")).toHaveLength(1);
    await unmount();
  });

  it("rolls back and keeps the removal retryable when the deferred write fails", async () => {
    expect(saveState({ ...defaultState(), diary: [entry("a", 5)] })).toBeNull();
    const { seen, unmount } = await mount();
    const toast: ToastState = { kind: "info", message: "Entry removed", undoEntry: entry("b", 1) };
    const original = window.localStorage.setItem;
    window.localStorage.setItem = () => { throw new Error("quota"); };
    await act(async () => {
      seen.recovery!.restoreEntry(entry("b", 1), toast);
    });
    expect(seen.state!.diary.map((e) => e.id)).toEqual(["b", "a"]);
    await act(async () => { flushDurableWrites(); });
    expect(seen.state!.diary.map((e) => e.id)).toEqual(["a"]);
    expect(seen.state!.toast?.undoEntry?.id).toBe("b");
    expect(seen.state!.toast?.restoreError).toBeTruthy();
    window.localStorage.setItem = original;
    // Retry succeeds with the same toast.
    await act(async () => {
      seen.recovery!.restoreEntry(entry("b", 1), seen.state!.toast!);
      flushDurableWrites();
    });
    expect(readRawState()!.diary.map((e) => e.id)).toEqual(["b", "a"]);
    expect(localStorage.getItem(STORAGE_KEY)).toContain('"b"');
    await unmount();
  });
});
