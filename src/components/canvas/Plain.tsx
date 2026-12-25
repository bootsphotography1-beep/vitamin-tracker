import { useMemo, useState, type CSSProperties } from "react";
import { weekdayNames } from "../../i18n";
import { loadManualWeightLog } from "../../lib/bodyMetrics";
import { isFuture, todayKey } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { loadUnitSystem } from "../nutrition-setup/units";
import { HistoryCard, WeekCard } from "../train/TrainHome";
import { useTrainNav } from "../train/nav";
import { useTraining } from "../train/TrainingContext";
import { evenPoints, StockLine } from "../trends/StockLine";
import { Icon, type IconName } from "../ui/Icon";
import { bites, dayName, MACRO, mean, one, PAGES, RANGES, useMetrics, useNextWorkout, useQuickWeight, useUsualMeals, useWater, whole, type MacroId, type Metric, type MetricId, type RangeId } from "./data";
import { Chips, Reveal, Round, Stepper, Swap, TextAction, useScrub, Val } from "./kit";
import { MoreTrends, useMealGroups, useOpenFood, useWeek } from "./parts";
import type { TodayCanvas, TrendsCanvas } from "./slot";

/** G, "Plain": reading comes first. One big number a screen with its meaning in words beside it, then rows: name on the
 *  left, value on the right. Five text sizes, the app's own typeface, a bar only where there is a goal. Color marks the three macros. */

const MACROS: [MacroId, string][] = [["protein", "Protein"], ["carbohydrates", "Carbs"], ["totalFat", "Fat"]];
const share = (value: number) => ({ "--v": Math.min(1, Math.max(0, value)) }) as CSSProperties;

export function PlainToday(p: TodayCanvas) {
  const foods = useMemo(() => bites(p.entries, p.getFood), [p.entries, p.getFood]);
  const week = useWeek(p.date, p.getFood, p.targetKcal), meals = useMealGroups(foods), usual = useUsualMeals(p.date, p.entries, p.getFood), edit = useOpenFood();
  const water = useWater(p.date), names = weekdayNames("short");
  const weight = useQuickWeight(loadManualWeightLog().reduce<{ date: string; kg: number } | null>((a, b) => !a || b.date > a.date ? b : a, null)?.kg ?? null, loadUnitSystem() === "imperial");
  const eaten = p.totals.energy.sum ?? 0, rest = p.targetKcal - eaten;
  return <div className="cv pl" data-testid="canvas-today">
    <div className="pl-week">{week.map((d, i) => <button key={d.day} type="button" aria-pressed={d.on} disabled={d.later} aria-label={dayName(d.day, "long")} onClick={d.go}><small>{names[(i + 1) % 7]}</small><b>{d.number}</b></button>)}</div>

    <p className="pl-big"><Swap id={p.date}>{whole(Math.abs(rest))}</Swap><span>{rest < 0 ? "calories over" : "calories left"}</span></p>
    <i className="pl-bar pl-bar--big" style={share(eaten / p.targetKcal)} aria-hidden="true"/>
    <p className="pl-note">{whole(eaten)} eaten of {whole(p.targetKcal)}</p>

    <div className="pl-macros">{MACROS.map(([id, name]) => { const m = p.macros.find(x => x.id === id), goal = m?.targetGrams, grams = m?.grams ?? 0;
      return <p key={id}><span>{name}</span><b>{m?.grams == null ? "—" : `${whole(grams)} g`}</b>
        {goal ? <><i className="pl-bar" style={{ ...share(grams / goal), color: MACRO[id] }} aria-hidden="true"/><small>of {whole(goal)} g</small></> : null}</p>; })}</div>

    {meals.map(meal => { const again = isFuture(p.date) ? undefined : usual.list.find(u => u.id === meal.id);
      return <section key={meal.id} className="pl-meal"><header><h2>{meal.name}</h2>{meal.list.length ? <b><Val unit="cal">{whole(meal.kcal)}</Val></b> : null}<Round icon="plus" label={`Add to ${meal.name}`} onClick={meal.add}/></header>
        {meal.list.map(f => <button key={f.entry.id} type="button" className="pl-row" onClick={() => edit(f)}><span>{f.name}</span><b>{whole(f.kcal)}</b></button>)}
        {!meal.list.length && again ? <button type="button" className="pl-row" data-quiet onClick={() => usual.repeat(meal.id)}><span>Same as last time</span><b>{whole(again.kcal)}</b></button> : null}
      </section>; })}

    <section className="pl-meal"><header><h2>Also today</h2></header>
      <div className="pl-row"><span>Water</span><b><Val unit={`of ${whole(water.goal)} ${water.unit}`}>{whole(water.total)}</Val></b>
        <Stepper less="Take back the last glass" more={`Add ${water.amount} ${water.unit}`} canLess={!!water.drinks.length} canMore={!isFuture(p.date)} onStep={by => by > 0 ? water.add() : water.undo()}/></div>
      <div className="pl-row"><span>Weight</span><b><Val unit={weight.unit}>{weight.shown == null ? "—" : one(weight.shown)}</Val></b><Stepper less="Lower" more="Higher" onStep={weight.step}/></div>
      <Reveal open={weight.changed}><div className="pl-save"><button type="button" className="cv-text" onClick={weight.cancel}>Cancel</button><button type="button" className="cv-pill cv-pill--go" onClick={weight.save}>Save weight</button></div></Reveal>
      <button type="button" className="pl-row" onClick={p.openMicros}><span>Vitamins and minerals</span><b><Val unit={`of ${p.score.total}`}>{p.score.covered}</Val></b><Icon name="chevronRight" size={16}/></button>
    </section>
    <div className="cv-meals">{p.supplements}</div>
    <div className="cv-lead">{p.lead}</div>
  </div>;
}

/* ---- Trends ---- */

const unitOf = (m: Metric) => m.unit ? ` ${m.unit}` : "";
/** The change as a sentence, or that there was none worth saying. */
export function story(m: Metric, range: string) {
  const lead = m.id === "weight" ? "" : m.id === "training" ? `in ${range}` : m.id === "sleep" ? "a night on average" : "a day on average";
  if (m.change == null || m.headline == null) return lead || "latest";
  const flat = Math.abs(m.change) < Math.abs(m.headline) * (m.id === "weight" ? .001 : .02), size = m.id === "sleep" ? `${Math.round(Math.abs(m.change))} min` : `${m.format(Math.abs(m.change))}${unitOf(m)}`;
  if (m.id === "weight") return flat ? `Steady for ${range}` : `${m.change < 0 ? "Down" : "Up"} ${size} in ${range}`;
  return flat ? `${lead}, same as before` : `${lead}, ${size} ${m.change < 0 ? "less" : "more"} than before`;
}

/** One chart, one way to read it: slide along it and the number above answers. Weight is a line, the rest is a bar a day, or a bar a week over 12 weeks. */
function Chart({ metric, days, weekly, picked, onPick }: { metric: Metric; days: string[]; weekly: boolean; picked: number | null; onPick: (index: number) => void }) {
  const line = metric.kind === "line", values = metric.values, count = values.length;
  const top = Math.max(...values.map(v => v ?? 0), metric.goal ?? 0, 1), scrub = useScrub({ count, value: picked ?? count - 1, onChange: onPick, slots: !line });
  const known = values.filter((v): v is number => v != null), low = Math.min(...known), high = Math.max(...known);
  const text = (i: number) => `${values[i] == null ? "Nothing" : metric.format(values[i]!) + unitOf(metric)}, ${weekly && !line ? "week of " : ""}${dayName(days[i]!)}`;
  return <div className="pl-chart" data-line={line || undefined}>
    <div className="pl-plot" {...scrub} aria-label={`${metric.name}, by ${weekly && !line ? "week" : "day"}`} aria-valuetext={text(picked ?? count - 1)}>
      {line ? <><StockLine points={evenPoints(values)} color="var(--mike-ink)" drawKey={`${count}`}/>
          {picked == null ? null : <i className="pl-at" style={{ left: `${picked / (count - 1) * 100}%` }}/>}
          {known.length > 1 && high > low ? <><small data-high>{metric.format(high)}</small><small data-low>{metric.format(low)}</small></> : null}</>
        : <><div className="pl-bars" data-picking={picked != null || undefined} style={{ color: metric.id === "protein" ? MACRO.protein : "var(--mike-ink)" }}>{values.map((v, i) => <i key={i} data-on={i === picked || undefined} data-part={metric.partial && i === count - 1 && !weekly || undefined} style={share((v ?? 0) / top)}/>)}</div>
          {metric.goal ? <i className="pl-goal" style={{ bottom: `${metric.goal / top * 100}%` }}><small>Goal {metric.format(metric.goal)}</small></i> : null}</>}
    </div>
    <p className="pl-dates"><small>{dayName(days[0]!)}</small><small>{days[count - 1] === todayKey() || weekly && !line ? "Now" : dayName(days[count - 1]!)}</small></p>
  </div>;
}

/** The same word for energy as on Today. */
export const plainMetrics = (metrics: Metric[]) => metrics.map(m => m.unit === "kcal" ? { ...m, unit: "cal" } : m);
export const metricPage = (id: MetricId) => PAGES[id];

/** Twelve weeks of days is too many bars to read, so each week becomes one: its average, or all of its lifting. */
function byWeek(metric: Metric, days: readonly string[]): readonly [Metric, readonly string[]] {
  const values = Array.from({ length: 12 }, (_, w) => { const own = metric.values.slice(w * 7, w * 7 + 7).filter((_, i) => !(metric.partial && w === 11 && i === 6)); return metric.id === "training" ? own.reduce<number>((a, b) => a + (b ?? 0), 0) : mean(own); });
  return [{ ...metric, values }, days.filter((_, i) => i % 7 === 0)];
}

/** The chart on its own. The line above it says `idle` until a finger is on a day, then that day's reading. */
export function MetricChart({ metric, days, range, idle }: { metric: Metric; days: string[]; range: RangeId; idle: string }) {
  const [picked, setPicked] = useState<number | null>(null), weekly = range === "84" && metric.kind === "bars";
  const [shown, dates] = useMemo(() => weekly ? byWeek(metric, days) : [metric, days] as const, [metric, days, weekly]);
  const at = picked != null && picked < shown.values.length ? picked : null, value = at == null ? null : shown.values[at];
  return <div className="pl-read"><p aria-live="polite" data-hint={at == null || undefined}>{at == null ? idle : <><b>{value == null ? "Nothing" : metric.format(value) + unitOf(metric)}</b> {weekly ? "week of " : ""}{dayName(dates[at]!)}</>}</p>
    <Chart metric={shown} days={[...dates]} weekly={weekly} picked={at} onPick={setPicked}/></div>;
}

export function PlainTrends(p: TrendsCanvas) {
  const [range, setRange] = useState<RangeId>("30"), [id, setId] = useState<MetricId>("weight"), [picked, setPicked] = useState<number | null>(null);
  const { days, metrics: raw } = useMetrics(p, range);
  const metrics = useMemo(() => plainMetrics(raw), [raw]), metric = metrics.find(m => m.id === id) ?? metrics[0]!, page = PAGES[metric.id];
  const long = range === "84", span = RANGES.find(([r]) => r === range)![1], weekly = long && metric.kind === "bars";
  const [shown, dates] = useMemo(() => weekly ? byWeek(metric, days) : [metric, days] as const, [metric, days, weekly]);
  const value = picked == null ? metric.headline : shown.values[picked] ?? null;
  return <div className="cv pl" data-testid="canvas-trends">
    <Chips label="Range" options={RANGES} value={range} onChange={r => { haptic("selection"); setPicked(null); setRange(r); }}/>
    <h2 className="pl-name"><Swap id={metric.id}>{metric.name}</Swap></h2>
    <p className="pl-big">{value == null ? <span>{metric.id === "training" && picked != null ? "Rest day" : "Nothing logged"}</span> : <><Swap id={metric.id + range}>{metric.format(value)}</Swap><span>{metric.unit}</span></>}</p>
    <p className="pl-note" aria-live="polite">{picked == null ? story(metric, span) : <>{weekly ? "Week of " : ""}{dayName(dates[picked]!)}</>}</p>
    <Chart metric={shown} days={[...dates]} weekly={weekly} picked={picked} onPick={setPicked}/>
    <div className="pl-links">
      {metric.id === "weight" ? <TextAction icon="plus" onClick={p.logWeight}>Log weight</TextAction> : null}
      {page ? <TextAction icon="trends" onClick={from => p.open(page[0], from)}>{page[1]}</TextAction> : null}
    </div>
    <div className="pl-list" role="radiogroup" aria-label="Show in the chart">{metrics.map(m => <button key={m.id} type="button" role="radio" aria-checked={m.id === metric.id} className="pl-row" onClick={() => { haptic("selection"); setPicked(null); setId(m.id); }}>
      <span>{m.name}<small>{m.id === "weight" ? "Latest" : m.id === "training" ? `In ${span}` : m.id === "sleep" ? "Average night" : "Average day"}</small></span><b><Val unit={m.unit}>{m.headline == null ? "—" : m.format(m.headline)}</Val></b></button>)}</div>
    <div className="pl-list">
      <button type="button" className="pl-row" onClick={e => p.open("micros", e.currentTarget)}><span>Vitamins and minerals<small>Today</small></span><b><Val unit={`of ${p.score.total}`}>{p.score.covered}</Val></b><Icon name="chevronRight" size={16}/></button>
      {p.healthOn ? null : <button type="button" className="pl-row" onClick={p.connectHealth}><span>Connect sleep<small>From Apple Health</small></span><Icon name="chevronRight" size={16}/></button>}
    </div>
    <MoreTrends weight={p.weight}/>
  </div>;
}

/* ---- Train ---- */

export function PlainTrain() {
  const w = useNextWorkout(), { show } = useTraining(), { push } = useTrainNav(), [open, setOpen] = useState<string | null>(null);
  const count = w.lifts.filter(l => l.sets).length;
  const more: [IconName, string, () => void][] = [
    ...(w.running ? [] : [["plus", "Start an empty workout", w.startEmpty] as [IconName, string, () => void]]),
    ["edit", "Type a workout", () => { haptic("light"); show("workoutEntry"); }],
    ["library", "Plans", () => { haptic("selection"); push({ name: "plans" }); }],
    ["history", "Past workouts", () => { haptic("selection"); push({ name: "history" }); }],
  ];
  return <div className="cv pl" data-testid="canvas-train">
    {w.running ? null : <Chips label="Day" options={w.days} value={String(w.picked)} onChange={id => { setOpen(null); w.pick(Number(id)); }}/>}
    <p className="pl-big"><Swap id={String(w.minutes)}>{w.minutes}</Swap><span>minutes</span></p>
    <p className="pl-note">{count} {count === 1 ? "exercise" : "exercises"}, {w.sets} {w.sets === 1 ? "set" : "sets"}</p>
    <button type="button" className="cv-cta" disabled={!w.sets} onClick={w.start}>{w.running ? "Resume workout" : "Start workout"}</button>
    <div className="pl-list">{w.lifts.map(l => { const on = open === l.id && !w.running;
      return <div key={l.id}>
        <button type="button" className="pl-row" data-quiet={!l.sets || undefined} disabled={!!w.running} aria-expanded={on} aria-controls={`pl-${l.id}`} onClick={() => { haptic("selection"); setOpen(on ? null : l.id); }}>
          <span>{l.name}<small>{w.running ? `${l.done} of ${l.sets} sets done` : l.sets ? `${l.sets} ${l.sets === 1 ? "set" : "sets"} of ${l.reps} reps` : "Skipped today"}</small></span>{w.running ? null : <Icon name="chevronDown" size={16}/>}</button>
        <Reveal open={on} id={`pl-${l.id}`}><div className="pl-edit">
          <span>{l.last ? <>Last time<b>{l.last}</b></> : <>Last time<b>Not done yet</b></>}</span>
          <Stepper less={`Fewer sets of ${l.name}`} more={`More sets of ${l.name}`} canLess={l.sets > 0} canMore={l.sets < 10} onStep={by => w.setCount(l.id, l.sets + by)}><b aria-live="polite">{l.sets} {l.sets === 1 ? "set" : "sets"}</b></Stepper>
        </div></Reveal>
      </div>; })}</div>
    <section className="pl-meal"><header><h2>Other ways to train</h2></header>
      {more.map(([icon, name, go]) => <button key={name} type="button" className="pl-row" onClick={go}><Icon name={icon} size={20}/><span>{name}</span><Icon name="chevronRight" size={16}/></button>)}</section>
    <div className="cv-flat"><WeekCard/><HistoryCard/></div>
  </div>;
}
