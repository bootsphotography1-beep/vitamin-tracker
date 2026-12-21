import { describe, expect, it } from "vitest";
import {
  LABEL_MODEL_UNITS,
  LABEL_SCAN_JSON_SCHEMA,
  LABEL_SCAN_RESPONSE_SCHEMA,
  LABEL_SCAN_SYSTEM_PROMPT,
  validateLabelJson,
  type LabelRegion,
  type LabelScanValidation,
} from "../src/shared/labelScan";

const WARNING_SERVING_WEIGHT = "Serving weight wasn’t printed. Check it before saving.";

const base = {
  readable: true,
  name: "Vitamin D3",
  brand: "Acme",
  category: "Supplements",
  serving_text: "1 softgel",
  serving_amount: 1,
  serving_unit: "softgel",
  serving_metric_amount: -1,
  serving_metric_unit: "",
  per_hundred_only: false,
  servings_per_container: 60,
  nutrients: [{ key: "vitaminD", amount: 25, unit: "mcg", dv_percent: 125 }],
  confidence: 0.9,
};

const validate = (overrides: Record<string, unknown> = {}, fallbackRegion?: LabelRegion): LabelScanValidation =>
  validateLabelJson(JSON.stringify({ ...base, ...overrides }), fallbackRegion);

function ok(v: LabelScanValidation) {
  if (!v.ok) throw new Error(`expected ok, got ${v.reason}`);
  return v.reply;
}

describe("supplement label scans (shared validator)", () => {
  it("offers supplement and µg in both provider schemas and documents the panel rules in the prompt", () => {
    expect(LABEL_SCAN_RESPONSE_SCHEMA.properties.supplement).toEqual({ type: "BOOLEAN" });
    expect(LABEL_SCAN_JSON_SCHEMA.properties.supplement).toEqual({ type: "boolean" });
    expect(LABEL_SCAN_RESPONSE_SCHEMA.required).toContain("supplement");
    expect(LABEL_SCAN_JSON_SCHEMA.required).toContain("supplement");
    expect([...LABEL_MODEL_UNITS]).toContain("µg");
    expect(LABEL_SCAN_SYSTEM_PROMPT).toContain("Supplement Facts");
    expect(LABEL_SCAN_SYSTEM_PROMPT).toContain("Medicinal Ingredients");
    expect(LABEL_SCAN_SYSTEM_PROMPT).toContain("Food Supplement");
    expect(LABEL_SCAN_SYSTEM_PROMPT).toContain("NPN");
    expect(LABEL_SCAN_SYSTEM_PROMPT).toContain("never a barcode");
    expect(LABEL_SCAN_SYSTEM_PROMPT).toContain("40 IU = 1 mcg");
    expect(LABEL_SCAN_SYSTEM_PROMPT).toContain("mcg RAE");
    expect(LABEL_SCAN_SYSTEM_PROMPT).toContain("mcg DFE");
    expect(LABEL_SCAN_SYSTEM_PROMPT).toContain("capsule");
    expect(LABEL_SCAN_SYSTEM_PROMPT).toContain("per-daily-dose");
    expect(LABEL_SCAN_SYSTEM_PROMPT).toContain("inactive");
  });

  it("flags a US Supplement Facts panel and accepts a single micro per dose with no macros", () => {
    const reply = ok(validate({ supplement: true, region: "US" }));
    expect(reply.supplement).toBe(true);
    expect(reply.region).toBe("US");
    expect(reply.perServing).toEqual({ vitaminD: 25 });
    expect(reply.convertedFromDv).toEqual([]);
    // The same single micro without the supplement flag is still empty (legacy rule).
    expect(validate({ region: "US" })).toEqual({ ok: false, reason: "empty" });
  });

  it("omits supplement for ordinary foods and rejects a non-boolean value", () => {
    const reply = ok(
      validate({
        nutrients: [
          ...base.nutrients,
          { key: "energy", amount: 5, unit: "kcal", dv_percent: -1 },
        ],
      }),
    );
    expect("supplement" in reply).toBe(false);
    expect(validate({ supplement: "yes" })).toEqual({ ok: false, reason: "bad_shape" });
    expect(validate({ supplement: 1 })).toEqual({ ok: false, reason: "bad_shape" });
  });

  it("treats µg as micrograms across g/mg/mcg scaling", () => {
    const reply = ok(
      validate({
        supplement: true,
        nutrients: [
          { key: "vitaminD", amount: 25, unit: "µg", dv_percent: -1 },
          { key: "calcium", amount: 500, unit: "µg", dv_percent: -1 },
          { key: "iron", amount: 0.01, unit: "g", dv_percent: -1 },
        ],
      }),
    );
    expect(reply.perServing.vitaminD).toBe(25);
    expect(reply.perServing.calcium).toBe(0.5); // 500 µg = 0.5 mg
    expect(reply.perServing.iron).toBe(10); // 0.01 g = 10 mg
  });

  it("converts vitamin D at 40 IU = 1 mcg on regional labels but never assumes an A/E form", () => {
    const regional = ok(
      validate({
        supplement: true,
        region: "US",
        nutrients: [
          { key: "vitaminD", amount: 1000, unit: "IU", dv_percent: -1 },
          { key: "vitaminA", amount: 5000, unit: "IU", dv_percent: -1 },
          { key: "vitaminE", amount: 30, unit: "IU", dv_percent: -1 },
          { key: "vitaminC", amount: 100, unit: "IU", dv_percent: -1 },
        ],
      }),
    );
    expect(regional.perServing.vitaminD).toBe(25);
    expect(regional.perServing.vitaminA).toBeUndefined();
    expect(regional.perServing.vitaminE).toBeUndefined();
    expect(regional.perServing.vitaminC).toBeUndefined();

    // Legacy region-less scans keep the historical A/E conversion.
    const legacy = ok(
      validate({
        nutrients: [
          { key: "energy", amount: 200, unit: "kcal", dv_percent: -1 },
          { key: "vitaminD", amount: 400, unit: "IU", dv_percent: -1 },
          { key: "vitaminA", amount: 500, unit: "IU", dv_percent: -1 },
          { key: "vitaminE", amount: 30, unit: "IU", dv_percent: -1 },
        ],
      }),
    );
    expect(legacy.perServing.vitaminD).toBe(10);
    expect(legacy.perServing.vitaminA).toBe(150);
    expect(legacy.perServing.vitaminE).toBe(20.1);
    expect("supplement" in legacy).toBe(false);
  });

  it("passes mcg RAE and mcg DFE straight through without re-converting or marking them from DV", () => {
    const reply = ok(
      validate({
        supplement: true,
        region: "US",
        nutrients: [
          { key: "vitaminA", amount: 900, unit: "mcg", dv_percent: 100 },
          { key: "folateDfe", amount: 400, unit: "mcg", dv_percent: 100 },
          { key: "vitaminD", amount: 20, unit: "mcg", dv_percent: 100 },
        ],
      }),
    );
    expect(reply.perServing).toEqual({ vitaminA: 900, folateDfe: 400, vitaminD: 20 });
    expect(reply.convertedFromDv).toEqual([]);
  });

  it("never guesses capsule grams and still keeps per-dose mg rows on a CA panel", () => {
    const reply = ok(
      validate({
        supplement: true,
        region: "CA",
        serving_text: "2 capsules",
        serving_amount: 2,
        serving_unit: "capsule",
        nutrients: [
          { key: "magnesium", amount: 200, unit: "mg", dv_percent: -1 },
          { key: "zinc", amount: 15, unit: "mg", dv_percent: -1 },
        ],
      }),
    );
    expect(reply.supplement).toBe(true);
    expect(reply.serving.metricAmount).toBeNull();
    expect(reply.serving.metricUnit).toBeNull();
    expect(reply.perServing).toEqual({ magnesium: 200, zinc: 15 });
    expect(reply.warnings).toContain(WARNING_SERVING_WEIGHT);
  });

  it("prefers a printed CA sugars amount over % DV and never applies FDA DVs to CA", () => {
    const printed = ok(
      validate({
        region: "CA",
        nutrients: [
          { key: "energy", amount: 200, unit: "kcal", dv_percent: -1 },
          { key: "sugar", amount: 5, unit: "g", dv_percent: 10 },
          { key: "protein", amount: 10, unit: "g", dv_percent: -1 },
        ],
      }),
    );
    expect(printed.perServing.sugar).toBe(5);
    expect(printed.convertedFromDv).toEqual([]);

    const dvOnly = ok(
      validate({
        region: "CA",
        nutrients: [
          { key: "energy", amount: 200, unit: "kcal", dv_percent: -1 },
          { key: "sugar", amount: -1, unit: "", dv_percent: 10 },
          { key: "protein", amount: 10, unit: "g", dv_percent: -1 },
        ],
      }),
    );
    // CFIA total sugars DV is 100 g, unlike the FDA added-sugar DV.
    expect(dvOnly.perServing.sugar).toBe(10);
    expect(dvOnly.convertedFromDv).toEqual(["sugar"]);
  });
});
