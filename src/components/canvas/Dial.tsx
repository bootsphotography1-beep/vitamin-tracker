import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { isFuture } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { countedSets, liveSessions, weekStart, weekStats } from "../../lib/train/stats";
import { formatAmount, unitLabel } from "../../lib/train/units";
import { useAppState } from "../../state/AppStateContext";
import { HistoryCard, WeekCard } from "../train/TrainHome";
import { useTrainNav } from "../train/nav";
import { useTraining } from "../train/TrainingContext";
import { FoodTile } from "../v7/FoodTile";
import { Icon } from "../ui/Icon";
import { bites, clock, dayName, MACRO, PAGES, read, signed, useMetrics, useNextWorkout, useWater, whole, type FoodMetric, type MetricId } from "./data";
import { Chips, Stepper, Swap, TextAction, useDial, Val } from "./kit";
import type { TodayCanvas, TrendsCanvas } from "./slot";

/** B, "Instrument": one dial per screen. Its ticks are the real data (kcal eaten, days, sets) and turn under a fixed lens;
 *  everything inside the arc describes the tick under the lens. Below it, readouts split by hairlines. */

export interface Tick { /** 0 to 1 of the longest tick. */ size: number; color: string; quiet?: boolean; gap?: boolean }

const R = 214, LONG = 40;

function DialFace({ ticks, value, onChange, degrees: most, label, text, children }: { ticks: readonly Tick[]; value: number; onChange: (index: number) => void; degrees: number; label: string; text: string; children: ReactNode }) {
  // A long list closes up, so both ends never meet round the back. Faint ticks run on past each end.
  const degrees = Math.min(most, 236 / ticks.length), spare = Math.floor((358 / degrees - ticks.length) / 2), pad = Math.min(spare, Math.ceil(66 / degrees));
  const dial = useDial({ count: ticks.length, value, onChange, step: Math.PI * R / 180 * degrees });
  return <div className="dl-stage">
    <div {...dial} className="dl-dial" aria-label={label} aria-valuetext={text} style={{ "--deg": `${degrees}deg` } as CSSProperties}>
      <div className="dl-fade" aria-hidden="true"><div className="dl-turn">
        <svg viewBox={`${-R} ${-R} ${R * 2} ${R * 2}`} width={R * 2} height={R * 2}>
          {Array.from({ length: pad * 2 }, (_, i) => { const n = i < pad ? -1 - i : ticks.length + i - pad; return <line key={`p${n}`} x1="0" x2="0" y1={-R + 4 + LONG} y2={-R + LONG} transform={`rotate(${n * degrees})`} stroke="var(--cv-tick)" data-quiet/>; })}
          {ticks.map((tick, i) => {
          const length = 10 + tick.size * (LONG - 10);
          return <line key={i} x1="0" x2="0" y1={-R + 4 + LONG} y2={-R + 4 + LONG - length} transform={`rotate(${i * degrees})`} stroke={tick.color} data-quiet={tick.quiet || undefined}/>;
        })}</svg>
      </div></div>
      <span className="dl-lens" aria-hidden="true"/>
    </div>
    <div className="dl-read">{children}</div>
  </div>;
}

function Status({ tone, children }: { tone: "good" | "watch" | "plain"; children: ReactNode }) { return <span className="dl-status" data-tone={tone}>{children}</span>; }
function Readout({ label, value, unit, children, onClick }: { label: string; value: ReactNode; unit?: string; children?: ReactNode; onClick?: (from: HTMLButtonElement) => void }) {
  const body = <><small>{label}</small><b><Val unit={unit}>{value}</Val></b></>;
  return <div className="dl-readout">{onClick ? <button type="button" onClick={e => onClick(e.currentTarget)}>{body}</button> : body}<div className="dl-readout-foot">{children}</div></div>;
}

const TODAY = [["energy", "Calories"], ["protein", "Protein"], ["carbohydrates", "Carbs"], ["totalFat", "Fat"]] as const;
const GOAL_TICKS = 64;

export function DialToday(p: TodayCanvas) {
  const { dispatch } = useAppState();
  const [metric, setMetric] = useState<FoodMetric>("energy"), [turned, setTurned] = useState<number | null>(null);
  const water = useWater(p.date);
  const foods = useMemo(() => bites(p.entries, p.getFood), [p.entries, p.getFood]);
  const energy = metric === "energy", unit = energy ? "kcal" : "g", name = TODAY.find(([id]) => id === metric)![1];
  const goal = energy ? p.targetKcal : p.macros.find(m => m.id === metric)?.targetGrams ?? null;
  const { ticks, owner, total, per, now } = useMemo(() => {
    const amounts = foods.map(f => f.values?.[metric] ?? 0), total = amounts.reduce((a, b) => a + b, 0);
    const per = Math.max(goal ?? 0, total, 1) / GOAL_TICKS, now = Math.min(GOAL_TICKS, Math.round(total / per));
    // Each eaten tick belongs to the food that filled it.
    const owner: (number | null)[] = [], ticks: Tick[] = [];
    for (let i = 0; i <= GOAL_TICKS; i++) {
      let run = 0;
      const amount = Math.min(total - 1e-6, (i || .5) * per), own = i <= now && total ? amounts.findIndex(a => (run += a) > amount) : -1;
      owner.push(own < 0 ? null : own);
      ticks.push(own < 0 ? { size: i % 8 ? 0 : .3, color: "var(--cv-tick)", quiet: true } : { size: 1, color: MACRO[energy ? foods[own].main : metric as "protein"] });
    }
    return { ticks, owner, total, per, now };
  }, [foods, metric, goal, energy]);
  const at = Math.min(turned ?? now, GOAL_TICKS), own = owner[at], food = own == null ? null : foods[own], resting = at === now;
  const amount = resting ? total : at * per, rest = goal == null ? null : goal - Math.min(amount, total);
  const low = p.score.lowLabels[0];
  return <div className="cv dl" data-testid="canvas-today">
    <Chips label="Dial shows" options={TODAY} value={metric} onChange={id => { setMetric(id); setTurned(null); }}/>
    <DialFace ticks={ticks} value={at} onChange={setTurned} degrees={2.7} label={name} text={`${whole(amount)} ${unit}${food ? `, ${food.name}` : ""}`}>
      <p className="dl-over"><Swap id={resting ? "now" : "then"}>{resting ? "Eaten so far" : at < now ? <>By {food ? <b>{clock(food.hour)}</b> : "then"}</> : "Still to go"}</Swap></p>
      <p className="dl-big"><Val unit={unit}>{whole(at > now ? amount - total : amount)}</Val></p>
      {food ? <button type="button" className="dl-pill" onClick={() => { haptic("light"); dispatch({ type: "openPortion", target: { foodId: food.entry.foodId, meal: food.entry.meal, entryId: food.entry.id } }); }}>
        <FoodTile id={food.entry.foodId} name={food.entry.name} size={26} radius={13}/><b>{food.name}</b><span>{whole(food.values?.[metric] ?? 0)} {unit}</span></button>
        : <button type="button" className="dl-pill" onClick={() => { haptic("light"); dispatch({ type: "openSearch" }); }}><Icon name="plus" size={16}/><b>Add food</b></button>}
      <p className="dl-pair"><span>{rest == null ? "No goal set" : rest < 0 ? "Over by" : "Left"} {rest == null ? null : <b>{whole(Math.abs(rest))} {unit}</b>}</span>{goal == null ? null : <span>Goal <b>{whole(goal)} {unit}</b></span>}</p>
    </DialFace>
    <div className="dl-grid">
      <Readout label="Water" value={whole(water.total)} unit={`of ${whole(water.goal)} ${water.unit}`}>
        <Stepper less="Take back the last glass" more={`Add ${water.amount} ${water.unit}`} canLess={water.entries.length > 0} canMore={!isFuture(p.date)} onStep={by => by > 0 ? water.add() : water.undo()}><span className="dl-by">{water.amount} {water.unit}</span></Stepper>
      </Readout>
      <Readout label="Vitamins and minerals" value={p.score.covered} unit={`of ${p.score.total}`} onClick={p.openMicros}>
        {low ? <Status tone="watch">{low} is low</Status> : p.hasEntries ? <Status tone="good">All covered</Status> : null}
      </Readout>
    </div>
    <div className="cv-lead">{p.lead}</div>
    <div className="cv-meals">{p.meals}</div>
  </div>;
}

export function DialTrends(p: TrendsCanvas) {
  const { days, metrics } = useMetrics(p, "84");
  const [id, setId] = useState<MetricId>("weight"), [at, setAt] = useState(days.length - 1);
  const metric = metrics.find(m => m.id === id) ?? metrics[0], value = metric.values[at], page = PAGES[metric.id];
  const ticks = useMemo<Tick[]>(() => {
    const known = metric.values.filter((v): v is number => v != null), high = Math.max(...known), low = metric.kind === "line" ? Math.min(...known) : 0;
    return metric.values.map(v => v == null ? { size: 0, color: "var(--cv-tick)", quiet: true } : { size: high === low ? .6 : .12 + (v - low) / (high - low) * .88, color: metric.color });
  }, [metric]);
  // The four weeks up to the day under the lens, against the four before them.
  const back = at >= 28 ? metric.values[at - 28] : null;
  const move = metric.id === "weight" ? value != null && back != null ? value - back : null : null;
  const against = metric.goal != null && value != null ? value / metric.goal : null;
  return <div className="cv dl" data-testid="canvas-trends">
    <Chips label="Dial shows" options={metrics.map(m => [m.id, m.name] as const)} value={metric.id} onChange={setId}/>
    <DialFace ticks={ticks} value={at} onChange={setAt} degrees={2.8} label={`${metric.name} by day`} text={`${dayName(days[at], "long")}, ${value == null ? "nothing recorded" : `${metric.format(value)} ${metric.unit}`}`}>
      <p className="dl-over"><b>{dayName(days[at])}</b></p>
      <p className="dl-big">{value == null ? <span className="dl-none">Nothing</span> : <Val unit={metric.unit}>{read(metric, at)}</Val>}</p>
      {metric.id === "weight" ? <button type="button" className="dl-pill" onClick={e => p.logWeight(e.currentTarget)}><Icon name="plus" size={16}/><b>Log weight</b></button>
        : page ? <button type="button" className="dl-pill" onClick={e => p.open(page[0], e.currentTarget)}><b>{page[1]}</b><Icon name="chevronRight" size={16}/></button> : null}
      <p className="dl-pair">{move != null ? <span>In 4 weeks <b>{signed(metric, move)}</b></span> : against != null ? <span>Of your goal <b>{Math.round(against * 100)}%</b></span> : <span>{metric.id === "training" ? "12 weeks" : "Average"} <b>{metric.headline == null ? "—" : metric.format(metric.headline)} {metric.unit}</b></span>}
        {at < days.length - 1 ? <button type="button" className="cv-text" onClick={() => { haptic("selection"); setAt(days.length - 1); }}>Back to today</button> : metric.id === "weight" || against == null ? null : <span>Average <b>{metric.headline == null ? "—" : metric.format(metric.headline)}</b></span>}</p>
    </DialFace>
    <div className="dl-grid">
      {metrics.filter(m => m.id !== metric.id).map(m => {
        const v = m.values[at], good = m.goal != null && v != null ? v / m.goal : null;
        return <Readout key={m.id} label={m.name} value={read(m, at) ?? "—"} unit={v == null ? undefined : m.unit} onClick={() => { haptic("selection"); setId(m.id); }}>
          {good != null && m.partial && at === days.length - 1 ? <Status tone="plain">{Math.round(good * 100)}% of goal</Status> : good != null ? <Status tone={good >= .9 && good <= 1.1 ? "good" : "watch"}>{good > 1.1 ? "Over goal" : good >= .9 ? "On goal" : "Under goal"}</Status> : m.change != null ? <Status tone="plain">{signed(m, m.change)} in 12 wk</Status> : null}
        </Readout>;
      })}
      <Readout label="Vitamins and minerals" value={p.score.covered} unit={`of ${p.score.total}`} onClick={from => p.open("micros", from)}>
        {p.score.lowLabels[0] ? <Status tone="watch">{p.score.lowLabels[0]} is low</Status> : null}
      </Readout>
      {p.healthOn ? null : <Readout label="Sleep" value="—"><button type="button" className="cv-text" onClick={p.connectHealth}>Connect Apple Health</button></Readout>}
    </div>
  </div>;
}

export function DialTrain() {
  const w = useNextWorkout(), { data, today, show } = useTraining(), { push } = useTrainNav();
  const [at, setAt] = useState(0);
  // One tick per set. The first set of an exercise stands taller, so the exercises read as groups.
  const slots = useMemo(() => w.lifts.flatMap((l, lift) => Array.from({ length: Math.max(1, l.sets) }, (_, set) => ({ lift, set, off: !l.sets, done: set < l.done }))), [w.lifts]);
  const shown = Math.min(at, slots.length - 1), slot = slots[shown], lift = w.lifts[slot?.lift ?? 0];
  const ticks: Tick[] = slots.map(s => ({ size: s.off ? 0 : s.set ? .55 : 1, color: s.off ? "var(--cv-tick)" : s.done ? "var(--mike-protein)" : s.lift === slot?.lift ? "var(--mike-ink)" : "var(--mike-ink-3)", quiet: s.off }));
  const week = useMemo(() => weekStats(data.sessions, weekStart(today), data.settings.unit), [data.sessions, today, data.settings.unit]);
  const lastTime = useMemo(() => liveSessions(data.sessions).filter(s => s.exercises.some(e => e.exerciseId === lift?.exerciseId)).sort((a, b) => b.date.localeCompare(a.date))[0], [data.sessions, lift?.exerciseId]);
  const lastSets = lastTime ? countedSets(lastTime.exercises.find(e => e.exerciseId === lift!.exerciseId)!.sets).length : 0;
  if (!lift || !slot) return null;
  return <div className="cv dl" data-testid="canvas-train">
    {w.running ? null : <Chips label="Day" options={w.days} value={String(w.picked)} onChange={id => { w.pick(Number(id)); setAt(0); }}/>}
    <DialFace ticks={ticks} value={shown} onChange={setAt} degrees={6} label="Sets in this workout" text={`${lift.name}, set ${slot.set + 1} of ${lift.sets}`}>
      <p className="dl-over">{lift.sets ? <>Set <b>{slot.set + 1}</b> of {lift.sets}</> : "Left out today"}</p>
      <p className="dl-big dl-big--name"><Swap id={lift.id}>{lift.name}</Swap></p>
      <p className="dl-pair"><span>Aim <b>{lift.reps} reps</b></span>{lift.last ? <span>Last <b>{lift.last}</b></span> : <span><b>First time</b></span>}</p>
      {w.running ? null : <Stepper less={`Fewer sets of ${lift.name}`} more={`More sets of ${lift.name}`} canLess={lift.sets > 0} canMore={lift.sets < 10} onStep={by => w.setCount(lift.id, lift.sets + by)}><b className="dl-count" aria-live="polite">{lift.sets} {lift.sets === 1 ? "set" : "sets"}</b></Stepper>}
    </DialFace>
    <button type="button" className="cv-cta" disabled={!w.sets} onClick={w.start}>{w.running ? "Resume workout" : "Start workout"}<small>{w.sets} sets · about {w.minutes} min</small></button>
    <div className="lg-actions">
      {w.running ? null : <TextAction icon="plus" onClick={w.startEmpty}>Empty</TextAction>}
      <TextAction icon="edit" onClick={() => { haptic("light"); show("workoutEntry"); }}>Type it</TextAction>
      <TextAction icon="library" onClick={() => { haptic("selection"); push({ name: "plans" }); }}>Plans</TextAction>
    </div>
    <div className="dl-grid">
      <Readout label="Last time" value={lastSets || "—"} unit={lastSets ? (lastSets === 1 ? "set" : "sets") : undefined}>{lastTime ? <Status tone="plain">{dayName(lastTime.date)}</Status> : null}</Readout>
      <Readout label="Lifted this week" value={formatAmount(week.volume)} unit={unitLabel(week.unit)} onClick={() => { haptic("selection"); push({ name: "stats", week: week.start }); }}>
        {week.prs.length ? <Status tone="good">{week.prs.length} {week.prs.length === 1 ? "record" : "records"}</Status> : <Status tone="plain">{week.workouts} {week.workouts === 1 ? "workout" : "workouts"}</Status>}</Readout>
    </div>
    <div className="cv-flat"><WeekCard/><HistoryCard/></div>
  </div>;
}
