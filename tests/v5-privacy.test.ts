import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FOODS } from "../src/data/foods";
import { CONSENT_VERSION } from "../src/data/planVersions";
import { planMealOpportunities } from "../src/lib/mealPlan";
import {
  buildPrivatePayload,
  isPrivatePayload,
  PAYLOAD_ALLOWLIST,
  previewLogLine,
  PRIVATE_PAYLOAD_BODY,
  PRIVATE_PAYLOAD_HINT,
  PRIVATE_PAYLOAD_TITLE,
  serialisePayload,
} from "../src/lib/notificationPayload";
import type { ReminderSchedule } from "../src/lib/reminderSchedule";

/** The private transport payload, the preview-only transport and the rule
 *  that pending copy is never promoted into a live surface. */

const MALICIOUS_NAME = `Breakfast"); DROP TABLE diary; -- <script>alert('x')</script> Free vitamin C 500mg`;

const SCHEDULE: ReminderSchedule = {
  id: "schedule-test",
  meals: [{ id: "meal-evil", name: MALICIOUS_NAME, time: "08:00", dayOffset: 0, enabled: true }],
  bedtime: "22:30",
  quietFrom: "21:30",
  quietUntil: "07:00",
  timeZone: "America/Denver",
  revision: 1,
  savedAt: 0,
};

// Meal ideas are off by default. These tests cover the feature itself, so it is switched on here.
import { setMealIdeasEnabled as __setMealIdeas } from "../src/lib/mikeFeatures";
__setMealIdeas(true);

describe("private payload", () => {
  it("carries only the allowlisted fields and the constant copy", () => {
    const payload = buildPrivatePayload("meal-breakfast@2026-11-16");
    expect(Object.keys(payload).sort()).toEqual([...PAYLOAD_ALLOWLIST].sort());
    expect(payload.title).toBe(PRIVATE_PAYLOAD_TITLE);
    expect(payload.title).toBe("Mike");
    expect(payload.body).toBe(PRIVATE_PAYLOAD_BODY);
    expect(payload.body).toBe("Time to log a meal.");
    expect(payload.hint).toBe(PRIVATE_PAYLOAD_HINT);
    expect(payload.hint).toBe("Open Mike when you're ready.");
    expect(isPrivatePayload(payload)).toBe(true);
  });

  it("is identical for every occurrence apart from the opaque id", () => {
    const a = buildPrivatePayload("meal-breakfast@2026-11-16");
    const b = buildPrivatePayload("meal-dinner@2026-11-16");
    expect(a.title).toBe(b.title);
    expect(a.body).toBe(b.body);
    expect(a.hint).toBe(b.hint);
    expect(a.occurrenceId).not.toBe(b.occurrenceId);
  });

  it("never carries a meal name, a food, a nutrient or diary content", () => {
    const { plan } = planMealOpportunities({
      now: new Date("2026-11-16T13:00:00.000Z"),
      localDate: "2026-11-16",
      schedule: SCHEDULE,
      consent: { version: CONSENT_VERSION, granted: true, grantedAt: 1, revokedAt: null },
      preferences: { leadMinutes: 60 },
      diet: "none",
      exclusions: [],
      diary: [
        {
          id: "e1",
          date: "2026-11-16",
          foodId: "usda-173944",
          grams: 118,
          name: "Banana",
          meal: "snacks",
          addedAt: 1,
        },
      ],
      foods: FOODS,
      ledger: {},
      paused: false,
      planRevision: 1,
    });

    expect(plan.opportunities.length).toBeGreaterThan(0);
    const opportunity = plan.opportunities[0];
    const wire = serialisePayload(opportunity.payload);

    // The user's own text, the food and the nutrient stay out of the wire.
    expect(wire).not.toContain(MALICIOUS_NAME);
    expect(wire).not.toContain("DROP TABLE");
    expect(wire).not.toContain("script");
    expect(wire).not.toContain(opportunity.candidate!.name);
    expect(wire).not.toContain("vitamin");
    expect(wire).not.toContain("Banana");
    expect(wire).not.toContain("calcium");
    // Only the opaque id and its deep link identify the occurrence.
    expect(wire).toContain(opportunity.payload.occurrenceId);
    expect(opportunity.payload.occurrenceId).toMatch(/^occ_[0-9a-f]{16}$/);
    expect(opportunity.payload.deepLink).toBe(
      `/meal-idea?occurrence=${opportunity.payload.occurrenceId}`,
    );
  });

  it("rejects a payload that carries anything extra", () => {
    const payload = buildPrivatePayload("meal-breakfast@2026-11-16");
    expect(isPrivatePayload({ ...payload, mealName: "Dinner" })).toBe(false);
    expect(isPrivatePayload({ ...payload, body: "Your iron is low" })).toBe(false);
    expect(isPrivatePayload({ ...payload, occurrenceId: "dinner" })).toBe(false);
    expect(isPrivatePayload(null)).toBe(false);
  });

  it("logs an opaque id and a reason code, never content", () => {
    const payload = buildPrivatePayload("meal-evil@2026-11-16");
    const line = previewLogLine(payload, "suppressed", "quiet_hours");
    expect(line.occurrenceId).toBe(payload.occurrenceId);
    expect(line.reason).toBe("quiet_hours");
    const serialised = JSON.stringify(line);
    expect(serialised).not.toContain(MALICIOUS_NAME);
    expect(serialised).not.toContain("vitamin");
  });
});

/** Remove comments so a rule can be stated in prose without breaking it. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}
