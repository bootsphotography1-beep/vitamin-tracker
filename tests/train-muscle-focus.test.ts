import { describe, expect, it } from "vitest";
import { focusRange, formatFocusSets, muscleFocus } from "../src/lib/train/muscleFocus";
import type { LoggedSet, WorkoutSession } from "../src/lib/train/types";

const set = (kind: LoggedSet["kind"] = "working", reps = 8): LoggedSet =>
  ({ id: crypto.randomUUID(), kind, load: { amount: 60, unit: "kg" }, reps, completedAt: "2026-12-16T10:00:00Z" });

function session(date: string, exercises: [string, LoggedSet[]][], extra: Partial<WorkoutSession> = {}): WorkoutSession {
  return {
    id: crypto.randomUUID(), startedAt: date + "T09:00:00Z", endedAt: date + "T10:00:00Z", date,
    exercises: exercises.map(([exerciseId, sets]) => ({ exerciseId, sets })),
    deload: false, updatedAt: date + "T10:00:00Z", editVersion: 1, deletedAt: null, ...extra,
  };
}

describe("muscle focus", () => {
  const today = "2026-12-16"; // a Wednesday

  it("weeks run Monday to Sunday and months are calendar months", () => {
    expect(focusRange(today, "week")).toEqual({ start: "2026-12-14", end: "2026-12-20" });
    expect(focusRange(today, "month")).toEqual({ start: "2026-12-01", end: "2026-12-31" });
    expect(focusRange("2027-02-10", "month").end).toBe("2027-02-28");
  });

  it("credits primary muscles a full set and secondary ones half", () => {
    const f = muscleFocus([session("2026-12-15", [["barbell-bench-press", [set(), set(), set()]]])], today, "week");
    const by = Object.fromEntries(f.axes.map((a) => [a.id, a]));
    expect(by.chest.sets).toBe(3);
    expect(by.shoulders.sets).toBe(1.5);
    expect(by.arms.sets).toBe(1.5);
    expect(by.chest.reach).toBe(1);
    expect(by.quads.sets).toBe(0);
    expect(f.ranking[0]).toBe("chest");
    expect(f.sets).toBe(3);
  });

  it("counts an axis once per exercise at its strongest role", () => {
    // Back squat: quads + glutes primary, adductors (quads axis) secondary: quads stays 1 per set.
    const f = muscleFocus([session("2026-12-15", [["barbell-back-squat", [set(), set()]]])], today, "week");
    const by = Object.fromEntries(f.axes.map((a) => [a.id, a]));
    expect(by.quads.sets).toBe(2);
    expect(by.glutes.sets).toBe(2);
    expect(by.back.sets).toBe(1);
  });

  it("uses logged work only: warm-ups, unfinished, deleted and out-of-period sessions never count", () => {
    const sessions = [
      session("2026-12-15", [["lat-pulldown", [set("warmup"), set()]]]),
      session("2026-12-15", [["barbell-bench-press", [set()]]], { endedAt: null }),
      session("2026-12-15", [["barbell-bench-press", [set()]]], { deletedAt: "2026-12-15T11:00:00Z" }),
      session("2026-12-08", [["barbell-back-squat", [set()]]]),
    ];
    const week = muscleFocus(sessions, today, "week");
    expect(week.workouts).toBe(1);
    expect(week.sets).toBe(1);
    expect(week.ranking[0]).toBe("back");
    const month = muscleFocus(sessions, today, "month");
    expect(month.workouts).toBe(2);
    expect(month.axes.find((a) => a.id === "quads")!.sets).toBe(1);
  });

  it("is empty with no workouts", () => {
    const f = muscleFocus([], today, "month");
    expect(f.ranking).toEqual([]);
    expect(f.axes.every((a) => a.reach === 0 && a.share === 0)).toBe(true);
  });

  it("formats set counts in sentence case", () => {
    expect(formatFocusSets(1)).toBe("1 set");
    expect(formatFocusSets(4.5)).toBe("4.5 sets");
    expect(formatFocusSets(12)).toBe("12 sets");
  });
});
