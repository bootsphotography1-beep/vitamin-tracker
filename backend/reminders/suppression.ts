// Suppression and cancellation reasons.
//
// Every "we did not notify" outcome carries one of these codes. The codes are
// the audit vocabulary shared by the planner, the outbox recheck and the UI.
//
// Source: docs/backend/meal-reminder-system-plan.md §6.6, extended with the
// v5 decisions (docs/design/v5/README.md): a DST-gap local time is SKIPPED,
// snooze is 15 minutes and allowed once, and a plan revision never resets
// the caps.

export const SUPPRESSION_REASONS = [
  // consent / permission
  "consent_missing",
  "consent_revoked",
  "consent_stale",
  "permission_denied",
  "outside_transport_scope",
  // plan / schedule freshness
  "schedule_changed",
  "plan_stale",
  "superseded",
  // time windows
  "quiet_hours",
  "bedtime_passed",
  "past_due",
  "missed_window",
  "nonexistent_local_time",
  "clock_skew",
  "offline",
  // user state
  "meal_already_logged",
  "meal_marked_done",
  "meal_skipped",
  "meal_disabled",
  "paused",
  // caps and spacing
  "daily_cap_reached",
  "per_meal_cap_reached",
  "spacing_violation",
  // content
  "no_candidate",
  "missing_data",
  // whole-plan states
  "no_schedule",
  "unsupported_timezone",
  // delivery mechanics
  "claim_expired",
  "retry_budget_exhausted",
  "ambiguous_transport_outcome",
] as const;

export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number];

const REASON_SET = new Set<string>(SUPPRESSION_REASONS);

export function isSuppressionReason(value: unknown): value is SuppressionReason {
  return typeof value === "string" && REASON_SET.has(value);
}

/**
 * Reasons that mean "the whole plan is off", not just one occurrence.
 * No opportunity may be produced while any of these holds.
 */
export const PLAN_LEVEL_REASONS: SuppressionReason[] = [
  "consent_missing",
  "consent_revoked",
  "consent_stale",
  "paused",
];

/** Reasons that are permanent for the occurrence (never retried). */
export const TERMINAL_REASONS: SuppressionReason[] = [
  "consent_missing",
  "consent_revoked",
  "consent_stale",
  "schedule_changed",
  "plan_stale",
  "superseded",
  "quiet_hours",
  "bedtime_passed",
  "past_due",
  "missed_window",
  "nonexistent_local_time",
  "meal_already_logged",
  "meal_marked_done",
  "meal_skipped",
  "meal_disabled",
  "paused",
  "daily_cap_reached",
  "per_meal_cap_reached",
  "spacing_violation",
  "no_candidate",
  "missing_data",
];

/** Human-readable copy for the "why didn't I get a reminder" surface. */
export const REASON_COPY: Record<SuppressionReason, string> = {
  consent_missing: "Reminders are off until you turn them on.",
  consent_revoked: "Reminder planning was turned off, so nothing was scheduled.",
  consent_stale: "The reminder terms changed, so the old permission no longer applies.",
  permission_denied: "Notifications are blocked for Mike, so nothing was shown.",
  outside_transport_scope: "This reminder cannot be delivered on this device.",
  schedule_changed: "Your schedule changed, so this reminder was replaced.",
  plan_stale: "This plan was out of date and was replaced.",
  superseded: "A newer plan replaced this one.",
  quiet_hours: "This fell inside your quiet hours, so it was not shown.",
  bedtime_passed: "This was after your bedtime, so it was not shown.",
  past_due: "This time had already passed, so it was not shown.",
  missed_window: "This was missed while the app was closed, so it was not shown later.",
  nonexistent_local_time: "That local time does not exist on this date, so it was skipped.",
  clock_skew: "Your device time looks off, so nothing was shown.",
  offline: "You were offline, so nothing was scheduled.",
  meal_already_logged: "You already logged this meal.",
  meal_marked_done: "You marked this meal as done.",
  meal_skipped: "You skipped this meal.",
  meal_disabled: "This meal is switched off.",
  paused: "Reminders are paused.",
  daily_cap_reached: "Today's reminder limit was already reached.",
  per_meal_cap_reached: "This meal already had its reminder.",
  spacing_violation: "This was too close to the previous reminder.",
  no_candidate: "There is no suitable food for this meal in the catalogue.",
  missing_data: "There is not enough information for this suggestion.",
  no_schedule: "No meals are saved yet.",
  unsupported_timezone: "Your saved timezone could not be resolved, so nothing was scheduled.",
  claim_expired: "The delivery attempt expired and was not retried.",
  retry_budget_exhausted: "The delivery could not be completed within the retry budget.",
  ambiguous_transport_outcome: "The delivery outcome was unclear, so it was not sent again.",
};
