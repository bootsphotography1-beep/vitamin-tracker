// The deterministic reminder planner.
//
// PURE: no clock reads, no I/O, no randomness. The target local date is always
// an explicit input, so planning a past date reproduces the original run
// exactly.
//
// WHAT THIS PLANNER DECIDES
//   • which meal occurrences exist on a local date (explicit dayOffset),
//   • when each reminder is due (lead time), in real IANA timezone terms,
//   • which occurrences are SUPPRESSED and why (consent, quiet hours,
//     bedtime, caps, spacing, already-logged, DST gaps, missing content),
//   • the stable occurrence key and the stable delivery idempotency key.
//
// WHAT THIS PLANNER DOES NOT DECIDE
//   • which food to suggest. That half of the engine lives in the existing
//     catalogue code (src/lib/recommendations.ts, src/lib/nutrition.ts) and is
//     injected through `resolveContent`, so it is never re-implemented here.

import { hashJson } from "./hash";
import {
  addLocalDays,
  isAfterBedtime,
  isSupportedTimezone,
  isWithinQuietHours,
  localTimeOfInstant,
  minutesOfDay,
  resolveLocalTime,
} from "./local-time";
import { buildPrivatePayload, deliveryKey, occurrenceKey, opportunityId } from "./occurrence-key";
import type { SuppressionReason } from "./suppression";
import type {
  ExistingOccurrence,
  PlanInput,
  PlanResult,
  PlannedOpportunity,
  ReminderOccurrence,
  SnoozeDecision,
  SnoozeRequest,
} from "./types";

const DEFAULT_LEAD_MINUTES = 60;

export interface MaterializeOptions {
  localDate: string;
  timezone: string;
  leadMinutes: number;
  bedtimeLocalTime?: string;
}

/**
 * Materialise the meal occurrences for a plan day.
 * A meal with dayOffset 1 falls on the NEXT local date — always explicit.
 */
export function materializeOccurrences(
  meals: PlanInput["schedule"]["meals"],
  options: MaterializeOptions,
): { occurrences: ReminderOccurrence[]; suppressed: Array<{ mealId: string; reason: SuppressionReason; detail?: string }> } {
  const occurrences: ReminderOccurrence[] = [];
  const suppressed: Array<{ mealId: string; reason: SuppressionReason; detail?: string }> = [];

  const sorted = [...meals].sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  for (const meal of sorted) {
    if (!meal.enabled) {
      suppressed.push({ mealId: meal.id, reason: "meal_disabled" });
      continue;
    }
    const occurrenceLocalDate = addLocalDays(options.localDate, meal.dayOffset);
    const resolved = resolveLocalTime(occurrenceLocalDate, meal.localTime, options.timezone);
    if (resolved.status === "invalid") {
      suppressed.push({ mealId: meal.id, reason: "missing_data", detail: resolved.message });
      continue;
    }
    if (resolved.status === "nonexistent") {
      suppressed.push({ mealId: meal.id, reason: "nonexistent_local_time", detail: resolved.message });
      continue;
    }
    const plannedMs = Date.parse(resolved.utcInstant);
    const reminderMs = plannedMs - options.leadMinutes * 60_000;
    occurrences.push({
      occurrenceKey: "",
      mealId: meal.id,
      mealName: meal.name,
      role: meal.role,
      localDate: occurrenceLocalDate,
      planDate: options.localDate,
      localTime: meal.localTime,
      dayOffset: meal.dayOffset,
      plannedForUtc: new Date(plannedMs).toISOString(),
      reminderForUtc: new Date(reminderMs).toISOString(),
      dstResolution:
        resolved.resolution === "ambiguous_first_occurrence"
          ? "ambiguous_first_occurrence"
          : "exact",
      stage: "mid_day",
    });
  }

  // Stable ordering: by planned instant, then configured order, then meal id.
  occurrences.sort((a, b) => {
    const delta = Date.parse(a.plannedForUtc) - Date.parse(b.plannedForUtc);
    if (delta !== 0) return delta;
    if (a.mealId !== b.mealId) return a.mealId < b.mealId ? -1 : 1;
    return 0;
  });

  // Tone stage: a function of the configured meal order and how many meals
  // remain — NEVER of the wall clock.
  occurrences.forEach((occurrence, index) => {
    const remaining = occurrences.length - index - 1;
    occurrence.stage =
      remaining === 0 ? "final_meal" : remaining === 1 ? "last_meal" : index === 0 ? "first_meal" : "mid_day";
  });

  return { occurrences, suppressed };
}

/**
 * Plan the reminder opportunities for one local date.
 */
export function planReminderOpportunities(input: PlanInput): PlanResult {
  const versions = input.versions;
  const base: PlanResult = {
    ownerId: input.ownerId,
    localDate: input.localDate,
    versions,
    inputRevision: "",
    payloadHash: "",
    opportunities: [],
    suppressed: [],
  };

  // ---- 1. Consent gate. Reminders stay OFF until the user has saved a
  // schedule AND explicitly enabled planning with the CURRENT consent version.
  const consent = input.consent;
  if (consent.status === "revoked") {
    return { ...base, inputRevision: hashJson(inputSummary(input)), payloadHash: hashJson([]), planLevelReason: "consent_revoked" };
  }
  if (consent.status !== "granted") {
    return { ...base, inputRevision: hashJson(inputSummary(input)), payloadHash: hashJson([]), planLevelReason: "consent_missing" };
  }
  if (!consent.grantedVersion || consent.grantedVersion !== consent.currentVersion) {
    return { ...base, inputRevision: hashJson(inputSummary(input)), payloadHash: hashJson([]), planLevelReason: "consent_stale" };
  }

  // ---- 2. The schedule must be usable. An unresolvable zone fails closed.
  if (!isSupportedTimezone(input.schedule.timezone)) {
    return {
      ...base,
      inputRevision: hashJson(inputSummary(input)),
      payloadHash: hashJson([]),
      planLevelReason: "unsupported_timezone",
    };
  }
  if (input.schedule.meals.length === 0) {
    return { ...base, inputRevision: hashJson(inputSummary(input)), payloadHash: hashJson([]), planLevelReason: "no_schedule" };
  }

  const preferences = input.preferences;
  const leadMinutes = preferences.leadMinutes > 0 ? preferences.leadMinutes : DEFAULT_LEAD_MINUTES;
  const timezone = input.schedule.timezone;
  const bedtimeMinutes = minutesOfDay(input.schedule.bedtimeLocalTime ?? "");

  // ---- 3. Materialise the occurrences.
  const { occurrences, suppressed: materialisationSuppressed } = materializeOccurrences(input.schedule.meals, {
    localDate: input.localDate,
    timezone,
    leadMinutes,
    bedtimeLocalTime: input.schedule.bedtimeLocalTime,
  });

  const suppressed: PlanResult["suppressed"] = materialisationSuppressed.map((entry) => ({
    occurrenceKey: "",
    mealId: entry.mealId,
    occurrenceLocalDate: input.localDate,
    reason: entry.reason,
    detail: entry.detail,
  }));

  // ---- 4. State carried over from earlier plan revisions.
  const existingByKey = new Map<string, ExistingOccurrence>();
  for (const existing of input.existing) existingByKey.set(existing.occurrenceKey, existing);

  // Daily budget: occurrences that already hold (or hold) a delivery.
  const dailyBudget = new Map<string, number>();
  const mealTimeBudget = new Map<string, number>();
  const scheduledInstants: number[] = [];
  for (const existing of input.existing) {
    if (existing.status !== "open" && existing.status !== "snoozed") continue;
    dailyBudget.set(existing.localDate, (dailyBudget.get(existing.localDate) ?? 0) + 1);
    if (existing.localTime) {
      const key = `${existing.localDate}|${existing.localTime}`;
      mealTimeBudget.set(key, (mealTimeBudget.get(key) ?? 0) + 1);
    }
    for (const instant of existing.scheduledReminderInstants) scheduledInstants.push(Date.parse(instant));
  }
  scheduledInstants.sort((a, b) => a - b);

  const opportunities: PlannedOpportunity[] = [];

  for (const occurrence of occurrences) {
    const key = occurrenceKey(input.ownerId, occurrence.mealId, occurrence.localDate);
    occurrence.occurrenceKey = key;
    const existing = existingByKey.get(key);

    const reject = (reason: SuppressionReason, detail?: string) => {
      suppressed.push({
        occurrenceKey: key,
        mealId: occurrence.mealId,
        occurrenceLocalDate: occurrence.localDate,
        reason,
        detail,
      });
    };

    // ---- 4a. An occurrence that was already handled is never delivered again.
    if (existing) {
      if (existing.status === "handled") {
        reject(existing.handledReason === "done" ? "meal_marked_done" : "meal_already_logged");
        continue;
      }
      if (existing.status === "skipped") {
        reject("meal_skipped");
        continue;
      }
    }

    // ---- 4b. Already logged for this meal slot.
    if (occurrence.role && input.diary?.loggedMeals.includes(occurrence.role)) {
      reject("meal_already_logged");
      continue;
    }

    // ---- 4c. Bedtime. The planned meal and the reminder instant must both
    // be before the bedtime boundary.
    const plannedLocalMinutes = minutesOfDay(localTimeOfInstant(new Date(occurrence.plannedForUtc), timezone));
    const reminderLocalMinutes = minutesOfDay(localTimeOfInstant(new Date(occurrence.reminderForUtc), timezone));
    if (plannedLocalMinutes !== null && isAfterBedtime(plannedLocalMinutes, bedtimeMinutes)) {
      reject("bedtime_passed");
      continue;
    }
    if (reminderLocalMinutes !== null && isAfterBedtime(reminderLocalMinutes, bedtimeMinutes)) {
      reject("bedtime_passed");
      continue;
    }

    // ---- 4d. Quiet hours. Suppressed, never deferred.
    if (isWithinQuietHours(reminderLocalMinutes ?? -1, input.schedule.quietStart, input.schedule.quietEnd)) {
      reject("quiet_hours");
      continue;
    }

    // ---- 4e. Per-meal cap (duplicate wall-clock times share the budget).
    const mealTimeKey = `${occurrence.localDate}|${occurrence.localTime}`;
    const alreadyCounted =
      existing !== undefined && (existing.status === "open" || existing.status === "snoozed");
    if (!alreadyCounted && (mealTimeBudget.get(mealTimeKey) ?? 0) >= preferences.perMealCap) {
      reject("per_meal_cap_reached");
      continue;
    }

    // ---- 4f. Daily cap. Counted against occurrences that already hold a
    // delivery, so a replan can never reset the cap.
    if (!alreadyCounted && (dailyBudget.get(occurrence.localDate) ?? 0) >= preferences.dailyCap) {
      reject("daily_cap_reached");
      continue;
    }

    // ---- 4g. Minimum spacing between deliveries.
    const ownInstants = new Set((existing?.scheduledReminderInstants ?? []).map((i) => Date.parse(i)));
    const reminderMs = Date.parse(occurrence.reminderForUtc);
    const spacingMinutes = preferences.minSpacingMinutes;
    if (spacingMinutes > 0) {
      const conflicting = scheduledInstants.some(
        (instant) => !ownInstants.has(instant) && Math.abs(instant - reminderMs) < spacingMinutes * 60_000,
      );
      if (conflicting) {
        reject("spacing_violation");
        continue;
      }
    }

    // ---- 4h. Content. No candidate means no notification.
    const content = input.resolveContent ? input.resolveContent(occurrence) : undefined;
    if (input.resolveContent && content === null) {
      reject("no_candidate");
      continue;
    }

    // ---- 5. Commit the budget.
    if (!alreadyCounted) {
      dailyBudget.set(occurrence.localDate, (dailyBudget.get(occurrence.localDate) ?? 0) + 1);
      mealTimeBudget.set(mealTimeKey, (mealTimeBudget.get(mealTimeKey) ?? 0) + 1);
    }
    scheduledInstants.push(reminderMs);

    const opId = opportunityId(input.ownerId, occurrence.mealId, occurrence.localDate);
    opportunities.push({
      opportunityId: opId,
      occurrenceKey: key,
      mealId: occurrence.mealId,
      mealName: occurrence.mealName,
      occurrenceLocalDate: occurrence.localDate,
      localTime: occurrence.localTime,
      dayOffset: occurrence.dayOffset,
      plannedForUtc: occurrence.plannedForUtc,
      reminderForUtc: occurrence.reminderForUtc,
      dstResolution: occurrence.dstResolution,
      stage: occurrence.stage,
      deliveryKey: deliveryKey(input.ownerId, occurrence.mealId, occurrence.localDate, "primary", 0),
      payload: buildPrivatePayload(opId),
      content: content ?? undefined,
    });
  }

  const inputRevision = hashJson(inputSummary(input));
  const payloadHash = hashJson(
    opportunities.map((opportunity) => ({
      opportunityId: opportunity.opportunityId,
      occurrenceKey: opportunity.occurrenceKey,
      reminderForUtc: opportunity.reminderForUtc,
      plannedForUtc: opportunity.plannedForUtc,
      payload: opportunity.payload,
      content: opportunity.content ?? null,
    })),
  );

  return {
    ownerId: input.ownerId,
    localDate: input.localDate,
    versions,
    inputRevision,
    payloadHash,
    opportunities,
    suppressed,
  };
}

/** The canonical summary that the input revision hashes. */
function inputSummary(input: PlanInput): unknown {
  return {
    ownerId: input.ownerId,
    localDate: input.localDate,
    scheduleRevision: input.schedule.revision,
    timezone: input.schedule.timezone,
    bedtimeLocalTime: input.schedule.bedtimeLocalTime ?? null,
    quietStart: input.schedule.quietStart ?? null,
    quietEnd: input.schedule.quietEnd ?? null,
    meals: [...input.schedule.meals]
      .map((meal) => ({
        id: meal.id,
        name: meal.name,
        role: meal.role ?? null,
        localTime: meal.localTime,
        dayOffset: meal.dayOffset,
        sortOrder: meal.sortOrder,
        enabled: meal.enabled,
      }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    preferences: {
      leadMinutes: input.preferences.leadMinutes,
      perMealCap: input.preferences.perMealCap,
      dailyCap: input.preferences.dailyCap,
      maxSnoozes: input.preferences.maxSnoozes,
      snoozeMinutes: input.preferences.snoozeMinutes,
      minSpacingMinutes: input.preferences.minSpacingMinutes,
      allowedTransports: [...input.preferences.allowedTransports].sort(),
    },
    consent: {
      status: input.consent.status,
      grantedVersion: input.consent.grantedVersion ?? null,
      currentVersion: input.consent.currentVersion,
    },
    versions: input.versions,
    diary: input.diary ? { localDate: input.diary.localDate, loggedMeals: [...input.diary.loggedMeals].sort() } : null,
  };
}

export interface SnoozeContext {
  /** The schedule's timezone. */
  timezone: string;
  quietStart?: string;
  quietEnd?: string;
  bedtimeLocalTime?: string;
  maxSnoozes: number;
  snoozeMinutes: number;
  ownerId: string;
  mealId: string;
  occurrenceLocalDate: string;
}

/**
 * Decide whether a snooze is allowed.
 *
 * Owner-approved rules (docs/design/v5/README.md): 15 minutes, at most once
 * per occurrence, never past the meal, never into quiet hours, never past
 * bedtime. A refused snooze is explained, never silently moved.
 */
export function decideSnooze(request: SnoozeRequest, context: SnoozeContext): SnoozeDecision {
  if (request.snoozeCount >= context.maxSnoozes) {
    return { allowed: false, reason: "snooze_limit_reached" };
  }
  const currentMs = Date.parse(request.currentReminderForUtc);
  const plannedMs = Date.parse(request.plannedForUtc);
  if (!Number.isFinite(currentMs) || !Number.isFinite(plannedMs)) {
    return { allowed: false, reason: "occurrence_not_found" };
  }
  const snoozeMs = currentMs + context.snoozeMinutes * 60_000;
  if (snoozeMs >= plannedMs) {
    return { allowed: false, reason: "snooze_after_meal" };
  }
  const localMinutes = minutesOfDay(localTimeOfInstant(new Date(snoozeMs), context.timezone));
  if (localMinutes === null) {
    return { allowed: false, reason: "occurrence_not_found" };
  }
  if (isWithinQuietHours(localMinutes, context.quietStart, context.quietEnd)) {
    return { allowed: false, reason: "snooze_crosses_quiet_hours" };
  }
  const bedtimeMinutes = minutesOfDay(context.bedtimeLocalTime ?? "");
  if (isAfterBedtime(localMinutes, bedtimeMinutes)) {
    return { allowed: false, reason: "snooze_crosses_bedtime" };
  }
  const snoozeIndex = request.snoozeCount + 1;
  return {
    allowed: true,
    newReminderForUtc: new Date(snoozeMs).toISOString(),
    snoozeIndex,
    deliveryKey: deliveryKey(
      context.ownerId,
      context.mealId,
      context.occurrenceLocalDate,
      "snooze",
      snoozeIndex,
    ),
  };
}
