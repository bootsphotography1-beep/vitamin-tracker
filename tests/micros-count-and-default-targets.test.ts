import { describe, expect, it } from "vitest";
import { FOODS } from "../src/data/foods";
import { computeTotals, scaleFood } from "../src/lib/nutrition";
import { loadProfile } from "../src/lib/nutrientReference";
import {
  buildMacroColumns,
  buildMicronutrientScore,
  countMicrosInTotals,
  countReportedMicros,
  selectDiaryTargets,
  SCORE_NUTRIENT_IDS,
} from "../src/components/diaryNutrientPreviewModel";
import { effectiveSplit } from "../src/components/nutrition-setup/dailyTargetsModel";
import { gramsFor } from "../src/components/nutrition-setup/macroSplitEdit";
import { GENERAL_REFERENCE_KCAL } from "../src/lib/nutritionTargets";

const BANANA = FOODS.find((food) => food.id === "usda-173944") ?? FOODS.find((food) => /banana/i.test(food.name))!;

describe("one '+N micros' count (flag 5a)", () => {
  it("counts the same 28 scored micronutrients the Today card counts, never sodium", () => {
    expect(SCORE_NUTRIENT_IDS).toHaveLength(28);
    expect(SCORE_NUTRIENT_IDS).not.toContain("sodium");
    const everything = Object.fromEntries(SCORE_NUTRIENT_IDS.map((id) => [id, 1]));
    expect(countReportedMicros({ ...everything, sodium: 500 })).toBe(28);
  });

  it("a food, and a day made of that food, give the same count (a day is not a sum of entries)", () => {
    const entry = { id: "e1", date: "2026-12-12", foodId: BANANA.id, grams: 118, name: BANANA.name, meal: "breakfast" as const, addedAt: 1 };
    const one = countReportedMicros(scaleFood(BANANA, 118));
    const day = computeTotals([entry, { ...entry, id: "e2" }], (id) => FOODS.find((f) => f.id === id));
    expect(one).toBeGreaterThan(0);
    // Two bananas cover the same nutrients as one: the day count must not double.
    expect(countMicrosInTotals(day.totals)).toBe(one);
  });

  it("zero and unreported amounts do not count", () => {
    expect(countReportedMicros({ calcium: 0, iron: null, zinc: undefined, magnesium: 3 })).toBe(1);
  });

  it("'covered' (reached the daily value) can never exceed the '+N micros' a day reports", () => {
    const entry = { id: "e1", date: "2026-12-12", foodId: BANANA.id, grams: 118, name: BANANA.name, meal: "breakfast" as const, addedAt: 1 };
    const { totals } = computeTotals([entry], (id) => FOODS.find((f) => f.id === id));
    const score = buildMicronutrientScore(totals, loadProfile(), true);
    expect(score.covered).toBeLessThanOrEqual(countMicrosInTotals(totals));
  });
});

describe("Today and Daily targets agree before a preset is picked (flag 5b)", () => {
  it("with no body details and no chosen split, Today's macro goals are the goal's own split on 2,000 kcal: 100 / 250 / 67 g", () => {
    const profile = { ...loadProfile(), macroSplit: undefined };
    const targets = selectDiaryTargets(profile, null);
    expect(targets.energy).toBe(GENERAL_REFERENCE_KCAL);
    expect([targets.protein, targets.carbohydrates, Math.round(targets.totalFat)]).toEqual([100, 250, 67]);
  });

  it("matches the grams Daily targets shows for the same profile", () => {
    const profile = { ...loadProfile(), macroSplit: undefined };
    const split = effectiveSplit(profile);
    const targets = selectDiaryTargets(profile, null);
    expect(Math.round(targets.protein)).toBe(gramsFor("protein", split.protein, GENERAL_REFERENCE_KCAL));
    expect(Math.round(targets.carbohydrates)).toBe(gramsFor("carbohydrates", split.carbohydrates, GENERAL_REFERENCE_KCAL));
    expect(Math.round(targets.totalFat)).toBe(gramsFor("totalFat", split.totalFat, GENERAL_REFERENCE_KCAL));
  });

  it("after Higher protein (25 / 45 / 30) both read 125 / 225 / 67 g", () => {
    const profile = { ...loadProfile(), macroSplit: { protein: 0.25, carbohydrates: 0.45, totalFat: 0.3 } };
    const targets = selectDiaryTargets(profile, null);
    expect([targets.protein, targets.carbohydrates, Math.round(targets.totalFat)]).toEqual([125, 225, 67]);
  });

  it("a cut goal uses its own split too (25 / 45 / 30), the same as Daily targets", () => {
    const profile = { ...loadProfile(), macroSplit: undefined, goal: "cut" as const };
    const split = effectiveSplit(profile);
    const targets = selectDiaryTargets(profile, null);
    expect(Math.round(targets.protein)).toBe(gramsFor("protein", split.protein, GENERAL_REFERENCE_KCAL));
  });

  it("track-only keeps the general nutrient references (no split to show)", () => {
    const profile = { ...loadProfile(), macroSplit: undefined, goal: "track-only" as const };
    expect(selectDiaryTargets(profile, null).protein).toBe(50);
    expect(buildMacroColumns({} as never, selectDiaryTargets(profile, null), false, true)[0].targetText).toBe("");
  });
});
