import { addDays } from "../../lib/dates";

/** The arithmetic and the words behind the easy-to-read dashboards (Numbers, Next, Week). No drawing here, so tests can
 *  read every sentence. */

export interface Goal {
  id: string;
  name: string;
  unit: string;
  /** Null when nothing logged reported an amount. */
  eaten: number | null;
  /** Null when the person tracks without a goal. */
  goal: number | null;
}
export type Standing = "unknown" | "no-goal" | "to-go" | "reached" | "over";

/** Where a goal stands, worked out from the rounded numbers on screen, so eaten + left always adds up to the goal. */
export function standing({ eaten, goal }: Pick<Goal, "eaten" | "goal">): { state: Standing; by: number } {
  if (goal == null || goal <= 0) return { state: "no-goal", by: 0 };
  if (eaten == null) return { state: "unknown", by: Math.round(goal) };
  const by = Math.round(goal) - Math.round(eaten);
  return by > 0 ? { state: "to-go", by } : by < 0 ? { state: "over", by: -by } : { state: "reached", by: 0 };
}

/** 0 to 1, for a bar. */
export const share = ({ eaten, goal }: Pick<Goal, "eaten" | "goal">) => goal ? Math.min(1, Math.max(0, (eaten ?? 0) / goal)) : 0;

export type When = "past" | "today" | "later";
/** One sentence about the day: the goal with the most still to go, by share. A fact, never advice. */
export function daySentence(goals: readonly Goal[], logged: boolean, when: When): string {
  if (!logged) return when === "past" ? "Nothing was logged this day." : when === "later" ? "Nothing planned yet." : "Nothing logged yet today.";
  const measured = goals.filter(g => g.goal);
  if (!measured.length) return "";
  const short = measured.filter(g => standing(g).state === "to-go").sort((a, b) => share(a) - share(b))[0];
  if (!short) {
    return measured.some(g => standing(g).state === "unknown") ? "" : `${listed(measured.map(g => g.name))} ${measured.length === 1 ? "has reached its goal" : "have all reached their goals"}.`;
  }
  const { by } = standing(short);
  return when === "past" ? `${short.name} ended ${by} ${short.unit} short.` : `${short.name} has the most to go: ${by} ${short.unit}.`;
}
/** "Protein, carbs and fat". */
export function listed(names: readonly string[]): string {
  const low = names.map((n, i) => i ? n.toLowerCase() : n);
  return low.length < 2 ? low.join("") : `${low.slice(0, -1).join(", ")} and ${low[low.length - 1]}`;
}

/** Seven days that never move under the finger: the week ending today, or the week before it that holds `date`. */
export function weekEnding(date: string, today: string): string[] {
  const gap = Math.round((Date.parse(`${today}T12:00Z`) - Date.parse(`${date}T12:00Z`)) / 86_400_000);
  const end = gap < 0 ? date : addDays(today, -7 * Math.floor(gap / 7));
  return Array.from({ length: 7 }, (_, i) => addDays(end, i - 6));
}

/** The meal to log next: the first empty one after the last meal with food, else none. Snacks happen all day, so they
 *  neither come next nor say how far the day is. */
export function nextMeal<T extends { id: string; list: readonly unknown[] }>(all: readonly T[]): T | undefined {
  const meals = all.filter(m => m.id !== "snacks");
  let last = -1;
  meals.forEach((m, i) => { if (m.list.length) last = i; });
  return meals.slice(last + 1).find(m => !m.list.length);
}
