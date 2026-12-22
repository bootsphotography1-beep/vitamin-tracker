/* Calories and macros agree everywhere (Fin, 2026-12-21): 4 kcal per gram of protein and carbs, 9 per gram of fat,
 * whole grams, and the sum is the calorie goal exactly. */
import { describe, expect, it } from "vitest";
import {
  GENERAL_REFERENCE_KCAL,
  MACRO_SPLITS,
  effectiveMacroShares,
  estimateNutritionTargets,
  macroGramRange,
  macroGrams,
  sharesOfGrams,
  type MacroGrams,
  type MacroSplit,
} from "../src/lib/nutritionTargets";
import { cleanProfile, type NutritionProfile } from "../src/lib/nutrientReference";
import { selectDiaryTargets } from "../src/components/diaryNutrientPreviewModel";
import { MACRO_KEYS, setGrams, setPercent, toPercentSplit, toShares } from "../src/components/nutrition-setup/macroSplitEdit";

const kcal = (g: MacroGrams) => 4 * g.protein + 4 * g.carbohydrates + 9 * g.totalFat;
const ENERGIES = Array.from({ length: 5201 }, (_, i) => 800 + i);
const SPLITS: MacroSplit[] = [
  ...Object.values(MACRO_SPLITS),
  { protein: 0.05, carbohydrates: 0.9, totalFat: 0.05 },
  { protein: 0.9, carbohydrates: 0.05, totalFat: 0.05 },
  { protein: 0.05, carbohydrates: 0.05, totalFat: 0.9 },
  { protein: 0.28, carbohydrates: 0.45, totalFat: 0.27 },
  { protein: 0.333, carbohydrates: 0.333, totalFat: 0.334 },
];

/** Whole grams, in range, adding up exactly. Returns a description of the first problem, or null. */
function problem(energy: number, grams: MacroGrams): string | null {
  if (kcal(grams) !== energy) return `${energy}: ${JSON.stringify(grams)} is ${kcal(grams)} kcal`;
  for (const key of MACRO_KEYS) {
    const { min, max } = macroGramRange(key, energy);
    if (!Number.isInteger(grams[key]) || grams[key] < min || grams[key] > max) return `${energy}: ${key} ${grams[key]} outside ${min}–${max}`;
  }
  return null;
}

describe("macroGrams", () => {
  it("adds up exactly for every calorie goal from 800 to 6,000 and stays close to the split", () => {
    for (const split of SPLITS) {
      for (const energy of ENERGIES) {
        const grams = macroGrams(energy, split);
        const bad = problem(energy, grams);
        if (bad) throw new Error(bad);
        // Fat moves at most 2 g from its ideal (a little more at the 5% edges, where every macro keeps its minimum).
        const inner = Math.min(split.protein, split.carbohydrates, split.totalFat) > 0.1;
        if (inner && Math.abs(grams.totalFat - (energy * split.totalFat) / 9) > 2.001) throw new Error(`fat off at ${energy}`);
        if (inner && Math.abs(grams.protein - (energy * split.protein) / 4) > 0.501) throw new Error(`protein off at ${energy}`);
      }
    }
  });

  it("survives being stored and read back", () => {
    for (const split of SPLITS) {
      for (const energy of ENERGIES.filter((value) => value % 7 === 0)) {
        const first = macroGrams(energy, split);
        const stored = cleanProfile({ calorieMode: "manual", manualCalories: energy, macroSplit: sharesOfGrams(first, energy) });
        const again = estimateNutritionTargets(stored)!;
        expect([energy, again.protein, again.carbohydrates, again.totalFat]).toEqual([energy, first.protein, first.carbohydrates, first.totalFat]);
        const percents = cleanProfile({ calorieMode: "manual", manualCalories: energy, macroSplit: toShares(toPercentSplit(split)) });
        expect(estimateNutritionTargets(percents)).toMatchObject(macroGrams(energy, toShares(toPercentSplit(split))));
      }
    }
  });
});

describe("after edits", () => {
  it("typed grams stay as typed (fat within 2 g) and the total is still the goal", () => {
    for (const energy of [800, 1201, 1350, 1850, 2000, 2137, 3333, 6000]) {
      for (const key of MACRO_KEYS) {
        const { min, max } = macroGramRange(key, energy);
        for (let grams = 0; grams <= max + 40; grams += 1) {
          const next = macroGrams(energy, setGrams(MACRO_SPLITS.maintain, key, grams, energy));
          const bad = problem(energy, next);
          if (bad) throw new Error(`${key} ${grams}: ${bad}`);
          if (grams >= min + 3 && grams <= max - 12 && Math.abs(next[key] - grams) > (key === "totalFat" ? 2 : 0)) {
            throw new Error(`${energy}: typed ${key} ${grams}, got ${next[key]}`);
          }
        }
      }
    }
  });

  it("percent edits add up too", () => {
    for (const energy of [800, 1350, 2137, 6000]) {
      for (const key of MACRO_KEYS) {
        for (let percent = 0; percent <= 100; percent += 1) {
          expect(problem(energy, macroGrams(energy, toShares(setPercent({ protein: 20, carbohydrates: 50, totalFat: 30 }, key, percent))))).toBeNull();
        }
      }
    }
  });
});

describe("every place that sets targets", () => {
  const body: NutritionProfile = { sex: "male", age: 35, heightCm: 180, weightKg: 80, activity: "sedentary" };

  it("adds up for every goal, automatic or manual, with Coach on or off", () => {
    for (const goal of ["cut", "maintain", "gain"] as const) {
      for (const weightKg of [45, 80, 128, 200]) {
        for (const manualCalories of [undefined, 800, 1201, 1999, 2600]) {
          for (const coachEnabled of [false, true]) {
            const profile: NutritionProfile = { ...body, goal, weightKg, ...(manualCalories ? { calorieMode: "manual", manualCalories } : {}) };
            const targets = estimateNutritionTargets(profile, { coachEnabled })!;
            expect(problem(targets.energy, targets)).toBeNull();
          }
        }
      }
    }
  });

  it("a split saved before this fix lines up as soon as it is read", () => {
    // Older builds stored exact shares and rounded each macro on its own: 2,000 kcal read 125 / 225 / 67 g (2,003 kcal).
    const saved: NutritionProfile = { calorieMode: "manual", manualCalories: 2000, macroSplit: { protein: 0.25, carbohydrates: 0.45, totalFat: 0.3 } };
    const targets = estimateNutritionTargets(saved)!;
    expect(kcal(targets)).toBe(2000);
    expect(saved.macroSplit).toEqual(effectiveMacroShares(saved, 2000));
  });

  it("the general 2,000 kcal reference adds up as well", () => {
    expect(kcal(selectDiaryTargets({}, null))).toBe(GENERAL_REFERENCE_KCAL);
  });
});
