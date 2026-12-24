import { useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { weekdayNames } from "../../i18n";
import { loadManualWeightLog } from "../../lib/bodyMetrics";
import { isFuture } from "../../lib/dates";
import { createHapticTicker, haptic } from "../../lib/haptics";
import { formatAmount, unitLabel } from "../../lib/train/units";
import { loadUnitSystem } from "../nutrition-setup/units";
import { WeekCard } from "../train/TrainHome";
import { Icon } from "../ui/Icon";
import { bites, dayName, MACRO, mean, one, PAGES, signed, useMetrics, useNextWorkout, useQuickWeight, useUsualMeals, useWater, whole, type Bite, type MacroId, type Metric, type MetricId } from "./data";
import { Chips, Reveal, Round, Stepper, Swap, TextAction, Val } from "./kit";
import { MoreTrends, TrainLinks, useLiftDays, useMealGroups, useOpenFood, useWeek } from "./parts";
import type { TodayCanvas, TrendsCanvas } from "./slot";

/** F, "Dot Board": one grid of dots, like a departure board. A dot is always one thing you can count: 40 kcal, a glass, a
 *  set, a day. The big number is made of the same dots, and changing it flips them across the board. */

const COLS = 26, GLYPHS: Record<string, string[]> = {
  "0": ["####", "#..#", "#..#", "#..#", "#..#", "#..#", "####"], "1": [".#.", "##.", ".#.", ".#.", ".#.", ".#.", "###"], "2": ["####", "...#", "...#", "####", "#...", "#...", "####"],
  "3": ["####", "...#", "...#", "####", "...#", "...#", "####"], "4": ["#..#", "#..#", "#..#", "####", "...#", "...#", "...#"], "5": ["####", "#...", "#...", "####", "...#", "...#", "####"],
  "6": ["####", "#...", "#...", "####", "#..#", "#..#", "####"], "7": ["####", "...#", "...#", "...#", "...#", "...#", "...#"], "8": ["####", "#..#", "#..#", "####", "#..#", "#..#", "####"],
  "9": ["####", "#..#", "#..#", "####", "...#", "...#", "####"], K: ["#..#", "#..#", "#.#.", "##..", "#.#.", "#..#", "#..#"], ".": [".", ".", ".", ".", ".", ".", "#"], ":": [".", ".", "#", ".", "#", ".", "."], "-": ["...", "...", "...", "###", "...", "...", "..."],
};
type Lit = Map<number, string>;
const cell = (row: number, col: number) => row * COLS + col;

/** Writes a number into the board, seven dots tall, and returns the column after it. */
function write(lit: Lit, text: string, row: number, col: number, color = "var(--mike-ink)") {
  for (const char of text) {
    const glyph = GLYPHS[char];
    if (!glyph) continue;
    glyph.forEach((line, r) => [...line].forEach((dot, c) => { if (dot === "#" && col + c < COLS) lit.set(cell(row + r, col + c), color); }));
    col += glyph[0]!.length + 1;
  }
  return col;
}

/** The board itself, as wide as the phone. Off dots stay faintly there; the change runs left to right. */
function Field({ rows, lit }: { rows: number; lit: Lit }) {
  return <svg className="bd-field" viewBox={`0 0 ${COLS * 15} ${rows * 15}`} aria-hidden="true">{Array.from({ length: rows * COLS }, (_, i) => {
    const color = lit.get(i), col = i % COLS;
    return <circle key={i} cx={col * 15 + 7.5} cy={Math.floor(i / COLS) * 15 + 7.5} data-on={color ? "" : undefined} style={{ fill: color, transitionDelay: `${col * 9}ms` }}/>;
  })}</svg>;
}

const MACROS: [MacroId, string, number][] = [["protein", "Protein", 4], ["carbohydrates", "Carbs", 4], ["totalFat", "Fat", 9]];
const PER = 25;

/** A food as countable dots, 25 kcal each, colored by where the energy comes from. */
function FoodDots({ food }: { food: Bite }) {
  const count = Math.max(1, Math.min(20, Math.round(food.kcal / PER))), energy = MACROS.map(([id, , per]) => (food.values?.[id] ?? 0) * per), all = energy.reduce((a, b) => a + b, 0) || 1;
  const edges = [energy[0]! / all, (energy[0]! + energy[1]!) / all];
  return <span className="bd-dots" aria-hidden="true">{Array.from({ length: count }, (_, i) => { const at = (i + .5) / count; return <i key={i} style={{ background: MACRO[at < edges[0]! ? "protein" : at < edges[1]! ? "carbohydrates" : "totalFat"] }}/>; })}</span>;
}

export function BoardToday(p: TodayCanvas) {
  const [left, setLeft] = useState(false);
  const foods = useMemo(() => bites(p.entries, p.getFood), [p.entries, p.getFood]);
  const week = useWeek(p.date, p.getFood, p.targetKcal), meals = useMealGroups(foods), usual = useUsualMeals(p.date, p.entries, p.getFood), edit = useOpenFood();
  const water = useWater(p.date), imperial = loadUnitSystem() === "imperial", names = weekdayNames("narrow");
  const weight = useQuickWeight(loadManualWeightLog().reduce<{ date: string; kg: number } | null>((a, b) => !a || b.date > a.date ? b : a, null)?.kg ?? null, imperial);
  const eaten = p.totals.energy.sum ?? 0, rest = p.targetKcal - eaten;
  const lit = useMemo(() => {
    const map: Lit = new Map();
    write(map, String(Math.round(left ? Math.abs(rest) : eaten)), 1, 1);
    // Two rows of 24: the whole day's goal, filled food by food.
    const filled = Math.min(48, Math.round(eaten / p.targetKcal * 48));
    let run = 0, at = 0;
    for (const food of foods) { run += food.kcal; const end = Math.min(filled, Math.round(run / Math.max(1, eaten) * filled)); for (; at < end; at++) map.set(cell(9 + Math.floor(at / 24), 1 + at % 24), MACRO[food.main]); }
    return map;
  }, [foods, eaten, rest, left, p.targetKcal]);
  const GLASSES = 8, glass = water.goal / GLASSES, full = water.total / glass;
  return <div className="cv bd" data-testid="canvas-today">
    <div className="bd-week">{week.map((d, i) => <button key={d.day} type="button" aria-pressed={d.on} disabled={d.later} aria-label={dayName(d.day, "long")} onClick={d.go}><small>{names[(i + 1) % 7]}</small><i style={{ "--v": Math.sqrt(d.fill) } as CSSProperties}/><b>{d.number}</b></button>)}</div>
    <button type="button" className="bd-hero" aria-label={`${whole(eaten)} kcal eaten of ${whole(p.targetKcal)}. Show ${left ? "eaten" : "left"}`} onClick={() => { haptic("selection"); setLeft(!left); }}>
      <Field rows={12} lit={lit}/>
      <span className="bd-note"><Swap id={String(left)}>{left ? <><b>kcal {rest < 0 ? "over" : "left"}</b>, {whole(eaten)} eaten</> : <><b>kcal eaten</b>, {whole(Math.abs(rest))} {rest < 0 ? "over" : "left"}</>}</Swap><Icon name="swap" size={16}/></span>
    </button>
    <div className="bd-macros">{MACROS.map(([id, name]) => { const m = p.macros.find(x => x.id === id), goal = m?.targetGrams, on = goal ? Math.min(20, Math.round((m?.grams ?? 0) / goal * 20)) : 0;
      return <p key={id}><span>{name}</span>{goal ? <span className="bd-dots" data-track aria-hidden="true">{Array.from({ length: 20 }, (_, i) => <i key={i} data-on={i < on || undefined} style={{ "--tone": MACRO[id] } as CSSProperties}/>)}</span> : null}<b><Val unit={goal ? `of ${goal} g` : "g"}>{m?.grams ?? "—"}</Val></b></p>; })}</div>

    <div className="bd-meals">{meals.map(meal => { const again = isFuture(p.date) ? undefined : usual.list.find(u => u.id === meal.id);
      return <section key={meal.id}><header><h2>{meal.name}</h2><b>{meal.list.length ? whole(meal.kcal) : ""}</b><Round icon="plus" label={`Add to ${meal.name}`} onClick={meal.add}/></header>
        {meal.list.map(f => <button key={f.entry.id} type="button" className="bd-food" onClick={() => edit(f)}><span>{f.name}</span><FoodDots food={f}/><b>{whole(f.kcal)}</b></button>)}
        {!meal.list.length && again ? <button type="button" className="bd-food" data-again onClick={() => usual.repeat(meal.id)}><span>Same again</span><span className="bd-dots" aria-hidden="true">{Array.from({ length: Math.min(20, Math.round(again.kcal / PER)) }, (_, i) => <i key={i}/>)}</span><b>{whole(again.kcal)}</b></button> : null}
      </section>; })}
      <small className="bd-key">One dot is {PER} kcal</small></div>

    <div className="bd-water"><p><span>Water</span><b><Val unit={`of ${whole(water.goal)} ${water.unit}`}>{whole(water.total)}</Val></b></p>
      <div>{Array.from({ length: GLASSES }, (_, i) => { const v = Math.min(1, Math.max(0, full - i)); return <button key={i} type="button" disabled={isFuture(p.date) && !v} aria-label={v ? "Take back the last glass" : `Add ${water.amount} ${water.unit}`} onClick={v ? water.undo : water.add}><i style={{ "--v": v } as CSSProperties}/></button>; })}</div></div>
    <div className="cv-row"><span>Weight</span><b><Val unit={weight.unit}>{weight.shown == null ? "—" : one(weight.shown)}</Val></b><Stepper less="Lower" more="Higher" onStep={weight.step}/></div>
    <Reveal open={weight.changed}><div className="lg-save"><button type="button" className="cv-text" onClick={weight.cancel}>Cancel</button><button type="button" className="cv-pill" onClick={weight.save}>Save today’s weight</button></div></Reveal>
    <button type="button" className="cv-row bd-micros" onClick={p.openMicros}><span>Micros, {p.score.covered} of {p.score.total}</span><span className="bd-dots" aria-hidden="true" data-track>{Array.from({ length: p.score.total }, (_, i) => <i key={i} data-on={i < p.score.covered || undefined}/>)}</span><Icon name="chevronRight" size={16}/></button>
    <div className="cv-meals">{p.supplements}</div>
    <div className="cv-lead">{p.lead}</div>
  </div>;
}

/* ---- Trends ---- */

/** A dozen weeks of days, Monday on top. Bigger dot, bigger day. */
function Weeks({ values, color, picked, onPick, label, text, line }: { values: { day: string; value: number | null; later?: boolean }[]; color: string; picked: number | null; onPick: (index: number) => void; label: string; text: (index: number) => string; /** Food, sleep and weight move by a little, so their dots are sized from their own low. Lifting starts at nothing. */ line?: boolean }) {
  const names = weekdayNames("narrow"), ticker = useRef(createHapticTicker()), known = values.flatMap(v => v.value ? [v.value] : []), high = Math.max(...known, 1), low = line ? Math.min(...known) : 0;
  const last = values.reduce((n, v, i) => v.later ? n : i, 0), weeks = values.length / 7;
  const set = (i: number) => { if (i !== picked && i >= 0 && i <= last) { ticker.current.tick(); onPick(i); } };
  const point = (e: PointerEvent<HTMLElement>) => { const box = e.currentTarget.getBoundingClientRect(), x = Math.floor((e.clientX - box.left) / box.width * weeks), y = Math.floor((e.clientY - box.top) / box.height * 7); if (x >= 0 && x < weeks && y >= 0 && y < 7) set(x * 7 + y); };
  return <div className="bd-weeks"><div aria-hidden="true">{Array.from({ length: 7 }, (_, i) => <small key={i}>{names[(i + 1) % 7]}</small>)}</div>
    <div className="bd-grid" role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={last} aria-valuenow={picked ?? last} aria-valuetext={text(picked ?? last)} data-page-swipe-ignore data-long-press="off" style={{ "--tone": color, "--weeks": weeks } as CSSProperties}
      onPointerDown={e => { if (e.button) return; ticker.current.reset(); try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* optional */ } if (e.pointerType !== "touch") point(e); }}
      onPointerMove={e => { if (e.buttons || e.pointerType === "touch") point(e); }} onPointerUp={point}
      onKeyDown={(e: KeyboardEvent) => { const by = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }[e.key]; if (by) { e.preventDefault(); set((picked ?? last) + by); } }}>
      {values.map((v, i) => <i key={v.day} data-later={v.later || undefined} data-none={!v.value || undefined} data-on={i === picked || undefined} style={{ "--v": v.value ? .34 + .66 * ((v.value - low) / (high - low || 1))  : 0 } as CSSProperties}/>)}
    </div></div>;
}

/** What fits on the board: digits, a point, or hours and minutes. */
const digits = (metric: Metric, value: number | null) => value == null ? "--" : metric.id === "sleep" ? `${Math.floor(value / 60)}:${String(Math.round(value % 60)).padStart(2, "0")}` : metric.id === "weight" ? (Math.round(value * 10) / 10).toFixed(1) : value >= 100_000 ? `${Math.round(value / 1000)}K` : String(Math.round(value));
/** Color is for macros. Everything else is ink. */
const tone = (metric: Metric) => metric.id === "protein" ? MACRO.protein : "var(--mike-ink)";

export function BoardTrends(p: TrendsCanvas) {
  const { days, metrics } = useMetrics(p, "84"), [id, setId] = useState<MetricId>("calories"), [picked, setPicked] = useState<number | null>(null);
  const metric = metrics.find(m => m.id === id) ?? metrics[0]!, page = PAGES[metric.id], shown = picked == null ? metric.headline : metric.values[picked] ?? null;
  // Monday on top: pad to whole weeks in front, and cut the first part week off instead of squeezing thirteen in.
  const lead = (new Date(days[0] + "T12:00").getDay() + 6) % 7, skip = lead ? 7 - lead : 0;
  const grid = useMemo(() => { const own = days.slice(skip).map((day, i) => ({ day, value: metric.values[i + skip] ?? null, later: false })); const pad = (7 - own.length % 7) % 7; return [...own, ...Array.from({ length: pad }, (_, i) => ({ day: `later-${i}`, value: null, later: true }))]; }, [days, metric, skip]);
  const lit = useMemo(() => { const map: Lit = new Map(); write(map, digits(metric, shown), 1, 1, tone(metric)); return map; }, [metric, shown]);
  const pattern = useMemo(() => {
    if (metric.id === "weight") return null;
    const long = weekdayNames("long"), by = Array.from({ length: 7 }, (_, d) => ({ d, v: mean(days.flatMap((day, i) => new Date(day + "T12:00").getDay() === d && metric.values[i] != null && !(metric.partial && i === days.length - 1) ? [metric.values[i]!] : [])) })).filter((x): x is { d: number; v: number } => x.v != null).sort((a, b) => b.v - a.v);
    return by.length > 1 ? { high: long[by[0]!.d]!, low: long[by[by.length - 1]!.d]! } : null;
  }, [days, metric]);
  return <div className="cv bd" data-testid="canvas-trends">
    <Field rows={9} lit={lit}/>
    <p className="bd-note"><Swap id={picked == null ? metric.id : "day"}>{picked == null ? <><b>{metric.name}{metric.unit ? `, ${metric.unit}` : ""}</b> {metric.id === "weight" ? "now" : metric.id === "training" ? "in 12 weeks" : "on an average day"}</> : <><b>{dayName(days[picked]!, "long")}</b>{metric.unit ? `, ${metric.unit}` : ""}</>}</Swap>
      {picked == null ? null : <button type="button" className="cv-text" onClick={() => { haptic("selection"); setPicked(null); }}>Clear</button>}</p>
    <Weeks values={grid} color={tone(metric)} line={metric.id !== "training"} picked={picked == null ? null : picked - skip} onPick={i => setPicked(i + skip)} label={`${metric.name} by day`} text={i => `${dayName(days[i + skip] ?? days[0]!, "long")}, ${metric.values[i + skip] == null ? "nothing" : metric.format(metric.values[i + skip]!)}`}/>
    <p className="bd-say">{pattern ? <>Most on <b>{pattern.high}s</b>, least on <b>{pattern.low}s</b></> : metric.change != null ? <><b>{signed(metric, metric.change)}</b> in 12 weeks</> : "Bigger dots are bigger days"}</p>
    <div className="bd-picks" role="radiogroup" aria-label="Show on the board">{metrics.map(m => { const recent = m.values.slice(-14), known = recent.flatMap(v => v ? [v] : []), high = Math.max(...known, 1), low = m.id === "training" ? 0 : Math.min(...known, high) * (m.id === "weight" ? .995 : .7);
      return <button key={m.id} type="button" role="radio" aria-checked={m.id === metric.id} onClick={() => { haptic("selection"); setPicked(null); setId(m.id); }}><span>{m.name}</span><span className="bd-dots" data-sized aria-hidden="true">{recent.map((v, i) => <i key={i} style={{ "--v": v ? .35 + .65 * (v - low) / (high - low || 1) : .2, "--tone": tone(m), opacity: v ? 1 : .3 } as CSSProperties}/>)}</span><b><Val unit={m.unit}>{m.headline == null ? "—" : m.format(m.headline)}</Val></b></button>; })}</div>
    <div className="cv-links">
      {page ? <TextAction icon="trends" onClick={from => p.open(page[0], from)}>{page[1]}</TextAction> : null}
      <TextAction icon="plus" onClick={p.logWeight}>Weight</TextAction>
      <TextAction icon="leaf" onClick={from => p.open("micros", from)}>{p.score.covered} of {p.score.total}</TextAction>
      {p.healthOn ? null : <TextAction icon="sleep" onClick={p.connectHealth}>Connect sleep</TextAction>}
    </div>
    <MoreTrends weight={p.weight}/>
  </div>;
}

/* ---- Train ---- */

export function BoardTrain() {
  const w = useNextWorkout(), { days, unit, open } = useLiftDays(12), [picked, setPicked] = useState<number | null>(null);
  const weekly = useMemo(() => Array.from({ length: 12 }, (_, i) => days.slice(i * 7, i * 7 + 7).reduce((n, d) => n + d.volume, 0)), [days]);
  const lit = useMemo(() => {
    const map: Lit = new Map(), top = Math.max(1, ...weekly);
    write(map, String(w.sets), 1, 1);
    weekly.forEach((v, i) => { for (let n = 0; n < Math.round(v / top * 7); n++) map.set(cell(7 - n, 13 + i), i === 11 ? "var(--mike-ink)" : "var(--cv-dim)"); });
    return map;
  }, [w.sets, weekly]);
  const day = picked == null ? null : days[picked]!;
  return <div className="cv bd" data-testid="canvas-train">
    {w.running ? null : <Chips label="Day" options={w.days} value={String(w.picked)} onChange={id => w.pick(Number(id))}/>}
    <Field rows={9} lit={lit}/>
    <p className="bd-note bd-halves"><span><b>sets</b>, about {w.minutes} min</span><span>12 weeks of lifting</span></p>
    <button type="button" className="cv-cta" disabled={!w.sets} onClick={w.start}>{w.running ? "Resume workout" : "Start workout"}</button>
    <div className="bd-lifts">{w.lifts.map(l => <section key={l.id} data-off={!l.sets || undefined}>
      <p><span>{l.name}</span><small>{l.sets ? <>{l.reps} reps{l.last ? `, last ${l.last}` : ""}</> : "Left out today"}</small></p>
      <div role="group" aria-label={`${l.name}, ${l.sets} sets`}>{Array.from({ length: 10 }, (_, n) => <button key={n} type="button" disabled={!!w.running} data-on={n < l.sets || undefined} data-done={n < l.done || undefined} aria-label={n + 1 === l.sets ? `Take away set ${n + 1}` : `${n + 1} sets`} onClick={() => w.setCount(l.id, n + 1 === l.sets ? n : n + 1)}><i/></button>)}</div>
    </section>)}</div>
    <TrainLinks workout={w}/>
    <h2 className="bd-title">Last 12 weeks</h2>
    <Weeks values={days.map(d => ({ day: d.day, value: d.volume || null, later: d.later }))} color="var(--mike-ink)" picked={picked} onPick={setPicked} label="Lifting by day" text={i => `${dayName(days[i]!.day, "long")}, ${days[i]!.session ? `${formatAmount(Math.round(days[i]!.volume))} ${unitLabel(unit)}` : "rest"}`}/>
    <p className="bd-say">{day ? <><b>{dayName(day.day)}</b> {day.session ? <>{formatAmount(Math.round(day.volume))} {unitLabel(unit)} <button type="button" className="cv-text" onClick={() => open(day.session!.id)}>Open</button></> : "Rest"}</> : "Tap a day to read it"}</p>
    <div className="cv-flat"><WeekCard/></div>
  </div>;
}
