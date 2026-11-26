import type { NutrientId } from "../data/nutrients";
import type { AgeBand } from "../data/driTables";
import type { DayTotals, NutrientTotal } from "./nutrition";
import type { NutritionProfile } from "./nutrientReference";

/** Personalized nutrition (design: docs/design/mike-personalized-nutrition).
 *
 *  Everything in this module is a GENERAL SUGGESTION for a healthy adult.
 *  It is never a medical assessment, and it never replaces the published
 *  reference values in `nutrientReference.ts` — the general FDA Daily Values
 *  and the published DRI table stay independent of the energy profile.
 *
 *  Two rules shape the whole module:
 *   1. Unknown is null, never zero. A suggestion needs ALL FIVE inputs
 *      (age, height, weight, activity, sex); anything missing or out of
 *      range produces `null`, not a guess.
 *   2. A share is only shown when the split is COMPLETE. A partial macro
 *      split is blank, because a third of a number is not a share. */

/** The activity levels the setup offers, in the design's order. */
export type ActivityLevel = "sedentary" | "light" | "moderate" | "very-active";

export const ACTIVITY_OPTIONS: { id: ActivityLevel; label: string }[] = [
  { id: "sedentary", label: "Mostly sedentary" },
  { id: "light", label: "Lightly active" },
  { id: "moderate", label: "Moderately active" },
  { id: "very-active", label: "Very active" },
];

/** The approximate activity multipliers used for the maintenance estimate. */
export const ACTIVITY_MULTIPLIERS: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  "very-active": 1.725,
};

/** The sentence shown on setup and next to any suggested intake. */
export const NUTRITION_ESTIMATE_NOTICE =
  "These estimates are general suggestions and are not intended for medical assessment.";

/* ── Input bounds ───────────────────────────────────────────────────────────
 * The adult profile is supported for 19–120 years; the height and weight
 * ranges are the plausible adult span the form accepts. The bounds live
 * here, next to the math that uses them; `nutrientReference.ts` imports
 * them so the storage rules and the form agree on one set of numbers. */

export const AGE_MIN = 18;
export const AGE_MAX = 120;
export const HEIGHT_MIN_CM = 80;
export const HEIGHT_MAX_CM = 250;
export const WEIGHT_MIN_KG = 25;
export const WEIGHT_MAX_KG = 350;

export const AGE_MESSAGE = `Age must be a whole number of years between ${AGE_MIN} and ${AGE_MAX}.`;
export const HEIGHT_MESSAGE = `Height must be between ${HEIGHT_MIN_CM} and ${HEIGHT_MAX_CM} cm.`;
export const WEIGHT_MESSAGE = `Weight must be between ${WEIGHT_MIN_KG} and ${WEIGHT_MAX_KG} kg.`;

/** The published DRI band an exact age falls in, or null when the age is
 *  outside the supported 18–120 range (or is not a whole year). Age 18 maps
 *  to the published 14–18 DRI band (e.g. 1,300 mg calcium, 1,250 mg phosphorus). */
export function ageBandForAge(age: number): AgeBand | null {
  if (typeof age !== "number" || !Number.isFinite(age) || !Number.isInteger(age)) return null;
  if (age < AGE_MIN || age > AGE_MAX) return null;
  if (age === 18) return "14-18";
  if (age <= 30) return "19-30";
  if (age <= 50) return "31-50";
  if (age <= 70) return "51-70";
  return "71+";
}

/** The suggested daily targets, or null when the profile cannot produce
 *  an honest suggestion. */
export interface NutritionTargets {
  /** Suggested maintenance energy in kcal, rounded to the nearest 50. */
  energy: number;
  /** Suggested grams of protein (20% of energy at 4 kcal/g). */
  protein: number;
  /** Suggested grams of carbohydrate (50% of energy at 4 kcal/g). */
  carbohydrates: number;
  /** Suggested grams of total fat (30% of energy at 9 kcal/g). */
  totalFat: number;
}

/** The Mifflin–St Jeor resting estimate, before the activity multiplier. */
export function basalEnergy(profile: {
  age: number;
  heightCm: number;
  weightKg: number;
  sex: "female" | "male";
}): number {
  const { age, heightCm, weightKg, sex } = profile;
  return 10 * weightKg + 6.25 * heightCm - 5 * age + (sex === "male" ? 5 : -161);
}

/** The maintenance suggestion for a profile, or null.
 *
 *  All five inputs are required: an exact adult age, a height, a weight,
 *  an activity level and the published sex table. The result is only
 *  returned when every input is inside its bounds and every derived number
 *  is positive and finite — otherwise the honest answer is "no suggestion". */
export function estimateNutritionTargets(profile: NutritionProfile): NutritionTargets | null {
  const { age, heightCm, weightKg, activity, sex } = profile;

  if (typeof age !== "number" || !Number.isInteger(age) || age < AGE_MIN || age > AGE_MAX) return null;
  if (typeof heightCm !== "number" || !Number.isFinite(heightCm) || heightCm < HEIGHT_MIN_CM || heightCm > HEIGHT_MAX_CM) {
    return null;
  }
  if (typeof weightKg !== "number" || !Number.isFinite(weightKg) || weightKg < WEIGHT_MIN_KG || weightKg > WEIGHT_MAX_KG) {
    return null;
  }
  if (!activity || !ACTIVITY_OPTIONS.some((option) => option.id === activity)) return null;
  if (sex !== "female" && sex !== "male") return null;

  const basal = basalEnergy({ age, heightCm, weightKg, sex });
  if (!Number.isFinite(basal) || basal <= 0) return null;

  const energy = Math.round((basal * ACTIVITY_MULTIPLIERS[activity]) / 50) * 50;
  if (!Number.isFinite(energy) || energy <= 0) return null;

  // The general adult split: 20% protein, 50% carbohydrate, 30% fat. These
  // percentages sit inside the adult Acceptable Macronutrient Distribution
  // Ranges. The grams are exact; the display layer rounds them.
  const protein = (energy * 0.2) / 4;
  const carbohydrates = (energy * 0.5) / 4;
  const totalFat = (energy * 0.3) / 9;
  if (![protein, carbohydrates, totalFat].every((value) => Number.isFinite(value) && value > 0)) {
    return null;
  }

  return { energy, protein, carbohydrates, totalFat };
}

/** The three macros of the share, in percent of the logged macro energy. */
export interface MacroEnergyShares {
  protein: number;
  carbohydrates: number;
  totalFat: number;
}

const MACRO_KCAL_PER_GRAM = { protein: 4, carbohydrates: 4, totalFat: 9 } as const;
const SHARE_MACROS = ["protein", "carbohydrates", "totalFat"] as const;

function isDayTotals(totals: DayTotals | Record<NutrientId, NutrientTotal>): totals is DayTotals {
  return typeof (totals as DayTotals).totals === "object" && (totals as DayTotals).totals !== null;
}

/** The logged macro split as percentages of the logged macro energy.
 *
 *  The share comes from the REPORTED GRAMS (× 4/4/9) and is independent of
 *  the energy total the diary reports: those are different numbers and the
 *  share must not be derived from a total that can disagree with them.
 *
 *  A split is only complete when every macro is known for every logged
 *  food. When one macro is partial or unknown, the share is blank — a
 *  third of a number is not a share. */
export function macroEnergyShares(
  totals: DayTotals | Record<NutrientId, NutrientTotal>,
): MacroEnergyShares | null {
  if (!totals || typeof totals !== "object") return null;
  const byId = isDayTotals(totals) ? totals.totals : (totals as Record<NutrientId, NutrientTotal>);

  const kcal: Record<"protein" | "carbohydrates" | "totalFat", number> = {
    protein: 0,
    carbohydrates: 0,
    totalFat: 0,
  };

  for (const id of SHARE_MACROS) {
    const total = byId[id];
    if (!total) return null;
    if (total.sum == null || !Number.isFinite(total.sum) || total.sum < 0) return null;
    if (!total.complete) return null; // a partial split has no honest share
    kcal[id] = total.sum * MACRO_KCAL_PER_GRAM[id];
  }

  const totalKcal = kcal.protein + kcal.carbohydrates + kcal.totalFat;
  if (!Number.isFinite(totalKcal) || totalKcal <= 0) return null;

  // The percentages are UNROUNDED: the chart geometry must be exact, and
  // the display layer rounds the labels.
  return {
    protein: (kcal.protein / totalKcal) * 100,
    carbohydrates: (kcal.carbohydrates / totalKcal) * 100,
    totalFat: (kcal.totalFat / totalKcal) * 100,
  };
}

/* ── Validation ─────────────────────────────────────────────────────────────
 * The optional fields are optional: a blank field is valid and simply
 * stays absent. A field that is filled in but impossible is an error the
 * form can explain, and the message always states the valid bounds. */

export type NutritionFieldName = "age" | "heightCm" | "weightKg";

export interface NutritionFieldError {
  field: NutritionFieldName;
  message: string;
}

export interface NutritionValidation {
  valid: boolean;
  errors: NutritionFieldError[];
}

export interface NutritionProfileInput {
  age?: number | string | null;
  heightCm?: number | string | null;
  weightKg?: number | string | null;
}

type ParsedField =
  | { kind: "blank" }
  | { kind: "number"; value: number }
  | { kind: "invalid" };

function parseField(value: unknown): ParsedField {
  if (value === null || value === undefined) return { kind: "blank" };
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return { kind: "blank" };
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? { kind: "number", value: parsed } : { kind: "invalid" };
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? { kind: "number", value } : { kind: "invalid" };
  }
  return { kind: "invalid" };
}

/** Validate the optional numbers of the profile.
 *
 *  Blank is valid (the field is optional and stays absent). Filled in but
 *  out of bounds — or not a whole-year age — is an error carrying the valid
 *  bounds so the form can explain itself. */
export function validateNutritionProfile(values: NutritionProfileInput): NutritionValidation {
  const errors: NutritionFieldError[] = [];

  const age = parseField(values?.age);
  if (age.kind === "invalid" || (age.kind === "number" && (!Number.isInteger(age.value) || age.value < AGE_MIN || age.value > AGE_MAX))) {
    errors.push({ field: "age", message: AGE_MESSAGE });
  }

  const height = parseField(values?.heightCm);
  if (height.kind === "invalid" || (height.kind === "number" && (height.value < HEIGHT_MIN_CM || height.value > HEIGHT_MAX_CM))) {
    errors.push({ field: "heightCm", message: HEIGHT_MESSAGE });
  }

  const weight = parseField(values?.weightKg);
  if (weight.kind === "invalid" || (weight.kind === "number" && (weight.value < WEIGHT_MIN_KG || weight.value > WEIGHT_MAX_KG))) {
    errors.push({ field: "weightKg", message: WEIGHT_MESSAGE });
  }

  return { valid: errors.length === 0, errors };
}
