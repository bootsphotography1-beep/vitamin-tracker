/** Day totals, meal coverage, targets and gaps: the app's own maths (nutrientReference, nutritionTargets, mealCoverage). */
import {
  ageBandForAge,
  cleanProfile,
  getNutrientReference,
  GENERAL_REFERENCE_KCAL,
  LIT_PERCENT,
  mealCoverage,
  NUTRIENT_MAP,
  resolveEnergyTarget,
  RING_NUTRIENT_ORDER,
  round,
  scaleFood,
  type NutrientId,
  type NutritionProfile,
} from "./app";

export type Per100 = Record<string, number | null | undefined>;
export interface Portion {
  per100: Per100;
  grams: number;
}

export type Totals = Partial<Record<NutrientId, { sum: number | null }>>;

/** Sum the known contributions of each portion per nutrient (unknown stays null, never 0), like the app's computeTotals. */
export function sumPortions(portions: Portion[]): Totals {
  const out: Totals = {};
  const scaled = portions.map((p) => scaleFood({ per100g: p.per100 as Record<string, number> }, p.grams));
  for (const id of Object.keys(NUTRIENT_MAP) as NutrientId[]) {
    const known = scaled.map((s) => s[id]).filter((v): v is number => v !== null);
    out[id] = { sum: known.length ? round(known.reduce((a, b) => a + b, 0), 2) : null };
  }
  return out;
}

export function macrosOf(totals: Totals) {
  const g = (id: NutrientId) => totals[id]?.sum ?? 0;
  return {
    kcal: Math.round(g("energy")),
    protein_g: round(g("protein"), 1),
    carbs_g: round(g("carbohydrates"), 1),
    fat_g: round(g("totalFat"), 1),
    fiber_g: round(g("fiber"), 1),
  };
}

/** The same for one food, where a nutrient nobody gave is null rather than 0. */
export function knownMacrosOf(totals: Totals) {
  const all = macrosOf(totals);
  const known = (id: NutrientId, v: number) => (totals[id]?.sum == null ? null : v);
  return {
    kcal: known("energy", all.kcal),
    protein_g: known("protein", all.protein_g),
    carbs_g: known("carbohydrates", all.carbs_g),
    fat_g: known("totalFat", all.fat_g),
    fiber_g: known("fiber", all.fiber_g),
  };
}

export interface MealCoverageResult {
  lit_count: number;
  of: number;
  threshold_percent: number;
  basis: "personal DRI where available, else FDA Daily Value" | "FDA Daily Value";
  top?: { nutrient: string; percent_of_day: number };
}

export function coverageOf(totals: Totals, profile: NutritionProfile | undefined): MealCoverageResult {
  const c = mealCoverage(totals as never, withAgeBand(profile));
  return {
    lit_count: c.lit,
    of: RING_NUTRIENT_ORDER.length,
    threshold_percent: LIT_PERCENT,
    basis: c.personal ? "personal DRI where available, else FDA Daily Value" : "FDA Daily Value",
    ...(c.top ? { top: { nutrient: c.top.label, percent_of_day: Math.round(c.top.percent) } } : {}),
  };
}

function withAgeBand(profile: NutritionProfile | undefined): NutritionProfile | undefined {
  if (!profile) return undefined;
  if (profile.ageBand || typeof profile.age !== "number") return profile;
  const ageBand = ageBandForAge(profile.age);
  return ageBand ? { ...profile, ageBand } : profile;
}

/** The profile stored in account_documents.nutrition_profile (`{ v: 1, value: {...} }`), or undefined when none is synced. */
export function profileFromDocument(body: unknown): NutritionProfile | undefined {
  if (!body || typeof body !== "object") return undefined;
  const value = (body as { value?: unknown }).value;
  if (!value || typeof value !== "object") return undefined;
  const profile = cleanProfile(value);
  return Object.keys(profile).length ? profile : undefined;
}

export interface MicroTarget {
  id: NutrientId;
  label: string;
  unit: string;
  target: number | null;
  basis: "DRI" | "FDA Daily Value" | null;
}

export interface TargetsResult {
  source: "profile" | "general";
  note: string;
  kcal: { target: number | null; basis: string };
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fiber_g: number | null;
  micronutrients: MicroTarget[];
}

const GENERAL_NOTE =
  "No nutrition profile is synced for this person, so these are the general FDA Daily Values (a 2,000 kcal label reference), not personal targets. They can set their goals in the Mike app.";

export function targetsFor(profile: NutritionProfile | undefined): TargetsResult {
  const resolved = withAgeBand(profile);
  const micronutrients: MicroTarget[] = RING_NUTRIENT_ORDER.map((id) => {
    const ref = getNutrientReference(id, resolved);
    const def = NUTRIENT_MAP[id];
    if (resolved && ref.dri && ref.driComparable) return { id, label: def.label, unit: def.unit, target: ref.dri.value, basis: "DRI" as const };
    if (ref.dvComparable && ref.fdaDailyValue != null) return { id, label: def.label, unit: def.unit, target: ref.fdaDailyValue, basis: "FDA Daily Value" as const };
    return { id, label: def.label, unit: def.unit, target: null, basis: null };
  });
  const fiber = NUTRIENT_MAP.fiber.dailyValue;
  if (!profile) {
    return {
      source: "general",
      note: GENERAL_NOTE,
      kcal: { target: GENERAL_REFERENCE_KCAL, basis: "FDA label reference" },
      protein_g: NUTRIENT_MAP.protein.dailyValue,
      carbs_g: NUTRIENT_MAP.carbohydrates.dailyValue,
      fat_g: NUTRIENT_MAP.totalFat.dailyValue,
      fiber_g: fiber,
      micronutrients,
    };
  }
  const energy = resolveEnergyTarget(profile);
  const t = energy.targets;
  const personal = energy.basis === "personalized" || energy.basis === "manual";
  return {
    source: "profile",
    note: personal
      ? "Targets come from this person's synced Mike profile (estimates, not medical advice)."
      : energy.basis === "none"
        ? "This person tracks without a calorie goal; micronutrient targets use their profile where it can answer, else FDA Daily Values."
        : "A profile is synced but cannot produce a personal calorie estimate (age, height, weight, activity and sex are all needed); calories and macros use the general FDA reference.",
    kcal: { target: energy.energy, basis: energy.basis },
    protein_g: t ? round(t.protein, 0) : personal ? null : NUTRIENT_MAP.protein.dailyValue,
    carbs_g: t ? round(t.carbohydrates, 0) : personal ? null : NUTRIENT_MAP.carbohydrates.dailyValue,
    fat_g: t ? round(t.totalFat, 0) : personal ? null : NUTRIENT_MAP.totalFat.dailyValue,
    fiber_g: fiber,
    micronutrients,
  };
}

export interface Gap {
  nutrient: string;
  id: NutrientId;
  unit: string;
  amount: number;
  target: number | null;
  percent_of_day: number;
}

/** The nutrients the day is furthest from, lowest percent of a day's reference first (unknown values are not gaps). */
export function biggestGaps(totals: Totals, profile: NutritionProfile | undefined, count = 5): Gap[] {
  const c = mealCoverage(totals as never, withAgeBand(profile));
  const targets = targetsFor(profile).micronutrients;
  const gaps: Gap[] = [];
  RING_NUTRIENT_ORDER.forEach((id, i) => {
    const percent = c.percents[i];
    if (percent == null) return;
    gaps.push({
      nutrient: NUTRIENT_MAP[id].label,
      id,
      unit: NUTRIENT_MAP[id].unit,
      amount: round(totals[id]?.sum ?? 0, 2),
      target: targets.find((t) => t.id === id)?.target ?? null,
      percent_of_day: Math.round(percent),
    });
  });
  return gaps.sort((a, b) => a.percent_of_day - b.percent_of_day).slice(0, count);
}

export interface MicroAmount {
  id: NutrientId;
  nutrient: string;
  unit: string;
  /** Null when no logged food states this nutrient: unknown, not zero. */
  amount: number | null;
  target: number | null;
  percent_of_target: number | null;
}

/** All 28 vitamins and minerals of a total (or a daily average) against the person's daily targets. */
export function microsOf(totals: Totals, profile: NutritionProfile | undefined): MicroAmount[] {
  return targetsFor(profile).micronutrients.map(({ id, label, unit, target }) => {
    const amount = totals[id]?.sum ?? null;
    return { id, nutrient: label, unit, amount: amount === null ? null : round(amount, 2), target, percent_of_target: amount !== null && target ? Math.round((amount / target) * 100) : null };
  });
}

/** The average day: each nutrient's known total divided by the number of days that have food logged. */
export function averageTotals(days: Totals[]): Totals {
  const out: Totals = {};
  for (const id of Object.keys(NUTRIENT_MAP) as NutrientId[]) {
    const known = days.map((d) => d[id]?.sum).filter((v): v is number => v != null);
    out[id] = { sum: known.length ? round(known.reduce((a, b) => a + b, 0) / days.length, 2) : null };
  }
  return out;
}
