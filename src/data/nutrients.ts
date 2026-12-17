/** Canonical nutrient definitions for the prototype and the nutrition dashboard.
 *
 * Units are fixed per nutrient (kcal / g / mg / mcg / mcg RAE / mcg DFE) and
 * never mixed. Every entry records the exact USDA SR Legacy nutrient_nbr it
 * is imported from (CSV release 2018-04), so each food value traces to a
 * source row; `docs/verification/usda-sr-legacy-extract.json` keeps the
 * original extraction.
 *
 * Form rules (verified against the official release and 21 CFR 101.9):
 *  - Vitamin A is carried ONLY as RAE (nutrient_nbr 320). Vitamin A IU
 *    (nbr 318) is never used in place of RAE.
 *  - Folate is carried only as mcg DFE ("Folate, DFE", nbr 435) — no form
 *    conversion is performed.
 *  - Vitamin D is "Vitamin D (D2 + D3)" (nbr 328), mcg.
 *  - Niacin is USDA "Niacin" (nbr 406): preformed niacin, unconverted mg.
 *    Both the FDA Daily Value (16 mg) and the DRI RDA (14/16 mg) are niacin
 *    equivalents (NE), so niacin carries a `referenceFormNote` and the
 *    reference API does not offer percent-of-reference for it.
 *  - Vitamin E is alpha-tocopherol only; Vitamin K is phylloquinone only.
 */

export type NutrientId =
  | "energy"
  | "protein"
  | "totalFat"
  | "carbohydrates"
  | "fiber"
  | "vitaminA"
  | "vitaminC"
  | "vitaminD"
  | "vitaminE"
  | "vitaminK"
  | "thiamin"
  | "riboflavin"
  | "niacin"
  | "vitaminB6"
  | "folateDfe"
  | "vitaminB12"
  | "pantothenicAcid"
  | "biotin"
  | "calcium"
  | "phosphorus"
  | "magnesium"
  | "iron"
  | "zinc"
  | "potassium"
  | "sodium"
  | "copper"
  | "manganese"
  | "selenium"
  | "iodine"
  | "fluoride"
  | "chloride"
  | "molybdenum"
  | "chromium"
  | "choline"
  | "saturatedFat"
  | "monounsaturatedFat"
  | "polyunsaturatedFat"
  | "transFat"
  | "sugar"
  | "cholesterol"
  | "netCarbs";

export type Unit = "kcal" | "g" | "mg" | "mcg" | "mcg DFE" | "mcg RAE";

/** The USDA SR Legacy row this registry entry's food values come from. */
export interface SrLegacySource {
  /** USDA SR Legacy nutrient_nbr (CSV release 2018-04). */
  nbr: number;
  /** Exact nutrient name in the source CSV. */
  name: string;
}

export interface NutrientDef {
  id: NutrientId;
  label: string;
  unit: Unit;
  /** Short definition: what is measured, in which chemical form. */
  definition: string;
  /** USDA/FDA general reference Daily Value for adults and children ≥ 4 years.
 *  Energy has no Daily Value; it is supporting context only. Fluoride may be
 *  declared on labels voluntarily but has no established Daily Value. */
  dailyValue: number | null;
  /** Screen category filters */
  category: "highlighted" | "vitamins" | "minerals" | "other";
  /** Source row in the USDA SR Legacy release the values are imported from. Absent for a DERIVED nutrient (see `derived`). */
  srLegacy?: SrLegacySource;
  /** Present when the amount is computed from other nutrients, never imported (net carbs = total carbohydrates minus fiber;
   *  no sugar-alcohol handling). */
  derived?: string;
  /** Present when the reference values (DV/DRI) use a different form or
 *  basis than the imported food values, so percent-of-reference would be
 *  invalid. The reference API refuses percent computation for these. */
  referenceFormNote?: string;
  /** A basis mismatch specific to the DRI. The general label DV still applies. */
  driFormNote?: string;
}

export const NUTRIENTS: NutrientDef[] = [
  // ── Macros ──────────────────────────────────────────────────────────────
  { id: "energy",    label: "Energy",             unit: "kcal", dailyValue: null, category: "highlighted",
    definition: "Food energy (kcal, Atwater general factors). Context only — no reference value.",
    srLegacy: { nbr: 208, name: "Energy" } },
  { id: "protein",   label: "Protein",            unit: "g",    dailyValue: 50,   category: "highlighted",
    definition: "Protein (total nitrogen × 6.25).",
    srLegacy: { nbr: 203, name: "Protein" } },
  { id: "totalFat",  label: "Total fat",          unit: "g",    dailyValue: 78,   category: "highlighted",
    definition: "Total lipid (fat), expressed as triglycerides.",
    srLegacy: { nbr: 204, name: "Total lipid (fat)" } },
  { id: "carbohydrates", label: "Total carbohydrates", unit: "g", dailyValue: 275, category: "highlighted",
    definition: "Carbohydrate, by difference (total minus protein, fat, water and ash).",
    driFormNote: "The RDA is for digestible carbohydrate. Logged total carbohydrate includes fiber.",
    srLegacy: { nbr: 205, name: "Carbohydrate, by difference" } },
  { id: "fiber",     label: "Fiber",              unit: "g",    dailyValue: 28,   category: "highlighted",
    definition: "Total dietary fiber.",
    srLegacy: { nbr: 291, name: "Fiber, total dietary" } },

  // ── Vitamins (13 essential) ─────────────────────────────────────────────
  { id: "vitaminA",  label: "Vitamin A",          unit: "mcg RAE", dailyValue: 900, category: "vitamins",
    definition: "Vitamin A as retinol activity equivalents: preformed retinol plus provitamin A carotenoids at RAE ratios. Never carried as IU.",
    srLegacy: { nbr: 320, name: "Vitamin A, RAE" } },
  { id: "vitaminC",  label: "Vitamin C",          unit: "mg",       dailyValue: 90,   category: "vitamins",
    definition: "Vitamin C, total ascorbic acid.",
    srLegacy: { nbr: 401, name: "Vitamin C, total ascorbic acid" } },
  { id: "vitaminD",  label: "Vitamin D",          unit: "mcg",      dailyValue: 20,   category: "vitamins",
    definition: "Vitamin D2 + D3 (calciferols).",
    srLegacy: { nbr: 328, name: "Vitamin D (D2 + D3)" } },
  { id: "vitaminE",  label: "Vitamin E",          unit: "mg",       dailyValue: 15,   category: "vitamins",
    definition: "Vitamin E as alpha-tocopherol only (other tocopherols and tocotrienols excluded).",
    srLegacy: { nbr: 323, name: "Vitamin E (alpha-tocopherol)" } },
  { id: "vitaminK",  label: "Vitamin K",          unit: "mcg",      dailyValue: 120,  category: "vitamins",
    definition: "Vitamin K as phylloquinone (K-1). Menaquinones (K-2) excluded.",
    srLegacy: { nbr: 430, name: "Vitamin K (phylloquinone)" } },
  { id: "thiamin",   label: "Thiamin",            unit: "mg",       dailyValue: 1.2,  category: "vitamins",
    definition: "Thiamin (vitamin B1).",
    srLegacy: { nbr: 404, name: "Thiamin" } },
  { id: "riboflavin", label: "Riboflavin",        unit: "mg",       dailyValue: 1.3,  category: "vitamins",
    definition: "Riboflavin (vitamin B2).",
    srLegacy: { nbr: 405, name: "Riboflavin" } },
  { id: "niacin",    label: "Niacin",             unit: "mg",       dailyValue: 16,   category: "vitamins",
    definition: "Preformed niacin (vitamin B3), unconverted mg — excludes the tryptophan contribution, so it is not niacin equivalents (NE).",
    referenceFormNote: "USDA reports preformed niacin (mg); the FDA Daily Value and the DRI RDA are niacin equivalents (NE), which include 60:1 tryptophan conversion. Percent-of-reference is not offered for niacin.",
    srLegacy: { nbr: 406, name: "Niacin" } },
  { id: "vitaminB6", label: "Vitamin B6",         unit: "mg",       dailyValue: 1.7,  category: "vitamins",
    definition: "Vitamin B6, total (pyridoxine, pyridoxal, pyridoxamine and phosphorylated forms).",
    srLegacy: { nbr: 415, name: "Vitamin B-6" } },
  { id: "folateDfe", label: "Folate",             unit: "mcg DFE",  dailyValue: 400,  category: "vitamins",
    definition: "Folate as Dietary Folate Equivalents: naturally occurring folate plus folic acid at 1.7:1 DFE conversion. Carried as DFE only, no form conversion.",
    srLegacy: { nbr: 435, name: "Folate, DFE" } },
  { id: "vitaminB12",label: "Vitamin B12",         unit: "mcg",      dailyValue: 2.4,  category: "vitamins",
    definition: "Vitamin B12 (cobalamins).",
    srLegacy: { nbr: 418, name: "Vitamin B-12" } },
  { id: "pantothenicAcid", label: "Pantothenic acid", unit: "mg",   dailyValue: 5,    category: "vitamins",
    definition: "Pantothenic acid (vitamin B5).",
    srLegacy: { nbr: 410, name: "Pantothenic acid" } },
  { id: "biotin",    label: "Biotin",             unit: "mcg",      dailyValue: 30,   category: "vitamins",
    definition: "Biotin (vitamin B7).",
    srLegacy: { nbr: 416, name: "Biotin" } },

  // ── Essential minerals with established DRIs ────────────────────────────
  { id: "calcium",   label: "Calcium",            unit: "mg",   dailyValue: 1300, category: "minerals",
    definition: "Calcium, Ca.",
    srLegacy: { nbr: 301, name: "Calcium, Ca" } },
  { id: "phosphorus", label: "Phosphorus",        unit: "mg",   dailyValue: 1250, category: "minerals",
    definition: "Phosphorus, P.",
    srLegacy: { nbr: 305, name: "Phosphorus, P" } },
  { id: "magnesium", label: "Magnesium",          unit: "mg",   dailyValue: 420,  category: "minerals",
    definition: "Magnesium, Mg.",
    srLegacy: { nbr: 304, name: "Magnesium, Mg" } },
  { id: "iron",      label: "Iron",               unit: "mg",   dailyValue: 18,   category: "minerals",
    definition: "Iron, Fe.",
    srLegacy: { nbr: 303, name: "Iron, Fe" } },
  { id: "zinc",      label: "Zinc",               unit: "mg",   dailyValue: 11,   category: "minerals",
    definition: "Zinc, Zn.",
    srLegacy: { nbr: 309, name: "Zinc, Zn" } },
  { id: "potassium", label: "Potassium",          unit: "mg",   dailyValue: 4700, category: "minerals",
    definition: "Potassium, K.",
    srLegacy: { nbr: 306, name: "Potassium, K" } },
  { id: "sodium",    label: "Sodium",             unit: "mg",   dailyValue: 2300, category: "minerals",
    definition: "Sodium, Na.",
    srLegacy: { nbr: 307, name: "Sodium, Na" } },
  { id: "copper",    label: "Copper",              unit: "mg",   dailyValue: 0.9,  category: "minerals",
    definition: "Copper, Cu.",
    srLegacy: { nbr: 312, name: "Copper, Cu" } },
  { id: "manganese", label: "Manganese",          unit: "mg",   dailyValue: 2.3,  category: "minerals",
    definition: "Manganese, Mn.",
    srLegacy: { nbr: 315, name: "Manganese, Mn" } },
  { id: "selenium",  label: "Selenium",           unit: "mcg",  dailyValue: 55,   category: "minerals",
    definition: "Selenium, Se.",
    srLegacy: { nbr: 317, name: "Selenium, Se" } },
  { id: "iodine",    label: "Iodine",             unit: "mcg",  dailyValue: 150,  category: "minerals",
    definition: "Iodine, I.",
    srLegacy: { nbr: 314, name: "Iodine, I" } },
  { id: "fluoride",  label: "Fluoride",           unit: "mcg",  dailyValue: null,  category: "minerals",
    definition: "Fluoride, F. Label declaration is voluntary and no Daily Value is established for it.",
    srLegacy: { nbr: 313, name: "Fluoride, F" } },
  { id: "chloride",  label: "Chloride",           unit: "mg",   dailyValue: 2300, category: "minerals",
    definition: "Chloride, Cl.",
    srLegacy: { nbr: 302, name: "Chlorine, Cl" } },
  { id: "molybdenum", label: "Molybdenum",        unit: "mcg",  dailyValue: 45,   category: "minerals",
    definition: "Molybdenum, Mo.",
    srLegacy: { nbr: 316, name: "Molybdenum, Mo" } },
  { id: "chromium",  label: "Chromium",           unit: "mcg",  dailyValue: 35,   category: "minerals",
    definition: "Chromium, Cr.",
    srLegacy: { nbr: 310, name: "Chromium, Cr" } },

  // ── Choline (not a vitamin; grouped with neither set) ────────────────────
  { id: "choline",   label: "Choline",            unit: "mg",   dailyValue: 550,  category: "other",
    definition: "Choline, total (all forms).",
    srLegacy: { nbr: 421, name: "Choline, total" } },

  // ── Fat breakdown, sugar, cholesterol and net carbs (custom food form, v9.1) ─
  // Appended AFTER choline: the offline catalogue rows are positional (registry order), so the first 34 columns
  // stay where they were. Net carbs is derived, so it has no catalogue column.
  { id: "saturatedFat", label: "Saturated fat", unit: "g", dailyValue: 20, category: "highlighted",
    definition: "Total saturated fatty acids.",
    srLegacy: { nbr: 606, name: "Fatty acids, total saturated" } },
  { id: "monounsaturatedFat", label: "Monounsaturated fat", unit: "g", dailyValue: null, category: "highlighted",
    definition: "Total monounsaturated fatty acids. No Daily Value is established.",
    srLegacy: { nbr: 645, name: "Fatty acids, total monounsaturated" } },
  { id: "polyunsaturatedFat", label: "Polyunsaturated fat", unit: "g", dailyValue: null, category: "highlighted",
    definition: "Total polyunsaturated fatty acids. No Daily Value is established.",
    srLegacy: { nbr: 646, name: "Fatty acids, total polyunsaturated" } },
  { id: "transFat", label: "Trans fat", unit: "g", dailyValue: null, category: "highlighted",
    definition: "Total trans fatty acids. No Daily Value is established.",
    srLegacy: { nbr: 605, name: "Fatty acids, total trans" } },
  { id: "sugar", label: "Sugar", unit: "g", dailyValue: null, category: "highlighted",
    definition: "Total sugars. No Daily Value is established for total sugars.",
    srLegacy: { nbr: 269, name: "Sugars, total" } },
  { id: "cholesterol", label: "Cholesterol", unit: "mg", dailyValue: 300, category: "highlighted",
    definition: "Cholesterol.",
    srLegacy: { nbr: 601, name: "Cholesterol" } },
  { id: "netCarbs", label: "Net carbs", unit: "g", dailyValue: null, category: "highlighted",
    definition: "Total carbohydrates minus fiber. No sugar-alcohol handling.",
    derived: "carbohydrates - fiber" },
];

/** The seven nutrients added with the v9.1 custom food form (fat breakdown, sugar, cholesterol, net carbs). They are
 *  macro detail: shown on the food form and the food detail card, but never counted as micronutrients, never a chat
 *  "focus" nutrient (a sentence that merely says "cholesterol" is conversation, not a nutrient request), and never part
 *  of the "x of 34 found" micronutrient line. */
export const DETAIL_NUTRIENT_IDS: ReadonlySet<NutrientId> = new Set<NutrientId>([
  "saturatedFat", "monounsaturatedFat", "polyunsaturatedFat", "transFat", "sugar", "cholesterol", "netCarbs",
]);

/** Category color key from docs/design/v2/tokens.json nutrientCategories.
 *  New dashboard nutrients reuse the existing palette tokens; final palette
 *  belongs to the design owner. */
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
  totalFat: "terracotta",
  carbohydrates: "gold",
  vitaminA: "gold",
  vitaminE: "olive",
  vitaminK: "teal",
  thiamin: "blue",
  riboflavin: "plum",
  niacin: "terracotta",
  vitaminB6: "teal",
  pantothenicAcid: "blue",
  biotin: "amber",
  phosphorus: "plum",
  zinc: "gold",
  potassium: "blue",
  sodium: "terracotta",
  copper: "olive",
  manganese: "teal",
  selenium: "plum",
  iodine: "blue",
  fluoride: "gold",
  chloride: "teal",
  molybdenum: "plum",
  chromium: "blue",
  choline: "olive",
  saturatedFat: "terracotta",
  monounsaturatedFat: "terracotta",
  polyunsaturatedFat: "terracotta",
  transFat: "terracotta",
  sugar: "gold",
  cholesterol: "terracotta",
  netCarbs: "gold",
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

/** Dietary Reference Intakes source of record for the reference module
 *  (RDA/AI values are carried per nutrient in src/data/driTables.ts). */
export const DRI_SOURCE = {
  name: "NIH Office of Dietary Supplements — Nutrient Recommendations",
  url: "https://ods.od.nih.gov/HealthInformation/nutrientrecommendations.aspx",
};
