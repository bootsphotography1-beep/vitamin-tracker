import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTrackingStreaks } from "../src/lib/trackingStreaks";
import { defaultState, readRawState, saveState, type DiaryEntry } from "../src/lib/storage";
import {
  AppStateProvider,
  initialAppState,
  reducer,
  useAppState,
  useDiaryRecovery,
  type AppState,
} from "../src/state/AppStateContext";

const D = "2026-11-16";
const row = (id: string, meal: DiaryEntry["meal"] = "snacks", addedAt = 1, date = D): DiaryEntry =>
  ({ id, date, foodId: "usda-173944", grams: 118, name: `Food ${id}`, meal, addedAt });
const ids = (xs: DiaryEntry[]) => xs.map((e) => e.id);

async function mount() {
  const seen: any = { state: null, dispatch: null, recovery: null };
  function Probe() {
    const { state, dispatch } = useAppState();
    seen.state = state;
    seen.dispatch = dispatch;
    seen.recovery = useDiaryRecovery();
    return null;
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => { root.render(<AppStateProvider><Probe /></AppStateProvider>); });
  return { seen, unmount: () => act(async () => root.unmount()) };
}

/** The Toast component's Undo handler, without the DOM. */
function undo(seen: any) {
  const toast = seen.state.toast;
  return toast.undoEntry
    ? seen.recovery.restoreEntry(toast.undoEntry, toast.undoCompletedDays)
    : seen.recovery.restoreEntries(toast.undoEntries, toast.undoCompletedDays);
}

describe("delete / Undo regressions", () => {
  beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear(); });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("Undo restores the day's completion (state and disk) and the streak", async () => {
    expect(saveState({ ...defaultState(), diary: [row("d", "dinner", 1)], completedDays: [D] })).toBeNull();
    const { seen, unmount } = await mount();
    const now = new Date(`${D}T12:00:00`);
    const before = getTrackingStreaks(seen.state.diary, now);
    await act(async () => { seen.dispatch({ type: "removeEntry", entryId: "d" }); });
    expect(seen.state.completedDays).toEqual([]);
    expect(readRawState()!.completedDays ?? []).toEqual([]);
    await act(async () => { undo(seen); });
    expect(seen.state.completedDays).toEqual([D]);
    expect(readRawState()!.completedDays).toEqual([D]);
    expect(getTrackingStreaks(seen.state.diary, now)).toEqual(before);
    await unmount();
  });

  it("Undo of Clear meal restores the completion too", async () => {
    expect(saveState({ ...defaultState(), diary: [row("d", "dinner", 1), row("e", "dinner", 2)], completedDays: [D] })).toBeNull();
    const { seen, unmount } = await mount();
    await act(async () => { seen.dispatch({ type: "clearMealEntries", date: D, meal: "dinner" }); });
    await act(async () => { undo(seen); });
    expect(readRawState()!.completedDays).toEqual([D]);
    expect(seen.state.completedDays).toEqual([D]);
    await unmount();
  });

  it("reducer-side Undo (undoToast) restores the completion on disk", async () => {
    expect(saveState({ ...defaultState(), diary: [row("d", "dinner", 1)], completedDays: [D] })).toBeNull();
    const { seen, unmount } = await mount();
    await act(async () => { seen.dispatch({ type: "removeEntry", entryId: "d" }); });
    await act(async () => { seen.dispatch({ type: "undoToast" }); });
    expect(readRawState()!.completedDays).toEqual([D]);
    expect(seen.state.completedDays).toEqual([D]);
    await unmount();
  });

  it("a row restored onto another day is not marked; a marked row is cleared on day change", async () => {
    expect(saveState({ ...defaultState(), diary: [row("a", "breakfast", 1)] })).toBeNull();
    const { seen, unmount } = await mount();
    await act(async () => { seen.dispatch({ type: "setDate", date: D }); });
    await act(async () => { seen.dispatch({ type: "removeEntry", entryId: "a" }); });
    await act(async () => { seen.dispatch({ type: "setDate", date: "2026-11-15" }); });
    await act(async () => { undo(seen); });
    expect(ids(readRawState()!.diary)).toEqual(["a"]);
    expect(seen.state.restoredEntryIds).toBeUndefined();

    // Same day: marked, then cleared the moment the day changes.
    await act(async () => { seen.dispatch({ type: "setDate", date: D }); });
    await act(async () => { seen.dispatch({ type: "removeEntry", entryId: "a" }); });
    await act(async () => { undo(seen); });
    expect(seen.state.restoredEntryIds).toEqual(["a"]);
    await act(async () => { seen.dispatch({ type: "setDate", date: "2026-11-15" }); });
    expect(seen.state.restoredEntryIds).toBeUndefined();
    await unmount();
  });

  it("removing a Mike-notes food leaves an unrelated lastLog card alone", () => {
    const base: AppState = {
      ...initialAppState(),
      diary: [row("x", "lunch", 1), row("y", "lunch", 2)],
      lastLog: { ids: ["x"], label: "Added to Lunch" },
    };
    const removeY = (s: AppState) =>
      reducer(reducer(s, { type: "toast", toast: { kind: "info", message: "", undoIds: ["y"] } }), { type: "undoToast" });
    const kept = removeY(base);
    expect(ids(kept.diary)).toEqual(["x"]);
    expect(kept.lastLog).toEqual(base.lastLog);
    // Removing the row the card refers to still clears it.
    const cleared = reducer(
      reducer(base, { type: "toast", toast: { kind: "info", message: "", undoIds: ["x"] } }),
      { type: "undoToast" },
    );
    expect(cleared.lastLog).toBeNull();
  });

  it("two quick deletes keep ONE Undo that restores both rows", async () => {
    expect(saveState({ ...defaultState(), diary: [row("a", "breakfast", 1), row("b", "lunch", 2), row("c", "dinner", 3)], completedDays: [D] })).toBeNull();
    const { seen, unmount } = await mount();
    await act(async () => { seen.dispatch({ type: "removeEntry", entryId: "c" }); });
    await act(async () => { seen.dispatch({ type: "removeEntry", entryId: "a" }); });
    expect(ids(readRawState()!.diary)).toEqual(["b"]);
    expect(seen.state.toast.removal.actionLabel).toBe("Undo · 2 items");
    expect(ids(seen.state.toast.undoEntries).sort()).toEqual(["a", "c"]);
    await act(async () => { undo(seen); });
    expect(ids(readRawState()!.diary).sort()).toEqual(["a", "b", "c"]);
    expect(ids(seen.state.diary).sort()).toEqual(["a", "b", "c"]);
    expect(readRawState()!.completedDays).toEqual([D]);
    expect(seen.state.toast).toBeNull();
    await unmount();
  });

  it("a new save still clears the removal Undo", async () => {
    expect(saveState({ ...defaultState(), diary: [row("a", "breakfast", 1)] })).toBeNull();
    const { seen, unmount } = await mount();
    await act(async () => { seen.dispatch({ type: "removeEntry", entryId: "a" }); });
    await act(async () => { seen.dispatch({ type: "saveEntry", entry: row("n", "lunch", 5) }); });
    expect(seen.state.toast?.undoEntry).toBeUndefined();
    expect(seen.state.toast?.undoEntries).toBeUndefined();
    await act(async () => { seen.dispatch({ type: "removeEntry", entryId: "n" }); });
    expect(seen.state.toast.undoEntry.id).toBe("n");
    await unmount();
  });
});
