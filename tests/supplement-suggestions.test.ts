import { describe, expect, it } from "vitest";
import {
  computeWeeklySupplementCheckIn,
  SUPPLEMENT_CHECKIN_DAYS,
  SUPPLEMENT_REQUIRED_LOGGED_DAYS,
} from "../src/lib/supplementSuggestions";
import { ALL_NUDGE_NUTRIENTS, evaluateSevenDayLowNutrients } from "../src/lib/lowNutrients";
import type { Food } from "../src/data/foodTypes";
import type { DiaryEntry } from "../src/lib/storage";
import { addDays } from "../src/lib/dates";

const BASE_DATE = "2026-11-25";

const COMPLETE_LOW_MICRO_FOOD: Food = {
  id: "test-plain-bowl",
  name: "Plain white rice bowl",
  source: "usda",
  per100g: {
    energy: 130,
    protein: 2.7,
    totalFat: 0.3,
    carbohydrates: 28,
    fiber: 0.4,
    vitaminD: 0,
    calcium: 10,
    iron: 0.2,
    vitaminB12: 0,
    magnesium: 12,
    folateDfe: 3,
    vitaminC: 0,
    zinc: 0.5,
    vitaminA: 0,
    vitaminE: 0,
    vitaminK: 0,
    vitaminB6: 0.1,
    choline: 2,
    potassium: 35,
  },
  servings: [{ label: "1 bowl (200 g)", grams: 200 }],
};

const INCOMPLETE_LABEL_FOOD: Food = {
  id: "test-label-only",
  name: "Packaged snack bar",
  source: "label",
  per100g: {
    energy: 400,
    protein: 10,
    totalFat: 14,
    carbohydrates: 58,
    // All micronutrients intentionally blank (unknown).
  },
  servings: [{ label: "1 bar (50 g)", grams: 50 }],
};

const RICH_BALANCED_FOOD: Food = {
  id: "test-rich-plate",
  name: "Fortified balanced meal",
  source: "usda",
  per100g: {
    energy: 220,
    protein: 20,
    totalFat: 8,
    carbohydrates: 22,
    fiber: 6,
    vitaminD: 12,
    calcium: 700,
    iron: 10,
    vitaminB12: 2,
    magnesium: 240,
    folateDfe: 240,
    vitaminC: 60,
    zinc: 7,
    vitaminA: 600,
    vitaminE: 10,
    vitaminK: 80,
    vitaminB6: 1.2,
    choline: 320,
    potassium: 2600,
  },
  servings: [{ label: "1 plate (200 g)", grams: 200 }],
};

/** `days` logged days ending yesterday (BASE_DATE is "today" and excluded):
 *  `grams` of `foodId` at lunch plus a small dinner of the same food, so every
 *  day has the 2 meal slots a logged day needs. */
function makeDiary(days: number, foodId: string, grams = 200): DiaryEntry[] {
  return Array.from({ length: days }, (_, idx) => {
    const date = addDays(BASE_DATE, -(idx + 1));
    return [
      { id: `entry-${idx}-l`, date, foodId, grams: grams * 0.75, name: foodId, meal: "lunch" as const, addedAt: idx * 2 + 1 },
      { id: `entry-${idx}-d`, date, foodId, grams: grams * 0.25, name: foodId, meal: "dinner" as const, addedAt: idx * 2 + 2 },
    ];
  }).flat();
}

const lookup = (id: string) =>
  [COMPLETE_LOW_MICRO_FOOD, INCOMPLETE_LABEL_FOOD, RICH_BALANCED_FOOD].find((f) => f.id === id);

describe("computeWeeklySupplementCheckIn", () => {
  it("tracks progress quietly before 4 logged days without making supplement claims", () => {
    const result = computeWeeklySupplementCheckIn(
      makeDiary(3, COMPLETE_LOW_MICRO_FOOD.id),
      BASE_DATE,
      lookup,
      {},
      "none",
      [],
    );
    expect(result.unlocked).toBe(false);
    expect(result.loggedDays).toBe(3);
    expect(result.requiredDays).toBe(SUPPLEMENT_REQUIRED_LOGGED_DAYS);
    expect(SUPPLEMENT_REQUIRED_LOGGED_DAYS).toBe(4);
    expect(SUPPLEMENT_CHECKIN_DAYS).toBe(7);
    expect(result.suggestions).toEqual([]);
  });

  it("never fabricates supplement suggestions from blank/unreported food-label rows", () => {
    const result = computeWeeklySupplementCheckIn(
      makeDiary(7, INCOMPLETE_LABEL_FOOD.id, 100),
      BASE_DATE,
      lookup,
      {},
      "none",
      [],
    );
    expect(result.unlocked).toBe(true);
    expect(result.hasSufficientData).toBe(false);
    expect(result.suggestions).toEqual([]);
  });

  it("unlocks ranked top-3 supplement suggestions after 4 logged days of consistent shortfalls", () => {
    const result = computeWeeklySupplementCheckIn(
      makeDiary(4, COMPLETE_LOW_MICRO_FOOD.id, 200),
      BASE_DATE,
      lookup,
      {},
      "vegan",
      ["dairy"],
    );
    expect(result.unlocked).toBe(true);
    expect(result.hasSufficientData).toBe(true);
    expect(result.suggestions.length).toBe(3);
    const vitD = result.suggestions.find((s) => s.nutrientId === "vitaminD");
    expect(vitD).toBeDefined();
    expect(vitD!.averagePct).toBe(0);
    expect(vitD!.supplementForm).toContain("lichen"); // respects vegan diet
    expect(vitD!.foodExamples).not.toContain("salmon");
  });

  it("reports steady coverage with zero supplement suggestions when 7-day intake is adequate", () => {
    const result = computeWeeklySupplementCheckIn(
      makeDiary(7, RICH_BALANCED_FOOD.id, 200),
      BASE_DATE,
      lookup,
      {},
      "none",
      [],
    );
    expect(result.unlocked).toBe(true);
    expect(result.hasSufficientData).toBe(true);
    expect(result.suggestions).toEqual([]);
  });

  it("uses the last 7 full days: the selected day and older logs never count", () => {
    const diary = [
      ...makeDiary(3, COMPLETE_LOW_MICRO_FOOD.id),
      // The selected day itself (today) is excluded.
      { id: "today-l", date: BASE_DATE, foodId: COMPLETE_LOW_MICRO_FOOD.id, grams: 100, name: "x", meal: "lunch" as const, addedAt: 90 },
      { id: "today-d", date: BASE_DATE, foodId: COMPLETE_LOW_MICRO_FOOD.id, grams: 100, name: "x", meal: "dinner" as const, addedAt: 91 },
      // 8 days back is outside the window (the old 14-day window counted it).
      { id: "old-l", date: addDays(BASE_DATE, -8), foodId: COMPLETE_LOW_MICRO_FOOD.id, grams: 100, name: "x", meal: "lunch" as const, addedAt: 92 },
      { id: "old-d", date: addDays(BASE_DATE, -8), foodId: COMPLETE_LOW_MICRO_FOOD.id, grams: 100, name: "x", meal: "dinner" as const, addedAt: 93 },
    ];
    const result = computeWeeklySupplementCheckIn(diary, BASE_DATE, lookup, {}, "none", []);
    expect(result.loggedDays).toBe(3);
    expect(result.unlocked).toBe(false);
  });

  it("does not count a day with food in only one meal slot", () => {
    const diary = makeDiary(5, COMPLETE_LOW_MICRO_FOOD.id).filter((e) => !(e.meal === "dinner" && e.date <= addDays(BASE_DATE, -3)));
    const result = computeWeeklySupplementCheckIn(diary, BASE_DATE, lookup, {}, "none", []);
    expect(result.loggedDays).toBe(2);
    expect(result.unlocked).toBe(false);
  });

  it("agrees with the shared evaluator the nudges use", () => {
    const diary = makeDiary(5, COMPLETE_LOW_MICRO_FOOD.id, 200);
    const profile = { sex: "female" as const, age: 45 };
    const result = computeWeeklySupplementCheckIn(diary, BASE_DATE, lookup, profile, "none", []);
    const shared = evaluateSevenDayLowNutrients({
      diary,
      todayDate: BASE_DATE,
      getFood: lookup,
      targets: { profile },
      nutrientIds: [...ALL_NUDGE_NUTRIENTS, "vitaminB6"],
    });
    const sharedLow = shared.lowNutrients.map((n) => n.nutrientId);
    expect(result.suggestions.length).toBe(3);
    for (const s of result.suggestions) expect(sharedLow).toContain(s.nutrientId);
    // Same numbers, not a second calculation.
    const first = shared.lowNutrients.find((n) => n.nutrientId === result.suggestions[0].nutrientId)!;
    expect(result.suggestions[0].averagePct).toBe(first.roundedPct);
    expect(result.suggestions[0].completeDays).toBe(first.countedDays);
  });

  it("skips iron, calcium and potassium without age and sex", () => {
    const result = computeWeeklySupplementCheckIn(makeDiary(7, COMPLETE_LOW_MICRO_FOOD.id), BASE_DATE, lookup, {}, "none", []);
    expect(result.suggestions.map((s) => s.nutrientId)).not.toEqual(expect.arrayContaining(["iron"]));
    expect(result.suggestions.map((s) => s.nutrientId)).not.toEqual(expect.arrayContaining(["calcium"]));
    expect(result.suggestions.map((s) => s.nutrientId)).not.toEqual(expect.arrayContaining(["potassium"]));
  });
});
