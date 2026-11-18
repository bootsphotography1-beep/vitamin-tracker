import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FOODS } from "../src/data/foods";
import { CONSENT_VERSION } from "../src/data/planVersions";
import { PENDING_EDUCATION, approvedEducation, displayableEducation } from "../src/data/timingEducation";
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
import { detectPreviewTransport } from "../src/lib/notificationTransport";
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

describe("private payload", () => {
  it("carries only the allowlisted fields and the constant copy", () => {
    const payload = buildPrivatePayload("meal-breakfast@2026-11-16");
    expect(Object.keys(payload).sort()).toEqual([...PAYLOAD_ALLOWLIST].sort());
    expect(payload.title).toBe(PRIVATE_PAYLOAD_TITLE);
    expect(payload.title).toBe("Mike");
    expect(payload.body).toBe(PRIVATE_PAYLOAD_BODY);
    expect(payload.body).toBe("Your meal idea is ready.");
    expect(payload.hint).toBe(PRIVATE_PAYLOAD_HINT);
    expect(payload.hint).toBe("Open Mike to see it.");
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

describe("preview-only transport", () => {
  it("never schedules anything", () => {
    const transport = detectPreviewTransport();
    const payload = buildPrivatePayload("meal-breakfast@2026-11-16");
    const result = transport.schedule({ id: "job-1", at: "2026-11-16T14:00:00.000Z", payload });
    expect(result.scheduled).toBe(false);
    expect(result.reason).toBe("preview_only");
    expect(transport.canDeliverInBackground).toBe(false);
    expect(transport.capability).toBe("preview_only");
    expect(transport.getPermissionState()).toBe("preview_only");
  });

  it("renders a preview without sending anything", () => {
    const transport = detectPreviewTransport();
    const payload = buildPrivatePayload("meal-breakfast@2026-11-16");
    expect(transport.preview(payload)).toEqual({ rendered: true });
  });

  it("never asks the browser for notification permission anywhere in the source", () => {
    const root = join(process.cwd(), "src");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry)) files.push(full);
      }
    };
    walk(root);
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      // Comments may talk about the rule; the code may not break it.
      const code = stripComments(readFileSync(file, "utf8"));
      expect(code, file).not.toMatch(/requestPermission/);
      expect(code, file).not.toMatch(/new\s+Notification\s*\(/);
      expect(code, file).not.toMatch(/showNotification|serviceWorker\.register/);
    }
  });
});

describe("education registry", () => {
  it("shows the five approved source-linked cards and no pending copy", () => {
    const displayable = displayableEducation();
    expect(displayable).toHaveLength(5);
    expect(displayable.map((e) => e.key)).toEqual([
      "calmer_evening",
      "vitamin_d_fat",
      "vitamin_c_plant_iron",
      "supplement_timing",
      "magnesium_and_sleep",
    ]);
    for (const entry of displayable) {
      expect(entry.reviewStatus).not.toBe("clinical_pending");
      expect(entry.sourceUrl).toMatch(/^https:\/\//);
    }
  });

  it("keeps pending copy out of the displayable registry", () => {
    for (const entry of PENDING_EDUCATION) {
      expect(entry.reviewStatus).toBe("clinical_pending");
      expect(displayableEducation().some((d) => d.key === entry.key)).toBe(false);
    }
  });

  it("attaches no pending copy to a plan", () => {
    // Nothing is clinically approved yet, so a live plan attaches nothing.
    expect(approvedEducation()).toHaveLength(0);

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

    const serialised = JSON.stringify(plan);
    expect(serialised).not.toMatch(/melatonin/i);
    expect(serialised).not.toMatch(/melatonin_evidence|calcium_iron_spacing/);
    expect(serialised).not.toMatch(/clinical_pending/);
  });

  it("never claims a nutrient improves sleep", () => {
    const text = displayableEducation()
      .map((e) => `${e.title} ${e.body}`)
      .join(" ")
      .toLowerCase();
    expect(text).not.toMatch(/helps?\s+(you\s+)?sleep/);
    expect(text).not.toMatch(/boosts?\s+sleep|better sleep|sleep better/);
    // The magnesium card states the limitation instead of a benefit.
    expect(text).toMatch(/research is limited and reviews disagree/);
    expect(text).toMatch(/does not recommend magnesium to improve sleep/);
  });
});

/** Remove comments so a rule can be stated in prose without breaking it. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}
