import { describe, expect, it } from "vitest";
import { sessionMinutes, sessionVolume, weekStart, weekStats, REGIONS } from "../src/lib/train/stats";
import { LB_TO_KG } from "../src/lib/train/progress";
import type { LoggedSet, WorkoutSession, WeightUnit } from "../src/lib/train/types";

let seq = 0;
function set(amount: number, reps: number, unit: WeightUnit = "kg", kind: LoggedSet["kind"] = "working"): LoggedSet {
  return {
    id: `set-${++seq}`,
    kind,
    load: { amount, unit },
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
const rowEx = (sets: LoggedSet[]) => ({ exerciseId: "seated-cable-row", sets });

/** Week of Mon 2026-12-14 .. Sun 2026-12-20. Prior week starts Mon 2026-12-07. */
function fixtures(): WorkoutSession[] {
  const prior = session("prior", "2026-12-07", [
    squat([set(80, 5)]), // 400 kg
    bench([set(95, 5)]), // 475 kg
  ]);
  const mon = session("mon", "2026-12-14", [
    squat([
      set(60, 5, "kg", "warmup"), // excluded
      set(100, 5),
      set(100, 5),
    ]),
  ]); // 60 min, volume 1000 kg, 2 counted sets
  const tue = session(
    "tue",
    "2026-12-15",
    [
      bench([set(220, 5, "lb")]), // 220 lb = 99.7903214 kg, volume 1100 lb
      rowEx([set(50, 10)]), // 500 kg
    ],
    { endedAt: "2026-12-15T09:30:00.000Z" },
  ); // 30 min
  const deleted = session("deleted", "2026-12-16", [bench([set(300, 5)])], {
    deletedAt: "2026-12-16T12:00:00.000Z",
  });
  const unfinished = session("unfinished", "2026-12-17", [squat([set(300, 5)])], { endedAt: null });
  return [prior, mon, tue, deleted, unfinished];
}

describe("weekStart", () => {
  it("is always the Monday of the week containing the day", () => {
    // 2026-12-14 is a Monday, 2026-12-20 a Sunday.
    for (let d = 14; d <= 20; d++) {
      const day = `2026-12-${String(d).padStart(2, "0")}`;
      expect(weekStart(day)).toBe("2026-12-14");
    }
    expect(weekStart("2026-12-13")).toBe("2026-12-07"); // previous Sunday -> prior Monday
    expect(weekStart("2026-12-21")).toBe("2026-12-21"); // next Monday
  });
});

describe("weekStats (kg display)", () => {
  const all = fixtures();
  const stats = weekStats(all, "2026-12-14", "kg");

  it("volume is the whole-number total in the display unit, warm-ups excluded", () => {
    // Mon 1000 kg + Tue (220 lb x5 = 498.956 kg) + (50 x10 = 500 kg) = 1998.956 -> 1999
    expect(stats.volume).toBe(1999);
    expect(stats.start).toBe("2026-12-14");
    expect(stats.end).toBe("2026-12-20");
    expect(stats.unit).toBe("kg");
  });

  it("delta is vs the prior week's volume", () => {
    // Prior week: 400 + 475 = 875 kg. Delta = 1999 - 875 = 1124.
    expect(stats.delta).toBe(1124);
  });

  it("average is the mean volume of days with a workout", () => {
    // 1998.956 / 2 active days = 999.478 -> 999
    expect(stats.average).toBe(999);
  });

  it("counts workouts, counted sets and minutes; deleted and unfinished sessions excluded", () => {
    expect(stats.workouts).toBe(2); // Mon + Tue, not the deleted or unfinished ones
    expect(stats.sets).toBe(4); // 2 squat + 1 bench + 1 row (warm-up excluded)
    expect(stats.minutes).toBe(90); // 60 + 30
  });

  it("days are Monday..Sunday volumes, unrounded", () => {
    expect(stats.days).toHaveLength(7);
    expect(stats.days[0]).toBeCloseTo(1000, 10);
    expect(stats.days[1]).toBeCloseTo(220 * LB_TO_KG * 5 + 500, 8);
    expect(stats.days.slice(2)).toEqual([0, 0, 0, 0, 0]);
  });

  it("muscles cover primary and secondary of every exercise touched", () => {
    const m = stats.muscles;
    // Squat (quads, glutes; hamstrings/adductors/core/upper-back)
    for (const muscle of ["quads", "glutes", "hamstrings", "adductors", "core", "upper-back"] as const) {
      expect(m.has(muscle)).toBe(true);
    }
    // Bench (chest; shoulders, triceps)
    for (const muscle of ["chest", "shoulders", "triceps"] as const) expect(m.has(muscle)).toBe(true);
    // Cable row (upper-back, lats; biceps, rear-delts, forearms)
    for (const muscle of ["lats", "biceps", "rear-delts", "forearms"] as const) expect(m.has(muscle)).toBe(true);
    expect(m.has("calves")).toBe(false);
  });

  it("regions count counted sets by primary muscle, all four regions present", () => {
    expect(REGIONS).toEqual(["Legs & glutes", "Chest", "Back", "Arms, shoulders & core"]);
    expect(stats.regions).toEqual([
      { region: "Legs & glutes", sets: 2 },
      { region: "Chest", sets: 1 },
      { region: "Back", sets: 1 },
      { region: "Arms, shoulders & core", sets: 0 },
    ]);
  });
});

describe("weekStats PRs compare in kg", () => {
  const all = fixtures();

  it("an lb set heavier in kg beats the prior kg set (displayed in lbs)", () => {
    const stats = weekStats(all, "2026-12-14", "lb");
    // Prior best bench: 95 kg = 209.5 lbs displayed. This week: 220 lb = 99.79 kg.
    const heaviest = stats.prs.find((p) => p.exerciseId === "barbell-bench-press" && p.kind === "heaviest");
    expect(heaviest).toBeDefined();
    expect(heaviest!.label).toBe("Heaviest weight");
    expect(heaviest!.value).toBe(220); // weight PRs round to 0.5
    expect(heaviest!.gain).toBe(10.5); // 220 - 209.5
    expect(heaviest!.detail).toBe("5 reps");
    expect(heaviest!.sessionId).toBe("tue");
  });

  it("weight PRs round to 0.5 in kg display; volume PRs round to whole numbers", () => {
    const stats = weekStats(all, "2026-12-14", "kg");
    const benchHeaviest = stats.prs.find((p) => p.exerciseId === "barbell-bench-press" && p.kind === "heaviest")!;
    // 220 lb = 99.7903214 kg -> nearest 0.5 is 100 (previous 95 kg, gain 5)
    expect(benchHeaviest.value).toBe(100);
    expect(benchHeaviest.gain).toBe(5);

    // Not heavier than before, but a bigger single set: a set-volume PR.
    const prior = session("p", "2026-12-07", [bench([set(100, 5)])]); // 500 kg
    const now = session("n", "2026-12-15", [bench([set(220, 6, "lb")])]); // 1320 lb = 598.74 kg
    const volume = weekStats([prior, now], "2026-12-14", "kg").prs;
    expect(volume).toHaveLength(1);
    expect(volume[0].kind).toBe("volume");
    expect(volume[0].basis).toBe("set");
    expect(volume[0].value).toBe(599);
    expect(Number.isInteger(volume[0].value)).toBe(true);
    expect(volume[0].gain).toBe(99);
    expect(volume[0].label).toBe("Best set volume");
  });

  it("one PR per exercise per session, none on a lift's first session", () => {
    const stats = weekStats(all, "2026-12-14", "kg");
    const squatPrs = stats.prs.filter((p) => p.exerciseId === "barbell-back-squat");
    expect(squatPrs).toHaveLength(1); // heaviest wins over set and session volume
    expect(squatPrs[0].kind).toBe("heaviest");
    expect(squatPrs[0].value).toBe(100); // vs prior 80 kg
    expect(squatPrs[0].gain).toBe(20);
    expect(stats.prs.filter((p) => p.exerciseId === "barbell-bench-press")).toHaveLength(1);
    // Seated cable row is new this week: first exposure is not a PR.
    expect(stats.prs.some((p) => p.exerciseId === "seated-cable-row")).toBe(false);
    expect(stats.prs).toHaveLength(2);
  });

  it("an exercise with PRs in two sessions of the week shows once", () => {
    const prior = session("p", "2026-12-07", [bench([set(90, 5)])]);
    const a = session("a", "2026-12-14", [bench([set(95, 5)])]);
    const b = session("b", "2026-12-16", [bench([set(100, 5)])]);
    const prs = weekStats([prior, a, b], "2026-12-14", "kg").prs;
    expect(prs).toHaveLength(1);
    expect(prs[0].sessionId).toBe("b");
    expect(prs[0].value).toBe(100);
  });

  it("a session-volume PR shows when weight and best set are not records", () => {
    const prior = session("p", "2026-12-07", [squat([set(100, 5)])]); // 500 kg
    const now = session("n", "2026-12-14", [
      squat([set(60, 5, "kg", "warmup"), set(90, 5), set(90, 5)]), // 900 kg working
    ]);
    const prs = weekStats([prior, now], "2026-12-14", "kg").prs;
    expect(prs).toHaveLength(1);
    expect(prs[0].basis).toBe("session");
    expect(prs[0].value).toBe(900); // warm-up not in the PR basis
    expect(prs[0].label).toBe("Best session volume");
    expect(prs[0].detail).toBe("2 sets");
  });

  it("in lb display the weekly volume converts at full precision, then rounds whole", () => {
    const stats = weekStats(all, "2026-12-14", "lb");
    // Mon 1000 kg = 2204.622... lb; Tue 1100 lb + 500 kg (=1102.311 lb) = 2202.311 lb
    // Total = 4406.933... -> 4407
    expect(stats.volume).toBe(4407);
  });
});

describe("sessionVolume / sessionMinutes", () => {
  it("sessionVolume sums counted sets in the display unit, warm-ups excluded", () => {
    const mon = fixtures()[1];
    expect(sessionVolume(mon, "kg")).toBeCloseTo(1000, 10);
    expect(sessionVolume(mon, "lb")).toBeCloseTo(1000 / LB_TO_KG, 8);
  });

  it("sessionMinutes rounds duration and is at least 1 for a finished session", () => {
    const tue = fixtures()[2];
    expect(sessionMinutes(tue)).toBe(30);
    const unfinished = fixtures()[4];
    expect(sessionMinutes(unfinished)).toBe(0);
  });
});

describe("weekStats on an empty week", () => {
  it("all zeros, average 0, no PRs", () => {
    const stats = weekStats(fixtures(), "2026-12-21", "kg");
    expect(stats.volume).toBe(0);
    // Prior week (Dec 14) had 1999 kg, so delta is -1999.
    expect(stats.delta).toBe(-1999);
    expect(stats.average).toBe(0);
    expect(stats.workouts).toBe(0);
    expect(stats.sets).toBe(0);
    expect(stats.minutes).toBe(0);
    expect(stats.days).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(stats.prs).toEqual([]);
    expect(stats.regions.every((r) => r.sets === 0)).toBe(true);
  });
});
