import { describe, expect, it } from "vitest";
import { SUPPLEMENTS, supplementDef, type SupplementDef } from "../src/lib/supplements/catalog";
import {
  basisToStrength,
  defaultStrength,
  doseToBasis,
  FREEFORM_UNITS,
  manualNutrientDef,
  needsStrength,
  OTHER_SUPPLEMENT_DEF,
  strengthToBasis,
  unitsFor,
  type DoseInput,
} from "../src/lib/supplements/units";

function expectOkBasis(def: SupplementDef, dose: DoseInput): number {
  const result = doseToBasis(def, dose);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(`Expected ok dose, got ${result.reason}`);
  return result.basis;
}

describe("doseToBasis — nutrient supplements", () => {
  it("converts vitamin D3 doses across IU, mass, drops, and softgels", () => {
    const d3 = supplementDef("vitamin-d3")!;
    expect(expectOkBasis(d3, { amount: 2000, unit: "IU" })).toBeCloseTo(50, 6);
    expect(expectOkBasis(d3, { amount: 5000, unit: "IU" })).toBeCloseTo(125, 6);
    expect(expectOkBasis(d3, { amount: 125, unit: "mcg" })).toBeCloseTo(125, 6);
    expect(expectOkBasis(d3, { amount: 1, unit: "mg" })).toBeCloseTo(1000, 6);

    const dropStrength = defaultStrength(d3, "drop");
    expect(dropStrength).toEqual({ amount: 1000, unit: "IU" });
    expect(expectOkBasis(d3, { amount: 2, unit: "drop", strength: dropStrength })).toBeCloseTo(50, 6);

    expect(
      expectOkBasis(d3, { amount: 3, unit: "softgel", strength: { amount: 5000, unit: "IU" } }),
    ).toBeCloseTo(375, 6);
  });

  it("converts vitamin D2 IU doses", () => {
    const d2 = supplementDef("vitamin-d2")!;
    expect(expectOkBasis(d2, { amount: 50000, unit: "IU" })).toBeCloseTo(1250, 6);
  });

  it("converts vitamin A and only offers mcg RAE and IU (not plain mcg/mg)", () => {
    const vitA = supplementDef("vitamin-a")!;
    expect(expectOkBasis(vitA, { amount: 10000, unit: "IU" })).toBeCloseTo(3000, 6);

    const ids = unitsFor(vitA).map((u) => u.id);
    expect(ids).not.toContain("mcg");
    expect(ids).not.toContain("mg");
    expect(ids).toContain("mcg RAE");
    expect(ids).toContain("IU");
  });

  it("converts supplemental beta-carotene IU and mass doses to mcg RAE", () => {
    const beta = supplementDef("beta-carotene")!;
    expect(expectOkBasis(beta, { amount: 25000, unit: "IU" })).toBeCloseTo(7500, 6);
    expect(expectOkBasis(beta, { amount: 15, unit: "mg" })).toBeCloseTo(7500, 6);
    // 1 IU is 0.6 mcg beta-carotene, so the same softgel read as IU or as mass counts the same.
    expect(expectOkBasis(beta, { amount: 1, unit: "IU" })).toBeCloseTo(expectOkBasis(beta, { amount: 0.6, unit: "mcg" }), 9);
  });

  it("converts natural and synthetic vitamin E using form-specific IU factors", () => {
    const natural = supplementDef("vitamin-e")!;
    const synthetic = supplementDef("vitamin-e-synthetic")!;

    expect(expectOkBasis(natural, { amount: 400, unit: "IU" })).toBeCloseTo(268, 6);
    expect(expectOkBasis(synthetic, { amount: 400, unit: "IU" })).toBeCloseTo(180, 6);
    expect(expectOkBasis(natural, { amount: 15, unit: "mg" })).toBeCloseTo(15, 6);
    expect(expectOkBasis(synthetic, { amount: 15, unit: "mg" })).toBeCloseTo(15, 6);
  });

  it("converts folic acid and methylfolate to mcg DFE", () => {
    const folic = supplementDef("folic-acid")!;
    const methyl = supplementDef("methylfolate")!;

    expect(expectOkBasis(folic, { amount: 400, unit: "mcg" })).toBeCloseTo(680, 6);
    expect(expectOkBasis(folic, { amount: 1, unit: "mg" })).toBeCloseTo(1700, 6);
    expect(expectOkBasis(folic, { amount: 680, unit: "mcg DFE" })).toBeCloseTo(680, 6);

    expect(expectOkBasis(methyl, { amount: 1000, unit: "mcg DFE" })).toBeCloseTo(1000, 6);
    expect(expectOkBasis(methyl, { amount: 1000, unit: "mcg" })).toBeCloseTo(1700, 6);
  });

  it("handles magnesium glycinate elemental, compound, count, liquid, and invalid units", () => {
    const mag = supplementDef("magnesium-glycinate")!;

    expect(expectOkBasis(mag, { amount: 200, unit: "mg" })).toBeCloseTo(200, 6);
    expect(expectOkBasis(mag, { amount: 1000, unit: "mg magnesium glycinate" })).toBeCloseTo(141, 6);

    const capStrength = defaultStrength(mag, "capsule");
    expect(capStrength).toEqual({ amount: 100, unit: "mg" });
    expect(expectOkBasis(mag, { amount: 2, unit: "capsule", strength: capStrength })).toBeCloseTo(200, 6);
    expect(
      expectOkBasis(mag, {
        amount: 2,
        unit: "capsule",
        strength: { amount: 500, unit: "mg magnesium glycinate" },
      }),
    ).toBeCloseTo(141, 6);

    expect(doseToBasis(mag, { amount: 100, unit: "IU" })).toEqual({ ok: false, reason: "unit" });
    expect(doseToBasis(mag, { amount: 5, unit: "ml" })).toEqual({ ok: false, reason: "strength" });
    expect(
      expectOkBasis(mag, { amount: 5, unit: "ml", strength: { amount: 50, unit: "mg" } }),
    ).toBeCloseTo(250, 6);
  });

  it("converts zinc gluconate, calcium carbonate, and ferrous sulfate compound weights", () => {
    const zinc = supplementDef("zinc-gluconate")!;
    const calcium = supplementDef("calcium-carbonate")!;
    const iron = supplementDef("ferrous-sulfate")!;

    expect(expectOkBasis(zinc, { amount: 50, unit: "mg zinc gluconate" })).toBeCloseTo(7.15, 6);
    expect(expectOkBasis(calcium, { amount: 1250, unit: "mg calcium carbonate" })).toBeCloseTo(500, 6);
    expect(expectOkBasis(calcium, { amount: 1, unit: "g" })).toBeCloseTo(1000, 6);
    expect(expectOkBasis(iron, { amount: 325, unit: "mg ferrous sulfate" })).toBeCloseTo(65, 6);
  });

  it("converts vitamin B12 liquid and drop doses using default strengths", () => {
    const b12 = supplementDef("vitamin-b12")!;
    const mlStrength = defaultStrength(b12, "ml");
    const dropStrength = defaultStrength(b12, "drop");

    expect(mlStrength).toEqual({ amount: 1000, unit: "mcg" });
    expect(dropStrength).toEqual({ amount: 250, unit: "mcg" });
    expect(expectOkBasis(b12, { amount: 1, unit: "ml", strength: mlStrength })).toBeCloseTo(1000, 6);
    expect(expectOkBasis(b12, { amount: 2, unit: "drop", strength: dropStrength })).toBeCloseTo(500, 6);
  });

  it("rejects zero, negative, and NaN amounts", () => {
    const d3 = supplementDef("vitamin-d3")!;
    expect(doseToBasis(d3, { amount: 0, unit: "IU" })).toEqual({ ok: false, reason: "amount" });
    expect(doseToBasis(d3, { amount: -1, unit: "IU" })).toEqual({ ok: false, reason: "amount" });
    expect(doseToBasis(d3, { amount: Number.NaN, unit: "IU" })).toEqual({ ok: false, reason: "amount" });
  });
});

describe("doseToBasis — blends and freeform supplements", () => {
  it("converts blend doses to servings", () => {
    expect(expectOkBasis(supplementDef("multivitamin")!, { amount: 2, unit: "tablet" })).toBeCloseTo(2, 6);

    const fishOil = supplementDef("fish-oil")!;
    expect(expectOkBasis(fishOil, { amount: 2000, unit: "mg" })).toBeCloseTo(2, 6);
    expect(expectOkBasis(fishOil, { amount: 2, unit: "softgel" })).toBeCloseTo(2, 6);

    expect(expectOkBasis(supplementDef("collagen")!, { amount: 20, unit: "g" })).toBeCloseTo(2, 6);

    const codLiver = supplementDef("cod-liver-oil")!;
    expect(expectOkBasis(codLiver, { amount: 5, unit: "ml" })).toBeCloseTo(1, 6);
    expect(expectOkBasis(codLiver, { amount: 1, unit: "tsp" })).toBeCloseTo(1, 6);
    expect(expectOkBasis(codLiver, { amount: 10, unit: "ml" })).toBeCloseTo(2, 6);

    expect(expectOkBasis(supplementDef("creatine")!, { amount: 5, unit: "g" })).toBeCloseTo(1, 6);
    expect(expectOkBasis(supplementDef("melatonin")!, { amount: 10, unit: "mg" })).toBeCloseTo(3.333333, 4);
  });

  it("uses factor 1 for every FREEFORM_UNITS entry on OTHER_SUPPLEMENT_DEF", () => {
    expect(unitsFor(OTHER_SUPPLEMENT_DEF)).toBe(FREEFORM_UNITS);
    for (const unit of FREEFORM_UNITS) {
      expect(unit.factor).toBe(1);
    }
    expect(expectOkBasis(OTHER_SUPPLEMENT_DEF, { amount: 3, unit: "capsule" })).toBeCloseTo(3, 6);
    expect(expectOkBasis(OTHER_SUPPLEMENT_DEF, { amount: 250, unit: "mg" })).toBeCloseTo(250, 6);
  });
});

describe("manual definitions, strengths, and needsStrength", () => {
  it("handles manual vitamin E and vitamin D IU conversions", () => {
    const vitE = manualNutrientDef("vitaminE");
    expect(expectOkBasis(vitE, { amount: 100, unit: "IU natural" })).toBeCloseTo(67, 6);
    expect(expectOkBasis(vitE, { amount: 100, unit: "IU synthetic" })).toBeCloseTo(45, 6);

    const vitD = manualNutrientDef("vitaminD");
    expect(expectOkBasis(vitD, { amount: 1000, unit: "IU" })).toBeCloseTo(25, 6);
  });

  it("returns null defaultStrength for manual nutrient defs and expected strength for catalog defs", () => {
    expect(defaultStrength(manualNutrientDef("magnesium"), "capsule")).toBeNull();
    expect(defaultStrength(supplementDef("vitamin-d3")!, "softgel")).toEqual({ amount: 2000, unit: "IU" });
    expect(defaultStrength(supplementDef("vitamin-d3")!, "ml")).toBeNull();
    expect(defaultStrength(supplementDef("multivitamin")!, "tablet")).toBeNull();
  });

  it("round-trips strengthToBasis and basisToStrength", () => {
    const d3 = supplementDef("vitamin-d3")!;
    expect(basisToStrength(d3, 125, "IU")).toEqual({ amount: 5000, unit: "IU" });
    expect(strengthToBasis(d3, { amount: 5000, unit: "IU" })).toBeCloseTo(125, 6);
  });

  it("identifies which units require a per-unit strength", () => {
    const d3 = supplementDef("vitamin-d3")!;
    expect(needsStrength(d3, "softgel")).toBe(true);
    expect(needsStrength(d3, "ml")).toBe(true);
    expect(needsStrength(d3, "IU")).toBe(false);
    expect(needsStrength(d3, "mcg")).toBe(false);
    expect(needsStrength(supplementDef("multivitamin")!, "tablet")).toBe(false);
    expect(needsStrength(OTHER_SUPPLEMENT_DEF, "capsule")).toBe(false);
  });
});

describe("catalog invariants", () => {
  it("gives every catalog supplement unique non-empty units, a valid prefilled dose, and valid compound fractions", () => {
    expect(SUPPLEMENTS.length).toBeGreaterThan(0);
    for (const def of SUPPLEMENTS) {
      const units = unitsFor(def);
      expect(units.length, `${def.id} should have units`).toBeGreaterThan(0);
      const ids = units.map((u) => u.id);
      expect(new Set(ids).size, `${def.id} should have unique unit ids`).toBe(ids.length);

      const prefilled = doseToBasis(def, {
        ...def.dose,
        strength: defaultStrength(def, def.dose.unit),
      });
      expect(prefilled.ok, `${def.id} prefilled dose should convert`).toBe(true);
      if (prefilled.ok) {
        expect(prefilled.basis, `${def.id} prefilled dose basis should be > 0`).toBeGreaterThan(0);
      }

      if (def.kind === "nutrient" && def.compound) {
        expect(def.compound.elemental, `${def.id} elemental fraction`).toBeGreaterThan(0);
        expect(def.compound.elemental, `${def.id} elemental fraction`).toBeLessThan(1);
      }
    }
  });
});
