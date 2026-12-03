import { describe, expect, it } from "vitest";
import { buildDesktopTrendRows } from "../src/components/desktop/desktopTrendsModel";
import type { NutritionProfile } from "../src/lib/nutrientReference";
import type { DiaryEntry } from "../src/lib/storage";
import type { Food } from "../src/data/foodTypes";

const profile: NutritionProfile = { ageBand: "31-50", sex: "female", weightKg: 70, heightCm: 165, age: 35, activity: "moderate" };
const getFood = (id: string): Food | undefined => id === "known" ? { id, name: "Known", source: "label", per100g: { energy: 120, protein: 8 }, servings: [], custom: true } : undefined;
const entry = (date: string, foodId: string, id: string): DiaryEntry => ({ id, date, foodId, grams: 100, name: foodId, meal: "breakfast", addedAt: 0 });

describe("desktop trend range model", () => {
  it("creates calendar buckets with gaps and counts only complete values as met days", () => {
    const rows = buildDesktopTrendRows({
      diary: [entry("2026-12-01", "known", "a"), entry("2026-12-02", "missing-food", "b")],
      getFood, profile, today: "2026-12-03", range: 7,
    });
    const vitaminC = rows.find((row) => row.id === "vitaminC")!;
    expect(vitaminC.points).toHaveLength(7);
    expect(vitaminC.points.filter((point) => point.value != null)).toHaveLength(0);
    expect(vitaminC.daysMet).toBe(0);
    expect(vitaminC.average).toBeNull();
  });

  it("uses personalized macro targets while retaining reported nutrient reference basis", () => {
    const rows = buildDesktopTrendRows({ diary: [], getFood, profile, today: "2026-12-03", range: 30 });
    expect(rows.find((row) => row.id === "protein")?.target).toBeGreaterThan(0);
    expect(rows.find((row) => row.id === "iron")?.referenceBasis).toMatch(/Daily Value|table/);
    expect(rows.find((row) => row.id === "choline")?.group).toBe("Other");
  });
});
