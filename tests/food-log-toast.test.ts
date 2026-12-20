import { beforeEach, describe, expect, it } from "vitest";
import type { DiaryEntry } from "../src/lib/storage";
import { initialAppState, reducer } from "../src/state/AppStateContext";

const OATS = "usda-173904";
const BANANA = "usda-173944";

function entry(over: Partial<DiaryEntry> & { id: string }): DiaryEntry {
  return {
    date: "2026-12-20",
    foodId: OATS,
    grams: 40,
    amount: 40,
    unit: "g",
    name: "Rolled oats, dry",
    meal: "breakfast",
    addedAt: 1,
    ...over,
  };
}

beforeEach(() => {
  window.localStorage.clear();
});

describe("saveEntries chat confirmation: plain success, no Undo toast", () => {
  it("shows a chatOnly success toast without undoIds when logging a recipe from Mike chat", () => {
    const state = { ...initialAppState(), mikeChatOpen: true };
    const next = reducer(state, {
      type: "saveEntries",
      entries: [entry({ id: "r1" }), entry({ id: "r2", foodId: BANANA, name: "Banana", grams: 118 })],
      chatConfirmation: "Logged oat bowl to breakfast",
    });
    expect(next.toast).toMatchObject({
      kind: "success",
      message: "Logged oat bowl to breakfast",
      chatOnly: true,
    });
    expect(next.toast?.undoIds).toBeUndefined();
    expect(next.toast?.undoEntry).toBeUndefined();
    expect(next.toast?.undoEntries).toBeUndefined();
    expect(next.toast?.removal).toBeUndefined();
  });

  it("shows no toast when the chat is closed, even with a chatConfirmation message", () => {
    const state = { ...initialAppState(), mikeChatOpen: false };
    const next = reducer(state, {
      type: "saveEntries",
      entries: [entry({ id: "r1" })],
      chatConfirmation: "Logged oat bowl to breakfast",
    });
    expect(next.toast).toBeNull();
  });

  it("shows no toast when the batch lands on Today (land: true)", () => {
    const state = { ...initialAppState(), mikeChatOpen: true };
    const next = reducer(state, {
      type: "saveEntries",
      entries: [entry({ id: "r1" })],
      chatConfirmation: "Logged oat bowl to breakfast",
      land: true,
    });
    expect(next.toast).toBeNull();
  });

  it("shows no toast when every row is an edit of an existing entry (nothing created)", () => {
    const existing = entry({ id: "r1" });
    const state = { ...initialAppState(), mikeChatOpen: true, diary: [existing] };
    const next = reducer(state, {
      type: "saveEntries",
      entries: [{ ...existing, grams: 80 }],
      chatConfirmation: "Logged oat bowl to breakfast",
    });
    expect(next.toast).toBeNull();
  });
});

describe("saveEntries duplicate id guard", () => {
  it("keeps only the last edit when the same id appears twice in one batch", () => {
    const state = initialAppState();
    const first = entry({ id: "dup", grams: 40, addedAt: 1 });
    const last = entry({ id: "dup", grams: 80, addedAt: 2 });
    const next = reducer(state, {
      type: "saveEntries",
      entries: [first, last],
    });
    const rows = next.diary.filter((e) => e.id === "dup");
    expect(rows).toHaveLength(1);
    expect(rows[0].grams).toBe(80);
    expect(rows[0].addedAt).toBe(2);
  });

  it("does not double-count nutrients: one row per id in the persisted diary", () => {
    const state = initialAppState();
    const next = reducer(state, {
      type: "saveEntries",
      entries: [
        entry({ id: "dup", grams: 40, addedAt: 1 }),
        entry({ id: "dup", grams: 40, addedAt: 2 }),
        entry({ id: "dup", grams: 40, addedAt: 3 }),
      ],
    });
    expect(next.diary).toHaveLength(1);
    expect(next.logReward?.entryIds).toEqual(["dup"]);
  });

  it("keeps distinct rows that share the same food (different ids)", () => {
    const state = initialAppState();
    const next = reducer(state, {
      type: "saveEntries",
      entries: [
        entry({ id: "a", foodId: OATS, grams: 40, addedAt: 1 }),
        entry({ id: "b", foodId: OATS, grams: 40, addedAt: 2 }),
      ],
    });
    expect(next.diary).toHaveLength(2);
    expect(next.diary.map((e) => e.id).sort()).toEqual(["a", "b"]);
    expect(next.logReward?.entryIds).toHaveLength(2);
  });

  it("deduplicates against rows already in the diary (edit, not duplicate)", () => {
    const existing = entry({ id: "dup", grams: 40 });
    const state = { ...initialAppState(), diary: [existing] };
    const next = reducer(state, {
      type: "saveEntries",
      entries: [
        entry({ id: "dup", grams: 60, addedAt: 2 }),
        entry({ id: "dup", grams: 80, addedAt: 3 }),
      ],
    });
    expect(next.diary).toHaveLength(1);
    expect(next.diary[0].grams).toBe(80);
    // An edit raises no new-save reward.
    expect(next.logReward).toBeNull();
  });
});

describe("preserved behaviour", () => {
  it("removal Undo still restores a deleted entry", () => {
    const removed = entry({ id: "gone" });
    const state = { ...initialAppState(), diary: [removed] };
    const deletion = reducer(state, { type: "removeEntry", entryId: "gone" });
    expect(deletion.diary).toEqual([]);
    expect(deletion.toast?.undoEntry?.id).toBe("gone");
    expect(deletion.toast?.removal?.actionLabel).toBe("Restore entry");
    const restored = reducer(deletion, { type: "undoToast" });
    expect(restored.diary.map((e) => e.id)).toEqual(["gone"]);
  });

  it("a failed save keeps the diary untouched and shows a sticky error, not a success toast", () => {
    const state = { ...initialAppState(), mikeChatOpen: true };
    const original = window.localStorage.setItem;
    window.localStorage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    try {
      const next = reducer(state, {
        type: "saveEntries",
        entries: [entry({ id: "r1" })],
        chatConfirmation: "Logged oat bowl to breakfast",
      });
      expect(next.diary).toEqual([]);
      expect(next.toast).toMatchObject({ kind: "error", sticky: true });
      expect(next.toast?.undoIds).toBeUndefined();
      expect(next.logReward).toBeNull();
    } finally {
      window.localStorage.setItem = original;
    }
  });

  it("a successful batch still raises the log reward for genuinely new rows", () => {
    const state = initialAppState();
    const next = reducer(state, {
      type: "saveEntries",
      entries: [entry({ id: "n1" }), entry({ id: "n2", foodId: BANANA, name: "Banana" })],
    });
    expect(next.logReward?.entryIds).toEqual(["n1", "n2"]);
    expect(next.toast).toBeNull();
  });
});
