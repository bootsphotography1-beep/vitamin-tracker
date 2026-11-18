import { describe, it, expect } from "vitest";

// REMINDER CONTRACT TESTS — unit level only.
//
// These run without PostgreSQL. They prove the pure logic: the stable
// occurrence key, the dedupe across plan revisions, the consent version gate,
// the DST policy, the caps, the suppression reasons, the outbox state machine
// and the private payload allowlist.
//
// They do NOT prove RLS. The tenant-isolation cases live in
// supabase/tests/rls_meal_reminders.sql and are NOT EXECUTED in this
// environment (no Docker/Podman). See docs/backend/testing.md.

import { canonicalJson, sha256Hex } from "../../backend/reminders/hash";
import {
  addLocalDays,
  formatWallClock,
  isAfterBedtime,
  isWithinQuietHours,
  resolveLocalTime,
} from "../../backend/reminders/local-time";
import {
  buildPrivatePayload,
  deliveryKey,
  occurrenceKey,
  opportunityId,
} from "../../backend/reminders/occurrence-key";
import { decideSnooze, materializeOccurrences, planReminderOpportunities } from "../../backend/reminders/planner";
import {
  evaluateRecheck,
  expireStaleClaims,
  nextStateAfterAttempt,
  selectClaimableJobs,
  type OutboxJob,
  type RecheckContext,
} from "../../backend/reminders/outbox";
import { findProhibitedWording, selectRenderableEntries, EDUCATION_ENTRIES, TIMING_CONSTRAINTS } from "../../backend/reminders/education-registry";
import { buildPrivatePayload as buildFrontendPayload } from "../../src/lib/notificationPayload";
import { validateConsentRequest, validateScheduleInput } from "../../backend/reminders/validation";
import { buildReminderExport, REMINDER_STATE_TABLES } from "../../backend/reminders/export";
import type { PlanInput, ReminderSchedule } from "../../backend/reminders/types";
import type { PermissionState, TransportCapability } from "../../backend/types/index";

const OWNER = "owner-a";
const OTHER_OWNER = "owner-b";
const CONSENT_VERSION = "bloom-meal-reminders-2026-11-16-v1";

function schedule(overrides: Partial<ReminderSchedule> = {}): ReminderSchedule {
  return {
    id: "schedule-1",
    ownerId: OWNER,
    timezone: "Europe/Berlin",
    bedtimeLocalTime: "23:00",
    quietStart: "22:00",
    quietEnd: "07:00",
    revision: 1,
    createdAt: "2026-11-16T00:00:00.000Z",
    updatedAt: "2026-11-16T00:00:00.000Z",
    meals: [
      { id: "meal-1", scheduleId: "schedule-1", name: "Breakfast", role: "breakfast", localTime: "08:00", dayOffset: 0, sortOrder: 0, enabled: true },
      { id: "meal-2", scheduleId: "schedule-1", name: "Lunch", role: "lunch", localTime: "12:00", dayOffset: 0, sortOrder: 1, enabled: true },
      { id: "meal-3", scheduleId: "schedule-1", name: "Dinner", role: "dinner", localTime: "18:00", dayOffset: 0, sortOrder: 2, enabled: true },
    ],
    ...overrides,
  };
}

function planInput(overrides: Partial<PlanInput> = {}): PlanInput {
  return {
    ownerId: OWNER,
    localDate: "2026-11-16",
    schedule: schedule(),
    preferences: {
      leadMinutes: 60,
      perMealCap: 1,
      dailyCap: 3,
      maxSnoozes: 1,
      snoozeMinutes: 15,
      minSpacingMinutes: 60,
      allowedTransports: [],
    },
    consent: { status: "granted", grantedVersion: CONSENT_VERSION, currentVersion: CONSENT_VERSION },
    versions: {
      algorithmVersion: "bloom-mealplan-1.0.0",
      planVersion: "bloom-plan-1.0.0",
      catalogueVersion: "usda-sr-legacy-2018-04-v1",
      educationRegistryVersion: "bloom-education-2026-11-16-v1",
      timingRegistryVersion: "bloom-timing-2026-11-16-v1",
    },
    existing: [],
    ...overrides,
  };
}

describe("hash primitives", () => {
  it("matches the standard sha-256 test vectors", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    );
  });

  it("canonicalises JSON deterministically regardless of key order", () => {
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    expect(canonicalJson({ a: 2, b: 1 })).toBe('{"a":2,"b":1}');
  });
});

describe("stable occurrence key", () => {
  it("is identical across plan revisions for the same owner, meal and local date", () => {
    const a = occurrenceKey(OWNER, "meal-1", "2026-11-16");
    const b = occurrenceKey(OWNER, "meal-1", "2026-11-16");
    expect(a).toBe(b);
  });

  it("changes when the local date changes", () => {
    expect(occurrenceKey(OWNER, "meal-1", "2026-11-16")).not.toBe(occurrenceKey(OWNER, "meal-1", "2026-11-17"));
  });

  it("changes when the owner changes", () => {
    expect(occurrenceKey(OWNER, "meal-1", "2026-11-16")).not.toBe(occurrenceKey(OTHER_OWNER, "meal-1", "2026-11-16"));
  });

  it("keeps the delivery key stable across plan versions", () => {
    const first = deliveryKey(OWNER, "meal-1", "2026-11-16");
    const second = deliveryKey(OWNER, "meal-1", "2026-11-16");
    expect(first).toBe(second);
    expect(first).not.toBe(deliveryKey(OWNER, "meal-1", "2026-11-16", "snooze", 1));
  });

  it("produces an opaque opportunity id that does not contain the meal name", () => {
    const id = opportunityId(OWNER, "meal-1", "2026-11-16");
    expect(id.startsWith("op_")).toBe(true);
    expect(id).not.toContain("meal-1");
    expect(id).not.toContain(OWNER);
  });
});

describe("private payload allowlist", () => {
  it("contains exactly the five allowed fields", () => {
    const payload = buildPrivatePayload("op_abc");
    expect(Object.keys(payload).sort()).toEqual(["body", "deepLink", "hint", "occurrenceId", "title"]);
    expect(payload.title).toBe("Mike");
    expect(payload.body).toBe("Your meal idea is ready.");
    expect(payload.hint).toBe("Open Mike to see it.");
    expect(payload.occurrenceId).toBe("op_abc");
    expect(payload.deepLink).toBe("/meal-idea?occurrence=op_abc");
  });

  it("keeps the copy as three separate lines", () => {
    const payload = buildPrivatePayload("op_abc");
    expect(payload.body).not.toContain("Open Mike");
    expect(payload.hint).not.toContain("Your meal idea");
  });

  it("builds the same shape as the frontend builder", () => {
    // ONE SHAPE, BOTH SIDES: the backend and the frontend must never drift
    // apart again (the frontend is src/lib/notificationPayload.ts).
    const backend = buildPrivatePayload("op_abc");
    const frontend = buildFrontendPayload("op_abc");
    expect(Object.keys(backend).sort()).toEqual(Object.keys(frontend).sort());
    expect(backend.title).toBe(frontend.title);
    expect(backend.body).toBe(frontend.body);
    expect(backend.hint).toBe(frontend.hint);
    expect(backend.deepLink).toBe(`/meal-idea?occurrence=${backend.occurrenceId}`);
  });

  it("never leaks a user-authored meal name, even a hostile one", () => {
    const payload = buildPrivatePayload("op_abc");
    const serialised = JSON.stringify(payload);
    expect(serialised).not.toContain("vitamin");
    expect(serialised).not.toContain("deficien");
    expect(serialised).not.toContain("<script>");
  });
});

describe("consent gate", () => {
  it("produces no opportunity when consent is missing", () => {
    const plan = planReminderOpportunities(planInput({ consent: { status: "not_requested", currentVersion: CONSENT_VERSION } }));
    expect(plan.opportunities).toHaveLength(0);
    expect(plan.planLevelReason).toBe("consent_missing");
  });

  it("produces no opportunity when consent was revoked", () => {
    const plan = planReminderOpportunities(planInput({ consent: { status: "revoked", currentVersion: CONSENT_VERSION } }));
    expect(plan.opportunities).toHaveLength(0);
    expect(plan.planLevelReason).toBe("consent_revoked");
  });

  it("produces no opportunity when the consent version is stale", () => {
    const plan = planReminderOpportunities(
      planInput({ consent: { status: "granted", grantedVersion: "old-version", currentVersion: CONSENT_VERSION } }),
    );
    expect(plan.opportunities).toHaveLength(0);
    expect(plan.planLevelReason).toBe("consent_stale");
  });

  it("rejects a forged consent version at the request boundary", () => {
    const errors = validateConsentRequest({ version: "forged", acknowledged: true }, CONSENT_VERSION);
    expect(errors.length).toBeGreaterThan(0);
    expect(validateConsentRequest({ version: CONSENT_VERSION, acknowledged: true }, CONSENT_VERSION)).toEqual([]);
    expect(validateConsentRequest({ version: CONSENT_VERSION, acknowledged: false }, CONSENT_VERSION).length).toBeGreaterThan(0);
  });
});

describe("planner determinism", () => {
  it("produces byte-identical output for identical inputs", () => {
    const first = planReminderOpportunities(planInput());
    const second = planReminderOpportunities(planInput());
    expect(second.inputRevision).toBe(first.inputRevision);
    expect(second.payloadHash).toBe(first.payloadHash);
  });

  it("changes the input revision when the schedule revision changes", () => {
    const first = planReminderOpportunities(planInput());
    const edited = schedule({ revision: 2 });
    const second = planReminderOpportunities(planInput({ schedule: edited }));
    expect(second.inputRevision).not.toBe(first.inputRevision);
  });
});

describe("caps and dedupe across plan revisions", () => {
  const fourMeals = schedule({
    meals: [
      { id: "meal-1", scheduleId: "schedule-1", name: "Breakfast", role: "breakfast", localTime: "08:00", dayOffset: 0, sortOrder: 0, enabled: true },
      { id: "meal-2", scheduleId: "schedule-1", name: "Lunch", role: "lunch", localTime: "12:00", dayOffset: 0, sortOrder: 1, enabled: true },
      { id: "meal-3", scheduleId: "schedule-1", name: "Snack", role: "snacks", localTime: "16:00", dayOffset: 0, sortOrder: 2, enabled: true },
      { id: "meal-4", scheduleId: "schedule-1", name: "Dinner", role: "dinner", localTime: "20:00", dayOffset: 0, sortOrder: 3, enabled: true },
    ],
  });

  it("never exceeds the daily cap of three", () => {
    const plan = planReminderOpportunities(planInput({ schedule: fourMeals }));
    expect(plan.opportunities).toHaveLength(3);
    expect(plan.suppressed.some((entry) => entry.reason === "daily_cap_reached")).toBe(true);
  });

  it("does not create a second delivery when the plan is revised", () => {
    const first = planReminderOpportunities(planInput({ schedule: fourMeals }));
    const existing = first.opportunities.map((opportunity) => ({
      occurrenceKey: opportunity.occurrenceKey,
      localDate: opportunity.occurrenceLocalDate,
      localTime: opportunity.localTime,
      status: "open" as const,
      snoozeCount: 0,
      scheduledReminderInstants: [opportunity.reminderForUtc],
    }));
    const second = planReminderOpportunities(planInput({ schedule: fourMeals, existing }));

    expect(second.opportunities.map((o) => o.deliveryKey)).toEqual(first.opportunities.map((o) => o.deliveryKey));
    expect(second.opportunities).toHaveLength(first.opportunities.length);
    expect(second.suppressed.some((entry) => entry.reason === "daily_cap_reached")).toBe(true);
  });

  it("does not deliver an occurrence the user already handled", () => {
    const first = planReminderOpportunities(planInput());
    const handledKey = first.opportunities[0].occurrenceKey;
    const existing = first.opportunities.map((opportunity) => ({
      occurrenceKey: opportunity.occurrenceKey,
      localDate: opportunity.occurrenceLocalDate,
      localTime: opportunity.localTime,
      status: opportunity.occurrenceKey === handledKey ? ("handled" as const) : ("open" as const),
      handledReason: opportunity.occurrenceKey === handledKey ? ("logged" as const) : undefined,
      snoozeCount: 0,
      scheduledReminderInstants: [opportunity.reminderForUtc],
    }));
    const second = planReminderOpportunities(planInput({ existing }));
    expect(second.opportunities.some((o) => o.occurrenceKey === handledKey)).toBe(false);
    expect(second.suppressed.some((entry) => entry.reason === "meal_already_logged")).toBe(true);
  });

  it("suppresses a second reminder for the same wall-clock time", () => {
    const duplicate = schedule({
      meals: [
        { id: "meal-1", scheduleId: "schedule-1", name: "Breakfast", role: "breakfast", localTime: "08:00", dayOffset: 0, sortOrder: 0, enabled: true },
        { id: "meal-2", scheduleId: "schedule-1", name: "Small snack", role: "snacks", localTime: "08:00", dayOffset: 0, sortOrder: 1, enabled: true },
      ],
    });
    const plan = planReminderOpportunities(planInput({ schedule: duplicate }));
    expect(plan.opportunities).toHaveLength(1);
    expect(plan.suppressed.some((entry) => entry.reason === "per_meal_cap_reached")).toBe(true);
  });
});

describe("suppression", () => {
  it("suppresses a meal that was already logged", () => {
    const plan = planReminderOpportunities(
      planInput({ diary: { localDate: "2026-11-16", loggedMeals: ["breakfast"] } }),
    );
    expect(plan.opportunities.some((o) => o.mealId === "meal-1")).toBe(false);
    expect(plan.suppressed.some((entry) => entry.reason === "meal_already_logged")).toBe(true);
  });

  it("suppresses a disabled meal", () => {
    const disabled = schedule({
      meals: [{ id: "meal-1", scheduleId: "schedule-1", name: "Breakfast", role: "breakfast", localTime: "08:00", dayOffset: 0, sortOrder: 0, enabled: false }],
    });
    const plan = planReminderOpportunities(planInput({ schedule: disabled }));
    expect(plan.opportunities).toHaveLength(0);
    expect(plan.suppressed.some((entry) => entry.reason === "meal_disabled")).toBe(true);
  });

  it("suppresses a reminder that falls inside quiet hours", () => {
    const early = schedule({
      quietStart: "06:00",
      quietEnd: "10:00",
      meals: [{ id: "meal-1", scheduleId: "schedule-1", name: "Breakfast", role: "breakfast", localTime: "08:00", dayOffset: 0, sortOrder: 0, enabled: true }],
    });
    const plan = planReminderOpportunities(planInput({ schedule: early }));
    expect(plan.opportunities).toHaveLength(0);
    expect(plan.suppressed.some((entry) => entry.reason === "quiet_hours")).toBe(true);
  });

  it("suppresses a meal planned after bedtime", () => {
    const late = schedule({
      bedtimeLocalTime: "22:00",
      meals: [{ id: "meal-1", scheduleId: "schedule-1", name: "Late dinner", role: "dinner", localTime: "23:30", dayOffset: 0, sortOrder: 0, enabled: true }],
    });
    const plan = planReminderOpportunities(planInput({ schedule: late }));
    expect(plan.opportunities).toHaveLength(0);
    expect(plan.suppressed.some((entry) => entry.reason === "bedtime_passed")).toBe(true);
  });

  it("does not report a candidate as missing when no resolver is injected", () => {
    const plan = planReminderOpportunities(planInput());
    expect(plan.opportunities).toHaveLength(3);
    expect(plan.opportunities.every((o) => o.content === undefined)).toBe(true);
  });

  it("suppresses with no_candidate when the resolver finds nothing", () => {
    const plan = planReminderOpportunities(planInput({ resolveContent: () => null }));
    expect(plan.opportunities).toHaveLength(0);
    expect(plan.suppressed.every((entry) => entry.reason === "no_candidate")).toBe(true);
  });
});

describe("daylight saving handling", () => {
  it("skips a local time that does not exist", () => {
    const result = resolveLocalTime("2026-03-29", "02:30", "Europe/Berlin");
    expect(result.status).toBe("nonexistent");
    if (result.status === "nonexistent") expect(result.resolution).toBe("nonexistent_skipped");
  });

  it("uses the earlier instant once for an ambiguous local time", () => {
    const result = resolveLocalTime("2026-11-01", "01:30", "America/New_York");
    expect(result.status).toBe("resolved");
    if (result.status === "resolved") {
      expect(result.resolution).toBe("ambiguous_first_occurrence");
      expect(result.utcInstant).toBe("2026-11-01T05:30:00.000Z");
      expect(result.ambiguousAlternatives).toEqual(["2026-11-01T06:30:00.000Z"]);
    }
  });

  it("resolves an ordinary local time exactly", () => {
    const result = resolveLocalTime("2026-11-16", "08:00", "Europe/Berlin");
    expect(result.status).toBe("resolved");
    if (result.status === "resolved") {
      expect(result.resolution).toBe("exact");
      expect(result.utcInstant).toBe("2026-11-16T07:00:00.000Z");
    }
  });

  it("fails closed on an unsupported timezone", () => {
    const result = resolveLocalTime("2026-11-16", "08:00", "Mars/Olympus_Mons");
    expect(result.status).toBe("invalid");
  });

  it("skips the occurrence in a plan when the local time does not exist", () => {
    const gap = schedule({
      timezone: "Europe/Berlin",
      meals: [{ id: "meal-1", scheduleId: "schedule-1", name: "Night shift", localTime: "02:30", dayOffset: 0, sortOrder: 0, enabled: true }],
    });
    const plan = planReminderOpportunities(planInput({ localDate: "2026-03-29", schedule: gap }));
    expect(plan.opportunities).toHaveLength(0);
    expect(plan.suppressed.some((entry) => entry.reason === "nonexistent_local_time")).toBe(true);
  });
});

describe("day offset and midnight crossing", () => {
  it("puts a dayOffset 1 meal on the next local date", () => {
    const overnight = schedule({
      meals: [
        { id: "meal-1", scheduleId: "schedule-1", name: "Dinner", role: "dinner", localTime: "22:30", dayOffset: 0, sortOrder: 0, enabled: true },
        { id: "meal-2", scheduleId: "schedule-1", name: "Post-shift meal", role: "dinner", localTime: "02:00", dayOffset: 1, sortOrder: 1, enabled: true },
      ],
    });
    const { occurrences } = materializeOccurrences(overnight.meals, {
      localDate: "2026-11-16",
      timezone: "Europe/Berlin",
      leadMinutes: 60,
    });
    expect(occurrences).toHaveLength(2);
    const postShift = occurrences.find((o) => o.mealId === "meal-2")!;
    expect(postShift.localDate).toBe("2026-11-17");
    expect(addLocalDays("2026-11-16", 1)).toBe("2026-11-17");
  });

  it("gives the last configured meal the final_meal stage", () => {
    const { occurrences } = materializeOccurrences(schedule().meals, {
      localDate: "2026-11-16",
      timezone: "Europe/Berlin",
      leadMinutes: 60,
    });
    expect(occurrences[0].stage).toBe("first_meal");
    expect(occurrences[1].stage).toBe("last_meal");
    expect(occurrences[2].stage).toBe("final_meal");
  });
});

describe("quiet hours and bedtime helpers", () => {
  it("handles a quiet window that crosses midnight", () => {
    expect(isWithinQuietHours(23 * 60, "22:00", "07:00")).toBe(true);
    expect(isWithinQuietHours(3 * 60, "22:00", "07:00")).toBe(true);
    expect(isWithinQuietHours(12 * 60, "22:00", "07:00")).toBe(false);
  });

  it("treats an empty quiet window as no quiet window", () => {
    expect(isWithinQuietHours(12 * 60, undefined, undefined)).toBe(false);
  });

  it("compares a planned time with the bedtime boundary", () => {
    expect(isAfterBedtime(23 * 60 + 30, 23 * 60)).toBe(true);
    expect(isAfterBedtime(22 * 60 + 30, 23 * 60)).toBe(false);
    expect(isAfterBedtime(12 * 60, null)).toBe(false);
  });
});

describe("snooze", () => {
  const context = {
    timezone: "Europe/Berlin",
    quietStart: "22:00",
    quietEnd: "07:00",
    bedtimeLocalTime: "23:00",
    maxSnoozes: 1,
    snoozeMinutes: 15,
    ownerId: OWNER,
    mealId: "meal-1",
    occurrenceLocalDate: "2026-11-16",
  };

  it("moves the reminder by the configured 15 minutes", () => {
    const decision = decideSnooze(
      {
        occurrenceKey: "occ-1",
        currentReminderForUtc: "2026-11-16T06:00:00.000Z",
        snoozeCount: 0,
        plannedForUtc: "2026-11-16T07:00:00.000Z",
      },
      context,
    );
    expect(decision.allowed).toBe(true);
    expect(decision.newReminderForUtc).toBe("2026-11-16T06:15:00.000Z");
    expect(decision.snoozeIndex).toBe(1);
  });

  it("allows at most one snooze per occurrence", () => {
    const decision = decideSnooze(
      {
        occurrenceKey: "occ-1",
        currentReminderForUtc: "2026-11-16T06:00:00.000Z",
        snoozeCount: 1,
        plannedForUtc: "2026-11-16T07:00:00.000Z",
      },
      context,
    );
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("snooze_limit_reached");
  });

  it("refuses a snooze that would move past the meal", () => {
    const decision = decideSnooze(
      {
        occurrenceKey: "occ-1",
        currentReminderForUtc: "2026-11-16T06:50:00.000Z",
        snoozeCount: 0,
        plannedForUtc: "2026-11-16T07:00:00.000Z",
      },
      context,
    );
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("snooze_after_meal");
  });

  it("refuses a snooze that would land inside quiet hours", () => {
    const decision = decideSnooze(
      {
        occurrenceKey: "occ-1",
        currentReminderForUtc: "2026-11-16T20:50:00.000Z",
        snoozeCount: 0,
        plannedForUtc: "2026-11-16T23:00:00.000Z",
      },
      context,
    );
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("snooze_crosses_quiet_hours");
  });

  it("refuses a snooze that would land after bedtime", () => {
    const decision = decideSnooze(
      {
        occurrenceKey: "occ-1",
        currentReminderForUtc: "2026-11-16T20:50:00.000Z",
        snoozeCount: 0,
        plannedForUtc: "2026-11-16T23:00:00.000Z",
      },
      { ...context, quietStart: undefined, quietEnd: undefined, bedtimeLocalTime: "21:50" },
    );
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("snooze_crosses_bedtime");
  });
});

describe("outbox state machine", () => {
  const job = (overrides: Partial<OutboxJob> = {}): OutboxJob => ({
    id: "job-1",
    ownerId: OWNER,
    planId: "plan-1",
    occurrenceId: "occ-1",
    opportunityKey: "dlv-1",
    scheduledForUtc: "2026-11-16T06:00:00.000Z",
    state: "pending",
    attempts: 0,
    snoozeIndex: 0,
    ...overrides,
  });

  const recheckContext = (overrides: Partial<RecheckContext> = {}): RecheckContext => ({
    now: "2026-11-16T06:00:00.000Z",
    ownerExists: true,
    consent: { status: "granted", grantedVersion: CONSENT_VERSION, currentVersion: CONSENT_VERSION },
    liveScheduleRevision: 1,
    planScheduleRevision: 1,
    liveVersionKeys: {
      algorithmVersion: "bloom-mealplan-1.0.0",
      planVersion: "bloom-plan-1.0.0",
      catalogueVersion: "usda-sr-legacy-2018-04-v1",
      educationRegistryVersion: "bloom-education-2026-11-16-v1",
      timingRegistryVersion: "bloom-timing-2026-11-16-v1",
    },
    planVersionKeys: {
      algorithmVersion: "bloom-mealplan-1.0.0",
      planVersion: "bloom-plan-1.0.0",
      catalogueVersion: "usda-sr-legacy-2018-04-v1",
      educationRegistryVersion: "bloom-education-2026-11-16-v1",
      timingRegistryVersion: "bloom-timing-2026-11-16-v1",
    },
    permission: "granted" as PermissionState,
    transportCapability: "configured" as TransportCapability,
    timezone: "Europe/Berlin",
    quietStart: "22:00",
    quietEnd: "07:00",
    bedtimeLocalTime: "23:00",
    mealState: "active",
    dailyCapReached: false,
    perMealCapReached: false,
    spacingViolation: false,
    ...overrides,
  });

  it("claims due pending jobs only", () => {
    const selection = selectClaimableJobs(
      [job(), job({ id: "job-2", scheduledForUtc: "2026-11-16T07:00:00.000Z" })],
      { now: "2026-11-16T06:00:00.000Z", limit: 10, claimTtlSeconds: 60 },
    );
    expect(selection.claimable.map((j) => j.id)).toEqual(["job-1"]);
  });

  it("does not claim a row that another worker holds", () => {
    const selection = selectClaimableJobs(
      [job({ state: "claimed", claimToken: "other", claimExpiresAt: "2026-11-16T06:01:00.000Z" })],
      { now: "2026-11-16T06:00:00.000Z", limit: 10, claimTtlSeconds: 60 },
    );
    expect(selection.claimable).toHaveLength(0);
    expect(selection.busy).toHaveLength(1);
  });

  it("returns an expired claim to pending while the retry budget allows it", () => {
    const expired = expireStaleClaims(
      [job({ state: "claimed", attempts: 1, claimExpiresAt: "2026-11-16T05:59:00.000Z" })],
      "2026-11-16T06:00:00.000Z",
    );
    expect(expired[0].state).toBe("pending");
  });

  it("expires a row whose retry budget is exhausted", () => {
    const expired = expireStaleClaims(
      [job({ state: "claimed", attempts: 3, claimExpiresAt: "2026-11-16T05:59:00.000Z" })],
      "2026-11-16T06:00:00.000Z",
    );
    expect(expired[0].state).toBe("expired");
    expect(expired[0].reasonCode).toBe("retry_budget_exhausted");
  });

  it("suppresses a job whose consent was revoked after enqueue", () => {
    const decision = evaluateRecheck(
      job(),
      recheckContext({ consent: { status: "revoked", currentVersion: CONSENT_VERSION } }),
    );
    expect(decision).toEqual({ decision: "suppress", reason: "consent_revoked" });
  });

  it("suppresses a job whose schedule changed", () => {
    const decision = evaluateRecheck(job(), recheckContext({ liveScheduleRevision: 2 }));
    expect(decision).toEqual({ decision: "suppress", reason: "schedule_changed" });
  });

  it("suppresses a job whose plan version is stale", () => {
    const decision = evaluateRecheck(
      job(),
      recheckContext({
        liveVersionKeys: { ...recheckContext().liveVersionKeys, catalogueVersion: "usda-sr-legacy-2026-01-v1" },
      }),
    );
    expect(decision).toEqual({ decision: "suppress", reason: "plan_stale" });
  });

  it("suppresses a job in preview-only mode instead of delivering it", () => {
    const decision = evaluateRecheck(job(), recheckContext({ transportCapability: "preview_only" }));
    expect(decision).toEqual({ decision: "suppress", reason: "outside_transport_scope" });
  });

  it("suppresses a job that is already logged", () => {
    const decision = evaluateRecheck(job(), recheckContext({ mealState: "logged" }));
    expect(decision).toEqual({ decision: "suppress", reason: "meal_already_logged" });
  });

  it("drops a job whose window was missed instead of delivering it late", () => {
    const decision = evaluateRecheck(job(), recheckContext({ now: "2026-11-16T06:30:00.000Z" }));
    expect(decision).toEqual({ decision: "suppress", reason: "missed_window" });
  });

  it("delivers when every check passes", () => {
    expect(evaluateRecheck(job(), recheckContext())).toEqual({ decision: "deliver" });
  });

  it("bounds the retries", () => {
    const attempt = nextStateAfterAttempt(job({ attempts: 2 }), "failed_retryable");
    expect(attempt.state).toBe("expired");
    expect(attempt.retryable).toBe(false);
  });

  it("never auto-retries an ambiguous transport outcome", () => {
    const attempt = nextStateAfterAttempt(job({ attempts: 0 }), "ambiguous_unknown");
    expect(attempt.state).toBe("ambiguous");
    expect(attempt.retryable).toBe(false);
    expect(attempt.reasonCode).toBe("ambiguous_transport_outcome");
  });

  it("records a delivered outcome", () => {
    const attempt = nextStateAfterAttempt(job(), "delivered");
    expect(attempt.state).toBe("delivered");
    expect(attempt.attempts).toBe(1);
  });
});

describe("education registry", () => {
  it("holds exactly the five reviewed prototype entries", () => {
    expect(EDUCATION_ENTRIES).toHaveLength(5);
    expect(EDUCATION_ENTRIES.map((entry) => entry.sourceUrl)).toEqual([
      "https://www.nhlbi.nih.gov/health/sleep-deprivation/healthy-sleep-habits",
      "https://ods.od.nih.gov/factsheets/VitaminD-HealthProfessional/",
      "https://ods.od.nih.gov/factsheets/Iron-Consumer/",
      "https://ods.od.nih.gov/HealthInformation/ODS_Frequently_Asked_Questions.aspx",
      "https://www.nccih.nih.gov/health/in-the-news-magnesium-supplements-for-sleep-disorders",
    ]);
  });

  it("ships every entry as clinical_pending", () => {
    expect(EDUCATION_ENTRIES.every((entry) => entry.reviewStatus === "clinical_pending")).toBe(true);
  });

  it("renders nothing in a live mode", () => {
    expect(selectRenderableEntries(EDUCATION_ENTRIES, "live")).toHaveLength(0);
  });

  it("renders the pending entries in preview mode, flagged as pending", () => {
    const rendered = selectRenderableEntries(EDUCATION_ENTRIES, "preview");
    expect(rendered).toHaveLength(5);
    expect(rendered.every((entry) => entry.pendingReview)).toBe(true);
  });

  it("has no nutrient-timing constraint kind", () => {
    expect(TIMING_CONSTRAINTS.every((constraint) => constraint.kind !== ("nutrient_timing" as string))).toBe(true);
    expect(TIMING_CONSTRAINTS.every((constraint) => constraint.reviewStatus === "clinical_pending")).toBe(true);
  });

  it("contains no prohibited wording", () => {
    for (const entry of EDUCATION_ENTRIES) {
      expect(findProhibitedWording(entry.title)).toEqual([]);
      expect(findProhibitedWording(entry.body)).toEqual([]);
    }
  });
});

describe("request validation", () => {
  it("rejects an unsupported timezone", () => {
    const errors = validateScheduleInput({ timezone: "Mars/Olympus_Mons", meals: [] });
    expect(errors.some((error) => error.includes("timezone"))).toBe(true);
  });

  it("requires an explicit day offset", () => {
    const errors = validateScheduleInput({
      timezone: "Europe/Berlin",
      meals: [{ name: "Breakfast", localTime: "08:00", dayOffset: 2 }],
    });
    expect(errors.some((error) => error.includes("dayOffset"))).toBe(true);
  });

  it("requires a valid local time", () => {
    const errors = validateScheduleInput({
      timezone: "Europe/Berlin",
      meals: [{ name: "Breakfast", localTime: "8am", dayOffset: 0 }],
    });
    expect(errors.some((error) => error.includes("localTime"))).toBe(true);
  });

  it("accepts a well formed schedule", () => {
    const errors = validateScheduleInput({
      timezone: "Europe/Berlin",
      bedtimeLocalTime: "23:00",
      quietStart: "22:00",
      quietEnd: "07:00",
      meals: [{ name: "Breakfast", role: "breakfast", localTime: "08:00", dayOffset: 0, sortOrder: 0, enabled: true }],
    });
    expect(errors).toEqual([]);
  });
});

describe("export and deletion", () => {
  it("includes the schedule, meals, timezone, bedtime, quiet hours and caps", () => {
    const payload = buildReminderExport({
      schedule: schedule(),
      preferences: {
        leadMinutes: 60,
        perMealCap: 1,
        dailyCap: 3,
        maxSnoozes: 1,
        snoozeMinutes: 15,
        minSpacingMinutes: 60,
        allowedTransports: [],
      },
      consent: { status: "granted", grantedVersion: CONSENT_VERSION, currentVersion: CONSENT_VERSION },
    });
    expect(payload.schedule.timezone).toBe("Europe/Berlin");
    expect(payload.schedule.bedtimeLocalTime).toBe("23:00");
    expect(payload.schedule.quietStart).toBe("22:00");
    expect(payload.schedule.meals).toHaveLength(3);
    expect(payload.preferences.dailyCap).toBe(3);
  });

  it("lists every table that holds scheduling state for a deletion job", () => {
    expect(REMINDER_STATE_TABLES).toContain("reminder_schedules");
    expect(REMINDER_STATE_TABLES).toContain("reminder_occurrences");
    expect(REMINDER_STATE_TABLES).toContain("reminder_outbox");
  });
});

describe("local time helpers", () => {
  it("formats a wall clock in a zone", () => {
    expect(formatWallClock(new Date("2026-11-16T07:00:00.000Z"), "Europe/Berlin")).toBe("2026-11-16T08:00:00");
  });
});
