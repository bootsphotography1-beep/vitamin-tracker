import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { formatDate, weekdayNames } from "../../i18n";
import { loadManualWeightLog } from "../../lib/bodyMetrics";
import { isFuture } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { formatAmount, unitLabel } from "../../lib/train/units";
import { useAppState } from "../../state/AppStateContext";
import { loadUnitSystem } from "../nutrition-setup/units";
import { HistoryCard, WeekCard } from "../train/TrainHome";
import { Icon } from "../ui/Icon";
import { bites, dayName, mean, one, PAGES, RANGES, signed, useMetrics, useNextWorkout, useQuickWeight, useUsualMeals, useWater, whole, type Bite, type MacroId, type Metric, type RangeId } from "./data";
import { Reveal, Swap, useScrub, Val } from "./kit";
import { MoreTrends, Options, resized, TrainLinks, useLiftDays, useMealGroups, useOpenFood, useWeek } from "./parts";
import type { TodayCanvas, TrendsCanvas } from "./slot";

/** E, "Mosaic": area is the chart. The screen is one wall of flush tiles, edge to edge: twice the calories, twice the tile.
 *  What is left of the day is the empty space at the top, and it is also the button that fills it. */

const TONE: Record<MacroId, string> = { protein: "var(--mz-protein)", carbohydrates: "var(--mz-carbs)", totalFat: "var(--mz-fat)" };
const MACROS: [MacroId, string, number][] = [["protein", "Protein", 4], ["carbohydrates", "Carbs", 4], ["totalFat", "Fat", 9]];

/** A tile that is also a level. What it says is set twice, so it stays readable above and below the line. */
function Tank({ level, tone, across, className = "", children }: { level: number; tone?: string; across?: boolean; className?: string; children: ReactNode }) {
  const rest = `${((1 - Math.min(1, Math.max(0, level))) * 100).toFixed(2)}%`;
  return <span className={`mz-tank ${className}`} style={{ "--tone": tone } as CSSProperties}>
    <span className="mz-in">{children}</span>
    <span className="mz-in mz-full" aria-hidden="true" style={{ clipPath: across ? `inset(0 ${rest} 0 0)` : `inset(${rest} 0 0 0)` }}>{children}</span>
  </span>;
}

function Tile({ icon, label, onClick, disabled }: { icon: "plus" | "minus"; label: string; onClick: () => void; disabled?: boolean }) {
  return <button type="button" className="mz-key" aria-label={label} disabled={disabled} onClick={onClick}><Icon name={icon} size={20}/></button>;
}

export function MosaicToday(p: TodayCanvas) {
  const { dispatch } = useAppState();
  const foods = useMemo(() => bites(p.entries, p.getFood), [p.entries, p.getFood]);
  const [picked, setPicked] = useState<string | null>(null), [factor, setFactor] = useState(1);
  const week = useWeek(p.date, p.getFood, p.targetKcal), groups = useMealGroups(foods), usual = useUsualMeals(p.date, p.entries, p.getFood), edit = useOpenFood();
  const water = useWater(p.date), imperial = loadUnitSystem() === "imperial";
  const weight = useQuickWeight(loadManualWeightLog().reduce<{ date: string; kg: number } | null>((a, b) => !a || b.date > a.date ? b : a, null)?.kg ?? null, imperial);
  const size = (f: Bite) => f.kcal * (f.entry.id === picked ? factor : 1);
  const eaten = foods.reduce((n, f) => n + size(f), 0), rest = p.targetKcal - eaten, names = weekdayNames("narrow");
  const choose = (id: string | null) => { haptic("selection"); setFactor(1); setPicked(id); };
  const meals = groups.filter(g => g.list.length).sort((a, b) => b.list[0]!.hour - a.list[0]!.hour);
  const again = isFuture(p.date) ? undefined : usual.list[0];
  return <div className="cv mz" data-testid="canvas-today">
    <div className="mz-week">{week.map((d, i) => <button key={d.day} type="button" aria-pressed={d.on} disabled={d.later} aria-label={dayName(d.day, "long")} onClick={d.go}><Tank level={d.fill}><small>{names[(i + 1) % 7]}</small><b>{d.number}</b></Tank></button>)}</div>

    <div className="mz-day" data-picked={picked ? "" : undefined}>
      <button type="button" className="mz-left" style={{ flexGrow: Math.max(rest, 0) }} onClick={() => { haptic("light"); dispatch({ type: "openSearch" }); }} aria-label={`${whole(Math.abs(rest))} kcal ${rest < 0 ? "over" : "left"}. Add food`}>
        <span><b>{whole(Math.abs(rest))}</b> kcal {rest < 0 ? "over" : "left"}</span><Icon name="plus" size={24}/></button>
      {meals.map(meal => {
        const kcal = meal.list.reduce((n, f) => n + size(f), 0), mine = meal.list.some(f => f.entry.id === picked);
        return <div key={meal.id} className="mz-meal" role="group" aria-label={`${meal.name}, ${whole(kcal)} kcal`} data-on={mine || undefined} style={{ flexGrow: kcal }}>
          {meal.list.map(f => { const on = f.entry.id === picked; return <div key={f.entry.id} className="mz-food" data-on={on || undefined} data-off={mine && !on || undefined} style={{ flexGrow: size(f), "--tone": TONE[f.main], "--size": `${Math.round(Math.min(44, Math.max(20, Math.sqrt(f.kcal) * 1.8)))}px` } as CSSProperties}>
            <button type="button" className="mz-name" aria-expanded={on} onClick={() => choose(on ? null : f.entry.id)}><span>{f.name}</span><b>{whole(size(f))}</b></button>
            {on ? <div className="mz-open">
              <p>{MACROS.map(([id, name]) => <span key={id}><b>{whole((f.values?.[id] ?? 0) * factor)} g</b> {name.toLowerCase()}</span>)}</p>
              <div><Tile icon="minus" label="Smaller portion" disabled={factor <= .25} onClick={() => { haptic("selection"); setFactor(n => Math.max(.25, n - .125)); }}/><strong aria-live="polite">{whole(f.entry.grams * factor)} g</strong><Tile icon="plus" label="Bigger portion" disabled={factor >= 3} onClick={() => { haptic("selection"); setFactor(n => Math.min(3, n + .125)); }}/>
                {factor === 1 ? <button type="button" className="mz-save" onClick={() => edit(f)}>Edit</button>
                  : <button type="button" className="mz-save" onClick={() => { haptic("success"); dispatch({ type: "saveEntry", entry: resized(f.entry, factor) }); setFactor(1); setPicked(null); }}>Save</button>}</div>
            </div> : null}
          </div>; })}
        </div>;
      })}
    </div>

    <div className="mz-row mz-macros">{MACROS.map(([id, name]) => {
      const m = p.macros.find(x => x.id === id);
      return <Tank key={id} tone={TONE[id]} level={m?.targetGrams ? (m.grams ?? 0) / m.targetGrams : 0}><small>{name}</small><b>{m?.grams ?? "—"}<i>{m?.targetGrams ? ` / ${m.targetGrams} g` : " g"}</i></b></Tank>;
    })}</div>
    <div className="mz-row mz-tool"><Tank across level={water.total / water.goal}><small>Water</small><b>{whole(water.total)}<i> / {whole(water.goal)} {water.unit}</i></b></Tank>
      <Tile icon="minus" label="Take back the last glass" disabled={!water.entries.length} onClick={water.undo}/><Tile icon="plus" label={`Add ${water.amount} ${water.unit}`} disabled={isFuture(p.date)} onClick={water.add}/></div>
    <div className="mz-row mz-tool"><Tank level={0}><small>Weight</small><b>{weight.shown == null ? "—" : one(weight.shown)}<i> {weight.unit}</i></b></Tank>
      <Tile icon="minus" label="Lower" onClick={() => weight.step(-1)}/><Tile icon="plus" label="Higher" onClick={() => weight.step(1)}/></div>
    <Reveal open={weight.changed}><div className="mz-row mz-pair"><button type="button" onClick={weight.cancel}>Cancel</button><button type="button" data-go onClick={weight.save}>Save today’s weight</button></div></Reveal>
    <button type="button" className="mz-row mz-tool mz-link" onClick={p.openMicros}><Tank across level={p.score.covered / p.score.total}><small>Vitamins and minerals</small><b>{p.score.covered}<i> / {p.score.total}</i></b></Tank></button>
    {again ? <button type="button" className="mz-row mz-again" onClick={() => usual.repeat(again.id)}><span>Same {again.name.toLowerCase()} again<small>{again.foods.map(f => f.name).join(", ")}</small></span><b>{whole(again.kcal)}</b><Icon name="plus" size={20}/></button> : null}
    <div className="cv-meals">{p.supplements}</div>
    <div className="cv-lead">{p.lead}</div>
  </div>;
}

/* ---- Trends ---- */

interface Column { key: string; name: string; from: number; to: number; parts: number[]; kcal: number | null }

const LEVELS = 40;
/** Lifting comes in days, so it is drawn as bars: one a day, or one a week when there are many. */
function bars(values: readonly (number | null)[]) {
  const span = values.length > 30 ? 7 : 1, sums = Array.from({ length: Math.ceil(values.length / span) }, (_, i) => values.slice(i * span, (i + 1) * span).reduce<number>((n, v) => n + (v ?? 0), 0));
  const high = Math.max(1, ...sums), wide = 100 / sums.length;
  return `polygon(0 100%,${sums.map((v, i) => { const a = (i * wide).toFixed(2), b = ((i + 1) * wide - .8).toFixed(2), top = (100 - v / high * 92).toFixed(1); return `${a}% 100%,${a}% ${top}%,${b}% ${top}%,${b}% 100%`; }).join(",")},100% 100%)`;
}
function hill(values: readonly (number | null)[]) {
  const known = values.filter((v): v is number => v != null);
  if (known.length < 2) return "polygon(0 100%,100% 100%,100% 100%,0 100%)";
  const high = Math.max(...known), low = Math.min(...known) - (high - Math.min(...known)) * .3, step = values.length / LEVELS;
  let held = known[0]!;
  const full = values.map(v => held = v ?? held);
  const tops = Array.from({ length: LEVELS }, (_, i) => mean(full.slice(Math.floor(i * step), Math.max(Math.floor(i * step) + 1, Math.ceil((i + 1) * step)))) ?? low);
  return `polygon(${tops.map((v, i) => `${(i / (LEVELS - 1) * 100).toFixed(1)}% ${(100 - (v - low) / (high - low || 1) * 92).toFixed(1)}%`).join(",")},100% 100%,0 100%)`;
}

export function MosaicTrends(p: TrendsCanvas) {
  const [range, setRange] = useState<RangeId>("14"), [picked, setPicked] = useState<number | null>(null);
  const { days, metrics } = useMetrics(p, range), weekly = range === "84";
  const columns = useMemo<Column[]>(() => {
    const step = weekly ? 7 : 1;
    return Array.from({ length: days.length / step }, (_, i) => {
      const span = days.slice(i * step, (i + 1) * step), logged = span.flatMap(d => { const h = p.history.get(d); return h?.energy.sum ? [h] : []; });
      const parts = MACROS.map(([id, , per]) => (mean(logged.map(h => h[id].sum)) ?? 0) * per);
      return { key: span[0]!, name: weekly ? `Week of ${formatDate(new Date(span[0] + "T12:00"), { month: "short", day: "numeric" })}` : dayName(span[0]!, "long"), from: i * step, to: (i + 1) * step, parts, kcal: mean(logged.map(h => h.energy.sum)) };
    });
  }, [days, weekly, p.history]);
  const high = Math.max(p.targetKcal, ...columns.map(c => c.parts.reduce((a, b) => a + b, 0)), 1) * 1.04;
  const at = picked == null ? null : Math.min(picked, columns.length - 1), column = at == null ? null : columns[at]!;
  const done = columns.filter((c, i) => c.kcal != null && !(i === columns.length - 1 && metrics[1]?.partial && !weekly));
  const shown = column ? column.parts : MACROS.map((_, i) => mean(done.map(c => c.parts[i]!)) ?? 0), kcal = column ? column.kcal : mean(done.map(c => c.kcal));
  const scrub = useScrub({ count: columns.length, value: at ?? columns.length - 1, onChange: setPicked });
  const value = (m: Metric) => {
    if (!column) return m.headline;
    const span = m.values.slice(column.from, column.to);
    return m.id === "training" ? span.reduce<number>((n, v) => n + (v ?? 0), 0) : mean(span);
  };
  const tiles = metrics.filter(m => m.id === "weight" || m.id === "sleep" || m.id === "training");
  return <div className="cv mz" data-testid="canvas-trends">
    <Options label="Range" className="mz-row mz-options" options={RANGES} value={range} onChange={id => { setPicked(null); setRange(id); }}/>
    <div className="mz-say">
      <p><Swap id={column ? "one" : "all"}>{column ? column.name : "An average day"}</Swap>{column ? <button type="button" className="cv-text" onClick={() => { haptic("selection"); setPicked(null); }}>Show average</button> : null}</p>
      <p className="mz-big"><Val unit="kcal">{kcal == null ? "—" : whole(kcal)}</Val></p>
      <p className="mz-key-line">{MACROS.map(([id, name, per], i) => <span key={id}><i style={{ background: TONE[id] }}/><b>{whole(shown[i]! / per)} g</b> {name.toLowerCase()}</span>)}</p>
    </div>
    <div {...scrub} className="mz-columns" data-picked={column ? "" : undefined} aria-label="Calories by day, split into protein, carbs and fat" aria-valuetext={column ? `${column.name}, ${kcal == null ? "nothing logged" : `${whole(kcal)} kcal`}` : "Average"}>
      {columns.map((c, i) => <span key={c.key} data-on={i === at || undefined}>{MACROS.map(([id], n) => <i key={id} style={{ height: `${c.parts[n]! / high * 100}%`, background: TONE[id] }}/>)}</span>)}
      <em style={{ bottom: `${p.targetKcal / high * 100}%` }}><small>Goal {whole(p.targetKcal)}</small></em>
    </div>
    <div className="mz-tiles">
      {tiles.map(m => { const v = value(m), page = PAGES[m.id], inside = <><i aria-hidden="true" style={{ clipPath: m.id === "training" ? bars(m.values) : hill(m.values) }}/><small>{m.name}</small><b><Val unit={m.unit}>{v == null ? "—" : m.format(v)}</Val></b><small>{column ? weekly ? "that week" : "that day" : m.change == null ? m.headlineNote : `${signed(m, m.change)}`}</small></>;
        return page ? <button key={m.id} type="button" onClick={e => { haptic("light"); p.open(page[0], e.currentTarget); }}>{inside}</button> : <div key={m.id}>{inside}</div>; })}
      {p.healthOn ? null : <button type="button" onClick={p.connectHealth}><small>Sleep</small><b>Connect</b><small>from Apple Health</small></button>}
      <button type="button" onClick={e => p.open("micros", e.currentTarget)}><i aria-hidden="true" style={{ clipPath: `inset(${100 - p.score.covered / p.score.total * 100}% 0 0 0)` }}/><small>Vitamins and minerals</small><b><Val unit={`of ${p.score.total}`}>{p.score.covered}</Val></b><small>{p.score.lowLabels[0] ? `${p.score.lowLabels[0]} is lowest` : "today"}</small></button>
    </div>
    <button type="button" className="mz-row mz-again" onClick={e => p.logWeight(e.currentTarget)}><span>Log weight</span><Icon name="plus" size={20}/></button>
    <MoreTrends weight={p.weight}/>
  </div>;
}

/* ---- Train ---- */

export function MosaicTrain() {
  const w = useNextWorkout(), { days, unit, open } = useLiftDays(12), names = weekdayNames("narrow");
  const [picked, setPicked] = useState(11);
  const weeks = useMemo(() => Array.from({ length: 12 }, (_, i) => days.slice(i * 7, i * 7 + 7)), [days]);
  const sum = (week: typeof days) => week.reduce((n, d) => n + d.volume, 0), top = Math.max(1, ...weeks.map(sum)), best = Math.max(1, ...days.map(d => d.volume));
  const week = weeks[picked]!, trained = week.filter(d => d.session).length;
  return <div className="cv mz" data-testid="canvas-train">
    {w.running ? null : <Options label="Day" className="mz-row mz-options" options={w.days} value={String(w.picked)} onChange={id => w.pick(Number(id))}/>}
    <div className="mz-wall">{w.lifts.map((l, i) => <section key={l.id} data-off={!l.sets || undefined} style={{ "--shade": `${8 + i / Math.max(1, w.lifts.length - 1) * 30}%` } as CSSProperties}>
      <p><b>{l.name}</b><small>{l.sets ? <>{l.reps} reps{l.last ? `, last ${l.last}` : ""}</> : "Left out today"}</small></p>
      <div>{Array.from({ length: l.sets }, (_, n) => <button key={n} type="button" data-done={n < l.done || undefined} disabled={!!w.running} aria-label={n + 1 === l.sets ? `${l.name}: take away set ${n + 1}` : `${l.name}: ${n + 1} sets`} onClick={() => w.setCount(l.id, n + 1 === l.sets ? n : n + 1)}>{n + 1}</button>)}
        {w.running ? null : <button type="button" className="mz-more" aria-label={`${l.name}: add a set`} disabled={l.sets >= 10} onClick={() => w.setCount(l.id, l.sets + 1)}><Icon name="plus" size={16}/></button>}</div>
    </section>)}
      <button type="button" className="mz-start" disabled={!w.sets} onClick={w.start}><b>{w.running ? "Resume" : "Start"}</b><span>{w.sets} sets<br/>about {w.minutes} min</span></button>
    </div>
    <TrainLinks workout={w}/>
    <div className="mz-say"><p>{picked === 11 ? "This week" : `Week of ${formatDate(new Date(week[0]!.day + "T12:00"), { month: "short", day: "numeric" })}`}</p>
      <p className="mz-big"><Swap id={String(picked)}><Val unit={unitLabel(unit)}>{formatAmount(Math.round(sum(week)))}</Val></Swap></p><p className="mz-key-line"><span>{trained} {trained === 1 ? "workout" : "workouts"}</span></p></div>
    <div className="mz-weeks" role="radiogroup" aria-label="Week">{weeks.map((wk, i) => <button key={wk[0]!.day} type="button" role="radio" aria-checked={i === picked} aria-label={`Week of ${dayName(wk[0]!.day)}, ${formatAmount(Math.round(sum(wk)))} ${unitLabel(unit)}`} onClick={() => { haptic("selection"); setPicked(i); }}>
      {wk.filter(d => d.volume).map(d => <i key={d.day} style={{ height: `${d.volume / top * 100}%` }}/>)}</button>)}</div>
    <div className="mz-week mz-week--lift">{week.map((d, i) => <button key={d.day} type="button" disabled={!d.session} aria-label={`${dayName(d.day, "long")}, ${d.session ? `${formatAmount(Math.round(d.volume))} ${unitLabel(unit)}` : "rest"}`} onClick={() => open(d.session!.id)}><Tank level={d.volume / best}><small>{names[(i + 1) % 7]}</small><b>{Number(d.day.slice(8))}</b></Tank></button>)}</div>
    <div className="cv-flat"><WeekCard/><HistoryCard/></div>
  </div>;
}
