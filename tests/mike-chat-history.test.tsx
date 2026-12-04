import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  loadSessions,
  saveSessions,
  createSession,
  autoTitleFromPrompt,
  saveActiveSessionId,
  loadActiveSessionId,
  rehydrateSessionMessages,
  serializeSuggestion,
  clearMikeChatHistory,
  mikeChatGeneration,
  MIKE_CHAT_ACTIVE_KEY,
  MIKE_CHAT_CLEARED_EVENT,
  MIKE_CHAT_HISTORY_KEY,
} from "../src/lib/mikeChatHistory";
import { MIKE_NOTES_STORAGE_KEY } from "../src/lib/mikeNotes";
import { cleanProfile } from "../src/lib/nutrientReference";
import { installLegacyRecipeBridge, removeLegacyRecipeBridge } from "./legacyRecipeBridge";

beforeEach(installLegacyRecipeBridge);
afterEach(removeLegacyRecipeBridge);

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

  it("round-trips published recipe nutrition and ratings and checks the saved ingredients against new exclusions", () => {
    const session = createSession();
    const recipe = {
      kind: "online" as const,
      id: "myplate-breakfast-bruschetta",
      title: "Avocado Breakfast Bruschetta",
      category: "Breakfast",
      image: "",
      ingredients: ["hard-boiled egg", "avocado", "whole-grain toast"],
      steps: ["Toast the bread and top with egg and avocado."],
      sourceName: "myplate.food",
      sourceUrl: "https://myplate.food/recipes/avocado-breakfast-bruschetta",
      nutritionBasis: "published" as const,
      rating: 4.7,
      ratingCount: 210,
      servings: 4,
      estimatedCalories: 396.55,
      proteinGrams: 17.37,
      carbGrams: 54.48,
      fatGrams: 12.93,
      fiberGrams: 7.44,
      micronutrients: [{ id: "calcium" as const, label: "Calcium", amount: 125, unit: "mg", pctOfReference: 10 }],
    };
    session.messages.push({ id: "m1", role: "mike", text: "Try the breakfast bruschetta.", suggestions: [serializeSuggestion(recipe)!] });
    saveSessions([session]);

    const [saved] = loadSessions();
    const profile = cleanProfile(null);
    expect(rehydrateSessionMessages(saved, profile, "none", [])[0].suggestions?.[0]).toMatchObject(recipe);
    expect(rehydrateSessionMessages(saved, profile, "vegan", [])[0].suggestions).toEqual([]);
  });

  it("persists and restores per-message food mode tags without breaking legacy untagged messages", () => {
    const session = createSession("dinner");
    session.messages.push(
      { id: "u1", role: "user", text: "Suggest something", lookingFor: "breakfast" },
      { id: "m1", role: "mike", text: "Breakfast picks.", lookingFor: "breakfast" },
      { id: "u2", role: "user", text: "Suggest something", lookingFor: "dinner" },
    );
    saveSessions([session]);
    const [loaded] = loadSessions();
    expect(loaded.messages.map((m) => m.lookingFor)).toEqual(["breakfast", "breakfast", "dinner"]);
    const hydrated = rehydrateSessionMessages(loaded, cleanProfile(null), "none", []);
    expect(hydrated.map((m) => m.lookingFor)).toEqual(["breakfast", "breakfast", "dinner"]);
  });
});

describe("leaving the Mike tab wipes the saved chat", () => {
  it("removes the saved conversation and its active pointer", () => {
    const s = createSession();
    s.messages.push({ id: "u1", role: "user", text: "lunch ideas" });
    saveSessions([s]);
    saveActiveSessionId(s.id);
    clearMikeChatHistory();
    expect(window.localStorage.getItem(MIKE_CHAT_HISTORY_KEY)).toBeNull();
    expect(window.localStorage.getItem(MIKE_CHAT_ACTIVE_KEY)).toBeNull();
    expect(loadSessions()).toEqual([]);
    expect(loadActiveSessionId()).toBeNull();
  });

  it("never touches the notes store or other keys", () => {
    const notes = JSON.stringify({ version: 1, migratedChatHistory: true, days: {} });
    window.localStorage.setItem(MIKE_NOTES_STORAGE_KEY, notes);
    window.localStorage.setItem("unrelated:key", "keep");
    saveSessions([createSession()]);
    clearMikeChatHistory();
    expect(window.localStorage.getItem(MIKE_NOTES_STORAGE_KEY)).toBe(notes);
    expect(window.localStorage.getItem("unrelated:key")).toBe("keep");
  });

  it("bumps the generation so a reply started before the wipe is stale", () => {
    const before = mikeChatGeneration();
    clearMikeChatHistory();
    expect(mikeChatGeneration()).toBe(before + 1);
    clearMikeChatHistory();
    expect(mikeChatGeneration()).toBe(before + 2);
  });

  it("tells a mounted chat to drop its copy", () => {
    const listener = vi.fn();
    window.addEventListener(MIKE_CHAT_CLEARED_EVENT, listener);
    clearMikeChatHistory();
    window.removeEventListener(MIKE_CHAT_CLEARED_EVENT, listener);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("does not throw when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() => clearMikeChatHistory()).not.toThrow();
  });

  it("a wipe on an empty store is harmless and still ends the saved conversation", () => {
    expect(() => clearMikeChatHistory()).not.toThrow();
    expect(loadSessions()).toEqual([]);
    expect(window.localStorage.getItem(MIKE_CHAT_HISTORY_KEY)).toBeNull();
  });
});
