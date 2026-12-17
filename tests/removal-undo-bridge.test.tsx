import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultState, readRawState, saveState, STORAGE_KEY, type DiaryEntry } from "../src/lib/storage";
import { AppStateProvider, useAppState, type AppState } from "../src/state/AppStateContext";
import { Toast } from "../src/components/Toast";
import { RemovalUndoBridge } from "../src/components/RemovalUndoBridge";
import { UndoToastProvider } from "../src/components/motion/UndoToast";

/* Mike never confirms a delete: it deletes at once and shows the shared Undo
 * toast. These tests drive the REAL reducer/provider and the real toast. */

const D = "2026-11-16";
const row = (id: string, meal: DiaryEntry["meal"] = "snacks", addedAt = 1): DiaryEntry =>
  ({ id, date: D, foodId: "usda-173944", grams: 118, amount: 118, unit: "g", name: `Food ${id}`, meal, addedAt });
const ids = (diary: DiaryEntry[]) => diary.map((e) => e.id).sort();

type Dispatch = ReturnType<typeof useAppState>["dispatch"];
const seen: { state: AppState | null; dispatch: Dispatch | null } = { state: null, dispatch: null };
let root: Root | null = null;
let host: HTMLElement | null = null;

async function mount() {
  function Probe() {
    const { state, dispatch } = useAppState();
    seen.state = state;
    seen.dispatch = dispatch;
    return null;
  }
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <AppStateProvider>
        <UndoToastProvider>
          <Probe />
          <Toast />
          <RemovalUndoBridge />
        </UndoToastProvider>
      </AppStateProvider>,
    );
  });
}

const remove = (entryId: string) => act(async () => { seen.dispatch!({ type: "removeEntry", entryId }); });
const toastEl = () => document.querySelector<HTMLElement>('[data-testid="undo-toast"]');
const toasts = () => document.querySelectorAll('[data-testid="undo-toast"]');
const undoButton = () => document.querySelector<HTMLButtonElement>('[data-testid="undo-toast-action"]');
const advance = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });

describe("RemovalUndoBridge", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    localStorage.clear();
  });
  afterEach(async () => {
    await act(async () => { root?.unmount(); });
    host?.remove();
    root = null;
    host = null;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("deleting shows 'Entry deleted' with Undo, and the legacy toast is gone", async () => {
    expect(saveState({ ...defaultState(), diary: [row("a"), row("b", "snacks", 2)] })).toBeNull();
    await mount();
    await remove("a");
    expect(ids(seen.state!.diary)).toEqual(["b"]);
    expect(toasts()).toHaveLength(1);
    expect(toastEl()!.textContent).toContain("Entry deleted");
    expect(undoButton()!.textContent).toContain("Undo");
    expect(document.querySelector(".toast-removal")).toBeNull();
    expect(document.body.textContent).not.toContain("Entry removed");
    expect(document.body.textContent).not.toContain("Restore entry");
  });

  it("Undo restores the exact row and the day's completion", async () => {
    expect(saveState({ ...defaultState(), diary: [row("d", "dinner")], completedDays: [D] })).toBeNull();
    await mount();
    await remove("d");
    expect(seen.state!.completedDays).toEqual([]);
    await act(async () => { undoButton()!.click(); });
    expect(seen.state!.diary).toEqual([row("d", "dinner")]);
    expect(seen.state!.completedDays).toEqual([D]);
    expect(readRawState()!.completedDays).toEqual([D]);
    expect(seen.state!.toast).toBeNull();
  });

  it("times out after 5 s and the app state no longer holds the removal", async () => {
    expect(saveState({ ...defaultState(), diary: [row("a"), row("b", "snacks", 2)] })).toBeNull();
    await mount();
    await remove("a");
    await advance(4900);
    expect(toastEl()!.getAttribute("data-state")).toBe("open");
    expect(seen.state!.toast?.undoEntry).toBeTruthy();
    // Undo is still available right up to the moment it starts leaving.
    expect(undoButton()).not.toBeNull();
    await advance(200);
    expect(toastEl()?.getAttribute("data-state") ?? "gone").not.toBe("open");
    expect(seen.state!.toast).toBeNull();
    await advance(1000);
    expect(toasts()).toHaveLength(0);

    // The next delete starts a fresh single-entry toast, not an accumulated one.
    await remove("b");
    expect(toastEl()!.textContent).toContain("Entry deleted");
    expect(seen.state!.toast?.undoEntries).toBeUndefined();
  });

  it("two quick deletes replace the first toast and one Undo restores both", async () => {
    expect(saveState({ ...defaultState(), diary: [row("a"), row("b", "snacks", 2), row("c", "snacks", 3)] })).toBeNull();
    await mount();
    await remove("a");
    await advance(1000);
    await remove("b");
    await advance(1000);
    const open = [...toasts()].filter((el) => el.getAttribute("data-state") !== "closing");
    expect(open).toHaveLength(1);
    expect(open[0].textContent).toContain("2 entries deleted");
    expect(open[0].textContent).not.toMatch(/\.$/);
    await act(async () => { undoButton()!.click(); });
    expect(ids(seen.state!.diary)).toEqual(["a", "b", "c"]);
    expect(ids(readRawState()!.diary)).toEqual(["a", "b", "c"]);
  });

  it("a failed restore shows an error instead of failing silently", async () => {
    expect(saveState({ ...defaultState(), diary: [row("a"), row("b", "snacks", 2)] })).toBeNull();
    await mount();
    await remove("a");
    localStorage.removeItem(STORAGE_KEY); // the durable write can no longer be read back
    await act(async () => { undoButton()!.click(); });
    expect(ids(seen.state!.diary)).toEqual(["b"]);
    expect(seen.state!.toast?.kind).toBe("error");
    expect(seen.state!.toast?.message).toMatch(/couldn't be restored/i);
    expect(document.querySelector(".toast-error")?.textContent).toMatch(/couldn't be restored/i);
  });

  it("a cleared meal reads as a sentence-case count", async () => {
    expect(saveState({ ...defaultState(), diary: [row("a", "lunch"), row("b", "lunch", 2), row("c", "lunch", 3)] })).toBeNull();
    await mount();
    await act(async () => { seen.dispatch!({ type: "clearMealEntries", date: D, meal: "lunch" }); });
    expect(toastEl()!.textContent).toContain("3 entries deleted");
    await act(async () => { undoButton()!.click(); });
    expect(ids(seen.state!.diary)).toEqual(["a", "b", "c"]);
  });

  it("adding a food shows no toast", async () => {
    expect(saveState({ ...defaultState(), diary: [] })).toBeNull();
    await mount();
    await act(async () => { seen.dispatch!({ type: "saveEntry", entry: row("new") }); });
    expect(toasts()).toHaveLength(0);
    expect(document.querySelector(".toast")).toBeNull();
  });
});
