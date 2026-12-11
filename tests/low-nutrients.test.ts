import { describe, expect, it } from "vitest";
import type { Food } from "../src/data/foodTypes";
import type { NutrientId } from "../src/data/nutrients";
import { addDays } from "../src/lib/dates";
import {
  DEFAULT_NUDGE_NUTRIENTS,
  evaluateSevenDayLowNutrients,
  isLoggedDay,
  loggedDaysInWindow,
  OPTIONAL_NUDGE_NUTRIENTS,
  resolveLowNutrientTarget,
  type LowNutrientTargetsInput,
} from "../src/lib/lowNutrients";
import type { MealSlot } from "../src/lib/nutrition";
import type { DiaryEntry } from "../src/lib/storage";

const TODAY = "2026-12-10";

/** Pure protein: 1 g of food = 1 g protein, so with a 100 g target grams == percent. */
const PROTEIN: Food = {
  id: "t-protein",
  name: "Protein",
  source: "usda",
  per100g: { energy: 400, protein: 100, iron: 0, vitaminC: 0 },
  servings: [],
};
/** Iron: 10 mg per 100 g. */
const IRON: Food = {
  id: "t-iron",
  name: "Iron food",
  source: "usda",
  per100g: { energy: 100, protein: 0, iron: 10, calcium: 0, potassium: 0, vitaminC: 0 },
  servings: [],
};
/** Reports every macro and the test micros as zero, so it never breaks completeness. */
const WATER: Food = {
  id: "t-water",
  name: "Water",
  source: "usda",
  per100g: { energy: 0, protein: 0, iron: 0, calcium: 0, potassium: 0, vitaminC: 0 },
  servings: [],
};
/** A label food that leaves protein and every micro blank. */
const BLANK_LABEL: Food = {
  id: "t-blank",
  name: "Snack bar",
  source: "label",
  per100g: { energy: 200 },
  servings: [],
};
/** Vitamin C: 90 mg per 100 g, so 100 g is 100% of the 90 mg DV. */
const CITRUS: Food = {
  id: "t-citrus",
  name: "Citrus",
  source: "usda",
  per100g: { energy: 50, protein: 0, vitaminC: 90, iron: 0 },
  servings: [],
};

const FOODS = [PROTEIN, IRON, WATER, BLANK_LABEL, CITRUS];
const getFood = (id: string) => FOODS.find((f) => f.id === id);
const PROTEIN_TARGET: LowNutrientTargetsInput = { proteinGrams: 100 };

let seq = 0;
function entry(date: string, foodId: string, grams: number, meal: MealSlot): DiaryEntry {
  seq += 1;
  return { id: `e${seq}`, date, foodId, grams, name: foodId, meal, addedAt: seq };
}

/** One logged day: `grams` of `foodId` at lunch plus water at dinner (two meal slots). */
function day(daysAgo: number, foodId: string, grams: number): DiaryEntry[] {
  const date = addDays(TODAY, -daysAgo);
  return [entry(date, foodId, grams, "lunch"), entry(date, WATER.id, 250, "dinner")];
}

/** Logged days of protein at the given percentages, one per day starting yesterday. */
function proteinWeek(pcts: number[]): DiaryEntry[] {
  return pcts.flatMap((pct, i) => day(i + 1, PROTEIN.id, pct));
}

function evaluate(diary: DiaryEntry[], targets: LowNutrientTargetsInput = PROTEIN_TARGET, nutrientIds?: readonly NutrientId[]) {
  return evaluateSevenDayLowNutrients({ diary, todayDate: TODAY, getFood, targets, nutrientIds });
}

function lowIds(result: ReturnType<typeof evaluate>): NutrientId[] {
  return result.lowNutrients.map((n) => n.nutrientId);
}

describe("nutrient lists", () => {
  it("has 10 default and 5 optional nudge nutrients", () => {
    expect(DEFAULT_NUDGE_NUTRIENTS).toHaveLength(10);
    expect(OPTIONAL_NUDGE_NUTRIENTS).toHaveLength(5);
    expect(new Set([...DEFAULT_NUDGE_NUTRIENTS, ...OPTIONAL_NUDGE_NUTRIENTS]).size).toBe(15);
  });
});

describe("logged days", () => {
  it("counts a small-appetite day: two meal slots at any amount", () => {
    const date = addDays(TODAY, -1);
    expect(isLoggedDay([entry(date, PROTEIN.id, 5, "breakfast"), entry(date, WATER.id, 1, "snacks")])).toBe(true);
  });

  it("does not count several foods in a single meal slot", () => {
    const date = addDays(TODAY, -1);
    expect(isLoggedDay([
      entry(date, PROTEIN.id, 50, "lunch"),
      entry(date, WATER.id, 50, "lunch"),
      entry(date, CITRUS.id, 50, "lunch"),
    ])).toBe(false);
  });

  it("looks at the 7 full days before today and never at today", () => {
    const diary = [
      ...day(0, PROTEIN.id, 10), // today
      ...day(1, PROTEIN.id, 10),
      ...day(7, PROTEIN.id, 10),
      ...day(8, PROTEIN.id, 10), // outside
    ];
    expect(loggedDaysInWindow(diary, TODAY)).toEqual([addDays(TODAY, -1), addDays(TODAY, -7)]);
    const result = evaluate(diary);
    expect(result.windowDates).toHaveLength(7);
    expect(result.windowDates[0]).toBe(addDays(TODAY, -1));
    expect(result.windowDates[6]).toBe(addDays(TODAY, -7));
    expect(result.windowDates).not.toContain(TODAY);
  });

  it("small-appetite days still make a low week (no calorie minimum)", () => {
    const result = evaluate(proteinWeek([8, 6, 9, 7]));
    expect(result.loggedDays).toBe(4);
    expect(lowIds(result)).toContain("protein");
  });
});

describe("enough data", () => {
  it("never calls anything low with fewer than 4 logged days", () => {
    const result = evaluate(proteinWeek([10, 10, 10]));
    expect(result.loggedDays).toBe(3);
    expect(result.enoughLoggedDays).toBe(false);
    expect(result.hasSufficientData).toBe(false);
    expect(result.lowNutrients).toEqual([]);
  });

  it("evaluates from exactly 4 logged days", () => {
    const result = evaluate(proteinWeek([10, 10, 10, 10]));
    expect(result.enoughLoggedDays).toBe(true);
    expect(lowIds(result)).toContain("protein");
  });

  it("a logged today never makes up a missing logged day", () => {
    const result = evaluate([...proteinWeek([10, 10, 10]), ...day(0, PROTEIN.id, 10)]);
    expect(result.loggedDays).toBe(3);
    expect(result.lowNutrients).toEqual([]);
  });
});

describe("today can only cancel", () => {
  it("drops a low nutrient from the active list once today reaches 75%", () => {
    const result = evaluate([...proteinWeek([20, 20, 20, 20]), ...day(0, PROTEIN.id, 75)]);
    const protein = result.lowNutrients.find((n) => n.nutrientId === "protein")!;
    expect(protein.caughtUpToday).toBe(true);
    expect(protein.todayPct).toBe(75);
    expect(result.activeLowNutrients.map((n) => n.nutrientId)).not.toContain("protein");
  });

  it("keeps it active when today is still under 75%", () => {
    const result = evaluate([...proteinWeek([20, 20, 20, 20]), ...day(0, PROTEIN.id, 74)]);
    expect(result.activeLowNutrients.map((n) => n.nutrientId)).toContain("protein");
  });

  it("a low today never triggers a nutrient that the week covered", () => {
    const result = evaluate([...proteinWeek([100, 100, 100, 100]), ...day(0, PROTEIN.id, 0)]);
    expect(lowIds(result)).not.toContain("protein");
  });

  it("an incomplete today still cancels when its known part reaches 75%", () => {
    const today = [...day(0, PROTEIN.id, 80), entry(TODAY, BLANK_LABEL.id, 50, "snacks")];
    const result = evaluate([...proteinWeek([20, 20, 20, 20]), ...today]);
    expect(result.lowNutrients.find((n) => n.nutrientId === "protein")!.caughtUpToday).toBe(true);
  });
});

describe("unknown is never low", () => {
  it("skips a nutrient when every day has a food that left it blank", () => {
    const diary = [1, 2, 3, 4, 5].flatMap((n) => {
      const date = addDays(TODAY, -n);
      return [entry(date, BLANK_LABEL.id, 100, "lunch"), entry(date, WATER.id, 100, "dinner")];
    });
    const result = evaluate(diary);
    expect(result.enoughLoggedDays).toBe(true);
    expect(lowIds(result)).not.toContain("protein");
    expect(lowIds(result)).not.toContain("vitaminC");
  });

  it("skips a nutrient with only 2 counted days", () => {
    const diary = [
      ...proteinWeek([10, 10]),
      ...[3, 4, 5].flatMap((n) => [...day(n, PROTEIN.id, 10), entry(addDays(TODAY, -n), BLANK_LABEL.id, 30, "snacks")]),
    ];
    const result = evaluate(diary);
    expect(result.loggedDays).toBe(5);
    expect(lowIds(result)).not.toContain("protein");
  });

  it("treats a food the app can no longer find as unknown", () => {
    const diary = [1, 2, 3, 4].flatMap((n) => [
      entry(addDays(TODAY, -n), "deleted-food", 100, "lunch"),
      entry(addDays(TODAY, -n), WATER.id, 100, "dinner"),
    ]);
    expect(lowIds(evaluate(diary))).not.toContain("protein");
  });

  it("reports no sufficient data when nothing had 3 counted days", () => {
    const diary = [1, 2, 3, 4].flatMap((n) => {
      const date = addDays(TODAY, -n);
      return [entry(date, BLANK_LABEL.id, 100, "lunch"), entry(date, BLANK_LABEL.id, 100, "dinner")];
    });
    const result = evaluate(diary);
    expect(result.enoughLoggedDays).toBe(true);
    expect(result.hasSufficientData).toBe(false);
  });
});

describe("exactly 3 counted days", () => {
  function threeCounted(pcts: [number, number, number]): DiaryEntry[] {
    return [
      ...proteinWeek(pcts),
      // A fourth logged day with a blank food: logged, but not counted for protein.
      ...day(4, PROTEIN.id, 10),
      entry(addDays(TODAY, -4), BLANK_LABEL.id, 30, "snacks"),
    ];
  }

  it("is low only when all 3 counted days are under 75%", () => {
    const result = evaluate(threeCounted([60, 60, 70]));
    const protein = result.lowNutrients.find((n) => n.nutrientId === "protein")!;
    expect(protein.countedDays).toBe(3);
    expect(protein.daysUnder75).toBe(3);
  });

  it("is not low when one of the 3 reaches 75%, even with a low average", () => {
    const result = evaluate(threeCounted([30, 30, 75]));
    expect(lowIds(result)).not.toContain("protein");
  });
});

describe("65/75 boundaries", () => {
  it("an average of exactly 65% is not low", () => {
    expect(lowIds(evaluate(proteinWeek([65, 65, 65, 65])))).not.toContain("protein");
  });

  it("an average just under 65% is low", () => {
    const result = evaluate(proteinWeek([64.9, 64.9, 64.9, 64.9]));
    const protein = result.lowNutrients.find((n) => n.nutrientId === "protein")!;
    expect(protein.roundedPct).toBe(65);
    expect(protein.averagePct).toBeLessThan(65);
  });

  it("a day at exactly 75% is not an under-75 day", () => {
    // Average 60%, but only 2 days are under 75%.
    expect(lowIds(evaluate(proteinWeek([30, 30, 75, 75, 90])))).not.toContain("protein");
  });

  it("needs at least 3 under-75 days even when the average is low", () => {
    expect(lowIds(evaluate(proteinWeek([10, 10, 80, 80, 80, 80])))).not.toContain("protein");
    expect(lowIds(evaluate(proteinWeek([10, 10, 74, 80, 80])))).toContain("protein");
  });
});

describe("targets: DV vs DRI", () => {
  const ironWeek = () => [1, 2, 3, 4].flatMap((n) => day(n, IRON.id, 100)); // 10 mg a day

  it("skips iron, potassium and calcium without age and sex", () => {
    expect(resolveLowNutrientTarget("iron", {})).toBeNull();
    expect(resolveLowNutrientTarget("potassium", {})).toBeNull();
    expect(resolveLowNutrientTarget("calcium", { profile: { sex: "female" } })).toBeNull();
    expect(resolveLowNutrientTarget("calcium", { profile: { age: 40 } })).toBeNull();
    // 10 mg is 56% of the 18 mg DV, but iron is skipped, never guessed.
    expect(lowIds(evaluate(ironWeek(), {}))).not.toContain("iron");
  });

  it("also skips them when the general reference mode is chosen", () => {
    expect(resolveLowNutrientTarget("iron", { profile: { sex: "female", age: 40, referenceMode: "general" } })).toBeNull();
  });

  it("uses the DRI once age and sex are set", () => {
    const woman = { profile: { sex: "female" as const, age: 40 } };
    const man = { profile: { sex: "male" as const, age: 40 } };
    expect(resolveLowNutrientTarget("iron", woman)).toEqual({ value: 18, label: "NASEM RDA" });
    expect(resolveLowNutrientTarget("iron", man)).toEqual({ value: 8, label: "NASEM RDA" });
    expect(lowIds(evaluate(ironWeek(), woman))).toContain("iron"); // 10 of 18 mg = 56%
    expect(lowIds(evaluate(ironWeek(), man))).not.toContain("iron"); // 10 of 8 mg
  });

  it("uses the DV for nutrients without the age and sex rule", () => {
    expect(resolveLowNutrientTarget("vitaminC", {})).toEqual({ value: 90, label: "FDA Daily Value" });
  });

  it("uses a given protein target, else the FDA DV", () => {
    expect(resolveLowNutrientTarget("protein", { proteinGrams: 120 })).toEqual({ value: 120, label: "Daily target" });
    expect(resolveLowNutrientTarget("protein", {})).toEqual({ value: 50, label: "FDA Daily Value" });
  });
});

describe("ranking", () => {
  it("lists the lowest average first", () => {
    const diary = [1, 2, 3, 4].flatMap((n) => {
      const date = addDays(TODAY, -n);
      return [entry(date, PROTEIN.id, 40, "lunch"), entry(date, CITRUS.id, 10, "dinner")];
    });
    const result = evaluate(diary, PROTEIN_TARGET, ["protein", "vitaminC"]);
    expect(lowIds(result)).toEqual(["vitaminC", "protein"]);
  });

  it("only evaluates the nutrients it is asked about", () => {
    const result = evaluate(proteinWeek([10, 10, 10, 10]), PROTEIN_TARGET, ["vitaminC"]);
    expect(lowIds(result)).toEqual(["vitaminC"]);
  });
});
