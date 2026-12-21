/**
 * The built-in supplement catalog behind Log Supplement.
 *
 * Two kinds of entry:
 *  - "nutrient": a single tracked nutrient (Vitamin D3, Magnesium glycinate, B12). The logged dose converts
 *    to that nutrient in Mike's canonical unit (see NUTRIENTS in data/nutrients.ts): IU with the factor for
 *    THIS form, mass units directly, a compound's weight through its elemental fraction, and counts
 *    (capsules, softgels, drops, mL) through the strength of one unit.
 *  - "blend": a fixed profile per serving (multivitamin, B-50, fish oil, cod liver oil, collagen) or no
 *    tracked nutrients at all (creatine, melatonin, ashwagandha). Counted in servings.
 *
 * Sources for every factor:
 *  - IU: NIH Office of Dietary Supplements fact sheets for health professionals (Vitamin D: 1 IU = 0.025 mcg;
 *    Vitamin A: 1 IU retinol = 0.3 mcg RAE, 1 IU beta-carotene from supplements = 0.3 mcg RAE (ODS's
 *    2022 update after the FDA guidance; the 0.15 in the 2001 DRI table is superseded);
 *    Vitamin E: 1 IU natural d-alpha-tocopherol = 0.67 mg, 1 IU synthetic dl-alpha-tocopherol = 0.45 mg)
 *    and FDA, "Converting Units of Measure for Folate, Niacin, and Vitamins A, D, and E on the Nutrition and
 *    Supplement Facts Labels" (2019).
 *  - Folate: 1 mcg folic acid = 1.7 mcg DFE (21 CFR 101.9(c)(8)(iv)); FDA applies the same 1.7 to
 *    L-5-methyltetrahydrofolate on Supplement Facts labels.
 *  - Elemental fractions: element mass / formula mass of the compound named (IUPAC atomic weights), rounded
 *    to 3 places. Where the article of commerce is a hydrate or a commercial chelate, the commercial figure is
 *    used and noted.
 *  - Cod liver oil and fish oil: USDA SR Legacy "Fish oil, cod liver" (fdc 173577) and "Fish oil, sardine"
 *    (fdc 173578), scaled from 100 g.
 *
 * US labels state the ELEMENTAL amount ("Magnesium 200 mg (as magnesium bisglycinate)"), so mg is
 * elemental by default; the compound unit exists for the bottles that print the salt's own weight.
 */

import type { NutrientId } from "../../data/nutrients";

/** Units a supplement comes in, counted one by one. */
export type CountUnitId = "capsule" | "softgel" | "tablet" | "gummy" | "drop" | "scoop" | "packet" | "serving";

/** Units a strength (the amount in one capsule, one mL…) is written in. */
export type StrengthUnitId = "mcg" | "mg" | "g" | "IU" | "mcg RAE" | "mcg DFE";

export interface Strength {
  amount: number;
  /** A mass, IU or compound unit id from units.ts ("IU", "mg", "mcg DFE", "mg magnesium glycinate"). */
  unit: StrengthUnitId | (string & {});
}

export type SupplementGroup = "vitamin" | "mineral" | "other";

interface BaseDef {
  /** Stable slug, used in the food id `supp-<id>`. Never rename one that has shipped. */
  id: string;
  name: string;
  /** The form or chemical name under the name ("Cholecalciferol"). */
  detail?: string;
  /** Extra search words: other names, abbreviations, common misspellings. */
  aliases: readonly string[];
  group: SupplementGroup;
  /** The count unit it usually comes in. */
  form: CountUnitId;
  /** What the dose field is prefilled with when it is picked. `unit` is a unit id from units.ts. */
  dose: { amount: number; unit: string };
  /** Shown first when nothing has been typed (lower = earlier). */
  popular?: number;
}

export interface NutrientSupplementDef extends BaseDef {
  kind: "nutrient";
  nutrient: NutrientId;
  /** Nutrient (in its canonical unit) per IU, only where IU is defined for this form. */
  iu?: number;
  /** Canonical nutrient per 1 mcg/mg of the labelled form, when it differs from 1:1 (folic acid -> DFE 1.7,
   *  supplemental beta-carotene -> RAE 0.5). The explicit "mcg RAE" / "mcg DFE" units always stay 1:1. */
  formFactor?: number;
  /** The labelled form named in mass units when formFactor applies ("mcg folic acid"). */
  formName?: string;
  /** Extra fixed-factor units (vitamin E IU of either form for an unknown bottle). */
  extraUnits?: ReadonlyArray<{ id: string; label: string; factor: number; note?: string }>;
  /** A salt whose own weight some bottles print. `elemental` is the element's mass fraction (0-1). */
  compound?: { name: string; elemental: number };
  /** Typical strength of one `form` unit, used when the dose is counted. */
  strength: Strength;
  /** Strength overrides for other count units (D3 drops are usually 1000 IU, not a softgel's 2000 IU). */
  strengths?: Partial<Record<CountUnitId, Strength>>;
  /** Strength of 1 mL where a liquid of this supplement has a typical concentration. */
  perMl?: Strength;
}

export interface BlendSupplementDef extends BaseDef {
  kind: "blend";
  /** Nutrients in ONE serving (one `form` unit, or `servingMl` of a liquid). Unlisted nutrients are 0, as on a
   *  Supplement Facts panel. Empty for supplements that add no tracked nutrient. */
  perServing: Partial<Record<NutrientId, number>>;
  /** Other count units that are one serving too (melatonin comes as tablets and gummies). */
  altForms?: readonly CountUnitId[];
  /** Weight of one serving in grams, so the dose can be typed in g or mg (creatine 5 g). */
  servingMassG?: number;
  /** Volume of one serving in mL, so a liquid can be typed in mL or tsp. */
  servingMl?: number;
  /** The profile is typical, not one product's label (multivitamin). Shown next to the nutrients. */
  typical?: string;
}

export type SupplementDef = NutrientSupplementDef | BlendSupplementDef;

const nutrient = (def: Omit<NutrientSupplementDef, "kind">): NutrientSupplementDef => ({ kind: "nutrient", ...def });
const blend = (def: Omit<BlendSupplementDef, "kind">): BlendSupplementDef => ({ kind: "blend", ...def });

/** NIH ODS: 1 IU vitamin D = 0.025 mcg. */
export const IU_VITAMIN_D_MCG = 0.025;
/** NIH ODS: 1 IU retinol (retinyl palmitate/acetate) = 0.3 mcg RAE. */
export const IU_RETINOL_MCG_RAE = 0.3;
/** NIH ODS (2022): 1 IU beta-carotene from dietary supplements = 0.3 mcg RAE. 1 IU is 0.6 mcg
 *  beta-carotene and 2 mcg supplemental beta-carotene = 1 mcg RAE, so IU and mass doses agree. */
export const IU_BETA_CAROTENE_SUPPLEMENT_MCG_RAE = 0.3;
/** NIH ODS: 1 IU natural vitamin E (d-alpha-tocopherol, RRR) = 0.67 mg alpha-tocopherol. */
export const IU_VITAMIN_E_NATURAL_MG = 0.67;
/** NIH ODS: 1 IU synthetic vitamin E (dl-alpha-tocopherol, all-rac) = 0.45 mg alpha-tocopherol. */
export const IU_VITAMIN_E_SYNTHETIC_MG = 0.45;
/** 21 CFR 101.9: 1 mcg folic acid = 1.7 mcg DFE. */
export const FOLIC_ACID_DFE = 1.7;

export const SUPPLEMENTS: readonly SupplementDef[] = [
  // ── Vitamin D ──────────────────────────────────────────────────────────
  nutrient({
    id: "vitamin-d3", name: "Vitamin D3", detail: "Cholecalciferol", group: "vitamin", popular: 1,
    aliases: ["vitamin d", "vit d", "vit d3", "vitd", "vitd3", "d3", "cholecalciferol", "sunshine vitamin", "vitamin d drops"],
    nutrient: "vitaminD", iu: IU_VITAMIN_D_MCG,
    form: "softgel", strength: { amount: 2000, unit: "IU" },
    strengths: { drop: { amount: 1000, unit: "IU" }, gummy: { amount: 1000, unit: "IU" } },
    dose: { amount: 2000, unit: "IU" },
  }),
  nutrient({
    id: "vitamin-d2", name: "Vitamin D2", detail: "Ergocalciferol", group: "vitamin",
    aliases: ["d2", "ergocalciferol", "vit d2", "vitamin d 50000"],
    nutrient: "vitaminD", iu: IU_VITAMIN_D_MCG,
    form: "capsule", strength: { amount: 2000, unit: "IU" },
    dose: { amount: 2000, unit: "IU" },
  }),

  // ── Vitamin K ──────────────────────────────────────────────────────────
  nutrient({
    id: "vitamin-k2", name: "Vitamin K2", detail: "Menaquinone-7 (MK-7) · counts toward vitamin K", group: "vitamin", popular: 14,
    aliases: ["k2", "mk7", "mk-7", "menaquinone", "vit k2", "vitamin k"],
    nutrient: "vitaminK", form: "capsule", strength: { amount: 100, unit: "mcg" },
    dose: { amount: 100, unit: "mcg" },
  }),
  nutrient({
    id: "vitamin-k1", name: "Vitamin K1", detail: "Phylloquinone", group: "vitamin",
    aliases: ["k1", "phylloquinone", "phytonadione", "vit k", "vitamin k"],
    nutrient: "vitaminK", form: "tablet", strength: { amount: 100, unit: "mcg" },
    dose: { amount: 100, unit: "mcg" },
  }),

  // ── Vitamin C ──────────────────────────────────────────────────────────
  nutrient({
    id: "vitamin-c", name: "Vitamin C", detail: "Ascorbic acid", group: "vitamin", popular: 3,
    aliases: ["vit c", "vitc", "ascorbic acid", "ascorbate", "sodium ascorbate", "buffered c", "ester c"],
    nutrient: "vitaminC", form: "tablet", strength: { amount: 500, unit: "mg" },
    strengths: { gummy: { amount: 250, unit: "mg" } },
    dose: { amount: 500, unit: "mg" },
  }),

  // ── Vitamin A ──────────────────────────────────────────────────────────
  nutrient({
    id: "vitamin-a", name: "Vitamin A", detail: "Retinyl palmitate", group: "vitamin",
    aliases: ["vit a", "retinol", "retinyl palmitate", "retinyl acetate", "retinal"],
    nutrient: "vitaminA", iu: IU_RETINOL_MCG_RAE,
    form: "softgel", strength: { amount: 900, unit: "mcg RAE" },
    dose: { amount: 900, unit: "mcg RAE" },
  }),
  nutrient({
    id: "beta-carotene", name: "Beta-carotene", detail: "Provitamin A", group: "vitamin",
    aliases: ["betacarotene", "beta carotene", "b-carotene", "carotene", "provitamin a"],
    nutrient: "vitaminA", iu: IU_BETA_CAROTENE_SUPPLEMENT_MCG_RAE,
    // IOM: 2 mcg supplemental beta-carotene = 1 mcg RAE.
    formFactor: 0.5, formName: "beta-carotene",
    form: "softgel", strength: { amount: 25000, unit: "IU" },
    dose: { amount: 25000, unit: "IU" },
  }),

  // ── Vitamin E ──────────────────────────────────────────────────────────
  nutrient({
    id: "vitamin-e", name: "Vitamin E", detail: "Natural d-alpha-tocopherol", group: "vitamin", popular: 15,
    aliases: ["vit e", "d-alpha tocopherol", "d alpha tocopherol", "tocopherol", "natural vitamin e", "rrr-alpha-tocopherol"],
    nutrient: "vitaminE", iu: IU_VITAMIN_E_NATURAL_MG,
    form: "softgel", strength: { amount: 400, unit: "IU" },
    dose: { amount: 400, unit: "IU" },
  }),
  nutrient({
    id: "vitamin-e-synthetic", name: "Vitamin E (synthetic)", detail: "dl-alpha-tocopherol", group: "vitamin",
    aliases: ["dl-alpha tocopherol", "dl alpha tocopherol", "all-rac-alpha-tocopherol", "synthetic vitamin e", "vit e"],
    nutrient: "vitaminE", iu: IU_VITAMIN_E_SYNTHETIC_MG,
    form: "softgel", strength: { amount: 400, unit: "IU" },
    dose: { amount: 400, unit: "IU" },
  }),

  // ── B vitamins ─────────────────────────────────────────────────────────
  nutrient({
    id: "vitamin-b12", name: "Vitamin B12", detail: "Methylcobalamin or cyanocobalamin", group: "vitamin", popular: 4,
    aliases: ["b12", "b 12", "vit b12", "cobalamin", "methylcobalamin", "methyl b12", "cyanocobalamin", "hydroxocobalamin", "adenosylcobalamin"],
    nutrient: "vitaminB12", form: "tablet", strength: { amount: 1000, unit: "mcg" },
    strengths: { drop: { amount: 250, unit: "mcg" } },
    perMl: { amount: 1000, unit: "mcg" },
    dose: { amount: 1000, unit: "mcg" },
  }),
  nutrient({
    id: "vitamin-b1", name: "Vitamin B1", detail: "Thiamine", group: "vitamin",
    aliases: ["b1", "thiamine", "thiamin", "benfotiamine", "vit b1"],
    nutrient: "thiamin", form: "tablet", strength: { amount: 100, unit: "mg" },
    dose: { amount: 100, unit: "mg" },
  }),
  nutrient({
    id: "vitamin-b2", name: "Vitamin B2", detail: "Riboflavin", group: "vitamin",
    aliases: ["b2", "riboflavin", "vit b2"],
    nutrient: "riboflavin", form: "tablet", strength: { amount: 100, unit: "mg" },
    dose: { amount: 100, unit: "mg" },
  }),
  nutrient({
    id: "niacin", name: "Vitamin B3 (niacin)", detail: "Nicotinic acid", group: "vitamin",
    aliases: ["b3", "niacin", "nicotinic acid", "vit b3", "flush niacin"],
    nutrient: "niacin", form: "tablet", strength: { amount: 500, unit: "mg" },
    dose: { amount: 500, unit: "mg" },
  }),
  nutrient({
    id: "niacinamide", name: "Niacinamide", detail: "Vitamin B3 (nicotinamide)", group: "vitamin",
    aliases: ["nicotinamide", "b3", "no flush niacin", "vit b3"],
    nutrient: "niacin", form: "capsule", strength: { amount: 500, unit: "mg" },
    dose: { amount: 500, unit: "mg" },
  }),
  nutrient({
    id: "vitamin-b5", name: "Vitamin B5", detail: "Pantothenic acid", group: "vitamin",
    aliases: ["b5", "pantothenic acid", "pantothenate", "calcium pantothenate", "vit b5"],
    nutrient: "pantothenicAcid", form: "capsule", strength: { amount: 500, unit: "mg" },
    dose: { amount: 500, unit: "mg" },
  }),
  nutrient({
    id: "vitamin-b6", name: "Vitamin B6", detail: "Pyridoxine or P-5-P", group: "vitamin",
    aliases: ["b6", "pyridoxine", "p5p", "p-5-p", "pyridoxal phosphate", "vit b6"],
    nutrient: "vitaminB6", form: "tablet", strength: { amount: 50, unit: "mg" },
    dose: { amount: 50, unit: "mg" },
  }),
  nutrient({
    id: "biotin", name: "Biotin", detail: "Vitamin B7", group: "vitamin", popular: 10,
    aliases: ["b7", "vitamin b7", "vitamin h", "hair skin nails"],
    nutrient: "biotin", form: "capsule", strength: { amount: 5000, unit: "mcg" },
    dose: { amount: 5000, unit: "mcg" },
  }),
  nutrient({
    id: "folic-acid", name: "Folic acid", detail: "Vitamin B9 · mcg folic acid = 1.7 mcg DFE", group: "vitamin", popular: 13,
    aliases: ["folate", "b9", "vitamin b9", "folacin", "folic"],
    nutrient: "folateDfe", formFactor: FOLIC_ACID_DFE, formName: "folic acid",
    form: "tablet", strength: { amount: 400, unit: "mcg" },
    dose: { amount: 400, unit: "mcg" },
  }),
  nutrient({
    id: "methylfolate", name: "Methylfolate", detail: "L-5-MTHF (active folate)", group: "vitamin",
    aliases: ["l-methylfolate", "5-mthf", "mthf", "methyl folate", "metafolin", "quatrefolic", "folate", "b9"],
    nutrient: "folateDfe", formFactor: FOLIC_ACID_DFE, formName: "L-methylfolate",
    form: "capsule", strength: { amount: 1000, unit: "mcg DFE" },
    dose: { amount: 1000, unit: "mcg DFE" },
  }),
  nutrient({
    id: "choline", name: "Choline", detail: "Choline bitartrate", group: "vitamin",
    aliases: ["choline bitartrate", "cdp choline", "citicoline"],
    nutrient: "choline",
    // Choline cation 104.17 / choline bitartrate 253.25.
    compound: { name: "choline bitartrate", elemental: 0.411 },
    form: "capsule", strength: { amount: 250, unit: "mg" },
    dose: { amount: 250, unit: "mg" },
  }),
  nutrient({
    id: "alpha-gpc", name: "Alpha-GPC", detail: "Choline alfoscerate · about 40% choline", group: "vitamin",
    aliases: ["alpha gpc", "glycerophosphocholine", "choline alfoscerate", "agpc"],
    nutrient: "choline",
    // Choline 104.17 / L-alpha-glycerylphosphorylcholine 257.2.
    compound: { name: "alpha-GPC", elemental: 0.405 },
    form: "capsule", strength: { amount: 300, unit: "mg" },
    dose: { amount: 300, unit: "mg alpha-GPC" },
  }),

  // ── Magnesium ──────────────────────────────────────────────────────────
  nutrient({
    id: "magnesium-glycinate", name: "Magnesium glycinate", detail: "Magnesium bisglycinate", group: "mineral", popular: 2,
    aliases: ["magnesium", "mag glycinate", "magnesium bisglycinate", "mg glycinate", "magnesium glycinate chelate", "glycinate"],
    nutrient: "magnesium",
    // Mg 24.305 / magnesium bisglycinate C4H8MgN2O4 172.42.
    compound: { name: "magnesium glycinate", elemental: 0.141 },
    form: "capsule", strength: { amount: 100, unit: "mg" },
    dose: { amount: 200, unit: "mg" },
  }),
  nutrient({
    id: "magnesium-citrate", name: "Magnesium citrate", group: "mineral", popular: 11,
    aliases: ["magnesium", "mag citrate", "mg citrate"],
    nutrient: "magnesium",
    // 3 Mg / trimagnesium dicitrate (anhydrous) 451.1.
    compound: { name: "magnesium citrate", elemental: 0.162 },
    form: "capsule", strength: { amount: 100, unit: "mg" },
    dose: { amount: 200, unit: "mg" },
  }),
  nutrient({
    id: "magnesium-oxide", name: "Magnesium oxide", group: "mineral",
    aliases: ["magnesium", "mag oxide", "mgo"],
    nutrient: "magnesium",
    // Mg 24.305 / MgO 40.304.
    compound: { name: "magnesium oxide", elemental: 0.603 },
    form: "tablet", strength: { amount: 400, unit: "mg" },
    dose: { amount: 400, unit: "mg" },
  }),
  nutrient({
    id: "magnesium-l-threonate", name: "Magnesium L-threonate", detail: "Magtein", group: "mineral",
    aliases: ["magnesium", "magnesium threonate", "mag threonate", "magtein", "l-threonate", "threonate"],
    nutrient: "magnesium",
    // Commercial Magtein: 2,000 mg magnesium L-threonate provides 144 mg magnesium (7.2%; hydrated salt).
    compound: { name: "magnesium L-threonate", elemental: 0.072 },
    form: "capsule", strength: { amount: 48, unit: "mg" },
    dose: { amount: 144, unit: "mg" },
  }),
  nutrient({
    id: "magnesium-malate", name: "Magnesium malate", group: "mineral",
    aliases: ["magnesium", "mag malate"],
    nutrient: "magnesium",
    // Mg 24.305 / magnesium malate C4H4MgO5 156.37.
    compound: { name: "magnesium malate", elemental: 0.155 },
    form: "capsule", strength: { amount: 100, unit: "mg" },
    dose: { amount: 200, unit: "mg" },
  }),
  nutrient({
    id: "magnesium-taurate", name: "Magnesium taurate", group: "mineral",
    aliases: ["magnesium", "mag taurate"],
    nutrient: "magnesium",
    // Mg 24.305 / magnesium taurate Mg(C2H6NO3S)2 272.6.
    compound: { name: "magnesium taurate", elemental: 0.089 },
    form: "capsule", strength: { amount: 125, unit: "mg" },
    dose: { amount: 125, unit: "mg" },
  }),
  nutrient({
    id: "magnesium", name: "Magnesium", detail: "Any form · label amount", group: "mineral",
    aliases: ["mag", "magnesium supplement", "mg supplement", "magnesium chloride", "magnesium sulfate"],
    nutrient: "magnesium", form: "capsule", strength: { amount: 200, unit: "mg" },
    dose: { amount: 200, unit: "mg" },
  }),

  // ── Calcium ────────────────────────────────────────────────────────────
  nutrient({
    id: "calcium-carbonate", name: "Calcium carbonate", group: "mineral",
    aliases: ["calcium", "caco3", "tums", "oyster shell calcium"],
    nutrient: "calcium",
    // Ca 40.078 / CaCO3 100.09.
    compound: { name: "calcium carbonate", elemental: 0.4 },
    form: "tablet", strength: { amount: 600, unit: "mg" },
    dose: { amount: 600, unit: "mg" },
  }),
  nutrient({
    id: "calcium-citrate", name: "Calcium citrate", group: "mineral",
    aliases: ["calcium", "citracal"],
    nutrient: "calcium",
    // 3 Ca / tricalcium dicitrate tetrahydrate 570.5.
    compound: { name: "calcium citrate", elemental: 0.211 },
    form: "tablet", strength: { amount: 250, unit: "mg" },
    dose: { amount: 500, unit: "mg" },
  }),
  nutrient({
    id: "calcium", name: "Calcium", detail: "Any form · label amount", group: "mineral", popular: 12,
    aliases: ["calcium supplement", "cal"],
    nutrient: "calcium", form: "tablet", strength: { amount: 500, unit: "mg" },
    dose: { amount: 500, unit: "mg" },
  }),

  // ── Iron ───────────────────────────────────────────────────────────────
  nutrient({
    id: "iron", name: "Iron", detail: "Any form · label amount", group: "mineral", popular: 7,
    aliases: ["iron supplement", "fe"],
    nutrient: "iron", form: "tablet", strength: { amount: 18, unit: "mg" },
    dose: { amount: 18, unit: "mg" },
  }),
  nutrient({
    id: "ferrous-sulfate", name: "Ferrous sulfate", detail: "325 mg tablet = 65 mg iron", group: "mineral",
    aliases: ["iron", "iron sulfate", "feso4"],
    nutrient: "iron",
    // Fe 55.845 / FeSO4·7H2O 278.0 (the 325 mg tablet's 65 mg iron).
    compound: { name: "ferrous sulfate", elemental: 0.2 },
    form: "tablet", strength: { amount: 65, unit: "mg" },
    dose: { amount: 65, unit: "mg" },
  }),
  nutrient({
    id: "iron-bisglycinate", name: "Iron bisglycinate", detail: "Gentle iron", group: "mineral",
    aliases: ["iron", "ferrous bisglycinate", "iron glycinate", "gentle iron", "ferrochel"],
    nutrient: "iron",
    // Commercial ferrous bisglycinate chelate (Ferrochel) is 20% iron.
    compound: { name: "iron bisglycinate", elemental: 0.2 },
    form: "capsule", strength: { amount: 25, unit: "mg" },
    dose: { amount: 25, unit: "mg" },
  }),
  nutrient({
    id: "ferrous-gluconate", name: "Ferrous gluconate", group: "mineral",
    aliases: ["iron", "iron gluconate"],
    nutrient: "iron",
    // Fe 55.845 / ferrous gluconate dihydrate 482.2.
    compound: { name: "ferrous gluconate", elemental: 0.116 },
    form: "tablet", strength: { amount: 38, unit: "mg" },
    dose: { amount: 38, unit: "mg" },
  }),
  nutrient({
    id: "ferrous-fumarate", name: "Ferrous fumarate", group: "mineral",
    aliases: ["iron", "iron fumarate"],
    nutrient: "iron",
    // Fe 55.845 / C4H2FeO4 169.9.
    compound: { name: "ferrous fumarate", elemental: 0.329 },
    form: "tablet", strength: { amount: 106, unit: "mg" },
    dose: { amount: 106, unit: "mg" },
  }),

  // ── Zinc ───────────────────────────────────────────────────────────────
  nutrient({
    id: "zinc", name: "Zinc", detail: "Any form · label amount", group: "mineral", popular: 5,
    aliases: ["zinc supplement", "zn", "zinc lozenge"],
    nutrient: "zinc", form: "tablet", strength: { amount: 30, unit: "mg" },
    dose: { amount: 30, unit: "mg" },
  }),
  nutrient({
    id: "zinc-gluconate", name: "Zinc gluconate", group: "mineral",
    aliases: ["zinc", "zinc lozenge", "cold-eeze"],
    nutrient: "zinc",
    // Zn 65.38 / C12H22O14Zn 455.7.
    compound: { name: "zinc gluconate", elemental: 0.143 },
    form: "tablet", strength: { amount: 30, unit: "mg" },
    dose: { amount: 30, unit: "mg" },
  }),
  nutrient({
    id: "zinc-picolinate", name: "Zinc picolinate", group: "mineral",
    aliases: ["zinc"],
    nutrient: "zinc",
    // Zn 65.38 / Zn(C6H4NO2)2 309.6.
    compound: { name: "zinc picolinate", elemental: 0.211 },
    form: "capsule", strength: { amount: 30, unit: "mg" },
    dose: { amount: 30, unit: "mg" },
  }),
  nutrient({
    id: "zinc-citrate", name: "Zinc citrate", group: "mineral",
    aliases: ["zinc"],
    nutrient: "zinc",
    // 3 Zn / Zn3(C6H5O7)2·2H2O 610.4.
    compound: { name: "zinc citrate", elemental: 0.321 },
    form: "capsule", strength: { amount: 30, unit: "mg" },
    dose: { amount: 30, unit: "mg" },
  }),

  // ── Potassium ──────────────────────────────────────────────────────────
  nutrient({
    id: "potassium", name: "Potassium", detail: "Any form · label amount", group: "mineral",
    aliases: ["potassium supplement", "k"],
    nutrient: "potassium", form: "tablet", strength: { amount: 99, unit: "mg" },
    dose: { amount: 99, unit: "mg" },
  }),
  nutrient({
    id: "potassium-citrate", name: "Potassium citrate", group: "mineral",
    aliases: ["potassium"],
    nutrient: "potassium",
    // 3 K / K3C6H5O7·H2O 324.4.
    compound: { name: "potassium citrate", elemental: 0.362 },
    form: "tablet", strength: { amount: 99, unit: "mg" },
    dose: { amount: 99, unit: "mg" },
  }),
  nutrient({
    id: "potassium-chloride", name: "Potassium chloride", group: "mineral",
    aliases: ["potassium", "kcl", "salt substitute"],
    nutrient: "potassium",
    // K 39.098 / KCl 74.55.
    compound: { name: "potassium chloride", elemental: 0.524 },
    form: "tablet", strength: { amount: 99, unit: "mg" },
    dose: { amount: 99, unit: "mg" },
  }),
  nutrient({
    id: "potassium-gluconate", name: "Potassium gluconate", group: "mineral",
    aliases: ["potassium"],
    nutrient: "potassium",
    // K 39.098 / C6H11KO7 234.2.
    compound: { name: "potassium gluconate", elemental: 0.167 },
    form: "tablet", strength: { amount: 99, unit: "mg" },
    dose: { amount: 99, unit: "mg" },
  }),

  // ── Trace minerals ─────────────────────────────────────────────────────
  nutrient({
    id: "selenium", name: "Selenium", detail: "Selenomethionine", group: "mineral",
    aliases: ["selenomethionine", "se", "sodium selenite", "selenium yeast"],
    nutrient: "selenium", form: "capsule", strength: { amount: 200, unit: "mcg" },
    dose: { amount: 200, unit: "mcg" },
  }),
  nutrient({
    id: "iodine", name: "Iodine", detail: "Potassium iodide or kelp", group: "mineral",
    aliases: ["potassium iodide", "kelp", "iodide", "iodine drops", "sea kelp"],
    nutrient: "iodine", form: "tablet", strength: { amount: 150, unit: "mcg" },
    dose: { amount: 150, unit: "mcg" },
  }),
  nutrient({
    id: "chromium-picolinate", name: "Chromium picolinate", group: "mineral",
    aliases: ["chromium", "cr"],
    nutrient: "chromium",
    // Cr 51.996 / Cr(C6H4NO2)3 418.3.
    compound: { name: "chromium picolinate", elemental: 0.124 },
    form: "tablet", strength: { amount: 200, unit: "mcg" },
    dose: { amount: 200, unit: "mcg" },
  }),
  nutrient({
    id: "copper", name: "Copper", detail: "Copper gluconate", group: "mineral",
    aliases: ["copper gluconate", "cu", "copper bisglycinate"],
    nutrient: "copper",
    // Cu 63.546 / C12H22CuO14 453.8.
    compound: { name: "copper gluconate", elemental: 0.14 },
    form: "tablet", strength: { amount: 2, unit: "mg" },
    dose: { amount: 2, unit: "mg" },
  }),
  nutrient({
    id: "manganese", name: "Manganese", group: "mineral",
    aliases: ["mn", "manganese gluconate", "manganese citrate"],
    nutrient: "manganese", form: "tablet", strength: { amount: 10, unit: "mg" },
    dose: { amount: 10, unit: "mg" },
  }),
  nutrient({
    id: "molybdenum", name: "Molybdenum", group: "mineral",
    aliases: ["mo", "molybdenum glycinate"],
    nutrient: "molybdenum", form: "tablet", strength: { amount: 150, unit: "mcg" },
    dose: { amount: 150, unit: "mcg" },
  }),

  // ── Blends ─────────────────────────────────────────────────────────────
  blend({
    id: "multivitamin", name: "Multivitamin", detail: "One-a-day · about 100% Daily Value", group: "vitamin", popular: 6,
    aliases: ["multi", "multi vitamin", "multivitamins", "daily multi", "one a day", "centrum", "mens multi", "womens multi", "multimineral"],
    form: "tablet", altForms: ["gummy", "capsule"],
    typical: "Typical one-a-day values (about 100% of the Daily Value). Your bottle may differ.",
    perServing: {
      vitaminA: 900, vitaminC: 90, vitaminD: 20, vitaminE: 15, vitaminK: 120,
      thiamin: 1.2, riboflavin: 1.3, niacin: 16, vitaminB6: 1.7, folateDfe: 400, vitaminB12: 2.4,
      biotin: 30, pantothenicAcid: 5,
      calcium: 200, iron: 18, iodine: 150, magnesium: 50, zinc: 11, selenium: 55, copper: 0.9,
      manganese: 2.3, chromium: 35, molybdenum: 45,
    },
    dose: { amount: 1, unit: "tablet" },
  }),
  blend({
    id: "b-complex", name: "Vitamin B complex", detail: "B-50", group: "vitamin", popular: 16,
    aliases: ["b complex", "b-complex", "b50", "b-50", "b vitamins", "vitamin b", "super b"],
    form: "capsule", altForms: ["tablet"],
    typical: "Standard B-50 values. Your bottle may differ.",
    perServing: {
      thiamin: 50, riboflavin: 50, niacin: 50, vitaminB6: 50,
      // 400 mcg folic acid = 680 mcg DFE.
      folateDfe: 680, vitaminB12: 50, biotin: 50, pantothenicAcid: 50,
    },
    dose: { amount: 1, unit: "capsule" },
  }),
  blend({
    id: "fish-oil", name: "Fish oil", detail: "Omega-3 · 1,000 mg softgel", group: "other", popular: 8,
    aliases: ["omega 3", "omega-3", "omega3", "epa", "dha", "epa dha", "fish oil omega 3", "krill oil", "salmon oil"],
    form: "softgel", servingMassG: 1,
    typical: "USDA fish oil values per 1 g. EPA and DHA are not tracked.",
    // USDA SR Legacy "Fish oil, sardine" (fdc 173578), per 1 g.
    perServing: {
      energy: 9.02, totalFat: 1, saturatedFat: 0.299, monounsaturatedFat: 0.338, polyunsaturatedFat: 0.319,
      cholesterol: 7.1, vitaminD: 0.083,
    },
    dose: { amount: 1, unit: "softgel" },
  }),
  blend({
    id: "cod-liver-oil", name: "Cod liver oil", detail: "Vitamins A and D", group: "other",
    aliases: ["cod liver", "codliver oil", "clo", "fermented cod liver oil"],
    form: "serving", servingMl: 5,
    typical: "USDA cod liver oil values per teaspoon (5 mL). Brands vary, mostly in vitamin A.",
    // USDA SR Legacy "Fish oil, cod liver" (fdc 173577) per 100 g, scaled to 1 tsp = 4.5 g.
    perServing: {
      energy: 40.59, totalFat: 4.5, saturatedFat: 1.017, monounsaturatedFat: 2.102, polyunsaturatedFat: 1.014,
      cholesterol: 25.65, vitaminA: 1350, vitaminD: 11.25,
    },
    dose: { amount: 5, unit: "ml" },
  }),
  blend({
    id: "collagen", name: "Collagen peptides", detail: "10 g scoop", group: "other", popular: 17,
    aliases: ["collagen", "collagen powder", "hydrolyzed collagen", "vital proteins", "bone broth protein"],
    form: "scoop", servingMassG: 10,
    typical: "Typical collagen peptides: 35 kcal and 9 g protein per 10 g.",
    perServing: { energy: 35, protein: 9 },
    dose: { amount: 10, unit: "g" },
  }),
  blend({
    id: "creatine", name: "Creatine monohydrate", detail: "Not a tracked nutrient", group: "other", popular: 9,
    aliases: ["creatine", "creatine mono", "creapure", "creatine hcl"],
    form: "scoop", altForms: ["capsule", "gummy"], servingMassG: 5, perServing: {},
    dose: { amount: 5, unit: "g" },
  }),
  blend({
    id: "melatonin", name: "Melatonin", detail: "Not a tracked nutrient", group: "other", popular: 18,
    aliases: ["sleep aid", "melatonin gummy"],
    form: "tablet", altForms: ["gummy", "capsule"], servingMassG: 0.003, perServing: {},
    dose: { amount: 3, unit: "mg" },
  }),
  blend({
    id: "ashwagandha", name: "Ashwagandha", detail: "Not a tracked nutrient", group: "other",
    aliases: ["ksm-66", "ksm66", "withania", "sensoril"],
    form: "capsule", servingMassG: 0.6, perServing: {},
    dose: { amount: 600, unit: "mg" },
  }),
  blend({
    id: "turmeric", name: "Turmeric curcumin", detail: "Not a tracked nutrient", group: "other",
    aliases: ["turmeric", "curcumin", "tumeric"],
    form: "capsule", servingMassG: 0.5, perServing: {},
    dose: { amount: 500, unit: "mg" },
  }),
  blend({
    id: "coq10", name: "CoQ10", detail: "Coenzyme Q10 · not a tracked nutrient", group: "other",
    aliases: ["coenzyme q10", "co q10", "ubiquinol", "ubiquinone", "q10"],
    form: "softgel", servingMassG: 0.1, perServing: {},
    dose: { amount: 100, unit: "mg" },
  }),
  blend({
    id: "probiotic", name: "Probiotic", detail: "Not a tracked nutrient", group: "other",
    aliases: ["probiotics", "lactobacillus", "bifidobacterium", "acidophilus", "culturelle"],
    form: "capsule", perServing: {},
    dose: { amount: 1, unit: "capsule" },
  }),
  blend({
    id: "glucosamine", name: "Glucosamine", detail: "Not a tracked nutrient", group: "other",
    aliases: ["glucosamine chondroitin", "chondroitin", "joint support"],
    form: "tablet", servingMassG: 1.5, perServing: {},
    dose: { amount: 1500, unit: "mg" },
  }),
  blend({
    id: "l-theanine", name: "L-theanine", detail: "Not a tracked nutrient", group: "other",
    aliases: ["theanine", "l theanine"],
    form: "capsule", servingMassG: 0.2, perServing: {},
    dose: { amount: 200, unit: "mg" },
  }),
  blend({
    id: "nac", name: "NAC", detail: "N-acetyl cysteine · not a tracked nutrient", group: "other",
    aliases: ["n-acetyl cysteine", "n acetyl cysteine", "acetylcysteine"],
    form: "capsule", servingMassG: 0.6, perServing: {},
    dose: { amount: 600, unit: "mg" },
  }),
  blend({
    id: "berberine", name: "Berberine", detail: "Not a tracked nutrient", group: "other",
    aliases: ["berberine hcl"],
    form: "capsule", servingMassG: 0.5, perServing: {},
    dose: { amount: 500, unit: "mg" },
  }),
  blend({
    id: "caffeine", name: "Caffeine pill", detail: "Not a tracked nutrient", group: "other",
    aliases: ["caffeine", "caffeine tablet", "no doz", "vivarin"],
    form: "tablet", servingMassG: 0.2, perServing: {},
    dose: { amount: 200, unit: "mg" },
  }),
  blend({
    id: "glycine", name: "Glycine", detail: "Not a tracked nutrient", group: "other",
    aliases: ["glycine powder"],
    form: "scoop", altForms: ["capsule"], servingMassG: 3, perServing: {},
    dose: { amount: 3, unit: "g" },
  }),
  blend({
    id: "lutein", name: "Lutein", detail: "With zeaxanthin · not a tracked nutrient", group: "other",
    aliases: ["zeaxanthin", "eye vitamins", "areds"],
    form: "softgel", servingMassG: 0.02, perServing: {},
    dose: { amount: 20, unit: "mg" },
  }),
];

const BY_ID = new Map<string, SupplementDef>(SUPPLEMENTS.map((def) => [def.id, def]));

/** The catalog entry for a slug, or undefined. */
export function supplementDef(id: string): SupplementDef | undefined {
  return BY_ID.get(id);
}
