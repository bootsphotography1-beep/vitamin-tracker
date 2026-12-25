import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { formatDate, weekdayNames } from "../../i18n";
import { addDays, isFuture, todayKey } from "../../lib/dates";
import { displayMealName } from "../../lib/mealDisplay";
import { haptic } from "../../lib/haptics";
import { countedSets, liveSessions, sessionDurationLabel, sessionVolume, weekStart } from "../../lib/train/stats";
import { convert, formatAmount, unitLabel } from "../../lib/train/units";
import { useAppState } from "../../state/AppStateContext";
import { useDiaryMeals } from "../../state/useDiaryMeals";
import { useTrainNav } from "../train/nav";
import { sessionName } from "../train/PastLifts";
import { useTraining } from "../train/TrainingContext";
import { Icon } from "../ui/Icon";
import { smoothPath } from "../trends/StockLine";
import { bites, clock, dayName, MACRO, PAGES, RANGES, read, useMetrics, useNextWorkout, useUsualMeals, useWater, whole, type Metric, type RangeId } from "./data";
import { Chips, Reveal, Stepper, Swap, TextAction, useNow, useScrub, Val } from "./kit";
import type { TodayCanvas, TrendsCanvas } from "./slot";

/** C, "Timeline": time is the layout. A full-width wave you can drag through, and one rail where everything hangs in the
 *  order it happens. Nothing is boxed; a thin line and the time hold it together. */

/* ---- Today ---- */

const FROM = 4, TO = 24, BARS = 96;
const hourAt = (i: number) => FROM + i / (BARS - 1) * (TO - FROM), barAt = (hour: number) => Math.min(BARS - 1, Math.max(0, Math.round((hour - FROM) / (TO - FROM) * (BARS - 1))));
const gapText = (hours: number) => { const m = Math.round(hours * 60 / 5) * 5; return [m >= 60 ? `${Math.floor(m / 60)} h` : "", m % 60 ? `${m % 60} min` : ""].filter(Boolean).join(" "); };

export function TimelineToday(p: TodayCanvas) {
  const { dispatch } = useAppState();
  const { nameOf } = useDiaryMeals();
  const clockNow = useNow(), today = p.date === todayKey();
  const nowHour = today ? clockNow.getHours() + clockNow.getMinutes() / 60 : isFuture(p.date) ? FROM : TO;
  const [moved, setMoved] = useState<number | null>(null);
  const at = moved ?? barAt(nowHour), hour = moved == null ? nowHour : hourAt(at);
  const foods = useMemo(() => bites(p.entries, p.getFood), [p.entries, p.getFood]);
  const water = useWater(p.date), usual = useUsualMeals(p.date, p.entries, p.getFood);
  const wave = useMemo(() => {
    const raw = Array.from({ length: BARS }, (_, i) => foods.reduce((n, f) => n + f.kcal * Math.exp(-(((hourAt(i) - f.hour) / .42) ** 2)), 0));
    const top = Math.max(1, ...raw);
    return raw.map(v => v / top);
  }, [foods]);
  const until = foods.filter(f => f.hour <= hour + .001), sum = (id: "energy" | "protein" | "carbohydrates" | "totalFat") => until.reduce((n, f) => n + (f.values?.[id] ?? 0), 0);
  const scrub = useScrub({ count: BARS, value: at, onChange: setMoved });
  const meals = useMemo(() => {
    const groups = new Map<string, typeof foods>();
    for (const f of foods) groups.set(f.entry.meal, [...(groups.get(f.entry.meal) ?? []), f]);
    return [...groups].map(([id, list]) => ({ id, list, hour: list[0].hour, kcal: list.reduce((n, f) => n + f.kcal, 0) })).sort((a, b) => a.hour - b.hour);
  }, [foods]);
  const left = p.targetKcal - sum("energy");

  const stops: { key: string; hour: number; kind: string; node: ReactNode }[] = [
    ...meals.map((meal, i) => ({ key: meal.id, hour: meal.hour, kind: "meal", node: <>
      <h3>{displayMealName(nameOf(meal.id))}<span>{whole(meal.kcal)} kcal</span></h3>
      {i && meal.hour - meals[i - 1].hour >= 2 ? <small className="tl-gap">{gapText(meal.hour - meals[i - 1].hour)} after {displayMealName(nameOf(meals[i - 1].id)).toLowerCase()}</small> : null}
      {meal.list.map(f => <button key={f.entry.id} type="button" className="tl-food" onClick={() => { haptic("light"); dispatch({ type: "openPortion", target: { foodId: f.entry.foodId, meal: f.entry.meal, entryId: f.entry.id } }); }}>
        <i className="cv-dot" style={{ background: MACRO[f.main] }}/><span>{f.name}</span><small>{whole(f.kcal)}</small></button>)}
      <button type="button" className="tl-food tl-more" onClick={() => { haptic("light"); dispatch({ type: "openSearch", meal: meal.id }); }}><Icon name="plus" size={16}/><span>Add to {displayMealName(nameOf(meal.id)).toLowerCase()}</span></button>
    </> })),
    ...water.drinks.map(d => ({ key: d.id, hour: d.hour, kind: "water", node: <p className="tl-water">Water <b>{d.amount} {water.unit}</b></p> })),
    ...(isFuture(p.date) ? [] : usual.list.map(meal => ({ key: "usual-" + meal.id, hour: meal.hour, kind: "usual", node: <>
      <h3>{meal.name}<span>{whole(meal.kcal)} kcal</span></h3>
      <p className="tl-usual">Last time: {meal.foods.map(f => f.name).join(", ")}</p>
      <div className="tl-now-actions"><button type="button" className="cv-pill" onClick={() => usual.repeat(meal.id)}>Log it again</button>
        <button type="button" className="cv-text" onClick={() => { haptic("light"); dispatch({ type: "openSearch", meal: meal.id }); }}>Something else</button></div>
    </> }))),
    ...(today ? [{ key: "now", hour: nowHour, kind: "now", node: <div className="tl-now-actions">
      <button type="button" className="cv-pill" onClick={() => { haptic("light"); dispatch({ type: "openSearch" }); }}><Icon name="plus" size={16}/>Food</button>
      <button type="button" className="cv-pill" onClick={water.add}><Icon name="water" size={16}/>{water.amount} {water.unit}</button>
      {water.entries.length ? <button type="button" className="cv-text" onClick={water.undo}>Undo water</button> : null}
    </div> }] : []),
  ].sort((a, b) => a.hour - b.hour);

  return <div className="cv tl" data-testid="canvas-today">
    <div className="tl-head">
      <p><Swap id={moved == null ? "now" : "then"}>{moved == null ? today ? "So far today" : "The whole day" : <>By <b>{clock(hour)}</b></>}</Swap>
        {moved == null ? null : <button type="button" className="cv-text" onClick={() => { haptic("selection"); setMoved(null); }}>{today ? "Back to now" : "Whole day"}</button>}</p>
      <p className="tl-big"><Val unit="kcal">{whole(sum("energy"))}</Val><span>{whole(Math.abs(left))} {left < 0 ? "over" : "left"}</span></p>
      <p className="tl-macros">{(["protein", "carbohydrates", "totalFat"] as const).map((id, i) => <span key={id}><i className="cv-dot" style={{ background: MACRO[id] }}/><b>{whole(sum(id))}</b> g {["protein", "carbs", "fat"][i]}</span>)}</p>
    </div>
    <div {...scrub} className="tl-wave" aria-label="Time of day" aria-valuetext={`${clock(hour)}, ${whole(sum("energy"))} kcal`} style={{ "--at": at / (BARS - 1) } as CSSProperties}>
      <div className="tl-bars" aria-hidden="true">{wave.map((v, i) => <i key={i} data-later={hourAt(i) > nowHour || undefined} data-on={i <= at || undefined} style={{ "--v": v } as CSSProperties}/>)}</div>
      <span className="tl-head-line" aria-hidden="true"/>
      <div className="tl-hours" aria-hidden="true">{[6, 12, 18].map(h => <small key={h} style={{ left: `${(h - FROM) / (TO - FROM) * 100}%` }}>{formatDate(new Date(2026, 0, 1, h), { hour: "numeric" })}</small>)}</div>
    </div>
    <ol className="tl-rail">{stops.map(s => <li key={s.key} data-kind={s.kind} data-later={s.kind !== "now" && s.hour > hour + .001 || undefined}>
      <button type="button" className="tl-time" aria-label={`Show the day at ${clock(s.hour)}`} onClick={() => { haptic("selection"); setMoved(s.kind === "now" ? null : barAt(s.hour + .1)); }}>{s.kind === "now" ? "Now" : clock(s.hour)}</button>
      <div>{s.node}</div>
    </li>)}</ol>
    <div className="cv-rows"><button type="button" className="cv-row" onClick={p.openMicros}>
      <span>Vitamins and minerals{p.score.lowLabels[0] ? <small>lowest: {p.score.lowLabels[0]}</small> : null}</span><b><Val unit={`of ${p.score.total}`}>{p.score.covered}</Val></b><Icon name="chevronRight" size={16}/>
    </button></div>
    <div className="cv-meals">{p.supplements}</div>
    <div className="cv-lead">{p.lead}</div>
  </div>;
}

/* ---- Trends ---- */

function Strip({ metric, days, at, onAt, open }: { metric: Metric; days: string[]; at: number; onAt: (index: number) => void; open?: (from: HTMLButtonElement) => void }) {
  const value = metric.values[at], scrub = useScrub({ count: days.length, value: at, onChange: onAt });
  const known = metric.values.filter((v): v is number => v != null), high = Math.max(...known, metric.goal ?? 0), low = metric.kind === "line" ? Math.min(...known) : 0;
  const y = (v: number) => high === low ? .5 : (v - low) / (high - low);
  const line = metric.kind === "line" ? smoothPath((metric.line ?? metric.values).flatMap((v, i) => v == null ? [] : [{ x: i / (days.length - 1) * 100, y: 92 - y(v) * 84 }])) : "";
  const title = <><span>{metric.name}</span>{open ? <Icon name="chevronRight" size={16}/> : null}</>;
  return <section className="tl-strip" aria-label={metric.name}>
    <header>{open ? <button type="button" onClick={e => { haptic("light"); open(e.currentTarget); }}>{title}</button> : <span className="tl-strip-name">{title}</span>}
      <b>{value == null ? <span className="tl-none">Nothing</span> : <Val unit={metric.unit}>{read(metric, at)}</Val>}</b></header>
    <div {...scrub} className="tl-plot" aria-label={`${metric.name} by day`} aria-valuetext={`${dayName(days[at], "long")}, ${value == null ? "nothing recorded" : `${metric.format(value)} ${metric.unit}`}`} style={{ color: metric.color }}>
      {metric.kind === "line" ? <><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d={line}/></svg>
        {value == null ? null : <i className="tl-dot" style={{ left: `${at / (days.length - 1) * 100}%`, top: `${92 - y(value) * 84}%` }}/>}</>
        : <>{metric.goal && known.length ? <i className="tl-goal" style={{ bottom: `${y(metric.goal) * 100}%` }}/> : null}
          <div className="tl-bars" aria-hidden="true">{metric.values.map((v, i) => <i key={days[i]} data-none={v == null || undefined} data-on={i === at || undefined} style={{ "--v": v == null ? 0 : y(v) } as CSSProperties}/>)}</div></>}
    </div>
  </section>;
}

export function TimelineTrends(p: TrendsCanvas) {
  const [range, setRange] = useState<RangeId>("30"), [back, setBack] = useState(0);
  const { days, metrics } = useMetrics(p, range);
  // Counted from the newest day, so the same day stays under the playhead when the range changes.
  const last = days.length - 1, at = Math.max(0, last - back), here = back === 0;
  return <div className="cv tl" data-testid="canvas-trends">
    <div className="tl-head tl-head--trends"><h2>{dayName(days[at], "long")}</h2>
      <Reveal open={!here}><button type="button" className="cv-text" onClick={() => { haptic("selection"); setBack(0); }}>Back to the latest day</button></Reveal></div>
    <Chips label="Range" options={RANGES} value={range} onChange={setRange}/>
    <div className="tl-strips" style={{ "--at": at / last, "--n": days.length } as CSSProperties}>
      {metrics.map(m => { const page = PAGES[m.id]; return <Strip key={m.id} metric={m} days={days} at={at} onAt={i => setBack(last - i)} open={page ? from => p.open(page[0], from) : undefined}/>; })}
      <span className="tl-head-line" aria-hidden="true"/>
      <div className="tl-ends" aria-hidden="true"><small>{dayName(days[0])}</small><small>{dayName(days[last])}</small></div>
    </div>
    <div className="lg-actions">
      <TextAction icon="plus" onClick={p.logWeight}>Log weight</TextAction>
      <TextAction icon="leaf" onClick={from => p.open("micros", from)}>{p.score.covered} of {p.score.total} micros</TextAction>
      {p.healthOn ? null : <TextAction icon="sleep" onClick={p.connectHealth}>Connect sleep</TextAction>}
    </div>
  </div>;
}

/* ---- Train ---- */

export function TimelineTrain() {
  const w = useNextWorkout(), { data, today, show } = useTraining(), { push } = useTrainNav();
  const [open, setOpen] = useState<string | null>(null), [start, setStart] = useState(() => weekStart(today));
  const unit = data.settings.unit, narrow = weekdayNames("narrow");
  const sessions = useMemo(() => liveSessions(data.sessions).filter(s => s.exercises.length).sort((a, b) => b.date.localeCompare(a.date)), [data.sessions]);
  const week = useMemo(() => Array.from({ length: 7 }, (_, i) => {
    const day = addDays(start, i), session = sessions.find(s => s.date === day);
    return { day, session, sets: session?.exercises.flatMap(e => countedSets(e.sets).map(s => (s.load ? convert(s.load.amount, s.load.unit, unit) : 20) * s.reps)) ?? [] };
  }), [start, sessions, unit]);
  const top = Math.max(1, ...week.flatMap(d => d.sets)), done = week.flatMap(d => d.session ?? []), thisWeek = start === weekStart(today);
  const lifted = done.reduce((n, s) => n + sessionVolume(s, unit), 0);
  return <div className="cv tl" data-testid="canvas-train">
    <div className="tl-head">
      <p>{thisWeek ? "This week" : `Week of ${dayName(start).replace(/^\w+,\s*/, "")}`}
        <span className="tl-week-nav"><button type="button" className="cv-round" aria-label="Week before" onClick={() => { haptic("selection"); setStart(addDays(start, -7)); }}><Icon name="chevronLeft" size={16}/></button>
          <button type="button" className="cv-round" aria-label="Week after" disabled={thisWeek} onClick={() => { haptic("selection"); setStart(addDays(start, 7)); }}><Icon name="chevronRight" size={16}/></button></span></p>
      <p className="tl-big"><Swap id={start}><Val unit={unitLabel(unit)}>{formatAmount(Math.round(lifted))}</Val></Swap><span>{done.length} {done.length === 1 ? "workout" : "workouts"}</span></p>
    </div>
    <div className="tl-week">{week.map((d, i) => {
      const planned = !d.session && d.day === today;
      const bars = d.session ? d.sets.map(v => v / top) : planned ? w.lifts.flatMap(l => Array.from({ length: l.sets }, () => .5)) : [];
      return <button key={d.day} type="button" data-today={d.day === today || undefined} data-planned={planned || undefined} disabled={!d.session} aria-label={`${dayName(d.day, "long")}, ${d.session ? `${sessionName(d.session, data.plans)}, ${d.sets.length} sets` : planned ? "next workout" : "rest"}`}
        onClick={() => { haptic("selection"); push({ name: "session", id: d.session!.id }); }}>
        <span className="tl-bars">{bars.length ? bars.map((v, n) => <i key={n} style={{ "--v": v } as CSSProperties}/>) : <i data-none/>}</span><small>{narrow[(i + 1) % 7]}</small></button>;
    })}</div>

    <div className="tl-next"><h2><Swap id={w.name}>{w.name.replace("Full body ", "Day ")}</Swap><small>{w.sets} sets · about {w.minutes} min</small></h2>
      <button type="button" className="cv-pill cv-pill--go" disabled={!w.sets} onClick={w.start}>{w.running ? "Resume" : "Start"}</button></div>
    {w.running ? null : <Chips label="Day" options={w.days} value={String(w.picked)} onChange={id => { setOpen(null); w.pick(Number(id)); }}/>}
    <ol className="tl-rail tl-rail--steps">{w.lifts.map((l, i) => <li key={l.id} data-later={!l.sets || undefined} data-done={l.sets > 0 && l.done === l.sets || undefined}>
      <span className="tl-step" aria-hidden="true">{i + 1}</span>
      <div>
        <button type="button" className="tl-lift" aria-expanded={open === l.id} aria-controls={`tl-${l.id}`} disabled={!!w.running} onClick={() => { haptic("selection"); setOpen(open === l.id ? null : l.id); }}>
          <span>{l.name}<small>{l.last ? `Last ${l.last}` : "First time"}</small></span><b>{l.sets ? `${l.sets} × ${l.reps}` : "Left out"}</b></button>
        <Reveal open={open === l.id} id={`tl-${l.id}`}><div className="tl-sets"><span>Sets today</span>
          <Stepper less={`Fewer sets of ${l.name}`} more={`More sets of ${l.name}`} canLess={l.sets > 0} canMore={l.sets < 10} onStep={by => w.setCount(l.id, l.sets + by)}><b className="lg-count" aria-live="polite">{l.sets}</b></Stepper></div></Reveal>
      </div>
    </li>)}</ol>
    <div className="lg-actions">
      {w.running ? null : <TextAction icon="plus" onClick={w.startEmpty}>Empty</TextAction>}
      <TextAction icon="edit" onClick={() => { haptic("light"); show("workoutEntry"); }}>Type it</TextAction>
      <TextAction icon="library" onClick={() => { haptic("selection"); push({ name: "plans" }); }}>Plans</TextAction>
    </div>

    {sessions.length ? <><h2 className="tl-title">Before</h2>
      <ol className="tl-rail">{sessions.slice(0, 5).map(s => <li key={s.id} data-kind="session">
        <span className="tl-time">{dayName(s.date).replace(/^\w+,\s*/, "")}</span>
        <button type="button" className="tl-lift" onClick={() => { haptic("selection"); push({ name: "session", id: s.id }); }}>
          <span>{sessionName(s, data.plans)}<small>{s.exercises.length} exercises · {sessionDurationLabel(s)}</small></span><b>{formatAmount(Math.round(sessionVolume(s, unit)))} {unitLabel(unit)}</b></button>
      </li>)}</ol>
      <button type="button" className="cv-text tl-all" onClick={() => { haptic("selection"); push({ name: "history" }); }}>All workouts</button></> : null}
  </div>;
}
