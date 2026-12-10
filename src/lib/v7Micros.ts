import { NUTRIENTS, NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import type { Food } from "../data/foodTypes";
import { scaleFood } from "./nutrition";

/** The v7 nutrient colour families: vitamins gold, minerals blue, electrolytes green. */
export type MicroTone = "vitamin" | "mineral" | "electrolyte";

const ELECTROLYTES = new Set<NutrientId>(["potassium", "sodium", "chloride", "magnesium"]);
// Magnesium reads blue in v7 (a mineral); the electrolyte tone is potassium, sodium and chloride only.
ELECTROLYTES.delete("magnesium");

export function toneOf(id: NutrientId): MicroTone {
  if (ELECTROLYTES.has(id)) return "electrolyte";
  return NUTRIENT_MAP[id].category === "vitamins" ? "vitamin" : "mineral";
}

const SHORT: Partial<Record<NutrientId, string>> = {
  vitaminA: "Vit A", vitaminC: "Vit C", vitaminD: "Vit D", vitaminE: "Vit E", vitaminK: "Vit K",
  thiamin: "B1", riboflavin: "B2", niacin: "B3", vitaminB6: "B6", folateDfe: "Folate", vitaminB12: "B12",
  pantothenicAcid: "B5", biotin: "B7", calcium: "Ca", phosphorus: "P", magnesium: "Mg", iron: "Fe",
  zinc: "Zn", potassium: "K", sodium: "Na", copper: "Cu", manganese: "Mn", selenium: "Se", iodine: "I",
  chloride: "Cl", molybdenum: "Mo", chromium: "Cr", choline: "Choline", fluoride: "F",
};

export function shortNutrient(id: NutrientId): string {
  return SHORT[id] ?? NUTRIENT_MAP[id].label;
}

export interface MicroShare {
  id: NutrientId;
  short: string;
  label: string;
  pct: number;
  amount: number;
  unit: string;
  tone: MicroTone;
}

/** Micronutrients (vitamins and minerals with a daily value) a portion supplies, biggest share first. */
export function microShares(food: Food, grams: number): MicroShare[] {
  const scaled = scaleFood(food, grams);
  const out: MicroShare[] = [];
  for (const n of NUTRIENTS) {
    if (n.category !== "vitamins" && n.category !== "minerals") continue;
    if (n.dailyValue == null || n.referenceFormNote) continue;
    const amount = scaled[n.id];
    if (amount == null || amount <= 0) continue;
    out.push({
      id: n.id,
      short: shortNutrient(n.id),
      label: n.label,
      pct: Math.round((amount / n.dailyValue) * 100),
      amount,
      unit: n.unit === "mcg DFE" || n.unit === "mcg RAE" ? "mcg" : n.unit,
      tone: toneOf(n.id),
    });
  }
  return out.sort((a, b) => b.pct - a.pct);
}

/** How many micronutrients have reached 100% of the daily value across the given totals. */
export function microsAtFull(totals: Partial<Record<NutrientId, number | null>>): { reached: number; of: number } {
  let reached = 0;
  let of = 0;
  for (const n of NUTRIENTS) {
    if (n.category !== "vitamins" && n.category !== "minerals") continue;
    if (n.dailyValue == null || n.referenceFormNote) continue;
    of += 1;
    const sum = totals[n.id];
    if (typeof sum === "number" && sum >= n.dailyValue) reached += 1;
  }
  return { reached, of };
}
