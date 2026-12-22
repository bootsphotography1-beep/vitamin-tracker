import { parse } from "csv-parse/browser/esm/sync";
import { isValidKey, localDateKey } from "./dates";
import type { CustomFood, DiaryEntry } from "./storage";
import type { WorkoutSession } from "./train/types";
import { exercises } from "./train/catalog";

type Row = Record<string, string>;
export type NutritionRow = { food: CustomFood; entry: DiaryEntry };
export interface HistoryPreview {
  source: "Hevy" | "Cronometer";
  sessions: WorkoutSession[];
  meals: NutritionRow[];
  skipped: number;
  existing: number;
}

const columns: Partial<Record<keyof CustomFood["perServing"], string>> = {
  energy: "energy (kcal)", protein: "protein (g)", totalFat: "fat (g)", carbohydrates: "carbs (g)",
  fiber: "fiber (g)", sugar: "sugars (g)", cholesterol: "cholesterol (mg)", saturatedFat: "saturated (g)",
  monounsaturatedFat: "monounsaturated (g)", polyunsaturatedFat: "polyunsaturated (g)", transFat: "trans-fats (g)",
  sodium: "sodium (mg)", potassium: "potassium (mg)", magnesium: "magnesium (mg)", calcium: "calcium (mg)",
  phosphorus: "phosphorus (mg)", zinc: "zinc (mg)", iron: "iron (mg)", copper: "copper (mg)",
  selenium: "selenium (µg)", manganese: "manganese (mg)", vitaminC: "vitamin c (mg)", vitaminE: "vitamin e (mg)",
  vitaminK: "vitamin k (µg)", vitaminB12: "b12 (cobalamin) (µg)", thiamin: "b1 (thiamine) (mg)",
  riboflavin: "b2 (riboflavin) (mg)", vitaminB6: "b6 (pyridoxine) (mg)", vitaminD: "vitamin d (µg)",
};

function number(text: string | undefined) {
  if (!text || !/^(?:\d+\.?\d*|\.\d+)$/.test(text)) return undefined;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}

// Parse known local wall clocks explicitly. Date.parse on English exports
// varies between Safari and Chromium and can silently roll invalid dates.
function hevyTime(value: string) {
  const text = value.replace(/,/g, "").replace(/\s+/g, " ");
  const match = /^(?:(\d{1,2}) ([a-z]{3})|([a-z]{3}) (\d{1,2})) (\d{4}) (\d{1,2}):(\d\d)(?::(\d\d))?(?: ([ap]m))?$/i.exec(text);
  if (!match) return;
  const month = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ").indexOf((match[2] || match[3]).toLowerCase());
  const day = +(match[1] || match[4]);
  const meridiem = match[9]?.toLowerCase();
  const hour = +match[6];
  if (month < 0 || (meridiem ? hour < 1 || hour > 12 : hour > 23) || +match[7] > 59 || +(match[8] || 0) > 59) return;
  const date = new Date(+match[5], month, day, meridiem ? hour % 12 + (meridiem === "pm" ? 12 : 0) : hour,
    +match[7], +(match[8] || 0));
  if (date.getMonth() === month && date.getDate() === day) return date;
}

const words = (name: string) => name.toLowerCase().split(/[\s()-]+/).filter(Boolean).sort().join(" ");
const catalog = new Map(exercises.map(ex => [words(ex.name), ex.id]));

function workouts(rows: Row[], result: HistoryPreview, saved: WorkoutSession[], now: Date) {
  const sessions = new Map<string, WorkoutSession>();
  const occupied = new Set(saved.map(s => s.startedAt.slice(0, 16)));
  const known = new Set(saved.map(s => s.id));
  const sets = new Set<string>();
  const unit = "weight_kg" in rows[0] ? "kg" : "lb";
  for (const row of rows) {
    const start = hevyTime(row.start_time);
    const end = hevyTime(row.end_time);
    const title = row.exercise_title;
    const reps = number(row.reps);
    const weight = row["weight_" + unit];
    const amount = number(weight);
    if (!start || !end || end < start || end > now || !title || !Number.isInteger(reps) || !reps || reps > 999 ||
        !/^\d+$/.test(row.set_index) || (weight && amount == null)) {
      result.skipped++;
      continue;
    }
    const startedAt = start.toISOString();
    const id = "hevy-" + localDateKey(start, 0) + "-" + start.getHours() + "-" + start.getMinutes();
    if (known.has(id) || occupied.has(startedAt.slice(0, 16))) { result.existing++; continue; }
    const endedAt = end.toISOString();
    const key = JSON.stringify([id, title, row.set_index]);
    if (sets.has(key)) { result.existing++; continue; }
    sets.add(key);
    let session = sessions.get(id);
    if (!session) {
      session = { id, startedAt, endedAt, date: localDateKey(start), name: row.title || "Hevy",
        note: row.description || undefined, deload: false, exercises: [], updatedAt: now.toISOString(), editVersion: 1, deletedAt: null };
      sessions.set(id, session);
    }
    // Keep unrecognized lifts in history without guessing muscles or equipment.
    const exerciseId = catalog.get(words(title)) ?? "hevy:" + title;
    let exercise = session.exercises.find(e => e.exerciseId === exerciseId);
    if (!exercise) {
      exercise = { exerciseId, sets: [], note: row.exercise_notes || undefined };
      session.exercises.push(exercise);
    }
    const kind = row.set_type;
    exercise.sets.push({ id: id + "-" + sets.size, completedAt: endedAt, reps, load: amount ? { amount, unit } : null,
      kind: kind === "warmup" || kind === "failure" || kind === "drop" ? kind : kind === "dropset" ? "drop" : "working" });
  }
  result.sessions = [...sessions.values()];
}

function nutrition(rows: Row[], result: HistoryPreview, diary: DiaryEntry[], now: Date) {
  const occupied = new Set(diary.map(e => e.date));
  const servings = "food name" in rows[0];
  // Some summaries contain Consumed + Remaining = Total. Only Consumed
  // describes intake there. Other versions give meal groups and a daily Total.
  const summary = new Map<string, string>();
  if (!servings) for (const row of rows) {
    const group = row.group?.toLowerCase();
    if (group === "consumed" || (group === "total" && !summary.has(row.date))) summary.set(row.date, group);
  }
  const seenGroups = new Set<string>();
  for (const row of rows) {
    const date = row.day || row.date;
    const group = row.group?.toLowerCase() || "";
    if (!isValidKey(date) || date > localDateKey(now, 0) || (servings && !row["food name"])) {
      result.skipped++;
      continue;
    }
    if (occupied.has(date)) { result.existing++; continue; }
    if (!servings) {
      const key = date + "/" + group;
      if (["remaining", "target", "budget", "burned"].includes(group)) { result.skipped++; continue; }
      if ((summary.has(date) && group !== summary.get(date)) || seenGroups.has(key)) { result.existing++; continue; }
    }
    const perServing: CustomFood["perServing"] = {};
    for (const [id, header] of Object.entries(columns)) {
      const n = number(row[header]);
      if (n != null) perServing[id as keyof typeof perServing] = n;
    }
    const iu = number(row["vitamin d (iu)"]);
    if (iu != null && perServing.vitaminD == null) perServing.vitaminD = iu / 40;
    if (perServing.energy == null || perServing.energy > 100000 ||
        ["protein (g)", "carbs (g)", "fat (g)"].some(h => row[h] && number(row[h]) == null)) {
      result.skipped++;
      continue;
    }
    if (!servings) seenGroups.add(date + "/" + group);
    const name = row["food name"] || (group && !summary.has(date) ? "Cronometer · " + row.group : "Cronometer · Daily total");
    const time = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(row.time) ? row.time : "12:00";
    const addedAt = new Date(date + "T" + time).getTime();
    // A serving is the entire exported portion. 100 is an internal scaling
    // basis only, never a claim that the user ate 100 grams.
    const food: CustomFood = { id: "quick-cronometer-" + crypto.randomUUID(), name, servingGrams: 100,
      servingLabel: row.amount || "1 serving", quickMacro: true, shareOptOut: true, perServing, createdAt: addedAt };
    const meal = group === "breakfast" || group === "lunch" || group === "dinner" ? group : "snacks";
    result.meals.push({ food, entry: { id: crypto.randomUUID(), foodId: food.id, name, date, addedAt,
      grams: 100, amount: 1, unit: "serving", meal } });
  }
}

export function previewHistory(csv: string, diary: DiaryEntry[], saved: WorkoutSession[], now = new Date()): HistoryPreview {
  const records: string[][] = parse(csv, { bom: true, skip_empty_lines: true, trim: true, max_record_size: 65536 });
  const headers = records.shift()?.map(h => h.toLowerCase().trim().replace(/μ/g, "µ"));
  if (!headers || !records.length || new Set(headers).size !== headers.length) throw new Error("Invalid headers");
  const has = (...names: string[]) => names.every(name => headers.includes(name));
  const hevy = has("title", "start_time", "end_time", "exercise_title", "set_index", "set_type", "reps")
    && (has("weight_kg") || has("weight_lb"));
  if (!hevy && !(has("energy (kcal)", "protein (g)", "carbs (g)", "fat (g)") &&
    (has("day", "food name") || has("date")))) throw new Error("Unknown export");
  const rows: Row[] = records.map(values => Object.fromEntries(headers.map((h, i) => [h, values[i].trim()])));
  const result: HistoryPreview = { source: hevy ? "Hevy" : "Cronometer", sessions: [], meals: [], skipped: 0, existing: 0 };
  if (hevy) workouts(rows, result, saved, now);
  else nutrition(rows, result, diary, now);
  return result;
}
