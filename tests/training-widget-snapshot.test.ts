import { afterEach, describe, expect, it } from "vitest";
import { setAppLanguage } from "../src/i18n";
import type { LoggedSet, WeightUnit, WorkoutSession } from "../src/lib/coach/types";
import { muscleMapFor } from "../src/lib/train/muscleMap";
import { weekStats } from "../src/lib/train/stats";
import { initialTraining, newLift, startDraft, type Training } from "../src/lib/train/workout";
import { buildTrainingWidgetSnapshot } from "../src/lib/trainingWidgetSnapshot";

/** A Wednesday. The week is Monday 21 to Sunday 27 December 2026. */
const NOW = new Date(2026, 11, 23, 12, 0);
type Lift = [exerciseId: string, amount: number | null, sets: number, reps: number, unit?: WeightUnit];

function session(date: string, lifts: Lift[], over: Partial<WorkoutSession> = {}): WorkoutSession {
  const at = `${date}T10:00:00.000Z`;
  return {
    id: `session-${date}`, name: "Secret session name", date, startedAt: at, endedAt: `${date}T11:00:00.000Z`, updatedAt: at, editVersion: 1, deletedAt: null, deload: false,
    exercises: lifts.map(([exerciseId, amount, count, reps, unit = "kg"]) => ({
      exerciseId, sets: Array.from({ length: count }, (_, i): LoggedSet => ({ id: `${date}-${exerciseId}-${i}`, kind: "working", completedAt: at, reps, load: amount == null ? null : { amount, unit } })),
    })),
    ...over,
  };
}
function training(sessions: WorkoutSession[], unit: WeightUnit = "kg"): Training {
  const base = initialTraining();
  return { ...base, sessions, settings: { ...base.settings, unit } };
}
const build = (data: Training, now = NOW, cutoff = 0, body: "male" | "female" = "male") => buildTrainingWidgetSnapshot(data, body, now, cutoff);

const lastWeek = session("2026-12-16", [["barbell-back-squat", 90, 3, 5]]);
const monday = session("2026-12-21", [["barbell-bench-press", 60, 3, 10]]);
const wednesday = session("2026-12-23", [["barbell-back-squat", 100, 4, 6], ["seated-leg-curl", 40, 3, 10]]);

afterEach(() => setAppLanguage("en"));

describe("the week the Training widgets show", () => {
  it("is quiet and complete before the first workout", () => {
    expect(build(training([]))).toEqual({
      week: "2026-12-21", cutoffHour: 0, updatedAt: NOW.getTime(), letters: ["M", "T", "W", "T", "F", "S", "S"],
      days: Array(7).fill(false), bars: Array(7).fill(0), lifts: 0, volume: "0", unit: "kg", sets: "0", records: "0", muscles: [], body: "male", running: null,
    });
  });

  it("adds up a usual week the way Train does, and leaves other weeks out", () => {
    const sessions = [lastWeek, monday, wednesday, session("2026-12-28", [["barbell-bench-press", 200, 9, 9]])];
    const shown = build(training(sessions));
    // 60 x 10 x 3 = 1,800 on Monday; 100 x 6 x 4 + 40 x 10 x 3 = 3,600 on Wednesday.
    expect(shown).toMatchObject({ lifts: 2, volume: "5,400", unit: "kg", sets: "10", days: [true, false, true, false, false, false, false], bars: [0.5, 0, 1, 0, 0, 0, 0] });
    const stats = weekStats(sessions, "2026-12-21", "kg");
    expect(shown.records).toBe(String(stats.prs.length));
    expect(stats.prs.map((pr) => pr.exerciseId)).toContain("barbell-back-squat");

    const map = muscleMapFor(sessions, "week", "2026-12-23");
    expect(shown.muscles.map((m) => m.id)).toEqual(map.ranking);
    expect(shown.muscles.map((m) => m.level)).toEqual(map.ranking.map((id) => map.muscles[id]!.level));
    const sets = shown.muscles.map((m) => Number(m.sets));
    expect(sets).toEqual([...sets].sort((a, b) => b - a));
    expect(shown.muscles.every((m) => m.label && m.level >= 1 && m.level <= 4)).toBe(true);
  });

  it("marks a day with a workout that has no weights, and leaves deleted and unfinished ones out", () => {
    const shown = build(training([
      session("2026-12-21", [["pull-up", null, 3, 8]]),
      session("2026-12-22", [["barbell-bench-press", 60, 3, 10]], { deletedAt: "2026-12-22T12:00:00.000Z" }),
      session("2026-12-23", [["barbell-bench-press", 60, 3, 10]], { endedAt: null } as unknown as Partial<WorkoutSession>),
    ]));
    expect(shown).toMatchObject({ lifts: 1, volume: "0", sets: "3" });
    expect(shown.days).toEqual([true, false, false, false, false, false, false]);
    expect(shown.bars).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it("shows either unit, and says \"about\" only when this week mixes them", () => {
    expect(build(training([monday], "kg"))).toMatchObject({ volume: "1,800", unit: "kg" });
    const pounds = session("2026-12-22", [["barbell-bench-press", 135, 2, 10, "lb"]]);
    expect(build(training([pounds], "lb"))).toMatchObject({ volume: "2,700", unit: "lbs" });
    const mixed = build(training([monday, pounds], "lb"));
    expect(mixed.unit).toBe("lbs");
    expect(mixed.volume).toMatch(/^≈6,66[89]$/);
    // Last week's other unit has nothing to do with this week's number.
    expect(build(training([session("2026-12-16", [["barbell-bench-press", 135, 2, 10, "lb"]]), monday])).volume).toBe("1,800");
  });

  it("turns the week over on Monday, at the person's own hour", () => {
    const data = training([monday, wednesday]);
    const sundayNight = new Date(2026, 11, 28, 1, 30);
    expect(build(data, sundayNight, 3)).toMatchObject({ week: "2026-12-21", cutoffHour: 3, lifts: 2 });
    expect(build(data, sundayNight, 0)).toMatchObject({ week: "2026-12-28", lifts: 0, volume: "0", muscles: [] });
    expect(build(data, new Date(2026, 11, 28, 3, 0), 3)).toMatchObject({ week: "2026-12-28", lifts: 0 });
    expect(build(data, new Date(2026, 11, 27, 23, 59), 0)).toMatchObject({ week: "2026-12-21", lifts: 2 });
  });

  it("knows the workout in progress by its name and how many sets are done", () => {
    const draft = { ...startDraft("kg"), name: "Push day", lifts: [newLift("barbell-bench-press"), newLift("dumbbell-rdl")] };
    expect(build({ ...training([]), draft }).running).toEqual({ name: "Push day", done: 0, total: 2 });
    Object.assign(draft.lifts[0]!.rows[0]!, { weight: "72.5", reps: "8", done: NOW.toISOString() });
    const shown = build({ ...training([monday]), draft });
    expect(shown.running).toEqual({ name: "Push day", done: 1, total: 2 });
    // Its sets count for the week only once it is finished, as on Train.
    expect(shown.sets).toBe("3");
  });

  it("carries the person's figure and the app's own words", async () => {
    expect(build(training([]), NOW, 0, "female").body).toBe("female");
    await setAppLanguage("de");
    const german = build(training([monday]));
    expect(german.letters).toEqual(["M", "D", "M", "D", "F", "S", "S"]);
    expect(german.volume).toBe("1.800");
    expect(german.muscles[0]!.label).toBe("Brust");
  });

  it("holds no exercise, weight, note or session of its own", () => {
    const draft = { ...startDraft("kg"), name: "Push day", note: "secret draft note", lifts: [{ ...newLift("barbell-bench-press"), note: "secret lift note" }] };
    Object.assign(draft.lifts[0]!.rows[0]!, { weight: "72.5", reps: "8", done: NOW.toISOString() });
    const json = JSON.stringify(build({ ...training([monday, { ...wednesday, note: "secret session note" } as WorkoutSession]), draft }));
    for (const secret of ["barbell", "bench", "squat", "leg-curl", "72.5", "secret", "Secret", "session-", draft.id, draft.lifts[0]!.id, "heart", "bpm"]) expect(json, secret).not.toContain(secret);
  });
});
