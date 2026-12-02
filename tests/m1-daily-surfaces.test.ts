import { describe, expect, it } from "vitest";
import {
  EM_DASH,
  buildMacroStrip,
  formatAmount,
  formatAmountWithUnit,
  formatReference,
} from "../src/components/macroTotalsModel";
import {
  activeTableLabel,
  buildReferenceRow,
  resolveReference,
  usesDriTable,
} from "../src/components/reference/referenceState";
import { NUTRIENT_MAP, type NutrientId } from "../src/data/nutrients";
import type { NutrientTotal } from "../src/lib/nutrition";

/* The M1 daily surfaces: the macro strip and the reference table.
 *
 *  Two rules are load-bearing and are pinned here:
 *   - a measured zero reads as zero, and an unavailable amount reads as an
 *     em dash (never a zero);
 *   - the general FDA Daily Value and the published RDA/AI are different
 *     kinds of reference and are never mixed. */

function total(id: NutrientId, sum: number | null, complete = true): NutrientTotal {
  return { id, label: NUTRIENT_MAP[id].label, unit: NUTRIENT_MAP[id].unit, sum, complete };
}

function totalsFor(values: Partial<Record<NutrientId, number | null>>): Record<NutrientId, NutrientTotal> {
  const out = {} as Record<NutrientId, NutrientTotal>;
  for (const id of Object.keys(NUTRIENT_MAP) as NutrientId[]) {
    const value = id in values ? values[id] : null;
    out[id] = total(id, value ?? null, value !== undefined);
  }
  return out;
}

describe("amount formatting", () => {
  it("shows a measured zero as zero and an unknown amount as an em dash", () => {
    expect(formatAmountWithUnit(0, "g")).toBe("0 g");
    expect(formatAmountWithUnit(null, "g")).toBe(EM_DASH);
    expect(formatAmount(null, "kcal")).toBe(EM_DASH);
  });

  it("keeps one decimal below 100 and rounds above it", () => {
    expect(formatAmountWithUnit(33.94, "g")).toBe("33.9 g");
    expect(formatAmountWithUnit(119.7, "mg")).toBe("120 mg");
    expect(formatAmountWithUnit(59.1, "mg")).toBe("59.1 mg");
  });

  it("groups thousands in a reference value", () => {
    expect(formatReference(1000, "mg")).toBe("1,000 mg");
    expect(formatReference(2300, "mg")).toBe("2,300 mg");
    expect(formatReference(null, "mg")).toBe(EM_DASH);
  });
});

describe("the macro strip", () => {
  it("carries the energy headline and the three macro columns", () => {
    const strip = buildMacroStrip(
      totalsFor({ energy: 412, protein: 33.9, carbohydrates: 56.4, totalFat: 5.3 }),
    );
    expect(strip.energyText).toBe("412");
    expect(strip.macros.map((m) => m.id)).toEqual(["protein", "carbohydrates", "totalFat"]);
    expect(strip.macros.map((m) => m.label)).toEqual(["Protein", "Carbs", "Fat"]);
    expect(strip.macros.map((m) => m.text)).toEqual(["33.9 g", "56.4 g", "5.3 g"]);
  });

  it("marks a known sum that covers only some of the logged foods", () => {
    const totals = totalsFor({ fiber: 6.1 });
    totals.fiber = total("fiber", 6.1, false);
    const strip = buildMacroStrip(totals);
    expect(strip.macros.every((m) => !m.partial)).toBe(true);
    expect(totals.fiber.complete).toBe(false);
  });

  it("shows an em dash when nothing reported an amount", () => {
    const strip = buildMacroStrip(totalsFor({}));
    expect(strip.energyText).toBe(EM_DASH);
    expect(strip.macros.map((m) => m.text)).toEqual([EM_DASH, EM_DASH, EM_DASH]);
  });
});

describe("the reference table", () => {
  it("uses the general FDA Daily Value when no table is selected", () => {
    expect(usesDriTable({})).toBe(false);
    expect(activeTableLabel({})).toBe("General FDA Daily Values");
    const vitaminC = resolveReference("vitaminC", {});
    expect(vitaminC.kind).toBe("DV");
    expect(vitaminC.value).toBe(90);
  });

  it("uses the published DRI only when BOTH the band and the table are selected", () => {
    expect(usesDriTable({ ageBand: "31-50" })).toBe(false);
    expect(usesDriTable({ sex: "female" })).toBe(false);
    expect(usesDriTable({ ageBand: "31-50", sex: "female" })).toBe(true);
    expect(activeTableLabel({ ageBand: "31-50", sex: "female" })).toBe("Ages 31–50 years · Female table");
  });

  it("reports the published RDA of the selected table, separately from the label value", () => {
    const profile = { ageBand: "31-50", sex: "female" } as const;
    const vitaminC = resolveReference("vitaminC", profile);
    expect(vitaminC.kind).toBe("RDA");
    expect(vitaminC.value).toBe(75); // the RDA, not the 90 mg FDA Daily Value
    expect(resolveReference("vitaminC", {}).value).toBe(90);
  });

  it("reports an AI as an AI", () => {
    const profile = { ageBand: "31-50", sex: "female" } as const;
    expect(resolveReference("vitaminK", profile).kind).toBe("AI");
  });

  it("shows an honest dash for a nutrient with no published value in the table", () => {
    const profile = { ageBand: "31-50", sex: "female" } as const;
    const protein = resolveReference("protein", profile);
    expect(protein.value).toBeNull();
    expect(protein.note).toMatch(/protein/i);
    const row = buildReferenceRow("protein", 33.9, true, profile);
    expect(row.referenceText).toBe(EM_DASH);
    expect(row.amountText).toBe("33.9 g");
  });

  it("keeps the general label value when no table is selected", () => {
    const protein = resolveReference("protein", {});
    expect(protein.value).toBe(50);
    expect(protein.kind).toBe("DV");
  });

  it("annotates a known sum that only covers some of the logged foods", () => {
    const row = buildReferenceRow("vitaminC", 59.1, false, {});
    expect(row.partial).toBe(true);
    expect(row.amountText).toBe("59.1 mg");
    const complete = buildReferenceRow("vitaminC", 59.1, true, {});
    expect(complete.partial).toBe(false);
  });

  it("keeps a measured zero as zero", () => {
    const row = buildReferenceRow("vitaminD", 0, true, {});
    expect(row.amountText).toBe("0 mcg");
    expect(row.partial).toBe(false);
  });
});
