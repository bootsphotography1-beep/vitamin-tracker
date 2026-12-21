import { describe, expect, it } from "vitest";
import {
  LABEL_NUTRIENT_KEYS,
  LABEL_OCR_SCHEMA,
  LABEL_OCR_SYSTEM_PROMPT,
  parseLabelOcrResult,
} from "../supabase/functions/mike-chat/labelOcr";

const EXPANDED_MICROS = [
  "phosphorus",
  "zinc",
  "copper",
  "manganese",
  "selenium",
  "iodine",
  "chromium",
  "molybdenum",
  "chloride",
  "choline",
  "vitaminE",
  "vitaminK",
  "thiamin",
  "riboflavin",
  "niacin",
  "vitaminB6",
  "biotin",
  "pantothenicAcid",
] as const;

describe("supplement label OCR (mike-chat labelOcr)", () => {
  it("expands the legacy micro list and exposes supplement in the schema and prompt", () => {
    for (const key of EXPANDED_MICROS) {
      expect(LABEL_NUTRIENT_KEYS).toContain(key);
    }
    const properties = LABEL_OCR_SCHEMA.properties as Record<string, any>;
    const perServingProps = properties.perServing.properties as Record<string, any>;
    for (const key of LABEL_NUTRIENT_KEYS) {
      expect(perServingProps).toHaveProperty(key);
    }
    expect(properties.supplement).toEqual({ type: "boolean", nullable: true });
    expect(LABEL_OCR_SYSTEM_PROMPT).toContain("Supplement Facts");
    expect(LABEL_OCR_SYSTEM_PROMPT).toContain("Medicinal Ingredients");
    expect(LABEL_OCR_SYSTEM_PROMPT).toContain("Food Supplement");
    expect(LABEL_OCR_SYSTEM_PROMPT).toContain("NPN");
    expect(LABEL_OCR_SYSTEM_PROMPT).toContain("NEVER a barcode");
    expect(LABEL_OCR_SYSTEM_PROMPT).toContain("40 IU = 1 mcg");
    expect(LABEL_OCR_SYSTEM_PROMPT).toContain("mcg RAE");
    expect(LABEL_OCR_SYSTEM_PROMPT).toContain("mcg DFE");
    expect(LABEL_OCR_SYSTEM_PROMPT).toContain("capsule");
    expect(LABEL_OCR_SYSTEM_PROMPT).toContain("per-daily-dose");
    expect(LABEL_OCR_SYSTEM_PROMPT).toContain("µg");
  });

  it("flags supplement panels and keeps per-dose micros with no macros and no guessed capsule grams", () => {
    const parsed = parseLabelOcrResult(
      JSON.stringify({
        name: "Magnesium Glycinate",
        brand: "Acme",
        region: "CA",
        supplement: true,
        servingAmount: 2,
        servingUnit: "capsule",
        servingGrams: null,
        perServing: { magnesium: 200, zinc: 15 },
        convertedFromDv: [],
        confidence: 0.9,
        warnings: [],
      }),
    );
    expect(parsed.supplement).toBe(true);
    expect(parsed.region).toBe("CA");
    expect(parsed.servingGrams).toBeNull();
    expect(parsed.perServing.magnesium).toBe(200);
    expect(parsed.perServing.zinc).toBe(15);
    expect(parsed.perServing.energy).toBeNull();
    expect(parsed.perServing.vitaminE).toBeNull(); // expanded micros default to null
    expect(parsed.perServing.thiamin).toBeNull();
  });

  it("omits supplement for ordinary foods", () => {
    const parsed = parseLabelOcrResult(
      JSON.stringify({
        name: "Oat Drink",
        region: "US",
        servingAmount: 1,
        servingUnit: "cup",
        servingGrams: 240,
        perServing: { energy: 120, protein: 3 },
        convertedFromDv: [],
        confidence: 0.9,
        warnings: [],
      }),
    );
    expect("supplement" in parsed).toBe(false);
  });

  it("scales expanded micros from the per-100g column without mixing columns", () => {
    const parsed = parseLabelOcrResult(
      JSON.stringify({
        name: "Multivitamin",
        region: "EU",
        supplement: true,
        servingAmount: 1,
        servingUnit: "tablet",
        servingGrams: 1.5,
        perServing: { vitaminC: 60 },
        per100g: { vitaminC: 80, zinc: 10 },
        convertedFromDv: [],
        confidence: 0.9,
        warnings: [],
      }),
    );
    expect(parsed.perServing.vitaminC).toBe(60); // per-serving column wins, never mixed
    expect(parsed.perServing.zinc).toBeCloseTo(0.15); // 10 * 1.5 / 100, scaled from per-100g
    expect(parsed.warnings.some((w) => w.includes("per-100g"))).toBe(true);
  });
});
