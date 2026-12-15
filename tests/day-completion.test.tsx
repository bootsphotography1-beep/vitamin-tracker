import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DayCompletion } from "../src/components/DayCompletion";
import { todayKey } from "../src/lib/dates";
import { NUTRIENT_MAP } from "../src/data/nutrients";
import { defaultState, loadState, readRawState, saveState, STORAGE_KEY, type DiaryEntry } from "../src/lib/storage";
import { AppStateProvider, initialAppState, reducer, useAppState, useDayCompletion, type AppState } from "../src/state/AppStateContext";

function entry(date: string, meal: DiaryEntry["meal"] = "dinner", id = meal as string): DiaryEntry {
  return { id, date, foodId: "usda-173944", grams: 118, amount: 118, unit: "g", name: "Banana", meal, addedAt: 1 };
}

describe("durable day completion", () => {
  beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("keeps the legacy serialized shape when there are no completions", () => {
    const legacy = defaultState();
    expect(saveState({ ...legacy, completedDays: [] })).toBeNull();
    // Every data field is exactly the legacy one and no completedDays field is
    // written; the only addition is the optional W-02 revision number.
    const { rev, ...stored } = readRawState()!;
    expect(stored).toEqual(legacy);
    expect("completedDays" in stored).toBe(false);
    expect(Number.isInteger(rev) && rev! > 0).toBe(true);
    expect(loadState()).toEqual({ state: legacy, error: null });
  });

  it("keeps only unique real calendar dates with dinner when reading or writing", () => {
    const diary = [
      entry("2024-02-29"),
      entry("2025-02-29", "dinner", "malformed"),
      entry("2026-11-24", "lunch"),
      entry("2026-11-23", "dinner", "dinner-2"),
    ];
    const raw = {
      ...defaultState(),
      diary,
      completedDays: ["2026-11-23", "2024-02-29", "2024-02-29", 12, {}, "2025-02-29", "2026-11-24", "2026-11-20"],
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(raw));
    const loaded = loadState().state;
    expect(loaded.completedDays).toEqual(["2024-02-29", "2026-11-23"]);
    expect(loaded.diary).toEqual(diary);
    expect(saveState({ ...loaded, completedDays: [...loaded.completedDays!, "2026-11-24"] })).toBeNull();
    expect(readRawState()?.completedDays).toEqual(["2024-02-29", "2026-11-23"]);
  });

  it("keeps a completion while another dinner row remains and clears it with the last row", () => {
    const date = todayKey();
    const diary = [entry(date), entry(date, "dinner", "dinner-2"), entry(date, "snacks")];
    saveState({ ...defaultState(), diary, completedDays: [date] });
    let state = initialAppState();
    expect(state.dayRewardDate).toBeNull();
    state = reducer(state, { type: "removeEntry", entryId: "dinner" });
    expect(state.completedDays).toEqual([date]);
    state = reducer(state, { type: "removeEntry", entryId: "dinner-2" });
    expect(state.completedDays).toEqual([]);
    expect(readRawState()?.completedDays).toBeUndefined();
    expect(state.diary.map(({ meal }) => meal)).toEqual(["snacks"]);
    // One Undo restores both quick deletes, and the day is complete again.
    state = reducer(state, { type: "undoToast" });
    expect(state.diary.filter(({ meal }) => meal === "dinner")).toHaveLength(2);
    expect(state.completedDays).toEqual([date]);
    expect(readRawState()?.completedDays).toEqual([date]);
  });

  it("scopes saves to the selected day, writes once and surfaces a failure without a reward", async () => {
    const date = todayKey();
    saveState({ ...defaultState(), diary: [entry(date), entry("2024-02-29", "dinner", "other")] });
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    let state!: AppState;
    let setComplete!: ReturnType<typeof useDayCompletion>;
    function Harness() {
      state = useAppState().state;
      setComplete = useDayCompletion();
      return null;
    }
    await act(async () => root.render(<AppStateProvider><Harness /></AppStateProvider>));
    try {
      const write = vi.spyOn(window.localStorage, "setItem");
      await act(async () => setComplete("2024-02-29", true));
      expect(write).not.toHaveBeenCalled();
      write.mockImplementationOnce(() => { throw new Error("Storage full"); });
      await act(async () => setComplete(date, true));
      expect(state.dayCompletionError?.message).toMatch(/Try again/);
      expect(state.dayRewardDate).toBeNull();
      expect(loadState().state.completedDays).toBeUndefined();

      await act(async () => {
        setComplete(date, true);
        setComplete(date, true);
      });
      expect(write).toHaveBeenCalledTimes(2);
      expect(state.dayCompletionError).toBeNull();
      expect(state.dayRewardDate).toBe(date);
      expect(initialAppState().completedDays).toEqual([date]);
      expect(initialAppState().dayRewardDate).toBeNull();

      await act(async () => setComplete(date, false));
      expect(write).toHaveBeenCalledTimes(3);
      expect(state.completedDays).toEqual([]);
      expect(state.dayRewardDate).toBeNull();
      expect(readRawState()?.completedDays).toBeUndefined();
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it("renders the prompt only for a dinner entry and keeps a cold completion compact", async () => {
    const date = todayKey();
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const energy = { ...NUTRIENT_MAP.energy, sum: null, complete: false };
    const draw = (entries: DiaryEntry[]) => root.render(
      <AppStateProvider><DayCompletion entries={entries} energy={energy} /></AppStateProvider>,
    );
    try {
      saveState({ ...defaultState(), diary: [entry(date)], completedDays: [date] });
      await act(async () => draw([entry(date, "snacks")]));
      expect(host.querySelector(".day-completion")).toBeNull();
      await act(async () => draw([entry(date)]));
      expect(host.querySelector("h2")?.textContent).toBe("Day complete");
      expect(host.querySelector("button")?.textContent).toBe("Reopen day");
      expect(document.body.querySelector("dialog.day-reward")).toBeNull();
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
