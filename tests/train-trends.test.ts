import { describe, expect, it } from "vitest";
import {
  consistencyHeatmap, compareTrainingWeeks, liftMetricSeries,
  exerciseTrend,
  overallVolumeTrend,
  sessionsInWindow,
  trendExerciseIds,
  trendWindow,
  trainingBodyOverlay,
  type HeatmapMonth,
} from "../src/lib/train/trends";
import type { LoggedSet, WeightUnit, WorkoutSession } from "../src/lib/train/types";

let seq = 0;
function set(
  amount: number | null,
  reps: number,
  unit: WeightUnit = "kg",
  kind: LoggedSet["kind"] = "working",
): LoggedSet {
  return {
    id: `set-${++seq}`,
    kind,
    load: amount === null ? null : { amount, unit },
    reps,
    completedAt: "2026-12-07T10:00:00.000Z",
  };
}

function session(
  id: string,
  date: string,
  exercises: WorkoutSession["exercises"],
  opts: { startedAt?: string; endedAt?: string | null; deletedAt?: string | null } = {},
): WorkoutSession {
  return {
    id,
    startedAt: opts.startedAt ?? `${date}T09:00:00.000Z`,
    endedAt: opts.endedAt === undefined ? `${date}T10:00:00.000Z` : opts.endedAt,
    date,
    exercises,
    deload: false,
    updatedAt: `${date}T10:00:00.000Z`,
    editVersion: 1,
    deletedAt: opts.deletedAt ?? null,
  };
}

const squat = (sets: LoggedSet[]) => ({ exerciseId: "barbell-back-squat", sets });
const bench = (sets: LoggedSet[]) => ({ exerciseId: "barbell-bench-press", sets });
const row = (sets: LoggedSet[]) => ({ exerciseId: "seated-cable-row", sets });

const ALL: { from: string; to: string } = { from: "0000-01-01", to: "2026-12-31" };

describe("trendWindow", () => {
  it("maps the presets to explicit inclusive windows ending on the given date", () => {
    expect(trendWindow("1M", "2026-12-22")).toEqual({ from: "2026-11-22", to: "2026-12-22" });
    expect(trendWindow("3M", "2026-12-22")).toEqual({ from: "2026-09-22", to: "2026-12-22" });
    expect(trendWindow("1Y", "2026-12-22")).toEqual({ from: "2025-12-22", to: "2026-12-22" });
    expect(trendWindow("all", "2026-12-22")).toEqual({ from: "0000-01-01", to: "2026-12-22" });
  });

  it("clamps the day to the target month's length", () => {
    expect(trendWindow("1M", "2026-03-31").from).toBe("2026-02-28");
    expect(trendWindow("1M", "2024-03-31").from).toBe("2024-02-29"); // leap year
    expect(trendWindow("1Y", "2024-02-29").from).toBe("2023-02-28");
    expect(trendWindow("3M", "2026-05-31").from).toBe("2026-02-28");
  });
});

describe("sessionsInWindow", () => {
  const sa = session("sa", "2026-12-01", [squat([set(100, 5)])], { startedAt: "2026-12-01T09:00:00.000Z" });
  const sb = session("sb", "2026-12-01", [squat([set(100, 5)])], { startedAt: "2026-12-01T18:00:00.000Z" });
  const sc = session("sc", "2026-12-10", [squat([set(100, 5)])], { deletedAt: "2026-12-10T12:00:00.000Z" });
  const sd = session("sd", "2026-12-15", [squat([set(100, 5)])], { endedAt: null });
  const se = session("se", "2026-12-20", [squat([set(100, 5)])]);
  const sf = session("sf", "2026-11-30", [squat([set(100, 5)])]);
  const all = [se, sf, sd, sc, sb, sa]; // deliberately unsorted

  it("keeps live sessions inside the inclusive window, sorted by date then start time", () => {
    const inWindow = sessionsInWindow(all, { from: "2026-12-01", to: "2026-12-20" });
    expect(inWindow.map((s) => s.id)).toEqual(["sa", "sb", "se"]);
  });

  it("excludes deleted and unfinished sessions", () => {
    const ids = sessionsInWindow(all, ALL).map((s) => s.id);
    expect(ids).not.toContain("sc");
    expect(ids).not.toContain("sd");
  });

  it("returns nothing for an inverted window", () => {
    expect(sessionsInWindow(all, { from: "2026-12-20", to: "2026-12-01" })).toEqual([]);
  });
});

describe("overallVolumeTrend", () => {
  const mon = session("mon", "2026-12-14", [squat([set(60, 5, "kg", "warmup"), set(100, 5), set(100, 5)])], {
    startedAt: "2026-12-14T09:00:00.000Z",
  });
  const mon2 = session("mon2", "2026-12-14", [bench([set(50, 10)])], {
    startedAt: "2026-12-14T18:00:00.000Z",
  });
  const tue = session("tue", "2026-12-15", [bench([set(220, 5, "lb")])]);
  const del = session("del", "2026-12-16", [squat([set(300, 5)])], { deletedAt: "2026-12-16T12:00:00.000Z" });
  const unf = session("unf", "2026-12-17", [squat([set(300, 5)])], { endedAt: null });
  const old = session("old", "2026-12-13", [squat([set(300, 5)])]);
  const all = [mon, mon2, tue, del, unf, old];
  const window = { from: "2026-12-14", to: "2026-12-20" };

  it("builds one point per active day, warm-ups excluded, deleted and unfinished dropped", () => {
    const trend = overallVolumeTrend(all, window, "kg");
    expect(trend.points).toHaveLength(2);
    expect(trend.points[0]).toEqual({
      date: "2026-12-14",
      volume: 1500, // 1000 squat + 500 bench; the 60x5 warm-up never counts
      workouts: 2,
      sets: 3,
      workoutIds: ["mon", "mon2"],
    });
    // 220 lb x 5 = 498.95 kg -> 499
    expect(trend.points[1]).toEqual({
      date: "2026-12-15",
      volume: 499,
      workouts: 1,
      sets: 1,
      workoutIds: ["tue"],
    });
  });

  it("totals at full precision before rounding", () => {
    const trend = overallVolumeTrend(all, window, "kg");
    expect(trend.totalVolume).toBe(1999); // 1998.9516 -> 1999
    expect(trend.activeDays).toBe(2);
    expect(trend.workouts).toBe(3);
    expect(trend.unit).toBe("kg");
  });

  it("converts into the display unit", () => {
    const s = session("s", "2026-12-14", [squat([set(100, 5, "lb")])]);
    expect(overallVolumeTrend([s], window, "lb").points[0]!.volume).toBe(500);
    expect(overallVolumeTrend([s], window, "kg").points[0]!.volume).toBe(227); // 226.796 -> 227
  });

  it("is empty when the window has no live sessions", () => {
    const trend = overallVolumeTrend([del, unf, old], window, "kg");
    expect(trend.points).toEqual([]);
    expect(trend.totalVolume).toBe(0);
    expect(trend.activeDays).toBe(0);
    expect(trend.workouts).toBe(0);
  });
});

describe("trendExerciseIds", () => {
  it("lists exercises with counted sets only, sorted", () => {
    const live = session("live", "2026-12-14", [
      squat([set(100, 5)]),
      bench([set(60, 5, "kg", "warmup")]), // warm-up only: not listed
    ]);
    const deleted = session("deleted", "2026-12-15", [row([set(50, 10)])], {
      deletedAt: "2026-12-15T12:00:00.000Z",
    });
    const alsoLive = session("alsoLive", "2026-12-16", [row([set(50, 10)])]);
    expect(trendExerciseIds([live, deleted, alsoLive], ALL)).toEqual([
      "barbell-back-squat",
      "seated-cable-row",
    ]);
  });
});

describe("exerciseTrend", () => {
  const weight = [
    { date: "2026-12-10", kg: 85 },
    { date: "2026-12-20", kg: 82 },
  ];
  const s1 = session("s1", "2026-12-01", [
    squat([set(60, 5, "kg", "warmup"), set(100, 5), set(100, 5), set(90, 8)]),
  ]);
  const s2 = session("s2", "2026-12-15", [squat([set(100, 5)])]);
  const s3 = session("s3", "2026-12-21", [squat([set(50, 20)])]); // reps > 12: no e1RM
  const s4 = session("s4", "2026-12-22", [squat([set(null, 10), set(null, 10)])]); // bodyweight
  const s5 = session("s5", "2026-12-23", [squat([set(225, 5, "lb")])]);
  const s6 = session("s6", "2026-12-24", [squat([set(100, 5)]), squat([set(80, 10)])]); // same exercise twice
  const s7 = session("s7", "2026-12-25", [squat([set(60, 5, "kg", "warmup")])]); // warm-up only
  const s8 = session("s8", "2026-12-26", [squat([set(300, 5)])], { deletedAt: "2026-12-26T12:00:00.000Z" });
  const s9 = session("s9", "2026-12-27", [squat([set(300, 5)])], { endedAt: null });
  const all = [s1, s2, s3, s4, s5, s6, s7, s8, s9];

  it("computes top set, per-set average, e1RM, max reps and volume per session", () => {
    const trend = exerciseTrend(all, "barbell-back-squat", ALL, "kg", weight);
    expect(trend.points.map((p) => p.sessionId)).toEqual(["s1", "s2", "s3", "s4", "s5", "s6"]);

    const p1 = trend.points[0]!;
    expect(p1.sets).toBe(3); // warm-up excluded
    expect(p1.topSetLoad).toBe(100);
    expect(p1.avgSetLoad).toBe(96.5); // (100+100+90)/3 = 96.67 -> 96.5
    expect(p1.est1rm).toBe(116.5); // Epley 100x5 = 116.67 -> 116.5 (beats 90x8 = 114)
    expect(p1.maxReps).toBe(8);
    expect(p1.volume).toBe(1720); // 500 + 500 + 720
  });

  it("returns null e1RM above 12 reps but keeps the other metrics", () => {
    const p3 = exerciseTrend(all, "barbell-back-squat", ALL, "kg", weight).points[2]!;
    expect(p3.sessionId).toBe("s3");
    expect(p3.est1rm).toBeNull();
    expect(p3.topSetLoad).toBe(50);
    expect(p3.maxReps).toBe(20);
    expect(p3.volume).toBe(1000);
  });

  it("treats bodyweight sets as missing loads, not zero loads", () => {
    const p4 = exerciseTrend(all, "barbell-back-squat", ALL, "kg", weight).points[3]!;
    expect(p4.sessionId).toBe("s4");
    expect(p4.sets).toBe(2);
    expect(p4.topSetLoad).toBeNull();
    expect(p4.avgSetLoad).toBeNull();
    expect(p4.est1rm).toBeNull();
    expect(p4.maxReps).toBe(10);
    expect(p4.volume).toBe(0);
    expect(p4.pctBodyWeight).toBeNull();
  });

  it("converts lb-logged sets into the display unit", () => {
    const inLb = exerciseTrend(all, "barbell-back-squat", ALL, "lb").points[4]!;
    expect(inLb.sessionId).toBe("s5");
    expect(inLb.topSetLoad).toBe(225);
    expect(inLb.est1rm).toBe(262.5); // 225 x (1 + 5/30)
    expect(inLb.volume).toBe(1125);

    const inKg = exerciseTrend(all, "barbell-back-squat", ALL, "kg").points[4]!;
    expect(inKg.topSetLoad).toBe(102); // 102.058 -> 102
    expect(inKg.est1rm).toBe(119); // 119.068 -> 119
  });

  it("merges sets when one session logs the exercise twice", () => {
    const p6 = exerciseTrend(all, "barbell-back-squat", ALL, "kg").points[5]!;
    expect(p6.sessionId).toBe("s6");
    expect(p6.sets).toBe(2);
    expect(p6.topSetLoad).toBe(100);
    expect(p6.avgSetLoad).toBe(90);
    expect(p6.maxReps).toBe(10);
    expect(p6.volume).toBe(1300); // 500 + 800
  });

  it("uses the latest body-weight reading on or before the session date, else null", () => {
    const points = exerciseTrend(all, "barbell-back-squat", ALL, "kg", weight).points;
    expect(points[0]!.pctBodyWeight).toBeNull(); // s1 (12-01) predates every reading
    expect(points[1]!.pctBodyWeight).toBe(117.6); // s2 (12-15): 100 / 85
    expect(points[2]!.pctBodyWeight).toBe(61); // s3 (12-21): 50 / 82
    expect(points[5]!.pctBodyWeight).toBe(122); // s6 (12-24): 100 / 82
  });

  it("is null for % body weight when no reading exists at all", () => {
    const points = exerciseTrend(all, "barbell-back-squat", ALL, "kg").points;
    expect(points.every((p) => p.pctBodyWeight === null)).toBe(true);
  });

  it("respects the window and skips warm-up-only, deleted and unfinished sessions", () => {
    const trend = exerciseTrend(all, "barbell-back-squat", { from: "2026-12-15", to: "2026-12-22" }, "kg", weight);
    expect(trend.points.map((p) => p.date)).toEqual(["2026-12-15", "2026-12-21", "2026-12-22"]);
    const everywhere = exerciseTrend(all, "barbell-back-squat", ALL, "kg");
    expect(everywhere.points.some((p) => p.sessionId === "s7")).toBe(false);
    expect(everywhere.points.some((p) => p.sessionId === "s8")).toBe(false);
    expect(everywhere.points.some((p) => p.sessionId === "s9")).toBe(false);
  });

  it("returns no points for an exercise that was never logged", () => {
    expect(exerciseTrend(all, "barbell-deadlift", ALL, "kg").points).toEqual([]);
  });
});

describe("trainingBodyOverlay", () => {
  const w1 = session("w1", "2026-12-14", [squat([set(100, 5)])], { startedAt: "2026-12-14T09:00:00.000Z" });
  const w2 = session("w2", "2026-12-16", [bench([set(60, 10)])], { startedAt: "2026-12-16T09:00:00.000Z" });
  const w3 = session("w3", "2026-12-16", [row([set(40, 10)])], { startedAt: "2026-12-16T18:00:00.000Z" });
  const sessions = [w1, w2, w3];
  const inputs = {
    weight: [
      { date: "2026-12-14", kg: 80 },
      { date: "2026-12-15", kg: 81 },
      { date: "2026-12-18", kg: 82 },
    ],
    sleep: [
      { date: "2026-12-14", minutes: 420 },
      { date: "2026-12-16", minutes: 480 },
    ],
    nutrition: [
      { date: "2026-12-14", kcal: 2000, proteinG: 150, calorieTargetKcal: 2200, proteinTargetG: 160 },
      { date: "2026-12-15", kcal: 2400, proteinG: 120, calorieTargetKcal: 2200, proteinTargetG: 160 },
      { date: "2026-12-16", kcal: null, proteinG: 170, proteinTargetG: 160 }, // kcal missing, not zero
      { date: "2026-12-17", kcal: 1800, proteinG: null, calorieTargetKcal: null }, // no target
    ],
  };
  const window = { from: "2026-12-14", to: "2026-12-20" }; // Mon..Sun

  it("builds one Monday-start week with training load and body/nutrition averages plus sample sizes", () => {
    const overlay = trainingBodyOverlay(sessions, window, "kg", inputs);
    expect(overlay.weeks).toHaveLength(1);
    const week = overlay.weeks[0]!;
    expect(week.weekStart).toBe("2026-12-14");
    expect(week.weekEnd).toBe("2026-12-20");
    expect(week.trainingDays).toBe(2);
    expect(week.workoutIds).toEqual(["w1", "w2", "w3"]);
    expect(week.weeklyVolume).toBe(1500); // 500 + 600 + 400
    expect(week.bodyWeightKg).toEqual({ avg: 81, n: 3 });
    expect(week.sleepMinutes).toEqual({ avg: 450, n: 2 });
    expect(week.proteinG).toEqual({ avg: 146.7, n: 3 }); // 440/3
    expect(week.proteinAdherence).toEqual({ avg: 0.917, n: 3 }); // mean of .9375, .75, 1.0625
    expect(week.kcal).toEqual({ avg: 2067, n: 3 }); // 12-16's missing kcal is skipped, not zero
    expect(week.calorieAdherence).toEqual({ avg: 1, n: 2 }); // only days with kcal AND a target
  });

  it("splits training days from rest days, each with its own sample sizes", () => {
    const overlay = trainingBodyOverlay(sessions, window, "kg", inputs);
    expect(overlay.trainingDays.days).toBe(2);
    expect(overlay.trainingDays.bodyWeightKg).toEqual({ avg: 80, n: 1 });
    expect(overlay.trainingDays.sleepMinutes).toEqual({ avg: 450, n: 2 });
    expect(overlay.trainingDays.proteinG).toEqual({ avg: 160, n: 2 });
    expect(overlay.trainingDays.proteinAdherence).toEqual({ avg: 1, n: 2 });
    expect(overlay.trainingDays.kcal).toEqual({ avg: 2000, n: 1 });
    expect(overlay.trainingDays.calorieAdherence).toEqual({ avg: 0.909, n: 1 });

    expect(overlay.restDays.days).toBe(3); // 15th, 17th, 18th have data but no workout
    expect(overlay.restDays.bodyWeightKg).toEqual({ avg: 81.5, n: 2 });
    expect(overlay.restDays.sleepMinutes).toEqual({ avg: null, n: 0 }); // missing, never zero
    expect(overlay.restDays.proteinG).toEqual({ avg: 120, n: 1 });
    expect(overlay.restDays.proteinAdherence).toEqual({ avg: 0.75, n: 1 });
    expect(overlay.restDays.kcal).toEqual({ avg: 2100, n: 2 });
    expect(overlay.restDays.calorieAdherence).toEqual({ avg: 1.091, n: 1 }); // 17th has no target
  });

  it("clips the first week to the window instead of counting earlier days", () => {
    const overlay = trainingBodyOverlay(sessions, { from: "2026-12-16", to: "2026-12-20" }, "kg", inputs);
    expect(overlay.weeks).toHaveLength(1);
    const week = overlay.weeks[0]!;
    expect(week.weekStart).toBe("2026-12-14"); // the calendar week still starts Monday
    expect(week.trainingDays).toBe(1);
    expect(week.workoutIds).toEqual(["w2", "w3"]);
    expect(week.weeklyVolume).toBe(1000);
    expect(week.bodyWeightKg).toEqual({ avg: 82, n: 1 }); // only the 18th is inside the window
    expect(week.sleepMinutes).toEqual({ avg: 480, n: 1 });
    expect(week.proteinG).toEqual({ avg: 170, n: 1 });
    expect(week.proteinAdherence).toEqual({ avg: 1.063, n: 1 }); // 170/160
    expect(week.kcal).toEqual({ avg: 1800, n: 1 });
    expect(week.calorieAdherence).toEqual({ avg: null, n: 0 }); // no day has both kcal and a target
  });

  it("keeps empty weeks inside the data span, with nulls rather than zeros", () => {
    const g1 = session("g1", "2026-12-14", [squat([set(100, 5)])]);
    const g2 = session("g2", "2027-01-04", [squat([set(100, 5)])]);
    const overlay = trainingBodyOverlay([g1, g2], { from: "2026-12-01", to: "2027-01-10" }, "kg");
    expect(overlay.weeks.map((w) => w.weekStart)).toEqual([
      "2026-12-14",
      "2026-12-21",
      "2026-12-28",
      "2027-01-04",
    ]);
    const gap = overlay.weeks[1]!;
    expect(gap.trainingDays).toBe(0);
    expect(gap.weeklyVolume).toBe(0); // a genuine zero: no workouts happened
    expect(gap.workoutIds).toEqual([]);
    expect(gap.bodyWeightKg).toEqual({ avg: null, n: 0 });
    expect(gap.kcal).toEqual({ avg: null, n: 0 });
  });

  it("bounds an all-time window by the data span instead of iterating from year 0", () => {
    const overlay = trainingBodyOverlay([w1], { from: "0000-01-01", to: "2026-12-22" }, "kg", inputs);
    expect(overlay.weeks.length).toBeLessThanOrEqual(2);
    expect(overlay.weeks[0]!.weekStart).toBe("2026-12-14");
  });

  it("merges duplicate dates (weight and sleep averaged, nutrition summed)", () => {
    const s = session("s", "2026-12-14", [squat([set(100, 5)])]);
    const overlay = trainingBodyOverlay([s], { from: "2026-12-14", to: "2026-12-14" }, "kg", {
      weight: [
        { date: "2026-12-14", kg: 80 },
        { date: "2026-12-14", kg: 82 },
      ],
      sleep: [
        { date: "2026-12-14", minutes: 400 },
        { date: "2026-12-14", minutes: 440 },
      ],
      nutrition: [
        { date: "2026-12-14", kcal: 1000, proteinG: 75, calorieTargetKcal: 2000, proteinTargetG: 150 },
        { date: "2026-12-14", kcal: 500, proteinG: 25, calorieTargetKcal: 9999, proteinTargetG: 9999 },
      ],
    });
    const week = overlay.weeks[0]!;
    expect(week.bodyWeightKg).toEqual({ avg: 81, n: 1 });
    expect(week.sleepMinutes).toEqual({ avg: 420, n: 1 });
    expect(week.kcal).toEqual({ avg: 1500, n: 1 });
    expect(week.proteinG).toEqual({ avg: 100, n: 1 });
    expect(week.calorieAdherence).toEqual({ avg: 0.75, n: 1 }); // first target wins
    expect(week.proteinAdherence).toEqual({ avg: 0.667, n: 1 }); // 100/150
  });

  it("returns an empty overlay for an inverted window or no data at all", () => {
    const inverted = trainingBodyOverlay(sessions, { from: "2026-12-20", to: "2026-12-14" }, "kg", inputs);
    expect(inverted.weeks).toEqual([]);
    expect(inverted.trainingDays.days).toBe(0);
    const noData = trainingBodyOverlay([], window, "kg");
    expect(noData.weeks).toEqual([]);
    expect(noData.restDays.days).toBe(0);
    expect(noData.restDays.kcal).toEqual({ avg: null, n: 0 });
  });
});

describe("consistencyHeatmap", () => {
  const h1 = session("h1", "2026-01-05", [squat([set(100, 5)])], { startedAt: "2026-01-05T09:00:00.000Z" });
  const h2 = session("h2", "2026-01-05", [bench([set(50, 10)])], { startedAt: "2026-01-05T18:00:00.000Z" });
  const h3 = session("h3", "2026-01-07", [squat([set(50, 5)])]);
  const hDel = session("hDel", "2026-01-09", [squat([set(999, 5)])], { deletedAt: "2026-01-09T12:00:00.000Z" });
  const hUnf = session("hUnf", "2026-01-10", [squat([set(999, 5)])], { endedAt: null });
  const hOld = session("hOld", "2025-12-31", [squat([set(999, 5)])]);
  const all = [h1, h2, h3, hDel, hUnf, hOld];

  function day(month: HeatmapMonth, date: string) {
    const found = month.days.find((d) => d.date === date);
    if (!found) throw new Error(`no day ${date}`);
    return found;
  }

  it("covers 12 calendar months with every day, leap years included", () => {
    const map = consistencyHeatmap(all, 2026, "kg");
    expect(map.months).toHaveLength(12);
    expect(map.months[0]!.key).toBe("2026-01");
    expect(map.months[0]!.days).toHaveLength(31);
    expect(map.months[1]!.days).toHaveLength(28); // 2026 is not a leap year
    expect(map.months[11]!.key).toBe("2026-12");
    expect(consistencyHeatmap([], 2024, "kg").months[1]!.days).toHaveLength(29);
  });

  it("counts workouts, sums volume and normalizes intensity against the year's best day", () => {
    const map = consistencyHeatmap(all, 2026, "kg");
    const jan = map.months[0]!;
    expect(day(jan, "2026-01-05")).toEqual({
      date: "2026-01-05",
      count: 2,
      volume: 1000,
      intensity: 1,
      workoutIds: ["h1", "h2"],
    });
    expect(day(jan, "2026-01-07")).toEqual({
      date: "2026-01-07",
      count: 1,
      volume: 250,
      intensity: 0.25,
      workoutIds: ["h3"],
    });
    expect(map.maxDailyVolume).toBe(1000);
    expect(map.totalWorkouts).toBe(3);
    expect(map.activeDays).toBe(2);
  });

  it("marks rest days as genuine zeros and excludes deleted, unfinished and other-year sessions", () => {
    const map = consistencyHeatmap(all, 2026, "kg");
    const jan = map.months[0]!;
    expect(day(jan, "2026-01-06")).toEqual({
      date: "2026-01-06",
      count: 0,
      volume: 0,
      intensity: 0,
      workoutIds: [],
    });
    expect(day(jan, "2026-01-09").count).toBe(0); // deleted
    expect(day(jan, "2026-01-10").count).toBe(0); // unfinished
    expect(map.totalWorkouts).toBe(3); // the 2025 session is out of year
  });

  it("handles a year with no sessions", () => {
    const map = consistencyHeatmap([], 2026, "kg");
    expect(map.months).toHaveLength(12);
    expect(map.maxDailyVolume).toBe(0);
    expect(map.totalWorkouts).toBe(0);
    expect(map.activeDays).toBe(0);
    for (const month of map.months) {
      for (const d of month.days) {
        expect(d.intensity).toBe(0);
        expect(d.count).toBe(0);
      }
    }
  });
});

describe("chart selection and date boundaries", () => {
  const sessions = [session("a", "2025-12-31", [bench([set(60, 5), set(50, 10)])]),
    session("b", "2026-02-04", [bench([set(null, 10)])])];
  it("retains missing values for the chosen chart metric", () => {
    const trend = exerciseTrend(sessions, "barbell-bench-press", ALL, "kg");
    expect(liftMetricSeries(trend, "avgSetLoad").map(p => p.value)).toEqual([55, null]);
    expect(liftMetricSeries(trend, "maxReps").map(p => p.value)).toEqual([10, 10]);
  });
  it("shows a rolling 12 months truncated to today across year boundaries", () => {
    const heatmap = consistencyHeatmap(sessions, "2026-02-03", "kg");
    expect(heatmap.months[0].key).toBe("2025-03");
    expect(heatmap.months[11].days).toHaveLength(3);
    expect(heatmap.totalWorkouts).toBe(1);
  });
  it("compares weekly averages without counting gaps as rest observations", () => {
    const overlay = trainingBodyOverlay(sessions, ALL, "kg", {
      sleep: [{ date: "2025-12-31", minutes: 360 }, { date: "2026-01-12", minutes: 420 }],
      nutrition: [{ date: "2026-01-22", kcal: null, proteinG: null }],
    });
    const split = compareTrainingWeeks(overlay);
    expect(split.training.weeks).toBe(2);
    expect(split.training.sleepMinutes).toEqual({ avg: 360, n: 1 });
    expect(split.rest.weeks).toBe(1);
    expect(split.rest.sleepMinutes).toEqual({ avg: 420, n: 1 });
    expect(split.rest.proteinAdherence).toEqual({ avg: null, n: 0 });
  });
});
