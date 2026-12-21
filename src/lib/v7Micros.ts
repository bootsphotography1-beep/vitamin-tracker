import { NUTRIENTS, NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import type { Food } from "../data/foodTypes";
import { scaleFood } from "./nutrition";
import { msg, t } from "../i18n";

/** The v7 nutrient colour families: vitamins gold, minerals blue, electrolytes green. */
export type MicroTone = "vitamin" | "mineral" | "electrolyte";

const ELECTROLYTES = new Set<NutrientId>(["potassium", "sodium", "chloride", "magnesium"]);
// Magnesium reads blue in v7 (a mineral); the electrolyte tone is potassium, sodium and chloride only.
ELECTROLYTES.delete("magnesium");

/** The one grouping every screen reads: Today's gauge and legend, the score model, and the Log food micro dots.
 *  Electrolytes are potassium, sodium and chloride; magnesium and calcium stay minerals; choline is counted
 *  with the vitamins, as Today always has. Sodium is a limit, so it is not one of the 28 scored nutrients,
 *  which leaves potassium and chloride in the electrolyte arc. */
export function toneOf(id: NutrientId): MicroTone {
  if (ELECTROLYTES.has(id)) return "electrolyte";
  if (id === "choline") return "vitamin";
  return NUTRIENT_MAP[id].category === "vitamins" ? "vitamin" : "mineral";
}

const SHORT: Partial<Record<NutrientId, string>> = {
  vitaminA: msg("Vit A"), vitaminC: msg("Vit C"), vitaminD: msg("Vit D"), vitaminE: msg("Vit E"), vitaminK: msg("Vit K"),
  thiamin: "B1", riboflavin: "B2", niacin: "B3", vitaminB6: "B6", folateDfe: msg("Folate"), vitaminB12: "B12",
  pantothenicAcid: "B5", biotin: "B7", calcium: "Ca", phosphorus: "P", magnesium: "Mg", iron: "Fe",
  zinc: "Zn", potassium: "K", sodium: "Na", copper: "Cu", manganese: "Mn", selenium: "Se", iodine: "I",
  chloride: "Cl", molybdenum: "Mo", chromium: "Cr", choline: msg("Choline"), fluoride: "F",
};

export function shortNutrient(id: NutrientId): string {
  const short = SHORT[id] ?? NUTRIENT_MAP[id].label;
  return t(short);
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
      label: t(n.label),
      pct: Math.round((amount / n.dailyValue) * 100),
      amount,
      unit: n.unit === "mcg DFE" || n.unit === "mcg RAE" ? "mcg" : n.unit,
      tone: toneOf(n.id),
    });
  }
  return out.sort((a, b) => b.pct - a.pct);
}
