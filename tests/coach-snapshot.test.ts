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
      training_7_days: { sessions: 1, working_sets: 2, volume_kg: 544.3 },
      meals_today: [{ slot: "lunch", foods: [], kcal: 600, protein_g: 43.5 }],
      days: [
        { date: "2026-12-07", kcal: 300, protein_g: 21.8, weight_kg: 80.5, sessions: 1, working_sets: 1, volume_kg: 635 },
        { date: "2026-12-19", sessions: 1, working_sets: 2, hard_sets: 1, volume_kg: 544.3 },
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
    expect(snapshot.days).toEqual([{ date: today, sessions: 1, working_sets: 1 }]);
    expect(snapshot.workouts?.[0]).not.toHaveProperty("avg_rir");
    expect(snapshot.workouts?.[0]).not.toHaveProperty("e1rm_kg");
    expect(snapshot).not.toHaveProperty("weight_change_kg");
    expect(buildCoachSnapshot(today, initialTraining(), [], food, [])).toEqual({ workouts: [], profile: expect.any(Object) });
  });

  it("uses complete nutrient days, excludes today's unfinished log and strips private data before transport", () => {
    const privateData = { onGlp1: true, glp1Schedule: "weekly", medication: "Ozempic", healthKit: "private" };
    const training = initialTraining();
    Object.assign(training.settings, privateData);
    const foods = (id: string) => ({
      ...privateData, name: id, supplement: id === "Tablet",
      per100g: { energy: 200, protein: 10, totalFat: 5, carbohydrates: 30, fiber: 4,
        calcium: 650, iron: 1.8, magnesium: id === "Oats" ? undefined : 100 },
    } as unknown as Food);
    const row = (foodId: string, offset = 0, grams = 100) =>
      ({ ...entry(addDays(today, offset)), ...privateData, foodId, grams });
    const snapshot = buildCoachSnapshot(today, training, [
      row("Oats", -8, 900), row("Oats", -7), row("Rice", -1, 300),
      { ...row("Oats"), meal: "breakfast" }, row("Rice"), row("GLP‑1 shot"), row("Tablet"), row("Semaglutide"),
    ], foods, [], { ...privateData, energy: 2000, protein: 100, carbohydrates: 250, totalFat: 70 });
    expect(snapshot.days?.at(-1)).toEqual({ date: today, kcal: 400, protein_g: 20, fat_g: 10, carbs_g: 60, fiber_g: 8 });
    expect(snapshot.meals_today).toMatchObject([
      { slot: "breakfast", foods: ["Oats"], protein_g: 10 }, { slot: "lunch", foods: ["Rice"], kcal: 200 },
    ]);
    expect(snapshot.today_pct_dv).toEqual({ calcium: 100, iron: 20 });
    expect(snapshot.previous_7_days).toMatchObject({
      kcal: { days: 2, avg: 400, pct_target: 20 }, protein_g: { days: 2, avg: 20, pct_target: 20 },
      fiber_g: { days: 2, avg: 8 },
    });
    expect(JSON.stringify(snapshot)).not.toMatch(/glp|weekly|medication|ozempic|tablet|glutide|private|healthkit/i);
    expect(normalizeCoachRequest({ date: today, message: "Review lunch", snapshot })?.snapshot).toEqual(snapshot);
  });

  it("independently projects a forged request at the gateway, including nested GLP-1 fields", () => {
    const secret = { glp1: "yes", onGlp1: true, glp1Schedule: "weekly", medication: "Ozempic" };
    const request = normalizeCoachRequest({ date: today, message: "Review breakfast", ...secret, snapshot: {
      ...secret, profile: { units: "kg", ...secret },
      meals_today: [{ slot: "breakfast", foods: ["Oats", "GLP-1", secret], kcal: 300, ...secret }],
      targets: { ...secret, kcal: 2000 }, today_pct_dv: { ...secret, iron: 25 },
      days: [{ date: today, ...secret, kcal: 300 }], previous_7_days: secret,
      workouts: [{ date: today, name: "Ozempic", sets: 3, ...secret }],
    } });
    expect(request?.snapshot).toEqual({
      profile: { units: "kg" }, meals_today: [{ slot: "breakfast", foods: ["Oats"], kcal: 300 }],
      targets: { kcal: 2000 }, today_pct_dv: { iron: 25 }, days: [{ date: today, kcal: 300 }], workouts: [],
    });
    expect(JSON.stringify(request)).not.toMatch(/glp|weekly|medication|ozempic/i);
  });

  it("compares PRs to completed history even before the snapshot window", () => {
    const training = initialTraining();
    training.sessions = [session(today), { ...session("2026-11-01", [set({ load: { amount: 50, unit: "lb" } })]),
      id: "old", endedAt: "2026-11-01T09:00:00Z" }];
    const snapshot = buildCoachSnapshot(today, training, [], food, []);
    expect(snapshot.workouts).toMatchObject([{ pr: "load" }]);
    expect(normalizeCoachRequest({ date: today, message: "Bench?", snapshot })?.snapshot).toEqual(snapshot);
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

    const diary = Array.from({ length: 30 }, (_, i) => ({ ...entry(today), meal: "private-" + Math.floor(i / 5) }));
    diary.push(...Array.from({ length: 13 }, (_, i) => entry(addDays(today, -i - 1))));
    const full = buildCoachSnapshot(today, training, diary, () => ({
      ...food(), name: "字".repeat(40), per100g: { energy: 100, protein: 5, carbohydrates: 8, totalFat: 3, fiber: 1,
        calcium: 100, potassium: 200, magnesium: 40, iron: 1, vitaminD: 1 },
    }), Array.from({ length: 14 }, (_, i) => weight(addDays(today, -i), 81.5)),
    { energy: 2000, protein: 100, carbohydrates: 250, totalFat: 70 });
    expect(full.workouts!.length).toBeLessThan(40);
    expect(full.workouts!.length).toBeGreaterThan(0);
    expect(full.training_7_days).toMatchObject({ sessions: 70, working_sets: 70 });
    expect(full.meals_today).toHaveLength(6);
    expect(new TextEncoder().encode(JSON.stringify({ ...body, snapshot: full })).length).toBeLessThan(16_000);
  });
});
