import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHAT_TIMESTAMP_KEYS,
  MIKE_CHAT_IDLE_MS,
  contextMessages,
  currentChatEpoch,
  isChatEpochStale,
  isChatExpired,
  lastMessageAt,
  msUntilChatExpiry,
  nextChatEpoch,
} from "../src/lib/mikeChatSession";
import {
  loadSessions,
  latestSessionUpdatedAt,
  MIKE_CHAT_HISTORY_KEY,
} from "../src/lib/mikeChatHistory";
import { lastNoteEntryAt, MIKE_NOTES_STORAGE_KEY } from "../src/lib/mikeNotes";

const START = 1_800_000_000_000;
const MIN = 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(START));
  window.localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("mike chat idle window", () => {
  it("expires at exactly 30 minutes, inclusive, but not one millisecond earlier", () => {
    expect(MIKE_CHAT_IDLE_MS).toBe(30 * MIN);
    expect(isChatExpired(START, START + 29 * MIN + 999)).toBe(false);
    expect(isChatExpired(START, START + 30 * MIN - 1)).toBe(false);
    expect(isChatExpired(START, START + 30 * MIN)).toBe(true);
    expect(isChatExpired(START, START + 30 * MIN + 1)).toBe(true);
    expect(isChatExpired(START, START + 60 * MIN)).toBe(true);
  });

  it("never expires a chat with no usable timestamp", () => {
    for (const missing of [null, undefined, Number.NaN, Infinity]) {
      expect(isChatExpired(missing, START + 24 * 60 * MIN), String(missing)).toBe(false);
      expect(msUntilChatExpiry(missing, START), String(missing)).toBeNull();
    }
    expect(isChatExpired(START, Number.NaN)).toBe(false);
  });

  it("reports remaining milliseconds and clamps at zero", () => {
    expect(msUntilChatExpiry(START, START)).toBe(30 * MIN);
    expect(msUntilChatExpiry(START, START + 16 * MIN)).toBe(14 * MIN);
    expect(msUntilChatExpiry(START, START + 30 * MIN - 1)).toBe(1);
    expect(msUntilChatExpiry(START, START + 30 * MIN)).toBe(0);
    expect(msUntilChatExpiry(START, START + 31 * MIN)).toBe(0);
    expect(msUntilChatExpiry(START)).toBe(30 * MIN);
  });
});

describe("current-thread context", () => {
  it("keeps only messages after the last gap of at least 30 minutes", () => {
    const messages = [
      { id: "a", at: START },
      { id: "b", at: START + 10 * MIN },
      { id: "c", at: START + 40 * MIN },
      { id: "d", at: START + 42 * MIN },
    ];
    expect(contextMessages(messages, { now: START + 43 * MIN }).map((m) => m.id)).toEqual(["c", "d"]);
    expect(lastMessageAt(messages)).toBe(START + 42 * MIN);
  });

  it("treats an exactly-30-minute gap as a thread boundary", () => {
    const messages = [{ id: "old", at: START }, { id: "new", at: START + 30 * MIN }];
    expect(contextMessages(messages, { now: START + 30 * MIN + 1 }).map((m) => m.id)).toEqual(["new"]);
  });

  it("passes no context when the last message is stale at the boundary", () => {
    const messages = [{ id: "only", at: START }];
    expect(contextMessages(messages, { now: START + 30 * MIN - 1 })).toEqual(messages);
    expect(contextMessages(messages, { now: START + 30 * MIN })).toEqual([]);
    expect(contextMessages(messages, { now: START + 31 * MIN })).toEqual([]);
  });

  it("reads note-style createdAt fields and custom timestamp accessors", () => {
    expect(CHAT_TIMESTAMP_KEYS).toContain("createdAt");
    const notes = [
      { id: "n1", createdAt: START },
      { id: "n2", createdAt: START + 40 * MIN },
    ];
    expect(contextMessages(notes, { now: START + 41 * MIN }).map((n) => n.id)).toEqual(["n2"]);

    const turns = [
      { role: "user", text: "yesterday", stamp: START },
      { role: "mike", text: "today", stamp: START + 40 * MIN },
    ];
    expect(
      contextMessages(turns, { now: START + 41 * MIN, at: (turn) => turn.stamp }).map((t) => t.text),
    ).toEqual(["today"]);
    expect(lastMessageAt(turns, (turn) => turn.stamp)).toBe(START + 40 * MIN);
  });

  it("keeps legacy messages without timestamps and does not move the boundary", () => {
    const messages = [{ id: "legacy" }, { id: "current", at: START + MIN }];
    expect(contextMessages(messages, { now: START + 2 * MIN }).map((m) => m.id)).toEqual([
      "legacy",
      "current",
    ]);
    expect(lastMessageAt([{ id: "legacy" }])).toBeNull();
  });
});

describe("epoch guard for in-flight replies", () => {
  it("invalidates a reply captured before a reset", () => {
    const startedAtEpoch = currentChatEpoch();
    expect(isChatEpochStale(startedAtEpoch)).toBe(false);
    const resetEpoch = nextChatEpoch();
    expect(resetEpoch).toBe(startedAtEpoch + 1);
    expect(currentChatEpoch()).toBe(resetEpoch);
    expect(isChatEpochStale(startedAtEpoch)).toBe(true);
    expect(isChatEpochStale(resetEpoch)).toBe(false);
  });
});

describe("saved history and day notes survive a reset", () => {
  it("never removes stored sessions or notes while checking/filtering/resetting", () => {
    const sessions = [{
      id: "s1",
      title: "old chat",
      createdAt: START,
      updatedAt: START + MIN,
      lookingFor: "anything",
      messages: [{ id: "m1", role: "user" as const, text: "old question" }],
    }];
    const notes = {
      version: 1 as const,
      migratedChatHistory: true,
      days: {
        "2026-12-08": {
          date: "2026-12-08",
          entries: [{ id: "n1", kind: "user" as const, text: "old note", createdAt: START }],
          updatedAt: START,
        },
      },
    };
    const historyRaw = JSON.stringify(sessions);
    const notesRaw = JSON.stringify(notes);
    window.localStorage.setItem(MIKE_CHAT_HISTORY_KEY, historyRaw);
    window.localStorage.setItem(MIKE_NOTES_STORAGE_KEY, notesRaw);
    window.localStorage.setItem("unrelated:key", "keep");

    expect(latestSessionUpdatedAt()).toBe(START + MIN);
    expect(lastNoteEntryAt(notes)).toBe(START);
    expect(lastNoteEntryAt(notes, "2026-12-08")).toBe(START);
    expect(isChatExpired(latestSessionUpdatedAt(), START + 31 * MIN)).toBe(true);
    expect(contextMessages([{ at: START }], { now: START + 30 * MIN })).toEqual([]);
    nextChatEpoch();

    expect(window.localStorage.getItem(MIKE_CHAT_HISTORY_KEY)).toBe(historyRaw);
    expect(window.localStorage.getItem(MIKE_NOTES_STORAGE_KEY)).toBe(notesRaw);
    expect(window.localStorage.getItem("unrelated:key")).toBe("keep");
    expect(loadSessions().map((s) => s.id)).toEqual(["s1"]);
    expect(loadSessions()[0]!.messages[0]!.text).toBe("old question");
  });
});
