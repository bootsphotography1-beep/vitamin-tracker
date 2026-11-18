// The outbox: a transactional claim -> recheck -> expire interface.
//
// WHAT THIS IS
//   A typed interface plus a pure state machine for the delivery queue. It is
//   NOT a running worker. There is no live push worker in this repository and
//   no provider is configured (docs/backend/meal-reminder-system-plan.md §6.12,
//   §7.5).
//
// THE TRANSACTION (implemented server-side with service_role; the steps below
// are the contract an Edge Function must follow)
//   BEGIN
//     select ... from reminder_outbox
//      where state = 'pending' and scheduled_for_utc <= now()
//      order by scheduled_for_utc, id
//      for update skip locked limit n
//     update ... set state='claimed', claim_token=?, claim_expires_at=now()+interval
//      where id = any(?) and state='pending'
//     -- recheck every claimed row inside the SAME transaction
//     --   pass -> keep 'claimed'
//     --   fail -> update state='suppressed', reason_code=?
//   COMMIT
//   ... then hand the claimed rows to the transport ...
//   update ... set state='delivered' | 'expired' | 'ambiguous', outcome=?
//
// HONESTY RULES
//   • NO exactly-once remote delivery is claimed. The unique key makes the
//     QUEUE idempotent; the network is not.
//   • An AMBIGUOUS transport outcome (the request may or may not have been
//     delivered) is recorded as `ambiguous` and is NEVER auto-retried. It needs
//     explicit reconciliation, because retrying could double-notify a user.
//   • Retries are BOUNDED. A retry storm is how duplicate alerts happen.

import type { PermissionState, TransportCapability } from "../types/index";
import { localTimeOfInstant, minutesOfDay, isAfterBedtime, isWithinQuietHours } from "./local-time";
import type { SuppressionReason } from "./suppression";
import type { ReminderConsentSnapshot, ReminderVersionKeys } from "./types";

export type OutboxState = "pending" | "claimed" | "delivered" | "suppressed" | "expired" | "ambiguous";

export interface OutboxJob {
  id: string;
  ownerId: string;
  planId: string;
  occurrenceId: string;
  /** The stable delivery idempotency key. Unique across owners and revisions. */
  opportunityKey: string;
  scheduledForUtc: string;
  state: OutboxState;
  attempts: number;
  claimToken?: string | null;
  claimExpiresAt?: string | null;
  snoozeIndex: number;
  reasonCode?: string | null;
}

export type DeliveryOutcome = "delivered" | "failed_retryable" | "failed_terminal" | "ambiguous_unknown";

export interface DeliveryAttempt {
  outboxId: string;
  ownerId: string;
  attemptNo: number;
  transport: string;
  outcome: DeliveryOutcome;
  reasonCode?: string;
  idempotencyKey: string;
  occurredAt: string;
}

/** Bounded retry budget. The plan allows at most 2 retries (3 attempts total). */
export const MAX_DELIVERY_ATTEMPTS = 3;

export interface ClaimOptions {
  now: string;
  limit: number;
  /** How long a claim stays valid before another tick may take the row. */
  claimTtlSeconds: number;
  maxAttempts?: number;
}

export interface ClaimSelection {
  claimable: OutboxJob[];
  /** Rows that could not be claimed, with the reason. */
  rejected: Array<{ id: string; reason: SuppressionReason }>;
  /** Rows another worker currently holds a live claim on. Not an error. */
  busy: OutboxJob[];
}

/**
 * Select the jobs a dispatcher tick may claim.
 *
 * A job is claimable when it is `pending`, its scheduled instant has arrived
 * and it has retry budget left. A `claimed` row whose claim expired is
 * reclaimable, but only while the retry budget allows it.
 */
export function selectClaimableJobs(jobs: OutboxJob[], options: ClaimOptions): ClaimSelection {
  const maxAttempts = options.maxAttempts ?? MAX_DELIVERY_ATTEMPTS;
  const nowMs = Date.parse(options.now);
  const claimable: OutboxJob[] = [];
  const rejected: ClaimSelection["rejected"] = [];
  const busy: OutboxJob[] = [];

  const candidates = jobs
    .filter((job) => job.state === "pending" || job.state === "claimed")
    .sort((a, b) => {
      const delta = Date.parse(a.scheduledForUtc) - Date.parse(b.scheduledForUtc);
      if (delta !== 0) return delta;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

  for (const job of candidates) {
    if (claimable.length >= options.limit) break;
    if (job.state === "claimed") {
      const expires = job.claimExpiresAt ? Date.parse(job.claimExpiresAt) : Number.NaN;
      if (!Number.isFinite(expires) || expires > nowMs) {
        busy.push(job);
        continue;
      }
    }
    if (job.attempts >= maxAttempts) {
      rejected.push({ id: job.id, reason: "retry_budget_exhausted" });
      continue;
    }
    if (Date.parse(job.scheduledForUtc) > nowMs) continue;
    claimable.push(job);
  }

  return { claimable, rejected, busy };
}

/**
 * Expire claims whose lease ran out.
 * A row returns to `pending` while it still has retry budget; otherwise it
 * becomes `expired`. Nothing is delivered late and nothing is retried forever.
 */
export function expireStaleClaims(
  jobs: OutboxJob[],
  now: string,
  maxAttempts: number = MAX_DELIVERY_ATTEMPTS,
): OutboxJob[] {
  const nowMs = Date.parse(now);
  return jobs.map((job) => {
    if (job.state !== "claimed") return job;
    const expires = job.claimExpiresAt ? Date.parse(job.claimExpiresAt) : Number.NaN;
    if (!Number.isFinite(expires) || expires > nowMs) return job;
    if (job.attempts >= maxAttempts) {
      return { ...job, state: "expired" as OutboxState, reasonCode: "retry_budget_exhausted" };
    }
    return { ...job, state: "pending" as OutboxState, claimToken: null, claimExpiresAt: null };
  });
}

export type MealDeliveryState = "active" | "logged" | "done" | "skipped" | "disabled";

export interface RecheckContext {
  now: string;
  /** False when the owner no longer exists. */
  ownerExists: boolean;
  consent: ReminderConsentSnapshot;
  /** The schedule revision that is live right now. */
  liveScheduleRevision: number;
  /** The schedule revision the plan was built from. */
  planScheduleRevision: number;
  liveVersionKeys: ReminderVersionKeys;
  planVersionKeys: ReminderVersionKeys;
  permission: PermissionState;
  transportCapability: TransportCapability;
  timezone: string;
  quietStart?: string;
  quietEnd?: string;
  bedtimeLocalTime?: string;
  mealState: MealDeliveryState;
  dailyCapReached: boolean;
  perMealCapReached: boolean;
  spacingViolation: boolean;
  /**
   * How late a delivery may be and still count. Keep this at or below the
   * dispatcher poll interval: a larger window would turn a missed reminder
   * into a catch-up burst, which is forbidden.
   */
  pastDueToleranceSeconds?: number;
}

export type RecheckDecision =
  | { decision: "deliver" }
  | { decision: "suppress"; reason: SuppressionReason };

/**
 * The delivery-time recheck. Every delivery passes through it; there is no
 * path that delivers a payload without passing all of the checks.
 *
 * The order is fixed so that the recorded reason is stable and auditable.
 */
export function evaluateRecheck(job: OutboxJob, context: RecheckContext): RecheckDecision {
  // 1. Ownership
  if (!context.ownerExists) return { decision: "suppress", reason: "plan_stale" };

  // 2. Consent (current version, not revoked)
  if (context.consent.status === "revoked") return { decision: "suppress", reason: "consent_revoked" };
  if (context.consent.status !== "granted") return { decision: "suppress", reason: "consent_missing" };
  if (!context.consent.grantedVersion || context.consent.grantedVersion !== context.consent.currentVersion) {
    return { decision: "suppress", reason: "consent_stale" };
  }

  // 3. Schedule revision
  if (context.liveScheduleRevision !== context.planScheduleRevision) {
    return { decision: "suppress", reason: "schedule_changed" };
  }

  // 4. Plan freshness (catalogue and registry versions)
  if (
    context.liveVersionKeys.catalogueVersion !== context.planVersionKeys.catalogueVersion ||
    context.liveVersionKeys.educationRegistryVersion !== context.planVersionKeys.educationRegistryVersion ||
    context.liveVersionKeys.timingRegistryVersion !== context.planVersionKeys.timingRegistryVersion ||
    context.liveVersionKeys.algorithmVersion !== context.planVersionKeys.algorithmVersion
  ) {
    return { decision: "suppress", reason: "plan_stale" };
  }

  // 5. Transport capability and permission
  if (context.transportCapability === "unavailable") {
    return { decision: "suppress", reason: "outside_transport_scope" };
  }
  if (context.permission === "denied" || context.permission === "revoked") {
    return { decision: "suppress", reason: "permission_denied" };
  }
  if (
    context.transportCapability === "preview_only" ||
    context.permission === "preview_only" ||
    context.permission === "off" ||
    context.permission === "pending" ||
    context.permission === "unsupported"
  ) {
    return { decision: "suppress", reason: "outside_transport_scope" };
  }

  // 6. Quiet hours and bedtime
  const localMinutes = minutesOfDay(localTimeOfInstant(new Date(job.scheduledForUtc), context.timezone));
  if (localMinutes !== null && isWithinQuietHours(localMinutes, context.quietStart, context.quietEnd)) {
    return { decision: "suppress", reason: "quiet_hours" };
  }
  const bedtimeMinutes = minutesOfDay(context.bedtimeLocalTime ?? "");
  if (localMinutes !== null && isAfterBedtime(localMinutes, bedtimeMinutes)) {
    return { decision: "suppress", reason: "bedtime_passed" };
  }

  // 7. Diary / meal state
  if (context.mealState === "logged") return { decision: "suppress", reason: "meal_already_logged" };
  if (context.mealState === "done") return { decision: "suppress", reason: "meal_marked_done" };
  if (context.mealState === "skipped") return { decision: "suppress", reason: "meal_skipped" };
  if (context.mealState === "disabled") return { decision: "suppress", reason: "meal_disabled" };

  // 8. Caps and spacing
  if (context.dailyCapReached) return { decision: "suppress", reason: "daily_cap_reached" };
  if (context.perMealCapReached) return { decision: "suppress", reason: "per_meal_cap_reached" };
  if (context.spacingViolation) return { decision: "suppress", reason: "spacing_violation" };

  // 9. Past due. A missed window is dropped, never delivered late.
  const tolerance = context.pastDueToleranceSeconds ?? 0;
  const nowMs = Date.parse(context.now);
  if (Number.isFinite(nowMs) && nowMs - Date.parse(job.scheduledForUtc) > tolerance * 1000) {
    return { decision: "suppress", reason: "missed_window" };
  }

  return { decision: "deliver" };
}

export interface AttemptResult {
  state: OutboxState;
  attempts: number;
  /** Whether the dispatcher may try again automatically. */
  retryable: boolean;
  reasonCode?: SuppressionReason;
}

/**
 * The state after one transport attempt.
 *
 * `ambiguous_unknown` is TERMINAL for the automatic path: the request may or
 * may not have reached the device, and retrying could double-notify a user.
 * It is represented explicitly so it can be reconciled deliberately.
 */
export function nextStateAfterAttempt(
  job: OutboxJob,
  outcome: DeliveryOutcome,
  maxAttempts: number = MAX_DELIVERY_ATTEMPTS,
  reasonCode?: SuppressionReason,
): AttemptResult {
  const attempts = job.attempts + 1;
  switch (outcome) {
    case "delivered":
      return { state: "delivered", attempts, retryable: false };
    case "failed_retryable":
      if (attempts >= maxAttempts) {
        return { state: "expired", attempts, retryable: false, reasonCode: reasonCode ?? "retry_budget_exhausted" };
      }
      return { state: "pending", attempts, retryable: true, reasonCode };
    case "failed_terminal":
      return { state: "suppressed", attempts, retryable: false, reasonCode: reasonCode ?? "missing_data" };
    case "ambiguous_unknown":
      return { state: "ambiguous", attempts, retryable: false, reasonCode: reasonCode ?? "ambiguous_transport_outcome" };
  }
}

/**
 * The storage interface an Edge Function (or any server component) must
 * implement with service_role. There is no client-facing equivalent.
 */
export interface OutboxTransaction {
  selectDue(now: string, limit: number): Promise<OutboxJob[]>;
  claim(ids: string[], claimToken: string, claimExpiresAt: string): Promise<number>;
  /** Suppress each row with ITS OWN reason. */
  suppress(items: Array<{ id: string; reason: SuppressionReason }>): Promise<void>;
  complete(id: string, result: AttemptResult, deliveredAt?: string): Promise<void>;
  recordAttempt(attempt: DeliveryAttempt): Promise<void>;
}

export interface OutboxStore {
  /** Runs `body` in a single transaction. */
  transaction<T>(body: (tx: OutboxTransaction) => Promise<T>): Promise<T>;
}

/**
 * The reference claim flow, expressed against the interface above.
 * It performs the eight recheck checks inside the SAME transaction as the
 * claim, so a row is never handed to a transport while a suppression applies.
 */
export async function claimDueAndRecheck(
  store: OutboxStore,
  options: ClaimOptions,
  recheck: (job: OutboxJob) => Promise<RecheckDecision>,
): Promise<{ claimed: OutboxJob[]; suppressed: Array<{ id: string; reason: SuppressionReason }> }> {
  const claimToken = `claim_${Math.random().toString(16).slice(2)}${Date.now().toString(16)}`;
  const claimExpiresAt = new Date(
    Date.parse(options.now) + options.claimTtlSeconds * 1000,
  ).toISOString();

  return store.transaction(async (tx) => {
    const due = await tx.selectDue(options.now, options.limit);
    const selection = selectClaimableJobs(due, options);
    const ids = selection.claimable.map((job) => job.id);
    const claimedIds = new Set(ids);
    const claimed = selection.claimable.filter((job) => claimedIds.has(job.id));
    if (ids.length > 0) {
      await tx.claim(ids, claimToken, claimExpiresAt);
    }

    const suppressed: Array<{ id: string; reason: SuppressionReason }> = [];
    const passing: OutboxJob[] = [];
    for (const job of claimed) {
      const decision = await recheck(job);
      if (decision.decision === "deliver") {
        passing.push(job);
      } else {
        suppressed.push({ id: job.id, reason: decision.reason });
      }
    }
    if (suppressed.length > 0) {
      await tx.suppress(suppressed);
    }
    return { claimed: passing, suppressed };
  });
}
