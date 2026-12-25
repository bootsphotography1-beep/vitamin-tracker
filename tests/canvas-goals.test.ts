import { describe, expect, it } from "vitest";
import { daySentence, listed, nextMeal, share, standing, weekEnding, type Goal } from "../src/components/canvas/goals";

/* The easy-to-read dashboards (H Numbers, J Next, K Week) say where a day stands in words. These are the words. */

const goal = (name: string, eaten: number | null, of: number | null): Goal => ({ id: name.toLowerCase(), name, unit: "g", eaten, goal: of });

describe("where a goal stands", () => {
  it("adds up with the rounded numbers beside it", () => {
    for (const [eaten, of] of [[113.6, 159.5], [1497.5, 2000.4], [0.4, 56.5]] as const) {
      const { state, by } = standing({ eaten, goal: of });
      expect(state).toBe("to-go");
      expect(Math.round(eaten) + by).toBe(Math.round(of));
    }
  });
  it("is reached at the goal and over past it", () => {
    expect(standing({ eaten: 160.3, goal: 160 })).toEqual({ state: "reached", by: 0 });
    expect(standing({ eaten: 172, goal: 160 })).toEqual({ state: "over", by: 12 });
  });
  it("never guesses", () => {
    expect(standing({ eaten: null, goal: 160 }).state).toBe("unknown");
    expect(standing({ eaten: 90, goal: null }).state).toBe("no-goal");
    expect(standing({ eaten: 90, goal: 0 }).state).toBe("no-goal");
  });
  it("keeps its bar between empty and full", () => {
    expect(share({ eaten: 80, goal: 160 })).toBe(.5);
    expect(share({ eaten: 400, goal: 160 })).toBe(1);
    expect(share({ eaten: null, goal: 160 })).toBe(0);
    expect(share({ eaten: 80, goal: null })).toBe(0);
  });
});

describe("the day in one sentence", () => {
  const day = [goal("Protein", 114, 160), goal("Carbs", 166, 214), goal("Fat", 43, 56)];
  it("names the goal with the most to go by share, not by grams", () => {
    expect(daySentence(day, true, "today")).toBe("Protein has the most to go: 46 g.");
  });
  it("speaks of a past day in the past", () => {
    expect(daySentence(day, true, "past")).toBe("Protein ended 46 g short.");
  });
  it("says when everything is there", () => {
    expect(daySentence([goal("Protein", 160, 160), goal("Carbs", 230, 214), goal("Fat", 56, 56)], true, "today")).toBe("Protein, carbs and fat have all reached their goals.");
    expect(daySentence([goal("Protein", 160, 160)], true, "today")).toBe("Protein has reached its goal.");
  });
  it("says nothing it does not know", () => {
    expect(daySentence([goal("Protein", null, 160), goal("Fat", 60, 56)], true, "today")).toBe("");
    expect(daySentence([goal("Protein", 90, null)], true, "today")).toBe("");
  });
  it("handles an empty day", () => {
    expect(daySentence(day, false, "today")).toBe("Nothing logged yet today.");
    expect(daySentence(day, false, "past")).toBe("Nothing was logged this day.");
    expect(daySentence(day, false, "later")).toBe("Nothing planned yet.");
  });
  it("joins names the way people write them", () => {
    expect([listed(["Protein"]), listed(["Protein", "Fat"]), listed([])]).toEqual(["Protein", "Protein and fat", ""]);
  });
});

describe("the week on the chart", () => {
  it("ends today and stays put while days in it are picked", () => {
    const week = weekEnding("2026-12-22", "2026-12-22");
    expect(week).toEqual(["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22"]);
    for (const day of week) expect(weekEnding(day, "2026-12-22")).toEqual(week);
  });
  it("moves a whole week at a time, across a year and a clock change", () => {
    expect(weekEnding("2026-12-15", "2026-12-22")).toEqual(weekEnding("2026-12-09", "2026-12-22"));
    expect(weekEnding("2025-12-31", "2026-01-07").at(-1)).toBe("2025-12-31");
    expect(weekEnding("2026-11-01", "2026-11-04")).toContain("2026-11-01");
  });
  it("holds a day that is still to come", () => {
    expect(weekEnding("2026-12-24", "2026-12-22").at(-1)).toBe("2026-12-24");
  });
});

describe("the next meal", () => {
  const meals = (...full: string[]) => ["breakfast", "lunch", "dinner", "snacks"].map(id => ({ id, list: full.includes(id) ? [1] : [] }));
  it("follows the last meal eaten, whatever was snacked on", () => {
    expect(nextMeal(meals("breakfast", "lunch", "snacks"))?.id).toBe("dinner");
    expect(nextMeal(meals("lunch"))?.id).toBe("dinner");
    expect(nextMeal(meals("snacks"))?.id).toBe("breakfast");
    expect(nextMeal(meals())?.id).toBe("breakfast");
  });
  it("is none once dinner is in", () => {
    expect(nextMeal(meals("breakfast", "dinner"))).toBeUndefined();
  });
});
