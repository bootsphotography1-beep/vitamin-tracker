import { formatDate, msg, t } from "../i18n";
import type { NutrientId } from "../data/nutrients";
import type { AgeBand } from "../data/driTables";
import { round, type DayTotals, type NutrientTotal } from "./nutrition";
import type { NutritionProfile } from "./nutrientReference";

/** Personalized nutrition (design: docs/design/mike-personalized-nutrition).
 *
 *  Everything in this module is a GENERAL SUGGESTION for a healthy adult.
 *  It is never a medical assessment, and it never replaces the published
 *  reference values in `nutrientReference.ts` — the general FDA Daily Values
 *  and the published DRI table stay independent of the energy profile.
 *
 *  Two rules shape the whole module:
 *   1. Unknown is null, never zero. A suggestion needs age, height, weight
 *      and activity; anything missing or out of range produces `null`, not
 *      a guess. Sex is the one exception: when it is not given (or "Prefer
 *      not to say") the energy uses the average of both published equations,
 *      so the person still gets a number.
 *   2. A share is only shown when the split is COMPLETE. A partial macro
 *      split is blank, because a third of a number is not a share. */

/** The activity levels the setup offers, in the design's order. */
export type ActivityLevel = "sedentary" | "light" | "moderate" | "very-active";

export const ACTIVITY_OPTIONS: { id: ActivityLevel; label: string }[] = [
  { id: "sedentary", get label() { return t("Mostly sitting"); } },
  { id: "light", get label() { return t("Lightly active"); } },
  { id: "moderate", get label() { return t("Moderately active"); } },
  { id: "very-active", get label() { return t("Very active"); } },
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
  msg("These estimates are general suggestions and are not intended for medical assessment.");

/* ── The weight goal ─────────────────────────────────────────────────────────
 * A goal is OPTIONAL: an absent goal means "maintain", and that keeps the
 * published maintenance estimate exactly as it was before goals existed.
 *
 * A goal moves the daily energy in one direction only:
 *   - cut   takes a deficit off the maintenance estimate,
 *   - gain  adds a surplus to it,
 *   - maintain leaves it alone.
 *
 * The size of the change scales the adjustment smoothly, and a cut never
 * falls under the published daily floor (1,200 kcal for women, 1,500 kcal
 * for men). The numbers below are general suggestions for a healthy adult,
 * never a medical assessment. */

/** What the person wants the weight to do. */
export type WeightGoal = "cut" | "maintain" | "gain" | "track-only";

export const WEIGHT_GOALS: ReadonlyArray<{ id: WeightGoal; label: string; hint: string }> = [
  { id: "cut", get label() { return t("Cut"); }, get hint() { return t("Lose weight · steady daily deficit"); } },
  { id: "maintain", get label() { return t("Maintain"); }, get hint() { return t("Keep your current weight"); } },
  { id: "gain", get label() { return t("Gain"); }, get hint() { return t("Build weight · lean daily surplus"); } },
  { id: "track-only", get label() { return t("Track only"); }, get hint() { return t("Log food and nutrients, no calorie or weight target."); } },
];

/** The signed target change, in kilograms. A cut is negative, a gain positive. */
export const GOAL_DELTA_MIN_KG = -90;
export const GOAL_DELTA_MAX_KG = 90;

/** The change the goal ruler starts on: 4.5 kg (about 10 lb). */
export const GOAL_DELTA_DEFAULT_KG = 4.5;

/** Goal pace (Alma-inspired calorie orb) constants. */
export const GOAL_PACE_MIN_KG = 0.15;
export const GOAL_PACE_MAX_KG = 1.0;
export const GOAL_PACE_STEP_KG = 0.05;
export const GOAL_PACE_DEFAULT_CUT_KG = 0.45;
export const GOAL_PACE_DEFAULT_GAIN_KG = 0.25;
export type GoalPaceBand = "gentle" | "recommended" | "ambitious";

export function goalPaceBand(goal: "cut" | "gain", paceKgPerWeek: number): GoalPaceBand {
  if (goal === "cut") {
    if (paceKgPerWeek < 0.25) return "gentle";
    if (paceKgPerWeek <= 0.65) return "recommended";
    return "ambitious";
  }
  if (paceKgPerWeek < 0.15) return "gentle";
  if (paceKgPerWeek <= 0.4) return "recommended";
  return "ambitious";
}

export function estimateGoalTimeline(
  magnitudeKg: number,
  paceKgPerWeek: number,
  fromDate: Date = new Date(),
): { weeks: number; targetDate: Date; formattedDate: string } {
  const weeks = Math.max(1, Math.ceil(Math.abs(magnitudeKg) / Math.max(0.1, paceKgPerWeek)));
  const targetDate = new Date(fromDate.getTime());
  targetDate.setDate(targetDate.getDate() + weeks * 7);
  const formattedDate = formatDate(targetDate, { month: "short", day: "numeric", year: "numeric" });
  return { weeks, targetDate, formattedDate };
}

/** The size of the change the ruler offers: 1–50 lb, or 0.5–25 kg. */
export const GOAL_MIN_KG = 0.5;
export const GOAL_MAX_KG = 25;
export const GOAL_MIN_LB = 1;
export const GOAL_MAX_LB = 50;

/** The daily energy a cut takes off the maintenance estimate. */
export const CUT_DEFICIT_MIN_KCAL = 300;
export const CUT_DEFICIT_MAX_KCAL = 500;

/** The daily energy a gain adds to the maintenance estimate. */
export const GAIN_SURPLUS_MIN_KCAL = 250;
export const GAIN_SURPLUS_MAX_KCAL = 400;

/** The daily energy a cut never falls under, by the published sex table. */
export const CALORIE_FLOOR_FEMALE = 1200;
export const CALORIE_FLOOR_MALE = 1500;
/** When sex is unknown the floor is the average of the two (1,350 kcal), the
 *  same way the energy equation averages its two constants. */
export const CALORIE_FLOOR_UNKNOWN_SEX = (CALORIE_FLOOR_MALE + CALORIE_FLOOR_FEMALE) / 2;

/** The sex a person can give the energy equations: "female" or "male". Null
 *  means the person did not say (blank, or "Prefer not to say"). */
export type EnergySex = "female" | "male";

/** The macro split each goal uses, as a share of the suggested energy. */
export interface MacroSplit {
  protein: number;
  carbohydrates: number;
  totalFat: number;
}

export const MACRO_SPLITS: Record<WeightGoal, MacroSplit> = {
  /** The published general adult split — unchanged for anyone who keeps it. */
  maintain: { protein: 0.2, carbohydrates: 0.5, totalFat: 0.3 },
  /** Track-only omits calorie budgets; keeps neutral fallback split when referenced. */
  "track-only": { protein: 0.2, carbohydrates: 0.5, totalFat: 0.3 },
  /** A cut keeps the protein share up and trims the carbohydrate share. */
  cut: { protein: 0.25, carbohydrates: 0.45, totalFat: 0.3 },
  /** A gain leans on carbohydrate and trims the fat share. */
  gain: { protein: 0.25, carbohydrates: 0.5, totalFat: 0.25 },
};

/** Each macro keeps at least this share of the energy when the person sets
 *  their own split (onboarding reveal): 5% of the day. */
export const MACRO_SPLIT_MIN = 0.05;
/** What is left for one macro when the other two keep their 5%. */
export const MACRO_SPLIT_MAX = 0.9;

/** A person's own macro split, as shares of the energy (0–1, summing to 1),
 *  or null when it is absent or not a usable split. A usable split has every
 *  share inside 5–90% and adds up to 100% (±1%); it is then normalised to
 *  exactly 1. Stored on the profile as `macroSplit`, and read by
 *  `estimateNutritionTargets`, so every surface that shows macro targets
 *  (Today, My Goals, Mike) follows it. */
export function customMacroSplit(value: unknown): MacroSplit | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const protein = v.protein;
  const carbohydrates = v.carbohydrates;
  const totalFat = v.totalFat;
  if (typeof protein !== "number" || typeof carbohydrates !== "number" || typeof totalFat !== "number") return null;
  const parts = [protein, carbohydrates, totalFat];
  if (!parts.every((part) => Number.isFinite(part) && part >= MACRO_SPLIT_MIN - 1e-9 && part <= MACRO_SPLIT_MAX + 1e-9)) return null;
  const sum = protein + carbohydrates + totalFat;
  if (Math.abs(sum - 1) > 0.01) return null;
  return { protein: protein / sum, carbohydrates: carbohydrates / sum, totalFat: totalFat / sum };
}

/** Macro targets in whole grams. */
export interface MacroGrams {
  protein: number;
  carbohydrates: number;
  totalFat: number;
}

/** The fewest and most whole grams a macro may take of an energy (5% to 90% of it). */
export function macroGramRange(key: keyof MacroSplit, energy: number): { min: number; max: number } {
  const perGram = key === "totalFat" ? 9 : 4;
  return {
    min: Math.ceil((MACRO_SPLIT_MIN * energy) / perGram - 1e-9),
    max: Math.floor((MACRO_SPLIT_MAX * energy) / perGram + 1e-9),
  };
}

/** Every fat target that leaves an energy the other two can fill exactly.
 *  Protein and carbs count 4 kcal a gram and fat 9, so what fat leaves over is
 *  a multiple of 4 only when the fat grams and the energy leave the same
 *  remainder by 4: one value in four. */
function fatSteps(energy: number): number[] {
  const { min, max } = macroGramRange("totalFat", energy);
  const steps: number[] = [];
  for (let fat = min; fat <= max; fat += 1) if ((energy - fat) % 4 === 0) steps.push(fat);
  return steps;
}

/** Whole grams for a split of a whole number of kcal that add back up to it
 *  EXACTLY: 4 × protein + 4 × carbs + 9 × fat = energy, always.
 *
 *  Rounding each macro on its own leaves the sum a few kcal off (2,000 kcal at
 *  20/50/30 read 100 / 250 / 67 g = 2,003 kcal). Here fat takes the nearest
 *  amount that can work (at most 2 g away), protein keeps its own rounding and
 *  carbs take the rest: 100 / 247 / 68 g. Every macro stays at 5% or more.
 *
 *  `keep` pins one macro to an exact number of grams (the one being edited);
 *  the other two then share the rest in the proportion the split gives them. */
export function macroGrams(
  energy: number,
  split: MacroSplit,
  keep?: { key: keyof MacroSplit; grams: number },
): MacroGrams {
  const proteinRange = macroGramRange("protein", energy);
  const carbRange = macroGramRange("carbohydrates", energy);
  const steps = fatSteps(energy);
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  // Settle to a thousandth of a gram first, so a split read back from storage lands on the same side of a tie.
  const settle = (value: number) => round(value, 3);
  const nearestFat = (wanted: number, allowed: number[]) => {
    const ideal = settle(wanted);
    return allowed.reduce((best, fat) => (Math.abs(fat - ideal) < Math.abs(best - ideal) ? fat : best), allowed[0]);
  };

  if (keep && keep.key !== "totalFat") {
    // Protein or carbs held where it was put: fat and the other one share the rest.
    const other = keep.key === "protein" ? "carbohydrates" : "protein";
    const range = macroGramRange(keep.key, energy);
    let held = clamp(Math.round(keep.grams), range.min, range.max);
    const otherMin = macroGramRange(other, energy).min;
    let allowed: number[] = [];
    // The rest must still leave room for the other two; at the very top of the range that takes a gram or two back.
    for (; held >= range.min; held -= 1) {
      allowed = steps.filter((fat) => (energy - 9 * fat) / 4 - held >= otherMin);
      if (allowed.length) break;
    }
    const share = split.totalFat / (split.totalFat + split[other]);
    const totalFat = nearestFat(((energy - 4 * held) * share) / 9, allowed);
    const rest = (energy - 9 * totalFat) / 4 - held;
    return keep.key === "protein"
      ? { protein: held, carbohydrates: rest, totalFat }
      : { protein: rest, carbohydrates: held, totalFat };
  }

  const roomy = steps.filter((fat) => (energy - 9 * fat) / 4 >= proteinRange.min + carbRange.min);
  const totalFat = nearestFat(keep ? keep.grams : (energy * split.totalFat) / 9, roomy);
  const rest = (energy - 9 * totalFat) / 4;
  const wanted = keep ? (rest * split.protein) / (split.protein + split.carbohydrates) : (energy * split.protein) / 4;
  const protein = clamp(Math.round(settle(wanted)), proteinRange.min, rest - carbRange.min);
  return { protein, carbohydrates: rest - protein, totalFat };
}

/** The shares of the energy whole grams come to. */
export function sharesOfGrams(grams: MacroGrams, energy: number): MacroSplit {
  return {
    protein: (grams.protein * 4) / energy,
    carbohydrates: (grams.carbohydrates * 4) / energy,
    totalFat: (grams.totalFat * 9) / energy,
  };
}

/** Clamp a signed goal change into the supported range. */
export function clampGoalDeltaKg(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.min(GOAL_DELTA_MAX_KG, Math.max(GOAL_DELTA_MIN_KG, value));
  return round(clamped, 2);
}

/** The signed change a goal and a size of change add up to. */
export function goalDeltaKg(goal: WeightGoal, magnitudeKg: number): number {
  const magnitude = Math.abs(magnitudeKg);
  if (goal === "cut") return -clampGoalDeltaKg(magnitude);
  if (goal === "gain") return clampGoalDeltaKg(magnitude);
  return 0;
}

/** The daily energy floor a cut may not go under. Unknown sex gets the midpoint. */
export function calorieFloorFor(sex?: EnergySex | null): number {
  if (sex === "male") return CALORIE_FLOOR_MALE;
  if (sex === "female") return CALORIE_FLOOR_FEMALE;
  return CALORIE_FLOOR_UNKNOWN_SEX;
}

/** Smoothstep: a continuous, monotonic ease between 0 and 1. */
function smoothstep(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return clamped * clamped * (3 - 2 * clamped);
}

/** The daily energy a goal moves, scaled smoothly by the size of the change.
 *
 *  The scale is anchored on the default change (4.5 kg): that size sits in
 *  the middle of the range (a 400 kcal deficit, a 325 kcal surplus), twice
 *  that size reaches the strongest adjustment, and anything smaller eases
 *  down to the gentlest one. The result is always inside the published
 *  bounds, and it never jumps: a slightly bigger change always asks for a
 *  slightly bigger adjustment. */
export function goalAdjustmentKcal(goal: WeightGoal, deltaKg: number): number {
  if (goal === "maintain") return 0;
  const magnitude = Math.abs(deltaKg);
  const eased = smoothstep(magnitude / (GOAL_DELTA_DEFAULT_KG * 2));
  if (goal === "cut") {
    const deficit = CUT_DEFICIT_MIN_KCAL + (CUT_DEFICIT_MAX_KCAL - CUT_DEFICIT_MIN_KCAL) * eased;
    return round(deficit, 5);
  }
  const surplus = GAIN_SURPLUS_MIN_KCAL + (GAIN_SURPLUS_MAX_KCAL - GAIN_SURPLUS_MIN_KCAL) * eased;
  return round(surplus, 5);
}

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

/* ── The calorie goal: automatic or manual ───────────────────────────────────
 * ONE canonical preference decides where the daily calories come from:
 *   - "auto"   (the default, and what every older profile means) uses the
 *              activity-adjusted estimate above, so it keeps following the
 *              goal, the weight and later activity updates;
 *   - "manual" is a whole number of kcal the person typed themselves. It is
 *              THEIR number, not a calculated recommendation: it does not
 *              need any body measurement and it never moves on its own.
 * Track-only has no calorie target in either mode. */
export type CalorieMode = "auto" | "manual";

export const CALORIE_MODES: ReadonlyArray<{ id: CalorieMode; label: string; hint: string }> = [
  { id: "auto", get label() { return t("Automatic"); }, get hint() { return t("Mike estimates it from your details and activity"); } },
  { id: "manual", get label() { return t("Manual"); }, get hint() { return t("Set your own daily calories"); } },
];

export const MANUAL_CALORIES_MIN = 800;
export const MANUAL_CALORIES_MAX = 6000;
export const MANUAL_CALORIES_MESSAGE = `Daily calories must be a whole number between ${MANUAL_CALORIES_MIN} and ${MANUAL_CALORIES_MAX}.`;

/** MANUAL_CALORIES_MESSAGE in the app language (the constant stays the English source). */
export function manualCaloriesMessage(): string {
  return t("Daily calories must be a whole number between {min} and {max}.", { min: MANUAL_CALORIES_MIN, max: MANUAL_CALORIES_MAX });
}

/** Validate a typed manual calorie goal. Returns the whole number, or null
 *  when it is blank, fractional, not a number or out of range. */
export function parseManualCalories(value: unknown): number | null {
  let parsed: number;
  if (typeof value === "number") parsed = value;
  else if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    parsed = Number(trimmed);
  } else return null;
  if (!Number.isInteger(parsed) || parsed < MANUAL_CALORIES_MIN || parsed > MANUAL_CALORIES_MAX) return null;
  return parsed;
}

/** The manual daily calories a profile asks for, or null when the person is
 *  on automatic (or the stored value is unusable, or they are track-only). */
export function manualCalorieGoal(profile: {
  goal?: WeightGoal;
  calorieMode?: CalorieMode;
  manualCalories?: number;
} | null | undefined): number | null {
  if (!profile || profile.goal === "track-only" || profile.calorieMode !== "manual") return null;
  return parseManualCalories(profile.manualCalories);
}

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
 *  an honest suggestion.
 *
 *  A profile with no goal (or the "maintain" goal) gets the published
 *  maintenance estimate and the 20/50/30 split, exactly as before goals
 *  existed. A "cut" or a "gain" moves the energy by the adjustment its size
 *  of change asks for, and a cut never drops under the daily floor. */
export interface NutritionTargets {
  /** Suggested maintenance energy in kcal, rounded to the nearest 50. */
  energy: number;
  /** Suggested whole grams of protein (20% of energy at 4 kcal/g). With carbs
   *  and fat it adds up to `energy` exactly: see `macroGrams`. */
  protein: number;
  /** Suggested grams of carbohydrate (50% of energy at 4 kcal/g). */
  carbohydrates: number;
  /** Suggested grams of total fat (30% of energy at 9 kcal/g). */
  totalFat: number;
  /** True when `energy` is the person's own manual calorie goal rather than
   *  a calculated estimate. Surfaces use it to avoid calling it a suggestion. */
  manual?: true;
}

/** Optional Coach protein floor input (docs/coach-mode/SPEC.md §6.1). This is
 *  an input to `estimateNutritionTargets`, never a second target path: the
 *  floor raises the protein of the goal's own split, takes the same energy off
 *  the carbs so calories and macros still agree, and applies only while Coach
 *  is enabled (Premium plus the Coach switch, decided by the caller). A split
 *  the person set themselves is theirs and is never changed. Absent, disabled,
 *  or an unusable weight leaves the targets exactly as they were. */
export interface CoachProteinFloorInput {
  coachEnabled: boolean;
  /** Body weight in kilograms for the floor; falls back to the profile weight. */
  weightKg?: number;
}

/** Coach protein floor in g per kg body weight per day (spec §6.1). Mirrors
 *  `COACH_PROTEIN_FLOOR_G_PER_KG` in `src/lib/coach/rules.ts`; keep in sync. */
export const COACH_PROTEIN_FLOOR_G_PER_KG = 1.6;

/** The split a profile gets when the person has not set one: the goal's own,
 *  with the Coach protein floor in it while Coach is on. */
export function defaultMacroShares(
  profile: NutritionProfile,
  energy: number,
  coach?: CoachProteinFloorInput | null,
): MacroSplit {
  const own = MACRO_SPLITS[profile.goal ?? "maintain"] ?? MACRO_SPLITS.maintain;
  if (!coach?.coachEnabled) return own;
  const weightKg = coach.weightKg ?? profile.weightKg;
  if (typeof weightKg !== "number" || !Number.isFinite(weightKg)) return own;
  if (weightKg < WEIGHT_MIN_KG || weightKg > WEIGHT_MAX_KG) return own;
  const floor = (Math.ceil(COACH_PROTEIN_FLOOR_G_PER_KG * weightKg - 1e-9) * 4) / energy;
  if (floor <= own.protein) return own;
  // Carbs give way, but keep their 5%.
  const protein = Math.min(floor, 1 - own.totalFat - MACRO_SPLIT_MIN);
  return { protein, carbohydrates: 1 - own.totalFat - protein, totalFat: own.totalFat };
}

/** The split in charge: the person's own when they set a usable one, else the default. */
export function effectiveMacroShares(
  profile: NutritionProfile,
  energy: number,
  coach?: CoachProteinFloorInput | null,
): MacroSplit {
  return customMacroSplit(profile.macroSplit) ?? defaultMacroShares(profile, energy, coach);
}

/** The sex constant of Mifflin–St Jeor: +5 for men, −161 for women. */
export const MIFFLIN_SEX_OFFSET = { male: 5, female: -161 } as const;

/** When sex is unknown (or "Prefer not to say") the constant is the average of
 *  the two equations: (5 + −161) / 2 = −78 kcal. */
export const MIFFLIN_UNKNOWN_SEX_OFFSET = (MIFFLIN_SEX_OFFSET.male + MIFFLIN_SEX_OFFSET.female) / 2;

/** The Mifflin–St Jeor resting estimate, before the activity multiplier. */
export function basalEnergy(profile: {
  age: number;
  heightCm: number;
  weightKg: number;
  sex?: EnergySex | null;
}): number {
  const { age, heightCm, weightKg, sex } = profile;
  const sexOffset = sex === "male"
    ? MIFFLIN_SEX_OFFSET.male
    : sex === "female"
      ? MIFFLIN_SEX_OFFSET.female
      : MIFFLIN_UNKNOWN_SEX_OFFSET;
  return 10 * weightKg + 6.25 * heightCm - 5 * age + sexOffset;
}

/** The sex the energy equations use. "female" and "male" are themselves; a
 *  blank value, or no answer ("Prefer not to say" is stored as absent), is
 *  null, which means the average of both equations. Anything else is not a
 *  usable profile, so it is undefined. */
function energySexFor(value: unknown): EnergySex | null | undefined {
  if (value === "female" || value === "male") return value;
  if (value == null || value === "") return null;
  return undefined;
}

/** The maintenance suggestion for a profile, or null.
 *
 *  Age, height, weight and activity are required: an exact adult age, a
 *  height, a weight and an activity level. Sex is optional: when it is not
 *  given, the equation uses the average of the published male and female
 *  constants (see `MIFFLIN_UNKNOWN_SEX_OFFSET`). The result is only
 *  returned when every input is inside its bounds and every derived number
 *  is positive and finite — otherwise the honest answer is "no suggestion". */
export function estimateNutritionTargets(
  profile: NutritionProfile,
  coach?: CoachProteinFloorInput | null,
): NutritionTargets | null {
  if (profile.goal === "track-only") return null;

  // A manual calorie goal is the person's own number: it needs none of the
  // body measurements, is stored exactly (never rounded to 50) and ignores
  // activity. Only the macro split policy of the chosen goal still applies.
  const manual = manualCalorieGoal(profile);
  if (manual != null) {
    return {
      energy: manual,
      ...macroGrams(manual, effectiveMacroShares(profile, manual, coach)),
      manual: true,
    };
  }
  const { age, heightCm, weightKg, activity } = profile;
  const sex = energySexFor(profile.sex);

  if (typeof age !== "number" || !Number.isInteger(age) || age < AGE_MIN || age > AGE_MAX) return null;
  if (typeof heightCm !== "number" || !Number.isFinite(heightCm) || heightCm < HEIGHT_MIN_CM || heightCm > HEIGHT_MAX_CM) {
    return null;
  }
  if (typeof weightKg !== "number" || !Number.isFinite(weightKg) || weightKg < WEIGHT_MIN_KG || weightKg > WEIGHT_MAX_KG) {
    return null;
  }
  if (!activity || !ACTIVITY_OPTIONS.some((option) => option.id === activity)) return null;
  // Unknown sex is fine (null); only a value that is neither male, female nor blank is refused.
  if (sex === undefined) return null;

  const basal = basalEnergy({ age, heightCm, weightKg, sex });
  if (!Number.isFinite(basal) || basal <= 0) return null;

  const maintenance = Math.round((basal * ACTIVITY_MULTIPLIERS[activity]) / 50) * 50;
  if (!Number.isFinite(maintenance) || maintenance <= 0) return null;

  // The goal moves the maintenance estimate in one direction only. Without
  // a goal the published estimate stays exactly as it was.
  const goal: WeightGoal = profile.goal ?? "maintain";

  let energy = maintenance;
  if (goal !== "maintain" && profile.goalPaceKgPerWeek != null) {
    const pace = Math.min(
      GOAL_PACE_MAX_KG,
      Math.max(
        GOAL_PACE_MIN_KG,
        Number.isFinite(profile.goalPaceKgPerWeek)
          ? profile.goalPaceKgPerWeek
          : goal === "cut"
            ? GOAL_PACE_DEFAULT_CUT_KG
            : GOAL_PACE_DEFAULT_GAIN_KG,
      ),
    );
    const paceKcalDelta = Math.round((pace * 7700) / 7);
    if (goal === "cut") {
      energy = Math.max(Math.round((maintenance - paceKcalDelta) / 50) * 50, calorieFloorFor(sex));
    } else if (goal === "gain") {
      energy = Math.round((maintenance + Math.min(600, Math.max(150, paceKcalDelta))) / 50) * 50;
    }
  } else {
    const adjustment = goalAdjustmentKcal(goal, profile.goalDeltaKg ?? GOAL_DELTA_DEFAULT_KG);
    if (goal === "cut") {
      const cut = Math.round((maintenance - adjustment) / 50) * 50;
      energy = Math.max(cut, calorieFloorFor(sex));
    } else if (goal === "gain") {
      energy = Math.round((maintenance + adjustment) / 50) * 50;
    }
  }
  if (!Number.isFinite(energy) || energy <= 0) return null;

  // The general adult split: 20% protein, 50% carbohydrate, 30% fat. These
  // percentages sit inside the adult Acceptable Macronutrient Distribution
  // Ranges. The grams are whole and add up to the energy exactly.
  return { energy, ...macroGrams(energy, effectiveMacroShares(profile, energy, coach)) };
}

/** The FDA nutrition-label reference energy: a POPULATION reference, not a
 *  personal goal. Shown only when no personalized estimate can be made. */
export const GENERAL_REFERENCE_KCAL = 2000;

/** What each activity level recommends for this profile, in kcal per day.
 *
 *  Every number comes from `estimateNutritionTargets` itself — the same goal,
 *  pace, floors and rounding — with only the activity level swapped, so this
 *  is never a second formula. A manual calorie goal is ignored: the
 *  recommendation is what the estimate would say, not the person's own
 *  number. Null when the profile cannot produce an honest estimate (age,
 *  height or weight missing or out of range, unusable sex) or the goal is
 *  track-only. These are general suggestions, never a medical assessment,
 *  and a cut never falls under the published floors. */
export function recommendedCaloriesByActivity(
  profile: NutritionProfile,
): Record<ActivityLevel, number> | null {
  if (profile.goal === "track-only") return null;
  // Drop the manual goal and the stored activity: the recommendation is the
  // automatic estimate for each level, whatever the person typed themselves.
  const base: NutritionProfile = { ...profile };
  delete base.calorieMode;
  delete base.manualCalories;
  const recommended = {} as Record<ActivityLevel, number>;
  for (const option of ACTIVITY_OPTIONS) {
    const targets = estimateNutritionTargets({ ...base, activity: option.id });
    if (!targets) return null;
    recommended[option.id] = targets.energy;
  }
  return recommended;
}

/** Where an energy figure came from: a personalized estimate, the person's
 *  own manual goal, the general population reference, or nowhere (track-only). */
export type EnergyBasis = "personalized" | "manual" | "reference" | "none";

/** The one authoritative answer to "what energy applies to this person?" */
export interface EnergyTargetResolution {
  basis: EnergyBasis;
  energy: number | null;
  targets: NutritionTargets | null;
}

/** Resolve the energy target for a profile, optionally using an effective
 *  activity (e.g. derived from Apple Health) in place of the stored one.
 *
 *  No input is ever invented: a track-only profile has no target, and a
 *  profile missing any of the five inputs falls back to the published
 *  2,000 kcal population reference rather than a guessed estimate. */
export function resolveEnergyTarget(
  profile: NutritionProfile,
  effectiveActivity?: ActivityLevel | null,
  coach?: CoachProteinFloorInput | null,
): EnergyTargetResolution {
  if (profile.goal === "track-only") return { basis: "none", energy: null, targets: null };
  if (manualCalorieGoal(profile) != null) {
    const manualTargets = estimateNutritionTargets(profile, coach);
    if (manualTargets) return { basis: "manual", energy: manualTargets.energy, targets: manualTargets };
  }
  const activity = effectiveActivity ?? profile.activity;
  const targets = estimateNutritionTargets({ ...profile, activity }, coach);
  if (targets) return { basis: "personalized", energy: targets.energy, targets };
  return { basis: "reference", energy: GENERAL_REFERENCE_KCAL, targets: null };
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
    errors.push({ field: "age", message: t("Age must be a whole number of years between {min} and {max}.", { min: AGE_MIN, max: AGE_MAX }) });
  }

  const height = parseField(values?.heightCm);
  if (height.kind === "invalid" || (height.kind === "number" && (height.value < HEIGHT_MIN_CM || height.value > HEIGHT_MAX_CM))) {
    errors.push({ field: "heightCm", message: t("Height must be between {min} and {max} cm.", { min: HEIGHT_MIN_CM, max: HEIGHT_MAX_CM }) });
  }

  const weight = parseField(values?.weightKg);
  if (weight.kind === "invalid" || (weight.kind === "number" && (weight.value < WEIGHT_MIN_KG || weight.value > WEIGHT_MAX_KG))) {
    errors.push({ field: "weightKg", message: t("Weight must be between {min} and {max} kg.", { min: WEIGHT_MIN_KG, max: WEIGHT_MAX_KG }) });
  }

  return { valid: errors.length === 0, errors };
}
