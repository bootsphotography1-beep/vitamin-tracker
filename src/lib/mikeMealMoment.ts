import type { MealSlot } from "./nutrition";

/**
 * What time of day it is, in meal terms, so Mike suggests food that fits the
 * moment: breakfast at 8 am, a light snack at 9 pm, never a tuna sandwich
 * right before bed (owner, 2026-12-07).
 */
export interface MealMoment {
  slot: MealSlot;
  /** Plain words for the moment: "breakfast", "late evening". */
  label: string;
  /** After 8:30 pm or before 4 am: suggest something small and light. */
  late: boolean;
  /** Local clock time, "9:05 pm". */
  clock: string;
}

let clockOverride: (() => Date) | null = null;

/** The clock Mike reads the time of day from. Tests pin it (setup.ts) so the
 *  suite never depends on the hour it runs at. */
export function mikeNow(): Date {
  return clockOverride ? clockOverride() : new Date();
}

/** Tests only. `null` restores the real clock. */
export function setMikeClockForTests(clock: (() => Date) | null): void {
  clockOverride = clock;
}

export function mealMoment(now: Date = mikeNow()): MealMoment {
  const hours = now.getHours() + now.getMinutes() / 60;
  const clock = now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase();
  if (hours < 4) return { slot: "snacks", label: "late night", late: true, clock };
  if (hours < 10.5) return { slot: "breakfast", label: "breakfast", late: false, clock };
  if (hours < 14.5) return { slot: "lunch", label: "lunch", late: false, clock };
  if (hours < 17) return { slot: "snacks", label: "afternoon snack", late: false, clock };
  if (hours < 20.5) return { slot: "dinner", label: "dinner", late: false, clock };
  return { slot: "snacks", label: "late evening", late: true, clock };
}

/** Calories still left today, or null without a calorie target. */
export function remainingKcal(
  totals: { energy?: { sum?: number | null } } | null | undefined,
  targets: { energy?: number | null } | null | undefined,
): number | null {
  const target = targets?.energy;
  if (target == null || !Number.isFinite(target) || target <= 0) return null;
  const eaten = totals?.energy?.sum ?? 0;
  return Math.round(target - (Number.isFinite(eaten) ? eaten : 0));
}

/** The most a suggestion should cost at this moment of the day. */
const MOMENT_CAP: Record<MealSlot, number> = { breakfast: 650, lunch: 800, dinner: 900, snacks: 350 };
const LATE_CAP = 300;
/** A floor so "nothing left" still gets something small instead of nothing. */
const MIN_CAP = 150;

/**
 * The calorie ceiling for meal ideas when the person did not name one:
 * whatever is smaller of what is left today and what suits the hour.
 */
export function suggestionCalorieCap(moment: MealMoment, remaining: number | null): number {
  const momentCap = moment.late ? LATE_CAP : MOMENT_CAP[moment.slot];
  if (remaining == null) return momentCap;
  return Math.max(MIN_CAP, Math.min(momentCap, remaining));
}

/** Short context lines for the coach (each fits the server's 24-character limit). */
export function mealMomentTags(moment: MealMoment): string[] {
  return [`time ${moment.clock}`, `meal now: ${moment.label}`];
}
