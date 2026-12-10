import { describe, expect, it } from "vitest";
import {
  buildMealCheckInWidgetSnapshot,
  buildMissedMealScheduleItems,
  hasWaterLog,
  mealRemindersEnabled,
  type MealCheckInInputs,
  type MissedMealScheduleItem,
} from "../src/lib/mealCheckInNotifications";
import { defaultSchedule } from "../src/lib/reminderSchedule";
import type { DiaryEntry } from "../src/lib/storage";
import { UNANSWERED_GLP1, type Glp1Profile } from "../src/lib/glp1Profile";

// Thursday 10 Dec 2026, 09:00 UTC. The next Sunday is 13 Dec.
const TODAY = "2026-12-10";
const SUNDAY = "2026-12-13";
const NOW = new Date(`${TODAY}T09:00:00Z`);

const YES_WEEKLY: Glp1Profile = { onGlp1: true, frequency: "weekly" };
const YES_DAILY: Glp1Profile = { onGlp1: true, frequency: "daily" };
const YES_UNSURE: Glp1Profile = { onGlp1: true, frequency: "unsure" };
const YES_NO_FREQUENCY: Glp1Profile = { onGlp1: true, frequency: null };
const NO: Glp1Profile = { onGlp1: false, frequency: null };

function input(overrides: Partial<MealCheckInInputs> = {}): MealCheckInInputs {
  return {
    schedule: defaultSchedule("UTC"),
    diary: [],
    energyLogged: null,
    energyTarget: 2_000,
    streakDays: 0,
    privacyMode: "progress",
    now: NOW,
    ...overrides,
  };
}

function water(date: string): DiaryEntry {
  // A water row is not a meal, so it sits under snacks and does not mark lunch as logged.
  return { id: `water-${date}`, date, meal: "snacks", foodId: "water", name: "Water", grams: 250, addedAt: 1 };
}

/** Today (lunch, dinner) and tomorrow (breakfast, lunch, dinner), in the order the planner gives them. */
const MEAL_IDS = [`lunch@${TODAY}`, `dinner@${TODAY}`, "breakfast@2026-12-11", "lunch@2026-12-11", "dinner@2026-12-11"];

const byId = (items: MissedMealScheduleItem[], id: string) => items.find((item) => item.id === id);

/** Guilt words the softer missed-meal tone must never use. */
const GUILT = /missed|forgot|overdue|behind|late\b|failed|should|must|streak|lost|broke|miss\b|you didn't|haven't/i;

describe("the scheduler's GLP-1 branches", () => {
  it("schedules meal reminders only for Yes, whatever the frequency", () => {
    expect(mealRemindersEnabled(YES_WEEKLY)).toBe(true);
    expect(mealRemindersEnabled(YES_DAILY)).toBe(true);
    expect(mealRemindersEnabled(YES_UNSURE)).toBe(true);
    expect(mealRemindersEnabled(YES_NO_FREQUENCY)).toBe(true);
  });

  it("schedules nothing for No, unanswered, or a missing profile", () => {
    expect(mealRemindersEnabled(NO)).toBe(false);
    expect(mealRemindersEnabled(UNANSWERED_GLP1)).toBe(false);
    expect(mealRemindersEnabled(null)).toBe(false);
    expect(mealRemindersEnabled(undefined)).toBe(false);
  });

  it("checks the sanity date: 13 Dec 2026 is a Sunday", () => {
    expect(new Date(`${SUNDAY}T12:00:00Z`).getUTCDay()).toBe(0);
  });

  describe("Yes, Weekly: one weekly-rhythm check-in instead of the meal check-ins", () => {
    it("schedules only the next Sunday's check-in, at 18:00 local, in the buddy's voice", () => {
      const items = buildMissedMealScheduleItems(input({ glp1: YES_WEEKLY, buddy: "cap" }));
      expect(items).toEqual([
        {
          id: `weekly@${SUNDAY}`,
          fireAt: `${SUNDAY}T18:00:00.000Z`,
          kind: "weekly",
          title: "Cap",
          subtitle: "Weekly check-in: look back on your week together.",
          body: "Open Mike to see which nutrients ran below reference intake.",
          privacyMode: "progress",
        },
      ]);
    });

    it("has no meal slot, so no daily check-in is queued", () => {
      const items = buildMissedMealScheduleItems(input({ glp1: YES_WEEKLY, buddy: "ringo" }));
      expect(items.some((item) => item.mealSlot !== undefined)).toBe(false);
      expect(items.every((item) => item.kind === "weekly")).toBe(true);
    });

    it("counts today when Sunday is still ahead, and the Sunday after", () => {
      const sundayMorning = new Date(`${SUNDAY}T09:00:00Z`);
      const ids = buildMissedMealScheduleItems(input({ glp1: YES_WEEKLY, buddy: "sprig", now: sundayMorning })).map(
        (item) => item.id,
      );
      expect(ids).toEqual([`weekly@${SUNDAY}`, "weekly@2026-12-20"]);
    });

    it("skips a Sunday that is already past, and a paused Sunday", () => {
      const sundayEvening = new Date(`${SUNDAY}T19:00:00Z`);
      expect(buildMissedMealScheduleItems(input({ glp1: YES_WEEKLY, now: sundayEvening }))
        .map((item) => item.id)).toEqual(["weekly@2026-12-20"]);
      expect(buildMissedMealScheduleItems(input({ glp1: YES_WEEKLY, pausedDates: [SUNDAY] }))).toEqual([]);
    });

    it("keeps the private lock-screen copy generic and weekly, with the same timing", () => {
      const [item] = buildMissedMealScheduleItems(input({ glp1: YES_WEEKLY, privacyMode: "private", buddy: "cap" }));
      expect(item).toMatchObject({
        id: `weekly@${SUNDAY}`,
        title: "Mike",
        subtitle: "Your weekly check-in is ready.",
        body: "Open Mike when you're ready.",
        privacyMode: "private",
      });
    });
  });

  describe("Yes, Daily: meal check-ins with the tailored content", () => {
    it("keeps today's meal timing and tailors each line", () => {
      const items = buildMissedMealScheduleItems(input({ glp1: YES_DAILY, buddy: "cap" }));
      expect(items.map((item) => item.id)).toEqual(MEAL_IDS);
      expect(items.map((item) => item.fireAt)).toEqual([
        `${TODAY}T13:15:00.000Z`,
        `${TODAY}T19:15:00.000Z`,
        "2026-12-11T08:45:00.000Z",
        "2026-12-11T13:15:00.000Z",
        "2026-12-11T19:15:00.000Z",
      ]);
      expect(byId(items, `lunch@${TODAY}`)).toEqual({
        id: `lunch@${TODAY}`,
        fireAt: `${TODAY}T13:15:00.000Z`,
        mealSlot: "lunch",
        kind: "meal",
        title: "Cap",
        subtitle: "Water counts too. Have a glass with lunch.",
        body: "Open Mike to log lunch when you're ready.",
        privacyMode: "progress",
      });
      expect(byId(items, `dinner@${TODAY}`)).toMatchObject({
        title: "Cap",
        subtitle: "Smaller portions today? Make them count: add a micronutrient-rich food.",
        body: "Open Mike to log dinner when you're ready.",
      });
      expect(byId(items, "breakfast@2026-12-11")).toMatchObject({
        title: "Cap",
        subtitle: "Start with protein and one micronutrient-rich food.",
      });
    });

    it("uses the water-logged lunch line only when a water log exists for that day", () => {
      const withWater = buildMissedMealScheduleItems(input({ glp1: YES_DAILY, buddy: "cap", diary: [water(TODAY)] }));
      expect(byId(withWater, `lunch@${TODAY}`)?.subtitle).toBe("You're tracking water today. Keep those glasses coming.");

      const waterYesterday = buildMissedMealScheduleItems(input({ glp1: YES_DAILY, buddy: "cap", diary: [water("2026-12-09")] }));
      expect(byId(waterYesterday, `lunch@${TODAY}`)?.subtitle).toBe("Water counts too. Have a glass with lunch.");
    });

    it("uses the sprig and ringo voices too", () => {
      const sprig = buildMissedMealScheduleItems(input({ glp1: YES_DAILY, buddy: "sprig" }));
      expect(byId(sprig, `dinner@${TODAY}`)).toMatchObject({
        title: "Sprig",
        subtitle: "Smaller portions can still count. Add one micronutrient-rich food.",
      });
      const ringo = buildMissedMealScheduleItems(input({ glp1: YES_DAILY, buddy: "ringo" }));
      expect(byId(ringo, `dinner@${TODAY}`)).toMatchObject({
        title: "Ringo",
        subtitle: "Smaller portion: add one micronutrient-rich food to round it out.",
      });
    });

    it("never sounds like guilt about a missed meal", () => {
      for (const buddy of ["cap", "sprig", "ringo"] as const) {
        for (const item of buildMissedMealScheduleItems(input({ glp1: YES_DAILY, buddy, diary: [water(TODAY)] }))) {
          expect(`${item.subtitle} ${item.body}`).not.toMatch(GUILT);
        }
      }
    });

    it("keeps the private lock-screen copy as it is today, though the timing is the same", () => {
      const tailored = buildMissedMealScheduleItems(input({ glp1: YES_DAILY, privacyMode: "private", buddy: "cap" }));
      const today = buildMissedMealScheduleItems(input({ privacyMode: "private" }));
      expect(tailored).toEqual(today);
    });
  });

  describe("Yes, Not sure, and Yes with no frequency: the same daily meal rhythm", () => {
    it("matches Yes, Daily exactly", () => {
      const daily = buildMissedMealScheduleItems(input({ glp1: YES_DAILY, buddy: "cap" }));
      expect(buildMissedMealScheduleItems(input({ glp1: YES_UNSURE, buddy: "cap" }))).toEqual(daily);
      expect(buildMissedMealScheduleItems(input({ glp1: YES_NO_FREQUENCY, buddy: "cap" }))).toEqual(daily);
    });
  });

  describe("No and unanswered: today's behaviour, exactly", () => {
    const todaysLunch: MissedMealScheduleItem = {
      id: `lunch@${TODAY}`,
      fireAt: `${TODAY}T13:15:00.000Z`,
      mealSlot: "lunch",
      kind: "meal",
      title: "Mike",
      subtitle: "Lunch window is passing",
      body: "Open Mike to log lunch.",
      privacyMode: "progress",
    };

    it("produces the same items as before GLP-1 tailoring existed", () => {
      const items = buildMissedMealScheduleItems(input());
      expect(byId(items, `lunch@${TODAY}`)).toEqual(todaysLunch);
      expect(items.map((item) => item.id)).toEqual(MEAL_IDS);
    });

    it("ignores the buddy for No and for unanswered", () => {
      const plain = buildMissedMealScheduleItems(input());
      expect(buildMissedMealScheduleItems(input({ glp1: NO, buddy: "cap" }))).toEqual(plain);
      expect(buildMissedMealScheduleItems(input({ glp1: UNANSWERED_GLP1, buddy: "ringo" }))).toEqual(plain);
      expect(buildMissedMealScheduleItems(input({ glp1: null, buddy: "sprig" }))).toEqual(plain);
    });

    it("does not switch to Weekly or water copy for No, even with a water log", () => {
      const plain = buildMissedMealScheduleItems(input({ diary: [water(TODAY)] }));
      expect(buildMissedMealScheduleItems(input({ glp1: NO, buddy: "cap", diary: [water(TODAY)] }))).toEqual(plain);
      expect(byId(plain, `lunch@${TODAY}`)?.subtitle).toBe("Lunch window is passing");
      expect(plain.some((item) => item.kind === "weekly")).toBe(false);
    });

    it("keeps the meal check-ins, not the weekly one, when No or unanswered has a stale weekly frequency", () => {
      const stale = buildMissedMealScheduleItems(input({ glp1: { onGlp1: false, frequency: "weekly" } }));
      expect(stale.some((item) => item.kind === "weekly")).toBe(false);
      expect(stale).toEqual(buildMissedMealScheduleItems(input()));
    });
  });

  describe("the water log check", () => {
    it("finds a Water entry on that day only, and ignores demo rows", () => {
      expect(hasWaterLog([water(TODAY)], TODAY)).toBe(true);
      expect(hasWaterLog([water(TODAY)], "2026-12-11")).toBe(false);
      expect(hasWaterLog([{ ...water(TODAY), id: "demo-water" }], TODAY)).toBe(false);
      expect(hasWaterLog([{ ...water(TODAY), name: "Oatmeal, cooked with water" }], TODAY)).toBe(false);
    });
  });

  describe("the Today widget", () => {
    const atOne = new Date(`${TODAY}T13:00:00Z`);

    it("keeps the meal window for No and for Yes, Daily", () => {
      for (const glp1 of [NO, YES_DAILY, null]) {
        const snapshot = buildMealCheckInWidgetSnapshot(input({ glp1, now: atOne }));
        expect(snapshot.headline).toBe("Lunch window is passing");
        expect(snapshot.timeRange).toBe("12:30 PM – 3:00 PM");
        expect(snapshot.mealSlot).toBe("lunch");
      }
    });

    it("hides the meal windows for Weekly and shows the weekly check-in", () => {
      const snapshot = buildMealCheckInWidgetSnapshot(input({ glp1: YES_WEEKLY, now: atOne }));
      expect(snapshot).toMatchObject({
        headline: "Weekly check-in",
        timeRange: null,
        mealSlot: null,
        privacyMode: "progress",
        footer: "0 of 3 meals logged today · — kcal",
      });
    });

    it("keeps the private widget generic and neutral for Weekly too", () => {
      const snapshot = buildMealCheckInWidgetSnapshot(input({ glp1: YES_WEEKLY, now: atOne, privacyMode: "private" }));
      expect(snapshot).toMatchObject({
        headline: "Time to log a meal.",
        footer: "Open Mike when you're ready.",
        timeRange: null,
        mealSlot: null,
      });
    });
  });
});
