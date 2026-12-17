import { describe, expect, it } from "vitest";
import { FOODS } from "../src/data/foods";
import { computeTotals } from "../src/lib/nutrition";
import { loadProfile } from "../src/lib/nutrientReference";
import * as model from "../src/components/diaryNutrientPreviewModel";
import {
  buildMacroColumns,
  buildMicronutrientScore,
  countMicrosAtTarget,
  selectDiaryTargets,
} from "../src/components/diaryNutrientPreviewModel";
import { effectiveSplit } from "../src/components/nutrition-setup/dailyTargetsModel";
import { gramsFor } from "../src/components/nutrition-setup/macroSplitEdit";
import { GENERAL_REFERENCE_KCAL } from "../src/lib/nutritionTargets";

const BANANA = FOODS.find((food) => food.id === "usda-173944") ?? FOODS.find((food) => /banana/i.test(food.name))!;

describe("micros count only nutrients that reached their daily target (Fin, 2026-12-13)", () => {
  const profile = () => ({ ...loadProfile(), macroSplit: undefined });
  const entryOf = (grams: number, id = "e1") => ({ id, date: "2026-12-12", foodId: BANANA.id, grams, name: BANANA.name, meal: "breakfast" as const, addedAt: 1 });
  const totalsOf = (entries: ReturnType<typeof entryOf>[]) => computeTotals(entries, (id) => FOODS.find((f) => f.id === id)).totals;

  it("the old any-amount helpers are gone: nothing counts a nutrient for a small amount", () => {
    expect(Object.keys(model)).not.toContain("countReportedMicros");
    expect(Object.keys(model)).not.toContain("countMicrosInTotals");
  });

  it("countMicrosAtTarget is exactly the 'covered' count the Today ring and the header line use", () => {
    const totals = totalsOf([entryOf(118)]);
    expect(countMicrosAtTarget(totals, profile())).toBe(buildMicronutrientScore(totals, profile(), true).covered);
  });

  it("one banana brings nothing to its daily target, so there is no '+N micros' to show (N = 0)", () => {
    expect(countMicrosAtTarget(totalsOf([entryOf(118)]), profile())).toBe(0);
  });

  it("a big enough amount of a food reaches targets, and more food never lowers the count", () => {
    const small = countMicrosAtTarget(totalsOf([entryOf(118)]), profile());
    const huge = countMicrosAtTarget(totalsOf([entryOf(3000)]), profile());
    const two = countMicrosAtTarget(totalsOf([entryOf(3000), entryOf(3000, "e2")]), profile());
    expect(huge).toBeGreaterThan(small);
    expect(two).toBeGreaterThanOrEqual(huge);
    expect(huge).toBeLessThanOrEqual(28);
  });

  it("a day's covered count is never lower than what any one of its foods reaches alone", () => {
    const a = entryOf(3000, "a");
    const b = entryOf(118, "b");
    const day = countMicrosAtTarget(totalsOf([a, b]), profile());
    expect(day).toBeGreaterThanOrEqual(countMicrosAtTarget(totalsOf([a]), profile()));
    expect(day).toBeGreaterThanOrEqual(countMicrosAtTarget(totalsOf([b]), profile()));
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
