import { describe, expect, it } from "vitest";
import {
  buildDailyCheckInScheduleItems,
  buildMealCheckInWidgetSnapshot,
  buildMissedMealScheduleItems,
  NOTIFICATION_PRIVACY_KEY,
  type MealCheckInInputs,
} from "../src/lib/mealCheckInNotifications";
import { defaultSchedule } from "../src/lib/reminderSchedule";
import type { DiaryEntry } from "../src/lib/storage";
import type { DailyCheckInEntry } from "../src/lib/dailyCheckIn";

const TODAY = "2026-11-16";
const TOMORROW = "2026-11-17";

function input(overrides: Partial<MealCheckInInputs> = {}): MealCheckInInputs {
  return {
    schedule: defaultSchedule("UTC"),
    diary: [],
    energyLogged: 656,
    energyTarget: 2_000,
    streakDays: 3,
    privacyMode: "progress",
    now: new Date(`${TODAY}T13:20:00Z`),
    ...overrides,
  };
}

function entry(meal: DiaryEntry["meal"], date = TODAY, id: string = meal): DiaryEntry {
  return { id, date, meal, foodId: "banana", name: "Banana", grams: 110, addedAt: 1 };
}

describe("meal check-in widget snapshot", () => {
  it("marks lunch as passing once the window opens with the real window and daily totals", () => {
    const snapshot = buildMealCheckInWidgetSnapshot(input({ diary: [entry("breakfast"), entry("lunch", TODAY, "demo-lunch")] }));
    expect(snapshot).toEqual({
      headline: "Lunch window is passing",
      timeRange: "12:30 PM – 3:00 PM",
      mealSlot: "lunch",
      mealsLogged: 1,
      energyLogged: 656,
      energyTarget: 2_000,
      streakDays: 3,
      privacyMode: "progress",
      footer: "1 of 3 meals logged today · 656 kcal",
      validUntil: Date.parse(`${TODAY}T15:00:00Z`),
    });
  });

  it("pins the passing boundaries: 30 min in, 45 min reminder, 120 min wide", () => {
    const at = (clock: string) => new Date(`${TODAY}T${clock}:00Z`);
    const headline = (clock: string) => buildMealCheckInWidgetSnapshot(input({ now: at(clock) })).headline;

    // Lunch is at 12:30, so it starts passing at 13:00 and ends at 15:00.
    expect(headline("12:59")).toBe("Lunch check-in coming up");
    expect(headline("13:00")).toBe("Lunch window is passing");
    expect(headline("13:15")).toBe("Lunch window is passing");
    expect(headline("14:30")).toBe("Lunch window is passing");
    expect(headline("15:00")).toBe("Dinner check-in coming up");

    const before = buildMealCheckInWidgetSnapshot(input({ now: at("12:59") }));
    expect(before.timeRange).toBe("12:30 PM – 3:00 PM");
    expect(before.validUntil).toBe(Date.parse(`${TODAY}T13:00:00Z`));

    const passing = buildMealCheckInWidgetSnapshot(input({ now: at("13:00") }));
    expect(passing.timeRange).toBe("12:30 PM – 3:00 PM");
    expect(passing.validUntil).toBe(Date.parse(`${TODAY}T15:00:00Z`));

    // The reminder itself still fires at meal time + 45 min.
    expect(buildMissedMealScheduleItems(input({ now: at("13:01") }))).toContainEqual(expect.objectContaining({
      id: `lunch@${TODAY}`,
      fireAt: `${TODAY}T13:15:00.000Z`,
    }));
  });

  it("does not let a snack, duplicate entry or tomorrow's logs inflate today's meal count", () => {
    const snapshot = buildMealCheckInWidgetSnapshot(input({
      energyLogged: null,
      diary: [entry("breakfast"), entry("breakfast", TODAY, "b2"), entry("snacks"), entry("lunch", TOMORROW)],
    }));
    expect(snapshot.mealsLogged).toBe(1);
    expect(snapshot.footer).toBe("1 of 3 meals logged today · — kcal");
  });

  it("knows when all three meals were logged", () => {
    const snapshot = buildMealCheckInWidgetSnapshot(input({ diary: [entry("breakfast"), entry("lunch"), entry("dinner")] }));
    expect(snapshot.headline).toBe("All meals logged today");
    expect(snapshot.mealSlot).toBeNull();
  });

  it("stays generic in private, even with a passing check-in", () => {
    expect(NOTIFICATION_PRIVACY_KEY).toBe("mike:notification-privacy:v1");
    expect(buildMealCheckInWidgetSnapshot(input({ privacyMode: "private", diary: [entry("breakfast")] }))).toEqual({
      headline: "Your meal idea is ready.",
      timeRange: null,
      mealSlot: null,
      mealsLogged: null,
      energyLogged: null,
      energyTarget: null,
      streakDays: null,
      privacyMode: "private",
      footer: "Open Mike to see it.",
    });
  });

  it("offers the next usable window after a pause", () => {
    const snapshot = buildMealCheckInWidgetSnapshot(input({ pausedDates: [TODAY] }));
    expect(snapshot.headline).toBe("Breakfast tomorrow");
  });
});

describe("pending missed-meal check-ins", () => {
  it("does not schedule from the preview defaults", () => {
    expect(buildMissedMealScheduleItems(input({ schedule: null }))).toEqual([]);
  });

  it("queues future check-ins and cancels the exact date/slot on a real log", () => {
    const now = new Date(`${TODAY}T13:01:00Z`);
    const scheduled = (diary: DiaryEntry[]) => buildMissedMealScheduleItems(input({ now, diary }));
    expect(scheduled([entry("lunch", TODAY, "demo-lunch")])).toContainEqual(expect.objectContaining({
      id: `lunch@${TODAY}`,
      fireAt: `${TODAY}T13:15:00.000Z`,
    }));
    const remaining = scheduled([entry("lunch")]).map(({ id }) => id);
    expect(remaining).not.toContain(`lunch@${TODAY}`);
    expect(remaining).toContain(`lunch@${TOMORROW}`);
  });

  it("uses the same quiet and bedtime cutoffs for notification and preview", () => {
    const schedule = { ...defaultSchedule("UTC"), quietFrom: "13:00", quietUntil: "14:00", bedtime: "19:00" };
    const config = input({ schedule });
    expect(buildMissedMealScheduleItems(config).map(({ mealSlot }) => mealSlot)).toEqual(["breakfast"]);
    expect(buildMealCheckInWidgetSnapshot(config).headline).toBe("Breakfast tomorrow");
  });

  it("skips a reminder if the next meal starts before its delivery time", () => {
    const schedule = defaultSchedule("UTC");
    schedule.meals[2].time = "13:00";
    const config = input({ schedule, now: new Date(`${TODAY}T12:00:00Z`) });
    expect(buildMissedMealScheduleItems(config).some(({ mealSlot }) => mealSlot === "lunch")).toBe(false);
    expect(buildMealCheckInWidgetSnapshot(config).mealSlot).toBe("dinner");
  });

  it("keeps private notification text generic while preserving internal meal routing", () => {
    const [job] = buildMissedMealScheduleItems(input({ privacyMode: "private" }));
    expect(job).toEqual(expect.objectContaining({
      mealSlot: "dinner",
      title: "Mike",
      subtitle: "Your meal idea is ready.",
      body: "Open Mike to see it.",
      privacyMode: "private",
    }));
  });

  it("honors stable slot IDs, disabled meals, next-day offsets and the scheduling horizon", () => {
    const schedule = defaultSchedule("UTC");
    schedule.quietFrom = "23:00";
    schedule.quietUntil = "00:30";
    schedule.meals = [
      { id: "meal-lunch", name: "Afternoon food", time: "12:30", dayOffset: 0, enabled: false },
      { id: "meal-dinner", name: "Night shift meal", time: "01:00", dayOffset: 1, enabled: true },
    ];
    const now = new Date(`${TODAY}T01:00:00Z`);
    const jobs = buildMissedMealScheduleItems(input({ schedule, now }));
    expect(jobs.map(({ id, fireAt }) => [id, fireAt])).toEqual([
      [`dinner@${TODAY}`, `${TODAY}T01:45:00.000Z`],
      [`dinner@${TOMORROW}`, `${TOMORROW}T01:45:00.000Z`],
    ]);
    expect(buildMissedMealScheduleItems(input({ schedule, now, pausedDates: [TODAY] }))).toEqual([]);
  });

  it("does not guess a time for a meal in a daylight-saving gap", () => {
    const schedule = defaultSchedule("America/Chicago");
    schedule.quietFrom = "22:30";
    schedule.quietUntil = "00:00";
    schedule.meals = [{ ...schedule.meals[0], time: "02:30" }];
    const now = new Date("2026-03-08T06:01:00Z");
    expect(buildMissedMealScheduleItems(input({ schedule, now })).map(({ id }) => id))
      .toEqual(["breakfast@2026-03-09"]);
  });
});

describe("daily check-in reminders", () => {
  const checkIn = (date: string): DailyCheckInEntry => ({ date, mood: 4, tags: [], updatedAt: 1 });
  // Quiet hours and bedtime are pinned so the 13:30 and 18:00 times are not
  // swallowed by a default window.
  const quietSchedule = () => ({ ...defaultSchedule("UTC"), quietFrom: "22:00", quietUntil: "07:00", bedtime: "23:00" });
  const at = (clock: string) => new Date(`${TODAY}T${clock}:00Z`);
  const dailyInput = (overrides: Partial<Parameters<typeof buildDailyCheckInScheduleItems>[0]> = {}) => ({
    schedule: quietSchedule(),
    entries: [] as DailyCheckInEntry[],
    privacyMode: "progress" as const,
    now: at("12:00"),
    ...overrides,
  });
  const ids = (items: ReturnType<typeof buildDailyCheckInScheduleItems>) => items.map(({ id }) => id);

  it("schedules the 13:30 midday question for today and tomorrow, plus an 18:00 nudge today", () => {
    const items = buildDailyCheckInScheduleItems(dailyInput());
    expect(ids(items)).toEqual([
      `daily-checkin:midday@${TODAY}`,
      `daily-checkin:midday@${TOMORROW}`,
      `daily-checkin:evening@${TODAY}`,
    ]);
    expect(items[0]).toEqual(expect.objectContaining({
      kind: "daily-checkin",
      checkInSlot: "midday",
      fireAt: `${TODAY}T13:30:00.000Z`,
      title: "Mike",
      subtitle: "Midday check-in",
      body: "Halfway through the day — how are you feeling?",
      privacyMode: "progress",
    }));
    expect(items[2]).toEqual(expect.objectContaining({ fireAt: `${TODAY}T18:00:00.000Z`, checkInSlot: "evening" }));
  });

  it("keeps private copy generic and never includes meal or energy detail", () => {
    const [midday] = buildDailyCheckInScheduleItems(dailyInput({ privacyMode: "private" }));
    expect(midday).toEqual(expect.objectContaining({
      body: "How are you feeling today?",
      privacyMode: "private",
    }));
    expect(JSON.stringify(midday)).not.toMatch(/kcal|meal|halfway/i);
  });

  it("drops today's reminders once today is answered, and keeps tomorrow's", () => {
    const items = buildDailyCheckInScheduleItems(dailyInput({ entries: [checkIn(TODAY)] }));
    expect(ids(items)).toEqual([`daily-checkin:midday@${TOMORROW}`]);
  });

  it("does not remind on a paused day", () => {
    const items = buildDailyCheckInScheduleItems(dailyInput({ pausedDates: [TODAY] }));
    expect(ids(items)).toEqual([`daily-checkin:midday@${TOMORROW}`]);
  });

  it("drops a reminder that would land inside quiet hours and keeps the rest", () => {
    const schedule = { ...quietSchedule(), quietFrom: "13:00", quietUntil: "14:00" };
    const items = buildDailyCheckInScheduleItems(dailyInput({ schedule }));
    expect(ids(items)).not.toContain(`daily-checkin:midday@${TODAY}`);
    expect(ids(items)).toContain(`daily-checkin:evening@${TODAY}`);
  });

  it("drops a reminder that would land past bedtime", () => {
    const schedule = { ...quietSchedule(), bedtime: "17:30" };
    const items = buildDailyCheckInScheduleItems(dailyInput({ schedule }));
    expect(ids(items)).not.toContain(`daily-checkin:evening@${TODAY}`);
  });

  it("never schedules a time that has already passed", () => {
    const items = buildDailyCheckInScheduleItems(dailyInput({ now: at("14:00") }));
    expect(ids(items)).not.toContain(`daily-checkin:midday@${TODAY}`);
    expect(ids(items)).toContain(`daily-checkin:evening@${TODAY}`);
  });

  it("returns nothing without a usable schedule zone", () => {
    expect(buildDailyCheckInScheduleItems(dailyInput({ schedule: null }))).toEqual([]);
  });

  it("does not change the meal check-in items, which keep their meal kind and slot", () => {
    const [meal] = buildMissedMealScheduleItems({
      schedule: quietSchedule(),
      diary: [],
      energyLogged: null,
      energyTarget: 2_000,
      streakDays: 0,
      privacyMode: "progress",
      now: at("13:01"),
    });
    expect(meal).toEqual(expect.objectContaining({ id: `lunch@${TODAY}`, kind: "meal", mealSlot: "lunch" }));
  });
});
