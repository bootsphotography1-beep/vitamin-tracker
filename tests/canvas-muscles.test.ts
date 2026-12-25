import { describe, expect, it } from "vitest";
import { breakdown, follow, MUSCLES, percent, periods, SHOWN, within } from "../src/components/canvas/muscles";
import { sessionVolume } from "../src/lib/train/stats";
import type { WorkoutSession } from "../src/lib/train/types";

/* The numbers on the muscle map page (preview only). */

const session = (id: string, date: string, exercises: [string, number, number, number][], extra: Partial<WorkoutSession> = {}) => ({ id, name: id, date, startedAt: `${date}T17:00:00.000Z`, endedAt: `${date}T18:00:00.000Z`, updatedAt: `${date}T18:00:00.000Z`, deletedAt: null, editVersion: 1, deload: false,
  exercises: exercises.map(([exerciseId, amount, sets, reps]) => ({ exerciseId, sets: Array.from({ length: sets }, (_, i) => ({ id: `${id}-${exerciseId}-${i}`, kind: "working", completedAt: `${date}T17:30:00.000Z`, reps, load: { amount, unit: "kg" } })) })), ...extra }) as unknown as WorkoutSession;
const push = session("push", "2026-12-21", [["barbell-bench-press", 100, 3, 10]]);

describe("muscle map page numbers", () => {
  it("counts a set and its volume fully for the target and half for what helps", () => {
    const b = breakdown([push], "week", "kg");
    expect(b.sets).toBe(3);
    expect(b.volume).toBe(sessionVolume(push, "kg"));
    expect(b.map.muscles.chest?.sets).toBe(3);
    expect(b.volumes.chest).toBe(3000);
    expect(b.map.muscles.triceps?.sets).toBe(1.5);
    expect(b.volumes.triceps).toBe(1500);
    expect(b.by.chest).toEqual([{ id: "barbell-bench-press", name: "Barbell bench press", sets: 3 }]);
    expect(b.hit).toBe(b.map.ranking.length / 14);
  });
  it("knows all fourteen muscles", () => { expect(new Set(MUSCLES).size).toBe(14); });
  it("says when a load was typed in the other unit", () => {
    expect(breakdown([push], "week", "kg").mixed).toBe(false);
    expect(breakdown([push], "week", "lb").mixed).toBe(true);
  });
  it("lists every period back to the first workout, oldest first, across a year", () => {
    const old = session("old", "2026-01-02", [["barbell-bench-press", 60, 3, 8]]);
    const weeks = periods([push, old], "week", "2026-12-22"), months = periods([push, old], "month", "2027-01-03");
    expect([weeks[0]!.key, weeks.at(-1)!.key, weeks.length]).toEqual(["2025-12-29", "2026-12-21", 52]);
    expect([months[0]!.key, months.at(-1)!.key, months.at(-1)!.end, months.length]).toEqual(["2026-01", "2027-01", "2027-01-31", 13]);
    expect(periods([push, old], "workout", "2026-12-22").map(p => p.key)).toEqual(["old", "push"]);
  });
  it("fills six bars before there is a history, and none for no workouts", () => {
    for (const scope of ["week", "month"] as const) expect(periods([], scope, "2026-12-22")).toHaveLength(SHOWN);
    expect(periods([], "workout", "2026-12-22")).toEqual([]);
    expect(follow([], undefined, "2026-12-22")).toBeNull();
  });
  it("leaves out deleted and unfinished workouts", () => {
    const gone = session("gone", "2026-12-22", [["barbell-bench-press", 60, 3, 8]], { deletedAt: "2026-12-22T19:00:00.000Z" }), open = session("open", "2026-12-22", [["barbell-bench-press", 60, 3, 8]], { endedAt: undefined });
    const week = periods([push, gone, open], "week", "2026-12-22").at(-1)!;
    expect(within([push, gone, open], week).map(s => s.id)).toEqual(["push"]);
    expect(periods([push, gone, open], "workout", "2026-12-22").map(p => p.key)).toEqual(["push"]);
  });
  it("stays on the same days in another view", () => {
    const weeks = periods([push], "week", "2026-12-22"), months = periods([push], "month", "2026-12-22");
    expect(follow(months, weeks[0], "2026-12-22")).toBe("2026-11");
    expect(follow(weeks, months.at(-1), "2026-12-22")).toBe("2026-12-21");
  });
  it("rounds to whole percents without saying zero for something done", () => {
    expect([percent(0), percent(.004), percent(.126), percent(1)]).toEqual(["0%", "<1%", "13%", "100%"]);
  });
});
