// Request validation for the reminder endpoints.
//
// PURE. Every check returns a list of human-readable problems; nothing is
// thrown and nothing is written. The server applies the same rules before it
// touches the database, and the database enforces the ownership and consent
// rules structurally (see supabase/migrations/202611160005_meal_reminders.sql).

import { isNonEmptyString, isValidLocalDate } from "../src/validation";
import { isSupportedTimezone, isValidLocalTimeString } from "./local-time";

export interface MealInput {
  id?: unknown;
  name?: unknown;
  role?: unknown;
  localTime?: unknown;
  dayOffset?: unknown;
  sortOrder?: unknown;
  enabled?: unknown;
}

export interface ScheduleInput {
  timezone?: unknown;
  bedtimeLocalTime?: unknown;
  quietStart?: unknown;
  quietEnd?: unknown;
  /** The revision the client believes is current (optimistic concurrency). */
  expectedRevision?: unknown;
  meals?: unknown;
}

export interface PreferenceInput {
  leadMinutes?: unknown;
  perMealCap?: unknown;
  dailyCap?: unknown;
  maxSnoozes?: unknown;
  snoozeMinutes?: unknown;
  minSpacingMinutes?: unknown;
  allowedTransports?: unknown;
}

export const REMINDER_LIMITS = {
  maxMeals: 12,
  maxMealNameLength: 120,
  leadMinutes: { min: 1, max: 720 },
  perMealCap: { min: 1, max: 5 },
  dailyCap: { min: 1, max: 12 },
  maxSnoozes: { min: 0, max: 3 },
  snoozeMinutes: { min: 1, max: 120 },
  minSpacingMinutes: { min: 0, max: 720 },
} as const;

/** Owner-approved defaults (docs/design/v5/README.md). */
export const REMINDER_DEFAULTS = {
  leadMinutes: 60,
  perMealCap: 1,
  dailyCap: 3,
  maxSnoozes: 1,
  snoozeMinutes: 15,
  minSpacingMinutes: 60,
} as const;

function isIntegerInRange(value: unknown, min: number, max: number): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

export function validateMealInput(meal: MealInput, index: number): string[] {
  const errors: string[] = [];
  if (!isNonEmptyString(meal.name, REMINDER_LIMITS.maxMealNameLength)) {
    errors.push(`meals[${index}].name is required and must be 1-${REMINDER_LIMITS.maxMealNameLength} characters`);
  }
  if (!isValidLocalTimeString(meal.localTime)) {
    errors.push(`meals[${index}].localTime must be a local "HH:mm" time`);
  }
  if (meal.dayOffset !== 0 && meal.dayOffset !== 1) {
    errors.push(`meals[${index}].dayOffset must be 0 or 1 (explicit, never inferred)`);
  }
  if (meal.role !== undefined && meal.role !== null) {
    if (meal.role !== "breakfast" && meal.role !== "lunch" && meal.role !== "dinner" && meal.role !== "snacks") {
      errors.push(`meals[${index}].role is invalid`);
    }
  }
  if (meal.sortOrder !== undefined && meal.sortOrder !== null && typeof meal.sortOrder !== "number") {
    errors.push(`meals[${index}].sortOrder must be a number`);
  }
  if (meal.enabled !== undefined && meal.enabled !== null && typeof meal.enabled !== "boolean") {
    errors.push(`meals[${index}].enabled must be a boolean`);
  }
  return errors;
}

export function validateScheduleInput(input: ScheduleInput): string[] {
  const errors: string[] = [];
  if (!isSupportedTimezone(input.timezone)) {
    errors.push("timezone must be a supported IANA timezone id");
  }
  if (input.bedtimeLocalTime !== undefined && input.bedtimeLocalTime !== null) {
    if (!isValidLocalTimeString(input.bedtimeLocalTime)) {
      errors.push("bedtimeLocalTime must be a local \"HH:mm\" time");
    }
  }
  if (input.quietStart !== undefined && input.quietStart !== null && !isValidLocalTimeString(input.quietStart)) {
    errors.push("quietStart must be a local \"HH:mm\" time");
  }
  if (input.quietEnd !== undefined && input.quietEnd !== null && !isValidLocalTimeString(input.quietEnd)) {
    errors.push("quietEnd must be a local \"HH:mm\" time");
  }
  if (
    input.expectedRevision !== undefined &&
    input.expectedRevision !== null &&
    (typeof input.expectedRevision !== "number" || !Number.isInteger(input.expectedRevision))
  ) {
    errors.push("expectedRevision must be an integer");
  }
  if (!Array.isArray(input.meals)) {
    errors.push("meals must be an array");
    return errors;
  }
  if (input.meals.length > REMINDER_LIMITS.maxMeals) {
    errors.push(`at most ${REMINDER_LIMITS.maxMeals} meals may be scheduled`);
  }
  input.meals.forEach((meal, index) => {
    errors.push(...validateMealInput(meal as MealInput, index));
  });
  return errors;
}

export function validatePreferenceInput(input: PreferenceInput): string[] {
  const errors: string[] = [];
  if (!isIntegerInRange(input.leadMinutes, REMINDER_LIMITS.leadMinutes.min, REMINDER_LIMITS.leadMinutes.max)) {
    errors.push(`leadMinutes must be an integer between ${REMINDER_LIMITS.leadMinutes.min} and ${REMINDER_LIMITS.leadMinutes.max}`);
  }
  if (!isIntegerInRange(input.perMealCap, REMINDER_LIMITS.perMealCap.min, REMINDER_LIMITS.perMealCap.max)) {
    errors.push(`perMealCap must be an integer between ${REMINDER_LIMITS.perMealCap.min} and ${REMINDER_LIMITS.perMealCap.max}`);
  }
  if (!isIntegerInRange(input.dailyCap, REMINDER_LIMITS.dailyCap.min, REMINDER_LIMITS.dailyCap.max)) {
    errors.push(`dailyCap must be an integer between ${REMINDER_LIMITS.dailyCap.min} and ${REMINDER_LIMITS.dailyCap.max}`);
  }
  if (!isIntegerInRange(input.maxSnoozes, REMINDER_LIMITS.maxSnoozes.min, REMINDER_LIMITS.maxSnoozes.max)) {
    errors.push(`maxSnoozes must be an integer between ${REMINDER_LIMITS.maxSnoozes.min} and ${REMINDER_LIMITS.maxSnoozes.max}`);
  }
  if (!isIntegerInRange(input.snoozeMinutes, REMINDER_LIMITS.snoozeMinutes.min, REMINDER_LIMITS.snoozeMinutes.max)) {
    errors.push(`snoozeMinutes must be an integer between ${REMINDER_LIMITS.snoozeMinutes.min} and ${REMINDER_LIMITS.snoozeMinutes.max}`);
  }
  if (
    !isIntegerInRange(
      input.minSpacingMinutes,
      REMINDER_LIMITS.minSpacingMinutes.min,
      REMINDER_LIMITS.minSpacingMinutes.max,
    )
  ) {
    errors.push(
      `minSpacingMinutes must be an integer between ${REMINDER_LIMITS.minSpacingMinutes.min} and ${REMINDER_LIMITS.minSpacingMinutes.max}`,
    );
  }
  if (
    input.allowedTransports !== undefined &&
    input.allowedTransports !== null &&
    !Array.isArray(input.allowedTransports)
  ) {
    errors.push("allowedTransports must be an array");
  } else if (Array.isArray(input.allowedTransports)) {
    for (const transport of input.allowedTransports) {
      if (typeof transport !== "string" || transport.length === 0) {
        errors.push("allowedTransports entries must be non-empty strings");
      }
    }
  }
  return errors;
}

export interface ConsentRequestInput {
  version?: unknown;
  /** The user must have ticked the explicit enable. */
  acknowledged?: unknown;
}

/**
 * A client may only grant consent for the CURRENT policy version.
 * A forged or stale version is rejected here and again by the database
 * trigger, so the rule holds even if this validation is bypassed.
 */
export function validateConsentRequest(input: ConsentRequestInput, currentVersion: string): string[] {
  const errors: string[] = [];
  if (!isNonEmptyString(input.version, 64)) {
    errors.push("version is required");
  } else if (input.version !== currentVersion) {
    errors.push(`version must be the current consent version "${currentVersion}"`);
  }
  if (input.acknowledged !== true) {
    errors.push("the user must explicitly enable reminder planning");
  }
  return errors;
}

export interface OccurrenceActionInput {
  occurrenceKey?: unknown;
  action?: unknown;
  /** The idempotency key for the action. */
  actionKey?: unknown;
}

export function validateOccurrenceActionInput(input: OccurrenceActionInput): string[] {
  const errors: string[] = [];
  if (!isNonEmptyString(input.occurrenceKey, 128)) {
    errors.push("occurrenceKey is required");
  }
  if (input.action !== "skip" && input.action !== "snooze" && input.action !== "mark_done") {
    errors.push("action must be one of skip, snooze, mark_done");
  }
  if (!isNonEmptyString(input.actionKey, 128)) {
    errors.push("actionKey is required (idempotency key)");
  }
  return errors;
}

/** The plan-day request must name an explicit local date. */
export function validateLocalDateRequest(localDate: unknown): string[] {
  return isValidLocalDate(localDate) ? [] : ["localDate must be an explicit \"YYYY-MM-DD\" local date"];
}
