import { describe, expect, it } from "vitest";
import {
  nearestOccurrence,
  occurrencesForDate,
  resolveMealContext,
  slotForScheduledMeal,
  type MealScheduleLike,
} from "../src/lib/mealContext";
import { resolveLocalTime } from "../src/lib/localTime";

const ZONE = "America/Denver";
const NY = "America/New_York";

/** The instant of a local wall-clock time in a zone (null when it does not
 *  exist). Using the app's own resolver keeps the test honest about DST. */
function at(date: string, time: string, zone = ZONE): number {
  const resolved = resolveLocalTime(date, time, zone);
  if (!resolved) throw new Error(`${date} ${time} does not exist in ${zone}`);
  return resolved.epochMs;
}

function schedule(
  meals: MealScheduleLike["meals"],
  timeZone = ZONE,
): MealScheduleLike {
  return { meals, timeZone };
}

describe("meal context resolver", () => {
  it("morning: breakfast window from local time", () => {
    const r = resolveMealContext({
      now: at("2026-11-16", "06:00"),
      selectedDate: "2026-11-16",
      deviceZone: ZONE,
    });
    expect(r.kind).toBe("breakfast");
    expect(r.meal).toBe("breakfast");
    expect(r.actionLabel).toBe("Log breakfast");
    expect(r.heading).toBe("Breakfast, at your pace");
    expect(r.basis).toBe("local");
    expect(r.footer).toBe("Based on local time · Change");
  });

  it("lunch window boundary is inclusive at 11:00 and 15:59", () => {
    const at11 = resolveMealContext({
      now: at("2026-11-16", "11:00"),
      selectedDate: "2026-11-16",
      deviceZone: ZONE,
    });
    expect(at11.meal).toBe("lunch");
    const at1559 = resolveMealContext({
      now: at("2026-11-16", "15:59"),
      selectedDate: "2026-11-16",
      deviceZone: ZONE,
    });
    expect(at1559.meal).toBe("lunch");
  });

  it("dinner window and the late fallback", () => {
    const dinner = resolveMealContext({
      now: at("2026-11-16", "16:30"),
      selectedDate: "2026-11-16",
      deviceZone: ZONE,
    });
    expect(dinner.meal).toBe("dinner");
    expect(dinner.actionLabel).toBe("Log dinner");

    const late = resolveMealContext({
      now: at("2026-11-16", "22:00"),
      selectedDate: "2026-11-16",
      deviceZone: ZONE,
    });
    expect(late.kind).toBe("neutral");
    expect(late.meal).toBeNull();
    expect(late.actionLabel).toBe("Log food");
    expect(late.reason).toBe("late");
    expect(late.footer).toBe("Choose any meal · Nothing is assumed");

    const early = resolveMealContext({
      now: at("2026-11-16", "02:00"),
      selectedDate: "2026-11-16",
      deviceZone: ZONE,
    });
    expect(early.kind).toBe("neutral");
    expect(early.reason).toBe("late");
  });

  it("a saved schedule overrides the wall-clock defaults", () => {
    const s = schedule([
      { id: "meal-breakfast", name: "Breakfast", time: "15:30", dayOffset: 0, enabled: true },
    ]);
    // 15:30 local. The wall clock would say dinner; the schedule says
    // breakfast.
    const r = resolveMealContext({
      now: at("2026-11-16", "15:30"),
      selectedDate: "2026-11-16",
      schedule: s,
      deviceZone: ZONE,
    });
    expect(r.kind).toBe("breakfast");
    expect(r.meal).toBe("breakfast");
    expect(r.source).toBe("schedule");
    expect(r.basis).toBe("schedule");
    expect(r.footer).toBe("Based on your meal times · Change");
  });

  it("a saved zone disagrees with the device zone", () => {
    const s = schedule(
      [{ id: "meal-lunch", name: "Lunch", time: "12:30", dayOffset: 0, enabled: true }],
      "Europe/Berlin",
    );
    // 12:30 in Berlin is 04:30 in Denver: the schedule zone wins.
    const r = resolveMealContext({
      now: at("2026-11-16", "12:30", "Europe/Berlin"),
      selectedDate: "2026-11-16",
      schedule: s,
      deviceZone: ZONE,
    });
    expect(r.meal).toBe("lunch");
    expect(r.source).toBe("schedule");
  });

  it("an overnight dayOffset:1 meal lands on the selected date", () => {
    const s = schedule([
      { id: "meal-breakfast", name: "Breakfast", time: "23:30", dayOffset: 1, enabled: true },
    ]);
    // Anchored on the 15th, the occurrence lands on the 16th at 23:30 local.
    const occurrences = occurrencesForDate(s, "2026-11-16", ZONE);
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0].instant).toBe(at("2026-11-16", "23:30"));
    // The same meal also lands on the 15th (anchored on the 14th).
    expect(occurrencesForDate(s, "2026-11-15", ZONE)).toHaveLength(1);
  });

  it("a next-calendar-day occurrence is excluded from the current date", () => {
    const s = schedule([
      { id: "meal-breakfast", name: "Breakfast", time: "23:30", dayOffset: 1, enabled: true },
    ]);
    // For the 15th the meal anchored on the 15th lands on the 16th, so the
    // 15th only carries the occurrence anchored on the 14th.
    const occurrences = occurrencesForDate(s, "2026-11-15", ZONE);
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0].instant).toBe(at("2026-11-15", "23:30"));
  });

  it("DST gap: a nonexistent local time is skipped", () => {
    // 2026-03-08 in New York: 02:30 does not exist (spring forward).
    const s = schedule(
      [{ id: "meal-breakfast", name: "Breakfast", time: "02:30", dayOffset: 0, enabled: true }],
      NY,
    );
    expect(occurrencesForDate(s, "2026-03-08", NY)).toHaveLength(0);
  });

  it("DST overlap: the earlier instant is used exactly once", () => {
    // 2026-11-01 in New York: 01:30 happens twice (fall back).
    const s = schedule(
      [{ id: "meal-breakfast", name: "Breakfast", time: "01:30", dayOffset: 0, enabled: true }],
      NY,
    );
    const occurrences = occurrencesForDate(s, "2026-11-01", NY);
    expect(occurrences).toHaveLength(1);
    // The earlier instant is 05:30 UTC, not 06:30 UTC.
    expect(occurrences[0].instant).toBe(Date.parse("2026-11-01T05:30:00Z"));
  });

  it("the candidate window reaches 90 minutes back and 180 minutes ahead", () => {
    const s = schedule([
      { id: "meal-lunch", name: "Lunch", time: "12:00", dayOffset: 0, enabled: true },
    ]);
    const occ = occurrencesForDate(s, "2026-11-16", ZONE);
    // 13:30 local is 90 minutes after noon: the oldest candidate still counts.
    expect(nearestOccurrence(occ, at("2026-11-16", "13:30"))).not.toBeNull();
    // 13:31 local is 91 minutes after noon: too late.
    expect(nearestOccurrence(occ, at("2026-11-16", "13:31"))).toBeNull();
    // 09:00 local is 180 minutes before noon: the earliest candidate counts.
    expect(nearestOccurrence(occ, at("2026-11-16", "09:00"))).not.toBeNull();
    // 08:59 local is 181 minutes before noon: too early.
    expect(nearestOccurrence(occ, at("2026-11-16", "08:59"))).toBeNull();
  });

  it("a tie prefers the past occurrence, then the configured order", () => {
    const s = schedule([
      { id: "meal-breakfast", name: "Breakfast", time: "12:00", dayOffset: 0, enabled: true },
      { id: "meal-lunch", name: "Lunch", time: "14:00", dayOffset: 0, enabled: true },
    ]);
    const occ = occurrencesForDate(s, "2026-11-16", ZONE);
    // 13:00 local is exactly between 12:00 and 14:00.
    const chosen = nearestOccurrence(occ, at("2026-11-16", "13:00"));
    expect(chosen).not.toBeNull();
    expect(chosen!.instant).toBe(at("2026-11-16", "12:00"));
  });

  it("a disabled meal is never a candidate", () => {
    const s = schedule([
      { id: "meal-breakfast", name: "Breakfast", time: "08:00", dayOffset: 0, enabled: false },
    ]);
    expect(occurrencesForDate(s, "2026-11-16", ZONE)).toHaveLength(0);
    const r = resolveMealContext({
      now: at("2026-11-16", "08:00"),
      selectedDate: "2026-11-16",
      schedule: s,
      deviceZone: ZONE,
    });
    expect(r.kind).toBe("neutral");
  });

  it("an unknown custom meal slot is neutral and manual", () => {
    const s = schedule([
      { id: "custom-1", name: "Brunch thing", time: "10:00", dayOffset: 0, enabled: true },
    ]);
    const r = resolveMealContext({
      now: at("2026-11-16", "10:00"),
      selectedDate: "2026-11-16",
      schedule: s,
      deviceZone: ZONE,
    });
    expect(r.kind).toBe("neutral");
    expect(r.meal).toBeNull();
    expect(r.reason).toBe("custom");
    expect(r.footer).toBe("Choose any meal · Nothing is assumed");
  });

  it("recognises stable ids and exact canonical names only", () => {
    expect(slotForScheduledMeal({ id: "meal-breakfast", name: "Anything" })).toBe("breakfast");
    expect(slotForScheduledMeal({ id: "x", name: "Lunch" })).toBe("lunch");
    expect(slotForScheduledMeal({ id: "x", name: "lunch" })).toBe("lunch");
    expect(slotForScheduledMeal({ id: "x", name: "Snacks" })).toBe("snacks");
    expect(slotForScheduledMeal({ id: "x", name: "Brunch" })).toBeNull();
    expect(slotForScheduledMeal({ id: "x", name: "Morning oats" })).toBeNull();
  });

  it("an invalid saved schedule or zone fails closed to neutral", () => {
    const badZone = resolveMealContext({
      now: at("2026-11-16", "06:00"),
      selectedDate: "2026-11-16",
      schedule: schedule(
        [{ id: "meal-breakfast", name: "Breakfast", time: "08:00", dayOffset: 0, enabled: true }],
        "Not/AZone",
      ),
      deviceZone: ZONE,
    });
    expect(badZone.kind).toBe("neutral");
    expect(badZone.reason).toBe("invalid");
    // It must NOT silently assert the device zone's meal.
    expect(badZone.meal).toBeNull();

    const badTime = resolveMealContext({
      now: at("2026-11-16", "06:00"),
      selectedDate: "2026-11-16",
      schedule: schedule([
        { id: "meal-breakfast", name: "Breakfast", time: "8am", dayOffset: 0, enabled: true },
      ]),
      deviceZone: ZONE,
    });
    expect(badTime.kind).toBe("neutral");
    expect(badTime.meal).toBeNull();
  });

  it("a historical date is neutral and never replaced by today", () => {
    const r = resolveMealContext({
      now: at("2026-11-16", "06:00"),
      selectedDate: "2026-11-15",
      deviceZone: ZONE,
    });
    expect(r.kind).toBe("neutral");
    expect(r.meal).toBeNull();
    expect(r.reason).toBe("historical");
    expect(r.actionLabel).toBe("Log food");
  });

  it("mentions a usual only when the diary really holds that meal", () => {
    const withHistory = resolveMealContext({
      now: at("2026-11-16", "06:00"),
      selectedDate: "2026-11-16",
      deviceZone: ZONE,
      hasHistory: (meal) => meal === "breakfast",
    });
    expect(withHistory.body).toBe("Your usual breakfast is ready to log.");

    const withoutHistory = resolveMealContext({
      now: at("2026-11-16", "06:00"),
      selectedDate: "2026-11-16",
      deviceZone: ZONE,
      hasHistory: () => false,
    });
    expect(withoutHistory.body).toBe("Start with what you ate.");
  });

  it("quiet hours never block logging: the resolver has no quiet input at all", () => {
    // 02:30 local is inside a typical quiet window, and it still resolves.
    const r = resolveMealContext({
      now: at("2026-11-16", "02:30"),
      selectedDate: "2026-11-16",
      deviceZone: ZONE,
    });
    expect(r.kind).toBe("neutral");
    expect(r.actionLabel).toBe("Log food");
  });
});
