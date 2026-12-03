import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FOODS } from "../src/data/foods";
import { DAY_CUTOFF_HOUR_KEY, getDayCutoffHour, localDateKey, todayKey } from "../src/lib/dates";
import {
  createSession,
  loadSessions,
  MIKE_CHAT_HISTORY_KEY,
  saveSessions,
} from "../src/lib/mikeChatHistory";
import {
  appendMikeReply,
  appendUserLine,
  attachLogToLine,
  classifyNoteLine,
  formatNoteDateStamp,
  getDayNote,
  hasNoteContent,
  lastSevenDays,
  linkedLoggedEntryIds,
  loadNotesStore,
  markLogUndone,
  MIKE_NOTES_STORAGE_KEY,
  migrateChatSessionsToNotes,
  removeNoteEntry,
  resolveNoteFoodLine,
  saveNotesStore,
  updateUserLineText,
  type NoteLogRef,
  type NoteUserEntry,
} from "../src/lib/mikeNotes";

beforeEach(() => {
  vi.useRealTimers();
  window.localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const RESOLVE_OPTIONS = {
  catalogFoods: FOODS,
  offlineOnly: true,
  now: new Date(2026, 11, 3, 12, 0, 0),
};

describe("note line routing", () => {
  it("routes clear food lines to food", () => {
    const lines = [
      "2 scrambled eggs and a slice of sourdough",
      "had a banana too",
      "oatmeal with blueberries and a coffee",
      "chicken caesar salad",
    ];
    for (const line of lines) {
      expect(classifyNoteLine(line), line).toEqual({ kind: "food" });
    }
  });

  it("routes questions to Mike", () => {
    expect(classifyNoteLine("is that enough protein?")).toEqual({ kind: "question" });
    expect(classifyNoteLine("what should I have for lunch")).toEqual({ kind: "question" });
    expect(classifyNoteLine("hi")).toEqual({ kind: "question" });
    expect(classifyNoteLine("thank you")).toEqual({ kind: "question" });
  });

  it("asks one short question for ambiguous lines", () => {
    expect(classifyNoteLine("eggs")).toEqual({ kind: "unclear", followUp: "How many eggs?" });
    expect(classifyNoteLine("breakfast")).toEqual({
      kind: "unclear", followUp: "What did you have for breakfast?",
    });
    expect(classifyNoteLine("log my breakfast")).toEqual({
      kind: "unclear", followUp: "What did you have for breakfast?",
    });
    for (const line of ["something", "idk", "hmm", "maybe later", "  "]) {
      expect(classifyNoteLine(line).kind, line).toBe("unclear");
    }
  });

  it("resolves matched food items and asks when nothing matches", async () => {
    const logged = await resolveNoteFoodLine("2 eggs", RESOLVE_OPTIONS);
    expect(logged.kind).toBe("logged");
    if (logged.kind === "logged") {
      expect(logged.mealSlot).toBe("lunch");
      expect(logged.items).toHaveLength(1);
      expect(logged.items[0].food?.name).toContain("Egg");
    }

    const unclear = await resolveNoteFoodLine("something", RESOLVE_OPTIONS);
    expect(unclear).toEqual({ kind: "unclear", followUp: "Which food did you mean?" });
  });
});

describe("per-day note persistence", () => {
  it("round-trips a day's entries through localStorage", () => {
    const dateKey = "2026-12-03";
    const store = loadNotesStore();
    appendUserLine(store, dateKey, "2 eggs for breakfast", { id: "u1", createdAt: 1000 });
    appendMikeReply(store, dateKey, "Logged — check your portions.", {
      id: "m1", createdAt: 1001, replyToId: "u1",
    });
    const log: NoteLogRef = {
      meal: "breakfast",
      totalKcal: 155,
      entryIds: ["e1"],
      items: [{
        entryId: "e1", foodId: "usda-173424", name: "Egg, hard-boiled",
        portion: "2 large", kcal: 155,
      }],
    };
    attachLogToLine(store, dateKey, "u1", log, { id: "l1", createdAt: 1002 });
    saveNotesStore(store);

    const reloaded = loadNotesStore();
    const day = getDayNote(reloaded, dateKey);
    expect(day.date).toBe(dateKey);
    expect(day.entries.map((entry) => entry.id)).toEqual(["u1", "m1", "l1"]);
    expect(day.entries[0]).toMatchObject({
      kind: "user", text: "2 eggs for breakfast", createdAt: 1000,
    });
    expect(day.entries[1]).toMatchObject({ kind: "mike", replyToId: "u1" });
    expect(day.entries[2]).toMatchObject({
      kind: "log", sourceLineId: "u1", log: { meal: "breakfast", entryIds: ["e1"] },
    });
    expect(hasNoteContent(day)).toBe(true);
    expect(hasNoteContent(getDayNote(reloaded, "2026-12-02"))).toBe(false);
  });

  it("survives corrupt persisted JSON", () => {
    window.localStorage.setItem(MIKE_NOTES_STORAGE_KEY, "{not json");
    const store = loadNotesStore();
    expect(store.version).toBe(1);
    expect(store.migratedChatHistory).toBe(true);
    expect(getDayNote(store, "2026-12-03").entries).toEqual([]);
  });

  it("formats the date stamp", () => {
    expect(formatNoteDateStamp("2026-12-03")).toBe("Thursday, December 3");
  });

  it("builds seven local days ending today, respecting the cutoff hour", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 3, 2, 30, 0));
    window.localStorage.setItem(DAY_CUTOFF_HOUR_KEY, "3");
    expect(lastSevenDays()).toEqual([
      "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29",
      "2026-11-30", "2026-12-01", "2026-12-02",
    ]);

    window.localStorage.setItem(DAY_CUTOFF_HOUR_KEY, "0");
    expect(lastSevenDays()).toEqual([
      "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30",
      "2026-12-01", "2026-12-02", "2026-12-03",
    ]);
    expect(lastSevenDays("2025-01-01")).toEqual([
      "2024-12-26", "2024-12-27", "2024-12-28", "2024-12-29",
      "2024-12-30", "2024-12-31", "2025-01-01",
    ]);
  });
});

describe("editing linked food lines", () => {
  const dateKey = "2026-12-03";

  function seededStore() {
    const store = loadNotesStore();
    appendUserLine(store, dateKey, "2 eggs", { id: "u1", createdAt: 1000 });
    const log = attachLogToLine(store, dateKey, "u1", {
      meal: "breakfast",
      totalKcal: 155,
      entryIds: ["e1", "e2"],
      items: [{ entryId: "e1", foodId: "usda-173424", name: "Egg", portion: "2 large", kcal: 155 }],
    }, { id: "l1", createdAt: 1001 });
    return { store, log };
  }

  it("keeps the log when a line is edited, never re-logging it", () => {
    const { store } = seededStore();
    expect(updateUserLineText(store, dateKey, "u1", "3 eggs")).toBe(true);
    const day = getDayNote(store, dateKey);
    expect((day.entries.find((entry) => entry.id === "u1") as NoteUserEntry).text).toBe("3 eggs");
    expect(day.entries.filter((entry) => entry.kind === "log")).toHaveLength(1);
    expect(linkedLoggedEntryIds(day, "u1")).toEqual(["e1", "e2"]);
    expect(linkedLoggedEntryIds(day, "missing")).toEqual([]);
  });

  it("undoes and removes linked logs on request", () => {
    const { store, log } = seededStore();
    expect(markLogUndone(store, dateKey, log.id)).toBe(true);
    expect(linkedLoggedEntryIds(getDayNote(store, dateKey), "u1")).toEqual([]);
    expect(hasNoteContent(getDayNote(store, dateKey))).toBe(true);

    expect(removeNoteEntry(store, dateKey, "u1", true)).toBe(true);
    expect(getDayNote(store, dateKey).entries.some((entry) => entry.kind === "log")).toBe(false);
    expect(hasNoteContent(getDayNote(store, dateKey))).toBe(false);
  });
});

describe("chat-session migration", () => {
  it("migrates once without mutating chat history", () => {
    const createdAt = new Date(2026, 11, 3, 14, 30, 0).getTime();
    const session = createSession();
    session.createdAt = createdAt;
    session.updatedAt = createdAt + 1000;
    session.messages.push(
      { id: "u1", role: "user", text: "2 eggs for breakfast" },
      {
        id: "m1",
        role: "mike",
        text: "Logged those eggs.",
        voiceLog: {
          mealSlot: "breakfast",
          loggedMeal: "breakfast",
          loggedEntryIds: ["e1"],
          items: [{
            id: "v1", spoken: "2 eggs", query: "eggs", quantity: 2, unit: "large egg",
            unitGrams: 50, grams: 100, checked: true, foodId: "usda-173424",
            foodName: "Egg, hard-boiled",
          }],
        },
      },
    );
    saveSessions([session]);

    const first = migrateChatSessionsToNotes();
    expect(first.migratedChatHistory).toBe(true);
    const dateKey = localDateKey(new Date(createdAt), getDayCutoffHour());
    const day = getDayNote(first, dateKey);
    expect(day.entries.map((entry) => entry.id)).toEqual([
      "migrated-u1", "migrated-m1", "migrated-m1-log",
    ]);
    expect(day.entries[0]).toMatchObject({ kind: "user", text: "2 eggs for breakfast" });
    expect(day.entries[2]).toMatchObject({
      kind: "log",
      sourceLineId: "migrated-u1",
      log: { meal: "breakfast", entryIds: ["e1"] },
    });
    expect(linkedLoggedEntryIds(day, "migrated-u1")).toEqual(["e1"]);

    const second = migrateChatSessionsToNotes(first);
    expect(second).toBe(first);
    expect(second.days).toEqual(first.days);
    expect(loadSessions()).toHaveLength(1);
    expect(window.localStorage.getItem(MIKE_CHAT_HISTORY_KEY)).toContain("m1");
  });

  it("runs migration on first load only", () => {
    const createdAt = new Date(2026, 11, 3, 10, 0, 0).getTime();
    const session = createSession();
    session.createdAt = createdAt;
    session.updatedAt = createdAt;
    session.messages.push({ id: "u1", role: "user", text: "hello" });
    saveSessions([session]);

    const first = loadNotesStore();
    expect(first.migratedChatHistory).toBe(true);
    expect(Object.keys(first.days)).toHaveLength(1);
    window.localStorage.removeItem(MIKE_CHAT_HISTORY_KEY);
    const second = loadNotesStore();
    expect(second.days).toEqual(first.days);
  });

  it("falls back to today when a session has no usable timestamp", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 3, 10, 0, 0));
    const session = createSession();
    session.createdAt = 0;
    session.updatedAt = 0;
    session.messages.push({ id: "u1", role: "user", text: "hello" });
    saveSessions([session]);

    const migrated = migrateChatSessionsToNotes();
    expect(Object.keys(migrated.days)).toEqual([todayKey()]);
  });
});
