import { describe, expect, it } from "vitest";
import { FOODS } from "../src/data/foods";
import { CONSENT_VERSION } from "../src/data/planVersions";
import { planMealOpportunities, isPlanStale, computeVersions, type PlanInput } from "../src/lib/mealPlan";
import type { Ledger, ReminderSchedule } from "../src/lib/reminderSchedule";
import type { DiaryEntry } from "../src/lib/storage";

/** The planner is a pure function of its inputs plus an injected clock.
 *  Every test here states its inputs explicitly. */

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

/** One logged food in the snacks slot: the diary is not empty, but it does
 *  not occupy any of the three planned meals. */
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

/** The same entry on another local day. */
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

function ledgerWith(entries: Ledger["x"] extends never ? never : Record<string, Ledger[string]>): Ledger {
  return entries as Ledger;
}

// Meal ideas are off by default. These tests cover the feature itself, so it is switched on here.
import { setMealIdeasEnabled as __setMealIdeas } from "../src/lib/mikeFeatures";
__setMealIdeas(true);

describe("planner · consent gate", () => {
  it("plans nothing while reminder planning is off", () => {
    const result = planMealOpportunities(
      input({ consent: { version: CONSENT_VERSION, granted: false, grantedAt: null, revokedAt: null } }),
    );
    expect(result.plan.state).toBe("consent_off");
    expect(result.plan.opportunities).toHaveLength(0);
  });

  it("plans nothing when the consent was revoked", () => {
    const result = planMealOpportunities(
      input({ consent: { version: CONSENT_VERSION, granted: false, grantedAt: 1, revokedAt: 2 } }),
    );
    expect(result.plan.state).toBe("consent_revoked");
  });

  it("fails closed when the consent is for an older policy version", () => {
    const result = planMealOpportunities(
      input({ consent: { version: "bloom-meal-reminders-consent-0", granted: true, grantedAt: 1, revokedAt: null } }),
    );
    expect(result.plan.state).toBe("consent_stale");
    expect(result.plan.opportunities).toHaveLength(0);
  });

  it("plans nothing without a saved schedule", () => {
    const result = planMealOpportunities(input({ schedule: null }));
    expect(result.plan.state).toBe("no_schedule");
  });

  it("plans nothing for an unsupported time zone", () => {
    const result = planMealOpportunities(
      input({ schedule: { ...SCHEDULE, timeZone: "Mars/Olympus" } }),
    );
    expect(result.plan.state).toBe("unsupported_timezone");
  });

  it("plans nothing while today's plan is paused", () => {
    const result = planMealOpportunities(input({ paused: true }));
    expect(result.plan.state).toBe("paused");
  });

  it("offers nothing for an empty diary", () => {
    const result = planMealOpportunities(input({ diary: [] }));
    expect(result.plan.state).toBe("no_data");
    expect(result.plan.opportunities).toHaveLength(0);
  });
});

describe("planner · portions and reference values", () => {
  it("offers the catalogue's own household servings with recomputed values", () => {
    const { plan } = planMealOpportunities(input());
    expect(plan.state).toBe("ok");
    expect(plan.opportunities).toHaveLength(3);

    const [breakfast, lunch, dinner] = plan.opportunities;

    // 183 mg/100 g × 170 g = 311.1 mg calcium.
    expect(breakfast.candidate!.foodId).toBe("usda-170886");
    expect(breakfast.candidate!.grams).toBe(170);
    expect(breakfast.focus.nutrientId).toBe("calcium");
    expect(breakfast.focus.contribution).toBe(311.1);
    expect(breakfast.focus.contributionPct).toBe(23.9);

    // 53.2 mg/100 g × 131 g = 69.692 mg vitamin C → about 77% of the DV.
    expect(lunch.candidate!.foodId).toBe("usda-169097");
    expect(lunch.candidate!.grams).toBe(131);
    expect(lunch.focus.nutrientId).toBe("vitaminC");
    expect(lunch.focus.contribution).toBe(69.692);
    expect(lunch.focus.contributionPct).toBe(77.4);

    // 181 mcg/100 g × 99 g = 179.19 mcg DFE folate.
    expect(dinner.candidate!.foodId).toBe("usda-172421");
    expect(dinner.candidate!.grams).toBe(99);
    expect(dinner.focus.nutrientId).toBe("folateDfe");
    expect(dinner.focus.contribution).toBe(179.19);
    expect(dinner.focus.contributionPct).toBe(44.8);
  });

  it("never ranks by the per-100 g maximum", () => {
    // Sunflower seed kernels carry 325 mg magnesium per 100 g, but their
    // catalogue serving is a 28 g handful.
    const { plan } = planMealOpportunities(input());
    for (const opportunity of plan.opportunities) {
      expect(opportunity.candidate!.grams).toBeLessThanOrEqual(245);
      expect(opportunity.candidate!.servingLabel).not.toBe("100 g");
    }
  });

  it("uses the exact configured lead time", () => {
    const { plan } = planMealOpportunities(input());
    const breakfast = plan.opportunities[0].occurrence;
    expect(breakfast.plannedUtc).toBe("2026-11-16T15:00:00.000Z");
    expect(breakfast.reminderUtc).toBe("2026-11-16T14:00:00.000Z");
    expect(breakfast.reminderLocalTime).toBe("07:00");

    const shorter = planMealOpportunities(input({ preferences: { leadMinutes: 30 } }));
    expect(shorter.plan.opportunities[0].occurrence.reminderUtc).toBe("2026-11-16T14:30:00.000Z");
  });
});

describe("planner · suppression", () => {
  it("drops a past-due idea instead of delivering it late", () => {
    // 19:00 in America/Denver: every reminder of the day has passed.
    const late = planMealOpportunities(input({ now: new Date("2026-11-17T02:00:00.000Z") }));
    expect(late.plan.opportunities).toHaveLength(0);
    const reasons = late.plan.occurrences.map((o) => o.reason);
    expect(reasons).toContain("past_due");
    expect(reasons.every((r) => r === "past_due")).toBe(true);
  });

  it("suppresses an idea that falls inside quiet hours, including across midnight", () => {
    const quietSchedule: ReminderSchedule = {
      ...SCHEDULE,
      meals: [{ id: "meal-early", name: "Breakfast", time: "06:30", dayOffset: 0, enabled: true }],
    };
    const result = planMealOpportunities(
      input({ schedule: quietSchedule, now: new Date("2026-11-16T12:00:00.000Z") }),
    );
    // The 05:30 reminder is inside the 21:30 → 07:00 quiet window.
    expect(result.plan.opportunities).toHaveLength(0);
    expect(result.plan.occurrences[0].reason).toBe("quiet_hours");
  });

  it("suppresses a meal that is already logged", () => {
    const logged: DiaryEntry[] = [
      ...DIARY,
      {
        id: "e2",
        date: LOCAL_DATE,
        foodId: "usda-169704",
        grams: 195,
        name: "Brown rice, cooked",
        meal: "lunch",
        addedAt: 2,
      },
    ];
    const result = planMealOpportunities(input({ diary: logged }));
    const lunch = result.plan.occurrences.find((o) => o.mealId === "meal-lunch");
    expect(lunch?.reason).toBe("meal_already_logged");
    expect(result.plan.opportunities.map((o) => o.occurrence.mealId)).toEqual([
      "meal-breakfast",
      "meal-dinner",
    ]);
  });

  it("suppresses a meal the user switched off", () => {
    const off: ReminderSchedule = {
      ...SCHEDULE,
      meals: SCHEDULE.meals.map((m) => (m.id === "meal-lunch" ? { ...m, enabled: false } : m)),
    };
    const result = planMealOpportunities(input({ schedule: off }));
    const lunch = result.plan.occurrences.find((o) => o.mealId === "meal-lunch");
    expect(lunch?.reason).toBe("meal_disabled");
  });

  it("suppresses a meal whose local time does not exist on that date", () => {
    const gapSchedule: ReminderSchedule = {
      ...SCHEDULE,
      timeZone: "America/New_York",
      meals: [{ id: "meal-gap", name: "Breakfast", time: "02:30", dayOffset: 0, enabled: true }],
    };
    const result = planMealOpportunities(
      input({
        schedule: gapSchedule,
        localDate: "2026-03-08",
        diary: diaryOn("2026-03-08"),
        now: new Date("2026-03-08T12:00:00.000Z"),
      }),
    );
    expect(result.plan.opportunities).toHaveLength(0);
    expect(result.plan.occurrences[0].reason).toBe("invalid_time");
  });

  it("resolves an ambiguous local time to the earlier instant, once", () => {
    const overlapSchedule: ReminderSchedule = {
      ...SCHEDULE,
      timeZone: "America/New_York",
      // No quiet window, so the resolution itself is what is under test.
      quietFrom: "12:00",
      quietUntil: "12:00",
      meals: [{ id: "meal-overlap", name: "Breakfast", time: "01:30", dayOffset: 0, enabled: true }],
    };
    const result = planMealOpportunities(
      input({
        schedule: overlapSchedule,
        localDate: "2026-11-01",
        diary: diaryOn("2026-11-01"),
        now: new Date("2026-10-31T23:00:00.000Z"),
      }),
    );
    expect(result.plan.opportunities).toHaveLength(1);
    expect(result.plan.occurrences[0].plannedUtc).toBe("2026-11-01T05:30:00.000Z");
    expect(result.plan.occurrences.filter((o) => o.mealId === "meal-overlap")).toHaveLength(1);
  });

  it("suppresses an idea when no catalogue food fits the meal", () => {
    // Only lunch/dinner foods are available, so the breakfast slot has none.
    const lunchOnly = FOODS.filter((f) => ["usda-172421", "usda-168462"].includes(f.id));
    const result = planMealOpportunities(input({ foods: lunchOnly }));
    const breakfast = result.plan.occurrences.find((o) => o.mealId === "meal-breakfast");
    expect(breakfast?.reason).toBe("no_candidate");
  });
});

describe("planner · preferences and exclusions", () => {
  it("honours an explicit exclusion only where the metadata verifies it", () => {
    const result = planMealOpportunities(input({ exclusions: ["dairy"] }));
    const breakfast = result.plan.opportunities[0];
    expect(breakfast.candidate!.foodId).not.toBe("usda-170886");
    expect(breakfast.candidate!.foodId).not.toBe("usda-170872");
  });

  it("honours a diet pattern", () => {
    const result = planMealOpportunities(input({ diet: "vegan" }));
    for (const opportunity of result.plan.opportunities) {
      expect(["usda-171477", "usda-171986"]).not.toContain(opportunity.candidate!.foodId);
    }
  });

  it("never claims a food is allergen free", () => {
    const result = planMealOpportunities(input());
    const text = JSON.stringify(result.plan);
    expect(text).not.toMatch(/allergen|gluten free|dairy free|safe for you/i);
  });

  it("does not repeat a food within the day", () => {
    const result = planMealOpportunities(input());
    const foods = result.plan.opportunities.map((o) => o.candidate!.foodId);
    expect(new Set(foods).size).toBe(foods.length);
  });

  it("offers a different candidate when the user asks for another idea", () => {
    const first = planMealOpportunities(input());
    const breakfast = first.plan.opportunities[0];
    expect(breakfast.candidates.length).toBeGreaterThan(1);
    const second = breakfast.candidates[1];
    expect(second.foodId).not.toBe(breakfast.candidate!.foodId);
    // Both are real catalogue servings.
    const catalogue = FOODS.find((f) => f.id === second.foodId)!;
    expect(catalogue.servings[0].grams).toBe(second.grams);
  });
});

describe("planner · coverage and unknowns", () => {
  it("reports incomplete nutrient coverage instead of treating it as zero", () => {
    // Light tuna has no vitamin D row in the catalogue, so a day that
    // includes it cannot make a vitamin D claim.
    const diary: DiaryEntry[] = [
      {
        id: "e1",
        date: LOCAL_DATE,
        foodId: "usda-171986",
        grams: 85,
        name: "Light tuna, canned in water",
        meal: "snacks",
        addedAt: 1,
      },
    ];
    const result = planMealOpportunities(input({ diary }));
    expect(result.plan.hasUnknownNutrients).toBe(true);
    const vitaminD = result.plan.coverage.find((c) => c.nutrientId === "vitaminD");
    expect(vitaminD?.complete).toBe(false);
  });

  it("never produces a gap or shortfall claim", () => {
    const result = planMealOpportunities(input());
    const text = JSON.stringify(result.plan);
    expect(text).not.toMatch(/deficien|short of|you are low|catch up|you.?re missing|need more|aim for/i);
  });
});

describe("planner · caps and the stable occurrence key", () => {
  const fourMeals: ReminderSchedule = {
    ...SCHEDULE,
    meals: [
      ...SCHEDULE.meals,
      { id: "meal-supper", name: "Supper", time: "20:00", dayOffset: 0, enabled: true },
    ],
  };

  it("caps the day at three ideas", () => {
    const result = planMealOpportunities(input({ schedule: fourMeals }));
    expect(result.plan.opportunities).toHaveLength(3);
    const capped = result.plan.occurrences.find((o) => o.mealId === "meal-supper");
    expect(capped?.reason).toBe("daily_cap_reached");
  });

  it("keeps the same occurrence keys across plan revisions", () => {
    const first = planMealOpportunities(input({ schedule: fourMeals }));
    const keys = first.plan.opportunities.map((o) => o.occurrence.occurrenceKey);
    expect(keys).toHaveLength(3);

    // A second revision with the same inputs offers the same three ideas.
    const second = planMealOpportunities(input({ schedule: fourMeals, planRevision: 2 }));
    expect(second.plan.opportunities.map((o) => o.occurrence.occurrenceKey)).toEqual(keys);
    expect(second.plan.opportunities).toHaveLength(3);
    expect(second.plan.occurrences.find((o) => o.mealId === "meal-supper")?.reason).toBe(
      "daily_cap_reached",
    );
  });

  it("does not let a diary edit hand out extra ideas", () => {
    const first = planMealOpportunities(input({ schedule: fourMeals }));
    const keys = first.plan.opportunities.map((o) => o.occurrence.occurrenceKey);

    const edited: DiaryEntry[] = [
      ...DIARY,
      {
        id: "e2",
        date: LOCAL_DATE,
        foodId: "usda-170567",
        grams: 28,
        name: "Almonds",
        meal: "snacks",
        addedAt: 2,
      },
    ];
    const second = planMealOpportunities(input({ schedule: fourMeals, diary: edited, planRevision: 2 }));
    expect(second.plan.opportunities).toHaveLength(3);
    expect(second.plan.opportunities.map((o) => o.occurrence.occurrenceKey)).toEqual(keys);
  });

  it("keeps the occurrence key when the meal is renamed", () => {
    const first = planMealOpportunities(input());
    const key = first.plan.opportunities[0].occurrence.occurrenceKey;

    const renamed: ReminderSchedule = {
      ...SCHEDULE,
      meals: SCHEDULE.meals.map((m) => (m.id === "meal-breakfast" ? { ...m, name: "Morning plate" } : m)),
    };
    const second = planMealOpportunities(input({ schedule: renamed }));
    expect(second.plan.opportunities[0].occurrence.occurrenceKey).toBe(key);
    expect(second.plan.opportunities[0].occurrence.mealName).toBe("Morning plate");
  });

  it("keeps a skipped meal skipped across revisions", () => {
    const first = planMealOpportunities(input());
    const key = first.plan.opportunities[0].occurrence.occurrenceKey;
    const ledger: Ledger = {
      [key]: {
        occurrenceKey: key,
        mealId: "meal-breakfast",
        localDate: LOCAL_DATE,
        state: "skipped",
        snoozeUntil: null,
        candidateIndex: 0,
        updatedAt: 1,
      },
    };
    const second = planMealOpportunities(input({ ledger }));
    const breakfast = second.plan.occurrences.find((o) => o.mealId === "meal-breakfast");
    expect(breakfast?.reason).toBe("meal_skipped");
    expect(second.plan.opportunities.map((o) => o.occurrence.mealId)).toEqual([
      "meal-lunch",
      "meal-dinner",
    ]);
  });

  it("offers at most one idea per meal slot", () => {
    const twoBreakfasts: ReminderSchedule = {
      ...SCHEDULE,
      meals: [
        { id: "meal-a", name: "Breakfast", time: "08:00", dayOffset: 0, enabled: true },
        { id: "meal-b", name: "Breakfast", time: "09:00", dayOffset: 0, enabled: true },
      ],
    };
    const result = planMealOpportunities(input({ schedule: twoBreakfasts }));
    expect(result.plan.opportunities).toHaveLength(1);
    expect(result.plan.occurrences.find((o) => o.mealId === "meal-b")?.reason).toBe(
      "per_meal_cap_reached",
    );
  });
});

describe("planner · snooze handling", () => {
  /** No quiet window, so the snooze time itself is not the thing under test. */
  const openSchedule: ReminderSchedule = { ...SCHEDULE, quietFrom: "12:00", quietUntil: "12:00" };

  it("moves a snoozed idea to its new time", () => {
    const { plan } = planMealOpportunities(input({ schedule: openSchedule }));
    const opportunity = plan.opportunities[0];
    const key = opportunity.occurrence.occurrenceKey;
    const snoozeUntil = new Date(NOW.getTime() + 15 * 60_000).toISOString();
    const ledger = ledgerWith({
      [key]: {
        occurrenceKey: key,
        mealId: opportunity.occurrence.mealId,
        localDate: LOCAL_DATE,
        state: "snoozed",
        snoozeUntil,
        candidateIndex: 0,
        updatedAt: 1,
      },
    });
    const result = planMealOpportunities(input({ schedule: openSchedule, ledger }));
    const snoozed = result.plan.opportunities[0];
    expect(snoozed.occurrence.reminderUtc).toBe(snoozeUntil);
    expect(snoozed.occurrence.reminderLocalTime).toBe("06:15");
  });

  it("expires a snooze whose time has passed", () => {
    const { plan } = planMealOpportunities(input({ schedule: openSchedule }));
    const key = plan.opportunities[0].occurrence.occurrenceKey;
    const ledger = ledgerWith({
      [key]: {
        occurrenceKey: key,
        mealId: plan.opportunities[0].occurrence.mealId,
        localDate: LOCAL_DATE,
        state: "snoozed",
        snoozeUntil: new Date(NOW.getTime() - 60_000).toISOString(),
        candidateIndex: 0,
        updatedAt: 1,
      },
    });
    const result = planMealOpportunities(input({ schedule: openSchedule, ledger }));
    expect(result.plan.occurrences[0].reason).toBe("snooze_expired");
    expect(result.plan.opportunities).toHaveLength(2);
  });

  it("refuses a snooze that would run past the meal", () => {
    const { plan } = planMealOpportunities(input({ schedule: openSchedule }));
    const key = plan.opportunities[0].occurrence.occurrenceKey;
    const ledger = ledgerWith({
      [key]: {
        occurrenceKey: key,
        mealId: plan.opportunities[0].occurrence.mealId,
        localDate: LOCAL_DATE,
        state: "snoozed",
        snoozeUntil: new Date(Date.parse(plan.opportunities[0].occurrence.plannedUtc!) + 60_000).toISOString(),
        candidateIndex: 0,
        updatedAt: 1,
      },
    });
    const result = planMealOpportunities(input({ schedule: openSchedule, ledger }));
    expect(result.plan.occurrences[0].reason).toBe("snooze_invalid");
  });
});

describe("planner · versioned inputs", () => {
  it("changes the input revision when an input changes", () => {
    const first = planMealOpportunities(input());
    const edited = planMealOpportunities(
      input({
        diary: [...DIARY, { ...DIARY[0], id: "e2", grams: 200 }],
        planRevision: 2,
      }),
    );
    expect(edited.plan.inputRevision).not.toBe(first.plan.inputRevision);
    expect(edited.plan.versions.diaryRevision).not.toBe(first.plan.versions.diaryRevision);
  });

  it("detects a stale plan", () => {
    const { plan } = planMealOpportunities(input());
    const versions = computeVersions(input());
    expect(isPlanStale(plan, versions)).toBe(false);
    expect(
      isPlanStale(plan, { ...versions, scheduleRevision: versions.scheduleRevision + 1 }),
    ).toBe(true);
    expect(isPlanStale(plan, { ...versions, catalogueVersion: "other" })).toBe(true);
  });

  it("records the ledger so a later revision keeps the handled occurrence", () => {
    const first = planMealOpportunities(input());
    expect(Object.keys(first.ledger)).toHaveLength(3);
    const second = planMealOpportunities(input({ ledger: first.ledger }));
    expect(second.ledger).toBe(first.ledger);
    expect(second.plan.opportunities).toHaveLength(3);
  });
});
