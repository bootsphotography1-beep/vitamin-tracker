import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  loadSessions,
  saveSessions,
  createSession,
  autoTitleFromPrompt,
  saveActiveSessionId,
  loadActiveSessionId,
  rehydrateSessionMessages,
  MIKE_CHAT_HISTORY_KEY,
} from "../src/lib/mikeChatHistory";
import { cleanProfile } from "../src/lib/nutrientReference";

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("mike chat history", () => {
  it("saves and restores sessions", () => {
    const s = createSession();
    s.messages.push({ id: "u1", role: "user", text: "hello" });
    s.title = autoTitleFromPrompt("hello");
    saveSessions([s]);
    const loaded = loadSessions();
    expect(loaded.length).toBe(1);
    expect(loaded[0].messages.length).toBe(1);
  });
  it("active id persists", () => {
    saveActiveSessionId("abc");
    expect(loadActiveSessionId()).toBe("abc");
  });
  it("corrupt resilience", () => {
    window.localStorage.setItem(MIKE_CHAT_HISTORY_KEY, "{bad");
    expect(loadSessions()).toEqual([]);
  });

  it("preserves readable messages and rejects malformed recipes from saved data", () => {
    window.localStorage.setItem(MIKE_CHAT_HISTORY_KEY, JSON.stringify([{
      id: "damaged",
      messages: [
        null,
        { id: "u1", role: "user", text: "A quick snack" },
        {
          id: "m1",
          role: "mike",
          text: "Here is an idea.",
          suggestions: [
            { kind: "ai", id: "bad", title: "Unusable" },
            { kind: "curated", recipeId: "apple-peanut-butter-cinnamon-crunch" },
          ],
        },
      ],
    }]));
    const [session] = loadSessions();
    expect(session.messages.map(({ id }) => id)).toEqual(["u1", "m1"]);
    expect(session.messages[1].suggestions).toEqual([
      { kind: "curated", recipeId: "apple-peanut-butter-cinnamon-crunch" },
    ]);
  });

  it("rehydrates curated cards against the current exclusions on each read", () => {
    const session = createSession();
    session.messages.push({
      id: "m1",
      role: "mike",
      text: "Try the apple and peanut butter snack.",
      suggestions: [{ kind: "curated", recipeId: "apple-peanut-butter-cinnamon-crunch" }],
    });
    saveSessions([session]);
    const [saved] = loadSessions();
    const profile = cleanProfile(null);
    expect(rehydrateSessionMessages(saved, profile, "none", [])[0].suggestions).toHaveLength(1);
    const [filtered] = rehydrateSessionMessages(saved, profile, "none", ["peanuts"]);
    expect(filtered.suggestions).toHaveLength(0);
    expect(filtered.text).toContain("are hidden");
    expect(filtered.text).not.toContain("peanut butter");
  });
});
