/** Canonical nutrient definitions for the prototype.
 *
 * Units are fixed per nutrient (mg / mcg DFE / g / kcal) and never mixed.
 * Folate is carried only as mcg DFE — USDA SR Legacy reports "Folate, DFE"
 * (nutrient_nbr 435) directly, so no folate-form conversion is performed.
 */

export type NutrientId =
  | "energy"
  | "protein"
  | "fiber"
  | "calcium"
  | "iron"
  | "magnesium"
  | "vitaminC"
  | "vitaminD"
  | "vitaminB12"
  | "folateDfe";

export type Unit = "kcal" | "g" | "mg" | "mcg" | "mcg DFE";

export interface NutrientDef {
  id: NutrientId;
  label: string;
  unit: Unit;
  /** USDA/FDA general reference Daily Value for adults and children ≥ 4 years.
   *  Energy has no Daily Value; it is supporting context only. */
  dailyValue: number | null;
  /** Screen category filters */
  category: "highlighted" | "vitamins" | "minerals";
}

export const NUTRIENTS: NutrientDef[] = [
  { id: "energy",    label: "Energy",       unit: "kcal", dailyValue: null,  category: "highlighted" },
  { id: "protein",   label: "Protein",      unit: "g",    dailyValue: 50,    category: "highlighted" },
  { id: "fiber",     label: "Fiber",        unit: "g",    dailyValue: 28,    category: "highlighted" },
  { id: "calcium",   label: "Calcium",      unit: "mg",   dailyValue: 1300,  category: "minerals" },
  { id: "iron",      label: "Iron",         unit: "mg",   dailyValue: 18,    category: "minerals" },
  { id: "magnesium", label: "Magnesium",    unit: "mg",   dailyValue: 420,   category: "minerals" },
  { id: "vitaminC",  label: "Vitamin C",    unit: "mg",   dailyValue: 90,    category: "vitamins" },
  { id: "vitaminD",  label: "Vitamin D",    unit: "mcg",  dailyValue: 20,    category: "vitamins" },
  { id: "vitaminB12",label: "Vitamin B12",  unit: "mcg",  dailyValue: 2.4,   category: "vitamins" },
  { id: "folateDfe", label: "Folate",       unit: "mcg DFE",  dailyValue: 400,   category: "vitamins" },
];

/** Category color key from docs/design/v2/tokens.json nutrientCategories. */
export const NUTRIENT_COLOR: Record<NutrientId, string> = {
  calcium: "blue",
  iron: "terracotta",
  vitaminC: "amber",
  magnesium: "teal",
  vitaminB12: "plum",
  vitaminD: "gold",
  folateDfe: "olive",
  protein: "plum",
  fiber: "teal",
  energy: "amber",
};

export const NUTRIENT_MAP: Record<NutrientId, NutrientDef> = Object.fromEntries(
  NUTRIENTS.map((n) => [n.id, n]),
) as Record<NutrientId, NutrientDef>;

/** Nutrients shown as reference progress rows (mirrors the design). */
export const REFERENCE_NUTRIENTS: NutrientId[] = [
  "calcium", "iron", "vitaminC", "magnesium", "vitaminB12", "vitaminD", "folateDfe",
];

/** FDA Daily Values (Food Labeling: Revision of the Nutrition and Supplement
 *  Facts Labels, 21 CFR 101.9(c)(8)(iv), adults and children ≥ 4 years).
 *  Used ONLY as a general shared reference; never a personalized target. */
export const DV_SOURCE = {
  name: "FDA Daily Values (adults and children ≥ 4 years)",
  url: "https://www.ecfr.gov/current/title-21/chapter-I/subchapter-B/part-101/subpart-A/section-101.9",
  citation: "U.S. Food and Drug Administration, 21 CFR 101.9(c)(8)(iv)",
};
