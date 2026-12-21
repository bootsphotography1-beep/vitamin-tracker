/**
 * Supplement doses -> Mike's nutrient totals.
 *
 * Every logged supplement is stored as an ordinary diary row (see foods.ts): `amount` + `unit` exactly as the
 * person typed them ("5000 IU", "2 softgels", "400 mg magnesium glycinate"), and `grams` = the nutrition
 * BASIS fixed at log time:
 *  - a "nutrient" supplement's basis is the nutrient itself in Mike's canonical unit (mcg vitamin D, mg
 *    magnesium, mcg DFE folate);
 *  - a "blend" supplement's basis is a number of servings.
 * Nothing here converts what the person sees: the unit they logged in is the unit shown (Fin, Dec 14 2026).
 */

import { NUTRIENT_MAP, type NutrientId, type Unit } from "../../data/nutrients";
import { msg, t } from "../../i18n";
import {
  IU_RETINOL_MCG_RAE,
  IU_VITAMIN_D_MCG,
  IU_VITAMIN_E_NATURAL_MG,
  IU_VITAMIN_E_SYNTHETIC_MG,
  type BlendSupplementDef,
  type CountUnitId,
  type NutrientSupplementDef,
  type Strength,
  type SupplementDef,
} from "./catalog";

export type SupplementUnitKind = "mass" | "iu" | "compound" | "count" | "volume";

export interface SupplementUnit {
  /** Stored as the diary row's `unit`, so it is also the display unit: "IU", "mg", "softgel", "ml". */
  id: string;
  /** The unit menu's label ("mg magnesium glycinate (compound)"). */
  label: string;
  kind: SupplementUnitKind;
  /** Basis per 1 of this unit when the catalog fixes it. Null when it comes from the strength of one unit
   *  (a nutrient supplement counted in capsules or mL). */
  factor: number | null;
  /** A short line under the label ("1 IU = 0.025 mcg"). */
  note?: string;
}

/** mcg in one unit of mass. */
const MCG_PER: Readonly<Record<"mcg" | "mg" | "g", number>> = { mcg: 1, mg: 1000, g: 1_000_000 };

/** The tracked nutrient's canonical unit, and its mass base ("mcg RAE" is a mcg). */
export function canonicalUnitOf(nutrient: NutrientId): Unit {
  return NUTRIENT_MAP[nutrient].unit;
}

function massBaseOf(unit: Unit): "mcg" | "mg" | "g" {
  if (unit === "mg") return "mg";
  if (unit === "g" || unit === "kcal") return "g";
  return "mcg";
}

const COUNT_WORDS: Readonly<Record<CountUnitId, readonly [string, string]>> = {
  capsule: ["capsule", "capsules"],
  softgel: ["softgel", "softgels"],
  tablet: ["tablet", "tablets"],
  gummy: ["gummy", "gummies"],
  drop: ["drop", "drops"],
  scoop: ["scoop", "scoops"],
  packet: ["packet", "packets"],
  serving: ["serving", "servings"],
};

export const COUNT_UNITS = Object.keys(COUNT_WORDS) as CountUnitId[];

export function isCountUnit(unit: string): unit is CountUnitId {
  return Object.hasOwn(COUNT_WORDS, unit);
}

/** "capsule" / "capsules" for an amount. English: typed doses and serving labels parse and store these. */
export function countWord(unit: CountUnitId, amount: number): string {
  const [one, many] = COUNT_WORDS[unit];
  return Math.abs(amount - 1) < 1e-9 ? one : many;
}

/** The same words as shown to the reader, in their language with its plural forms. */
const COUNT_LABELS: Readonly<Record<CountUnitId, string>> = {
  capsule: msg("{count, plural, one {capsule} other {capsules}}"),
  softgel: msg("{count, plural, one {softgel} other {softgels}}"),
  tablet: msg("{count, plural, one {tablet} other {tablets}}"),
  gummy: msg("{count, plural, one {gummy} other {gummies}}"),
  drop: msg("{count, plural, one {drop} other {drops}}"),
  scoop: msg("{count, plural, one {scoop} other {scoops}}"),
  packet: msg("{count, plural, one {packet} other {packets}}"),
  serving: msg("{count, plural, one {serving} other {servings}}"),
};

/** "softgel" / "softgels" for display: doses, the unit picker and the label hints. */
export function countLabel(unit: CountUnitId, amount: number): string {
  return t(COUNT_LABELS[unit], { count: Math.abs(amount - 1) < 1e-9 ? 1 : amount });
}

export const ML_UNIT = "ml";
export const TSP_UNIT = "tsp";
const ML_PER_TSP = 5;

/** The unit id for a compound's own weight: "mg magnesium glycinate". */
export function compoundUnitId(def: NutrientSupplementDef): string | null {
  return def.compound ? `mg ${def.compound.name}` : null;
}

function round(value: number, digits = 6): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

/* ------------------------------------------------------------------ nutrient supplements */

/** Fixed-factor units of a nutrient supplement: mass, IU, the explicit RAE/DFE units, the compound weight. */
function fixedNutrientUnits(def: NutrientSupplementDef): SupplementUnit[] {
  const canonical = canonicalUnitOf(def.nutrient);
  const base = massBaseOf(canonical);
  const label = NUTRIENT_MAP[def.nutrient].label.toLowerCase();
  const out: SupplementUnit[] = [];
  const formFactor = def.formFactor ?? 1;
  const form = def.formName ? ` ${def.formName}` : "";

  if (canonical === "mcg RAE" || canonical === "mcg DFE") {
    out.push({ id: canonical, label: canonical, kind: "mass", factor: 1 });
  }
  if (def.iu !== undefined) {
    out.push({ id: "IU", label: "IU", kind: "iu", factor: def.iu, note: `1 IU = ${def.iu} ${canonical}` });
  }
  for (const extra of def.extraUnits ?? []) {
    out.push({ id: extra.id, label: extra.label, kind: "iu", factor: extra.factor, note: extra.note });
  }
  // Plain mass units. Vitamin A without a provitamin form is only offered as mcg RAE (a "mcg" of retinol is the
  // same number, and a second spelling of it would only invite doubt).
  const plainMass: Array<"mcg" | "mg" | "g"> =
    canonical === "mcg RAE" && def.formFactor === undefined ? []
      : base === "mg" ? ["mg", "g", "mcg"]
        : ["mcg", "mg"];
  for (const mass of plainMass) {
    const factor = round((MCG_PER[mass] / MCG_PER[base]) * formFactor, 9);
    out.push({
      id: mass,
      label: `${mass}${form}`,
      kind: "mass",
      factor,
      ...(form ? { note: `= ${trim(factor)} ${canonical} each` } : {}),
    });
  }
  const compound = compoundUnitId(def);
  if (compound && def.compound) {
    const factor = round((MCG_PER.mg / MCG_PER[base]) * def.compound.elemental, 9);
    out.push({
      id: compound,
      label: `mg ${def.compound.name} (compound)`,
      kind: "compound",
      factor,
      note: `${Math.round(def.compound.elemental * 1000) / 10}% ${label}`,
    });
  }
  return out;
}

/** Count and volume units of a nutrient supplement, in menu order. */
function countNutrientUnits(def: NutrientSupplementDef): SupplementUnit[] {
  const counts = unique<CountUnitId>([
    def.form,
    ...(Object.keys(def.strengths ?? {}) as CountUnitId[]),
    "capsule",
    "softgel",
    "tablet",
    "gummy",
  ]);
  return [
    ...counts.map<SupplementUnit>((id) => ({ id, label: COUNT_WORDS[id][1], kind: "count", factor: null })),
    { id: ML_UNIT, label: "mL", kind: "volume", factor: null },
  ];
}

/* ------------------------------------------------------------------ blends */

function blendUnits(def: BlendSupplementDef): SupplementUnit[] {
  const out: SupplementUnit[] = [];
  for (const id of unique<CountUnitId>([def.form, ...(def.altForms ?? [])])) {
    const label = id === "serving" && def.servingMl ? `servings (${def.servingMl} mL)` : COUNT_WORDS[id][1];
    out.push({ id, label, kind: "count", factor: 1 });
  }
  if (def.servingMassG) {
    out.push({ id: "g", label: "g", kind: "mass", factor: round(1 / def.servingMassG, 9) });
    out.push({ id: "mg", label: "mg", kind: "mass", factor: round(MCG_PER.mg / MCG_PER.g / def.servingMassG, 9) });
  }
  if (def.servingMl) {
    out.push({ id: ML_UNIT, label: "mL", kind: "volume", factor: round(1 / def.servingMl, 9) });
    out.push({ id: TSP_UNIT, label: "tsp", kind: "volume", factor: round(ML_PER_TSP / def.servingMl, 9) });
  }
  return out;
}

/** Every unit offered for a supplement, in menu order: what most people type first. */
export function unitsFor(def: SupplementDef): SupplementUnit[] {
  if (def.kind === "blend") {
    if (isFreeform(def)) return FREEFORM_UNITS;
    return blendUnits(def);
  }
  return [...fixedNutrientUnits(def), ...countNutrientUnits(def)];
}

export function unitFor(def: SupplementDef, unitId: string): SupplementUnit | undefined {
  return unitsFor(def).find((unit) => unit.id === unitId);
}

/** Units a strength ("each capsule has …") can be written in: the fixed-factor units. */
export function strengthUnitsFor(def: SupplementDef): SupplementUnit[] {
  return def.kind === "nutrient" ? fixedNutrientUnits(def) : [];
}

/** Does this unit need the strength of one unit before it converts? */
export function needsStrength(def: SupplementDef, unitId: string): boolean {
  const unit = unitFor(def, unitId);
  return !!unit && unit.factor === null;
}

/** The strength one count or volume unit starts with: the catalog's typical value, or null when unknown (mL of a
 *  supplement without a typical liquid). */
export function defaultStrength(def: SupplementDef, unitId: string): Strength | null {
  if (def.kind !== "nutrient" || isManualNutrientDef(def)) return null;
  if (unitId === ML_UNIT) return def.perMl ?? null;
  if (isCountUnit(unitId)) return def.strengths?.[unitId] ?? def.strength;
  return null;
}

/** Basis in one unit of this strength ("2000 IU" -> 50 mcg vitamin D). Null when it cannot convert. */
export function strengthToBasis(def: SupplementDef, strength: Strength | null | undefined): number | null {
  if (!strength || !isPositive(strength.amount)) return null;
  const unit = strengthUnitsFor(def).find((candidate) => candidate.id === strength.unit);
  if (!unit || unit.factor === null) return null;
  return round(strength.amount * unit.factor);
}

/** The strength of one unit expressed back in `unitId` (for editing a logged row). */
export function basisToStrength(def: SupplementDef, basisPerUnit: number, unitId: string): Strength | null {
  const unit = strengthUnitsFor(def).find((candidate) => candidate.id === unitId);
  if (!unit || !unit.factor || !isPositive(basisPerUnit)) return null;
  return { amount: round(basisPerUnit / unit.factor, 4), unit: unitId };
}

export interface DoseInput {
  amount: number;
  unit: string;
  /** For a count or volume unit of a nutrient supplement: what one unit holds. */
  strength?: Strength | null;
}

export type DoseFailure = "amount" | "unit" | "strength";

export type DoseResult = { ok: true; basis: number; perUnit: number } | { ok: false; reason: DoseFailure };

/**
 * The nutrition basis for a dose: canonical nutrient amount for a nutrient supplement, servings for a blend.
 *  - "amount": the amount is missing, zero or not a number.
 *  - "unit": the unit is not offered for this supplement (IU of a mineral, mL of a capsule-only blend).
 *  - "strength": counted or measured in mL, but the strength of one unit is unknown; the caller offers a field
 *    for it, or logs the row without nutrients.
 */
export function doseToBasis(def: SupplementDef, dose: DoseInput): DoseResult {
  if (!isPositive(dose.amount)) return { ok: false, reason: "amount" };
  const unit = unitFor(def, dose.unit);
  if (!unit) return { ok: false, reason: "unit" };
  const perUnit = unit.factor ?? strengthToBasis(def, dose.strength);
  if (perUnit === null || !isPositive(perUnit)) return { ok: false, reason: "strength" };
  return { ok: true, basis: round(dose.amount * perUnit), perUnit };
}

/* ------------------------------------------------------------------ manual entries */

/** The "anything else" supplement: no tracked nutrients, any unit, basis = the amount itself. */
export const FREEFORM_UNITS: SupplementUnit[] = [
  { id: "mg", label: "mg", kind: "mass", factor: 1 },
  { id: "g", label: "g", kind: "mass", factor: 1 },
  { id: "mcg", label: "mcg", kind: "mass", factor: 1 },
  { id: "IU", label: "IU", kind: "iu", factor: 1 },
  ...COUNT_UNITS.map<SupplementUnit>((id) => ({ id, label: COUNT_WORDS[id][1], kind: "count", factor: 1 })),
  { id: ML_UNIT, label: "mL", kind: "volume", factor: 1 },
];

export function isFreeform(def: SupplementDef): boolean {
  return def.kind === "blend" && def.id === OTHER_SUPPLEMENT_ID;
}

export const OTHER_SUPPLEMENT_ID = "other";

/** IU of a manual entry, where IU is defined for the nutrient. Vitamin E asks which form. */
const MANUAL_IU: Partial<Record<NutrientId, Pick<NutrientSupplementDef, "iu" | "extraUnits">>> = {
  vitaminD: { iu: IU_VITAMIN_D_MCG },
  vitaminA: { iu: IU_RETINOL_MCG_RAE },
  vitaminE: {
    extraUnits: [
      { id: "IU natural", label: msg("IU, natural (d-alpha)"), factor: IU_VITAMIN_E_NATURAL_MG, note: `1 IU = ${IU_VITAMIN_E_NATURAL_MG} mg` },
      { id: "IU synthetic", label: msg("IU, synthetic (dl-alpha)"), factor: IU_VITAMIN_E_SYNTHETIC_MG, note: `1 IU = ${IU_VITAMIN_E_SYNTHETIC_MG} mg` },
    ],
  },
};

/** Micronutrients a manual supplement can count toward, in the order the picker lists them. */
export const MANUAL_NUTRIENTS: readonly NutrientId[] = [
  "vitaminA", "vitaminC", "vitaminD", "vitaminE", "vitaminK",
  "thiamin", "riboflavin", "niacin", "vitaminB6", "folateDfe", "vitaminB12", "pantothenicAcid", "biotin", "choline",
  "calcium", "magnesium", "iron", "zinc", "potassium", "selenium", "iodine", "copper", "manganese", "chromium",
  "molybdenum", "phosphorus", "sodium",
];

const MANUAL_PREFIX = "n-";

/** A manual entry's generic one-nutrient supplement (its strength is whatever the label says, never a guess). */
export function isManualNutrientDef(def: SupplementDef): boolean {
  return def.kind === "nutrient" && def.id.startsWith(MANUAL_PREFIX);
}

/** The generic one-nutrient supplement behind a manual entry ("My bone formula" counting toward calcium). */
export function manualNutrientDef(nutrient: NutrientId): NutrientSupplementDef {
  const canonical = canonicalUnitOf(nutrient);
  const base = massBaseOf(canonical);
  const iu = MANUAL_IU[nutrient];
  return {
    kind: "nutrient",
    id: `${MANUAL_PREFIX}${nutrient}`,
    name: NUTRIENT_MAP[nutrient].label,
    group: NUTRIENT_MAP[nutrient].category === "minerals" ? "mineral" : "vitamin",
    aliases: [],
    nutrient,
    ...(iu ?? {}),
    form: "capsule",
    strength: { amount: 1, unit: canonical === "mcg RAE" || canonical === "mcg DFE" ? canonical : base },
    dose: { amount: 1, unit: canonical === "mcg RAE" || canonical === "mcg DFE" ? canonical : base },
  };
}

export const OTHER_SUPPLEMENT_DEF: BlendSupplementDef = {
  kind: "blend",
  id: OTHER_SUPPLEMENT_ID,
  name: "Supplement",
  group: "other",
  aliases: [],
  form: "capsule",
  perServing: {},
  dose: { amount: 1, unit: "capsule" },
};

/* ------------------------------------------------------------------ helpers */

function isPositive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

function trim(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}
