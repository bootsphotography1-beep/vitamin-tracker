// Export and deletion shapes for the reminder state.
//
// The owner export contains the SCHEDULE, the meals, the timezone, bedtime,
// quiet hours, the caps and the consent record. It does NOT contain plans or
// outbox rows: those are derived and operational, and the plan documents
// (docs/backend/meal-reminder-system-plan.md §7.6) exclude them from the
// default export.
//
// Deletion is a CASCADE in the database: every reminder table references
// auth.users (or another reminder table) `on delete cascade`, so removing the
// owner removes the whole scheduling state. The table list below is what an
// account-deletion job should verify.

import type { ReminderConsentSnapshot } from "./types";
import type { ReminderPreference, ReminderSchedule } from "../types/index";

export interface ReminderExportPayload {
  schedule: {
    id: string;
    timezone: string;
    bedtimeLocalTime?: string;
    quietStart?: string;
    quietEnd?: string;
    revision: number;
    meals: Array<{
      id: string;
      name: string;
      role?: string;
      localTime: string;
      dayOffset: 0 | 1;
      sortOrder: number;
      enabled: boolean;
    }>;
  };
  preferences: ReminderPreference;
  consent: ReminderConsentSnapshot;
  /** Occurrences the user handled, for the audit record. */
  handledOccurrences: Array<{
    occurrenceKey: string;
    localDate: string;
    status: string;
    handledReason?: string;
  }>;
}

/** Build the export payload. */
export function buildReminderExport(input: {
  schedule: ReminderSchedule;
  preferences: ReminderPreference;
  consent: ReminderConsentSnapshot;
  handledOccurrences?: ReminderExportPayload["handledOccurrences"];
}): ReminderExportPayload {
  return {
    schedule: {
      id: input.schedule.id,
      timezone: input.schedule.timezone,
      bedtimeLocalTime: input.schedule.bedtimeLocalTime,
      quietStart: input.schedule.quietStart,
      quietEnd: input.schedule.quietEnd,
      revision: input.schedule.revision,
      meals: input.schedule.meals.map((meal) => ({
        id: meal.id,
        name: meal.name,
        role: meal.role,
        localTime: meal.localTime,
        dayOffset: meal.dayOffset,
        sortOrder: meal.sortOrder,
        enabled: meal.enabled,
      })),
    },
    preferences: input.preferences,
    consent: input.consent,
    handledOccurrences: input.handledOccurrences ?? [],
  };
}

/**
 * Every table that holds reminder scheduling state, in cascade order.
 * An account-deletion job must find zero rows in all of them afterwards.
 */
export const REMINDER_STATE_TABLES = [
  "reminder_outbox_attempts",
  "reminder_outbox",
  "reminder_occurrence_actions",
  "reminder_occurrences",
  "reminder_plans",
  "reminder_meals",
  "reminder_preferences",
  "reminder_schedules",
] as const;

/**
 * Tables that are not part of the reminder scheduling state.
 *
 * NOTE (accuracy): `consents.user_id` references `auth.users(id) ON DELETE
 * CASCADE` in the existing schema, so a full account deletion removes the
 * consent rows as well. The append-only intent in the architecture plan
 * applies to how a consent row is amended (a revocation is recorded, a row is
 * never rewritten), not to a retention promise for the table.
 */
export const REMINDER_RETAINED_TABLES = ["consents"] as const;
