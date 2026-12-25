import { useMemo, useRef, useState, useLayoutEffect, type KeyboardEvent } from "react";
import { addDays, isFuture, todayKey } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { displayMealName } from "../../lib/mealDisplay";
import { computeTotals } from "../../lib/nutrition";
import type { DiaryEntry } from "../../lib/storage";
import { countedSets, liveSessions, sessionVolume, weekStart } from "../../lib/train/stats";
import { convert } from "../../lib/train/units";
import { useAppState } from "../../state/AppStateContext";
import { useDiaryMeals } from "../../state/useDiaryMeals";
import { weekDays } from "../DateNav";
import { MuscleFocusCard } from "../train/MuscleFocus";
import { useTrainNav } from "../train/nav";
import { useTraining, useTrainingOptional } from "../train/TrainingContext";
import { ConsistencyCard, LiftsCard } from "../train/TrendsTraining";
import { TrendGrid } from "../trends/TrendTile";
import type { Bite, NextWorkout } from "./data";
import { TextAction } from "./kit";
import type { TodayCanvas, TrendsCanvas } from "./slot";

/** What round 2 (Headline, Mosaic, Dot Board) shares: the same data and actions, no look of its own. */

/** The seven days around the shown one, how full each was, and a tap to go there. */
export function useWeek(date: string, getFood: TodayCanvas["getFood"], target: number) {
  const { state, dispatch } = useAppState();
  return useMemo(() => weekDays(date).map(day => ({
    day, on: day === date, later: isFuture(day), today: day === todayKey(), number: Number(day.slice(8)),
    fill: Math.min(1, (computeTotals(state.diary.filter(e => e.date === day), getFood).kcal ?? 0) / target),
    go: () => { haptic("selection"); dispatch({ type: "setDate", date: day }); },
  })), [date, state.diary, getFood, target, dispatch]);
}

/** The day's foods under their meals, empty meals included, in the person's own order. */
export function useMealGroups(foods: readonly Bite[]) {
  const { dispatch } = useAppState();
  const { visible, nameOf } = useDiaryMeals();
  const ids = [...visible.map(m => m.id), ...foods.map(f => f.entry.meal)].filter((id, i, all) => all.indexOf(id) === i);
  return ids.map(id => {
    const list = foods.filter(f => f.entry.meal === id);
    return { id, name: displayMealName(nameOf(id)), list, kcal: list.reduce((n, f) => n + f.kcal, 0),
      add: () => { haptic("light"); dispatch({ type: "openSearch", meal: id }); } };
  });
}

export function useOpenFood() {
  const { dispatch } = useAppState();
  return (food: Bite) => { haptic("light"); dispatch({ type: "openPortion", target: { foodId: food.entry.foodId, meal: food.entry.meal, entryId: food.entry.id } }); };
}

/** The same food, more or less of it: the typed amount and the grams behind it move together. */
export function resized(entry: DiaryEntry, factor: number): DiaryEntry {
  return { ...entry, grams: Math.round(entry.grams * factor * 10) / 10, ...(entry.amount == null ? {} : { amount: Math.round(entry.amount * factor * 100) / 100 }) };
}

/** Lifting by day for the last `weeks` weeks, Monday first, and each day's sets in the order they were done. */
export function useLiftDays(weeks: number) {
  const { data, today } = useTraining(), { push } = useTrainNav();
  const unit = data.settings.unit;
  const days = useMemo(() => {
    const sessions = liveSessions(data.sessions).filter(s => s.exercises.length), from = addDays(weekStart(today), -7 * (weeks - 1));
    return Array.from({ length: weeks * 7 }, (_, i) => {
      const day = addDays(from, i), session = sessions.find(s => s.date === day);
      return { day, session, later: day > today, today: day === today, volume: session ? sessionVolume(session, unit) : 0,
        sets: session?.exercises.flatMap(e => countedSets(e.sets).map(s => (s.load ? convert(s.load.amount, s.load.unit, unit) : 20) * s.reps)) ?? [] };
    });
  }, [data.sessions, today, unit, weeks]);
  return { days, unit, open: (id: string) => { haptic("selection"); push({ name: "session", id }); } };
}

/** Lifts, consistency and muscle focus: the app's own squares, on the canvas, or in their cards as they ship. */
export function MoreTrends({ weight, cards }: { weight: TrendsCanvas["weight"]; cards?: boolean }) {
  const training = useTrainingOptional();
  return training ? <div className={`${cards ? "ez-rest" : "cv-squares"} tr trends-focus`}><TrendGrid columns={3}>
    <LiftsCard weight={weight as never}/><ConsistencyCard/><MuscleFocusCard sessions={training.data.sessions} today={training.today}/>
  </TrendGrid></div> : null;
}

/** Every other way into a workout. */
export function TrainLinks({ workout }: { workout: NextWorkout }) {
  const { show } = useTraining(), { push } = useTrainNav();
  return <div className="cv-links">
    {workout.running ? null : <TextAction icon="plus" onClick={workout.startEmpty}>Empty</TextAction>}
    <TextAction icon="edit" onClick={() => { haptic("light"); show("workoutEntry"); }}>Type it</TextAction>
    <TextAction icon="library" onClick={() => { haptic("selection"); push({ name: "plans" }); }}>Plans</TextAction>
    <TextAction icon="history" onClick={() => { haptic("selection"); push({ name: "history" }); }}>Past</TextAction>
  </div>;
}

/** One choice out of a few with nothing drawn around it: arrow keys and roles here, the look in each direction's css. */
export function Options<T extends string>({ label, className, options, value, onChange }: { label: string; className: string; options: readonly (readonly [T, string])[]; value: T; onChange: (id: T) => void }) {
  const row = useRef<HTMLDivElement>(null);
  const keys = (e: KeyboardEvent) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const next = (options.findIndex(([id]) => id === value) + by + options.length) % options.length;
    onChange(options[next]![0]);
    (row.current?.children[next] as HTMLElement | undefined)?.focus();
  };
  return <div ref={row} className={className} role="radiogroup" aria-label={label} onKeyDown={keys}>
    {options.map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={id === value} tabIndex={id === value ? 0 : -1} onClick={() => { if (id !== value) { haptic("selection"); onChange(id); } }}>{name}</button>)}
  </div>;
}

/** The width of an element, kept up to date. */
export function useWidth<E extends HTMLElement>() {
  const ref = useRef<E>(null), [width, setWidth] = useState(354);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => { if (el.clientWidth) setWidth(el.clientWidth); };
    read();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}
