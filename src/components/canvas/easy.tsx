import { useMemo, type CSSProperties, type ReactNode } from "react";
import { formatDate, weekdayNames } from "../../i18n";
import { loadManualWeightLog } from "../../lib/bodyMetrics";
import { isFuture, todayKey } from "../../lib/dates";
import { formatRowAmount } from "../../lib/loggedAmount";
import { loadUnitSystem } from "../nutrition-setup/units";
import { Icon } from "../ui/Icon";
import { bites, dayName, MACRO, one, useQuickWeight, useUsualMeals, useWater, whole, type Bite, type MacroId } from "./data";
import { share, type Goal, type When } from "./goals";
import { Reveal, Round, Stepper, Val } from "./kit";
import { useMealGroups, useOpenFood, useWeek } from "./parts";
import type { TodayCanvas } from "./slot";

/** What the three easy-to-read dashboards share (Numbers, Next, Week): Mike's solid raised card, one bar, one kind of row
 *  and the day's data. Text is never under 15 px, or 14 on a chart, and color never says something the words don't. */

export function Card({ title, note, action, className, children }: { title?: string; note?: ReactNode; action?: ReactNode; className?: string; children: ReactNode }) {
  return <section className={`ez-card${className ? ` ${className}` : ""}`}>
    {title ? <header className="ez-head"><h2>{title}</h2>{note ? <b>{note}</b> : null}{action}</header> : null}
    {children}
  </section>;
}

/** How far along, always beside the same thing in numbers. */
export function Bar({ of, color, big }: { of: Pick<Goal, "eaten" | "goal">; color?: string; big?: boolean }) {
  return of.goal ? <i className="ez-bar" data-big={big || undefined} style={{ "--v": share(of), color } as CSSProperties} aria-hidden="true"/> : null;
}
export const macroColor = (id: string) => MACRO[id as MacroId];

/** Everything the three Todays read, worked out once. */
export function useDay(p: TodayCanvas) {
  const foods = useMemo(() => bites(p.entries, p.getFood), [p.entries, p.getFood]);
  const kcal: Goal = { id: "energy", name: "Calories", unit: "cal", eaten: p.totals.energy.sum, goal: p.calories.trackOnly ? null : p.targetKcal };
  const macros: Goal[] = p.macros.map(m => ({ id: m.id, name: m.label, unit: "g", eaten: m.grams, goal: m.targetGrams }));
  const when: When = p.date === todayKey() ? "today" : isFuture(p.date) ? "later" : "past";
  return { foods, kcal, macros, when, meals: useMealGroups(foods), usual: useUsualMeals(p.date, p.entries, p.getFood), edit: useOpenFood() };
}
export type Day = ReturnType<typeof useDay>;
export type Meal = Day["meals"][number];

/** The seven days, as plain dates. */
export function Days({ p }: { p: TodayCanvas }) {
  const names = weekdayNames("short");
  return <div className="ez-days">{useWeek(p.date, p.getFood, p.targetKcal).map((d, i) =>
    <button key={d.day} type="button" aria-pressed={d.on} disabled={d.later} aria-label={`${names[(i + 1) % 7]} ${d.number} ${formatDate(new Date(`${d.day}T12:00`), { month: "long" })}`} onClick={d.go}><span>{names[(i + 1) % 7]}</span>{" "}<b>{d.number}</b></button>)}</div>;
}

/** "Protein 18 g, carbs 53 g, fat 8 g": written out, so nobody has to know what P, C and F stand for. */
export function mealMacros(list: readonly Bite[]): string {
  const sum = (id: MacroId) => { const known = list.map(f => f.values?.[id]).filter((v): v is number => v != null); return known.length ? `${whole(known.reduce((a, b) => a + b, 0))} g` : "—"; };
  return `Protein ${sum("protein")}, carbs ${sum("carbohydrates")}, fat ${sum("totalFat")}`;
}

export function FoodRow({ food, onOpen }: { food: Bite; onOpen: (food: Bite) => void }) {
  return <button type="button" className="ez-row" onClick={() => onOpen(food)}><span>{food.name}<small>{formatRowAmount(food.entry)}</small></span><b>{whole(food.kcal)}</b></button>;
}

/** An empty meal: add to it, or log what it was last time. */
export function EmptyMeal({ meal, day }: { meal: Meal; day: Day }) {
  const again = day.when === "later" ? undefined : day.usual.list.find(u => u.id === meal.id);
  return again ? <button type="button" className="ez-row" onClick={() => day.usual.repeat(meal.id)}>
    <span><i className="ez-hidden">{`Log ${meal.name}: `}</i>Same as last time <small>{again.foods.map(f => f.name).join(", ")}</small></span> <b>{whole(again.kcal)}<i className="ez-hidden"> calories</i></b></button> : <p className="ez-note">Nothing here yet</p>;
}

/** Water and weight, changed in place. */
export function WaterRow({ date, water }: { date: string; water: ReturnType<typeof useWater> }) {
  return <div className="ez-row"><span>Water<small>{`of ${whole(water.goal)} ${water.unit}`}</small></span><b><Val unit={water.unit}>{whole(water.total)}</Val></b>
    <Stepper less="Take back the last glass" more={`Add ${water.amount} ${water.unit}`} canLess={!!water.drinks.length} canMore={!isFuture(date)} onStep={by => by > 0 ? water.add() : water.undo()}/></div>;
}
export function WeightRow() {
  const last = loadManualWeightLog().reduce<{ date: string; kg: number } | null>((a, b) => !a || b.date > a.date ? b : a, null);
  const weight = useQuickWeight(last?.kg ?? null, loadUnitSystem() === "imperial");
  return <><div className="ez-row"><span>Weight<small>{weight.changed ? "Not saved yet" : last ? dayName(last.date) : "No weigh-ins yet"}</small></span><b><Val unit={weight.unit}>{weight.shown == null ? "—" : one(weight.shown)}</Val></b><Stepper less="Lower" more="Higher" onStep={weight.step}/></div>
    <Reveal open={weight.changed}><div className="ez-save"><button type="button" className="cv-text" onClick={weight.cancel}>Cancel</button><button type="button" className="cv-pill cv-pill--go" onClick={weight.save}>Save weight</button></div></Reveal></>;
}
export function MicrosRow({ score, note, onOpen }: { score: { covered: number; total: number }; note?: string; onOpen: (from: HTMLButtonElement) => void }) {
  return <button type="button" className="ez-row" onClick={e => onOpen(e.currentTarget)}><span>Vitamins and minerals<small>{note ?? "At their daily goal"}</small></span><b><Val unit={`of ${score.total}`}>{score.covered}</Val></b><Icon name="chevronRight" size={16}/></button>;
}

/** What comes after a design's own part: supplements and the app's prompts, as they ship. */
export function Rest({ p }: { p: TodayCanvas }) {
  return <div className="ez-rest">{p.supplements}{p.lead}</div>;
}
export const AddRound = ({ meal }: { meal: Meal }) => <Round icon="plus" label={`Add to ${meal.name}`} onClick={meal.add}/>;

/** Seven bars. The day and its number stand under each one in straight rows, so the goal line runs clear across. A bar is
 *  a button, as wide as a finger. */
export interface DayBar { key: string; day: string; label: string; value: number | null; text: string; /** What follows the number when it is read aloud. */ said: string; on: boolean; soFar?: boolean; disabled?: boolean; pick: () => void }
export function WeekBars({ label, bars, goal, color }: { label: string; bars: readonly DayBar[]; goal: number | null; color?: string }) {
  const top = Math.max(...bars.map(b => b.value ?? 0), goal ?? 0, 1);
  return <div className="ez-week" role="group" aria-label={label} data-tint={color ? "" : undefined} style={{ color }}>
    {goal ? <i className="ez-goal" style={{ "--v": goal / top } as CSSProperties} aria-hidden="true"/> : null}
    {bars.map(b => <button key={b.key} type="button" aria-pressed={b.on} disabled={b.disabled} aria-label={`${b.label} ${b.text}${b.said}, ${dayName(b.day)}`} onClick={b.pick}>
      <span className="ez-column"><span data-so-far={b.soFar || undefined} data-none={b.value == null || undefined} style={{ "--v": (b.value ?? 0) / top } as CSSProperties}/></span>
      <span className="ez-day">{b.label}</span>{" "}<span className="ez-amount">{b.text}</span>
    </button>)}
  </div>;
}
