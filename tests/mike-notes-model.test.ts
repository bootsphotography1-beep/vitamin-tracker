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
  clearMikeNotesConversation,
  MIKE_NOTES_CLEARED_EVENT,
  mikeNotesGeneration,
  formatNoteDateStamp,
  getDayNote,
  hasNoteContent,
  howManyQuestion,
  lastSevenDays,
  linkedLoggedEntryIds,
  loadNotesStore,
  markLogUndone,
  MIKE_NOTES_STORAGE_KEY,
  migrateChatSessionsToNotes,
  pluralizeFoodNoun,
  removeNoteEntry,
  resolveNoteFoodLine,
  saveNotesStore,
  updateUserLineText,
  emptyStore,
  updateMikeReplyText,
  type NoteLogRef,
  type NoteMikeEntry,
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

const SAMPLE_LOG: NoteLogRef = {
  meal: "lunch",
  totalKcal: 200,
  entryIds: ["e1"],
  items: [{ entryId: "e1", foodId: "f1", name: "Egg", portion: "2 large", kcal: 200 }],
};

describe("note line routing: edge cases", () => {
  it("asks which food for every bare meal word, in any casing or lead-in", () => {
    const cases: Array<[string, string]> = [
      ["breakfast", "breakfast"],
      ["Lunch", "lunch"],
      ["dinner.", "dinner"],
      ["snack", "snacks"],
      ["snacks!", "snacks"],
      ["brunch", "breakfast"],
      ["supper", "dinner"],
      ["log my breakfast", "breakfast"],
      ["please log my lunch", "lunch"],
      ["add dinner", "dinner"],
      ["track our snacks", "snacks"],
    ];
    for (const [line, meal] of cases) {
      expect(classifyNoteLine(line), line).toEqual({
        kind: "unclear", followUp: `What did you have for ${meal}?`,
      });
    }
  });

  it("asks one short generic question for blank or vague lines", () => {
    const generic = { kind: "unclear", followUp: "What would you like to log or ask?" };
    for (const line of ["", "   ", "\n", "something", "idk", "hmm", "hmmm", "maybe later", "nevermind", "ok"]) {
      expect(classifyNoteLine(line), JSON.stringify(line)).toEqual(generic);
    }
  });

  it("pluralises the noun when a bare singular food asks how many", () => {
    expect(classifyNoteLine("banana")).toEqual({ kind: "unclear", followUp: "How many bananas?" });
    expect(classifyNoteLine("egg")).toEqual({ kind: "unclear", followUp: "How many eggs?" });
    expect(classifyNoteLine("apple")).toEqual({ kind: "unclear", followUp: "How many apples?" });
    expect(classifyNoteLine("avocado")).toEqual({ kind: "unclear", followUp: "How many avocados?" });
    // Already plural: left alone.
    expect(classifyNoteLine("eggs")).toEqual({ kind: "unclear", followUp: "How many eggs?" });
    expect(classifyNoteLine("oats")).toEqual({ kind: "unclear", followUp: "How many oats?" });
    // Not counted one by one: "how much", never "how many rice".
    expect(classifyNoteLine("rice")).toEqual({ kind: "unclear", followUp: "How much rice?" });
  });

  it("pluralises food nouns the way English does", () => {
    const plural: Record<string, string> = {
      banana: "bananas", egg: "eggs", apple: "apples", orange: "oranges", bagel: "bagels",
      strawberry: "strawberries", blueberry: "blueberries", cherry: "cherries",
      tomato: "tomatoes", potato: "potatoes", avocado: "avocados", burrito: "burritos",
      sandwich: "sandwiches", peach: "peaches", radish: "radishes", loaf: "loaves",
      kidney: "kidneys", muffin: "muffins",
      // already plural, or the same in the plural
      eggs: "eggs", oats: "oats", berries: "berries", noodles: "noodles", beans: "beans",
      fish: "fish", shrimp: "shrimp",
    };
    for (const [word, expected] of Object.entries(plural)) {
      expect(pluralizeFoodNoun(word), word).toBe(expected);
    }
    expect(pluralizeFoodNoun("Banana")).toBe("Bananas");
    expect(pluralizeFoodNoun("Leaf")).toBe("Leaves");
  });

  it("builds the follow-up question from the food's last word", () => {
    expect(howManyQuestion("banana")).toBe("How many bananas?");
    expect(howManyQuestion("hard boiled egg")).toBe("How many hard boiled eggs?");
    expect(howManyQuestion("sweet potato")).toBe("How many sweet potatoes?");
    expect(howManyQuestion("  fried   eggs ")).toBe("How many fried eggs?");
    expect(howManyQuestion("brown rice")).toBe("How much brown rice?");
    expect(howManyQuestion("milk")).toBe("How much milk?");
    expect(howManyQuestion("hummus")).toBe("How much hummus?");
    expect(howManyQuestion("coffee")).toBe("How many coffees?");
    expect(howManyQuestion("")).toBe("How many?");
  });

  it("asks for a portion only when the lone word is a known food", () => {
    expect(classifyNoteLine("eggs")).toEqual({ kind: "unclear", followUp: "How many eggs?" });
    const asked = classifyNoteLine("xyzzy");
    expect(asked.kind).toBe("unclear");
    if (asked.kind === "unclear") {
      expect(asked.followUp).not.toMatch(/how many/i);
      expect(asked.followUp.split("?").length).toBe(2);
    }
  });

  it("routes nutrition, general, greeting and recipe/scale lines to Mike", () => {
    const lines = [
      "how much protein is in an egg",
      "what does vitamin D do",
      "is that enough protein?",
      "lunch?",
      "why am I tired",
      "tell me about iron",
      "hi",
      "Hello there",
      "hey Mike",
      "thanks!",
      "Thank you",
      "thanks, that helped",
      "give me dinner ideas",
      "high protein dinner",
      "how do I use a food scale",
      "scale 2 servings of this recipe",
    ];
    for (const line of lines) {
      expect(classifyNoteLine(line), line).toEqual({ kind: "question" });
    }
  });

  it("keeps food lines food even when they mention a meal, greeting or protein", () => {
    const lines = [
      "2 eggs for breakfast",
      "hey, 2 eggs",
      "I had a protein shake",
      "ate pizza",
      "rice and beans",
      "log 2 eggs",
      "just had a banana",
    ];
    for (const line of lines) {
      expect(classifyNoteLine(line), line).toEqual({ kind: "food" });
    }
  });

  it("uses custom and catalog foods the caller supplies", () => {
    const custom = classifyNoteLine("zorbaglorp", {
      catalogFoods: [],
      customFoods: [{ id: "c1", name: "Zorbaglorp bar" } as never],
    });
    expect(custom.kind).toBe("unclear");
    const none = classifyNoteLine("zorbaglorp", { catalogFoods: [] });
    expect(none.kind).toBe("unclear");
    if (custom.kind === "unclear" && none.kind === "unclear") {
      expect(none.followUp).not.toMatch(/how many/i);
    }
  });
});

describe("resolveNoteFoodLine delegation", () => {
  it("infers the meal slot from the text via voiceFoodLog", async () => {
    const dinner = await resolveNoteFoodLine("2 eggs for dinner", RESOLVE_OPTIONS);
    expect(dinner.kind).toBe("logged");
    if (dinner.kind === "logged") expect(dinner.mealSlot).toBe("dinner");

    const breakfast = await resolveNoteFoodLine("2 eggs", {
      ...RESOLVE_OPTIONS,
      now: new Date(2026, 11, 3, 8, 0, 0),
    });
    expect(breakfast.kind).toBe("logged");
    if (breakfast.kind === "logged") expect(breakfast.mealSlot).toBe("breakfast");
  });

  it("only returns checked items that resolved to a food", async () => {
    const result = await resolveNoteFoodLine("2 eggs and a banana", RESOLVE_OPTIONS);
    expect(result.kind).toBe("logged");
    if (result.kind === "logged") {
      expect(result.items.length).toBeGreaterThan(0);
      for (const item of result.items) {
        expect(item.checked).toBe(true);
        expect(item.food).toBeTruthy();
      }
    }
  });

  it("falls back to a single follow-up for non-food or unmatched text", async () => {
    const question = await resolveNoteFoodLine("what is vitamin c?", RESOLVE_OPTIONS);
    expect(question.kind).toBe("unclear");
    if (question.kind === "unclear") expect(question.followUp.length).toBeGreaterThan(0);

    const nothing = await resolveNoteFoodLine("", RESOLVE_OPTIONS);
    expect(nothing.kind).toBe("unclear");
  });
});

describe("store reading and saving", () => {
  it("returns an empty, migrated store when nothing is saved", () => {
    const store = loadNotesStore();
    expect(store).toEqual({ version: 1, migratedChatHistory: true, days: {} });
    expect(window.localStorage.getItem(MIKE_NOTES_STORAGE_KEY)).not.toBeNull();
  });

  it("ignores stores with the wrong version or shape", () => {
    for (const raw of ['{"version":2,"days":{}}', "[]", "null", '"x"', "42"]) {
      window.localStorage.setItem(MIKE_NOTES_STORAGE_KEY, raw);
      const store = loadNotesStore();
      expect(store.version).toBe(1);
      expect(store.days).toEqual({});
    }
  });

  it("drops malformed entries and days but keeps valid ones", () => {
    window.localStorage.setItem(MIKE_NOTES_STORAGE_KEY, JSON.stringify({
      version: 1,
      migratedChatHistory: true,
      days: {
        "2026-12-03": {
          date: "2026-12-03",
          updatedAt: 5,
          entries: [
            { id: "u1", kind: "user", text: "hi", createdAt: 1 },
            { id: "u2", kind: "user", createdAt: 2 },
            { id: "m1", kind: "mike", text: "yo", createdAt: Number.NaN },
            { id: "x1", kind: "other", text: "?", createdAt: 3 },
            { id: "l1", kind: "log", createdAt: 4, sourceLineId: "u1", log: { meal: "brunch" } },
            { id: "l2", kind: "log", createdAt: 5, sourceLineId: "u1", log: {
              meal: "lunch", totalKcal: "bad", entryIds: ["e1"],
              items: [{ entryId: "e1", foodId: "f", name: "n", portion: "p", kcal: "x" }, { nope: 1 }],
            } },
            null,
            "string",
          ],
        },
        "2026-12-02": "not a day",
        "2026-12-01": { entries: "nope" },
      },
    }));
    const store = loadNotesStore();
    expect(Object.keys(store.days)).toEqual(["2026-12-03"]);
    const day = getDayNote(store, "2026-12-03");
    expect(day.entries.map((entry) => entry.id)).toEqual(["u1", "l2"]);
    const log = day.entries[1];
    expect(log.kind === "log" && log.log.totalKcal).toBeNull();
    expect(log.kind === "log" && log.log.items).toEqual([
      { entryId: "e1", foodId: "f", name: "n", portion: "p", kcal: null },
    ]);
  });

  it("re-keys a day by its stored key when the date field is invalid", () => {
    window.localStorage.setItem(MIKE_NOTES_STORAGE_KEY, JSON.stringify({
      version: 1,
      migratedChatHistory: true,
      days: { "2026-12-03": { date: "garbage", entries: [], updatedAt: 1 } },
    }));
    expect(loadNotesStore().days["2026-12-03"].date).toBe("2026-12-03");
  });

  it("never throws when storage is full or unavailable", () => {
    const store = emptyStore();
    appendUserLine(store, "2026-12-03", "hello", { id: "u1", createdAt: 1 });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    expect(() => saveNotesStore(store)).not.toThrow();
    expect(getDayNote(store, "2026-12-03").entries).toHaveLength(1);
  });

  it("returns an empty document for a day with no notes", () => {
    expect(getDayNote(emptyStore(), "2026-12-03")).toEqual({
      date: "2026-12-03", entries: [], updatedAt: 0,
    });
  });
});

describe("hasNoteContent", () => {
  it("is false for missing, empty, blank and fully undone days", () => {
    const store = emptyStore();
    expect(hasNoteContent(undefined)).toBe(false);
    expect(hasNoteContent(getDayNote(store, "2026-12-03"))).toBe(false);
    appendUserLine(store, "2026-12-03", "   ", { id: "u1" });
    expect(hasNoteContent(getDayNote(store, "2026-12-03"))).toBe(false);
    attachLogToLine(store, "2026-12-03", "u1", { ...SAMPLE_LOG, undone: true }, { id: "l1" });
    expect(hasNoteContent(getDayNote(store, "2026-12-03"))).toBe(false);
  });

  it("is true for text, mike replies or live logs", () => {
    const store = emptyStore();
    appendMikeReply(store, "2026-12-01", "hello");
    expect(hasNoteContent(getDayNote(store, "2026-12-01"))).toBe(true);
    attachLogToLine(store, "2026-12-02", "u1", SAMPLE_LOG);
    expect(hasNoteContent(getDayNote(store, "2026-12-02"))).toBe(true);
    appendUserLine(store, "2026-12-03", "2 eggs");
    expect(hasNoteContent(getDayNote(store, "2026-12-03"))).toBe(true);
  });
});

describe("date helpers", () => {
  it("formats the date stamp without a year", () => {
    expect(formatNoteDateStamp("2026-12-03")).toBe("Thursday, December 3");
    expect(formatNoteDateStamp("2026-01-01")).toBe("Thursday, January 1");
    expect(formatNoteDateStamp("2024-02-29")).toBe("Thursday, February 29");
    expect(formatNoteDateStamp("not-a-date")).toBe("not-a-date");
  });

  it("flips today exactly at the cutoff hour", () => {
    vi.useFakeTimers();
    window.localStorage.setItem(DAY_CUTOFF_HOUR_KEY, "3");
    vi.setSystemTime(new Date(2026, 11, 3, 2, 59, 59));
    expect(lastSevenDays().at(-1)).toBe("2026-12-02");
    vi.setSystemTime(new Date(2026, 11, 3, 3, 0, 0));
    expect(lastSevenDays().at(-1)).toBe("2026-12-03");
    expect(lastSevenDays()).toHaveLength(7);
  });

  it("crosses month and year boundaries and ignores invalid anchors", () => {
    expect(lastSevenDays("2026-03-02")[0]).toBe("2026-02-24");
    expect(lastSevenDays("2024-03-02")[0]).toBe("2024-02-25");
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 3, 12, 0, 0));
    expect(lastSevenDays("garbage").at(-1)).toBe("2026-12-03");
    expect(lastSevenDays("")).toHaveLength(7);
  });
});

describe("appending lines", () => {
  const dateKey = "2026-12-03";

  it("appends in order with generated ids and timestamps", () => {
    const store = emptyStore();
    const a = appendUserLine(store, dateKey, "first");
    const b = appendMikeReply(store, dateKey, "second", { replyToId: a.id, isClarification: true });
    expect(a.id).not.toBe(b.id);
    expect(typeof a.createdAt).toBe("number");
    expect(b).toMatchObject({ kind: "mike", replyToId: a.id, isClarification: true });
    expect(getDayNote(store, dateKey).entries.map((entry) => entry.id)).toEqual([a.id, b.id]);
    expect(getDayNote(store, dateKey).updatedAt).toBeGreaterThan(0);
  });

  it("omits optional mike fields when not supplied", () => {
    const store = emptyStore();
    const reply = appendMikeReply(store, dateKey, "hello");
    expect("replyToId" in reply).toBe(false);
    expect("isClarification" in reply).toBe(false);
  });

  it("keeps each day separate", () => {
    const store = emptyStore();
    appendUserLine(store, "2026-12-02", "yesterday", { id: "y" });
    appendUserLine(store, dateKey, "today", { id: "t" });
    expect(getDayNote(store, "2026-12-02").entries.map((entry) => entry.id)).toEqual(["y"]);
    expect(getDayNote(store, dateKey).entries.map((entry) => entry.id)).toEqual(["t"]);
  });
});

describe("editing, undoing and removing lines", () => {
  const dateKey = "2026-12-03";

  function build() {
    const store = emptyStore();
    appendUserLine(store, dateKey, "2 eggs", { id: "u1", createdAt: 1 });
    appendMikeReply(store, dateKey, "Logged.", { id: "m1", createdAt: 2, replyToId: "u1" });
    attachLogToLine(store, dateKey, "u1", SAMPLE_LOG, { id: "l1", createdAt: 3 });
    appendUserLine(store, dateKey, "a question", { id: "u2", createdAt: 4 });
    return store;
  }

  it("stamps updatedAt when a user line is edited and leaves others alone", () => {
    const store = build();
    expect(updateUserLineText(store, dateKey, "u1", "3 eggs")).toBe(true);
    const day = getDayNote(store, dateKey);
    const edited = day.entries[0] as NoteUserEntry;
    expect(edited).toMatchObject({ text: "3 eggs", createdAt: 1 });
    expect(typeof edited.updatedAt).toBe("number");
    expect((day.entries[3] as NoteUserEntry).text).toBe("a question");
  });

  it("refuses to edit unknown ids, other days, mike replies and logs", () => {
    const store = build();
    expect(updateUserLineText(store, dateKey, "nope", "x")).toBe(false);
    expect(updateUserLineText(store, "2026-12-02", "u1", "x")).toBe(false);
    expect(updateUserLineText(store, dateKey, "m1", "x")).toBe(false);
    expect(updateUserLineText(store, dateKey, "l1", "x")).toBe(false);
    expect(getDayNote(store, dateKey).entries).toHaveLength(4);
  });

  it("edits mike replies in place", () => {
    const store = build();
    expect(updateMikeReplyText(store, dateKey, "m1", "Updated")).toBe(true);
    expect((getDayNote(store, dateKey).entries[1] as NoteMikeEntry).text).toBe("Updated");
    expect(updateMikeReplyText(store, dateKey, "u1", "x")).toBe(false);
    expect(updateMikeReplyText(store, dateKey, "nope", "x")).toBe(false);
  });

  it("lists linked diary ids once, skipping undone and unrelated logs", () => {
    const store = build();
    attachLogToLine(store, dateKey, "u1", { ...SAMPLE_LOG, entryIds: ["e1", "e9"] }, { id: "l2" });
    attachLogToLine(store, dateKey, "u2", { ...SAMPLE_LOG, entryIds: ["e5"] }, { id: "l3" });
    const day = getDayNote(store, dateKey);
    expect(linkedLoggedEntryIds(day, "u1")).toEqual(["e1", "e9"]);
    expect(linkedLoggedEntryIds(day, "u2")).toEqual(["e5"]);
    expect(linkedLoggedEntryIds(undefined, "u1")).toEqual([]);
    markLogUndone(store, dateKey, "l2");
    expect(linkedLoggedEntryIds(getDayNote(store, dateKey), "u1")).toEqual(["e1"]);
  });

  it("marks a log undone once and keeps its record", () => {
    const store = build();
    expect(markLogUndone(store, dateKey, "l1")).toBe(true);
    expect(markLogUndone(store, dateKey, "l1")).toBe(false);
    expect(markLogUndone(store, dateKey, "u1")).toBe(false);
    expect(markLogUndone(store, dateKey, "nope")).toBe(false);
    const log = getDayNote(store, dateKey).entries[2];
    expect(log.kind === "log" && log.log.undone).toBe(true);
    expect(log.kind === "log" && log.log.entryIds).toEqual(["e1"]);
  });

  it("does not mutate a log object it was given when undoing", () => {
    const store = emptyStore();
    const log: NoteLogRef = { ...SAMPLE_LOG };
    attachLogToLine(store, dateKey, "u1", log, { id: "l1" });
    markLogUndone(store, dateKey, "l1");
    expect(log.undone).toBeUndefined();
  });

  it("removes just the line by default and its logs when asked", () => {
    const keep = build();
    expect(removeNoteEntry(keep, dateKey, "u1")).toBe(true);
    expect(getDayNote(keep, dateKey).entries.map((entry) => entry.id)).toEqual(["m1", "l1", "u2"]);

    const both = build();
    expect(removeNoteEntry(both, dateKey, "u1", true)).toBe(true);
    expect(getDayNote(both, dateKey).entries.map((entry) => entry.id)).toEqual(["m1", "u2"]);
  });

  it("removes a single log entry directly and reports misses", () => {
    const store = build();
    expect(removeNoteEntry(store, dateKey, "l1")).toBe(true);
    expect(getDayNote(store, dateKey).entries.map((entry) => entry.id)).toEqual(["u1", "m1", "u2"]);
    expect(removeNoteEntry(store, dateKey, "nope", true)).toBe(false);
    expect(removeNoteEntry(store, "2026-12-02", "u1")).toBe(false);
  });

  it("removes undone logs too when deleting a line with alsoRemoveLogs", () => {
    const store = build();
    markLogUndone(store, dateKey, "l1");
    removeNoteEntry(store, dateKey, "u1", true);
    expect(getDayNote(store, dateKey).entries.some((entry) => entry.kind === "log")).toBe(false);
  });

  it("persists edits, undo and removal across a reload", () => {
    const store = build();
    updateUserLineText(store, dateKey, "u1", "3 eggs");
    markLogUndone(store, dateKey, "l1");
    removeNoteEntry(store, dateKey, "u2");
    saveNotesStore(store);
    const day = getDayNote(loadNotesStore(), dateKey);
    expect(day.entries.map((entry) => entry.id)).toEqual(["u1", "m1", "l1"]);
    expect((day.entries[0] as NoteUserEntry).text).toBe("3 eggs");
    expect(linkedLoggedEntryIds(day, "u1")).toEqual([]);
  });
});

describe("chat-session migration: edge cases", () => {
  function sessionAt(when: Date, id: string, text: string) {
    const session = createSession();
    session.id = id;
    session.createdAt = when.getTime();
    session.updatedAt = when.getTime();
    session.messages.push({ id: `${id}-u`, role: "user", text });
    session.messages.push({ id: `${id}-m`, role: "mike", text: `reply ${text}` });
    return session;
  }

  it("files a late-night session under the previous day using the cutoff hour", () => {
    window.localStorage.setItem(DAY_CUTOFF_HOUR_KEY, "3");
    saveSessions([
      sessionAt(new Date(2026, 11, 3, 2, 59, 0), "before", "late snack"),
      sessionAt(new Date(2026, 11, 3, 3, 0, 0), "after", "early breakfast"),
    ]);
    const store = migrateChatSessionsToNotes();
    expect(Object.keys(store.days).sort()).toEqual(["2026-12-02", "2026-12-03"]);
    expect(getDayNote(store, "2026-12-02").entries.map((entry) => entry.id)).toEqual([
      "migrated-before-u", "migrated-before-m",
    ]);
    expect(getDayNote(store, "2026-12-03").entries.map((entry) => entry.id)).toEqual([
      "migrated-after-u", "migrated-after-m",
    ]);
  });

  it("places user text then the Mike reply, oldest session first, on a shared day", () => {
    saveSessions([
      sessionAt(new Date(2026, 11, 3, 18, 0, 0), "evening", "dinner"),
      sessionAt(new Date(2026, 11, 3, 8, 0, 0), "morning", "breakfast"),
    ]);
    const day = getDayNote(migrateChatSessionsToNotes(), "2026-12-03");
    expect(day.entries.map((entry) => entry.kind === "user" || entry.kind === "mike" ? entry.text : "log")).toEqual([
      "breakfast", "reply breakfast", "dinner", "reply dinner",
    ]);
  });

  it("falls back to updatedAt when createdAt is missing", () => {
    const session = sessionAt(new Date(2026, 11, 1, 9, 0, 0), "s", "hello");
    session.createdAt = 0;
    saveSessions([session]);
    expect(Object.keys(migrateChatSessionsToNotes().days)).toEqual(["2026-12-01"]);
  });

  it("keeps existing note days and never overwrites unrelated ones", () => {
    const base = emptyStore();
    appendUserLine(base, "2026-11-30", "kept", { id: "keep" });
    saveSessions([sessionAt(new Date(2026, 11, 3, 9, 0, 0), "s", "hello")]);
    const migrated = migrateChatSessionsToNotes(base);
    expect(getDayNote(migrated, "2026-11-30").entries.map((entry) => entry.id)).toEqual(["keep"]);
    expect(getDayNote(migrated, "2026-12-03").entries).toHaveLength(2);
    expect(base.migratedChatHistory).toBe(false);
    expect(base.days["2026-12-03"]).toBeUndefined();
  });

  it("appends to a day that already has notes", () => {
    const base = emptyStore();
    appendUserLine(base, "2026-12-03", "existing", { id: "existing" });
    saveSessions([sessionAt(new Date(2026, 11, 3, 9, 0, 0), "s", "hello")]);
    const day = getDayNote(migrateChatSessionsToNotes(base), "2026-12-03");
    expect(day.entries.map((entry) => entry.id)).toEqual(["existing", "migrated-s-u", "migrated-s-m"]);
  });

  it("only creates log entries for replies that really logged diary entries", () => {
    const when = new Date(2026, 11, 3, 9, 0, 0);
    const session = sessionAt(when, "s", "2 eggs");
    const voiceItem = {
      id: "v1", spoken: "2 eggs", query: "eggs", quantity: 2, unit: "large",
      unitGrams: 50, grams: 100, checked: true,
    };
    session.messages.push({ id: "empty", role: "mike", text: "nothing logged", voiceLog: {
      mealSlot: "lunch", loggedEntryIds: [], items: [voiceItem],
    } });
    session.messages.push({ id: "full", role: "mike", text: "logged", voiceLog: {
      mealSlot: "lunch", loggedEntryIds: ["e7"], items: [voiceItem],
    } });
    saveSessions([session]);
    const day = getDayNote(migrateChatSessionsToNotes(), "2026-12-03");
    const logs = day.entries.filter((entry) => entry.kind === "log");
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      id: "migrated-full-log",
      sourceLineId: "migrated-s-u",
      log: { meal: "lunch", totalKcal: null, entryIds: ["e7"] },
    });
    expect(logs[0].kind === "log" && logs[0].log.items[0]).toMatchObject({
      entryId: "e7", name: "eggs", portion: "2 large", kcal: null,
    });
    expect(linkedLoggedEntryIds(day, "migrated-s-u")).toEqual(["e7"]);
  });

  it("is a no-op with no sessions and still marks itself migrated", () => {
    const store = migrateChatSessionsToNotes();
    expect(store).toEqual({ version: 1, migratedChatHistory: true, days: {} });
  });

  it("does not re-import chat after the user deletes notes (flag persists)", () => {
    saveSessions([sessionAt(new Date(2026, 11, 3, 9, 0, 0), "s", "hello")]);
    const first = loadNotesStore();
    removeNoteEntry(first, "2026-12-03", "migrated-s-u");
    removeNoteEntry(first, "2026-12-03", "migrated-s-m");
    saveNotesStore(first);
    const second = loadNotesStore();
    expect(getDayNote(second, "2026-12-03").entries).toEqual([]);
    expect(second.migratedChatHistory).toBe(true);
  });

  it("never writes to or removes the legacy chat history key", () => {
    saveSessions([sessionAt(new Date(2026, 11, 3, 9, 0, 0), "s", "hello")]);
    const before = window.localStorage.getItem(MIKE_CHAT_HISTORY_KEY);
    loadNotesStore();
    expect(window.localStorage.getItem(MIKE_CHAT_HISTORY_KEY)).toBe(before);
  });
});

describe("clearMikeNotesConversation (leaving the Mike tab)", () => {
  const logRef: NoteLogRef = {
    meal: "lunch",
    totalKcal: 155,
    entryIds: ["d1"],
    items: [{ entryId: "d1", foodId: "egg", name: "Egg", portion: "2 large", kcal: 155 }],
  };

  it("empties every day: lines, Mike replies and Logged cards, keeping the migration flag", () => {
    const store = loadNotesStore();
    const line = appendUserLine(store, "2026-12-04", "2 eggs");
    appendMikeReply(store, "2026-12-04", "Logged.", { replyToId: line.id });
    attachLogToLine(store, "2026-12-04", line.id, logRef);
    appendUserLine(store, "2026-12-03", "yesterday");
    saveNotesStore(store);

    clearMikeNotesConversation();

    const after = loadNotesStore();
    expect(after).toEqual({ version: 1, migratedChatHistory: true, days: {} });
    expect(JSON.parse(window.localStorage.getItem(MIKE_NOTES_STORAGE_KEY)!)).toEqual(after);
  });

  it("never resurrects the legacy recipe chat, even if the flag was not yet set", () => {
    const legacy = createSession();
    legacy.id = "legacy";
    legacy.createdAt = legacy.updatedAt = new Date(2026, 11, 3, 9, 0, 0).getTime();
    legacy.messages.push({ id: "legacy-u", role: "user", text: "old recipe question" });
    saveSessions([legacy]);
    clearMikeNotesConversation();
    expect(Object.keys(loadNotesStore().days)).toEqual([]);
  });

  it("leaves the diary and the legacy chat key alone, counts the wipe and tells listeners", () => {
    window.localStorage.setItem("bloom:v1", '{"diary":[{"id":"d1"}]}');
    const heard = vi.fn();
    window.addEventListener(MIKE_NOTES_CLEARED_EVENT, heard);
    const before = mikeNotesGeneration();
    clearMikeNotesConversation();
    window.removeEventListener(MIKE_NOTES_CLEARED_EVENT, heard);
    expect(mikeNotesGeneration()).toBe(before + 1);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("bloom:v1")).toBe('{"diary":[{"id":"d1"}]}');
  });
});
