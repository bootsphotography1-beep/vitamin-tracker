// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GETTING_STARTED_EVENT,
  GETTING_STARTED_STORAGE_KEY,
  buildGettingStartedState,
  consumePendingPreferencesSubpage,
  dismissGettingStarted,
  hasNutritionProfileTargets,
  hasSentMikeChatHistory,
  readGettingStartedSignals,
  recordChatSent,
  recordMeasuringGuideOpened,
  recordTrendsOpened,
  resetGettingStartedForTests,
  setPendingPreferencesSubpage,
} from "../src/lib/gettingStartedModel";
import { saveSessions, type MikeChatSession } from "../src/lib/mikeChatHistory";

const PENDING_PREFERENCES_SUBPAGE_KEY = "mike:pending-preferences-subpage";

function makeSession(messages: MikeChatSession["messages"]): MikeChatSession {
  return {
    id: "chat-test-1",
    title: "Test chat",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    lookingFor: "anything",
    messages,
  };
}

describe("gettingStartedModel", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetGettingStartedForTests();
    consumePendingPreferencesSubpage();
  });

  afterEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetGettingStartedForTests();
    consumePendingPreferencesSubpage();
  });

  describe("fresh new user state", () => {
    it("returns 5 incomplete ordered steps and visible checklist without faking completion", () => {
      const state = buildGettingStartedState({
        profile: {},
        diaryCount: 0,
      });

      expect(state.totalCount).toBe(5);
      expect(state.completedCount).toBe(0);
      expect(state.allDone).toBe(false);
      expect(state.dismissed).toBe(false);
      expect(state.visible).toBe(true);

      expect(state.steps.map((s) => s.id)).toEqual([
        "targets",
        "first-meal",
        "weigh-measure",
        "trends",
        "ask-mike",
      ]);
      expect(state.steps.map((s) => s.number)).toEqual([1, 2, 3, 4, 5]);
      for (const step of state.steps) {
        expect(step.done).toBe(false);
        expect(step.title.trim().length).toBeGreaterThan(0);
        expect(step.actionLabel.trim().length).toBeGreaterThan(0);
        expect(step.actionAriaLabel.trim().length).toBeGreaterThan(0);
      }
    });
  });

  describe("real app-data derivation", () => {
    it("derives Step 1 (targets) only from real nutrition target fields, never name alone", () => {
      expect(hasNutritionProfileTargets(null)).toBe(false);
      expect(hasNutritionProfileTargets(undefined)).toBe(false);
      expect(hasNutritionProfileTargets({})).toBe(false);
      expect(hasNutritionProfileTargets({ firstName: "Alex" })).toBe(false);

      expect(
        buildGettingStartedState({ profile: { firstName: "Alex" }, diaryCount: 0 }).steps[0].done,
      ).toBe(false);

      const targetProfiles = [
        { sex: "female" as const },
        { age: 30 },
        { ageBand: "19-30" as const },
        { heightCm: 170 },
        { weightKg: 65 },
        { activity: "moderate" as const },
        { goal: "maintain" as const },
        { goalDeltaKg: 0 },
        { goalPaceKgPerWeek: 0.5 },
      ];

      for (const profile of targetProfiles) {
        expect(hasNutritionProfileTargets(profile)).toBe(true);
        const state = buildGettingStartedState({ profile, diaryCount: 0 });
        expect(state.steps[0].done).toBe(true);
      }
    });

    it("derives Step 2 (first-meal) from diaryCount > 0", () => {
      expect(buildGettingStartedState({ profile: {}, diaryCount: 0 }).steps[1].done).toBe(false);
      expect(buildGettingStartedState({ profile: {}, diaryCount: -1 }).steps[1].done).toBe(false);
      expect(buildGettingStartedState({ profile: {}, diaryCount: 1 }).steps[1].done).toBe(true);
      expect(buildGettingStartedState({ profile: {}, diaryCount: 3 }).steps[1].done).toBe(true);
    });

    it("derives Step 5 (ask-mike) from mikeChatHistory user messages or recordChatSent()", () => {
      expect(hasSentMikeChatHistory([])).toBe(false);
      expect(
        hasSentMikeChatHistory([
          makeSession([{ id: "m1", role: "mike", text: "Hi, I'm Mike." }]),
        ]),
      ).toBe(false);
      expect(
        hasSentMikeChatHistory([
          makeSession([
            { id: "m1", role: "mike", text: "Hi!" },
            { id: "u1", role: "user", text: "What is high in iron?" },
          ]),
        ]),
      ).toBe(true);

      // Persisted mike-only session does not mark Step 5 done.
      saveSessions([makeSession([{ id: "m1", role: "mike", text: "Welcome!" }])]);
      expect(buildGettingStartedState({ profile: {}, diaryCount: 0 }).steps[4].done).toBe(false);

      // Persisted session with a user message marks Step 5 done via real chat history.
      saveSessions([
        makeSession([
          { id: "u1", role: "user", text: "Suggest a high-protein breakfast" },
          { id: "m2", role: "mike", text: "Try oatmeal with Greek yogurt." },
        ]),
      ]);
      expect(buildGettingStartedState({ profile: {}, diaryCount: 0 }).steps[4].done).toBe(true);

      // Empty chat history + recordChatSent() also marks Step 5 done.
      window.localStorage.clear();
      expect(buildGettingStartedState({ profile: {}, diaryCount: 0 }).steps[4].done).toBe(false);
      recordChatSent();
      expect(buildGettingStartedState({ profile: {}, diaryCount: 0 }).steps[4].done).toBe(true);
    });
  });

  describe("localStorage signals, events, dismissal, and completion", () => {
    it("persists versioned JSON, dispatches change events, and is idempotent on repeat calls", () => {
      const listener = vi.fn();
      window.addEventListener(GETTING_STARTED_EVENT, listener);
      try {
        recordMeasuringGuideOpened();
        expect(listener).toHaveBeenCalledTimes(1);
        recordMeasuringGuideOpened();
        expect(listener).toHaveBeenCalledTimes(1);

        recordTrendsOpened();
        expect(listener).toHaveBeenCalledTimes(2);
        recordTrendsOpened();
        expect(listener).toHaveBeenCalledTimes(2);

        recordChatSent();
        expect(listener).toHaveBeenCalledTimes(3);
        recordChatSent();
        expect(listener).toHaveBeenCalledTimes(3);

        dismissGettingStarted();
        expect(listener).toHaveBeenCalledTimes(4);
        dismissGettingStarted();
        expect(listener).toHaveBeenCalledTimes(4);

        const raw = window.localStorage.getItem(GETTING_STARTED_STORAGE_KEY);
        expect(raw).toBeTruthy();
        expect(JSON.parse(raw as string)).toEqual({
          version: 1,
          measuringGuideOpened: true,
          trendsOpened: true,
          chatSent: true,
          dismissed: true,
        });
      } finally {
        window.removeEventListener(GETTING_STARTED_EVENT, listener);
      }
    });

    it("dismissGettingStarted hides the checklist without faking step completion", () => {
      dismissGettingStarted();
      const state = buildGettingStartedState({ profile: {}, diaryCount: 0 });

      expect(state.dismissed).toBe(true);
      expect(state.visible).toBe(false);
      expect(state.allDone).toBe(false);
      expect(state.completedCount).toBe(0);
      expect(state.steps.every((step) => step.done === false)).toBe(true);
    });

    it("completing all 5 steps sets allDone: true and visible: false even when dismissed is false", () => {
      recordMeasuringGuideOpened();
      recordTrendsOpened();
      recordChatSent();

      const state = buildGettingStartedState({
        profile: { age: 28, sex: "male" },
        diaryCount: 2,
      });

      expect(state.completedCount).toBe(5);
      expect(state.allDone).toBe(true);
      expect(state.dismissed).toBe(false);
      expect(state.visible).toBe(false);
      expect(state.steps.every((step) => step.done)).toBe(true);
    });
  });

  describe("defensive storage handling", () => {
    it("degrades safely to all false for corrupted, non-object, wrong-version, and non-boolean values", () => {
      const invalidPayloads = [
        "{not valid json",
        "[]",
        "null",
        '"string"',
        "42",
        JSON.stringify({
          version: 99,
          measuringGuideOpened: true,
          trendsOpened: true,
          chatSent: true,
          dismissed: true,
        }),
        JSON.stringify({
          version: "1",
          measuringGuideOpened: true,
        }),
        JSON.stringify({
          version: 1,
          measuringGuideOpened: "yes",
          trendsOpened: 1,
          chatSent: {},
          dismissed: ["true"],
        }),
      ];

      for (const payload of invalidPayloads) {
        window.localStorage.setItem(GETTING_STARTED_STORAGE_KEY, payload);
        expect(() => readGettingStartedSignals()).not.toThrow();
        expect(readGettingStartedSignals(), `payload: ${payload}`).toEqual({
          measuringGuideOpened: false,
          trendsOpened: false,
          chatSent: false,
          dismissed: false,
        });
      }
    });
  });

  describe("pending Preferences subpage helper", () => {
    it("returns 'profile' once after setPendingPreferencesSubpage('profile') and null on second consume", () => {
      expect(consumePendingPreferencesSubpage()).toBeNull();

      setPendingPreferencesSubpage("profile");
      expect(window.sessionStorage.getItem(PENDING_PREFERENCES_SUBPAGE_KEY)).toBe("profile");

      expect(consumePendingPreferencesSubpage()).toBe("profile");
      expect(window.sessionStorage.getItem(PENDING_PREFERENCES_SUBPAGE_KEY)).toBeNull();
      expect(consumePendingPreferencesSubpage()).toBeNull();
    });

    it("recovers from sessionStorage and ignores invalid subpage values", () => {
      window.sessionStorage.setItem(PENDING_PREFERENCES_SUBPAGE_KEY, "profile");
      expect(consumePendingPreferencesSubpage()).toBe("profile");
      expect(consumePendingPreferencesSubpage()).toBeNull();

      window.sessionStorage.setItem(PENDING_PREFERENCES_SUBPAGE_KEY, "unknown");
      expect(consumePendingPreferencesSubpage()).toBeNull();
      expect(window.sessionStorage.getItem(PENDING_PREFERENCES_SUBPAGE_KEY)).toBeNull();
    });
  });
});
