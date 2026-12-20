import { describe, expect, it } from "vitest";
import type { Food } from "../src/data/foodTypes";
import { buildCoachSnapshot } from "../src/lib/coach/snapshot";
import { initialTraining } from "../src/lib/train/workout";
import { addDays } from "../src/lib/dates";
import type { LoggedSet, WorkoutSession } from "../src/lib/train/types";
import { normalizeCoachRequest } from "../services/llm-gateway/src/coach";

const today = "2026-12-20";
const when = "2026-12-19T09:00:00Z";
const set = (changes: Partial<LoggedSet> = {}): LoggedSet => ({
  id: "private", kind: "working", completedAt: when, reps: 6, load: { amount: 100, unit: "lb" }, ...changes,
});
function session(date: string, sets = [set()]): WorkoutSession {
  return { id: "private", name: "private", note: "private", startedAt: when, endedAt: when, date,
    deletedAt: null, deload: false, updatedAt: when, editVersion: 1,
    exercises: [{ exerciseId: "barbell-bench-press", note: "private", sets }] };
}
const entry = (date: string) => ({ date, foodId: "private", grams: 150, meal: "lunch" });
const food = () => ({ per100g: { energy: 200, protein: 14.5 } } as Food);
const weight = (date: string, kg: number) => ({ id: "private", date, kg, recordedAt: date + "T08:00:00Z" });

describe("Coach snapshot", () => {
  it("round-trips 14 days of manual and diary data with completed working lifts only", () => {
    const training = initialTraining();
    training.settings.unit = "lb";
    training.sessions = [
      session("2026-12-06"), session("2026-12-21"), { ...session(today), deletedAt: when },
      { ...session(today), endedAt: null }, session(today, [set({ kind: "warmup" })]),
      session("2026-12-19", [set({ kind: "warmup", load: { unit: "kg", amount: 200 } }),
        set({ rir: 0 }), set({ rir: 4 }), set({ reps: 0 }), set({ completedAt: "" })]),
      session("2026-12-07", [set({ reps: 14 })]),
    ];
    const snapshot = buildCoachSnapshot(today, training,
      ["2026-12-06", "2026-12-07", today, today, "2026-12-21"].map(entry), food,
      [weight("2026-12-06", 90), weight("2026-12-07", 80.5), weight(today, 80), weight("2026-12-21", 81)]);
    expect(snapshot).toEqual({
      profile: { units: "lb" }, weight_change_kg: -0.5, recovery_days_since_lift: 1,
      days: [
        { date: "2026-12-07", kcal: 300, protein_g: 21.8, weight_kg: 80.5, working_sets: 1, volume_kg: 635 },
        { date: "2026-12-19", working_sets: 2, hard_sets: 1, volume_kg: 544.3 },
        { date: today, kcal: 600, protein_g: 43.5, weight_kg: 80 },
      ],
      workouts: [
        { date: "2026-12-19", name: "Barbell bench press", sets: 2, reps: 6, top_weight_kg: 45.4, avg_rir: 2, e1rm_kg: 54.4 },
        { date: "2026-12-07", name: "Barbell bench press", sets: 1, reps: 14, top_weight_kg: 45.4 },
      ],
    });
    expect(JSON.stringify(snapshot)).not.toContain("private");
    expect(normalizeCoachRequest({ date: today, message: "Bench advice?", snapshot })?.snapshot).toEqual(snapshot);
  });

  it("omits unavailable measurements, including partial food totals and bodyweight e1RM", () => {
    const training = initialTraining();
    training.sessions = [session(today, [set({ load: null })])];
    const snapshot = buildCoachSnapshot(today, training, [entry(today)], () => undefined, []);
    expect(snapshot.days).toEqual([{ date: today, working_sets: 1 }]);
    expect(snapshot.workouts?.[0]).not.toHaveProperty("avg_rir");
    expect(snapshot.workouts?.[0]).not.toHaveProperty("e1rm_kg");
    expect(snapshot).not.toHaveProperty("weight_change_kg");
    expect(buildCoachSnapshot(today, initialTraining(), [], food, [])).toEqual({ workouts: [], profile: expect.any(Object) });
  });

  it("bounds lift details while keeping all daily totals within the text body cap", () => {
    const training = initialTraining();
    training.sessions = Array.from({ length: 140 }, (_, i) => session(addDays(today, -(i % 14)), [set({ rir: 2 })]));
    const snapshot = buildCoachSnapshot(today, training, [], food, []);
    expect(snapshot.workouts).toHaveLength(40);
    expect(snapshot.days).toHaveLength(14);
    expect(snapshot.days?.every(day => day.working_sets === 10)).toBe(true);
    const body = { date: today, message: "字".repeat(1000), snapshot };
    expect(new TextEncoder().encode(JSON.stringify(body)).length).toBeLessThan(16_000);
  });
});
