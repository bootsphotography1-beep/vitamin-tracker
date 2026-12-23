import { describe, expect, it } from "vitest";
import {
  availableMetrics, nearestIndex, niceScale, sessionPoints, timePositions,
} from "../src/lib/train/sessionSeries";
import type { LoggedSet, WeightUnit, WorkoutSession } from "../src/lib/train/types";

const set = (amount: number | null, reps: number, unit: WeightUnit = "lb", kind: LoggedSet["kind"] = "working"): LoggedSet => ({
  id: Math.random().toString(36), kind, reps, completedAt: "2026-12-01T18:00:00.000Z",
  load: amount === null ? null : { amount, unit },
});

const session = (id: string, date: string, sets: LoggedSet[], extra: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id, date, startedAt: date + "T17:00:00.000Z", endedAt: date + "T18:00:00.000Z", updatedAt: date, editVersion: 1,
  deload: false, deletedAt: null, exercises: [{ exerciseId: "squat", sets }], ...extra,
});

describe("sessionPoints", () => {
  it("shapes each session into the five metrics, oldest first, ignoring warm-ups and deleted work", () => {
    const { points, total } = sessionPoints([
      session("new", "2026-12-10", [set(95, 10, "lb", "warmup"), set(135, 6), set(135, 6), set(135, 4)]),
      session("old", "2026-12-02", [set(100, 5)]),
      session("gone", "2026-12-12", [set(500, 1)], { deletedAt: "2026-12-12T20:00:00.000Z" }),
      session("other", "2026-12-13", [], {}),
    ], "squat", "lb");
    expect(total).toBe(2);
    expect(points.map(p => p.id)).toEqual(["old", "new"]);
    expect(points[1]!.values).toEqual({ volume: 2160, top: 135, e1rm: 162, sets: 3, reps: 16 });
    expect(points[1]!.approx).toBe(false);
  });

  it("converts to the display unit and marks it", () => {
    const [p] = sessionPoints([session("a", "2026-12-01", [set(100, 1, "kg")])], "squat", "lb").points;
    expect(p!.values.top).toBe(220.5);
    expect(p!.values.volume).toBe(220);
    expect(p!.approx).toBe(true);
  });

  it("merges an exercise logged twice in one session and keeps only the newest sessions", () => {
    const twice = session("a", "2026-12-01", [set(100, 5)]);
    twice.exercises.push({ exerciseId: "squat", sets: [set(110, 5)] });
    expect(sessionPoints([twice], "squat", "lb").points[0]!.values).toMatchObject({ sets: 2, top: 110 });
    const many = Array.from({ length: 30 }, (_, i) => session("s" + i, "2026-11-" + String(i + 1).padStart(2, "0"), [set(100, 5)]));
    const { points, total } = sessionPoints(many, "squat", "lb");
    expect(total).toBe(30);
    expect(points).toHaveLength(16);
    expect(points[15]!.id).toBe("s29");
  });

  it("has no load metrics for bodyweight work, and no estimate above 12 reps", () => {
    const bw = sessionPoints([session("a", "2026-12-01", [set(null, 20)])], "squat", "lb").points;
    expect(availableMetrics(bw)).toEqual(["sets", "reps"]);
    const high = sessionPoints([session("a", "2026-12-01", [set(45, 20)])], "squat", "lb").points;
    expect(availableMetrics(high)).toEqual(["volume", "top", "sets", "reps"]);
  });
});

describe("graph maths", () => {
  it("rounds axis bounds to nice steps around the data", () => {
    expect(niceScale([2160, 500])).toEqual({ min: 0, max: 3000, ticks: [0, 1000, 2000, 3000] });
    expect(niceScale([315, 335])).toEqual({ min: 310, max: 340, ticks: [310, 320, 330, 340] });
    expect(niceScale([325]).ticks).toContain(325 - 325 % 25);
    expect(niceScale([3], true)).toEqual({ min: 2, max: 4, ticks: [2, 3, 4] });
    expect(niceScale([])).toEqual({ min: 0, max: 1, ticks: [0, 1] });
    for (const values of [[1], [0], [2.5, 7.5], [99999, 100001]]) {
      const { min, max, ticks } = niceScale(values);
      expect(min).toBeGreaterThanOrEqual(0);
      expect(min).toBeLessThanOrEqual(Math.min(...values));
      expect(max).toBeGreaterThanOrEqual(Math.max(...values));
      expect(ticks.length).toBeLessThanOrEqual(6);
    }
  });

  it("spaces dots by date, keeping close ones apart", () => {
    expect(timePositions(["2026-12-01"])).toEqual([0.5]);
    expect(timePositions(["2026-12-01", "2026-12-04", "2026-12-11"])).toEqual([0, 0.3, 1]);
    const crowded = timePositions(["2026-01-01", "2026-12-01", "2026-12-01", "2026-12-02"], 0.05);
    for (let i = 1; i < crowded.length; i++) expect(crowded[i]! - crowded[i - 1]!).toBeGreaterThanOrEqual(0.05 - 1e-9);
    expect(crowded[3]).toBe(1);
    expect(timePositions(["2026-12-01", "2026-12-01"])).toEqual([0, 1]);
  });

  it("picks the nearest drawn dot", () => {
    expect(nearestIndex([0, 50, 100], [true, true, true], 60)).toBe(1);
    expect(nearestIndex([0, 50, 100], [true, false, true], 60)).toBe(2);
    expect(nearestIndex([], [], 10)).toBe(-1);
  });
});
