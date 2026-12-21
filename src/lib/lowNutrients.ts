import { t } from "../i18n";
import type { Food } from "../data/foodTypes";
import { NUTRIENT_MAP, type NutrientId, type Unit } from "../data/nutrients";
import { addDays } from "./dates";
import { getNutrientReference, type NutritionProfile } from "./nutrientReference";
import { ageBandForAge, estimateNutritionTargets, type NutritionTargets } from "./nutritionTargets";
import { computeTotals, round, type DayTotals, type DiaryEntryLike } from "./nutrition";
import { isSupplementFoodId } from "./supplements/foods";

/**
 * The one 7-day "low nutrient" rule (docs/notifications/nutrient-push-proposal.md §2).
 *
 * Used for the Gaps sheet and the in-app vitamin check. Notifications
 * evaluate today's entries separately against the same reference tables.
 *
 *  - Look-back: the last 7 full days. Today is excluded; it can only cancel.
 *  - Logged day: food in at least 2 meal slots, at any amount (no calorie
 *    minimum, so a small-appetite day still counts).
 *  - Enough data: at least 4 logged days in the 7.
 *  - Counted day for a nutrient: a logged day on which every food reported it
 *    (`complete` in lib/nutrition.ts). A nutrient needs at least 3 counted days,
 *    otherwise it is skipped silently. Unknown is never low.
 *  - Low: average over counted days under 65% of target AND under 75% on at
 *    least 3 counted days (on all of them when there are exactly 3).
 *  - Targets: the active reference table (DRI when age and sex are set,
 *    otherwise the FDA Daily Value). Without age and sex, iron, potassium and
 *    calcium are skipped because their DVs overcall many adults.
 */

/** Look-back window: last 7 full days, excluding today. */
export const LOW_NUTRIENT_LOOKBACK_DAYS = 7;
/** Minimum logged days in the 7-day window before any nutrient can be called low. */
export const MIN_LOGGED_DAYS = 4;
/** A day is a logged day when food appears in at least 2 meal slots (any amount). */
export const MIN_MEAL_SLOTS_PER_LOGGED_DAY = 2;
/** Minimum complete-data days a nutrient needs to be evaluated (unknown is never low). */
export const MIN_COUNTED_DAYS = 3;
/** The counted-day average must be strictly under 65% of target. */
export const LOW_AVERAGE_PCT_THRESHOLD = 65;
/** Counted days strictly under 75% of target; today at or over 75% cancels. */
export const LOW_DAY_PCT_THRESHOLD = 75;

/** Original nutrients used by the weekly Gaps sheet and vitamin check. */
export const ALL_NUDGE_NUTRIENTS: readonly NutrientId[] = [
  "protein",
  "fiber",
  "vitaminD",
  "calcium",
  "potassium",
  "magnesium",
  "iron",
  "folateDfe",
  "vitaminB12",
  "vitaminC",
  "zinc",
  "vitaminA",
  "vitaminE",
  "vitaminK",
  "choline",
];

/** Daily alerts also support the diary's carbohydrate and fat goals.
 * Keep the weekly vitamin check's list and saved selections unchanged. */
export const DAILY_NUDGE_NUTRIENTS: readonly NutrientId[] = [...ALL_NUDGE_NUTRIENTS, "carbohydrates", "totalFat"];

export interface DailyDeficit {
  nutrientId: NutrientId;
  remaining: number;
  targetAmount: number;
  unit: Unit;
  pct: number;
}

export interface DailyNutrients {
  todayDate: string;
  deficits: DailyDeficit[];
}

/** A missing label or unresolved food is unknown, even if other foods
 * reported zero. Compare unrounded fractions across units, with ties in
 * the stable Settings order. All meal slots count, including archived ones. */
export function evaluateDailyNutrients(params: {
  diary: readonly (DiaryEntryLike & { id: string; date: string })[];
  todayDate: string;
  getFood: (id: string) => Food | undefined;
  profile: NutritionProfile;
  macroTargets: NutritionTargets;
}): DailyNutrients {
  const { diary, todayDate, getFood, profile, macroTargets } = params;
  const entries = diary.filter(entry => entry.date === todayDate && !entry.id.startsWith("demo-"));
  const deficits: DailyDeficit[] = [];
  if (!entries.length) return { todayDate, deficits };

  const { totals } = computeTotals(entries, getFood);
  for (const nutrientId of DAILY_NUDGE_NUTRIENTS) {
    const { complete, sum, unit } = totals[nutrientId];
    if (!complete || sum == null || !Number.isFinite(sum) || sum < 0) continue;
    const macro = nutrientId === "protein" || nutrientId === "carbohydrates" || nutrientId === "totalFat";
    if (macro && profile.goal === "track-only") continue;
    const target = macro ? macroTargets[nutrientId] : resolveLowNutrientTarget(nutrientId, { profile })?.value;
    if (target == null || !Number.isFinite(target) || target <= 0) continue;
    const remaining = round(target - sum, 2);
    if (remaining <= 0) continue;
    deficits.push({ nutrientId, remaining, targetAmount: target, unit, pct: 100 * sum / target });
  }
  deficits.sort((a, b) => a.pct - b.pct);
  return { todayDate, deficits };
}

/** Skipped unless age and sex are set (their DVs sit well above many adults' DRI). */
export const AGE_SEX_REQUIRED_NUTRIENTS: ReadonlySet<NutrientId> = new Set<NutrientId>([
  "iron",
  "potassium",
  "calcium",
]);

export interface NutrientTargetSpec {
  value: number;
  label: string;
}

export interface LowNutrientTargetsInput {
  /** The local nutrition profile (age, sex, reference mode, goal). */
  profile?: NutritionProfile;
  /** Personalized protein target in grams, when the caller already resolved it.
   *  Absent: estimated from the profile like Today's target bar, else the FDA DV. */
  proteinGrams?: number | null;
}

export interface LowNutrientItem {
  nutrientId: NutrientId;
  label: string;
  unit: Unit;
  /** Mean intake across counted days in the 7-day window. */
  averageAmount: number;
  /** Active target value. */
  targetAmount: number;
  targetLabel: string;
  /** Unrounded mean percentage of target across counted days. */
  averagePct: number;
  /** Rounded percentage for display. */
  roundedPct: number;
  /** Counted days strictly under 75% of target. */
  daysUnder75: number;
  /** Logged days with complete food data for this nutrient. */
  countedDays: number;
  /** Today's known intake so far (a lower bound), or null when nothing reported it. */
  todayAmount: number | null;
  /** Today's known intake as a percentage of target, or null. */
  todayPct: number | null;
  /** True when today's known intake already reaches 75% of target. */
  caughtUpToday: boolean;
  /** True when the nutrient meets the 7-day low rule. */
  low: boolean;
}

export interface SevenDayLowNutrientsResult {
  /** Local YYYY-MM-DD key for "today" (excluded from the window). */
  todayDate: string;
  /** The 7 full local dates inspected, newest first (today-1 .. today-7). */
  windowDates: string[];
  /** Window dates that were logged days, newest first. */
  loggedDayKeys: string[];
  loggedDays: number;
  requiredLoggedDays: number;
  enoughLoggedDays: boolean;
  /** True when there were enough logged days and at least one nutrient had 3+ counted days. */
  hasSufficientData: boolean;
  /** Every nutrient with 3+ counted days, low or not, lowest average first. */
  evaluated: LowNutrientItem[];
  /** Nutrients that meet the low rule, lowest average first. */
  lowNutrients: LowNutrientItem[];
  /** Low nutrients that today has not already lifted to 75%. */
  activeLowNutrients: LowNutrientItem[];
}

function normalizeProfile(profile?: NutritionProfile): NutritionProfile {
  if (!profile) return {};
  if (profile.ageBand || profile.age == null) return profile;
  const derived = ageBandForAge(profile.age);
  return derived ? { ...profile, ageBand: derived } : profile;
}

/** Whether age and sex are set, so the DRI is the active reference table. */
export function hasDriAgeAndSex(profile?: NutritionProfile): boolean {
  const effective = normalizeProfile(profile);
  if (effective.referenceMode === "general") return false;
  return Boolean(effective.ageBand && (effective.sex === "female" || effective.sex === "male"));
}

/** The active target for `id`, or null when the nutrient must be skipped. */
export function resolveLowNutrientTarget(
  id: NutrientId,
  targets: LowNutrientTargetsInput = {},
): NutrientTargetSpec | null {
  const profile = normalizeProfile(targets.profile);
  const driActive = hasDriAgeAndSex(profile);

  if (AGE_SEX_REQUIRED_NUTRIENTS.has(id) && !driActive) return null;

  if (id === "protein") {
    const given = targets.proteinGrams;
    if (given != null && Number.isFinite(given) && given > 0) {
      return { value: given, label: t("Daily target") };
    }
    const estimated = estimateNutritionTargets(profile);
    if (estimated && Number.isFinite(estimated.protein) && estimated.protein > 0) {
      return { value: round(estimated.protein, 1), label: t("Daily target") };
    }
    const dv = NUTRIENT_MAP.protein.dailyValue;
    return dv != null && dv > 0 ? { value: dv, label: t("FDA Daily Value") } : null;
  }

  const ref = getNutrientReference(id, profile);
  if (driActive && ref.dri && ref.driComparable && ref.dri.value > 0) {
    return { value: ref.dri.value, label: t("NASEM {kind}", { kind: ref.dri.kind }) };
  }
  if (ref.fdaDailyValue != null && ref.dvComparable && ref.fdaDailyValue > 0) {
    return { value: ref.fdaDailyValue, label: t("FDA Daily Value") };
  }
  return null;
}

/** True when a day's rows make it a logged day: food in at least 2 meal slots, any amount. A logged supplement
 *  (stored under Snacks) is not food in a meal slot, so it never makes a day count as logged on its own. */
export function isLoggedDay(entries: readonly (Pick<DiaryEntryLike, "meal"> & { foodId?: string })[]): boolean {
  const slots = new Set<string>();
  for (const entry of entries) {
    if (isSupplementFoodId(entry.foodId)) continue;
    slots.add(entry.meal);
    if (slots.size >= MIN_MEAL_SLOTS_PER_LOGGED_DAY) return true;
  }
  return false;
}

/** The 7 full days before `todayDate`, newest first. */
export function lookbackDates(todayDate: string): string[] {
  return Array.from({ length: LOW_NUTRIENT_LOOKBACK_DAYS }, (_, index) => addDays(todayDate, -(index + 1)));
}

/** Logged days in the 7 full days before `todayDate`, newest first. */
export function loggedDaysInWindow(
  diary: readonly (Pick<DiaryEntryLike, "meal"> & { date: string; foodId?: string })[],
  todayDate: string,
): string[] {
  const windowDates = lookbackDates(todayDate);
  const byDate = new Map<string, (Pick<DiaryEntryLike, "meal"> & { foodId?: string })[]>();
  const windowSet = new Set(windowDates);
  for (const entry of diary) {
    if (!windowSet.has(entry.date)) continue;
    const list = byDate.get(entry.date);
    if (list) list.push(entry);
    else byDate.set(entry.date, [entry]);
  }
  return windowDates.filter((date) => isLoggedDay(byDate.get(date) ?? []));
}

/** Evaluate low nutrients over the last 7 full days (today excluded). */
export function evaluateSevenDayLowNutrients(params: {
  diary: readonly (DiaryEntryLike & { date: string })[];
  todayDate: string;
  getFood: (id: string) => Food | undefined;
  targets?: LowNutrientTargetsInput;
  nutrientIds?: readonly NutrientId[];
}): SevenDayLowNutrientsResult {
  const { diary, todayDate, getFood, targets = {}, nutrientIds = ALL_NUDGE_NUTRIENTS } = params;

  const windowDates = lookbackDates(todayDate);
  const windowSet = new Set(windowDates);
  const byDate = new Map<string, DiaryEntryLike[]>();
  for (const entry of diary) {
    if (entry.date !== todayDate && !windowSet.has(entry.date)) continue;
    const list = byDate.get(entry.date);
    if (list) list.push(entry);
    else byDate.set(entry.date, [entry]);
  }

  const loggedDayKeys = windowDates.filter((date) => isLoggedDay(byDate.get(date) ?? []));
  const loggedDays = loggedDayKeys.length;
  const base = { todayDate, windowDates, loggedDayKeys, loggedDays, requiredLoggedDays: MIN_LOGGED_DAYS };

  if (loggedDays < MIN_LOGGED_DAYS) {
    return { ...base, enoughLoggedDays: false, hasSufficientData: false, evaluated: [], lowNutrients: [], activeLowNutrients: [] };
  }

  const dayTotalsList: DayTotals[] = loggedDayKeys.map((date) => computeTotals(byDate.get(date)!, getFood));
  const todayEntries = byDate.get(todayDate);
  const todayTotals = todayEntries && todayEntries.length > 0 ? computeTotals(todayEntries, getFood) : null;

  let hasSufficientData = false;
  const evaluated: LowNutrientItem[] = [];

  for (const id of new Set(nutrientIds)) {
    const target = resolveLowNutrientTarget(id, targets);
    if (!target) continue;

    const amounts: number[] = [];
    let daysUnder75 = 0;
    for (const day of dayTotalsList) {
      const total = day.totals[id];
      if (!total || !total.complete || total.sum == null) continue;
      amounts.push(total.sum);
      if ((total.sum / target.value) * 100 < LOW_DAY_PCT_THRESHOLD) daysUnder75 += 1;
    }

    if (amounts.length < MIN_COUNTED_DAYS) continue;
    hasSufficientData = true;

    const avg = amounts.reduce((sum, v) => sum + v, 0) / amounts.length;
    const averagePct = (avg / target.value) * 100;
    const low = averagePct < LOW_AVERAGE_PCT_THRESHOLD && daysUnder75 >= MIN_COUNTED_DAYS;

    // Today can only cancel: a partial sum is a lower bound, so it is safe to use.
    const todayAmount = todayTotals?.totals[id]?.sum ?? null;
    const todayPct = todayAmount != null ? (todayAmount / target.value) * 100 : null;

    evaluated.push({
      nutrientId: id,
      label: NUTRIENT_MAP[id].label,
      unit: NUTRIENT_MAP[id].unit,
      averageAmount: round(avg, 1),
      targetAmount: round(target.value, 1),
      targetLabel: target.label,
      averagePct,
      roundedPct: Math.round(averagePct),
      daysUnder75,
      countedDays: amounts.length,
      todayAmount,
      todayPct,
      caughtUpToday: todayPct != null && todayPct >= LOW_DAY_PCT_THRESHOLD,
      low,
    });
  }

  const order = [...new Set(nutrientIds)];
  evaluated.sort((a, b) => a.averagePct - b.averagePct || order.indexOf(a.nutrientId) - order.indexOf(b.nutrientId));
  const lowNutrients = evaluated.filter((item) => item.low);

  return {
    ...base,
    enoughLoggedDays: true,
    hasSufficientData,
    evaluated,
    lowNutrients,
    activeLowNutrients: lowNutrients.filter((item) => !item.caughtUpToday),
  };
}
