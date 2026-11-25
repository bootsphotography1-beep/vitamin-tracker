import { describe, expect, it } from "vitest";
import { computeWeeklySupplementCheckIn, SUPPLEMENT_CHECKIN_DAYS } from "../src/lib/supplementSuggestions";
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

function makeDiary(days: number, foodId: string, grams = 200): DiaryEntry[] {
  return Array.from({ length: days }, (_, idx) => ({
    id: `entry-${idx}`,
    date: addDays(BASE_DATE, -idx),
    foodId,
    grams,
    name: foodId,
    meal: "lunch" as const,
    addedAt: idx + 1,
  }));
}

const lookup = (id: string) =>
  [COMPLETE_LOW_MICRO_FOOD, INCOMPLETE_LABEL_FOOD, RICH_BALANCED_FOOD].find((f) => f.id === id);

describe("computeWeeklySupplementCheckIn", () => {
  it("tracks progress quietly before 7 logged days without making supplement claims", () => {
    const result = computeWeeklySupplementCheckIn(
      makeDiary(4, COMPLETE_LOW_MICRO_FOOD.id),
      BASE_DATE,
      lookup,
      {},
      "none",
      [],
    );
    expect(result.unlocked).toBe(false);
    expect(result.loggedDays).toBe(4);
    expect(result.requiredDays).toBe(SUPPLEMENT_CHECKIN_DAYS);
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

  it("unlocks ranked top-3 supplement suggestions after 7 logged days of consistent shortfalls", () => {
    const result = computeWeeklySupplementCheckIn(
      makeDiary(7, COMPLETE_LOW_MICRO_FOOD.id, 200),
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
});
