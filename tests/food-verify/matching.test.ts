import { describe, expect, it } from "vitest";
import usdaFixture from "./fixtures/usda-record.json";
import offIncompleteFixture from "./fixtures/off-incomplete-record.json";
import { decide, toSharedFood } from "../../supabase/functions/_shared/food-verify/decide.ts";
import { checkMacros, toPer100g } from "../../supabase/functions/_shared/food-verify/tolerance.ts";
import { canonicalizeGtin } from "../../supabase/functions/_shared/food-verify/normalize.ts";
import type { SourceRecord, SubmittedFood } from "../../supabase/functions/_shared/food-verify/types.ts";

const complete = { energy: 200, protein: 10, carbohydrates: 30, totalFat: 4 };
const submission = (overrides: Partial<SubmittedFood> = {}): SubmittedFood => ({
  name: "Farm plain yogurt", brand: "North Farm Inc.", servingGrams: 50, servingLabel: "half cup",
  perServing: { energy: 100, protein: 5, carbohydrates: 15, totalFat: 2 }, ...overrides,
});
const record = (overrides: Partial<SourceRecord> = {}): SourceRecord => ({
  source: "usda", sourceId: "food-1", name: "Plain Farm Yogurt", brand: "North Farm Co",
  servingGrams: 50, servingLabel: "half cup", per100g: { ...complete }, servings: [], sourceLicense: "public-domain", ...overrides,
});

describe("food verification matching", () => {
  it("matches an exact canonical barcode even when names differ", () => {
    const food = { ...record({ name: "Different official name", gtinUpc: "012345678905" }), per100g: { energy: 118, protein: 10.6, carbohydrates: 3.6, totalFat: 6.5 } };
    const result = decide(submission({ name: "Typed yogurt", brand: undefined, gtinUpc: "012345678905", servingGrams: 50, perServing: { energy: 59, protein: 5.3, carbohydrates: 1.8, totalFat: 3.25 } }), [food], new Set());
    expect(result.reason).toBe("matched");
    expect(canonicalizeGtin("012345678905")).toBe("00012345678905");
  });

  it("matches normalized name and agreeing brand", () => {
    expect(decide(submission(), [record()], new Set()).reason).toBe("matched");
  });

  it("allows generic foods without a brand", () => {
    const generic = record({ name: "Plain Farm Yogurt", brand: undefined });
    expect(decide(submission({ name: "Plain Farm Yogurt", brand: undefined }), [generic], new Set()).reason).toBe("matched");
  });

  it("does not choose between equally similar candidates", () => {
    const result = decide(submission(), [record({ sourceId: "one" }), record({ sourceId: "two" })], new Set());
    expect(result.reason).toBe("ambiguous");
  });

  it("accepts energy at the 10 percent boundary and rejects just outside it", () => {
    const close = record({ per100g: { ...complete, energy: 220 } });
    const outside = record({ per100g: { ...complete, energy: 220.01 } });
    expect(checkMacros(submission(), close).ok).toBe(true);
    expect(checkMacros(submission(), outside)).toMatchObject({ ok: false, reason: "macros_differ" });
  });

  it("uses the absolute energy floor for low energy values", () => {
    const low = submission({ servingGrams: 100, perServing: { energy: 30, protein: 5, carbohydrates: 2.5, totalFat: 0 } });
    const source = record({ per100g: { energy: 20, protein: 5, carbohydrates: 2.5, totalFat: 0 } });
    expect(checkMacros(low, source).ok).toBe(true);
    source.per100g.energy = 19.99;
    expect(checkMacros(low, source)).toMatchObject({ ok: false, reason: "macros_differ" });
  });

  it("uses the 15 percent macro boundary and 1.5 g absolute floor", () => {
    const atPercent = record({ per100g: { ...complete, protein: 11.5 } });
    const overPercent = record({ per100g: { ...complete, protein: 11.5001 } });
    expect(checkMacros(submission(), atPercent).ok).toBe(true);
    expect(checkMacros(submission(), overPercent)).toMatchObject({ ok: false, reason: "macros_differ" });
    const lowSubmission = submission({ servingGrams: 100, perServing: { energy: 100, protein: 0.5, carbohydrates: 20, totalFat: 0 } });
    const lowSource = record({ per100g: { energy: 100, protein: 2, carbohydrates: 20, totalFat: 0 } });
    expect(checkMacros(lowSubmission, lowSource).ok).toBe(true);
    lowSource.per100g.protein = 2.0001;
    expect(checkMacros(lowSubmission, lowSource)).toMatchObject({ ok: false, reason: "macros_differ" });
  });

  it("rejects missing user macros", () => {
    expect(decide(submission({ perServing: { energy: 100, protein: 5, totalFat: 2 } }), [record()], new Set()).reason).toBe("missing_macros");
  });

  it("rejects an Atwater-inconsistent submission", () => {
    expect(decide(submission({ perServing: { energy: 300, protein: 5, carbohydrates: 15, totalFat: 2 } }), [record()], new Set()).reason).toBe("inconsistent_input");
  });

  it("skips OFF records without complete core nutrients", () => {
    const incomplete = offIncompleteFixture as SourceRecord;
    expect(checkMacros(submission({ name: incomplete.name, brand: incomplete.brand }), incomplete)).toMatchObject({ ok: false, reason: "missing_macros" });
  });

  it("prefers a passing USDA candidate over OFF", () => {
    const off = record({ source: "off", sourceId: "off-1", sourceLicense: "ODbL-1.0" });
    const usda = record({ sourceId: "usda-1" });
    expect(decide(submission(), [off, usda], new Set()).sourceRecord?.source).toBe("usda");
  });

  it("returns already_in_catalog for known source ids", () => {
    expect(decide(submission(), [record()], new Set(["food-1"])).reason).toBe("already_in_catalog");
  });

  it("converts user serving amounts to per-100-g", () => {
    expect(toPer100g({ energy: 50, protein: 2, carbohydrates: 5, totalFat: 1 }, 25)).toEqual({ energy: 200, protein: 8, carbohydrates: 20, totalFat: 4 });
  });

  it("maps fixture-backed USDA values and never copies user name or brand into a shared row", () => {
    const source = usdaFixture as SourceRecord;
    const userName = "My secret handwritten food";
    const userBrand = "Private kitchen";
    const result = toSharedFood(source);
    expect(result.name).not.toBe(userName);
    expect(result.brand).not.toBe(userBrand);
    expect(Object.values(result).some((value) => value === userName || value === userBrand)).toBe(false);
    expect(result.name).toBe(source.name);
    expect(result.per_100g).toEqual(source.per100g);
  });
});
