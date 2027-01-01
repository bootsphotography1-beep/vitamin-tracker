import { useEffect, useMemo, useState } from "react";
import type { Food } from "../../data/foodTypes";
import type { NutrientId } from "../../data/nutrients";
import { formatDate, formatNumber } from "../../i18n";
import { isAgentSnapshot } from "../../lib/agentSource";
import { readAppleHealthSleep } from "../../lib/appleHealth";
import { deleteManualWeightEntry, formatSleepDuration, saveManualWeightEntry } from "../../lib/bodyMetrics";
import { addDays, localDateKey, todayKey } from "../../lib/dates";
import { displayMealName } from "../../lib/mealDisplay";
import { foodNameParts } from "../../lib/foodTitle";
import { haptic } from "../../lib/haptics";
import { addWater, fromMl, hydrationDay, quickAmounts, removeWater, toMl, useHydration } from "../../lib/hydration";
import { scaleFood } from "../../lib/nutrition";
import type { DiaryEntry } from "../../lib/storage";
import { exerciseLabel } from "../../lib/train/exerciseLabel";
import { liveSessions, sessionVolume } from "../../lib/train/stats";
import { convert, formatAmount, unitLabel } from "../../lib/train/units";
import { newRow, plans, startDraft, startHintedDraft } from "../../lib/train/workout";
import { useAppState } from "../../state/AppStateContext";
import { useDiaryMeals } from "../../state/useDiaryMeals";
import { useUndoToastOptional } from "../motion/UndoToast";
import { useTraining, useTrainingOptional } from "../train/TrainingContext";
import type { TrendsCanvas } from "./slot";

export const whole = (n: number) => formatNumber(Math.round(n));
export const one = (n: number) => formatNumber(Math.round(n * 10) / 10);
export const dayName = (key: string, style: "short" | "long" = "short") => formatDate(new Date(key + "T12:00"), { weekday: style, month: "short", day: "numeric" });
export const mean = (values: readonly (number | null)[]) => {
  const known = values.filter((v): v is number => v != null);
  return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
};
/** Fills the days between two readings along a straight line. */
function between(values: (number | null)[]) {
  const known = values.flatMap((v, i) => v == null ? [] : [i]);
  return values.map((v, i) => {
    const b = known.find(k => k > i), a = known.filter(k => k < i).pop();
    return v ?? (a == null || b == null ? null : values[a]! + (values[b]! - values[a]!) * (i - a) / (b - a));
  });
}
export const clock = (hour: number) => formatDate(new Date(2026, 0, 1, Math.floor(hour), Math.round(hour % 1 * 60)), { hour: "numeric", minute: "2-digit" });

/* ---- food ---- */

export const MACRO = { protein: "var(--mike-protein)", carbohydrates: "var(--mike-carbs)", totalFat: "var(--mike-fat)" } as const;
export type MacroId = keyof typeof MACRO;
export type FoodMetric = "energy" | MacroId;

export interface Bite {
  entry: DiaryEntry;
  /** "Chicken breast", without the "roasted". */
  name: string;
  /** Hour of the day, with decimals. */
  hour: number;
  values: Record<NutrientId, number | null> | null;
  kcal: number;
  /** Where most of its energy comes from. */
  main: MacroId;
}

const USUAL_HOUR: Record<string, number> = { breakfast: 8, lunch: 12.5, snacks: 15.5, dinner: 18.75 };
/** When a food was eaten: the time it was logged, or the meal's usual hour when it was logged on another day. */
export function hourOf(entry: Pick<DiaryEntry, "addedAt" | "date" | "meal">): number {
  const at = new Date(entry.addedAt);
  return entry.addedAt > 1e11 && localDateKey(at) === entry.date ? at.getHours() + at.getMinutes() / 60 : USUAL_HOUR[entry.meal] ?? 12;
}

export function bites(entries: readonly DiaryEntry[], getFood: (id: string) => Food | undefined): Bite[] {
  return entries.map(entry => {
    const food = getFood(entry.foodId), values = food ? scaleFood(food, entry.grams) : null;
    const energy: [MacroId, number][] = [["protein", (values?.protein ?? 0) * 4], ["carbohydrates", (values?.carbohydrates ?? 0) * 4], ["totalFat", (values?.totalFat ?? 0) * 9]];
    return { entry, name: foodNameParts({ name: entry.name, qualifier: entry.qualifier, custom: food?.custom }).head, hour: hourOf(entry), values,
      kcal: values?.energy ?? 0, main: energy.reduce((a, b) => b[1] > a[1] ? b : a)[0] };
  }).sort((a, b) => a.hour - b.hour);
}

/** What was eaten the last time a meal that is still empty today was logged. */
export function useUsualMeals(date: string, entries: readonly DiaryEntry[], getFood: (id: string) => Food | undefined) {
  const { state, dispatch } = useAppState();
  const { visible, nameOf } = useDiaryMeals();
  const list = useMemo(() => visible.filter(meal => !entries.some(e => e.meal === meal.id)).flatMap(meal => {
    const before = state.diary.filter(e => e.meal === meal.id && e.date < date);
    const last = before.reduce((max, e) => e.date > max ? e.date : max, "");
    const foods = bites(before.filter(e => e.date === last && !isAgentSnapshot(e.foodId)), getFood);
    return foods.length ? [{ id: meal.id, name: displayMealName(nameOf(meal.id)), from: last, foods, kcal: foods.reduce((n, f) => n + f.kcal, 0), hour: foods[0].hour }] : [];
  }), [visible, nameOf, entries, state.diary, date, getFood]);
  const repeat = (id: string) => {
    const meal = list.find(m => m.id === id);
    if (!meal) return;
    haptic("success");
    dispatch({ type: "saveEntries", entries: meal.foods.map(({ entry }, i) => ({ ...entry, id: crypto.randomUUID(), date, addedAt: Date.now() + i, agent: undefined })) });
  };
  return { list, repeat };
}

/* ---- water and weight ---- */

export function useWater(date: string) {
  const state = useHydration(), toast = useUndoToastOptional();
  const day = hydrationDay(state, date), amount = quickAmounts(day.unit)[0];
  return { ...day, amount,
    drinks: day.entries.map(e => ({ id: e.id, amount: fromMl(e.ml, day.unit), hour: new Date(e.at).getHours() + new Date(e.at).getMinutes() / 60 })),
    add: () => { haptic("light"); addWater(toMl(amount, day.unit), date); },
    /** Takes the last glass back. */
    undo: () => {
      const last = day.entries[day.entries.length - 1];
      if (!last) return;
      haptic("light");
      removeWater(last.id);
      toast?.showUndoToast({ message: `Removed ${fromMl(last.ml, day.unit)} ${day.unit}`, variant: "compact", onUndo: () => { addWater(last.ml, last.date, { at: last.at }); } });
    } };
}

/** Today's weigh-in, set in place. Nothing is saved until Save. */
export function useQuickWeight(lastKg: number | null, imperial: boolean) {
  const [draft, setDraft] = useState<number | null>(null);
  const toast = useUndoToastOptional();
  const unit = imperial ? "lb" as const : "kg" as const;
  const shown = draft ?? (lastKg == null ? null : Math.round(convert(lastKg, "kg", unit) * 10) / 10);
  return { shown, unit: unitLabel(unit), changed: draft != null,
    step: (by: -1 | 1) => { haptic("selection"); setDraft(Math.round(((shown ?? (imperial ? 160 : 72)) + by * (imperial ? .2 : .1)) * 10) / 10); },
    cancel: () => setDraft(null),
    save: () => {
      const saved = draft == null ? null : saveManualWeightEntry(todayKey(), convert(draft, unit, "kg"));
      if (!saved) return;
      haptic("success");
      setDraft(null);
      toast?.showUndoToast({ message: "Weight saved", variant: "compact", onUndo: () => { deleteManualWeightEntry(saved.id); } });
    } };
}

/* ---- trends ---- */

export type MetricId = "weight" | "calories" | "protein" | "sleep" | "training";
export interface Metric {
  id: MetricId; name: string; unit: string; color: string;
  /** One per day, oldest first, ending on the shown day. */
  values: (number | null)[];
  /** Only the days something was measured, for drawing a line between them. */
  line?: (number | null)[];
  /** The last day is still going. */
  partial?: boolean;
  kind: "line" | "bars";
  format: (value: number) => string;
  /** The range in one number: the latest weight, the average day, or all the lifting. */
  headline: number | null; headlineNote: string;
  /** Against the same number of days before. */
  change: number | null;
  goal: number | null;
}
/** The full page behind a metric. */
export const PAGES: Partial<Record<MetricId, readonly ["macros" | "weight" | "sleep", string]>> = { weight: ["weight", "Weight history"], calories: ["macros", "All macros"], protein: ["macros", "All macros"], sleep: ["sleep", "Sleep in detail"] };
export const RANGES = [["14", "2 weeks"], ["30", "30 days"], ["84", "12 weeks"]] as const;
export type RangeId = (typeof RANGES)[number][0] | "7";

const nights = new Map<string, number | null>();
function useSleep(days: readonly string[], on: boolean) {
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!on) return;
    let live = true;
    void (async () => {
      const wanted = days.filter(d => !nights.has(d)).reverse();
      for (let i = 0; i < wanted.length && live; i += 14) {
        await Promise.all(wanted.slice(i, i + 14).map(async d => { nights.set(d, await readAppleHealthSleep(d, { passive: true }).catch(() => null)); }));
        if (live) redraw(n => n + 1);
      }
    })();
    return () => { live = false; };
  }, [days, on]);
  return on ? days.map(d => nights.get(d) ?? null) : days.map(() => null);
}

export function useMetrics({ date, history, targetKcal, targetProtein, weight, imperial, healthOn }: TrendsCanvas, range: RangeId) {
  const training = useTrainingOptional();
  const n = Number(range);
  const all = useMemo(() => Array.from({ length: n * 2 }, (_, i) => addDays(date, i - n * 2 + 1)), [date, n]);
  const sleep = useSleep(all, healthOn);
  const liftUnit = training?.data.settings.unit ?? "kg", sessions = training?.data.sessions;
  const metrics = useMemo<Metric[]>(() => {
    const bodyUnit = imperial ? "lb" as const : "kg" as const;
    // A weigh-in holds until the next one.
    const kg = [...weight].sort((a, b) => a.date.localeCompare(b.date));
    let next = 0, held: number | null = null;
    const weights = all.map(d => { while (next < kg.length && kg[next].date <= d) held = kg[next++].kg; return held == null ? null : convert(held, "kg", bodyUnit); });
    const food = (id: NutrientId) => all.map(d => history.get(d)?.[id].sum ?? null);
    const lifted = new Map<string, number>();
    for (const s of liveSessions(sessions ?? [])) if (s.exercises.length) lifted.set(s.date, (lifted.get(s.date) ?? 0) + sessionVolume(s, liftUnit));
    const volume = all.map(d => lifted.get(d) ?? null);
    // Today is still going, so averages stop at yesterday.
    const finished = (values: (number | null)[]) => date === todayKey() ? values.slice(0, -1) : values;
    const average = (values: (number | null)[]) => {
      const now = mean(finished(values.slice(n))), before = mean(values.slice(0, n));
      return { headline: now, change: now != null && before != null ? now - before : null, headlineNote: "average a day" };
    };
    const sum = (values: (number | null)[]) => values.reduce<number>((a, b) => a + (b ?? 0), 0);
    // Drawn from weigh-in to weigh-in, from the value the range opened with.
    const weighed = new Set(kg.map(p => p.date)), measured = weights.map((v, i) => i === n || i === weights.length - 1 || weighed.has(all[i]) ? v : null);
    const partial = date === todayKey();
    const lastWeight = weights[weights.length - 1], firstWeight = weights[n];
    return [
      { id: "weight", name: "Weight", unit: unitLabel(bodyUnit), color: "var(--mike-ink)", kind: "line", values: between(measured.slice(n)), line: measured.slice(n), format: one, goal: null,
        headline: lastWeight, headlineNote: "latest", change: lastWeight != null && firstWeight != null ? lastWeight - firstWeight : null },
      { id: "calories", name: "Calories", unit: "kcal", color: "var(--mike-ink)", kind: "bars", partial, values: food("energy").slice(n), format: whole, goal: targetKcal, ...average(food("energy")) },
      { id: "protein", name: "Protein", unit: "g", color: MACRO.protein, kind: "bars", partial, values: food("protein").slice(n), format: whole, goal: targetProtein, ...average(food("protein")) },
      ...(healthOn ? [{ id: "sleep", name: "Sleep", unit: "", color: MACRO.carbohydrates, kind: "bars", values: sleep.slice(n), format: (v: number) => formatSleepDuration(Math.round(v)), goal: null, ...average(sleep) } satisfies Metric] : []),
      ...(training ? [{ id: "training", name: "Lifted", unit: unitLabel(liftUnit), color: MACRO.totalFat, kind: "bars", values: volume.slice(n), format: whole, goal: null,
        headline: sum(volume.slice(n)), headlineNote: "in total", change: sum(volume.slice(n)) - sum(volume.slice(0, n)) } satisfies Metric] : []),
    ];
  }, [all, n, date, history, targetKcal, targetProtein, weight, imperial, healthOn, sleep.join(), sessions, liftUnit, !training]); // eslint-disable-line react-hooks/exhaustive-deps
  const days = useMemo(() => all.slice(n), [all, n]);
  return { days, metrics };
}

/** A day's value. "≈" marks a weight worked out between two weigh-ins. */
export const read = (metric: Metric, i: number) => {
  const v = metric.values[i];
  return v == null ? null : (metric.line && metric.line[i] == null ? "≈" : "") + metric.format(v);
};
/** "+1.2 kg", "−34 min": a change with its sign and unit. */
export function signed(metric: Metric, value: number): string {
  const size = Math.abs(value), text = metric.id === "sleep" ? `${Math.round(size)} min` : `${metric.format(size)} ${metric.unit}`;
  return (value < 0 ? "−" : "+") + text;
}

/* ---- the next workout ---- */

/** Today's plan day, open to change before it starts: another day, more or fewer sets, or an exercise left out. */
export function useNextWorkout() {
  const { data, setData, show } = useTraining();
  const unit = data.settings.unit, running = data.draft;
  const plan = plans.find(p => p.id === data.planId) ?? plans[3];
  const [picked, setPicked] = useState(plan.days[data.day] ? data.day : 0);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const day = plan.days[picked] ?? plan.days[0];
  const planned = useMemo(() => startHintedDraft(unit, data.sessions, plan, picked), [unit, data.sessions, plan, picked]);
  const source = running ?? planned;
  const lifts = source.lifts.map(l => {
    const rows = running ? l.rows.length : counts[l.slot.id] ?? l.rows.length, hint = l.rows[l.rows.length - 1]?.hint, { min, max } = l.slot.reps;
    return { id: l.slot.id, exerciseId: l.slot.exerciseId, name: exerciseLabel(l.slot.exerciseId), sets: rows, done: l.rows.filter(r => r.done).length,
      reps: min === max ? String(min) : `${min}–${max}`,
      last: hint?.weight ? `${formatAmount(Number(hint.weight))} ${unitLabel(hint.unit)} × ${hint.reps}` : hint?.reps ? `${hint.reps} reps` : null };
  });
  const sets = lifts.reduce((n, l) => n + l.sets, 0), plannedSets = source.lifts.reduce((n, l) => n + l.rows.length, 0);
  const open = () => { haptic("medium"); show("logger"); };
  return {
    running, plan, day, picked, lifts, sets, unit,
    name: running ? running.name : day.name,
    days: plan.days.map((d, i) => [String(i), d.name.replace("Full body ", "Day ")] as const),
    minutes: Math.max(5, Math.round(plan.sessionMinutes * (plannedSets ? sets / plannedSets : 1) / 5) * 5),
    pick: (index: number) => { haptic("selection"); setPicked(index); },
    setCount: (id: string, count: number) => { haptic("selection"); setCounts(old => ({ ...old, [id]: Math.min(10, Math.max(0, count)) })); },
    start: () => {
      if (!running) {
        const next = { ...planned, id: crypto.randomUUID(), start: Date.now(), lifts: planned.lifts.flatMap(l => {
          const want = counts[l.slot.id] ?? l.rows.length, hint = l.rows[l.rows.length - 1]?.hint;
          return want ? [{ ...l, rows: Array.from({ length: want }, (_, i) => l.rows[i] ?? { ...newRow(l.slot.restSeconds), hint }) }] : [];
        }) };
        setData(old => old.draft ? old : { ...old, draft: next, planId: plan.id, day: picked });
      }
      open();
    },
    startEmpty: () => { setData(old => old.draft ? old : { ...old, draft: startDraft(unit) }); open(); },
  };
}
export type NextWorkout = ReturnType<typeof useNextWorkout>;
