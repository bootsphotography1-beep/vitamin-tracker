/** Deterministic, clock-injected meal-context resolver.
 *
 *  The time of day changes what the user is *prompted* to log. This module
 *  never logs food, never changes the diary date, never sends reminders and
 *  never changes nutrient recommendations. It only produces a suggestion and
 *  the copy for the diary prompt and the dominant action.
 *
 *  Everything here is pure: the clock (`now`) and the device zone are
 *  injected. No Date.now() inside the resolver, no global state, no
 *  randomness. */
import {
  addDaysToKey,
  deviceTimeZone,
  isValidTimeZone,
  localDateInZone,
  localTimeInZone,
  resolveLocalTime,
} from "./localTime";
import type { MealSlot } from "./nutrition";

export { deviceTimeZone };

/** The prompt buckets the design defines. */
export type MealContextKind = "breakfast" | "lunch" | "dinner" | "neutral";

/** Where a suggestion came from. */
export type MealContextSource = "schedule" | "local" | "none";

/** What the footer line claims, and what it can offer. */
export type MealContextBasis = "schedule" | "local" | "manual";

/** Why a context is neutral. The copy stays honest about the reason. */
export type MealContextReason = "matched" | "late" | "custom" | "historical" | "invalid";

export interface MealScheduleLike {
  meals: { id: string; name: string; time: string; dayOffset: 0 | 1; enabled: boolean }[];
  timeZone: string;
}

export interface MealContext {
  /** The prompt bucket (drives the copy). */
  kind: MealContextKind;
  /** The diary slot the suggestion maps onto, or null for a manual choice. */
  meal: MealSlot | null;
  /** Where the suggestion came from. */
  source: MealContextSource;
  /** What the footer claims. */
  basis: MealContextBasis;
  /** Diary card heading. */
  heading: string;
  /** Dominant action label. */
  actionLabel: string;
  /** Supporting line under the heading. */
  body: string;
  /** Footer line. */
  footer: string;
  /** Why the context is what it is. */
  reason: MealContextReason;
}

/** The candidate window around a scheduled instant. */
export const CANDIDATE_WINDOW_BEFORE_MS = 90 * 60 * 1000;
export const CANDIDATE_WINDOW_AFTER_MS = 180 * 60 * 1000;

/** Stable default meal ids that map onto diary slots. */
const STABLE_SLOT_BY_ID: Record<string, MealSlot> = {
  "meal-breakfast": "breakfast",
  "meal-lunch": "lunch",
  "meal-dinner": "dinner",
};

/** Exact canonical slot names (case-insensitive). No partial matching: a
 *  vague name like "Brunch" is a custom meal, never a guessed slot. */
const CANONICAL_SLOT_BY_NAME: Record<string, MealSlot> = {
  breakfast: "breakfast",
  lunch: "lunch",
  dinner: "dinner",
  snacks: "snacks",
};

function isValidClockTime(value: string): boolean {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function isValidMealSchedule(schedule: MealScheduleLike | null | undefined): boolean {
  if (!schedule || !Array.isArray(schedule.meals) || schedule.meals.length === 0) return false;
  if (!isValidTimeZone(schedule.timeZone)) return false;
  for (const meal of schedule.meals) {
    if (!meal || typeof meal !== "object") return false;
    if (typeof meal.id !== "string" || !meal.id) return false;
    if (typeof meal.name !== "string") return false;
    if (typeof meal.time !== "string" || !isValidClockTime(meal.time)) return false;
    if (meal.dayOffset !== 0 && meal.dayOffset !== 1) return false;
    if (typeof meal.enabled !== "boolean" && meal.enabled !== undefined) return false;
  }
  return true;
}

/** The slot a scheduled meal maps onto, or null for a custom meal. */
export function slotForScheduledMeal(meal: { id: string; name: string }): MealSlot | null {
  if (STABLE_SLOT_BY_ID[meal.id]) return STABLE_SLOT_BY_ID[meal.id];
  const name = meal.name.trim().toLowerCase();
  return CANONICAL_SLOT_BY_NAME[name] ?? null;
}

function copyFor(kind: MealContextKind): { heading: string; actionLabel: string } {
  switch (kind) {
    case "breakfast":
      return { heading: "Breakfast, at your pace", actionLabel: "Log breakfast" };
    case "lunch":
      return { heading: "A quick lunch check-in", actionLabel: "Log lunch" };
    case "dinner":
      return { heading: "Dinner, made easy", actionLabel: "Log dinner" };
    default:
      return { heading: "On your own rhythm", actionLabel: "Log food" };
  }
}

const NEUTRAL_BODY = "Log a snack or an earlier meal whenever it fits.";
const NO_HISTORY_BODY = "Start with what you ate.";
const HISTORICAL_BODY = "Logging to another day. Choose the meal and log what you ate.";
const CUSTOM_BODY = "Choose a meal and log what you ate.";

export interface ResolveMealContextOptions {
  /** Injected clock (epoch ms). */
  now: number;
  /** The diary's selected date (YYYY-MM-DD). */
  selectedDate: string;
  /** Saved schedule, or null/undefined when none. */
  schedule?: MealScheduleLike | null;
  /** Device zone used only when there is no saved schedule. */
  deviceZone?: string | null;
  /** True when the diary really holds entries for a meal slot. The copy may
   *  only mention a "usual" when this is true for the resolved slot. */
  hasHistory?: (meal: MealSlot | null) => boolean;
}

interface Occurrence {
  instant: number;
  slot: MealSlot | null;
  order: number;
}

/** Every enabled occurrence that lands on the selected local calendar date.
 *
 *  A `dayOffset: 1` meal belongs to the next local day, so the occurrence on
 *  the selected date is the one anchored on the PREVIOUS anchor day. The
 *  occurrence's own local date carries its wall-clock time, exactly like the
 *  existing planner. A local time that does not exist (a daylight-saving
 *  gap) is skipped; an ambiguous time resolves to the earlier instant once.
 */
export function occurrencesForDate(
  schedule: MealScheduleLike,
  selectedDate: string,
  timeZone: string,
): Occurrence[] {
  const out: Occurrence[] = [];
  schedule.meals.forEach((meal, order) => {
    if (meal.enabled === false) return;
    // The anchor day for this meal: a dayOffset 1 meal anchors on the day
    // before, and lands on the selected date.
    const anchorDate = meal.dayOffset === 1 ? addDaysToKey(selectedDate, -1) : selectedDate;
    const occurrenceDate = addDaysToKey(anchorDate, meal.dayOffset);
    if (occurrenceDate !== selectedDate) return;
    const resolved = resolveLocalTime(occurrenceDate, meal.time, timeZone);
    if (!resolved) return; // nonexistent local time → skipped
    out.push({ instant: resolved.epochMs, slot: slotForScheduledMeal(meal), order });
  });
  return out;
}

/** The nearest occurrence inside the candidate window.
 *
 *  A tie prefers the past occurrence, then the stable configured order. */
export function nearestOccurrence(occurrences: Occurrence[], now: number): Occurrence | null {
  const candidates = occurrences.filter(
    (o) =>
      o.instant >= now - CANDIDATE_WINDOW_BEFORE_MS && o.instant <= now + CANDIDATE_WINDOW_AFTER_MS,
  );
  if (candidates.length === 0) return null;
  const sorted = [...candidates].sort((a, b) => {
    const da = Math.abs(a.instant - now);
    const db = Math.abs(b.instant - now);
    if (da !== db) return da - db;
    const aPast = a.instant <= now ? 0 : 1;
    const bPast = b.instant <= now ? 0 : 1;
    if (aPast !== bPast) return aPast - bPast;
    return a.order - b.order;
  });
  return sorted[0];
}

function kindForSlot(slot: MealSlot | null): MealContextKind {
  if (slot === "breakfast" || slot === "lunch" || slot === "dinner") return slot;
  return "neutral";
}

function slotLabel(slot: MealSlot): string {
  return { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snacks: "Snacks" }[slot];
}

/** The prompt copy. `hasHistory` only decides the supporting line: a real
 *  diary entry for that meal may be mentioned, never an invented "usual". */
export function mealContextCopy(
  kind: MealContextKind,
  basis: MealContextBasis,
  hasHistory: boolean,
  slot: MealSlot | null,
  reason: MealContextReason = "matched",
): { heading: string; actionLabel: string; body: string; footer: string } {
  const { heading, actionLabel } = copyFor(kind);
  const body =
    reason === "historical"
      ? HISTORICAL_BODY
      : reason === "custom" || reason === "invalid"
        ? CUSTOM_BODY
        : reason === "late"
          ? NEUTRAL_BODY
          : hasHistory && slot
            ? `Your usual ${slotLabel(slot).toLowerCase()} is ready to log.`
            : NO_HISTORY_BODY;
  const footer =
    basis === "schedule"
      ? "Based on your meal times · Change"
      : basis === "local"
        ? "Based on local time · Change"
        : "Choose any meal · Nothing is assumed";
  return { heading, actionLabel, body, footer };
}

export function resolveMealContext(opts: ResolveMealContextOptions): MealContext {
  const { now, selectedDate } = opts;
  const hasHistoryFor = opts.hasHistory ?? (() => false);
  const schedule = opts.schedule ?? null;

  // An explicitly provided but invalid schedule fails CLOSED to a neutral,
  // manual choice. It never falls back to the device zone: that would assert
  // a different time zone than the one the user saved.
  if (schedule && !isValidMealSchedule(schedule)) {
    // An invalid saved schedule fails closed to a manual choice.
    return neutralContext("manual", hasHistoryFor(null), "invalid");
  }

  if (schedule && isValidMealSchedule(schedule)) {
    const zone = schedule.timeZone;
    const today = localDateInZone(now, zone);
    // A historical (or otherwise non-today) date is never silently replaced
    // by today, and never guesses a meal from the clock.
    if (selectedDate !== today) {
      // A historical date is never replaced by today and never guesses a meal.
      return neutralContext("manual", hasHistoryFor(null), "historical");
    }
    const occurrence = nearestOccurrence(occurrencesForDate(schedule, selectedDate, zone), now);
    if (!occurrence) {
      // No meal nearby: a neutral, editable choice. Nothing is assumed.
      return neutralContext("manual", hasHistoryFor(null), "late");
    }
    // A custom meal with no known slot gets a neutral action and an explicit
    // manual meal choice.
    if (!occurrence.slot) {
      // A custom meal with no known slot: neutral and manual.
      return neutralContext("manual", hasHistoryFor(null), "custom");
    }
    return buildContext(
      kindForSlot(occurrence.slot),
      occurrence.slot,
      "schedule",
      hasHistoryFor(occurrence.slot),
    );
  }

  // No saved schedule: device-local windows, clearly labelled as local time.
  const zone = opts.deviceZone ?? deviceTimeZone();
  if (!zone || !isValidTimeZone(zone)) {
    return neutralContext("manual", hasHistoryFor(null));
  }
  const today = localDateInZone(now, zone);
  if (selectedDate !== today) {
    return neutralContext("manual", hasHistoryFor(null), "historical");
  }
  const minutes = minutesOf(localTimeInZone(now, zone));
  let slot: MealSlot | null = null;
  if (minutes >= 5 * 60 && minutes <= 10 * 60 + 59) slot = "breakfast";
  else if (minutes >= 11 * 60 && minutes <= 15 * 60 + 59) slot = "lunch";
  else if (minutes >= 16 * 60 && minutes <= 20 * 60 + 59) slot = "dinner";
  else slot = null;
  if (!slot) {
    // Late or early: a neutral prompt, never pressure to eat.
    return neutralContext("manual", hasHistoryFor(null), "late");
  }
  return buildContext(kindForSlot(slot), slot, "local", hasHistoryFor(slot));
}

function buildContext(
  kind: MealContextKind,
  slot: MealSlot,
  source: MealContextSource,
  hasHistory: boolean,
): MealContext {
  const copy = mealContextCopy(kind, source === "schedule" ? "schedule" : "local", hasHistory, slot, "matched");
  return {
    kind,
    meal: slot,
    source,
    basis: source === "schedule" ? "schedule" : "local",
    reason: "matched",
    heading: copy.heading,
    actionLabel: copy.actionLabel,
    body: copy.body,
    footer: copy.footer,
  };
}

function neutralContext(
  basis: MealContextBasis,
  hasHistory: boolean,
  reason: MealContextReason = "late",
): MealContext {
  const copy = mealContextCopy("neutral", basis, hasHistory, null, reason);
  return {
    kind: "neutral",
    meal: null,
    source: "none",
    basis,
    reason,
    heading: copy.heading,
    actionLabel: copy.actionLabel,
    body: copy.body,
    footer: copy.footer,
  };
}

function minutesOf(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

// Aliases so the resolver is easy to find under any of its names.
export const inferMealContext = resolveMealContext;
export const mealContext = resolveMealContext;
export const resolveMealPrompt = resolveMealContext;
export const getMealContext = resolveMealContext;
