import { describe, expect, it } from "vitest";
import type { Food } from "../src/data/foodTypes";
import {
  buildDiaryCsv,
  DEFAULT_EXPORT_INCLUDE,
  exportCsvFilename,
  formatExportIncludeCount,
  formatExportRangeLabel,
  resolveExportRange,
  toggleExportInclude,
  type ExportIncludeId,
} from "../src/lib/dataExport";
import type { CustomFood, CustomRecipe, DiaryEntry } from "../src/lib/storage";

const TODAY = "2026-12-14";

const oats: Food = {
  id: "oats-1",
  name: "Rolled oats",
  source: "usda",
  per100g: {
    energy: 400,
    protein: 10,
    carbohydrates: 60,
    totalFat: 5,
    fiber: 8,
    iron: 4,
    // vitaminC omitted on purpose: unknown, must stay blank (never 0)
  },
  servings: [{ label: "100 g", grams: 100 }],
};

const getFood = (id: string): Food | undefined => (id === oats.id ? oats : undefined);

function entry(partial: Partial<DiaryEntry> & Pick<DiaryEntry, "id" | "date">): DiaryEntry {
  return {
    foodId: oats.id,
    grams: 100,
    name: "Rolled oats",
    meal: "breakfast",
    addedAt: 1,
    ...partial,
  };
}

function sections(csv: string): string[][] {
  return csv
    .trim()
    .split("\r\n\r\n")
    .map((section) => section.split("\r\n"));
}

function cells(lines: string[], row: number, col: string): string {
  const header = lines[0].split(",");
  return lines[row].split(",")[header.indexOf(col)];
}

describe("Export ranges (presets and date text)", () => {
  it("resolves each preset to the last N days ending today, inclusive", () => {
    expect(resolveExportRange("7d", TODAY)).toEqual({ preset: "7d", startDate: "2026-12-08", endDate: TODAY });
    expect(resolveExportRange("30d", TODAY)).toEqual({ preset: "30d", startDate: "2026-11-15", endDate: TODAY });
    expect(resolveExportRange("90d", TODAY)).toEqual({ preset: "90d", startDate: "2026-09-16", endDate: TODAY });
    expect(resolveExportRange("all", TODAY)).toEqual({ preset: "all", startDate: null, endDate: TODAY });
  });

  it("shows the actual dates, or 'All time'", () => {
    expect(formatExportRangeLabel("30d", TODAY)).toBe("Nov 15 – Dec 14");
    expect(formatExportRangeLabel("7d", TODAY)).toBe("Dec 8 – Dec 14");
    expect(formatExportRangeLabel("90d", TODAY)).toBe("Sep 16 – Dec 14");
    expect(formatExportRangeLabel("all", TODAY)).toBe("All time");
  });

  it("adds the year only when the range crosses a year boundary", () => {
    expect(formatExportRangeLabel("30d", "2027-01-18")).toBe("Dec 20, 2026 – Jan 18, 2027");
  });

  it("names spreadsheet files after the preset", () => {
    expect(exportCsvFilename("30d", TODAY)).toBe("mike-diary-last-30d-2026-12-14.csv");
    expect(exportCsvFilename("7d", TODAY)).toBe("mike-diary-last-7d-2026-12-14.csv");
    expect(exportCsvFilename("all", TODAY)).toBe("mike-diary-all-2026-12-14.csv");
  });
});

describe("Export include list", () => {
  it("starts at 4 of 5 (all on except Weight, as in the design)", () => {
    expect(DEFAULT_EXPORT_INCLUDE).toEqual(["food-diary", "daily-totals", "nutrients", "meals-and-my-foods"]);
    expect(formatExportIncludeCount(DEFAULT_EXPORT_INCLUDE)).toBe("4 of 5");
  });

  it("counts toggles and keeps checklist order", () => {
    expect(toggleExportInclude(DEFAULT_EXPORT_INCLUDE, "weight")).toEqual([
      "food-diary",
      "daily-totals",
      "nutrients",
      "weight",
      "meals-and-my-foods",
    ]);
    const emptied = (["food-diary", "daily-totals", "nutrients", "meals-and-my-foods"] as ExportIncludeId[]).reduce(
      (current, id) => toggleExportInclude(current, id),
      [...DEFAULT_EXPORT_INCLUDE] as ExportIncludeId[],
    );
    expect(formatExportIncludeCount(emptied)).toBe("0 of 5");
    expect(formatExportIncludeCount(toggleExportInclude(emptied, "weight"))).toBe("1 of 5");
  });
});

describe("buildDiaryCsv with the Export screen options", () => {
  const diary: DiaryEntry[] = [
    entry({ id: "old", date: "2026-11-01", grams: 100 }),
    entry({ id: "a", date: "2026-12-13", grams: 100 }),
    entry({ id: "b", date: "2026-12-14", grams: 50, amount: 1.76, unit: "oz" }),
    entry({ id: "c", date: "2026-12-14", grams: 50, amount: 50, unit: "g" }),
  ];

  it("without include, keeps the original single-section export unchanged", () => {
    const csv = buildDiaryCsv(diary, getFood, { range: "all", today: TODAY });
    const parts = sections(csv);
    expect(parts).toHaveLength(1);
    expect(parts[0][0]).toContain("food_name,brand,source,grams,amount,unit,energy_kcal");
    expect(parts[0][0]).toContain("iron_mg");
    expect(parts[0]).toHaveLength(1 + diary.length);
    expect(csv).not.toContain("\r\n\r\n");
  });

  it("writes the selected sections separated by a blank line, each with a header row", () => {
    const csv = buildDiaryCsv(diary, getFood, {
      rangePreset: "30d",
      today: TODAY,
      include: [...DEFAULT_EXPORT_INCLUDE],
      customFoods: [],
      customRecipes: [],
    });
    const parts = sections(csv);
    // Food diary, daily totals, meals and my foods (Weight is off by default).
    expect(parts).toHaveLength(3);
    expect(parts[0][0]).toContain("food_name");
    expect(parts[1][0].startsWith("date,entries,energy_kcal")).toBe(true);
    expect(parts[2][0].startsWith("type,name,brand,serving_grams")).toBe(true);
    // The 30-day range drops the November 1 entry everywhere.
    expect(csv).not.toContain("2026-11-01");
  });

  it("keeps each food's logged amount and unit, with grams as the nutrition basis", () => {
    const csv = buildDiaryCsv(diary, getFood, {
      rangePreset: "30d",
      today: TODAY,
      include: ["food-diary", "nutrients"],
    });
    const [foodDiary] = sections(csv);
    const rowB = 2; // header, Dec 13 row, then the Dec 14 oz row
    expect(cells(foodDiary, rowB, "grams")).toBe("50");
    expect(cells(foodDiary, rowB, "amount")).toBe("1.76");
    expect(cells(foodDiary, rowB, "unit")).toBe("oz");
    // 50 g of a food with 400 kcal / 4 mg iron per 100 g.
    expect(cells(foodDiary, rowB, "energy_kcal")).toBe("200");
    expect(cells(foodDiary, rowB, "iron_mg")).toBe("2");
  });

  it("daily totals sums each logged day and leaves unknown nutrients blank", () => {
    const csv = buildDiaryCsv(diary, getFood, {
      rangePreset: "30d",
      today: TODAY,
      include: ["daily-totals", "nutrients"],
    });
    const [totals] = sections(csv);
    expect(totals[0]).toContain("entries");
    expect(totals).toHaveLength(3); // header + Dec 13 + Dec 14
    expect(cells(totals, 1, "date")).toBe("2026-12-13");
    expect(cells(totals, 1, "entries")).toBe("1");
    expect(cells(totals, 1, "energy_kcal")).toBe("400");
    expect(cells(totals, 2, "date")).toBe("2026-12-14");
    expect(cells(totals, 2, "entries")).toBe("2");
    expect(cells(totals, 2, "energy_kcal")).toBe("400");
    expect(cells(totals, 2, "protein_g")).toBe("10");
    expect(cells(totals, 2, "vitamin_c_mg")).toBe("");
  });

  it("without Nutrients, only energy and the macros stay (in every section)", () => {
    const csv = buildDiaryCsv(diary, getFood, {
      rangePreset: "30d",
      today: TODAY,
      include: ["food-diary", "daily-totals", "meals-and-my-foods"],
      customFoods: [],
      customRecipes: [],
    });
    expect(csv).not.toContain("iron_mg");
    expect(csv).not.toContain("vitamin_c_mg");
    for (const section of sections(csv)) {
      const header = section[0];
      expect(header).toContain("energy_kcal,protein_g,carbohydrates_g,total_fat_g,fiber_g");
      expect(header.endsWith("fiber_g")).toBe(true);
    }
  });

  it("Weight exports the manual log within the range, oldest first", () => {
    const csv = buildDiaryCsv(diary, getFood, {
      rangePreset: "30d",
      today: TODAY,
      include: ["weight"],
      weightLog: [
        { id: "w-old", date: "2026-11-01", kg: 80.5, recordedAt: "2026-11-01T07:00:00.000Z" },
        { id: "w2", date: "2026-12-14", kg: 75, recordedAt: "2026-12-14T07:30:00.000Z" },
        { id: "w1", date: "2026-12-10", kg: 75.5, recordedAt: "2026-12-10T07:00:00.000Z" },
      ],
    });
    const [weight] = sections(csv);
    expect(weight[0]).toBe("date,weight_kg,recorded_at");
    expect(weight).toHaveLength(3);
    expect(cells(weight, 1, "date")).toBe("2026-12-10");
    expect(cells(weight, 1, "weight_kg")).toBe("75.5");
    expect(cells(weight, 2, "weight_kg")).toBe("75");
    expect(csv).not.toContain("80.5");
  });

  it("Meals and my foods lists custom foods per serving and saved meals per serving", () => {
    const customFood: CustomFood = {
      id: "custom-1",
      name: "Trail mix",
      brand: "Homemade",
      servingGrams: 40,
      servingLabel: "1 handful",
      perServing: { energy: 200, protein: 5, carbohydrates: 20, totalFat: 10 },
      createdAt: 1,
    };
    const recipe: CustomRecipe = {
      id: "recipe-1",
      name: "Oat bowl",
      servings: 2,
      ingredients: [{ foodId: oats.id, name: "Rolled oats", grams: 100, amount: 100, unit: "g" }],
      createdAt: 2,
    };
    const csv = buildDiaryCsv([], getFood, {
      rangePreset: "all",
      today: TODAY,
      include: ["meals-and-my-foods", "nutrients"],
      customFoods: [customFood],
      customRecipes: [recipe],
    });
    const [meals] = sections(csv);
    expect(meals[0]).toContain("iron_mg");
    expect(cells(meals, 1, "type")).toBe("Custom food");
    expect(cells(meals, 1, "name")).toBe("Trail mix");
    expect(cells(meals, 1, "serving_grams")).toBe("40");
    expect(cells(meals, 1, "serving_label")).toBe("1 handful");
    expect(cells(meals, 1, "energy_kcal")).toBe("200");
    expect(cells(meals, 1, "protein_g")).toBe("5");

    expect(cells(meals, 2, "type")).toBe("Saved meal");
    expect(cells(meals, 2, "name")).toBe("Oat bowl");
    expect(cells(meals, 2, "servings")).toBe("2");
    expect(cells(meals, 2, "serving_grams")).toBe("50");
    expect(cells(meals, 2, "ingredients")).toBe("Rolled oats (100 g)");
    // 100 g of oats (400 kcal, 10 g protein) over 2 servings.
    expect(cells(meals, 2, "energy_kcal")).toBe("200");
    expect(cells(meals, 2, "protein_g")).toBe("5");
  });

  it("honours the 7-day and All time presets at the range edges", () => {
    const week = buildDiaryCsv(diary, getFood, {
      rangePreset: "7d",
      today: TODAY,
      include: ["food-diary"],
    });
    expect(week).toContain("2026-12-13");
    expect(week).not.toContain("2026-11-01");

    const all = buildDiaryCsv(diary, getFood, {
      rangePreset: "all",
      today: TODAY,
      include: ["food-diary"],
    });
    expect(all).toContain("2026-11-01");
  });

  it("Nutrients on its own still exports the food diary; nothing selected exports nothing", () => {
    const nutrientsOnly = buildDiaryCsv(diary, getFood, {
      rangePreset: "30d",
      today: TODAY,
      include: ["nutrients"],
    });
    const parts = sections(nutrientsOnly);
    expect(parts).toHaveLength(1);
    expect(parts[0][0]).toContain("food_name");
    expect(parts[0][0]).toContain("iron_mg");

    expect(buildDiaryCsv(diary, getFood, { today: TODAY, include: [] })).toBe("");
  });
});
