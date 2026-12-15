import { describe, expect, it } from "vitest";
import type { Food } from "../src/data/foodTypes";
import {
  buildVerifiedQuickLogBatch,
  quickLogMeal,
  type QuickLogBatchInput,
} from "../src/lib/coach/quickLog";
import { gramsForLoggedAmount } from "../src/lib/loggedAmount";
import { scaleFood } from "../src/lib/nutrition";

const egg: Food = {
  id: "test-egg",
  name: "Egg",
  qualifier: "whole, cooked",
  source: "usda",
  per100g: { energy: 143, protein: 12.6, carbohydrates: 0.7, totalFat: 9.5 },
  servings: [{ label: "1 large", grams: 50 }],
};

const banana: Food = {
  id: "test-banana",
  name: "Banana",
  source: "usda",
  per100g: { energy: 89, protein: 1.1, carbohydrates: 22.8, totalFat: 0.3 },
  servings: [{ label: "1 medium", grams: 118 }],
};

const chicken: Food = {
  id: "test-chicken",
  name: "Chicken breast",
  qualifier: "meat only, cooked",
  source: "usda",
  per100g: { energy: 165, protein: 31, carbohydrates: 0, totalFat: 3.6 },
  servings: [{ label: "1 breast", grams: 172 }],
};

const eggSandwich: Food = {
  id: "test-egg-sandwich",
  name: "Egg sandwich",
  source: "usda",
  per100g: { energy: 200, protein: 9, carbohydrates: 24, totalFat: 7 },
  servings: [{ label: "1 sandwich", grams: 140 }],
};

const mystery: Food = {
  id: "test-mystery",
  name: "Mystery spread",
  source: "label",
  per100g: { energy: 200, totalFat: 10 },
  servings: [{ label: "1 serving", grams: 30 }],
};

const catalogue: Food[] = [egg, banana, chicken, eggSandwich, mystery];

function spanOf(line: string, text: string, from = 0): { spanStart: number; spanEnd: number } {
  const start = line.indexOf(text, from);
  if (start < 0) throw new Error(`fixture text not in line: ${text}`);
  return { spanStart: start, spanEnd: start + text.length };
}

function matchFor(line: string, text: string, foodId: string, amount: number, unit: string, extra: object = {}, from = 0) {
  return { foodId, amount, unit, ...spanOf(line, text, from), ...extra };
}

function batch(overrides: Partial<QuickLogBatchInput> = {}): QuickLogBatchInput {
  const line = "egg and banana for lunch";
  return {
    line,
    hour: 8,
    date: "2026-12-15",
    addedAt: 1_700_000_000_000,
    entryIds: ["entry-1", "entry-2"],
    catalogue,
    matches: [matchFor(line, "egg", "test-egg", 100, "g"), matchFor(line, "banana", "test-banana", 118, "g")],
    ...overrides,
  };
}

describe("quickLogMeal", () => {
  it("uses explicit meal words before the clock", () => {
    expect(quickLogMeal("egg for lunch", 8)).toBe("lunch");
    expect(quickLogMeal("toast for breakfast", 19)).toBe("breakfast");
    expect(quickLogMeal("chips as a snack", 12)).toBe("snacks");
    expect(quickLogMeal("nuts as snacks", 18)).toBe("snacks");
    expect(quickLogMeal("Lunch: chicken and rice", 7)).toBe("lunch");
    expect(quickLogMeal("egg supper", 8)).toBe("dinner");
  });

  it("falls back to time of day with clear boundaries", () => {
    expect(quickLogMeal("egg", 5)).toBe("breakfast");
    expect(quickLogMeal("egg", 10)).toBe("breakfast");
    expect(quickLogMeal("egg", 11)).toBe("lunch");
    expect(quickLogMeal("egg", 14)).toBe("lunch");
    expect(quickLogMeal("egg", 15)).toBe("snacks");
    expect(quickLogMeal("egg", 17)).toBe("snacks");
    expect(quickLogMeal("egg", 18)).toBe("dinner");
    expect(quickLogMeal("egg", 21)).toBe("dinner");
    expect(quickLogMeal("egg", 22)).toBe("snacks");
    expect(quickLogMeal("egg", 0)).toBe("snacks");
    expect(quickLogMeal("egg", 4)).toBe("snacks");
  });

  it("fails closed on ambiguous or negated meal words", () => {
    expect(quickLogMeal("egg for breakfast and lunch", 8)).toBeNull();
    expect(quickLogMeal("egg not for lunch", 18)).toBeNull();
    expect(quickLogMeal("brunch egg", 8)).toBeNull();
  });

  it("fails closed on invalid hours and respects word boundaries", () => {
    expect(quickLogMeal("egg", -1)).toBeNull();
    expect(quickLogMeal("egg", 24)).toBeNull();
    expect(quickLogMeal("egg", 7.5)).toBeNull();
    expect(quickLogMeal("egg", Number.NaN)).toBeNull();
    expect(quickLogMeal(null as unknown as string, 8)).toBeNull();
    expect(quickLogMeal("lunchmeat sandwich", 19)).toBe("dinner");
  });
});

describe("buildVerifiedQuickLogBatch success", () => {
  it("logs a complete batch with catalogue-precise macros and the words-first meal", () => {
    const result = buildVerifiedQuickLogBatch(batch());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.meal).toBe("lunch");
    expect(result.entries).toHaveLength(2);
    expect(result.entries[0]).toMatchObject({
      id: "entry-1",
      date: "2026-12-15",
      foodId: "test-egg",
      grams: 100,
      amount: 100,
      unit: "g",
      name: "Egg",
      qualifier: "whole, cooked",
      meal: "lunch",
      addedAt: 1_700_000_000_000,
    });
    expect(result.entries[1]).toMatchObject({ id: "entry-2", foodId: "test-banana", grams: 118 });
    expect(result.entries[1]).not.toHaveProperty("qualifier");
    expect(result.items[0]?.macros).toEqual({ energy: 143, protein: 12.6, carbohydrates: 0.7, totalFat: 9.5 });
    expect(result.items[1]?.macros).toEqual({ energy: 105.02, protein: 1.3, carbohydrates: 26.9, totalFat: 0.35 });
  });

  it("assigns ids in span order and does not reorder the caller's matches", () => {
    const line = "banana and egg for lunch";
    const matches = [matchFor(line, "egg", "test-egg", 100, "g"), matchFor(line, "banana", "test-banana", 118, "g")];
    const result = buildVerifiedQuickLogBatch(batch({ line, matches }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entries.map((e) => e.foodId)).toEqual(["test-banana", "test-egg"]);
    expect(result.entries.map((e) => e.id)).toEqual(["entry-1", "entry-2"]);
    expect(matches.map((m) => m.foodId)).toEqual(["test-egg", "test-banana"]);
  });

  it("accepts exact model grams, macros, meal, and span text when they agree with local values", () => {
    const line = "1 grilled chicken for dinner";
    const result = buildVerifiedQuickLogBatch(
      batch({
        line,
        hour: 9,
        entryIds: ["only"],
        matches: [
          matchFor(line, "grilled chicken", "test-chicken", 150, "grams", {
            grams: 150,
            macros: { energy: 247.5, protein: 46.5, carbohydrates: 0, totalFat: 5.4 },
            meal: "dinner",
            spanText: "grilled chicken",
          }),
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.meal).toBe("dinner");
    expect(result.entries[0]).toMatchObject({ grams: 150, amount: 150, unit: "g" });
  });

  it("derives grams and macros from the resolved unit, not from model numbers", () => {
    const line = "egg";
    const result = buildVerifiedQuickLogBatch(
      batch({
        line,
        hour: 8,
        entryIds: ["only"],
        matches: [matchFor(line, "egg", "test-egg", 1, "oz")],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const expectedGrams = gramsForLoggedAmount({ amount: 1, unit: "oz" }, egg.servings);
    expect(expectedGrams).not.toBeNull();
    expect(result.entries[0]?.grams).toBe(Math.round((expectedGrams as number) * 100) / 100);
    const scaled = scaleFood(egg, result.entries[0]?.grams ?? 0);
    expect(result.items[0]?.macros.energy).toBe(scaled.energy);
    expect(result.items[0]?.macros.protein).toBe(scaled.protein);
  });
});

describe("buildVerifiedQuickLogBatch rejects the whole batch", () => {
  it("rejects unknown, duplicate, and invented foods", () => {
    const line = "egg";
    expect(
      buildVerifiedQuickLogBatch(batch({ line, entryIds: ["a"], matches: [matchFor(line, "egg", "nope", 100, "g")] })),
    ).toEqual({ ok: false, reason: "unknown-food" });

    const dupLine = "egg and egg";
    expect(
      buildVerifiedQuickLogBatch(
        batch({
          line: dupLine,
          entryIds: ["a", "b"],
          matches: [matchFor(dupLine, "egg", "test-egg", 100, "g"), matchFor(dupLine, "egg", "test-egg", 100, "g", {}, 4)],
        }),
      ),
    ).toEqual({ ok: false, reason: "duplicate-food" });

    expect(
      buildVerifiedQuickLogBatch(batch({ line: "banana", entryIds: ["a"], matches: [matchFor("banana", "banana", "test-egg", 100, "g")] })),
    ).toEqual({ ok: false, reason: "span-food-mismatch" });
  });

  it("rejects bad spans: out of range, text mismatch, and overlap", () => {
    const line = "egg";
    expect(
      buildVerifiedQuickLogBatch(
        batch({ line, entryIds: ["a"], matches: [{ foodId: "test-egg", amount: 100, unit: "g", spanStart: 0, spanEnd: 99 }] }),
      ),
    ).toEqual({ ok: false, reason: "span-out-of-range" });

    expect(
      buildVerifiedQuickLogBatch(
        batch({ line, entryIds: ["a"], matches: [matchFor(line, "egg", "test-egg", 100, "g", { spanText: "toast" })] }),
      ),
    ).toEqual({ ok: false, reason: "span-text-mismatch" });

    const sandwichLine = "egg sandwich";
    expect(
      buildVerifiedQuickLogBatch(
        batch({
          line: sandwichLine,
          entryIds: ["a", "b"],
          matches: [
            matchFor(sandwichLine, "egg", "test-egg", 100, "g"),
            matchFor(sandwichLine, "egg sandwich", "test-egg-sandwich", 140, "g"),
          ],
        }),
      ),
    ).toEqual({ ok: false, reason: "span-overlap" });
  });

  it("rejects partial coverage of the line", () => {
    const line = "egg and jam";
    expect(
      buildVerifiedQuickLogBatch(batch({ line, entryIds: ["a"], matches: [matchFor(line, "egg", "test-egg", 100, "g")] })),
    ).toEqual({ ok: false, reason: "uncovered-words" });
  });

  it("rejects unbounded, malformed, and unresolvable amounts", () => {
    const line = "egg";
    for (const amount of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        buildVerifiedQuickLogBatch(batch({ line, entryIds: ["a"], matches: [matchFor(line, "egg", "test-egg", amount, "g")] })),
      ).toEqual({ ok: false, reason: "invalid-amount" });
    }
    expect(
      buildVerifiedQuickLogBatch(batch({ line, entryIds: ["a"], matches: [matchFor(line, "egg", "test-egg", 0.5, "g")] })),
    ).toEqual({ ok: false, reason: "amount-out-of-bounds" });
    expect(
      buildVerifiedQuickLogBatch(batch({ line, entryIds: ["a"], matches: [matchFor(line, "egg", "test-egg", 100, "lb")] })),
    ).toEqual({ ok: false, reason: "amount-out-of-bounds" });
    expect(
      buildVerifiedQuickLogBatch(batch({ line, entryIds: ["a"], matches: [matchFor(line, "egg", "test-egg", 1, "crate")] })),
    ).toEqual({ ok: false, reason: "unresolved-unit" });
    expect(
      buildVerifiedQuickLogBatch(batch({ line, entryIds: ["a"], matches: [matchFor(line, "egg", "test-egg", 100, "g", { grams: 999 })] })),
    ).toEqual({ ok: false, reason: "grams-mismatch" });
  });

  it("rejects imprecise or incomplete macros, and foods missing macro data", () => {
    const line = "egg";
    expect(
      buildVerifiedQuickLogBatch(
        batch({ line, entryIds: ["a"], matches: [matchFor(line, "egg", "test-egg", 100, "g", { macros: { energy: 999, protein: 12.6, carbohydrates: 0.7, totalFat: 9.5 } })] }),
      ),
    ).toEqual({ ok: false, reason: "macros-mismatch" });
    expect(
      buildVerifiedQuickLogBatch(
        batch({ line, entryIds: ["a"], matches: [matchFor(line, "egg", "test-egg", 100, "g", { macros: { energy: 143 } })] }),
      ),
    ).toEqual({ ok: false, reason: "invalid-macros" });
    expect(
      buildVerifiedQuickLogBatch(
        batch({
          line,
          entryIds: ["a"],
          matches: [matchFor(line, "egg", "test-egg", 100, "g", { macros: { energy: 143, protein: 12.6, carbohydrates: 0.7, totalFat: 9.5, fiber: 0 } })],
        }),
      ),
    ).toEqual({ ok: false, reason: "invalid-macros" });

    const mysteryLine = "mystery spread";
    expect(
      buildVerifiedQuickLogBatch(
        batch({ line: mysteryLine, entryIds: ["a"], matches: [matchFor(mysteryLine, "mystery spread", "test-mystery", 100, "g")] }),
      ),
    ).toEqual({ ok: false, reason: "missing-macros" });
  });

  it("rejects a model meal that disagrees with the locally resolved meal", () => {
    const line = "egg for breakfast";
    expect(
      buildVerifiedQuickLogBatch(
        batch({ line, hour: 19, entryIds: ["a"], matches: [matchFor(line, "egg", "test-egg", 100, "g", { meal: "dinner" })] }),
      ),
    ).toEqual({ ok: false, reason: "meal-mismatch" });
  });

  it("rejects malformed matches and smuggled extra fields", () => {
    const line = "egg";
    expect(buildVerifiedQuickLogBatch(batch({ matches: null as unknown as unknown[] }))).toEqual({ ok: false, reason: "invalid-match" });
    expect(buildVerifiedQuickLogBatch(batch({ line, entryIds: ["a"], matches: [null] }))).toEqual({ ok: false, reason: "invalid-match" });
    expect(
      buildVerifiedQuickLogBatch(
        batch({ line, entryIds: ["a"], matches: [matchFor(line, "egg", "test-egg", 100, "g", { name: "Egg", date: "2026-12-15" })] }),
      ),
    ).toEqual({ ok: false, reason: "invalid-match" });
  });

  it("rejects invalid batch inputs before looking at foods", () => {
    expect(buildVerifiedQuickLogBatch(batch({ line: "   " }))).toEqual({ ok: false, reason: "invalid-line" });
    expect(buildVerifiedQuickLogBatch(batch({ line: "egg ".repeat(200) }))).toEqual({ ok: false, reason: "invalid-line" });
    expect(buildVerifiedQuickLogBatch(batch({ hour: 24 }))).toEqual({ ok: false, reason: "invalid-hour" });
    expect(buildVerifiedQuickLogBatch(batch({ line: "egg for breakfast and lunch" }))).toEqual({ ok: false, reason: "ambiguous-meal" });
    expect(buildVerifiedQuickLogBatch(batch({ date: "2026-02-30" }))).toEqual({ ok: false, reason: "invalid-date" });
    expect(buildVerifiedQuickLogBatch(batch({ date: "12/15/2026" }))).toEqual({ ok: false, reason: "invalid-date" });
    expect(buildVerifiedQuickLogBatch(batch({ addedAt: -1 }))).toEqual({ ok: false, reason: "invalid-added-at" });
    expect(buildVerifiedQuickLogBatch(batch({ addedAt: 1.5 }))).toEqual({ ok: false, reason: "invalid-added-at" });
    expect(buildVerifiedQuickLogBatch(batch({ entryIds: ["entry-1", "entry-1"] }))).toEqual({ ok: false, reason: "invalid-entry-ids" });
    expect(buildVerifiedQuickLogBatch(batch({ entryIds: ["entry-1"] }))).toEqual({ ok: false, reason: "invalid-entry-ids" });
    expect(buildVerifiedQuickLogBatch(batch({ catalogue: [egg, egg] }))).toEqual({ ok: false, reason: "invalid-catalogue" });
    expect(buildVerifiedQuickLogBatch(batch({ matches: [], entryIds: [] }))).toEqual({ ok: false, reason: "empty-batch" });
    expect(
      buildVerifiedQuickLogBatch(batch({ matches: Array.from({ length: 21 }, () => ({})), entryIds: Array.from({ length: 21 }, (_, i) => `id-${i}`) })),
    ).toEqual({ ok: false, reason: "batch-too-large" });
    expect(buildVerifiedQuickLogBatch(null as unknown as QuickLogBatchInput)).toEqual({ ok: false, reason: "invalid-input" });
  });

  it("never returns a partial result when one match in a good batch is bad", () => {
    const line = "egg and banana for lunch";
    const result = buildVerifiedQuickLogBatch(
      batch({
        line,
        matches: [matchFor(line, "egg", "test-egg", 100, "g"), matchFor(line, "banana", "test-banana", -1, "g")],
      }),
    );
    expect(result).toEqual({ ok: false, reason: "invalid-amount" });
    expect(result).not.toHaveProperty("entries");
  });
});
