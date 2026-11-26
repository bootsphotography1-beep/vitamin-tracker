import type { NutrientId } from "./nutrients";

/** Adult Dietary Reference Intakes (RDA / AI) for
 *  the nutrition dashboard's reference module (`src/lib/nutrientReference.ts`).
 *
 * These are REFERENCE values, never personalized targets:
 *  - RDA covers nearly all (97–98%) healthy individuals in the group.
 *  - AI is used where evidence is insufficient for an RDA.
 *  - The sodium value is the 2019 AI. The same source publishes a separate
 *    Chronic Disease Risk Reduction level.
 *
 * Age bands cover 18+ using published NIH / NASEM DRI tables:
 *  - `14-18` (applied for age 18 — e.g. 1,300 mg calcium, 1,250 mg phosphorus)
 *  - `19-30`, `31-50`, `51-70`, `71+`
 * No values are invented for pregnancy or lactation — those are simply not in
 * this table and the API reports them as unknown (null).
 *
 * Every value is expressed in the SAME unit as the registry entry in
 * src/data/nutrients.ts, so no runtime conversion can drift:
 *  - fluoride: DRI published as 3 / 4 mg → stored as 3000 / 4000 mcg.
 *  - copper:   DRI published as 890 / 900 mcg → stored as 0.89 / 0.9 mg.
 *
 * Nutrients with NO fixed numeric adult reference are deliberately absent:
 *  - energy:     individualized, no general value.
 *  - protein:    RDA is 0.8 g per kg body weight (needs a weight we never ask).
 *  - totalFat:   DRI is an AMDR percentage of energy (20–35%), not grams.
 * Absence from this table is the honest "unknown", never a pretend target.
 */

export type ReferenceSex = "female" | "male";
export type AgeBand = "14-18" | "19-30" | "31-50" | "51-70" | "71+";
export type DriKind = "RDA" | "AI" | "CDRR";

export const AGE_BANDS: readonly AgeBand[] = ["14-18", "19-30", "31-50", "51-70", "71+"];

export interface DriNutrientTable {
  kind: DriKind;
  /** Value for each sex, used for any adult band without a `byBand` override. */
  female: number;
  male: number;
  /** Per-band overrides where the DRI changes with age. */
  byBand?: Partial<Record<AgeBand, { female?: number; male?: number }>>;
  /** Where the value is published (NIH ODS fact sheet or DRI table). */
  sourceUrl: string;
  /** Optional honesty caveat surfaced by the reference API. */
  caveat?: string;
}

const ODS = "https://ods.od.nih.gov/factsheets";
const HC_DRI = "https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables.html";
const HC_TABLES = HC_DRI.replace(/\.html$/, "/");
const HC_ELEMENTS = `${HC_TABLES}reference-values-elements-dietary-reference-intakes-tables-2005.html#tbl3`;
const HC_MACROS = `${HC_TABLES}reference-values-macronutrients-dietary-reference-intakes-tables-2005.html#tbl1`;

export const DRI_TABLE: Partial<Record<NutrientId, DriNutrientTable>> = {
  // ── Vitamins ────────────────────────────────────────────────────────────
  vitaminA:  { kind: "RDA", female: 700, male: 900, sourceUrl: `${ODS}/VitaminA-HealthProfessional/` },
  vitaminC:  { kind: "RDA", female: 75, male: 90,
    byBand: { "14-18": { female: 65, male: 75 } }, sourceUrl: `${ODS}/VitaminC-HealthProfessional/` },
  vitaminD:  { kind: "RDA", female: 15, male: 15,
    byBand: { "71+": { female: 20, male: 20 } }, sourceUrl: `${ODS}/VitaminD-HealthProfessional/` },
  vitaminE:  { kind: "RDA", female: 15, male: 15, sourceUrl: `${ODS}/VitaminE-HealthProfessional/` },
  // Vitamin K has an AI (no RDA was established).
  vitaminK:  { kind: "AI", female: 90, male: 120,
    byBand: { "14-18": { female: 75, male: 75 } }, sourceUrl: `${ODS}/VitaminK-HealthProfessional/` },
  thiamin:   { kind: "RDA", female: 1.1, male: 1.2,
    byBand: { "14-18": { female: 1.0, male: 1.2 } }, sourceUrl: `${ODS}/Thiamin-HealthProfessional/` },
  riboflavin: { kind: "RDA", female: 1.1, male: 1.3,
    byBand: { "14-18": { female: 1.0, male: 1.3 } }, sourceUrl: `${ODS}/Riboflavin-HealthProfessional/` },
  // Niacin: DRI is in NIACIN EQUIVALENTS (NE). USDA food values are
  // unconverted preformed niacin (mg) — the reference API marks this entry
  // not comparable and refuses percent-of-reference.
  niacin:    { kind: "RDA", female: 14, male: 16, sourceUrl: `${ODS}/Niacin-HealthProfessional/` },
  vitaminB6: { kind: "RDA", female: 1.3, male: 1.3,
    byBand: { "14-18": { female: 1.2, male: 1.3 }, "51-70": { female: 1.5, male: 1.7 }, "71+": { female: 1.5, male: 1.7 } },
    sourceUrl: `${ODS}/VitaminB6-HealthProfessional/` },
  folateDfe: { kind: "RDA", female: 400, male: 400, sourceUrl: `${ODS}/Folate-HealthProfessional/` },
  vitaminB12: { kind: "RDA", female: 2.4, male: 2.4, sourceUrl: `${ODS}/VitaminB12-HealthProfessional/` },
  pantothenicAcid: { kind: "AI", female: 5, male: 5, sourceUrl: `${ODS}/PantothenicAcid-HealthProfessional/` },
  biotin:    { kind: "AI", female: 30, male: 30,
    byBand: { "14-18": { female: 25, male: 25 } }, sourceUrl: `${ODS}/Biotin-HealthProfessional/` },

  // ── Choline ──────────────────────────────────────────────────────────────
  choline:   { kind: "AI", female: 425, male: 550,
    byBand: { "14-18": { female: 400, male: 550 } }, sourceUrl: `${ODS}/Choline-HealthProfessional/` },

  // ── Minerals ─────────────────────────────────────────────────────────────
  calcium:   { kind: "RDA", female: 1000, male: 1000,
    byBand: { "14-18": { female: 1300, male: 1300 }, "51-70": { female: 1200 }, "71+": { female: 1200, male: 1200 } },
    sourceUrl: `${ODS}/Calcium-HealthProfessional/` },
  phosphorus: { kind: "RDA", female: 700, male: 700,
    byBand: { "14-18": { female: 1250, male: 1250 } }, sourceUrl: `${ODS}/Phosphorus-HealthProfessional/` },
  magnesium: { kind: "RDA", female: 310, male: 400,
    byBand: { "14-18": { female: 360, male: 410 }, "31-50": { female: 320, male: 420 }, "51-70": { female: 320, male: 420 }, "71+": { female: 320, male: 420 } },
    sourceUrl: `${ODS}/Magnesium-HealthProfessional/` },
  iron:      { kind: "RDA", female: 18, male: 8,
    byBand: { "14-18": { female: 15, male: 11 }, "51-70": { female: 8 }, "71+": { female: 8 } },
    sourceUrl: `${ODS}/Iron-HealthProfessional/` },
  zinc:      { kind: "RDA", female: 8, male: 11,
    byBand: { "14-18": { female: 9, male: 11 } }, sourceUrl: `${ODS}/Zinc-HealthProfessional/` },
  // 2019 NASEM AIs.
  potassium: { kind: "AI", female: 2600, male: 3400,
    byBand: { "14-18": { female: 2300, male: 3000 } }, sourceUrl: `${ODS}/Potassium-HealthProfessional/` },
  sodium:    { kind: "AI", female: 1500, male: 1500, sourceUrl: HC_ELEMENTS,
    caveat: "The same table lists a separate Chronic Disease Risk Reduction level of 2,300 mg." },
  // Published as 890 / 900 mcg; registry unit is mg.
  copper:    { kind: "RDA", female: 0.9, male: 0.9,
    byBand: { "14-18": { female: 0.89, male: 0.89 } }, sourceUrl: `${ODS}/Copper-HealthProfessional/` },
  manganese: { kind: "AI", female: 1.8, male: 2.3,
    byBand: { "14-18": { female: 1.6, male: 2.2 } }, sourceUrl: `${ODS}/Manganese-HealthProfessional/` },
  selenium:  { kind: "RDA", female: 55, male: 55, sourceUrl: `${ODS}/Selenium-HealthProfessional/` },
  iodine:    { kind: "RDA", female: 150, male: 150, sourceUrl: `${ODS}/Iodine-HealthProfessional/` },
  // Published as 3 mg / 4 mg; registry unit is mcg.
  fluoride:  { kind: "AI", female: 3000, male: 4000,
    byBand: { "14-18": { female: 3000, male: 3000 } }, sourceUrl: `${ODS}/Fluoride-HealthProfessional/` },
  chloride:  { kind: "AI", female: 2300, male: 2300,
    byBand: { "51-70": { female: 2000, male: 2000 }, "71+": { female: 1800, male: 1800 } },
    sourceUrl: HC_ELEMENTS },
  molybdenum: { kind: "RDA", female: 45, male: 45,
    byBand: { "14-18": { female: 43, male: 43 } }, sourceUrl: HC_DRI },
  // 2001 FNB AIs — the FNB has not evaluated chromium since 2001.
  chromium:  { kind: "AI", female: 25, male: 35,
    byBand: { "14-18": { female: 24, male: 35 }, "51-70": { female: 20, male: 30 }, "71+": { female: 20, male: 30 } },
    sourceUrl: `${ODS}/Chromium-HealthProfessional/`,
    caveat: "Adequate Intakes from the 2001 DRI report; the FNB has not re-evaluated chromium since 2001." },

  // ── Macros with a fixed adult DRI ────────────────────────────────────────
  carbohydrates: { kind: "RDA", female: 130, male: 130, sourceUrl: HC_MACROS },
  // Fiber AI is 14 g per 1,000 kcal; the tabulated gram values drop for 51+
  // with the lower median energy intakes.
  fiber:     { kind: "AI", female: 25, male: 38,
    byBand: { "14-18": { female: 26, male: 38 }, "51-70": { female: 21, male: 30 }, "71+": { female: 21, male: 30 } },
    sourceUrl: HC_MACROS },
};

/** Registry nutrients that intentionally have NO DRI entry here, with the
 *  honest reason, surfaced by the reference API as its `note`. */
export const DRI_ABSENT_NOTES: Partial<Record<NutrientId, string>> = {
  energy: "Energy needs are individualized; no general reference value is applied.",
  protein: "The DRI for protein is 0.8 g per kg body weight — a fixed gram target would require a weight the app never asks for. Only the FDA label reference is shown.",
  totalFat: "The DRI for total fat is an Acceptable Macronutrient Distribution Range (20–35% of energy), not a fixed gram amount. Only the FDA label reference is shown.",
};
