import { describe, expect, it } from "vitest";
import { previewHistory } from "../src/lib/historyImport";
import { initialAppState, reducer } from "../src/state/AppStateContext";
import { computeTotals } from "../src/lib/nutrition";
import { getFoodResolver } from "../src/lib/foods";

const hevy = "title,start_time,end_time,description,exercise_title,superset_id,exercise_notes,set_index,set_type,weight_kg,reps,distance_km,duration_seconds,rpe";
const row = '"Push, A","30 Jun 2025, 19:56","30 Jun 2025, 20:58",,Bench Press (Barbell),,,0,normal,60,13,,,';
const foods = "Day,Time,Group,Food Name,Amount,Energy (kcal),Carbs (g),Fiber (g),Fat (g),Protein (g),Vitamin D (IU)";
const lunch = '2025-06-30,12:15:00,Lunch,"Beans, black",1 cup,200,30,3,4,10,40';
const now = new Date(2026, 11, 21);

describe("CSV history", () => {
  it("groups Hevy rows and preserves the unit, warmups and quoted titles", () => {
    const text = [hevy, row, row, row.replace("0,normal", "1,warmup"), row.replace("60,13", ",")].join("\r\n");
    const result = previewHistory(text, [], [], now);
    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0]).toMatchObject({ name: "Push, A", date: "2025-06-30" });
    const exercise = result.sessions[0].exercises[0];
    expect(exercise.exerciseId).toBe("barbell-bench-press");
    expect(exercise.sets).toHaveLength(2);
    expect(exercise.sets[0]).toMatchObject({ kind: "working", reps: 13, load: { amount: 60, unit: "kg" } });
    expect(exercise.sets[1].kind).toBe("warmup");
    expect(result.skipped).toBe(1);
    expect(previewHistory(text, [], result.sessions, now).sessions).toEqual([]);
  });

  it("accepts the month-first 12-hour clock, and rejects impossible dates", () => {
    const text = hevy.replace("_kg", "_lb") + "\n" + row.replace("30 Jun 2025, 19:56", "Jan 5, 2025, 6:30 AM")
      .replace("30 Jun 2025, 20:58", "Jan 5, 2025, 12:15 PM");
    const session = previewHistory(text, [], [], now).sessions[0];
    expect(new Date(session.startedAt).getHours()).toBe(6);
    expect(new Date(session.endedAt!).getHours()).toBe(12);
    expect(session.exercises[0].sets[0].load?.unit).toBe("lb");
    expect(previewHistory(text.replace("Jan 5", "Feb 31"), [], [], now).sessions).toEqual([]);
  });

  it("keeps identical servings within one file, scales once, and skips populated days", () => {
    const input = "\ufeff" + [foods, lunch, lunch, lunch.replace("2025", "2035")].join("\n");
    const preview = previewHistory(input, [], [], now);
    expect(preview.meals).toHaveLength(2);
    const action = { type: "importNutrition" as const, rows: preview.meals };
    const state = reducer(initialAppState(), action);
    const totals = computeTotals(state.diary, getFoodResolver(state.customFoods)).totals;
    expect(totals.energy.sum).toBe(400);
    expect(totals.vitaminD.sum).toBe(2);
    expect(state.diary[0]).toMatchObject({ meal: "lunch", name: "Beans, black" });
    expect(reducer(state, action)).toBe(state);
    expect(previewHistory(input, state.diary, [], now).meals).toHaveLength(0);
  });

  it("uses consumed calories when the total includes a remaining allowance", () => {
    const input = [
      "Date,Group,Energy (kcal),Carbs (g),Fat (g),Protein (g)",
      "2025-02-01,Total,1900,210,75,100",
      "2025-02-01,Remaining,300,30,10,15",
      "2025-02-01,Consumed,1600,180,65,85",
      "2025-02-02,Remaining,200,25,5,10",
    ].join("\n");
    const result = previewHistory(input, [], [], now);
    expect(result.meals.map(m => m.food.perServing.energy)).toEqual([1600]);
    expect(result.meals[0].food.perServing.protein).toBe(85);
    expect(previewHistory(input.split("\n")[0].replace("Group,", "") + "\n2025-02-03,1500,120,60,90", [], [], now)
      .meals[0].food.perServing.energy).toBe(1500);
  });

  it("takes the daily total once even when groups appear before it, and leaves missing fields unknown", () => {
    const input = "Date,Group,Energy (kcal),Carbs (g),Fat (g),Protein (g)\n2025-02-01,Lunch,400,50,9,20\n2025-02-01,Total,1600,,,80";
    const result = previewHistory(input, [], [], now);
    expect(result.meals).toHaveLength(1);
    expect(result.meals[0].food.perServing).toEqual({ energy: 1600, protein: 80 });
    expect(() => previewHistory("Date,Calories\n2025-01-01,1200", [], [])).toThrow();
    expect(() => previewHistory(foods + '\n"unterminated', [], [])).toThrow();
  });
});
