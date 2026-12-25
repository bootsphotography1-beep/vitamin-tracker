/** The arithmetic behind the calorie ring: how much of it is colored, and by what. The home-screen widgets and the Ring and Bar cards
 *  (components/canvas) share it. One rule for all: color is calories eaten, the empty part is calories left. No drawing here, so tests can check it. */

const PER_GRAM: Record<string, number> = { protein: 4, carbohydrates: 4, totalFat: 9 };
/** `id` is a macro, or "other" for calories whose food says nothing about macros. `from` and `to` are calories. */
export interface Slice { id: string; from: number; to: number }

/** The eaten calories, shared out by the energy in each macro, scaled so the slices always end at the calories eaten. */
export function eatenSlices(kcal: number | null, macros: readonly { id: string; eaten: number | null }[]): Slice[] {
  if (!kcal || kcal <= 0) return [];
  const energy = macros.map(m => ({ id: m.id, kcal: Math.max(0, m.eaten ?? 0) * (PER_GRAM[m.id] ?? 0) })).filter(m => m.kcal > 0);
  const sum = energy.reduce((a, m) => a + m.kcal, 0);
  if (!sum) return [{ id: "other", from: 0, to: kcal }];
  let at = 0;
  return energy.map((m, i) => { const from = at; at = i === energy.length - 1 ? kcal : at + m.kcal / sum * kcal; return { id: m.id, from, to: at }; });
}

/** The part of the slices between two amounts, cut where they cross. */
export const between = (slices: readonly Slice[], from: number, to: number): Slice[] =>
  slices.map(s => ({ ...s, from: Math.max(s.from, from), to: Math.min(s.to, to) })).filter(s => s.to > s.from);

export type Arrival = "no-goal" | "empty" | "under" | "reached" | "past";
/** Where the day stands for the cards that show what was eaten. "Reached" comes at the goal, never before, and a few more bites do not take it
 *  back: past starts 5% on, when there is enough of it to draw. Read from the rounded numbers on screen. */
export function arrival(eaten: number, goal: number | null): Arrival {
  if (!goal) return "no-goal";
  const had = Math.round(eaten), aim = Math.round(goal);
  return had <= 0 ? "empty" : had < aim ? "under" : had <= aim * 1.05 ? "reached" : "past";
}
