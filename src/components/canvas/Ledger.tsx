import { useMemo, useState } from "react";
import { weekdayNames } from "../../i18n";
import { loadManualWeightLog } from "../../lib/bodyMetrics";
import { isFuture } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { computeTotals } from "../../lib/nutrition";
import { liveSessions } from "../../lib/train/stats";
import { useAppState } from "../../state/AppStateContext";
import { weekDays } from "../DateNav";
import { loadUnitSystem } from "../nutrition-setup/units";
import { HistoryCard, WeekCard } from "../train/TrainHome";
import { useTrainNav } from "../train/nav";
import { useTraining } from "../train/TrainingContext";
import { StockLine, evenPoints } from "../trends/StockLine";
import { Icon } from "../ui/Icon";
import { bites, dayName, MACRO, one, PAGES, RANGES, signed, useMetrics, useNextWorkout, useQuickWeight, useWater, whole, type FoodMetric, type Metric, type MetricId, type RangeId } from "./data";
import { Chips, Reveal, Stepper, Swap, TextAction, Val } from "./kit";
import type { TodayCanvas, TrendsCanvas } from "./slot";

/** A, "Ledger": no boxes at all. One huge number, then rows: a quiet label on the left, a bright value and its control on the
 *  right, a hairline between. Rows open in place instead of leading to another card. */

const TICKS = 56;

/** The week, straight on the canvas: each day shows how full it was. */
function Week({ date, getFood, target }: { date: string; getFood: TodayCanvas["getFood"]; target: number }) {
  const { state, dispatch } = useAppState();
  const days = useMemo(() => weekDays(date), [date]);
  const fills = useMemo(() => days.map(d => Math.min(1, (computeTotals(state.diary.filter(e => e.date === d), getFood).kcal ?? 0) / target)), [days, state.diary, getFood, target]);
  const narrow = weekdayNames("narrow");
  return <div className="lg-week">{days.map((d, i) => <button key={d} type="button" aria-pressed={d === date} aria-label={dayName(d, "long")} disabled={isFuture(d)}
    onClick={() => { haptic("selection"); dispatch({ type: "setDate", date: d }); }}>
    <small>{narrow[(i + 1) % 7]}</small><b>{Number(d.slice(8))}</b><i style={{ "--fill": fills[i] } as React.CSSProperties}/>
  </button>)}</div>;
}

const FOODS: { id: FoodMetric; name: string }[] = [{ id: "protein", name: "Protein" }, { id: "carbohydrates", name: "Carbs" }, { id: "totalFat", name: "Fat" }];

export function LedgerToday(p: TodayCanvas) {
  const { dispatch } = useAppState();
  const [left, setLeft] = useState(false);
  const [open, setOpen] = useState<FoodMetric | null>(null);
  const foods = useMemo(() => bites(p.entries, p.getFood), [p.entries, p.getFood]);
  const eaten = p.totals.energy.sum ?? 0, target = p.targetKcal, rest = target - eaten;
  const water = useWater(p.date);
  const imperial = loadUnitSystem() === "imperial";
  const weight = useQuickWeight(loadManualWeightLog().reduce<{ date: string; kg: number } | null>((a, b) => !a || b.date > a.date ? b : a, null)?.kg ?? null, imperial);
  const filled = Math.min(TICKS, Math.round(eaten / target * TICKS));
  return <div className="cv lg" data-testid="canvas-today">
    <Week date={p.date} getFood={p.getFood} target={target}/>
    <button type="button" className="lg-hero" aria-label={`${whole(eaten)} kcal eaten of ${whole(target)}. Show ${left ? "eaten" : "left"}`} onClick={() => { haptic("selection"); setLeft(!left); }}>
      <Swap id={String(left)}><Val unit="kcal">{whole(left ? Math.abs(rest) : eaten)}</Val></Swap>
      <span className="lg-hero-note"><Swap id={String(left)}>{left ? <><b>{rest < 0 ? "over" : "left"}</b> · {whole(eaten)} eaten</> : <><b>eaten</b> · {whole(Math.abs(rest))} {rest < 0 ? "over" : "left"}</>}</Swap><Icon name="swap" size={16}/></span>
    </button>
    <div className="lg-ruler" aria-hidden="true">
      {Array.from({ length: TICKS + 1 }, (_, i) => <i key={i} data-on={i <= filled || undefined} data-now={i === filled || undefined} data-long={i % 14 === 0 || undefined}/>)}
      <small>0</small><small>{whole(target / 2)}</small><small>{whole(target)}</small>
    </div>

    <div className="cv-rows">
      {FOODS.map(({ id, name }) => {
        const macro = p.macros.find(m => m.id === id), on = open === id, top = foods.map(f => ({ ...f, grams: f.values?.[id as "protein"] ?? 0 })).filter(f => f.grams >= .5).sort((a, b) => b.grams - a.grams).slice(0, 4);
        return <div key={id} className="cv-row-wrap">
          <button type="button" className="cv-row" aria-expanded={on} aria-controls={`lg-${id}`} onClick={() => { haptic("selection"); setOpen(on ? null : id); }}>
            <span><i className="cv-dot" style={{ background: MACRO[id as "protein"] }}/>{name}</span>
            <b><Val unit={macro?.targetGrams ? `of ${macro.targetGrams} g` : "g"}>{macro?.valueText ?? "—"}</Val></b><Icon name="chevronDown" size={16}/>
          </button>
          <Reveal open={on} id={`lg-${id}`}>
            <div className="lg-sources">{top.length ? top.map(f => <button key={f.entry.id} type="button" onClick={() => dispatch({ type: "openPortion", target: { foodId: f.entry.foodId, meal: f.entry.meal, entryId: f.entry.id } })}>
              <span>{f.name}</span><i style={{ "--fill": f.grams / top[0].grams, background: MACRO[id as "protein"] } as React.CSSProperties}/><b>{whole(f.grams)} g</b>
            </button>) : <p>Nothing logged yet</p>}</div>
          </Reveal>
        </div>;
      })}
      <div className="cv-row">
        <span>Water</span><b><Val unit={`of ${whole(water.goal)} ${water.unit}`}>{whole(water.total)}</Val></b>
        <Stepper less="Take back the last glass" more={`Add ${water.amount} ${water.unit}`} canLess={water.entries.length > 0} canMore={!isFuture(p.date)} onStep={by => by > 0 ? water.add() : water.undo()}/>
      </div>
      <div className="cv-row-wrap">
        <div className="cv-row">
          <span>Weight</span><b><Val unit={weight.unit}>{weight.shown == null ? "—" : one(weight.shown)}</Val></b>
          <Stepper less="Lower" more="Higher" onStep={weight.step}/>
        </div>
        <Reveal open={weight.changed}><div className="lg-save"><button type="button" className="cv-text" onClick={weight.cancel}>Cancel</button><button type="button" className="cv-pill" onClick={weight.save}>Save today’s weight</button></div></Reveal>
      </div>
      <button type="button" className="cv-row" onClick={p.openMicros}>
        <span>Vitamins and minerals</span><b><Val unit={`of ${p.score.total}`}>{p.score.covered}</Val></b><Icon name="chevronRight" size={16}/>
      </button>
    </div>

    <div className="cv-lead">{p.lead}</div>
    <div className="cv-meals">{p.meals}</div>
  </div>;
}

function MetricRow({ metric, days, open, onToggle, canvas }: { metric: Metric; days: string[]; open: boolean; onToggle: () => void; canvas: TrendsCanvas }) {
  // A day that is still going would read as a drop.
  const settled = metric.values.map((v, i) => metric.partial && i === days.length - 1 ? null : v);
  const points = evenPoints(metric.line ?? settled);
  const known = (metric.line ?? settled).flatMap((v, i) => v == null ? [] : [i]);
  const [picked, setPicked] = useState<number | null>(null);
  const at = picked != null && known[picked] != null ? known[picked] : null, page = PAGES[metric.id];
  return <div className="cv-row-wrap">
    <button type="button" className="cv-row lg-metric" aria-expanded={open} aria-controls={`lg-m-${metric.id}`} onClick={() => { haptic("selection"); setPicked(null); onToggle(); }}>
      <span>{metric.name}<small>{metric.change == null ? metric.headlineNote : signed(metric, metric.change)}</small></span>
      <span className="lg-spark" data-off={open || undefined} aria-hidden="true"><StockLine points={points} color={metric.color}/></span>
      <b><Val unit={metric.unit}>{metric.headline == null ? "—" : metric.format(metric.headline)}</Val></b><Icon name="chevronDown" size={16}/>
    </button>
    <Reveal open={open} id={`lg-m-${metric.id}`}><div className="lg-chart">
      <p>{at == null ? <>Slide along the line to read a day</> : <><b>{metric.format(metric.values[at]!)} {metric.unit}</b> · {dayName(days[at])}</>}</p>
      <div className="lg-plot"><StockLine points={points} color={metric.color} label={`${metric.name} over ${days.length} days`} picked={picked} onPick={setPicked} drawKey={`${metric.id}${days.length}${open}`}/></div>
      <div className="lg-chart-links">
        {metric.id === "weight" ? <TextAction icon="plus" onClick={canvas.logWeight}>Log weight</TextAction> : null}
        {page ? <TextAction icon="trends" onClick={from => canvas.open(page[0], from)}>{page[1]}</TextAction> : null}
      </div>
    </div></Reveal>
  </div>;
}

export function LedgerTrends(p: TrendsCanvas) {
  const [range, setRange] = useState<RangeId>("30"), [choosing, setChoosing] = useState(false), [open, setOpen] = useState<MetricId | null>("weight");
  const { days, metrics } = useMetrics(p, range);
  const get = (id: MetricId) => metrics.find(m => m.id === id), weight = get("weight"), kcal = get("calories"), protein = get("protein");
  return <div className="cv lg" data-testid="canvas-trends">
    <button type="button" className="lg-range" aria-expanded={choosing} aria-controls="lg-ranges" onClick={() => { haptic("selection"); setChoosing(!choosing); }}>Last {RANGES.find(([id]) => id === range)![1]}<Icon name="chevronDown" size={16}/></button>
    <Reveal open={choosing} id="lg-ranges"><Chips label="Range" options={RANGES} value={range} onChange={id => { setRange(id); setChoosing(false); }}/></Reveal>
    <p className="lg-say">
      You eat <b>{kcal?.headline == null ? "—" : whole(kcal.headline)} kcal</b> and <b>{protein?.headline == null ? "—" : whole(protein.headline)} g</b> of protein on an average day.
      {weight?.change != null ? <> Your weight is {Math.abs(weight.change) < .05 ? <b>steady</b> : <><b>{weight.change < 0 ? "down" : "up"} {one(Math.abs(weight.change))} {weight.unit}</b></>}.</> : null}
    </p>
    <div className="cv-rows">
      {metrics.map(m => <MetricRow key={m.id} metric={m} days={days} open={open === m.id} onToggle={() => setOpen(open === m.id ? null : m.id)} canvas={p}/>)}
      <button type="button" className="cv-row" onClick={e => p.open("micros", e.currentTarget)}>
        <span>Vitamins and minerals<small>today</small></span><b><Val unit={`of ${p.score.total}`}>{p.score.covered}</Val></b><Icon name="chevronRight" size={16}/>
      </button>
      {p.healthOn ? null : <button type="button" className="cv-row" onClick={p.connectHealth}><span>Sleep<small>from Apple Health</small></span><b>Connect</b><Icon name="chevronRight" size={16}/></button>}
    </div>
  </div>;
}

export function LedgerTrain() {
  const w = useNextWorkout(), { show, data, health } = useTraining(), { push } = useTrainNav();
  const last = liveSessions(health?.sessions ?? data.sessions).length;
  return <div className="cv lg" data-testid="canvas-train">
    {w.running ? null : <Chips label="Day" options={w.days} value={String(w.picked)} onChange={id => w.pick(Number(id))}/>}
    <div className="lg-hero lg-hero--name">
      <Val unit={w.sets === 1 ? "set" : "sets"}>{w.sets}</Val>
      <span className="lg-hero-note"><span><Swap id={w.name}><b>{w.name.replace("Full body ", "Day ")}</b></Swap> · about {w.minutes} min · {w.plan.name}</span></span>
    </div>
    <button type="button" className="cv-cta" disabled={!w.sets} onClick={w.start}>{w.running ? "Resume workout" : "Start workout"}</button>
    <div className="cv-rows">
      {w.lifts.map(l => <div key={l.id} className="cv-row lg-lift" data-off={!l.sets || undefined}>
        <span>{l.name}<small>{l.sets ? <>{l.reps} reps{l.last ? <> · last {l.last}</> : null}</> : "Left out today"}</small></span>
        {w.running ? <b><Val unit={`of ${l.sets}`}>{l.done}</Val></b>
          : <Stepper less={`Fewer sets of ${l.name}`} more={`More sets of ${l.name}`} canLess={l.sets > 0} canMore={l.sets < 10} onStep={by => w.setCount(l.id, l.sets + by)}><b className="lg-count" aria-live="polite">{l.sets}</b></Stepper>}
      </div>)}
    </div>
    <div className="lg-actions">
      {w.running ? null : <TextAction icon="plus" onClick={w.startEmpty}>Empty</TextAction>}
      <TextAction icon="edit" onClick={() => { haptic("light"); show("workoutEntry"); }}>Type it</TextAction>
      <TextAction icon="library" onClick={() => { haptic("selection"); push({ name: "plans" }); }}>Plans</TextAction>
      <TextAction icon="history" onClick={() => { haptic("selection"); push({ name: "history" }); }}>{last ? `${last} past` : "Past"}</TextAction>
    </div>
    <div className="cv-flat"><WeekCard/><HistoryCard/></div>
  </div>;
}
