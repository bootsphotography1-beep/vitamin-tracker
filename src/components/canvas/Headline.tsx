import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { weekdayNames } from "../../i18n";
import { loadManualWeightLog } from "../../lib/bodyMetrics";
import { isFuture } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { formatAmount, unitLabel } from "../../lib/train/units";
import { loadUnitSystem } from "../nutrition-setup/units";
import { HistoryCard, WeekCard } from "../train/TrainHome";
import { Icon } from "../ui/Icon";
import { bites, dayName, MACRO, one, PAGES, RANGES, read, signed, useMetrics, useNextWorkout, useQuickWeight, useUsualMeals, useWater, whole, type MacroId, type Metric, type MetricId, type RangeId } from "./data";
import { Reveal, Round, Stepper, Swap, TextAction, useScrub } from "./kit";
import { MoreTrends, Options, TrainLinks, useLiftDays, useMealGroups, useOpenFood, useWeek, useWidth } from "./parts";
import type { TodayCanvas, TrendsCanvas } from "./slot";

/** D, "Headline": the type is the chart. Numbers and words are set as large as the phone is wide, in League Gothic, and
 *  they fill: a day's calories rise inside the number, protein runs along its own word, a month of weigh-ins is the
 *  shoreline inside "179.5". Nothing else is drawn, so nothing needs a box. */

const FACE = '"League Gothic"', POINTS = 48;

/** The size at which a line is exactly as wide as the page. Measured off screen, so growing and shrinking never fight it. */
function useFit(width: number) {
  const [, loaded] = useState(false);
  useEffect(() => { void document.fonts?.load(`100px ${FACE}`).then(() => loaded(true), () => undefined); }, []);
  const pen = useMemo(() => typeof document === "undefined" ? null : document.createElement("canvas").getContext?.("2d") ?? null, []);
  return (text: string, max = 256) => {
    if (!pen) return Math.min(max, 120);
    pen.font = `100px ${FACE}`;
    return Math.min(max, Math.floor(width / Math.max(1, pen.measureText(text).width) * 100));
  };
}

/** Values as a skyline of `POINTS` heights, 0 to 1. Always as many, so one shape can melt into the next. */
function skyline(values: readonly number[]): number[] {
  if (!values.length) return Array(POINTS).fill(1);
  return Array.from({ length: POINTS }, (_, i) => {
    const at = i / (POINTS - 1) * (values.length - 1), a = Math.floor(at), b = Math.min(values.length - 1, a + 1);
    return values[a]! + (values[b]! - values[a]!) * (at - a);
  });
}
const FULL = skyline([]);
const under = (heights: readonly number[]) => `polygon(${heights.map((h, i) => `${(i / (POINTS - 1) * 100).toFixed(2)}% ${((1 - h) * 100).toFixed(2)}%`).join(",")},100% 140%,0% 140%)`;

/** Type with ink in it. `rise` fills from the bottom, `run` from the left, `shape` along a skyline. */
function Ink({ text, size, rise, run, shape, color }: { text: string; size: number; rise?: number; run?: number; shape?: readonly number[]; color?: string }) {
  const clip = run != null ? `inset(-20% ${((1 - Math.min(1, run)) * 100).toFixed(2)}% -40% -2%)` : under(shape ?? skyline([Math.min(1, rise ?? 1), Math.min(1, rise ?? 1)]));
  return <span className="hl-ink" data-low={/[gjpqy,]/.test(text) || undefined} style={{ fontSize: size, "--ink": color } as CSSProperties}><span>{text}</span><span aria-hidden="true" style={{ clipPath: clip }}>{text}</span></span>;
}

const MACROS: [MacroId, string][] = [["protein", "protein"], ["carbohydrates", "carbs"], ["totalFat", "fat"]];

export function HeadlineToday(p: TodayCanvas) {
  const [left, setLeft] = useState(false), [open, setOpen] = useState<MacroId | null>(null);
  const [page, width] = useWidth<HTMLDivElement>(), fit = useFit(width);
  const foods = useMemo(() => bites(p.entries, p.getFood), [p.entries, p.getFood]);
  const week = useWeek(p.date, p.getFood, p.targetKcal), meals = useMealGroups(foods), usual = useUsualMeals(p.date, p.entries, p.getFood), edit = useOpenFood();
  const water = useWater(p.date), imperial = loadUnitSystem() === "imperial";
  const weight = useQuickWeight(loadManualWeightLog().reduce<{ date: string; kg: number } | null>((a, b) => !a || b.date > a.date ? b : a, null)?.kg ?? null, imperial);
  const eaten = p.totals.energy.sum ?? 0, rest = p.targetKcal - eaten, shown = whole(left ? Math.abs(rest) : eaten), names = weekdayNames("narrow");
  return <div ref={page} className="cv hl" data-testid="canvas-today">
    <div className="hl-week">{week.map((d, i) => <button key={d.day} type="button" aria-pressed={d.on} disabled={d.later} aria-label={dayName(d.day, "long")} onClick={d.go}><small>{names[(i + 1) % 7]}</small><Ink text={String(d.number)} size={36} rise={d.later ? 0 : d.fill}/></button>)}</div>

    <button type="button" className="hl-hero" aria-label={`${whole(eaten)} kcal eaten of ${whole(p.targetKcal)}. Show ${left ? "eaten" : "left"}`} onClick={() => { haptic("selection"); setLeft(!left); }}>
      <Ink text={shown} size={fit(shown)} rise={left ? Math.abs(rest) / p.targetKcal : eaten / p.targetKcal}/>
      <span className="hl-note"><Swap id={String(left)}>{left ? <><b>kcal {rest < 0 ? "over" : "left"}</b>, {whole(eaten)} eaten</> : <><b>kcal eaten</b>, {whole(Math.abs(rest))} {rest < 0 ? "over" : "left"}</>}</Swap><Icon name="swap" size={16}/></span>
    </button>

    <div className="hl-macros">{MACROS.map(([id, name]) => {
      const macro = p.macros.find(m => m.id === id), goal = macro?.targetGrams, on = open === id;
      const top = foods.filter(f => (f.values?.[id] ?? 0) >= .5).sort((a, b) => b.values![id]! - a.values![id]!).slice(0, 5);
      return <div key={id}>
        <button type="button" className="hl-macro" aria-expanded={on} aria-controls={`hl-${id}`} onClick={() => { haptic("selection"); setOpen(on ? null : id); }}>
          <Ink text={`${macro?.grams ?? "—"} ${goal ? "" : "g "}${name}`} size={60} run={goal ? (macro?.grams ?? 0) / goal : 1} color={MACRO[id]}/>{goal ? <small>of {goal} g</small> : null}</button>
        <Reveal open={on} id={`hl-${id}`}><p className="hl-foods">{top.length ? top.map(f => <button key={f.entry.id} type="button" onClick={() => edit(f)}>{f.name} <b>{whole(f.values![id]!)}</b></button>) : "Nothing logged yet"}</p></Reveal>
      </div>;
    })}</div>

    <div className="hl-meals">{meals.map(meal => {
      const again = isFuture(p.date) ? undefined : usual.list.find(u => u.id === meal.id);
      return <section key={meal.id} data-empty={!meal.list.length || undefined}>
        <header><h2>{meal.name}</h2>{meal.list.length ? <b>{whole(meal.kcal)}</b> : null}<Round icon="plus" label={`Add to ${meal.name}`} onClick={meal.add}/></header>
        {meal.list.length ? <p className="hl-foods">{meal.list.map(f => <button key={f.entry.id} type="button" onClick={() => edit(f)}>{f.name} <b>{whole(f.kcal)}</b></button>)}</p>
          : again ? <p className="hl-again"><button type="button" className="cv-text" onClick={() => usual.repeat(meal.id)}>Same as last time</button><span>{again.foods.map(f => f.name).join(", ")}</span></p> : null}
      </section>;
    })}</div>

    <div className="hl-lines">
      <div><Ink text={`${whole(water.total)} ${water.unit} water`} size={48} run={water.total / water.goal}/><Stepper less="Take back the last glass" more={`Add ${water.amount} ${water.unit}`} canLess={water.entries.length > 0} canMore={!isFuture(p.date)} onStep={by => by > 0 ? water.add() : water.undo()}/></div>
      <div><Ink text={`${weight.shown == null ? "—" : one(weight.shown)} ${weight.unit}`} size={48}/><Stepper less="Lower" more="Higher" onStep={weight.step}/></div>
      <Reveal open={weight.changed}><div className="lg-save"><button type="button" className="cv-text" onClick={weight.cancel}>Cancel</button><button type="button" className="cv-pill" onClick={weight.save}>Save today’s weight</button></div></Reveal>
      <button type="button" onClick={p.openMicros}><Ink text={`${p.score.covered} of ${p.score.total} micros`} size={48} run={p.score.covered / p.score.total}/><Icon name="chevronRight" size={20}/></button>
    </div>
    <div className="cv-meals">{p.supplements}</div>
    <div className="cv-lead">{p.lead}</div>
  </div>;
}

const SAYS: Record<MetricId, string> = { weight: "Weight", calories: "Calories a day", protein: "Protein a day", sleep: "Sleep a night", training: "Lifted in total" };

/** One metric: its number, with its own days inside. The open one is as wide as the page and reads under the finger. */
function Story({ metric, days, range, open, onOpen, fit, canvas }: { metric: Metric; days: string[]; range: string; open: boolean; onOpen: () => void; fit: (text: string, max?: number) => number; canvas: TrendsCanvas }) {
  const [at, setAt] = useState<number | null>(null);
  const shape = useMemo(() => {
    const values = metric.partial ? metric.values.slice(0, -1) : metric.values, known = values.filter((v): v is number => v != null);
    if (!known.length) return skyline([0, 0]);
    const high = Math.max(...known), low = metric.id === "training" ? 0 : Math.min(...known), span = high - low || 1;
    let held = known[0]!;
    // A day with nothing logged holds the line for food and sleep, and is the ground for lifting.
    return skyline(values.map(v => .14 + .8 * (((metric.id === "training" ? v ?? 0 : held = v ?? held)) - low) / span));
  }, [metric]);
  const headline = metric.headline == null ? "—" : metric.format(metric.headline), day = open ? at : null;
  const text = day == null ? headline : read(metric, day) ?? "0", scrub = useScrub({ count: days.length, value: day ?? days.length - 1, onChange: setAt }), page = PAGES[metric.id];
  const number = <Ink text={text} size={open ? fit(headline.length > text.length ? headline : text) : 56} shape={open ? shape : FULL} color={metric.id === "protein" ? MACRO.protein : undefined}/>;
  return <section className="hl-story" data-open={open || undefined}>
    <button type="button" className="hl-story-head" aria-expanded={open} onClick={() => { haptic("selection"); setAt(null); onOpen(); }}>
      <span>{SAYS[metric.id]}{metric.unit ? `, ${metric.unit}` : ""}</span><small><Swap id={day == null ? "sum" : "day"}>{day == null ? metric.change == null ? metric.headlineNote : `${signed(metric, metric.change)} in ${range}` : dayName(days[day]!)}</Swap></small></button>
    {/* One element either way, so the number grows and its days rise inside it. */}
    <div {...open ? scrub : { onClick: () => { haptic("selection"); setAt(null); onOpen(); } }} className="hl-number" aria-hidden={!open || undefined} aria-label={`${metric.name} by day`} aria-valuetext={!open ? undefined : `${dayName(days[day ?? days.length - 1]!, "long")}, ${text} ${metric.unit}`} style={{ "--at": (day ?? 0) / (days.length - 1) } as CSSProperties}>{number}{day == null ? null : <i aria-hidden="true"/>}</div>
    <Reveal open={open}><div className="hl-ends"><small>{dayName(days[0]!)}</small>
      {metric.id === "weight" ? <button type="button" className="cv-text" onClick={e => canvas.logWeight(e.currentTarget)}>Log weight</button> : null}
      {page ? <button type="button" className="cv-text" onClick={e => canvas.open(page[0], e.currentTarget)}>{page[1]}</button> : null}
      <small>{dayName(days[days.length - 1]!)}</small></div></Reveal>
  </section>;
}

export function HeadlineTrends(p: TrendsCanvas) {
  const [range, setRange] = useState<RangeId>("30"), [open, setOpen] = useState<MetricId>("weight");
  const [page, width] = useWidth<HTMLDivElement>(), fit = useFit(width), { days, metrics } = useMetrics(p, range);
  return <div ref={page} className="cv hl" data-testid="canvas-trends">
    <Options label="Range" className="hl-words" options={RANGES} value={range} onChange={setRange}/>
    {metrics.map(m => <Story key={m.id} metric={m} days={days} range={RANGES.find(([id]) => id === range)![1]} open={open === m.id} onOpen={() => setOpen(m.id)} fit={fit} canvas={p}/>)}
    <div className="cv-links">
      <TextAction icon="leaf" onClick={from => p.open("micros", from)}>{p.score.covered} of {p.score.total} micros</TextAction>
      {p.healthOn ? null : <TextAction icon="sleep" onClick={p.connectHealth}>Connect sleep</TextAction>}
    </div>
    <MoreTrends weight={p.weight}/>
  </div>;
}

export function HeadlineTrain() {
  const w = useNextWorkout(), [page, width] = useWidth<HTMLDivElement>(), fit = useFit(width), { days, unit } = useLiftDays(12);
  const weeks = useMemo(() => Array.from({ length: 12 }, (_, i) => days.slice(i * 7, i * 7 + 7).reduce((n, d) => n + d.volume, 0)), [days]);
  const total = weeks.reduce((a, b) => a + b, 0), lifted = formatAmount(Math.round(total)), top = Math.max(1, ...weeks);
  return <div ref={page} className="cv hl" data-testid="canvas-train">
    {w.running ? null : <Options label="Day" className="hl-words" options={w.days} value={String(w.picked)} onChange={id => w.pick(Number(id))}/>}
    <button type="button" className="cv-cta" disabled={!w.sets} onClick={w.start}>{w.running ? "Resume workout" : `Start ${w.sets} sets`}<small>about {w.minutes} min</small></button>
    <div className="hl-bill">{w.lifts.map(l => <section key={l.id} data-off={!l.sets || undefined}>
      <h2><Ink text={l.name} size={fit(l.name, 112)} run={w.running ? l.done / Math.max(1, l.sets) : l.sets ? 1 : 0}/></h2>
      <div><small>{l.sets ? <>{l.reps} reps{l.last ? `, last ${l.last}` : ""}</> : "Left out today"}</small>
        {w.running ? <b>{l.done} of {l.sets}</b> : <Stepper less={`Fewer sets of ${l.name}`} more={`More sets of ${l.name}`} canLess={l.sets > 0} canMore={l.sets < 10} onStep={by => w.setCount(l.id, l.sets + by)}><b aria-live="polite">{l.sets} {l.sets === 1 ? "set" : "sets"}</b></Stepper>}</div>
    </section>)}</div>
    <TrainLinks workout={w}/>
    {total ? <div className="hl-total"><Ink text={lifted} size={fit(lifted)} shape={skyline(weeks.map(v => .1 + .86 * v / top))}/><span className="hl-note"><span><b>{unitLabel(unit)} lifted</b> in 12 weeks</span></span></div> : null}
    <div className="cv-flat"><WeekCard/><HistoryCard/></div>
  </div>;
}
