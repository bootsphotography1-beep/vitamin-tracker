import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  dailyReminderLine,
  buildDailyReminderItems,
  DAILY_REMINDER_KEY,
  defaultDailyReminder,
  effectiveReminderTime,
  loadDailyReminder,
  loadOpenHours,
  OPEN_HOURS_KEY,
  recordAppOpenHour,
  saveDailyReminder,
  suggestFirstReminderTime,
  usualOpenHour,
  type DailyReminderSettings,
  type OpenHourEntry,
} from "../src/lib/dailyReminder";
import { defaultSchedule } from "../src/lib/reminderSchedule";
import { resetScreenTrackingForTests, startScreenTracking } from "../src/lib/screenTracking";
import { onAnalyticsEvent, resetAnalyticsForTests, type AnalyticsRecord } from "../src/lib/analytics";
import type { DiaryEntry } from "../src/lib/storage";

function makeDiaryEntry(date: string, id = "entry-1"): DiaryEntry {
  return {
    id,
    date,
    meal: "breakfast",
    foodId: "oats",
    grams: 50,
    createdAt: Date.now(),
  };
}

describe("dailyReminder", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 8, 7, 0, 0));
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("suggestFirstReminderTime", () => {
    it("rounds the first log time down to the hour", () => {
      expect(suggestFirstReminderTime(new Date(2026, 11, 8, 8, 12))).toEqual({ hour: 8, minute: 0 });
      expect(suggestFirstReminderTime(new Date(2026, 11, 8, 0, 59))).toEqual({ hour: 0, minute: 0 });
      expect(suggestFirstReminderTime(new Date(2026, 11, 8, 23, 45))).toEqual({ hour: 23, minute: 0 });
    });
  });

  describe("storage and corruption handling", () => {
    it("round-trips valid settings", () => {
      const settings: DailyReminderSettings = {
        enabled: true,
        hour: 9,
        minute: 30,
        source: "manual",
        enabledAt: 1_700_000_000_000,
      };
      expect(saveDailyReminder(settings)).toBe(true);
      expect(loadDailyReminder()).toEqual(settings);
    });

    it("returns default disabled when storage is corrupt or invalid", () => {
      localStorage.setItem(DAILY_REMINDER_KEY, "{not-json");
      expect(loadDailyReminder()).toEqual(defaultDailyReminder());

      localStorage.setItem(
        DAILY_REMINDER_KEY,
        JSON.stringify({ enabled: true, hour: 25, minute: 0, source: "first-log", enabledAt: 100 }),
      );
      expect(loadDailyReminder()).toEqual(defaultDailyReminder());

      localStorage.setItem(
        DAILY_REMINDER_KEY,
        JSON.stringify({ enabled: true, hour: 8, minute: 60, source: "first-log", enabledAt: 100 }),
      );
      expect(loadDailyReminder()).toEqual(defaultDailyReminder());

      localStorage.setItem(
        DAILY_REMINDER_KEY,
        JSON.stringify({ enabled: true, hour: 8, minute: 0, source: "bogus", enabledAt: 100 }),
      );
      expect(loadDailyReminder()).toEqual(defaultDailyReminder());

      localStorage.setItem(
        DAILY_REMINDER_KEY,
        JSON.stringify({ enabled: true, hour: 8, minute: 0, source: "first-log", enabledAt: -5 }),
      );
      expect(loadDailyReminder()).toEqual(defaultDailyReminder());
    });

    it("handles localStorage read/write exceptions gracefully", () => {
      vi.spyOn(window.localStorage, "getItem").mockImplementation(() => {
        throw new Error("storage blocked");
      });
      vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
        throw new Error("quota exceeded");
      });
      expect(loadDailyReminder()).toEqual(defaultDailyReminder());
      expect(saveDailyReminder(defaultDailyReminder())).toBe(false);
    });
  });

  describe("recordAppOpenHour & usualOpenHour", () => {
    it("requires at least 3 distinct days in the last 14 days", () => {
      const now = new Date(2026, 11, 8, 12, 0);
      const twoDays: OpenHourEntry[] = [
        { dayKey: "2026-12-07", hour: 9 },
        { dayKey: "2026-12-07", hour: 9 },
        { dayKey: "2026-12-08", hour: 9 },
      ];
      expect(usualOpenHour(twoDays, now)).toBeNull();

      const threeDays: OpenHourEntry[] = [
        ...twoDays,
        { dayKey: "2026-12-06", hour: 9 },
      ];
      expect(usualOpenHour(threeDays, now)).toBe(9);
    });

    it("ignores entries older than 14 days", () => {
      const now = new Date(2026, 11, 20, 12, 0);
      const stale: OpenHourEntry[] = [
        { dayKey: "2026-12-01", hour: 8 },
        { dayKey: "2026-12-02", hour: 8 },
        { dayKey: "2026-12-03", hour: 8 },
      ];
      expect(usualOpenHour(stale, now)).toBeNull();
    });

    it("prunes entries older than 30 days and caps at 60 entries", () => {
      localStorage.setItem(
        OPEN_HOURS_KEY,
        JSON.stringify([{ dayKey: "2026-10-01", hour: 7 }]),
      );
      for (let i = 0; i < 65; i++) {
        const dayOffset = Math.floor(i / 3);
        const hour = 7 + (i % 3);
        recordAppOpenHour(new Date(2026, 10, 15 + dayOffset, hour, 15));
      }
      const stored = loadOpenHours();
      expect(stored.length).toBeLessThanOrEqual(60);
      expect(stored.some((e) => e.dayKey === "2026-10-01")).toBe(false);
    });
  });

  describe("effectiveReminderTime", () => {
    const openHours: OpenHourEntry[] = [
      { dayKey: "2026-12-05", hour: 10 },
      { dayKey: "2026-12-06", hour: 10 },
      { dayKey: "2026-12-07", hour: 10 },
    ];

    it("keeps settings time on days 1-3 and switches to usualOpenHour on day 4", () => {
      const enabledAt = new Date(2026, 11, 5, 8, 0).getTime();
      const settings: DailyReminderSettings = {
        enabled: true,
        hour: 8,
        minute: 0,
        source: "first-log",
        enabledAt,
      };

      // Day 3 (Dec 7) -> still first-log time
      expect(effectiveReminderTime(settings, openHours, new Date(2026, 11, 7, 12, 0))).toEqual({
        hour: 8,
        minute: 0,
        source: "first-log",
      });

      // Day 4 (Dec 8) -> adapts to usualOpenHour (10:00)
      expect(effectiveReminderTime(settings, openHours, new Date(2026, 11, 8, 7, 0))).toEqual({
        hour: 10,
        minute: 0,
        source: "usual-open",
      });
    });

    it("respects manual override even on day 4+", () => {
      const settings: DailyReminderSettings = {
        enabled: true,
        hour: 7,
        minute: 30,
        source: "manual",
        enabledAt: new Date(2026, 11, 1, 8, 0).getTime(),
      };
      expect(effectiveReminderTime(settings, openHours, new Date(2026, 11, 8, 7, 0))).toEqual({
        hour: 7,
        minute: 30,
        source: "manual",
      });
    });
  });

  describe("buildDailyReminderItems", () => {
    const baseSettings: DailyReminderSettings = {
      enabled: true,
      hour: 8,
      minute: 0,
      source: "first-log",
      enabledAt: new Date(2026, 11, 8, 7, 0).getTime(),
    };

    it("returns [] when disabled", () => {
      expect(
        buildDailyReminderItems({
          settings: { ...baseSettings, enabled: false },
          openHours: [],
          diary: [],
          now: new Date(2026, 11, 8, 7, 0),
          streakDays: 2,
        }),
      ).toEqual([]);
    });

    it("builds 7 days of items with streak copy and skips today after a real log", () => {
      const now = new Date(2026, 11, 8, 7, 0);
      const itemsNoLog = buildDailyReminderItems({
        settings: baseSettings,
        openHours: [],
        diary: [makeDiaryEntry("2026-12-08", "demo-1")],
        now,
        streakDays: 1,
      });
      expect(itemsNoLog).toHaveLength(7);
      expect(itemsNoLog[0]).toMatchObject({
        id: "daily@2026-12-08",
        title: "Mike",
        body: "Morning! Day 2 starts with breakfast. One tap keeps your streak.",
      });

      const itemsLoggedToday = buildDailyReminderItems({
        settings: baseSettings,
        openHours: [],
        diary: [makeDiaryEntry("2026-12-08", "real-1")],
        now,
        streakDays: 0,
      });
      expect(itemsLoggedToday).toHaveLength(6);
      expect(itemsLoggedToday[0]?.id).toBe("daily@2026-12-09");
      expect(itemsLoggedToday[0]?.body).toBe("A new day: log one meal to start a streak.");
    });

    it("only the next reminder names the streak day; later ones don't guess it", () => {
      const now = new Date(2026, 11, 8, 7, 0);
      const items = buildDailyReminderItems({
        settings: baseSettings,
        openHours: [],
        diary: [makeDiaryEntry("2026-12-08", "real-1")],
        now,
        streakDays: 3,
      });
      expect(items[0]).toMatchObject({ id: "daily@2026-12-09", body: "Morning! Day 4 starts with breakfast. One tap keeps your streak." });
      expect(items[1]?.body).toBe("Morning! Log breakfast in one tap.");
      expect(items.slice(1).every((item) => !/Day \d/.test(item.body))).toBe(true);
    });

    it("marks items as the daily kind the native plugin accepts, with a meal deep link where there is one", () => {
      const now = new Date(2026, 11, 8, 7, 0);
      const breakfast = buildDailyReminderItems({ settings: baseSettings, openHours: [], diary: [], now, streakDays: 1 });
      expect(breakfast[0]).toMatchObject({ kind: "daily", mealSlot: "breakfast", privacyMode: "progress" });
      const snack = buildDailyReminderItems({
        settings: { ...baseSettings, hour: 15, minute: 0, source: "manual" }, openHours: [], diary: [], now, streakDays: 1,
      });
      expect(snack[0]?.kind).toBe("daily");
      expect(snack[0]).not.toHaveProperty("mealSlot");
      const hidden = buildDailyReminderItems({ settings: baseSettings, openHours: [], diary: [], now, streakDays: 1, privacyMode: "private" });
      expect(hidden.every((item) => item.privacyMode === "private")).toBe(true);
    });

    it("names the meal, never a time-of-day label", () => {
      expect(dailyReminderLine(21, 0, 2)).toBe("Evening! Day 2 starts with a snack. One tap keeps your streak.");
      expect(dailyReminderLine(15, 0, null)).toBe("Afternoon! Log a snack in one tap.");
      expect(dailyReminderLine(12, 30, 5)).toBe("Afternoon! Day 5 starts with lunch. One tap keeps your streak.");
      expect(dailyReminderLine(8, 0, 0)).toBe("A new day: log one meal to start a streak.");
    });

    it("skips items that fall inside quiet hours when a schedule is provided", () => {
      const schedule = defaultSchedule("America/Chicago"); // quietFrom 21:30, quietUntil 07:00
      const items = buildDailyReminderItems({
        settings: { ...baseSettings, hour: 22, minute: 0, source: "manual" },
        openHours: [],
        diary: [],
        now: new Date(2026, 11, 8, 7, 0),
        streakDays: 3,
        schedule,
      });
      expect(items).toEqual([]);
    });
  });

  describe("screenTracking recordOpen integration", () => {
    it("records open hours on cold start and foreground without sending them to analytics", () => {
      resetAnalyticsForTests();
      resetScreenTrackingForTests();
      const events: AnalyticsRecord[] = [];
      onAnalyticsEvent((e) => events.push(e));
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });

      startScreenTracking();
      expect(loadOpenHours()).toEqual([{ dayKey: "2026-12-08", hour: 7 }]);

      // Background then return at 18:15
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      vi.setSystemTime(new Date(2026, 11, 8, 18, 15, 0));
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      document.dispatchEvent(new Event("visibilitychange"));

      expect(loadOpenHours()).toEqual([
        { dayKey: "2026-12-08", hour: 7 },
        { dayKey: "2026-12-08", hour: 18 },
      ]);
      expect(events.some((e) => JSON.stringify(e.properties).includes("open-hours"))).toBe(false);
    });
  });
});
