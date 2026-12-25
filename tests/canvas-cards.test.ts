import { describe, expect, it } from "vitest";
import { arrival, between, eatenSlices } from "../src/components/canvas/stack";

/* The arithmetic behind the Today cards from the two design arguments: color is calories eaten, and the goal is reached at the goal. */

const macros = (protein: number | null, carbohydrates: number | null, totalFat: number | null) =>
  [{ id: "protein", eaten: protein }, { id: "carbohydrates", eaten: carbohydrates }, { id: "totalFat", eaten: totalFat }];
const long = (slices: { from: number; to: number }[]) => slices.reduce((sum, s) => sum + s.to - s.from, 0);

describe("the colored part", () => {
  it("ends exactly at the calories eaten, whatever the macros add up to", () => {
    for (const kcal of [1, 150, 1498, 3128]) for (const m of [macros(114, 166, 43), macros(0.2, 0, 90), macros(300, 1, 1)]) {
      const slices = eatenSlices(kcal, m);
      expect(slices[0]!.from).toBe(0);
      expect(slices.at(-1)!.to).toBe(kcal);
      slices.slice(1).forEach((s, i) => expect(s.from).toBe(slices[i]!.to));
    }
  });
  it("shares by energy, fat counting nine a gram", () => {
    const [protein, carbs, fat] = eatenSlices(1700, macros(100, 100, 100));
    expect([protein, carbs, fat].map(s => Math.round(s!.to - s!.from))).toEqual([400, 400, 900]);
  });
  it("leaves out a macro nobody ate and keeps the order", () => {
    expect(eatenSlices(500, macros(20, 0, 10)).map(s => s.id)).toEqual(["protein", "totalFat"]);
    expect(eatenSlices(500, macros(null, 30, null))).toEqual([{ id: "carbohydrates", from: 0, to: 500 }]);
  });
  it("never invents macros for food that has none", () => {
    expect(eatenSlices(150, macros(null, null, null))).toEqual([{ id: "other", from: 0, to: 150 }]);
  });
  it("is empty when nothing is logged", () => {
    expect(eatenSlices(null, macros(null, null, null))).toEqual([]);
    expect(eatenSlices(0, macros(0, 0, 0))).toEqual([]);
  });
});

describe("the part past the goal", () => {
  it("starts where the goal is and loses nothing", () => {
    const slices = eatenSlices(3128, macros(238, 347, 89)), before = between(slices, 0, 2000), after = between(slices, 2000, 3128);
    expect(before.at(-1)!.to).toBe(2000);
    expect(after[0]!.from).toBe(2000);
    expect(after[0]!.id).toBe(before.at(-1)!.id);
    expect(long(before) + long(after)).toBeCloseTo(3128);
  });
  it("is nothing until the goal is passed", () => {
    expect(between(eatenSlices(1498, macros(114, 166, 43)), 2000, 1498)).toEqual([]);
    expect(long(between(eatenSlices(1498, macros(114, 166, 43)), 0, 2000))).toBeCloseTo(1498);
  });
});

describe("where the day stands", () => {
  it("reaches the goal at the goal, never before, and keeps it for a few more bites", () => {
    expect([0, 1, 1960, 1999, 1999.4].map(kcal => arrival(kcal, 2000))).toEqual(["empty", "under", "under", "under", "under"]);
    expect([1999.5, 2000, 2080, 2100].map(kcal => arrival(kcal, 2000))).toEqual(["reached", "reached", "reached", "reached"]);
    expect([2101, 3128, 5000].map(kcal => arrival(kcal, 2000))).toEqual(["past", "past", "past"]);
  });
  it("has nothing to reach without a goal", () => {
    expect([arrival(1498, null), arrival(0, null), arrival(1498, 0)]).toEqual(["no-goal", "no-goal", "no-goal"]);
  });
});
