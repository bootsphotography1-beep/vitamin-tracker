/** SAMPLE DATA, for pictures only. Made-up days, turned into widget snapshots by the app's own builders. Never imported by the app.
 *  Run with vite-node: states.mts <out.json> */
import { writeFileSync } from "node:fs";

const store = new Map<string, string>();
Object.assign(globalThis, { window: globalThis, localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
  addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true });

const { buildTodayWidgetSnapshot } = await import("../../src/lib/todayWidgetSnapshot");
const { buildTrainingWidgetSnapshot } = await import("../../src/lib/trainingWidgetSnapshot");
const { getFoodResolver } = await import("../../src/lib/foods");
const { initialTraining, startDraft, newLift, byId } = await import("../../src/lib/train/workout");
const { weekStart } = await import("../../src/lib/train/stats");
const { addDays, localDateKey } = await import("../../src/lib/dates");
const { setAppLanguage } = await import("../../src/i18n");

const now = new Date(), cutoff = 3, date = localDateKey(now, cutoff), food = getFoodResolver([]);
const goals = { energy: 2000, protein: 150, carbohydrates: 200, totalFat: 65 } as never, me = { sex: "male", age: 30, weightKg: 78, heightCm: 180 } as never;

const usual: [string, number][] = [["usda-173905", 320], ["usda-170872", 300], ["usda-171477", 210], ["usda-169704", 280], ["usda-170567", 45]];
const met: [string, number][] = [...usual, ["usda-171477", 100], ["usda-169704", 175], ["usda-171705", 175], ["usda-173944", 118]];
const past: [string, number][] = [...met, ["usda-169704", 250], ["usda-170567", 40]];
function today(foods: [string, number][], profile = me, targets: never | null = goals) {
  const diary = foods.map(([foodId, grams], i) => ({ id: `s${i}`, date, meal: "lunch", foodId, name: foodId, grams, addedAt: i + 1 }));
  for (const d of diary) if (!food(d.foodId)) throw new Error(`no food ${d.foodId}`);
  return buildTodayWidgetSnapshot(diary as never, food, profile, targets, date, cutoff, now.getTime());
}

type Lift = [string, number, number, number];
const push: Lift[] = [["barbell-bench-press", 72.5, 4, 8], ["incline-dumbbell-press", 26, 3, 10], ["machine-shoulder-press", 45, 3, 10], ["cable-triceps-pushdown", 30, 3, 12]];
const pull: Lift[] = [["barbell-bent-over-row", 65, 4, 8], ["lat-pulldown", 60, 3, 10], ["t-bar-row", 40, 3, 10], ["dumbbell-bicep-curl", 14, 3, 12]];
const legs: Lift[] = [["barbell-back-squat", 100, 4, 6], ["leg-press", 150, 3, 10], ["seated-leg-curl", 45, 3, 12], ["standing-calf-raise", 70, 4, 12]];
const monday = weekStart(date), todayIndex = Array.from({ length: 7 }, (_, i) => addDays(monday, i)).indexOf(date);
/** `at` counts days from Monday; days still to come are left out, so the picture is true on any weekday. */
function training(lifts: [number, Lift[]][], unit: "kg" | "lb" = "kg", body: "male" | "female" = "male", running = false) {
  const session = (day: string, list: Lift[], k: number, n: number) => ({ id: `w${n}`, name: "Sample", date: day, startedAt: `${day}T17:00:00.000Z`, endedAt: `${day}T18:00:00.000Z`, updatedAt: `${day}T18:00:00.000Z`,
    editVersion: 1, deletedAt: null, deload: false, exercises: list.map(([exerciseId, load, sets, reps]) => { if (!byId.has(exerciseId)) throw new Error(`no lift ${exerciseId}`);
      return { exerciseId, sets: Array.from({ length: sets }, (_, s) => ({ id: `${n}-${exerciseId}-${s}`, kind: "working", completedAt: `${day}T17:30:00.000Z`, reps, load: { amount: Math.round(load * k), unit } })) }; }) });
  const old = [push, pull, legs].map((l, i) => session(addDays(monday, i * 2 - 7), l, .97, i));
  const base = initialTraining(), data = { ...base, settings: { ...base.settings, unit }, sessions: [...old, ...lifts.filter(([d]) => d <= todayIndex).map(([d, l], i) => session(addDays(monday, d), l, 1, 10 + i))] } as never as typeof base;
  if (running) {
    data.draft = startDraft(unit); data.draft!.name = "Push day"; data.draft!.lifts = push.map(([id]) => newLift(id));
    for (const row of data.draft!.lifts[0]!.rows) Object.assign(row, { weight: "72.5", reps: "8", done: now.toISOString() });
  }
  return buildTrainingWidgetSnapshot(data, body, now, cutoff);
}
const water = (totalMl: number, unit = "oz", goalMl = 1893) => ({ date, cutoffHour: cutoff, unit, goalMl, totalMl });

const states: Record<string, unknown>[] = [
  { id: "gallery", about: "What the widget gallery shows" },
  { id: "first", about: "Mike has not been opened yet" },
  { id: "morning", about: "Nothing logged yet, no workouts this week", today: today([]), training: training([]), water: water(0) },
  { id: "usual", about: "A usual day and week", today: today(usual), training: training([[0, push], [2, pull], [4, legs]]), water: water(1183) },
  { id: "met", about: "Goal met, and a workout in progress", today: today(met), training: training([[0, push], [2, pull]], "kg", "male", true), water: water(1950) },
  { id: "past", about: "Past the goal, and a big week in pounds", today: today(past), training: training([[0, push], [1, pull], [2, legs], [3, push], [4, pull]], "lb", "female"), water: water(2900, "ml", 2400) },
  { id: "nogoal", about: "No calorie goal, one workout", today: today(usual, { sex: "female", goal: "track-only" } as never, null), training: training([[1, legs]], "kg", "female"), water: water(1183) },
];
states.push({ ...states[3], id: "next-day", about: "The next morning, before Mike is opened" });
await setAppLanguage("de" as never);
states.push({ id: "german", about: "Long words from the app (German)", today: today(usual), training: training([[0, push], [2, pull], [4, legs]]), water: water(1183) });
writeFileSync(process.argv.at(-1)!, JSON.stringify(states));
const s = states[3] as { today: { ring: unknown }; training: unknown };
console.log(JSON.stringify([s.today.ring, s.training, ...["met", "past", "nogoal", "german"].map(id => (states.find(x => x.id === id) as typeof s).today.ring)], null, 0));
