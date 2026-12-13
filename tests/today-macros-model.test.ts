import { describe, expect, it } from "vitest";
import { NUTRIENT_MAP, type NutrientId } from "../src/data/nutrients";
import type { NutrientTotal } from "../src/lib/nutrition";
import { buildMacroColumns, selectDiaryTargets } from "../src/components/diaryNutrientPreviewModel";
import { estimateNutritionTargets } from "../src/lib/nutritionTargets";

function totalsFor(values: Partial<Record<NutrientId, number>>): Record<NutrientId, NutrientTotal> {
  const out = {} as Record<NutrientId, NutrientTotal>;
  for (const id of Object.keys(NUTRIENT_MAP) as NutrientId[]) {
    out[id] = { id, label: NUTRIENT_MAP[id].label, unit: NUTRIENT_MAP[id].unit, sum: values[id] ?? null, complete: true };
  }
  return out;
}

const complete = { version: 1, goal: "maintain", sex: "female", age: 30, heightCm: 165, weightKg: 62, activity: "light" } as const;

describe("buildMacroColumns · personalized flag", () => {
  const totals = totalsFor({ protein: 82.4, carbohydrates: 97.6, totalFat: 28.2 });

  it("is personalized with a person's own target, with whole-gram amounts and targets", () => {
    const own = estimateNutritionTargets(complete as never);
    expect(own).not.toBeNull();
    const cols = buildMacroColumns(totals, selectDiaryTargets(complete as never, own), true, false, own != null);
    expect(cols.every((c) => c.personalized)).toBe(true);
    expect(cols[0].grams).toBe(82);
    expect(cols[1].grams).toBe(98);
    expect(cols[2].grams).toBe(28);
    expect(cols[0].targetGrams).toBe(Math.round(own!.protein));
    expect(cols[0].fill).toBeGreaterThan(0);
  });

  it("is not personalized when the target is the general reference (no profile)", () => {
    const targets = selectDiaryTargets({}, null);
    const cols = buildMacroColumns(totals, targets, true, false, false);
    expect(cols.every((c) => !c.personalized)).toBe(true);
    expect(cols.every((c) => c.targetGrams === null)).toBe(true);
    expect(cols[0].grams).toBe(82);
  });

  it("defaults to not personalized, and track-only is never personalized", () => {
    const targets = selectDiaryTargets({}, null);
    expect(buildMacroColumns(totals, targets, true).every((c) => !c.personalized)).toBe(true);
    expect(buildMacroColumns(totals, targets, true, true, true).every((c) => !c.personalized)).toBe(true);
    expect(estimateNutritionTargets({ version: 1, goal: "track-only" } as never)).toBeNull();
  });

  it("reports unknown amounts as null grams", () => {
    const cols = buildMacroColumns(totalsFor({}), selectDiaryTargets({}, null), true, false, false);
    expect(cols.every((c) => c.grams === null)).toBe(true);
  });
});
