import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultState,
  mergeById,
  readRawState,
  readStamp,
  saveState,
  STORAGE_KEY,
  type CustomFood,
  type DiaryEntry,
} from "../src/lib/storage";
import {
  AppStateProvider,
  initialAppState,
  reducer,
  useAppState,
  useDiaryRecovery,
  type AppState,
} from "../src/state/AppStateContext";
import { Toast } from "../src/components/Toast";

/* W-02 · multi-tab diary safety.
 *
 *  A "tab" here is one AppState (its own memory, its own stamp of what it last
 *  read) over the ONE shared localStorage, exactly what two browser tabs are.
 *  The reducers do the writing, so these are the real save paths. */

const DAY = "2026-11-16";

function entry(id: string, addedAt = 1, grams = 100): DiaryEntry {
  return { id, date: DAY, foodId: "usda-173944", grams, name: `Food ${id}`, meal: "snacks", addedAt };
}

function food(id: string): CustomFood {
  return { id, name: `Custom ${id}`, servingGrams: 50, servingLabel: "1 piece", perServing: { energy: 100 }, createdAt: 1 };
}

const ids = (diary: DiaryEntry[]) => diary.map((e) => e.id).sort();
const onDisk = () => ids(readRawState()!.diary);

/** A tab that opened the page: it reads the disk once. */
function openTab(): AppState {
  return { ...initialAppState(), selectedDate: DAY };
}

function seed(diary: DiaryEntry[]) {
  expect(saveState({ ...defaultState(), diary })).toBeNull();
}

beforeEach(() => {
  localStorage.clear();
});

describe("mergeById", () => {
  const row = (id: string, v = 0) => ({ id, v });
  it("keeps adds and edits from both sides and applies untouched deletes", () => {
    const base = [row("a"), row("b"), row("c")];
    const local = [row("a", 1), row("b"), row("c"), row("l")]; // edit a, add l
    const remote = [row("a"), row("b", 2), row("r")]; // edit b, delete c, add r
    expect(mergeById(base, local, remote).map((x) => `${x.id}${x.v}`)).toEqual(["a1", "b2", "l0", "r0"]);
  });

  it("an edit that meets a delete keeps the food, on either side", () => {
    const base = [row("a"), row("b")];
    // local edited a, remote deleted a → kept; remote edited b, local deleted b → kept
    expect(mergeById(base, [row("a", 1)], [row("b", 2)]).map((x) => `${x.id}${x.v}`)).toEqual(["a1", "b2"]);
  });

  it("a delete on both sides stays deleted and the same id added twice is one row", () => {
    expect(mergeById([row("a")], [], [])).toEqual([]);
    expect(mergeById([], [row("n", 1)], [row("n", 2)])).toEqual([row("n", 1)]);
  });
});

describe("two tabs: the stale-write guard", () => {
  it("a stale tab's add never drops the other tab's add", () => {
    seed([entry("seed", 1)]);
    const a = openTab();
    const b = openTab();
    const a2 = reducer(a, { type: "saveEntry", entry: entry("from-a", 2) });
    expect(onDisk()).toEqual(["from-a", "seed"]);
    // B never saw from-a. Its own save must carry it.
    const b2 = reducer(b, { type: "saveEntry", entry: entry("from-b", 3) });
    expect(onDisk()).toEqual(["from-a", "from-b", "seed"]);
    expect(ids(b2.diary)).toEqual(["from-a", "from-b", "seed"]);
    expect(b2.tabNotice).toBeTruthy();
    // A's memory is behind until it hears about it; its next save keeps B's row too.
    const a3 = reducer(a2, { type: "saveEntry", entry: entry("from-a-2", 4) });
    expect(onDisk()).toEqual(["from-a", "from-a-2", "from-b", "seed"]);
    expect(ids(a3.diary)).toEqual(["from-a", "from-a-2", "from-b", "seed"]);
  });

  it("keeps the other tab's edit, delete and this tab's own change together", () => {
    seed([entry("keep", 1), entry("edit-me", 2, 100), entry("gone", 3), entry("mine", 4, 100)]);
    const a = openTab();
    const b = openTab();
    let aa = reducer(a, { type: "saveEntry", entry: entry("edit-me", 2, 250) });
    aa = reducer(aa, { type: "removeEntry", entryId: "gone" });
    expect(onDisk()).toEqual(["edit-me", "keep", "mine"]);
    const bb = reducer(b, { type: "saveEntry", entry: entry("mine", 4, 175) });
    const disk = readRawState()!.diary;
    expect(disk.find((e) => e.id === "edit-me")!.grams).toBe(250); // A's edit
    expect(disk.find((e) => e.id === "mine")!.grams).toBe(175); // B's own edit
    expect(disk.some((e) => e.id === "gone")).toBe(false); // A's delete is not resurrected
    expect(ids(bb.diary)).toEqual(["edit-me", "keep", "mine"]);
  });

  it("this tab's delete is not undone by the other tab's unrelated write", () => {
    seed([entry("x", 1), entry("y", 2)]);
    const a = openTab();
    const b = openTab();
    reducer(a, { type: "saveEntry", entry: entry("z", 3) });
    const bb = reducer(b, { type: "removeEntry", entryId: "x" });
    expect(onDisk()).toEqual(["y", "z"]);
    expect(ids(bb.diary)).toEqual(["y", "z"]);
  });

  it("an edit meeting a delete keeps the food (never drops it)", () => {
    seed([entry("x", 1, 100)]);
    const a = openTab();
    const b = openTab();
    reducer(a, { type: "saveEntry", entry: entry("x", 1, 300) });
    const bb = reducer(b, { type: "removeEntry", entryId: "x" });
    expect(readRawState()!.diary.map((e) => e.grams)).toEqual([300]);
    expect(bb.diary.map((e) => e.grams)).toEqual([300]);
  });

  it("merges custom foods and unfinished logs by id too", () => {
    seed([entry("a", 1)]);
    const a = openTab();
    const b = openTab();
    reducer(a, { type: "saveCustomFood", food: food("from-a") });
    const draft = {
      id: "draft-a", step: "search", query: "oat", tab: "all", food: null, amount: "", mode: "grams",
      servingLabel: "", servingGrams: 0, meal: "snacks", date: DAY, quickLog: false, updatedAt: 5,
    } as const;
    reducer(a, { type: "checkpointFoodLogDraft", draft: { ...draft } });
    const bb = reducer(b, { type: "saveCustomFood", food: food("from-b") });
    expect(readRawState()!.customFoods.map((c) => c.id).sort()).toEqual(["from-a", "from-b"]);
    expect(bb.customFoods.map((c) => c.id).sort()).toEqual(["from-a", "from-b"]);
    expect(readRawState()!.foodLogDrafts?.map((d) => d.id)).toEqual(["draft-a"]);
    expect(bb.foodLogDrafts.map((d) => d.id)).toEqual(["draft-a"]);
  });

  it("a draft being typed in this tab survives a stale save and the other tab's work", () => {
    seed([entry("a", 1)]);
    const a = openTab();
    const b = openTab();
    const draft = {
      id: "mine", step: "search", query: "rice", tab: "all", food: null, amount: "", mode: "grams",
      servingLabel: "", servingGrams: 0, meal: "snacks", date: DAY, quickLog: false, updatedAt: 5,
    } as const;
    const bb = reducer(b, { type: "checkpointFoodLogDraft", draft: { ...draft } });
    reducer(a, { type: "saveEntry", entry: entry("from-a", 2) });
    const bc = reducer(bb, { type: "checkpointFoodLogDraft", draft: { ...draft, query: "rice and" } });
    expect(bc.foodLogDrafts.map((d) => d.query)).toEqual(["rice and"]);
    expect(onDisk()).toEqual(["a", "from-a"]);
  });

  it("a single tab never sees a notice or a merge", () => {
    seed([entry("a", 1)]);
    let t = openTab();
    for (const id of ["b", "c", "d"]) t = reducer(t, { type: "saveEntry", entry: entry(id, 5) });
    t = reducer(t, { type: "removeEntry", entryId: "b" });
    expect(t.tabNotice).toBeFalsy();
    expect(ids(t.diary)).toEqual(["a", "c", "d"]);
    expect(t.diskRev).toBe(readStamp());
  });

  it("handles a legacy payload that carries no stamp, and a writer that never stamps", () => {
    // A payload as it was written before W-02: the exact old shape.
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      version: 1, diary: [entry("old", 1)], customFoods: [], preferences: { diet: "none", exclusions: [] },
      demo: false, savedPortions: [],
    }));
    const a = openTab();
    expect(ids(a.diary)).toEqual(["old"]);
    // An older build in another tab rewrites the blob by hand.
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      version: 1, diary: [entry("old", 1), entry("legacy-add", 2)], customFoods: [], preferences: { diet: "none", exclusions: [] },
      demo: false, savedPortions: [],
    }));
    const a2 = reducer(a, { type: "saveEntry", entry: entry("new", 3) });
    expect(onDisk()).toEqual(["legacy-add", "new", "old"]);
    expect(ids(a2.diary)).toEqual(["legacy-add", "new", "old"]);
    // The payload keeps the pre-W-02 fields and gains only the revision number.
    expect(Object.keys(readRawState()!).sort()).toEqual(["customFoods", "demo", "diary", "preferences", "rev", "savedPortions", "version"]);
  });

  it("stamps a revision number in the blob that only moves forward, in ONE write per save", () => {
    seed([entry("a", 1)]);
    const first = readRawState()!.rev!;
    expect(first).toBeGreaterThan(0);
    let t = openTab();
    expect(t.diskRev).toMatch(new RegExp(`^r${first}:`));
    const writes: string[] = [];
    const original = window.localStorage.setItem.bind(window.localStorage);
    window.localStorage.setItem = (k: string, v: string) => { writes.push(k); original(k, v); };
    t = reducer(t, { type: "saveEntry", entry: entry("b", 2) });
    window.localStorage.setItem = original;
    expect(writes).toEqual([STORAGE_KEY]);
    expect(readRawState()!.rev).toBe(first + 1);
    expect(t.diskRev).toMatch(new RegExp(`^r${first + 1}:`));
    expect(readStamp()).toBe(t.diskRev);
    // The other tab's write moves it again; a stale tab's write lands past both.
    const other = openTab();
    reducer(other, { type: "saveEntry", entry: entry("c", 3) });
    expect(readRawState()!.rev).toBe(first + 2);
    reducer(t, { type: "saveEntry", entry: entry("d", 4) });
    expect(readRawState()!.rev).toBe(first + 3);
  });

  it("a legacy payload (no revision) reads as unstamped and the first save stamps it", () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      version: 1, diary: [entry("old", 1)], customFoods: [], preferences: { diet: "none", exclusions: [] },
      demo: false, savedPortions: [],
    }));
    expect(readStamp()).toMatch(/^legacy:/);
    const t = reducer(openTab(), { type: "saveEntry", entry: entry("new", 2) });
    expect(readRawState()!.rev).toBe(1);
    expect(t.diskRev).toMatch(/^r1:/);
  });

  it("a writer that rewrites the blob but keeps the revision it read is still seen", () => {
    seed([entry("a", 1)]);
    const tab = openTab();
    const rev = readRawState()!.rev!;
    // An older build: spreads the payload it read, adds a row, keeps `rev` as it was.
    const blob = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
    blob.diary.push(entry("kept-rev", 2));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(blob));
    expect(readRawState()!.rev).toBe(rev);
    expect(readStamp()).not.toBe(tab.diskRev);
    // A stale save merges it instead of dropping it ...
    const saved = reducer(tab, { type: "saveEntry", entry: entry("mine", 3) });
    expect(onDisk()).toEqual(["a", "kept-rev", "mine"]);
    expect(ids(saved.diary)).toEqual(["a", "kept-rev", "mine"]);
    expect(saved.tabNotice).toBeTruthy();
    // ... and the revision number still moves forward.
    expect(readRawState()!.rev).toBe(rev + 1);
  });

  it("the storage event adopts a same-revision rewrite", () => {
    seed([entry("a", 1)]);
    const tab = openTab();
    const blob = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
    blob.diary.push(entry("kept-rev", 2));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(blob));
    const raw = readRawState()!;
    const next = reducer(tab, { type: "reloadDiary", diary: raw.diary, external: { state: raw, rev: readStamp() } });
    expect(ids(next.diary)).toEqual(["a", "kept-rev"]);
    expect(next.tabNotice).toBeTruthy();
  });

  it("a hand-built state (never read from disk) saves exactly as before", () => {
    seed([entry("a", 1)]);
    const bare = { ...initialAppState(), diskRev: undefined, diary: [] } as AppState;
    const next = reducer(bare, { type: "saveEntry", entry: entry("b", 2) });
    expect(onDisk()).toEqual(["b"]);
    expect(next.tabNotice).toBeFalsy();
  });

  it("a failed write changes nothing and merges nothing", () => {
    seed([entry("a", 1)]);
    const a = openTab();
    const b = openTab();
    reducer(a, { type: "saveEntry", entry: entry("from-a", 2) });
    const original = window.localStorage.setItem;
    window.localStorage.setItem = () => { throw new Error("quota"); };
    const bb = reducer(b, { type: "saveEntry", entry: entry("from-b", 3) });
    window.localStorage.setItem = original;
    expect(bb.diary.map((e) => e.id)).toEqual(["a"]);
    expect(bb.toast?.kind).toBe("error");
    expect(onDisk()).toEqual(["a", "from-a"]);
  });
});

describe("two tabs: the storage event", () => {
  it("reloadDiary with an external payload adopts the other tab and keeps the toast", () => {
    seed([entry("a", 1)]);
    const a = openTab();
    const b = openTab();
    const removed = reducer(b, { type: "removeEntry", entryId: "a" });
    expect(removed.toast?.undoEntry?.id).toBe("a");
    reducer(a, { type: "saveEntry", entry: entry("from-a", 2) });
    const raw = readRawState()!;
    const next = reducer(removed, { type: "reloadDiary", diary: raw.diary, external: { state: raw, rev: readStamp() } });
    expect(ids(next.diary)).toEqual(["from-a"]);
    expect(next.tabNotice).toBeTruthy();
    expect(next.toast).toBe(removed.toast); // the pending Undo is untouched
    expect(next.diskRev).toBe(readStamp());
  });

  it("an event for a blob this tab already holds changes nothing", () => {
    seed([entry("a", 1)]);
    const a = openTab();
    const raw = readRawState()!;
    expect(reducer(a, { type: "reloadDiary", diary: raw.diary, external: { state: raw, rev: readStamp() } })).toBe(a);
  });

  it("a plain reloadDiary (no external payload) still only replaces the diary", () => {
    seed([entry("a", 1)]);
    const a = openTab();
    const next = reducer(a, { type: "reloadDiary", diary: [entry("z", 9)] });
    expect(ids(next.diary)).toEqual(["z"]);
    expect(next.tabNotice).toBeFalsy();
    expect(next.diskRev).toBe(a.diskRev);
  });
});

describe("a mounted tab listening for the storage event", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function mount() {
    const seen: { state: AppState | null; dispatch: ReturnType<typeof useAppState>["dispatch"] | null; recovery: ReturnType<typeof useDiaryRecovery> | null } =
      { state: null, dispatch: null, recovery: null };
    function Probe() {
      const { state, dispatch } = useAppState();
      seen.state = state;
      seen.dispatch = dispatch;
      seen.recovery = useDiaryRecovery();
      return <Toast />;
    }
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<AppStateProvider><Probe /></AppStateProvider>);
    });
    return { seen, host, unmount: () => act(async () => { root.unmount(); host.remove(); }) };
  }

  const fire = (key: string | null = STORAGE_KEY) =>
    act(async () => { window.dispatchEvent(new StorageEvent("storage", { key, storageArea: window.localStorage })); });
  const notice = () => document.querySelector('[data-testid="tab-change-notice"]') as HTMLElement;

  it("shows 'Changed in another tab', adopts the diary and leaves a pending Undo alone", async () => {
    seed([entry("a", 1), entry("b", 2)]);
    const { seen, unmount } = await mount();
    await act(async () => { seen.dispatch!({ type: "removeEntry", entryId: "a" }); });
    expect(document.querySelector('[data-testid="toast-restore"]')).not.toBeNull();
    expect(notice().textContent).toBe("");

    // Another tab (its own memory over the same storage) logs a food.
    const other = openTab();
    reducer(other, { type: "saveEntry", entry: entry("from-other", 3) });
    await fire();

    expect(ids(seen.state!.diary)).toEqual(["b", "from-other"]);
    expect(notice().textContent).toBe("Changed in another tab");
    expect(notice().getAttribute("role")).toBe("status");
    expect(getComputedStyle(notice()).pointerEvents).toBe("none");
    // The removal's Undo is still there, and it still works afterwards.
    const undo = document.querySelector('[data-testid="toast-restore"]') as HTMLButtonElement;
    expect(undo).not.toBeNull();
    await act(async () => { undo.click(); });
    expect(ids(seen.state!.diary)).toEqual(["a", "b", "from-other"]);
    expect(onDisk()).toEqual(["a", "b", "from-other"]);
    await unmount();
  });

  it("ignores other keys, an echo of its own write and an emptied key", async () => {
    seed([entry("a", 1)]);
    const { seen, unmount } = await mount();
    const before = seen.state!;
    await fire("something-else");
    await fire();
    expect(seen.state).toBe(before);
    localStorage.removeItem(STORAGE_KEY);
    await fire();
    expect(ids(seen.state!.diary)).toEqual(["a"]);
    expect(notice().textContent).toBe("");
    await unmount();
  });

  it("the notice clears itself after a few seconds", async () => {
    vi.useFakeTimers();
    seed([entry("a", 1)]);
    const { unmount } = await mount();
    reducer(openTab(), { type: "saveEntry", entry: entry("b", 2) });
    await fire();
    expect(notice().textContent).toBe("Changed in another tab");
    await act(async () => { vi.advanceTimersByTime(6100); });
    expect(notice().textContent).toBe("");
    await unmount();
  });

  it("an existing transaction writer keeps the other tab's row", async () => {
    seed([entry("a", 1)]);
    const { seen, unmount } = await mount();
    reducer(openTab(), { type: "saveEntry", entry: entry("from-other", 3) });
    // No storage event delivered yet: the restore still reads the disk first.
    await act(async () => { seen.recovery!.restoreEntry(entry("back", 2)); });
    expect(onDisk()).toEqual(["a", "back", "from-other"]);
    await act(async () => { seen.dispatch!({ type: "saveEntry", entry: entry("mine", 5) }); });
    expect(onDisk()).toEqual(["a", "back", "from-other", "mine"]);
    expect(ids(seen.state!.diary)).toEqual(["a", "back", "from-other", "mine"]);
    await unmount();
  });
});
