/** Version keys for the planner.
 *
 *  Every plan carries these. Changing any of them changes the plan identity
 *  and invalidates work that was planned with the old versions. */

export const ALGORITHM_VERSION = "bloom-mealplan-1.0.0";
export const CATALOGUE_VERSION = "usda-sr-legacy-2018-04-v1";
export const EDUCATION_VERSION = "bloom-timing-education-1.0.0";

/** The consent policy version. A consent recorded against an older version
 *  is STALE and does not authorise a new plan.
 *
 *  This string is the ENFORCEMENT CONTRACT of the database: the consent
 *  trigger (supabase/migrations/202611160005_meal_reminders.sql) accepts
 *  only the current policy version, so the client must offer exactly the
 *  version the database holds. */
export const CONSENT_VERSION = "bloom-meal-reminders-2026-11-16-v1";

export const PLAN_VERSION = "bloom-plan-1.0.0";

/** The product heuristics the design approved. */
export const DEFAULT_LEAD_MINUTES = 60;
export const PER_MEAL_CAP = 1;
export const DAILY_CAP = 3;

/** Snooze: 15 minutes, at most once per occurrence (v5 design value —
 *  it supersedes the 30-minute research proposal). */
export const SNOOZE_MINUTES = 15;
export const MAX_SNOOZES = 1;

/** Bounds for the user-editable lead time, in minutes. */
export const MIN_LEAD_MINUTES = 5;
export const MAX_LEAD_MINUTES = 240;

/** How close to bedtime counts as "the bedtime window" for tone staging.
 *  It is a behavioural window (a light snack near bed is fine) — never a
 *  nutrient-timing rule and never a "heavy meal" classification. */
export const BEDTIME_WINDOW_HOURS = 3;
