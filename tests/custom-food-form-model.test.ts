import { describe, expect, it } from "vitest";
import { NUTRIENTS } from "../src/data/nutrients";
import {
  ERR_NAME,
  ERR_SATURATED,
  ERR_SERVING,
  ERR_SERVING_MIN,
  MACRO_ROWS,
  MINERAL_ROWS,
  OTHER_ROWS,
  VITAMIN_ROWS,
  countFilled,
  displayUnit,
  errorSummary,
  liveNetCarbs,
  liveTotal,
  parsePerServing,
  validateForm,
} from "../src/lib/customFoodForm";

describe("custom food form model", () => {
  it("covers every tracked nutrient exactly once, with 13 vitamins and 14 minerals", () => {
    expect(VITAMIN_ROWS).toHaveLength(13);
    expect(MINERAL_ROWS).toHaveLength(14);
    expect(MINERAL_ROWS.map((r) => r.id)).not.toContain("sodium");
    const ids = [...MACRO_ROWS, ...VITAMIN_ROWS, ...MINERAL_ROWS, ...OTHER_ROWS].map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(NUTRIENTS.map((n) => n.id).sort());
  });

  it("shows micrograms as µg and never mcg", () => {
    expect(displayUnit("mcg")).toBe("µg");
    expect(displayUnit("mcg RAE")).toBe("µg RAE");
    expect(displayUnit("mcg DFE")).toBe("µg DFE");
    expect(displayUnit("mg")).toBe("mg");
    for (const r of [...MACRO_ROWS, ...VITAMIN_ROWS, ...MINERAL_ROWS, ...OTHER_ROWS]) expect(r.unit).not.toContain("mcg");
  });

  it("parses typed values: blank, negative and junk are not stored; net carbs is stored with carbs", () => {
    const per = parsePerServing({ energy: "240", protein: "", fiber: "5", carbohydrates: "34", sugar: "-1", zinc: "abc", saturatedFat: "0" });
    expect(per).toEqual({ energy: 240, fiber: 5, carbohydrates: 34, saturatedFat: 0, netCarbs: 29 });
    expect("protein" in per).toBe(false);
  });

  it("stores no net carbs when carbs is blank, and ignores a typed netCarbs", () => {
    expect(parsePerServing({ fiber: "5", netCarbs: "9" })).toEqual({ fiber: 5 });
    expect(liveNetCarbs({})).toBeNull();
    expect(liveNetCarbs({ carbohydrates: "10" })).toBe(10);
    expect(liveNetCarbs({ carbohydrates: "3", fiber: "5" })).toBe(0);
  });

  it("counts filled rows and builds the live total", () => {
    expect(countFilled(VITAMIN_ROWS, { vitaminE: "3", vitaminC: "", zinc: "2" })).toBe(1);
    expect(liveTotal({ energy: "240", protein: "8", carbohydrates: "34", totalFat: "6" })).toEqual({ kcal: 240, protein: 8, carbs: 34, fat: 6 });
    expect(liveTotal({})).toEqual({ kcal: 0, protein: 0, carbs: 0, fat: 0 });
  });

  it("validates name, serving and saturated vs total fat", () => {
    expect(validateForm({ name: "", servingGrams: "", values: {} })).toEqual({ name: ERR_NAME, serving: ERR_SERVING });
    expect(validateForm({ name: "x", servingGrams: "0", values: {} })).toEqual({ serving: ERR_SERVING });
    expect(validateForm({ name: "x", servingGrams: "0.001", values: {} })).toEqual({ serving: ERR_SERVING_MIN });
    expect(validateForm({ name: "x", servingGrams: "1", values: { saturatedFat: "8", totalFat: "6" } })).toEqual({ saturatedFat: ERR_SATURATED });
    expect(validateForm({ name: "x", servingGrams: "1", values: { saturatedFat: "6", totalFat: "6" } })).toEqual({});
    expect(validateForm({ name: "x", servingGrams: "1", values: { saturatedFat: "8" } })).toEqual({});
    expect(ERR_SATURATED).toBe("Saturated fat can’t be more than total fat.");
  });

  it("words the summary line", () => {
    expect(errorSummary(0)).toBeNull();
    expect(errorSummary(1)).toBe("1 field needs attention before you can save.");
    expect(errorSummary(3)).toBe("3 fields need attention before you can save.");
  });
});
