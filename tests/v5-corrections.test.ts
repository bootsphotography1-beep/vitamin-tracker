import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FOODS } from "../src/data/foods";
import { CONSENT_VERSION } from "../src/data/planVersions";
import { planMealOpportunities, type PlanInput } from "../src/lib/mealPlan";
import {
  consumerFoodName,
  ideaHeading,
  opportunityHeading,
  servingText,
} from "../src/lib/planCopy";
import { buildPrivatePayload as buildFrontendPayload } from "../src/lib/notificationPayload";
import { capabilityLabel } from "../src/lib/notificationTransport";
import { buildPrivatePayload as buildBackendPayload } from "../backend/reminders/occurrence-key";
import {
  defaultPersistedReminders,
  migrateReminders,
  type Ledger,
  type ReminderSchedule,
} from "../src/lib/reminderSchedule";
import type { MealOccurrence, MealOpportunity, PlanCandidate, ToneStage } from "../src/lib/mealPlan";
import type { DiaryEntry } from "../src/lib/storage";

/* The four corrections from the independent review, plus the consumer-copy
 * corrections, each with the test that proves it. */

const SCHEDULE: ReminderSchedule = {
  id: "schedule-test",
  meals: [
    { id: "meal-breakfast", name: "Breakfast", time: "08:00", dayOffset: 0, enabled: true },
    { id: "meal-lunch", name: "Lunch", time: "12:30", dayOffset: 0, enabled: true },
    { id: "meal-dinner", name: "Dinner", time: "18:30", dayOffset: 0, enabled: true },
  ],
  bedtime: "22:30",
  quietFrom: "21:30",
  quietUntil: "07:00",
  timeZone: "America/Denver",
  revision: 1,
  savedAt: 0,
};

/** 06:00 in America/Denver on 2026-11-16 (MST, UTC-7). */
const NOW = new Date("2026-11-16T13:00:00.000Z");
const LOCAL_DATE = "2026-11-16";

const DIARY: DiaryEntry[] = [
  {
    id: "e1",
    date: LOCAL_DATE,
    foodId: "usda-173944",
    grams: 118,
    name: "Banana",
    meal: "snacks",
    addedAt: 1,
  },
];

function diaryOn(date: string): DiaryEntry[] {
  return [{ ...DIARY[0], date }];
}

function input(overrides: Partial<PlanInput> = {}): PlanInput {
  return {
    now: NOW,
    localDate: LOCAL_DATE,
    schedule: SCHEDULE,
    consent: { version: CONSENT_VERSION, granted: true, grantedAt: 1, revokedAt: null },
    preferences: { leadMinutes: 60 },
    diet: "none",
    exclusions: [],
    diary: DIARY,
    foods: FOODS,
    ledger: {},
    paused: false,
    planRevision: 1,
    ...overrides,
  };
}

/* ------------------------------------------------------------------ */
/* M1 · the snoozed state is read, never guessed                       */
/* ------------------------------------------------------------------ */

describe("M1 · a snooze is only ever reported when it really happened", () => {
  it("never reports a snooze for an idea the user did not snooze", () => {
    const { plan } = planMealOpportunities(input());
    expect(plan.opportunities.length).toBeGreaterThan(0);
    for (const opportunity of plan.opportunities) {
      expect(opportunity.occurrence.snoozed).toBe(false);
      expect(opportunity.occurrence.snoozeUntilLocalTime).toBeNull();
    }
  });

  it("reports a real snooze with its true local time", () => {
    const openSchedule: ReminderSchedule = { ...SCHEDULE, quietFrom: "12:00", quietUntil: "12:00" };
    const { plan } = planMealOpportunities(input({ schedule: openSchedule }));
    const opportunity = plan.opportunities[0];
    const key = opportunity.occurrence.occurrenceKey;
    const ledger: Ledger = {
      [key]: {
        occurrenceKey: key,
        mealId: opportunity.occurrence.mealId,
        localDate: opportunity.occurrence.localDate,
        state: "snoozed",
        snoozeUntil: new Date(NOW.getTime() + 15 * 60_000).toISOString(),
        candidateIndex: 0,
        updatedAt: 1,
      },
    };
    const result = planMealOpportunities(input({ schedule: openSchedule, ledger }));
    const snoozed = result.plan.opportunities[0].occurrence;
    expect(snoozed.snoozed).toBe(true);
    expect(snoozed.snoozeUntilLocalTime).toBe("06:15");
    expect(snoozed.reminderLocalTime).toBe("06:15");
  });

  it("does not infer the snooze from a time difference", () => {
    const source = readFileSync(join(process.cwd(), "src/components/MealIdeaScreen.tsx"), "utf8");
    // The old heuristic compared the lead-adjusted reminder time with the
    // meal time, which is true for EVERY idea.
    expect(source).not.toMatch(/reminderLocalTime\s*!==\s*occurrence\.localTime/);
    expect(source).not.toMatch(/reminderLocalTime\s*!==\s*localTime/);
    expect(source).toContain("occurrence.snoozed");
  });
});

/* ------------------------------------------------------------------ */
/* M2 · a next-day meal belongs to its own day                          */
/* ------------------------------------------------------------------ */

describe("M2 · a next-day meal is planned on the day it belongs to", () => {
  const nextDaySchedule: ReminderSchedule = {
    ...SCHEDULE,
    // No quiet window, so the day offset is the only thing under test.
    quietFrom: "12:00",
    quietUntil: "12:00",
    meals: [
      { id: "meal-breakfast", name: "Breakfast", time: "08:00", dayOffset: 0, enabled: true },
      { id: "meal-lunch", name: "Lunch", time: "12:30", dayOffset: 0, enabled: true },
      { id: "meal-post-shift", name: "Post-shift supper", time: "02:00", dayOffset: 1, enabled: true },
    ],
  };

  it("resolves the instant on the occurrence's own local date", () => {
    const { plan } = planMealOpportunities(input({ schedule: nextDaySchedule }));
    const postShift = plan.occurrences.find((o) => o.mealId === "meal-post-shift")!;
    expect(postShift.localDate).toBe("2026-11-17");
    expect(postShift.plannedUtc).toBe("2026-11-17T09:00:00.000Z");
    expect(postShift.reminderUtc).toBe("2026-11-17T08:00:00.000Z");
    expect(postShift.reminderLocalTime).toBe("01:00");
  });

  it("keys the occurrence on its own local date", () => {
    const { plan } = planMealOpportunities(input({ schedule: nextDaySchedule }));
    const postShift = plan.occurrences.find((o) => o.mealId === "meal-post-shift")!;
    expect(postShift.occurrenceKey).toBe("meal-post-shift@2026-11-17");
    const breakfast = plan.occurrences.find((o) => o.mealId === "meal-breakfast")!;
    expect(breakfast.occurrenceKey).toBe("meal-breakfast@2026-11-16");
  });

  it("sorts the next-day meal after the meals of the planned day", () => {
    const { plan } = planMealOpportunities(input({ schedule: nextDaySchedule }));
    expect(plan.occurrences.map((o) => o.mealId)).toEqual([
      "meal-breakfast",
      "meal-lunch",
      "meal-post-shift",
    ]);
    expect(plan.opportunities.map((o) => o.occurrence.mealId)).toEqual([
      "meal-breakfast",
      "meal-lunch",
      "meal-post-shift",
    ]);
  });

  it("is not suppressed merely for crossing the planning date", () => {
    const { plan } = planMealOpportunities(input({ schedule: nextDaySchedule }));
    const postShift = plan.occurrences.find((o) => o.mealId === "meal-post-shift")!;
    expect(postShift.status).toBe("planned");
    expect(postShift.reason).toBeUndefined();
    expect(plan.opportunities.some((o) => o.occurrence.mealId === "meal-post-shift")).toBe(true);
  });

  it("keeps the key stable across replans", () => {
    const first = planMealOpportunities(input({ schedule: nextDaySchedule }));
    const second = planMealOpportunities(input({ schedule: nextDaySchedule, planRevision: 2 }));
    expect(second.plan.opportunities.map((o) => o.occurrence.occurrenceKey)).toEqual(
      first.plan.opportunities.map((o) => o.occurrence.occurrenceKey),
    );
  });

  it("skips a next-day meal whose local time does not exist on its own day", () => {
    // 2026-03-08 02:30 does not exist in America/Denver (spring forward).
    const gapSchedule: ReminderSchedule = {
      ...SCHEDULE,
      timeZone: "America/Denver",
      quietFrom: "12:00",
      quietUntil: "12:00",
      meals: [{ id: "meal-post-shift", name: "Post-shift supper", time: "02:30", dayOffset: 1, enabled: true }],
    };
    const result = planMealOpportunities(
      input({
        schedule: gapSchedule,
        localDate: "2026-03-07",
        diary: diaryOn("2026-03-07"),
        now: new Date("2026-03-07T12:00:00.000Z"),
      }),
    );
    const postShift = result.plan.occurrences.find((o) => o.mealId === "meal-post-shift")!;
    expect(postShift.localDate).toBe("2026-03-08");
    expect(postShift.reason).toBe("invalid_time");
    expect(result.plan.opportunities).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------ */
/* m1 · the consent version is the one the database enforces           */
/* ------------------------------------------------------------------ */

describe("m1 · the consent version matches the database", () => {
  it("is the version the migration installs as the current policy", () => {
    const migration = readFileSync(
      join(process.cwd(), "supabase/migrations/202611160005_meal_reminders.sql"),
      "utf8",
    );
    expect(migration).toContain(`'${CONSENT_VERSION}'`);
    expect(CONSENT_VERSION).toBe("bloom-meal-reminders-2026-11-16-v1");
  });

  it("treats a consent granted against an older version as stale", () => {
    const result = planMealOpportunities(
      input({
        consent: {
          version: "bloom-meal-reminders-consent-1",
          granted: true,
          grantedAt: 1,
          revokedAt: null,
        },
      }),
    );
    expect(result.plan.state).toBe("consent_stale");
    expect(result.plan.opportunities).toHaveLength(0);
  });

  it("keeps a stored consent stale after a migration instead of upgrading it", () => {
    const stored = {
      ...defaultPersistedReminders(),
      consent: {
        version: "bloom-meal-reminders-consent-1",
        granted: true,
        grantedAt: 1,
        revokedAt: null,
      },
    };
    const migrated = migrateReminders(stored);
    expect(migrated.consent.version).toBe("bloom-meal-reminders-consent-1");
    expect(migrated.consent.version).not.toBe(CONSENT_VERSION);
    expect(migrated.consent.granted).toBe(true);
  });

  it("offers the current version for a fresh consent", () => {
    expect(defaultPersistedReminders().consent.version).toBe(CONSENT_VERSION);
  });
});

/* ------------------------------------------------------------------ */
/* m2 · one payload shape on both sides                                */
/* ------------------------------------------------------------------ */

describe("m2 · the private payload has one shape on both sides", () => {
  it("builds the same fields as the frontend builder", () => {
    const backend = buildBackendPayload("op_abc123");
    const frontend = buildFrontendPayload("op_abc123");
    expect(Object.keys(backend).sort()).toEqual(Object.keys(frontend).sort());
    expect(Object.keys(backend).sort()).toEqual([
      "body",
      "deepLink",
      "hint",
      "occurrenceId",
      "title",
    ]);
    expect(backend.title).toBe(frontend.title);
    expect(backend.body).toBe(frontend.body);
    expect(backend.hint).toBe(frontend.hint);
    expect(backend.deepLink).toBe(`/meal-idea?occurrence=${backend.occurrenceId}`);
  });

  it("keeps the copy as three separate lines", () => {
    const payload = buildBackendPayload("op_abc123");
    expect(payload.title).toBe("Mike");
    expect(payload.body).toBe("Your meal idea is ready.");
    expect(payload.hint).toBe("Open Mike to see it.");
    expect(payload.body).not.toContain("Open Mike");
  });

  it("carries no food, nutrient, meal name or diary content", () => {
    const serialised = JSON.stringify(buildBackendPayload("op_abc123"));
    expect(serialised).not.toMatch(/vitamin|nutrient|deficien|breakfast|dinner|diary/i);
  });
});

/* ------------------------------------------------------------------ */
/* consumer copy                                                        */
/* ------------------------------------------------------------------ */

function opportunityFor(foodName: string, stage: ToneStage, mealName: string): MealOpportunity {
  const occurrence: MealOccurrence = {
    occurrenceKey: "meal-x@2026-11-16",
    mealId: "meal-x",
    mealName,
    slot: "breakfast",
    localDate: LOCAL_DATE,
    localTime: "08:00",
    dayOffset: 0,
    configIndex: 0,
    enabled: true,
    plannedEpochMs: null,
    plannedUtc: null,
    reminderEpochMs: null,
    reminderUtc: null,
    reminderLocalTime: null,
    snoozed: false,
    snoozeUntilLocalTime: null,
    stage,
    status: "planned",
  };
  const candidate: PlanCandidate = {
    foodId: "food-x",
    name: foodName,
    servingLabel: "Serving (100 g)",
    grams: 100,
    source: "usda",
    focusNutrient: "calcium",
    contribution: 100,
    contributionPct: 10,
  };
  return {
    occurrence,
    candidates: [candidate],
    candidateIndex: 0,
    candidate,
    focus: {
      nutrientId: "calcium",
      contribution: 100,
      unit: "mg",
      contributionPct: 10,
      daySum: null,
      dayComplete: false,
    },
    payload: buildFrontendPayload(occurrence.occurrenceKey),
  };
}

describe("consumer copy", () => {
  it("never reads a raw catalogue name in a sentence", () => {
    expect(consumerFoodName("Milk, low-fat 1%")).toBe("milk");
    expect(consumerFoodName("Lentils, cooked")).toBe("cooked lentils");
    expect(consumerFoodName("Plain yogurt")).toBe("plain yogurt");
    expect(consumerFoodName("Orange")).toBe("orange");
  });

  it("writes the first-meal idea as a sentence", () => {
    expect(ideaHeading(opportunityFor("Milk, low-fat 1%", "first_meal", "Breakfast"))).toBe(
      "Try milk with breakfast",
    );
  });

  it("writes the last-meal idea and card in the same plain form", () => {
    const opportunity = opportunityFor("Lentils, cooked", "last_meal", "Dinner");
    expect(opportunityHeading(opportunity)).toBe("At dinner, try cooked lentils");
    expect(ideaHeading(opportunity)).toBe("Cooked lentils at dinner");
  });

  it("keeps the exact catalogue name in the serving text", () => {
    const opportunity = opportunityFor("Milk, low-fat 1%", "first_meal", "Breakfast");
    expect(servingText(opportunity.candidate!, true)).toBe("Milk, low-fat 1% · 100 g");
    expect(servingText(opportunity.candidate!)).toBe("Milk, low-fat 1% · 100 g");
  });

  it("states the preview boundary in platform-generic words", () => {
    const label = capabilityLabel("preview_only");
    expect(label).toBe("Preview only - notifications are not sent");
    expect(label).not.toMatch(/web version/i);
    expect(label).toMatch(/not sent/i);
  });
});
