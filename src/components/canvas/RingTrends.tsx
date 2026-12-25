import { useMemo, useState } from "react";
import { formatDate, weekdayNames } from "../../i18n";
import { addDays, todayKey } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { useAppState } from "../../state/AppStateContext";
import { Icon } from "../ui/Icon";
import { dayName, mean, useMetrics, whole, type Metric, type RangeId } from "./data";
import { TrendsCapsule } from "./DateCapsule";
import { Chips, useScrub } from "./kit";
import { MoreTrends } from "./parts";
import { Behind, Macros, paint, Ring, type Had } from "./ring";
import { eatenSlices } from "./stack";
import type { TrendsCanvas } from "./slot";

/** Trends in the Ring language: the same card as Today, but for the average day, with the days it is made of under it. Slide over the days and the
 *  ring shows that one. Below it weight, sleep and lifting in one grid, then the shipped Lifts, Consistency and Muscle focus. */

const SPANS = [["7", "7 days"], ["30", "30 days"], ["84", "12 weeks"]] as const satisfies readonly (readonly [RangeId, string])[];
type Span = (typeof SPANS)[number][0];
const FOOD = [["protein", "Protein"], ["carbohydrates", "Carbs"], ["totalFat", "Fat"]] as const;
interface Plate { energy: number | null; protein: number | null; carbohydrates: number | null; totalFat: number | null }
/** One bar: a day, or a week's average day over 12 weeks. */
interface Bin extends Plate { key: string; said: string; title: string; logged: number }

const average = (days: readonly Plate[]): Plate => ({ energy: mean(days.map(d => d.energy)), protein: mean(days.map(d => d.protein)), carbohydrates: mean(days.map(d => d.carbohydrates)), totalFat: mean(days.map(d => d.totalFat)) });

function useFood({ date, history }: TrendsCanvas, span: Span) {
  return useMemo(() => {
    const n = Number(span), days = Array.from({ length: n }, (_, i) => { const key = addDays(date, i - n + 1), t = history.get(key); return { key, energy: t?.energy.sum || null, protein: t?.protein.sum ?? null, carbohydrates: t?.carbohydrates.sum ?? null, totalFat: t?.totalFat.sum ?? null }; });
    const logged = days.filter(d => d.energy != null), done = logged.filter(d => d.key !== todayKey());
    // Today is still going, so it stays out of the average until it is all there is.
    const counted = done.length ? done : logged;
    const bins: Bin[] = span !== "84" ? days.map(d => ({ ...d, title: dayName(d.key), said: dayName(d.key, "long"), logged: d.energy == null ? 0 : 1 }))
      : Array.from({ length: 12 }, (_, i) => { const week = days.slice(i * 7, i * 7 + 7), some = week.filter(d => counted.includes(d)), from = formatDate(new Date(week[0]!.key + "T12:00"), { month: "short", day: "numeric" });
        return { key: week[0]!.key, title: `Week of ${from}`, said: `Week of ${from}, average day`, logged: some.length, ...average(some) }; });
    return { bins, all: average(counted), logged: counted.length };
  }, [date, history, span]);
}

/** The days, each a stack in the ring's colors. The finger's place picks one; the dashed line is the goal. */
function Bars({ bins, goal, picked, onPick }: { bins: readonly Bin[]; goal: number | null; picked: number | null; onPick: (i: number) => void }) {
  const top = Math.max(goal ?? 0, ...bins.map(b => b.energy ?? 0), 1), at = picked ?? bins.length - 1, days = weekdayNames("short");
  const scrub = useScrub({ count: bins.length, value: picked ?? -1, onChange: onPick, slots: true });
  const day = (key: string) => new Date(key + "T12:00"), short = (key: string) => formatDate(day(key), { month: "short", day: "numeric" });
  return <div className="cvg-days" data-goal={goal ? "" : undefined}>
    <div {...scrub} className="cvg-bars" aria-valuenow={at} aria-label={bins.length === 12 ? "Weeks" : "Days"} aria-valuetext={picked == null ? "Average day" : `${bins[at]!.said}: ${bins[at]!.energy == null ? "nothing logged" : `${whole(bins[at]!.energy!)} calories`}`} data-picked={picked == null ? undefined : ""} data-many={bins.length > 12 || undefined}>
      {bins.map((b, i) => <span key={b.key} data-on={picked === i || undefined}><i style={{ height: `${(b.energy ?? 0) / top * 100}%` }}>
        {eatenSlices(b.energy, FOOD.map(([id]) => ({ id, eaten: b[id] }))).reverse().map(s => <u key={s.id} data-macro={s.id} style={{ flexGrow: s.to - s.from, background: paint(s.id) }}/>)}</i></span>)}
      {goal ? <em style={{ bottom: `${goal / top * 100}%` }}><small>Goal</small></em> : null}
    </div>
    <p className="cvg-axis" aria-hidden="true">{bins.length === 7 ? bins.map((b, i) => <span key={b.key} data-on={picked === i || undefined}>{days[day(b.key).getDay()]!.slice(0, 1)}<i>{days[day(b.key).getDay()]!.slice(1)}</i></span>)
      : <><span>{short(bins[0]!.key)}</span><span><i>{bins.length === 12 ? "week by week" : "day by day"}</i></span><span>{bins.length === 12 ? "this week" : short(bins.at(-1)!.key)}</span></>}</p>
  </div>;
}

function Food(p: TrendsCanvas & { span: Span }) {
  const { bins, all, logged } = useFood(p, p.span), [picked, setPicked] = useState<number | null>(null);
  const one = picked == null ? null : bins[picked]!, show: Plate = one ?? all, goals = p.goals, any = (show.energy ?? 0) > 0;
  const macros: Had[] = FOOD.map(([id, name]) => ({ id, name, grams: show[id] ?? (any ? null : 0), goal: goals?.[id] || null }));
  const count = one ? one.logged : logged, note = one && p.span !== "84" ? (one.logged ? null : "Nothing logged") : count ? `${count} ${count === 1 ? "day" : "days"} logged` : "Nothing logged";
  return <section className="cv-card cvg-card" aria-label={one ? one.said : "Average day"}>
    <header><h2>{one ? one.title : "Average day"}</h2>{note ? <span>{note}</span> : null}
      {one ? <button type="button" className="cvg-text" onClick={() => { haptic("selection"); setPicked(null); }}>Show average</button>
        : <button type="button" className="cvg-text" onClick={e => p.open("macros", e.currentTarget)}>Macros<Icon name="chevronRight" size={16}/></button>}</header>
    <div className="cvg-row"><Ring kcal={show.energy} goal={goals?.energy ?? null} macros={macros} eaten={one && p.span !== "84" ? "eaten" : "a day"} said={one && p.span !== "84" ? "calories eaten" : "calories on an average day"}/>
      <div className="cvg-side"><Macros of={macros}/><Behind onOpen={from => p.open("micros", from)}/></div></div>
    <Bars bins={bins} goal={goals?.energy ?? null} picked={picked} onPick={i => setPicked(i)}/>
  </section>;
}

/** The shape of a metric, small: a line for weight, bars for the rest. */
function Spark({ m }: { m: Metric }) {
  const W = 88, H = 32, all = m.values.length > 30 ? Array.from({ length: 12 }, (_, i) => mean(m.values.slice(i * 7, i * 7 + 7))) : m.values, known = all.filter((v): v is number => v != null);
  if (!known.length) return <span/>;
  const low = m.kind === "line" ? Math.min(...known) : 0, high = Math.max(...known), y = (v: number) => H - 4 - (high === low ? .5 : (v - low) / (high - low)) * (H - 8);
  if (m.kind === "line") { const x = (i: number) => 4 + i / Math.max(1, all.length - 1) * (W - 8), at = all.flatMap((v, i) => v == null ? [] : [`${x(i).toFixed(1)} ${y(v).toFixed(1)}`]), last = at.at(-1)!.split(" ");
    return <svg className="cvg-spark" viewBox={`0 0 ${W} ${H}`} aria-hidden="true"><path d={`M${at.join("L")}`}/><circle cx={last[0]} cy={last[1]} r="4"/></svg>; }
  const step = W / all.length, wide = Math.max(1.5, step - Math.max(1, step * .3));
  return <svg className="cvg-spark" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">{all.map((v, i) => v ? <rect key={i} x={i * step + (step - wide) / 2} width={wide} height={Math.max(2, v / high * H)} y={H - Math.max(2, v / high * H)} rx={Math.min(2, wide / 2)}/> : null)}</svg>;
}

function Body(p: TrendsCanvas & { span: Span }) {
  const { metrics } = useMetrics(p, p.span), { dispatch } = useAppState();
  const go: Partial<Record<Metric["id"], (from: HTMLButtonElement) => void>> = { weight: from => p.open("weight", from), sleep: from => p.open("sleep", from), training: () => dispatch({ type: "navigate", view: "recommendations" }) };
  const unit = (m: Metric) => m.id === "weight" ? p.imperial ? "lb" : "kg" : m.unit;
  const moved = (m: Metric) => { const by = m.change ?? 0, before = (m.headline ?? 0) - by, size = m.id === "training" ? before ? `${whole(Math.abs(by) / before * 100)}%` : "" : m.id === "sleep" ? `${Math.round(Math.abs(by))} min` : `${m.format(Math.abs(by))} ${unit(m)}`;
    return m.headline == null || m.change == null || !size ? "No change yet" : /^0(%| )/.test(size) ? "No change" : `${by < 0 ? "Down" : "Up"} ${size}`; };
  return <section className="cv-card cvg-card" aria-label="Body and training">
    <header><h2>Body and training</h2><button type="button" className="cvg-text" onClick={e => p.logWeight(e.currentTarget)}><Icon name="plus" size={16}/>Log weight</button></header>
    <ul className="cvg-rows">{metrics.filter(m => go[m.id]).map(m => <li key={m.id}><button type="button" onClick={e => go[m.id]!(e.currentTarget)}>
        <span>{m.id === "training" ? "Lifted" : m.name}<small>{moved(m)}</small></span><Spark m={m}/>
        <b>{m.headline == null || m.id === "training" && !m.headline ? "–" : m.id === "sleep" ? m.format(m.headline) : <>{m.format(m.headline)} <small>{unit(m)}</small></>}</b><Icon name="chevronRight" size={16}/></button></li>)}
      {p.healthOn ? null : <li><button type="button" onClick={p.connectHealth}><span>Sleep<small>Connect Apple Health</small></span><span/><b/><Icon name="chevronRight" size={16}/></button></li>}</ul>
  </section>;
}

export function RingTrends(p: TrendsCanvas) {
  const [span, setSpan] = useState<Span>("7");
  return <><TrendsCapsule preview={p.preview}/>
    <div className="cv cvg-trends" data-testid="canvas-trends">
      <Chips label="Time" options={SPANS} value={span} onChange={x => { haptic("selection"); setSpan(x); }}/>
      <Food key={span + p.date} {...p} span={span}/>
      <Body {...p} span={span}/>
    </div>
    <div className="cvg-tiles"><MoreTrends weight={p.weight} cards/></div></>;
}
