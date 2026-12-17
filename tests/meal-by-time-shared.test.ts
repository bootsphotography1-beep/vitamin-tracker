import { describe, expect, it } from "vitest";
import { mealMoment } from "../src/lib/mikeMealMoment";
import { inferMealSlotFromText } from "../src/lib/voiceFoodLog";

/** The tab + (Log sheet default), the quick log and voice logging all answer "which meal is it?" from ONE source:
 *  mealMoment() in src/lib/mikeMealMoment.ts. The windows are the app's existing ones (logging flow notes, Dec 12). */
const at = (h: number, m = 0) => new Date(2026, 11, 12, h, m);

describe("meal by time of day: one shared source", () => {
  const WINDOWS: Array<[string, number, number, string]> = [
    ["12:00 AM", 0, 0, "snacks"],
    ["3:59 AM", 3, 59, "snacks"],
    ["4:00 AM", 4, 0, "breakfast"],
    ["10:29 AM", 10, 29, "breakfast"],
    ["10:30 AM", 10, 30, "lunch"],
    ["2:29 PM", 14, 29, "lunch"],
    ["2:30 PM", 14, 30, "snacks"],
    ["4:59 PM", 16, 59, "snacks"],
    ["5:00 PM", 17, 0, "dinner"],
    ["8:29 PM", 20, 29, "dinner"],
    ["8:30 PM", 20, 30, "snacks"],
    ["11:59 PM", 23, 59, "snacks"],
  ];

  it.each(WINDOWS)("mealMoment at %s is %s", (_label, h, m, slot) => {
    expect(mealMoment(at(h, m)).slot).toBe(slot);
  });

  it.each(WINDOWS)("voice logging with no meal word at %s uses the same slot", (_label, h, m, slot) => {
    expect(inferMealSlotFromText("a bowl of rice", at(h, m))).toBe(slot);
  });

  it("agrees with mealMoment at every minute of the day", () => {
    for (let minute = 0; minute < 24 * 60; minute += 1) {
      const when = at(Math.floor(minute / 60), minute % 60);
      expect(inferMealSlotFromText("greek yogurt", when)).toBe(mealMoment(when).slot);
    }
  });

  it("an explicit meal word still wins over the clock", () => {
    expect(inferMealSlotFromText("two eggs for breakfast", at(20, 0))).toBe("breakfast");
    expect(inferMealSlotFromText("a salad for dinner", at(8, 0))).toBe("dinner");
    expect(inferMealSlotFromText("some almonds as a snack", at(12, 0))).toBe("snacks");
  });
});
