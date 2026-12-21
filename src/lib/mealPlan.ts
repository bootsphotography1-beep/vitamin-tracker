import type { DietPattern, ExclusionTag, Food } from "../data/foodTypes";
import { foodsForRole, inferMealSlot } from "../data/mealRoles";
import { NUTRIENT_MAP, REFERENCE_NUTRIENTS, type NutrientId } from "../data/nutrients";
import {
  ALGORITHM_VERSION,
  BEDTIME_WINDOW_HOURS,
  CATALOGUE_VERSION,
  CONSENT_VERSION,
  DAILY_CAP,
  EDUCATION_VERSION,
  PER_MEAL_CAP,
} from "../data/planVersions";
import { hashValue } from "./hash";
import { mealIdeasEnabled } from "./mikeFeatures";
import { addDaysToKey, localTimeInZone, isValidTimeZone, resolveLocalTime } from "./localTime";
import { matchesPreferences } from "./recommendations";
import { computeTotals, type MealSlot } from "./nutrition";
import { isSupplementFoodId } from "./supplements/foods";
import { buildPrivatePayload, type PrivateNotificationPayload } from "./notificationPayload";
import type {
  Ledger,
  LedgerEntry,
  ReminderConsent,
  ReminderPreferences,
  ReminderSchedule,
} from "./reminderSchedule";
import type { DiaryEntry } from "./storage";

/** The deterministic meal planner.
 *
 *  A pure function of its inputs plus an injected clock: the same inputs
 *  always produce the same plan. It never reads the device clock, never
 *  guesses a UTC offset and never talks to a backend.
 *
 *  Hard rules it enforces:
 *   - no deficiency framing and no shortfall ranking of any kind;
 *   - unknown nutrients stay unknown (never zero, never a gap claim);
 *   - an empty diary produces no opportunities at all;
 *   - explicit exclusions are honoured only where catalogue metadata can
 *     verify them, and unverifiable candidates are suppressed rather than
 *     claimed to be safe;
 *   - bedtime constrains quiet scheduling and behavioural education only —
 *     there is no clock-to-nutrient mapping anywhere in this file;
 *   - the transport payload is opaque and constant. */

export type PlanState =
  | "ok"
  | "no_schedule"
  | "consent_off"
  | "consent_revoked"
  | "consent_stale"
  | "paused"
  | "no_data"
  | "unsupported_timezone"
  /** Meal ideas are switched off (mikeFeatures.ts). Nothing is planned and the ledger is kept. */
  | "disabled";

export type SuppressionReason =
  | "consent_missing"
  | "consent_revoked"
  | "consent_stale"
  | "paused"
  | "meal_disabled"
  | "meal_skipped"
  | "meal_marked_done"
  | "meal_already_logged"
  | "past_due"
  | "quiet_hours"
  | "bedtime_passed"
  | "no_candidate"
  | "daily_cap_reached"
  | "per_meal_cap_reached"
  | "invalid_time"
  | "snooze_expired"
  | "snooze_invalid";

export type ToneStage = "first_meal" | "mid_day" | "last_meal" | "final_meal";

export interface PlanVersions {
  algorithmVersion: string;
  catalogueVersion: string;
  educationVersion: string;
  consentVersion: string;
  scheduleRevision: number;
  diaryRevision: string;
  preferencesRevision: string;
}

export interface PlanCandidate {
  foodId: string;
  name: string;
  qualifier?: string;
  servingLabel: string;
  grams: number;
  fdcId?: number;
  source: "usda" | "label";
  focusNutrient: NutrientId;
  /** Known contribution of the offered portion, in the nutrient's unit. */
  contribution: number;
  /** Percentage of the general FDA Daily Value (a shared reference, never a
   *  personal target). */
  contributionPct: number;
}

export interface MealOccurrence {
  /** STABLE logical key. Survives plan revisions, renames and re-times, so
   *  a diary edit or a replan cannot reset the caps or the ledger. */
  occurrenceKey: string;
  mealId: string;
  /** The user's own name for the meal. */
  mealName: string;
  /** The diary slot this meal maps onto. */
  slot: MealSlot;
  /** The local day THIS occurrence belongs to. A meal marked "next day"
   *  belongs to the day after the day being planned. */
  localDate: string;
  localTime: string;
  dayOffset: 0 | 1;
  /** Position in the user's configured meal order (never a clock sort). */
  configIndex: number;
  /** A meal row the user switched off. */
  enabled: boolean;
  plannedEpochMs: number | null;
  plannedUtc: string | null;
  reminderEpochMs: number | null;
  reminderUtc: string | null;
  reminderLocalTime: string | null;
  /** True ONLY when the user actually snoozed this occurrence. It is never
   *  inferred from a time difference: the lead time alone would make it
   *  true for every idea. */
  snoozed: boolean;
  /** The local wall-clock time ("HH:mm") the snooze is due, when snoozed. */
  snoozeUntilLocalTime: string | null;
  stage: ToneStage;
  status: "planned" | "suppressed";
  reason?: SuppressionReason;
}

export interface MealOpportunity {
  occurrence: MealOccurrence;
  /** Every valid candidate for this meal, best first. */
  candidates: PlanCandidate[];
  candidateIndex: number;
  candidate: PlanCandidate | null;
  focus: {
    nutrientId: NutrientId;
    contribution: number;
    unit: string;
    contributionPct: number;
    /** The day's known sum for the focus nutrient; null when incomplete. */
    daySum: number | null;
    dayComplete: boolean;
  };
  /** The private, constant payload. Contains no food and no meal name. */
  payload: PrivateNotificationPayload;
}

export interface PlanCoverage {
  nutrientId: NutrientId;
  complete: boolean;
  sum: number | null;
}

export interface MealPlan {
  localDate: string;
  timeZone: string;
  /** Increments every time the plan is recomputed. */
  planRevision: number;
  /** Fingerprint of every input that shaped this plan. */
  inputRevision: string;
  versions: PlanVersions;
  state: PlanState;
  /** Every configured meal for the local day, in timeline order. */
  occurrences: MealOccurrence[];
  opportunities: MealOpportunity[];
  coverage: PlanCoverage[];
  hasUnknownNutrients: boolean;
  quiet: { from: string; to: string };
  /** Product heuristics, surfaced so the UI can state them honestly. */
  caps: { perMeal: number; perDay: number };
}

export interface PlanInput {
  /** The injected clock. The planner never calls Date.now() itself. */
  now: Date;
  /** The local day being planned, in the schedule's time zone. */
  localDate: string;
  schedule: ReminderSchedule | null;
  consent: ReminderConsent;
  preferences: ReminderPreferences;
  diet: DietPattern;
  exclusions: ExclusionTag[];
  /** Diary entries. Only those on `localDate` are used. */
  diary: DiaryEntry[];
  /** The catalogue the plan may draw from. */
  foods: Food[];
  ledger: Ledger;
  /** Whether today's plan is paused. */
  paused: boolean;
  planRevision: number;
}

export interface PlanResult {
  plan: MealPlan;
  /** The ledger after the run. The same object is returned when nothing
   *  changed, so callers can compare by identity. */
  ledger: Ledger;
}

/** The order focus nutrients are considered in. A rotation keeps the day
 *  varied without ever ranking the user's day by a perceived shortfall. */
const FOCUS_ORDER: NutrientId[] = [
  "calcium",
  "vitaminC",
  "folateDfe",
  "iron",
  "magnesium",
  "vitaminD",
  "vitaminB12",
];

/** A candidate has to move the nutrient enough to be worth suggesting. */
const MIN_CANDIDATE_PCT = 5;

export function planMealOpportunities(input: PlanInput): PlanResult {
  const versions = computeVersions(input);
  const inputRevision = hashValue({
    localDate: input.localDate,
    timeZone: input.schedule?.timeZone ?? "",
    versions,
    ledger: input.ledger,
  });

  const base: Omit<MealPlan, "state" | "occurrences" | "opportunities" | "coverage" | "hasUnknownNutrients"> = {
    localDate: input.localDate,
    timeZone: input.schedule?.timeZone ?? "",
    planRevision: input.planRevision,
    inputRevision,
    versions,
    quiet: { from: input.schedule?.quietFrom ?? "", to: input.schedule?.quietUntil ?? "" },
    caps: { perMeal: PER_MEAL_CAP, perDay: DAILY_CAP },
  };

  const empty = (state: PlanState): PlanResult => ({
    plan: {
      ...base,
      state,
      occurrences: [],
      opportunities: [],
      coverage: [],
      hasUnknownNutrients: false,
    },
    ledger: input.ledger,
  });

  // With meal ideas off, no idea is planned and the ledger is returned untouched.
  if (!mealIdeasEnabled()) return empty("disabled");

  const schedule = input.schedule;
  if (!schedule || !schedule.meals.length) return empty("no_schedule");

  // An unsupported zone fails closed with a useful state, never a guess.
  if (!isValidTimeZone(schedule.timeZone)) return empty("unsupported_timezone");

  if (!input.consent.granted) {
    return empty(input.consent.revokedAt ? "consent_revoked" : "consent_off");
  }
  if (input.consent.version !== CONSENT_VERSION) return empty("consent_stale");
  if (input.paused) return empty("paused");

  const diary = input.diary.filter((e) => e.date === input.localDate);

  // An empty diary means no personalised opportunities and no gap claims.
  if (diary.length === 0) return empty("no_data");

  const occurrences = buildOccurrences(schedule, input.localDate, input.preferences.leadMinutes);
  if (!occurrences.length) return empty("no_schedule");

  const dayTotals = computeTotals(diary, (id) => input.foods.find((f) => f.id === id));
  const coverage: PlanCoverage[] = REFERENCE_NUTRIENTS.map((id) => {
    const total = dayTotals.totals[id];
    return { nutrientId: id, complete: total.complete, sum: total.sum };
  });
  const hasUnknownNutrients = coverage.some((c) => !c.complete);

  const ledger = { ...input.ledger };
  let ledgerChanged = false;

  const opportunities: MealOpportunity[] = [];
  const usedFoodIds = new Set<string>();
  const usedFocuses = new Set<NutrientId>();
  let created = 0;
  const slotCreated = new Map<MealSlot, number>();
  const mealCreated = new Map<string, number>();

  // The timeline is chronological; the user's own order is preserved in
  // `configIndex` and drives the tone staging.
  const chronological = [...occurrences].sort((a, b) => {
    const av = a.plannedEpochMs ?? Number.POSITIVE_INFINITY;
    const bv = b.plannedEpochMs ?? Number.POSITIVE_INFINITY;
    if (av !== bv) return av - bv;
    return a.configIndex - b.configIndex;
  });

  for (const occurrence of chronological) {
    const entry = input.ledger[occurrence.occurrenceKey];
    const suppression = evaluateOccurrence(occurrence, entry, input, schedule, diary);
    if (suppression) {
      occurrence.status = "suppressed";
      occurrence.reason = suppression;
      continue;
    }

    // Choose the focus nutrient and the candidate list for this meal.
    const selection = selectCandidates(occurrence, input, usedFoodIds, usedFocuses);
    if (!selection) {
      occurrence.status = "suppressed";
      occurrence.reason = "no_candidate";
      continue;
    }

    const previous = input.ledger[occurrence.occurrenceKey];
    const candidateIndex = Math.min(previous?.candidateIndex ?? 0, selection.candidates.length - 1);
    const candidate = selection.candidates[candidateIndex] ?? selection.candidates[0];

    const slotCount = slotCreated.get(occurrence.slot) ?? 0;
    const mealCount = mealCreated.get(occurrence.mealId) ?? 0;
    if (created >= DAILY_CAP) {
      occurrence.status = "suppressed";
      occurrence.reason = "daily_cap_reached";
      continue;
    }
    if (slotCount >= PER_MEAL_CAP || mealCount >= PER_MEAL_CAP) {
      occurrence.status = "suppressed";
      occurrence.reason = "per_meal_cap_reached";
      continue;
    }

    created += 1;
    slotCreated.set(occurrence.slot, slotCount + 1);
    mealCreated.set(occurrence.mealId, mealCount + 1);
    usedFoodIds.add(candidate.foodId);
    usedFocuses.add(selection.focus);

    const nextEntry: LedgerEntry = {
      occurrenceKey: occurrence.occurrenceKey,
      mealId: occurrence.mealId,
      localDate: occurrence.localDate,
      state: previous?.state === "snoozed" ? "snoozed" : "offered",
      snoozeUntil: previous?.snoozeUntil ?? null,
      candidateIndex,
      updatedAt: previous?.updatedAt ?? 0,
    };
    if (
      !previous ||
      previous.state !== nextEntry.state ||
      previous.candidateIndex !== nextEntry.candidateIndex ||
      previous.snoozeUntil !== nextEntry.snoozeUntil
    ) {
      ledger[occurrence.occurrenceKey] = nextEntry;
      ledgerChanged = true;
    }

    occurrence.status = "planned";
    occurrence.reason = undefined;
    const focusTotal = dayTotals.totals[selection.focus];
    opportunities.push({
      occurrence,
      candidates: selection.candidates,
      candidateIndex,
      candidate,
      focus: {
        nutrientId: selection.focus,
        contribution: candidate.contribution,
        unit: NUTRIENT_MAP[selection.focus].unit,
        contributionPct: candidate.contributionPct,
        daySum: focusTotal.complete ? focusTotal.sum : null,
        dayComplete: focusTotal.complete,
      },
      payload: buildPrivatePayload(occurrence.occurrenceKey),
    });
  }

  return {
    plan: {
      ...base,
      state: "ok",
      occurrences: chronological,
      opportunities,
      coverage,
      hasUnknownNutrients,
    },
    ledger: ledgerChanged ? ledger : input.ledger,
  };
}

/* ------------------------------------------------------------------ */
/* occurrences                                                         */
/* ------------------------------------------------------------------ */

/** Materialise one local day's occurrences from the schedule.
 *
 *  The user's own order is preserved. A meal marked "next day" belongs to
 *  the NEXT local day: its own local date drives its instant, its stable
 *  occurrence key, its position in the timeline and its quiet/bedtime
 *  checks. This matches the backend planner exactly
 *  (backend/reminders/planner.ts: addLocalDays(localDate, meal.dayOffset)).
 *
 *  A 02:00 meal marked next-day therefore belongs to the morning of the
 *  day it lands on, and sorts after the meals that come before it. */
export function buildOccurrences(
  schedule: ReminderSchedule,
  localDate: string,
  leadMinutes: number,
): MealOccurrence[] {
  const occurrences: MealOccurrence[] = [];

  schedule.meals.forEach((meal, configIndex) => {
    const slot = inferMealSlot(meal.name);
    // The occurrence's OWN local date: the planned day plus the meal's
    // explicit day offset.
    const occurrenceLocalDate = addDaysToKey(localDate, meal.dayOffset);
    const resolved = resolveLocalTime(occurrenceLocalDate, meal.time, schedule.timeZone);
    const occurrence: MealOccurrence = {
      occurrenceKey: occurrenceKey(meal.id, occurrenceLocalDate),
      mealId: meal.id,
      mealName: meal.name,
      slot,
      localDate: occurrenceLocalDate,
      localTime: meal.time,
      dayOffset: meal.dayOffset,
      configIndex,
      enabled: meal.enabled,
      plannedEpochMs: resolved?.epochMs ?? null,
      plannedUtc: resolved?.utc ?? null,
      reminderEpochMs: null,
      reminderUtc: null,
      reminderLocalTime: null,
      snoozed: false,
      snoozeUntilLocalTime: null,
      stage: "mid_day",
      status: "suppressed",
      reason: meal.enabled ? "invalid_time" : "meal_disabled",
    };
    if (resolved) {
      const reminder = resolved.epochMs - leadMinutes * 60_000;
      occurrence.reminderEpochMs = reminder;
      occurrence.reminderUtc = new Date(reminder).toISOString();
      occurrence.reminderLocalTime = localTimeInZone(reminder, schedule.timeZone);
    }
    occurrences.push(occurrence);
  });

  // Tone staging follows the configured order and the number of meals still
  // to come — never the wall clock.
  const enabled = schedule.meals.filter((m) => m.enabled);
  const count = enabled.length;
  enabled.forEach((meal, index) => {
    const occurrence = occurrences.find((o) => o.mealId === meal.id);
    if (!occurrence) return;
    if (count === 1) {
      occurrence.stage = "first_meal";
      return;
    }
    if (index === count - 1) {
      occurrence.stage = isWithinBedtimeWindow(occurrence.plannedEpochMs, occurrence.localDate, schedule)
        ? "final_meal"
        : "last_meal";
      return;
    }
    occurrence.stage = index === 0 ? "first_meal" : "mid_day";
  });

  return occurrences;
}

/** The stable logical key of an occurrence.
 *
 *  The date is the OCCURRENCE's own local date (the planned day plus the
 *  meal's day offset), so a next-day meal is keyed on the day it lands
 *  on and never collides with the same meal on the planned day. */
export function occurrenceKey(mealId: string, localDate: string): string {
  return `${mealId}@${localDate}`;
}

/* ------------------------------------------------------------------ */
/* suppression                                                         */
/* ------------------------------------------------------------------ */

function evaluateOccurrence(
  occurrence: MealOccurrence,
  entry: LedgerEntry | undefined,
  input: PlanInput,
  schedule: ReminderSchedule,
  diary: DiaryEntry[],
): SuppressionReason | null {
  if (!occurrence.enabled) return "meal_disabled";
  if (entry?.state === "skipped") return "meal_skipped";
  if (entry?.state === "done") return "meal_marked_done";

  // A meal that is already logged is not offered again. A logged supplement (stored under Snacks) is not a meal.
  if (diary.some((e) => e.meal === occurrence.slot && !isSupplementFoodId(e.foodId))) return "meal_already_logged";

  if (occurrence.plannedEpochMs == null || occurrence.reminderEpochMs == null) return "invalid_time";

  let reminderMs = occurrence.reminderEpochMs;
  if (entry?.state === "snoozed" && entry.snoozeUntil) {
    const snoozeMs = Date.parse(entry.snoozeUntil);
    if (!Number.isFinite(snoozeMs)) return "snooze_invalid";
    if (snoozeMs <= input.now.getTime()) return "snooze_expired";
    if (snoozeMs > occurrence.plannedEpochMs) return "snooze_invalid";
    reminderMs = snoozeMs;
    occurrence.reminderEpochMs = snoozeMs;
    occurrence.reminderUtc = new Date(snoozeMs).toISOString();
    occurrence.reminderLocalTime = localTimeInZone(snoozeMs, schedule.timeZone);
    // The snooze is REAL: the ledger says so. The UI reads this flag
    // instead of guessing from a time difference.
    occurrence.snoozed = true;
    occurrence.snoozeUntilLocalTime = occurrence.reminderLocalTime;
  }

  // Quiet hours suppress; they never defer. A window may cross midnight.
  if (isInsideQuietWindow(reminderMs, schedule)) return "quiet_hours";

  // Past due: dropped, never delivered late and never replayed later.
  if (reminderMs < input.now.getTime()) return "past_due";

  // Bedtime is a delivery boundary and a behavioural cue only.
  if (isPastBedtime(occurrence.plannedEpochMs, occurrence.localDate, schedule)) return "bedtime_passed";

  return null;
}

/** Is an instant inside the daily quiet window? The window may cross midnight. */
export function isInsideQuietWindow(epochMs: number, schedule: ReminderSchedule): boolean {
  if (!schedule.quietFrom || !schedule.quietUntil) return false;
  const t = localTimeInZone(epochMs, schedule.timeZone);
  const from = schedule.quietFrom;
  const to = schedule.quietUntil;
  if (from === to) return false;
  if (from < to) return t >= from && t < to;
  return t >= from || t < to;
}

/** Is an instant after the bedtime boundary on its own local day? */
export function isPastBedtime(epochMs: number, localDate: string, schedule: ReminderSchedule): boolean {
  const bedtime = resolveLocalTime(localDate, schedule.bedtime, schedule.timeZone);
  // A bedtime that does not exist on this date (a daylight-saving gap)
  // cannot be resolved, so no boundary is applied rather than a guess.
  if (!bedtime) return false;
  return epochMs > bedtime.epochMs;
}

/** Is a planned meal inside the behavioural bedtime window? */
export function isWithinBedtimeWindow(
  epochMs: number | null,
  localDate: string,
  schedule: ReminderSchedule,
): boolean {
  if (epochMs == null) return false;
  const bedtime = resolveLocalTime(localDate, schedule.bedtime, schedule.timeZone);
  if (!bedtime) return false;
  const windowMs = BEDTIME_WINDOW_HOURS * 3_600_000;
  return epochMs > bedtime.epochMs - windowMs && epochMs <= bedtime.epochMs;
}

/* ------------------------------------------------------------------ */
/* candidates                                                          */
/* ------------------------------------------------------------------ */

function selectCandidates(
  occurrence: MealOccurrence,
  input: PlanInput,
  usedFoodIds: Set<string>,
  usedFocuses: Set<NutrientId>,
): { focus: NutrientId; candidates: PlanCandidate[] } | null {
  const start = occurrence.configIndex % FOCUS_ORDER.length;
  const order: NutrientId[] = [];
  for (let step = 0; step < FOCUS_ORDER.length; step++) {
    order.push(FOCUS_ORDER[(start + step) % FOCUS_ORDER.length]);
  }
  // Prefer a focus nutrient that is not already the focus of another
  // opportunity today; fall back to a repeat only if nothing else works.
  const preferred = order.filter((f) => !usedFocuses.has(f));
  const fallback = order.filter((f) => usedFocuses.has(f));

  for (const focus of [...preferred, ...fallback]) {
    const candidates = buildCandidates(occurrence, focus, input, usedFoodIds);
    if (candidates.length) return { focus, candidates };
  }
  return null;
}

function buildCandidates(
  occurrence: MealOccurrence,
  focus: NutrientId,
  input: PlanInput,
  usedFoodIds: Set<string>,
): PlanCandidate[] {
  const dv = NUTRIENT_MAP[focus].dailyValue;
  if (dv == null) return [];

  const candidates: PlanCandidate[] = [];
  for (const foodId of foodsForRole(occurrence.slot)) {
    if (usedFoodIds.has(foodId)) continue;
    const food = input.foods.find((f) => f.id === foodId);
    if (!food) continue;
    // Subtractive filtering only: a food is dropped when it carries a tag
    // the user excluded. A missing tag is unknown, never "safe".
    if (!matchesPreferences(food, input.diet, input.exclusions)) continue;

    const serving = food.servings[0];
    if (!serving || !(serving.grams > 0)) continue;

    const per100 = food.per100g[focus];
    if (typeof per100 !== "number" || !Number.isFinite(per100) || per100 <= 0) continue;

    const contribution = round(per100 * (serving.grams / 100), 3);
    const contributionPct = round((contribution / dv) * 100, 1);
    if (contributionPct < MIN_CANDIDATE_PCT) continue;

    candidates.push({
      foodId: food.id,
      name: food.name,
      qualifier: food.qualifier,
      servingLabel: serving.label,
      grams: serving.grams,
      fdcId: food.fdcId,
      source: food.source,
      focusNutrient: focus,
      contribution,
      contributionPct,
    });
  }

  candidates.sort((a, b) => (b.contributionPct - a.contributionPct) || (a.foodId < b.foodId ? -1 : 1));
  return candidates;
}

/* ------------------------------------------------------------------ */
/* versions                                                            */
/* ------------------------------------------------------------------ */

export function computeVersions(input: PlanInput): PlanVersions {
  return {
    algorithmVersion: ALGORITHM_VERSION,
    catalogueVersion: CATALOGUE_VERSION,
    educationVersion: EDUCATION_VERSION,
    consentVersion: CONSENT_VERSION,
    scheduleRevision: input.schedule?.revision ?? 0,
    diaryRevision: hashValue(
      input.diary
        .map((e) => [e.id, e.foodId, e.grams, e.meal])
        .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
    ),
    preferencesRevision: hashValue({
      diet: input.diet,
      exclusions: [...input.exclusions].sort(),
      leadMinutes: input.preferences.leadMinutes,
    }),
  };
}

/** True when the plan was built from inputs that have since changed. */
export function isPlanStale(plan: MealPlan, versions: PlanVersions): boolean {
  return (
    plan.versions.algorithmVersion !== versions.algorithmVersion ||
    plan.versions.catalogueVersion !== versions.catalogueVersion ||
    plan.versions.educationVersion !== versions.educationVersion ||
    plan.versions.consentVersion !== versions.consentVersion ||
    plan.versions.scheduleRevision !== versions.scheduleRevision ||
    plan.versions.diaryRevision !== versions.diaryRevision ||
    plan.versions.preferencesRevision !== versions.preferencesRevision
  );
}

function round(v: number, dp: number): number {
  const f = Math.pow(10, dp);
  return Math.round(v * f) / f;
}
