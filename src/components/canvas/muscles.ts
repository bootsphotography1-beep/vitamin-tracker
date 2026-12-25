import { formatDate } from "../../i18n";
import { addDays } from "../../lib/dates";
import { exerciseLabel } from "../../lib/train/exerciseLabel";
import { FOCUS_AXES } from "../../lib/train/muscleFocus";
import { muscleMap, recentWorkouts, type MapScope, type MuscleMapData } from "../../lib/train/muscleMap";
import { countedSets, liveSessions, weekStart } from "../../lib/train/stats";
import type { MuscleGroup, WeightUnit, WorkoutSession } from "../../lib/train/types";
import { volumeIn } from "../../lib/train/units";
import { byId } from "../../lib/train/workout";
import { weekRange } from "../train/weekRange";

/** The numbers behind the muscle map page (RingMuscles.tsx). Levels, sets and shares are the app's own muscleMap; this adds volume, the exercises
 *  behind a muscle, and a line of periods to step through. */

export const MUSCLES: readonly MuscleGroup[] = FOCUS_AXES.flatMap(a => a.muscles);
/** Bars side by side, each wide enough for its percent and its date. */
export const SHOWN = 6;

export interface Period { scope: MapScope; /** Monday, YYYY-MM or the workout's id. */ key: string; start: string; end: string }
export interface Breakdown { map: MuscleMapData; sets: number; volume: number; /** Some loads were typed in the other unit. */ mixed: boolean; /** Muscles worked, 0 to 1 of all of them. */ hit: number;
  /** Load × reps, all of it for the muscles an exercise targets and half for the ones that help, as sets are counted. */
  volumes: Partial<Record<MuscleGroup, number>>;
  /** What worked each muscle, most sets first. `sets` is what it gave that muscle. */
  by: Partial<Record<MuscleGroup, { id: string; name: string; sets: number }[]>> }

export function breakdown(sessions: readonly WorkoutSession[], scope: MapScope, unit: WeightUnit): Breakdown {
  const map = muscleMap(sessions, scope), volumes: Breakdown["volumes"] = {}, by = new Map<MuscleGroup, Map<string, number>>();
  let sets = 0, volume = 0, mixed = false;
  for (const session of sessions) for (const entry of session.exercises) {
    const done = countedSets(entry.sets), lifted = volumeIn(done, unit), exercise = byId.get(entry.exerciseId);
    if (!done.length) continue;
    sets += done.length; volume += lifted; mixed ||= done.some(s => s.load && s.load.unit !== unit);
    if (!exercise) continue;
    const credit = new Map<MuscleGroup, number>([...exercise.secondary.map(m => [m, .5] as const), ...exercise.primary.map(m => [m, 1] as const)]);
    credit.forEach((part, m) => {
      volumes[m] = (volumes[m] ?? 0) + part * lifted;
      const mine = by.get(m) ?? new Map<string, number>();
      by.set(m, mine.set(entry.exerciseId, (mine.get(entry.exerciseId) ?? 0) + part * done.length));
    });
  }
  return { map, sets, volume, mixed, hit: map.ranking.length / MUSCLES.length, volumes,
    by: Object.fromEntries([...by].map(([m, all]) => [m, [...all].sort((a, b) => b[1] - a[1]).map(([id, sets]) => ({ id, name: exerciseLabel(id), sets }))])) };
}

const at = (day: string) => new Date(day + "T12:00");
const month = (key: string): Period => ({ scope: "month", key, start: key + "-01", end: `${key}-${String(new Date(Number(key.slice(0, 4)), Number(key.slice(5)), 0).getDate()).padStart(2, "0")}` });
const week = (key: string): Period => ({ scope: "week", key, start: key, end: addDays(key, 6) });

/** Every week, month or workout there is to look at, oldest first and never fewer than the bars need. */
export function periods(sessions: readonly WorkoutSession[], scope: MapScope, today: string): Period[] {
  if (scope === "workout") return recentWorkouts(sessions, Number.MAX_SAFE_INTEGER).reverse().map(s => ({ scope, key: s.id, start: s.date, end: s.date }));
  const first = liveSessions(sessions).reduce((a, s) => s.date < a ? s.date : a, today), all: Period[] = [];
  if (scope === "week") for (let key = weekStart(today); all.length < SHOWN || key >= weekStart(first); key = addDays(key, -7)) all.push(week(key));
  else for (let i = 0, key = today.slice(0, 7); all.length < SHOWN || key >= first.slice(0, 7); i++, key = monthBack(today, i)) all.push(month(key));
  return all.reverse();
}
function monthBack(today: string, by: number) { const d = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - by, 1, 12); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; }

export const within = (sessions: readonly WorkoutSession[], p: Period) => p.scope === "workout" ? sessions.filter(s => s.id === p.key) : liveSessions(sessions).filter(s => s.date >= p.start && s.date <= p.end);
export const weekOf = (day: string) => week(weekStart(day));
export const monthOf = (day: string) => month(day.slice(0, 7));

/** The same days in another view: the week a workout was in, the month a week ends in, the last workout of a month. */
export function follow(list: readonly Period[], from: Period | undefined, today: string): string | null {
  const end = !from || from.end > today ? today : from.end;
  return (list.filter(p => p.start <= end).at(-1) ?? list[0])?.key ?? null;
}

export function titles(p: Period, today: string, name?: string): { title: string; detail: string; short: string } {
  const year = p.start.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric" as const, date = formatDate(at(p.start), { month: "short", day: "numeric" });
  if (p.scope === "workout") return { title: name || "Workout", detail: formatDate(at(p.start), { weekday: "short", month: "short", day: "numeric", year }), short: date };
  if (p.scope === "month") { const name = formatDate(at(p.start), { month: "long", year }); return p.key === today.slice(0, 7) ? { title: "This month", detail: name, short: formatDate(at(p.start), { month: "short" }) } : { title: name, detail: "", short: formatDate(at(p.start), { month: "short" }) }; }
  const ago = Math.round((at(weekStart(today)).getTime() - at(p.key).getTime()) / 604_800_000);
  return { title: ago === 0 ? "This week" : ago === 1 ? "Last week" : `${ago} weeks ago`, detail: weekRange(p.key) + (year ? `, ${p.start.slice(0, 4)}` : ""), short: date };
}
/** Whole percents, and never "0%" for something that was done. */
export const percent = (part: number) => part > 0 && part < .01 ? "<1%" : `${Math.round(part * 100)}%`;
