import { beforeEach, describe, expect, it } from "vitest";
import {
  CHRONOLOGY_REFERENCE_DATES,
  REMINDERS_STORAGE_KEY,
  chronologyIssue,
  defaultSchedule,
  isValidLeadMinutes,
  loadReminders,
  migrateReminders,
  normaliseLeadMinutes,
  saveReminders,
  validateSchedule,
  type ReminderSchedule,
} from "../src/lib/reminderSchedule";
import { STORAGE_KEY, loadState, saveState, defaultState } from "../src/lib/storage";
import { MAX_LEAD_MINUTES, MIN_LEAD_MINUTES } from "../src/data/planVersions";

/** The rhythm editor's own rules: the user's order is never rewritten, an
 *  overnight meal is marked explicitly, and the reminder state persists
 *  without ever touching the diary. */

const VALID: ReminderSchedule = {
  id: "schedule-test",
  meals: [
    { id: "meal-breakfast", name: "Breakfast", time: "08:00", dayOffset: 0, enabled: true },
    { id: "meal-lunch", name: "Lunch", time: "12:30", dayOffset: 0, enabled: true },
    { id: "meal-dinner", name: "Dinner", time: "18:30", dayOffset: 0, enabled: true },
  ],
  bedtime: "22:30",
  quietFrom: "21:30",
  quietUntil: "07:00",
  timeZone: "America/Denver",
  revision: 3,
  savedAt: 0,
};

describe("schedule validation", () => {
  it("accepts a complete schedule", () => {
    expect(validateSchedule(VALID)).toEqual([]);
  });

  it("reports a missing meal, a bad time, a bad zone and an empty name", () => {
    const issues = validateSchedule({
      ...VALID,
      meals: [{ id: "m1", name: "  ", time: "25:00", dayOffset: 0, enabled: true }],
      timeZone: "Mars/Olympus",
    });
    const fields = issues.map((i) => i.field);
    expect(fields).toContain("meals");
    expect(fields).toContain("time");
    expect(fields).toContain("timeZone");
  });

  it("requires at least one meal", () => {
    const issues = validateSchedule({ ...VALID, meals: [] });
    expect(issues.some((i) => i.field === "meals")).toBe(true);
  });

  it("uses AM and PM in user-facing validation for meals, bedtime and quiet hours", () => {
    const issues = validateSchedule({
      ...VALID,
      meals: [{ ...VALID.meals[0], time: "25:00" }],
      bedtime: "23:92",
      quietFrom: "24:30",
    });
    expect(issues.map((issue) => issue.message)).toEqual([
      "Use a time like 8:00 AM.",
      "Use a time like 10:30 PM for bedtime.",
      "Use times like 9:30 PM and 7:00 AM for quiet hours.",
    ]);
  });

  it("keeps the user's own order and never reorders it by clock", () => {
    const schedule: ReminderSchedule = {
      ...VALID,
      meals: [
        { id: "meal-a", name: "Breakfast", time: "08:00", dayOffset: 0, enabled: true },
        { id: "meal-b", name: "Dinner", time: "02:00", dayOffset: 1, enabled: true },
      ],
    };
    expect(validateSchedule(schedule)).toEqual([]);
    expect(schedule.meals.map((m) => m.id)).toEqual(["meal-a", "meal-b"]);
  });

  it("asks for an explicit next-day marker instead of accepting a reversed order", () => {
    const reversed: ReminderSchedule = {
      ...VALID,
      meals: [
        { id: "meal-a", name: "Breakfast", time: "08:00", dayOffset: 0, enabled: true },
        { id: "meal-b", name: "Dinner", time: "02:00", dayOffset: 0, enabled: true },
      ],
    };
    const issue = chronologyIssue(reversed);
    expect(issue).not.toBeNull();
    expect(issue!.field).toBe("chronology");
    expect(issue!.mealIndex).toBe(1);
    expect(issue!.message).toMatch(/next day/i);
  });

  it("checks the order against both daylight-saving regimes", () => {
    expect(CHRONOLOGY_REFERENCE_DATES.length).toBe(2);
    expect(chronologyIssue(VALID)).toBeNull();
  });

  it("bounds the lead time to a positive range", () => {
    expect(isValidLeadMinutes(60)).toBe(true);
    expect(isValidLeadMinutes(0)).toBe(false);
    expect(isValidLeadMinutes(-30)).toBe(false);
    expect(isValidLeadMinutes(MAX_LEAD_MINUTES + 1)).toBe(false);
    expect(normaliseLeadMinutes(0)).toBe(MIN_LEAD_MINUTES);
    expect(normaliseLeadMinutes(10_000)).toBe(MAX_LEAD_MINUTES);
    expect(normaliseLeadMinutes(Number.NaN)).toBe(60);
  });

  it("offers an editable example schedule that is not saved yet", () => {
    const schedule = defaultSchedule("America/Denver");
    expect(schedule.revision).toBe(0);
    expect(schedule.meals.map((m) => m.name)).toEqual(["Breakfast", "Lunch", "Dinner"]);
    expect(schedule.quietFrom).toBe("21:30");
    expect(schedule.quietUntil).toBe("07:00");
  });
});

describe("reminder persistence", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("round-trips through its own storage key", () => {
    const state = migrateReminders({
      schedule: VALID,
      consent: { version: "bloom-meal-reminders-consent-1", granted: true, grantedAt: 1, revokedAt: null },
      preferences: { leadMinutes: 45 },
      ledger: {},
      pausedDates: ["2026-11-16"],
      planRevision: 2,
      inputRevision: "abc",
    });
    expect(saveReminders(state)).toBeNull();
    const loaded = loadReminders();
    expect(loaded.error).toBeNull();
    expect(loaded.state.schedule?.meals).toHaveLength(3);
    expect(loaded.state.preferences.leadMinutes).toBe(45);
    expect(loaded.state.consent.granted).toBe(true);
    expect(loaded.state.pausedDates).toEqual(["2026-11-16"]);
  });

  it("fails closed to safe defaults when the stored state is unreadable", () => {
    window.localStorage.setItem(REMINDERS_STORAGE_KEY, "{not json");
    const loaded = loadReminders();
    expect(loaded.error).toMatch(/unreadable/i);
    expect(loaded.state.schedule).toBeNull();
    expect(loaded.state.consent.granted).toBe(false);
    expect(loaded.state.ledger).toEqual({});
  });

  it("drops broken rows instead of trusting them", () => {
    const migrated = migrateReminders({
      schedule: {
        ...VALID,
        meals: [
          { id: "ok", name: "Breakfast", time: "08:00", dayOffset: 0, enabled: true },
          { id: "bad-time", name: "Lunch", time: "99:99", dayOffset: 0, enabled: true },
          { name: "No id", time: "12:00", dayOffset: 0, enabled: true },
        ],
      },
      preferences: { leadMinutes: -5 },
      ledger: { "key-a": { occurrenceKey: "key-a", state: "offered", candidateIndex: 0 } },
    });
    expect(migrated.schedule?.meals).toHaveLength(1);
    expect(migrated.preferences.leadMinutes).toBe(60);
    expect(migrated.ledger["key-a"].state).toBe("offered");
  });

  it("never touches the diary or the custom foods", () => {
    const diary = saveState({
      ...defaultState(),
      diary: [
        {
          id: "e1",
          date: "2026-11-16",
          foodId: "usda-173904",
          grams: 40,
          name: "Rolled oats, dry",
          meal: "breakfast",
          addedAt: 1,
        },
      ],
      customFoods: [
        {
          id: "custom-1",
          name: "My drink",
          servingGrams: 240,
          servingLabel: "1 serving",
          perServing: { energy: 160 },
          createdAt: 2,
        },
      ],
    });
    expect(diary).toBeNull();

    saveReminders(migrateReminders({ schedule: VALID }));

    const reloaded = loadState();
    expect(reloaded.state.diary).toHaveLength(1);
    expect(reloaded.state.customFoods).toHaveLength(1);
    expect(reloaded.state.diary[0].foodId).toBe("usda-173904");
    expect(reloaded.state.customFoods[0].name).toBe("My drink");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeTruthy();
  });
});
