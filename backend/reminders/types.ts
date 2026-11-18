// Reminder domain types (server side).
//
// These build on the canonical contracts in backend/types/index.ts. They are
// consumed by the planner, the outbox state machine, the validation layer and
// (as a mirror) by the frontend planner.

import type {
  MealOpportunityStage,
  PrivateNotificationPayload,
  ReminderMeal,
  ReminderPreference,
  ReminderRole,
  ReminderSchedule,
} from "../types/index";

export type { MealOpportunityStage, PrivateNotificationPayload, ReminderMeal, ReminderPreference, ReminderRole, ReminderSchedule };

/** The consent sub-states for the reminder planning consent. */
export type ReminderConsentStatus =
  | "not_requested"
  | "requested"
  | "granted"
  | "stale"
  | "revoked";

export interface ReminderConsentSnapshot {
  status: ReminderConsentStatus;
  /** The consent policy version the user granted, when there is one. */
  grantedVersion?: string;
  /** The version Bloom currently requires. */
  currentVersion: string;
  revokedAt?: string;
}

/** The versions that make a plan auditable. Changing any of them changes the plan identity. */
export interface ReminderVersionKeys {
  algorithmVersion: string;
  planVersion: string;
  catalogueVersion: string;
  educationRegistryVersion: string;
  timingRegistryVersion: string;
}

/** One meal occurrence on one local date. */
export interface ReminderOccurrence {
  /** STABLE logical key: owner + meal + local date. Survives plan revisions. */
  occurrenceKey: string;
  mealId: string;
  mealName: string;
  role?: ReminderRole;
  /** The local date the meal actually falls on (plan day + dayOffset). */
  localDate: string;
  /** The plan day this occurrence was materialised from. */
  planDate: string;
  localTime: string;
  dayOffset: 0 | 1;
  /** ISO UTC instant of the meal. */
  plannedForUtc: string;
  /** ISO UTC instant the reminder is due (planned minus lead). */
  reminderForUtc: string;
  dstResolution: "exact" | "ambiguous_first_occurrence" | "nonexistent_skipped";
  stage: MealOpportunityStage;
}

/** The persisted state of an occurrence, as read back from the database. */
export interface ExistingOccurrence {
  occurrenceKey: string;
  localDate: string;
  /** The local time the meal falls on. Used for the per-meal (duplicate time) cap. */
  localTime?: string;
  status: "open" | "snoozed" | "handled" | "skipped" | "suppressed";
  handledReason?: "logged" | "done" | "skipped";
  snoozeCount: number;
  /** Reminder instants already scheduled for this occurrence (primary + snoozes). */
  scheduledReminderInstants: string[];
}

/** A candidate food suggestion for an occurrence, resolved by the caller. */
export interface OpportunityContent {
  foodId: string;
  name: string;
  qualifier?: string;
  servingLabel: string;
  grams: number;
  fdcId?: number;
  catalogueVersion: string;
  focusNutrientId?: string;
  /** Known contribution for the chosen serving; null when the source does not report it. */
  focusContribution?: number | null;
  focusUnit?: string;
  focusContributionPct?: number | null;
  educationEntryKeys?: string[];
}

/**
 * The caller injects the catalogue-facing half of the planner.
 * Bloom's existing catalogue logic lives in src/lib/recommendations.ts and
 * src/lib/nutrition.ts and is NOT re-implemented here.
 */
export type CandidateResolver = (occurrence: ReminderOccurrence) => OpportunityContent | null;

/** What the diary already contains for a local date. */
export interface DiarySnapshot {
  localDate: string;
  /** Meal slots the user already logged. */
  loggedMeals: ReminderRole[];
}

export interface PlanInput {
  ownerId: string;
  /** The plan day, "YYYY-MM-DD", in the schedule's timezone. */
  localDate: string;
  schedule: ReminderSchedule;
  preferences: ReminderPreference;
  consent: ReminderConsentSnapshot;
  versions: ReminderVersionKeys;
  diary?: DiarySnapshot;
  /** Occurrences already known for this owner (from earlier plan revisions). */
  existing: ExistingOccurrence[];
  /** Optional catalogue resolver. When absent, the plan carries no food content. */
  resolveContent?: CandidateResolver;
}

export interface PlannedOpportunity {
  opportunityId: string;
  occurrenceKey: string;
  mealId: string;
  mealName: string;
  occurrenceLocalDate: string;
  localTime: string;
  dayOffset: 0 | 1;
  plannedForUtc: string;
  reminderForUtc: string;
  /**
   * "nonexistent_skipped" never reaches a planned opportunity: the planner
   * suppresses that occurrence before it is planned. The union is kept so the
   * resolution is never silently rewritten.
   */
  dstResolution: "exact" | "ambiguous_first_occurrence" | "nonexistent_skipped";
  stage: MealOpportunityStage;
  /** The stable delivery idempotency key for the outbox row. */
  deliveryKey: string;
  /** The ONLY thing that may leave the device. */
  payload: PrivateNotificationPayload;
  content?: OpportunityContent;
}

export interface SuppressedOccurrence {
  occurrenceKey: string;
  mealId: string;
  occurrenceLocalDate: string;
  reason: string;
  detail?: string;
}

export interface PlanResult {
  ownerId: string;
  localDate: string;
  versions: ReminderVersionKeys;
  inputRevision: string;
  payloadHash: string;
  opportunities: PlannedOpportunity[];
  suppressed: SuppressedOccurrence[];
  /** Reasons that applied to the whole plan rather than to one occurrence. */
  planLevelReason?: string;
}

export interface SnoozeRequest {
  occurrenceKey: string;
  /** The occurrence's current reminder instant. */
  currentReminderForUtc: string;
  /** How many snoozes have already been used for this occurrence. */
  snoozeCount: number;
  /** The meal's planned instant. A snooze may not move past the meal. */
  plannedForUtc: string;
}

export type SnoozeRejectionReason =
  | "snooze_limit_reached"
  | "snooze_after_meal"
  | "snooze_crosses_quiet_hours"
  | "snooze_crosses_bedtime"
  | "occurrence_not_found"
  | "occurrence_already_handled";

export interface SnoozeDecision {
  allowed: boolean;
  reason?: SnoozeRejectionReason;
  /** The new reminder instant, when allowed. */
  newReminderForUtc?: string;
  /** The snooze index (1-based) that the new outbox row will carry. */
  snoozeIndex?: number;
  /** The delivery idempotency key for the snoozed row. */
  deliveryKey?: string;
}
