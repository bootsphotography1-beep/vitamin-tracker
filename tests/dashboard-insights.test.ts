import { describe, expect, it } from "vitest";
import { buildDashboardHabits, buildDashboardInsights } from "../src/lib/dashboardInsights";
import { computeTotals } from "../src/lib/nutrition";
import type { CustomFood } from "../src/lib/storage";
import type { DiaryEntry } from "../src/lib/storage";
import type { Food } from "../src/data/foodTypes";
import { customToFood } from "../src/lib/foods";

function at(y: number, m: number, d: number, h = 12): Date {
  return new Date(y, m - 1, d, h, 0, 0, 0);
}

function entry(id: string, date: string, foodId: string, grams = 100): DiaryEntry {
  return {
    id,
    date,
    foodId,
    grams,
    name: foodId,
    meal: "breakfast",
    addedAt: 1,
  };
}

const customFood = (id: string, energy: number | null): CustomFood => ({
  id,
  name: id,
  servingGrams: 100,
  servingLabel: "100 g",
  perServing: { energy },
  createdAt: 1,
});

const fakeResolver = (foods: CustomFood[]): ((id: string) => Food | undefined) =>
  (id: string) => {
    const found = foods.find((f) => f.id === id);
    return found ? customToFood(found) : undefined;
  };

describe("buildDashboardHabits", () => {
  it("builds 21 Monday-Sunday days ending current week Sunday", () => {
    const now = at(2026, 11, 18);
    const res = buildDashboardHabits([], now);
    expect(res.days).toHaveLength(21);
    expect(res.days[0].dateKey).toBe("2026-11-02");
    expect(res.days[20].dateKey).toBe("2026-11-22");
    expect(res.rangeLabel).toBe("2 Nov – Now");
  });

  it("excludes demo, future, duplicate dates and invalid keys", () => {
    const now = at(2026, 11, 18);
    const entries = [
      entry("demo-1", "2026-11-05", "f"),
      entry("a", "2026-11-05", "f"),
      entry("b", "2026-11-30", "f"),
      entry("c", "not-a-date", "f"),
      entry("d", "2026-11-05", "f"),
      entry("e", "2026-11-10", "f"),
    ];
    const res = buildDashboardHabits(entries, now);
    const logged = res.days.filter((d) => d.status === "logged").map((d) => d.dateKey);
    expect(logged).toEqual(["2026-11-05", "2026-11-10"]);
    expect(res.allTime).toBe(2);
  });

  it("marks today and future days", () => {
    const now = at(2026, 11, 18);
    const res = buildDashboardHabits([], now);
    const today = res.days.find((d) => d.dateKey === "2026-11-18");
    expect(today?.isToday).toBe(true);
    expect(today?.status).toBe("unlogged");
    const future = res.days.find((d) => d.dateKey === "2026-11-22");
    expect(future?.status).toBe("future");
  });

  it("computes thisWeek and allTime", () => {
    const now = at(2026, 11, 18);
    const entries = [
      entry("a", "2026-11-16", "f"),
      entry("b", "2026-11-17", "f"),
      entry("c", "2026-10-01", "f"),
    ];
    const res = buildDashboardHabits(entries, now);
    expect(res.thisWeek).toBe(2);
    expect(res.allTime).toBe(3);
  });
});

describe("buildDashboardInsights", () => {
  it("anchors 7 consecutive days ending on selectedDate", () => {
    const selected = "2026-11-10";
    const res = buildDashboardInsights([], fakeResolver([]), selected);
    expect(res.days.map((d) => d.dateKey)).toEqual([
      "2026-11-04",
      "2026-11-05",
      "2026-11-06",
      "2026-11-07",
      "2026-11-08",
      "2026-11-09",
      "2026-11-10",
    ]);
    expect(res.selectedDay.dateKey).toBe("2026-11-10");
  });

  it("returns null for all-unknown, zero for measured zero, sum for partial", () => {
    const foods = [customFood("f1", null), customFood("f2", 0), customFood("f3", 100)];
    const entries = [
      entry("a", "2026-11-10", "f1", 100),
      entry("b", "2026-11-10", "f2", 100),
      entry("c", "2026-11-10", "f3", 100),
    ];
    const entries2 = [entry("d", "2026-11-09", "f1", 100)];
    const res = buildDashboardInsights([...entries, ...entries2], fakeResolver(foods), "2026-11-10");
    const dayUnknown = res.days.find((d) => d.dateKey === "2026-11-09")!;
    expect(dayUnknown.energy).toBeNull();
    expect(dayUnknown.hasEntries).toBe(true);
    const dayMixed = res.days.find((d) => d.dateKey === "2026-11-10")!;
    expect(dayMixed.energy).toBe(100);
    expect(dayMixed.energyComplete).toBe(false);
  });

  it("aggregates exact per-100g including custom foods", () => {
    const foods = [customFood("c", 250)];
    const entries = [entry("a", "2026-11-10", "c", 50)];
    const res = buildDashboardInsights(entries, fakeResolver(foods), "2026-11-10");
    const day = res.selectedDay;
    expect(day.energy).toBe(125);
    expect(day.hasEntries).toBe(true);
    expect(day.energyComplete).toBe(true);
  });

  it("empty day has nulls and no entries", () => {
    const res = buildDashboardInsights([], fakeResolver([]), "2026-11-10");
    const day = res.selectedDay;
    expect(day.energy).toBeNull();
    expect(day.protein).toBeNull();
    expect(day.carbs).toBeNull();
    expect(day.fat).toBeNull();
    expect(day.hasEntries).toBe(false);
  });

  it("includes sample entries in the nutrition totals but keeps future dates out", () => {
    const foods = [customFood("c", 100)];
    const entries = [
      entry("demo-1", "2026-11-10", "c", 100),
      entry("future", "2026-11-20", "c", 100),
    ];
    const res = buildDashboardInsights(entries, fakeResolver(foods), "2026-11-10");
    const day = res.selectedDay;
    expect(day.hasEntries).toBe(true);
    expect(day.energy).toBe(100);
  });

  it("keeps sample entries out of the habits while the nutrition total matches the hero card", () => {
    const foods = [customFood("c", 100)];
    const now = at(2026, 11, 10);
    const real = entry("real-1", "2026-11-10", "c", 100);
    const sameDaySample = entry("demo-1", "2026-11-10", "c", 100);
    const sampleOnlyDay = entry("demo-2", "2026-11-09", "c", 100);

    // The hero card totals every entry logged on the selected day.
    const heroTotal = computeTotals([real, sameDaySample], fakeResolver(foods)).totals.energy.sum;

    const insights = buildDashboardInsights([real, sameDaySample, sampleOnlyDay], fakeResolver(foods), "2026-11-10");
    expect(insights.selectedDay.energy).toBe(heroTotal);
    expect(insights.selectedDay.hasEntries).toBe(true);

    // The habits never count a sample entry, so the sample-only day is unlogged.
    const habits = buildDashboardHabits([real, sameDaySample, sampleOnlyDay], now);
    expect(habits.days.find((d) => d.dateKey === "2026-11-10")?.status).toBe("logged");
    expect(habits.days.find((d) => d.dateKey === "2026-11-09")?.status).toBe("unlogged");
    expect(habits.allTime).toBe(1);
    expect(habits.thisWeek).toBe(1);
  });

  it("measured zero energy stays 0 not null", () => {
    const foods = [customFood("z", 0)];
    const entries = [entry("a", "2026-11-10", "z", 100)];
    const res = buildDashboardInsights(entries, fakeResolver(foods), "2026-11-10");
    expect(res.selectedDay.energy).toBe(0);
    expect(res.selectedDay.energyComplete).toBe(true);
  });

  it("rejects invalid selectedDate with RangeError", () => {
    expect(() => buildDashboardInsights([], fakeResolver([]), "not-a-date")).toThrow(RangeError);
  });

  it("exposes completeness flags for partial sums", () => {
    const foods = [customFood("f1", null), customFood("f2", 100)];
    const entries = [
      entry("a", "2026-11-10", "f1", 100),
      entry("b", "2026-11-10", "f2", 100),
    ];
    const res = buildDashboardInsights(entries, fakeResolver(foods), "2026-11-10");
    const day = res.selectedDay;
    expect(day.energy).toBe(100);
    expect(day.energyComplete).toBe(false);
  });
});
