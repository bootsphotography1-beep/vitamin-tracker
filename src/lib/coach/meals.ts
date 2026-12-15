/** Coach mode · nutrition-first check, protein floor helpers and meal
 *  suggestion ranking (docs/coach-mode/SPEC.md §§5.5, 6.1, 6.5).
 *
 *  Local and pure: same input, same output. No model, network, analytics or
 *  storage access, and nothing here writes to the diary — suggestions are
 *  computed when Today renders and only ever added by the person's own tap
 *  through normal search. Targets are supplied by the caller:
 *  `estimateNutritionTargets` stays the single target path, with the Coach
 *  protein floor as its optional final input (§6.1). Reasons mention
 *  targets and training only, never a health outcome. */

import {
  COACH_PROTEIN_FLOOR_G_PER_KG,
  MEAL_SUGGESTION_RULES,
  NUTRITION_CHECK,
  type SuggestCoachMeals,
  type CoachMealCandidate,
} from "./rules";
import type {
  CoachMealInput,
  CoachMealSlot,
  CoachMealSuggestion,
  CoachSuggestionReason,
} from "./types";

/* ── Protein floor (§6.1) ───────────────────────────────────────────────────
 * Display/check helpers for the same floor `estimateNutritionTargets`
 * applies when its optional Coach input is enabled. The canonical target
 * path remains that function; do not use these as a second target source. */

/** Mirror of the profile weight bounds in `nutritionTargets.ts`. */
const COACH_WEIGHT_MIN_KG = 25;
const COACH_WEIGHT_MAX_KG = 350;

/** The Coach protein floor in grams for a body weight, or null when the
 *  weight is missing or outside the supported profile range. */
export function coachProteinFloorG(weightKg: number | null | undefined): number | null {
  if (typeof weightKg !== "number" || !Number.isFinite(weightKg)) return null;
  if (weightKg < COACH_WEIGHT_MIN_KG || weightKg > COACH_WEIGHT_MAX_KG) return null;
  return Math.round(COACH_PROTEIN_FLOOR_G_PER_KG * weightKg * 10) / 10;
}

/** Raise a protein figure to the Coach floor when Coach is on. Disabled, or
 *  an unusable weight, leaves the figure unchanged. */
export function applyCoachProteinFloorG(
  currentProteinG: number,
  weightKg: number | null | undefined,
  coachEnabled: boolean,
): number {
  if (!coachEnabled || !Number.isFinite(currentProteinG)) return currentProteinG;
  const floor = coachProteinFloorG(weightKg);
  return floor == null ? currentProteinG : Math.max(currentProteinG, floor);
}

/* ── Nutrition-first check (§5.5) ───────────────────────────────────────────
 * Before Coach calls a stall, it reads the last 7 days of the diary on the
 * device. Days are passed in chronological order; only the last
 * `NUTRITION_CHECK.windowDays` entries are read. A day counts only when it
 * has logged food and both totals are known — no data is never assumed to
 * be a short day. Both leads can fire; protein leads, the reset is still
 * offered by the caller either way. */

/** One diary day's totals, as computed by the caller from the local diary. */
export interface CoachDayNutrition {
  date: string;
  kcal: number | null;
  proteinG: number | null;
  /** Logged entries that day; 0 means no diary data for the day. */
  foodCount: number;
}

export type NutritionFirstStatus = "no-data" | "clear" | "protein-first" | "energy-first";

export interface NutritionFirstCheck {
  status: NutritionFirstStatus;
  /** Days in the window with logged food and known totals. */
  daysWithData: number;
  proteinShortDays: number;
  energyShortDays: number;
  /** Protein was under target on enough days to lead with the protein line. */
  leadWithProtein: boolean;
  /** Energy ran under the short share on enough days for the food-first line. */
  leadWithEnergy: boolean;
  /** Params for COACH_COPY["protein-nudge"] when `leadWithProtein`, else null. */
  proteinNudge: { days: number; grams: number } | null;
}

/** Food-first line for the energy lead (spec §5.5, verbatim). */
export const COACH_ENERGY_FIRST_LINE =
  "Hard to add weight on very little food. Your calories ran well under target most of this week.";

export function runNutritionFirstCheck(
  days: readonly CoachDayNutrition[],
  targets: { kcal: number; proteinG: number },
): NutritionFirstCheck {
  const targetsValid =
    Number.isFinite(targets?.kcal) && targets.kcal > 0 &&
    Number.isFinite(targets?.proteinG) && targets.proteinG > 0;
  const window = (Array.isArray(days) ? days : []).slice(-NUTRITION_CHECK.windowDays);
  const counted = window.filter(
    (d) =>
      d != null &&
      Number.isFinite(d.foodCount) && d.foodCount > 0 &&
      typeof d.kcal === "number" && Number.isFinite(d.kcal) && d.kcal >= 0 &&
      typeof d.proteinG === "number" && Number.isFinite(d.proteinG) && d.proteinG >= 0,
  );

  let proteinShortDays = 0;
  let energyShortDays = 0;
  if (targetsValid) {
    const energyThreshold = targets.kcal * NUTRITION_CHECK.energyShortShare;
    for (const d of counted) {
      if ((d.proteinG as number) < targets.proteinG) proteinShortDays += 1;
      if ((d.kcal as number) < energyThreshold) energyShortDays += 1;
    }
  }

  const leadWithProtein = targetsValid && proteinShortDays >= NUTRITION_CHECK.proteinShortDays;
  const leadWithEnergy = targetsValid && energyShortDays >= NUTRITION_CHECK.energyShortDays;
  const status: NutritionFirstStatus = !targetsValid || counted.length === 0
    ? "no-data"
    : leadWithProtein
      ? "protein-first"
      : leadWithEnergy
        ? "energy-first"
        : "clear";

  return {
    status,
    daysWithData: counted.length,
    proteinShortDays,
    energyShortDays,
    leadWithProtein,
    leadWithEnergy,
    proteinNudge: leadWithProtein
      ? { days: proteinShortDays, grams: Math.round(targets.proteinG) }
      : null,
  };
}

/* ── Meal suggestions (§6.5) ────────────────────────────────────────────────
 * Deterministic ranking over caller-filtered catalogue candidates (meal
 * roles, diet pattern and exclusions already applied by the caller — see
 * `CoachMealCandidate` in rules.ts). At most one suggestion per meal and
 * three per day; never a food over the remaining energy, never one that
 * fails verification, never a dismissal from the last 7 days. On a rest
 * day a suggestion appears only when at least
 * `MEAL_SUGGESTION_RULES.restDayProteinBehindG` of protein remains. */

const MEAL_ORDER: readonly CoachMealSlot[] = ["breakfast", "lunch", "dinner", "snacks"];
const MEAL_INDEX: Record<string, number> = Object.fromEntries(MEAL_ORDER.map((m, i) => [m, i]));

/** YYYY-MM-DD → whole days since the epoch (UTC midnight), or null. */
function dayNumber(date: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof date === "string" ? date.trim() : "");
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const parsed = new Date(ms);
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
    return null;
  }
  return ms / 86_400_000;
}

function isDismissedRecently(foodId: string, forDay: number, dismissed: CoachMealInput["dismissed"]): boolean {
  return dismissed.some((d) => {
    if (d == null || d.foodId !== foodId) return false;
    const when = dayNumber(d.date);
    return when != null && forDay - when < MEAL_SUGGESTION_RULES.dismissDays;
  });
}

interface ScoredCandidate {
  candidate: CoachMealCandidate;
  meal: CoachMealSlot;
  score: number;
  reason: CoachSuggestionReason;
}

export const suggestCoachMeals: SuggestCoachMeals = (input, catalogue) => {
  if (input == null || typeof input !== "object") return [];
  const { nutrition, targets, eaten } = input;
  if (!nutrition?.coachEnabled) return [];
  if (!Array.isArray(input.loggedMeals) || input.loggedMeals.length === 0) return [];
  const forDay = dayNumber(input.forDate);
  if (forDay == null) return [];

  const targetValues = [targets?.kcal, targets?.proteinG, targets?.carbsG, targets?.fatG];
  const eatenValues = [eaten?.kcal, eaten?.proteinG, eaten?.carbsG, eaten?.fatG];
  if (!targetValues.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0)) return [];
  if (!eatenValues.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0)) return [];
  if (!(targets.kcal > 0) || !(targets.proteinG > 0)) return [];

  const remainingKcal = targets.kcal - eaten.kcal;
  if (remainingKcal < MEAL_SUGGESTION_RULES.minRemainingKcal) return [];
  const remainingProtein = targets.proteinG - eaten.proteinG;
  const remainingCarbs = targets.carbsG - eaten.carbsG;
  if (!nutrition.trainingDay && remainingProtein < MEAL_SUGGESTION_RULES.restDayProteinBehindG) return [];
  if (remainingProtein <= 0 && remainingCarbs <= 0) return [];

  const recent = new Set(Array.isArray(input.recentFoodIds) ? input.recentFoodIds : []);
  const dismissed = Array.isArray(input.dismissed) ? input.dismissed : [];
  const postSessionMeal = nutrition.trainingDay ? input.postSessionMeal : null;

  const scored: ScoredCandidate[] = [];
  for (const candidate of catalogue ?? []) {
    if (candidate == null || typeof candidate.foodId !== "string" || !candidate.foodId.trim()) continue;
    if (typeof candidate.foodName !== "string" || !candidate.foodName.trim()) continue;
    if (typeof candidate.searchTerm !== "string" || !candidate.searchTerm.trim()) continue;
    const { kcal, proteinG, carbsG } = candidate;
    if (!Number.isFinite(kcal) || kcal <= 0) continue;
    if (!Number.isFinite(proteinG) || proteinG < 0) continue;
    if (!Number.isFinite(carbsG) || carbsG < 0) continue;
    if (kcal > remainingKcal) continue;
    if (proteinG <= 0 && carbsG <= 0) continue;
    if (remainingProtein <= 0 && !(carbsG > 0)) continue;
    if (remainingCarbs <= 0 && !(proteinG > 0)) continue;
    if (isDismissedRecently(candidate.foodId, forDay, dismissed)) continue;

    const meals = (Array.isArray(candidate.meals) ? candidate.meals : []).filter(
      (m): m is CoachMealSlot => typeof m === "string" && MEAL_INDEX[m] !== undefined,
    );
    if (meals.length === 0) continue;

    const proteinFit = remainingProtein > 0 ? Math.min(proteinG / remainingProtein, 1) : 0;
    const carbsFit = remainingCarbs > 0 ? Math.min(carbsG / remainingCarbs, 1) : 0;
    const proteinDensity = proteinG / kcal;
    const proteinOvershoot =
      remainingProtein > 0 && proteinG > remainingProtein
        ? ((proteinG - remainingProtein) / remainingProtein) * 20
        : 0;
    const carbsOvershoot =
      remainingCarbs > 0 && carbsG > remainingCarbs
        ? ((carbsG - remainingCarbs) / remainingCarbs) * 10
        : 0;
    const base =
      proteinFit * 100 +
      carbsFit * 30 +
      proteinDensity * (nutrition.proteinPriority ? 180 : 60) -
      proteinOvershoot -
      carbsOvershoot -
      (nutrition.proteinPriority ? (kcal / remainingKcal) * 15 : 0) +
      (recent.has(candidate.foodId) ? 15 : 0);

    for (const meal of new Set(meals)) {
      const score = base + (meal === postSessionMeal ? 20 : 0);
      const reason: CoachSuggestionReason =
        meal === postSessionMeal && remainingProtein > 0
          ? "training-day-protein"
          : remainingProtein > 0 && proteinG > 0
            ? "remaining-protein"
            : "remaining-carbs";
      scored.push({ candidate, meal, score, reason });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.candidate.proteinG !== a.candidate.proteinG) return b.candidate.proteinG - a.candidate.proteinG;
    if (a.candidate.kcal !== b.candidate.kcal) return a.candidate.kcal - b.candidate.kcal;
    if (a.candidate.foodId !== b.candidate.foodId) return a.candidate.foodId < b.candidate.foodId ? -1 : 1;
    return MEAL_INDEX[a.meal] - MEAL_INDEX[b.meal];
  });

  const takenMeals = new Set<CoachMealSlot>();
  const takenFoods = new Set<string>();
  const picked: ScoredCandidate[] = [];
  for (const entry of scored) {
    if (picked.length >= MEAL_SUGGESTION_RULES.maxPerDay) break;
    if (takenMeals.has(entry.meal) || takenFoods.has(entry.candidate.foodId)) continue;
    if (takenMeals.size >= MEAL_SUGGESTION_RULES.maxPerMeal * MEAL_ORDER.length) break;
    takenMeals.add(entry.meal);
    takenFoods.add(entry.candidate.foodId);
    picked.push(entry);
  }

  return picked
    .sort((a, b) => MEAL_INDEX[a.meal] - MEAL_INDEX[b.meal] || a.candidate.foodId.localeCompare(b.candidate.foodId))
    .map(({ candidate, meal, reason }): CoachMealSuggestion => ({
      id: `${input.forDate}:${meal}:${candidate.foodId}`,
      source: "mike-coach",
      forDate: input.forDate,
      meal,
      foodId: candidate.foodId,
      foodName: candidate.foodName,
      searchTerm: candidate.searchTerm,
      reason,
    }));
};
