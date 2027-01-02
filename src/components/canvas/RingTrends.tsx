import { useMemo, useState, type ReactNode } from "react";
import { formatDate, weekdayNames } from "../../i18n";
import { addDays, formatShort, relativeDay, relativeLabel, todayKey } from "../../lib/dates";
import { formatGlucose, summarizeGlucose } from "../../lib/glucose";
import { haptic } from "../../lib/haptics";
import { TileSkinContext, TrendTile } from "../trends/TrendTile";
import { StepUnder } from "../dither/StepUnder";
import { smoothPath } from "../trends/StockLine";
import { Icon } from "../ui/Icon";
import { dayName, mean, useMetrics, whole, type Metric, type RangeId } from "./data";
import { TrendsCapsule } from "./DateCapsule";
import { Chips, useScrub } from "./kit";
import { MoreTrends } from "./parts";
import { Macros, paint, Ring, type Had } from "./ring";
import { eatenSlices } from "./stack";
import type { TrendsCanvas } from "./slot";

/** Trends in the Ring language: the same card as Today, but for the average day, with the days it is made of under it. Slide over the days and the
 *  ring shows that one. Below it weight, sleep and lifting in one grid, then the shipped Lifts, Consistency and Muscle focus. A tap opens the card
 *  the shipped squares open: they are those squares, drawn as a row or a button. */

/** A shipped square that looks like part of this page. */
function As({ card, kind, label, face, above }: { card: ReactNode; kind: "cvg-line" | "cvg-more" | "cvg-text"; label?: string; face?: ReactNode; above?: ReactNode }) {
  return <TileSkinContext.Provider value={{ className: `${kind} cvg-tap`, label, face, above, ghost: inside => <span className="cv cvg-ghost"><span className={kind}>{inside}</span></span> }}>{card}</TileSkinContext.Provider>;
}
/** The food cards are about the day in the date bar, not the average behind them. */
const When = ({ date, score }: { date: string; score?: number | null }) => <p className="cv cvg-when"><b>{relativeLabel(date)}</b>{relativeDay(date) ? <span> {formatShort(date)}</span> : null}{score == null ? null : <em>Score <b>{score}</b> of 100</em>}</p>;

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
        {eatenSlices(b.energy, FOOD.map(([id]) => ({ id, eaten: b[id] }))).reverse().map(s => <u key={s.id} className="dth-up" data-macro={s.id} style={{ flexGrow: s.to - s.from, background: paint(s.id) }}/>)}</i></span>)}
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
        : p.cards.macros ? <As card={p.cards.macros} kind="cvg-text" label="Macros" face={<>Macros<Icon name="chevronRight" size={16}/></>} above={<When date={p.date}/>}/> : null}</header>
    <div className="cvg-row"><Ring dither kcal={show.energy} goal={goals?.energy ?? null} macros={macros} eaten={one && p.span !== "84" ? "eaten" : "a day"} said={one && p.span !== "84" ? "calories eaten" : "calories on an average day"}/>
      <div className="cvg-side"><Macros of={macros}/>{p.cards.micros ? <As card={p.cards.micros} kind="cvg-more" label="Score & vitamins" face={<>Score &amp; vitamins<Icon name="chevronRight" size={16}/></>} above={<When date={p.date} score={p.score.score}/>}/> : null}</div></div>
    <Bars bins={bins} goal={goals?.energy ?? null} picked={picked} onPick={i => setPicked(i)}/>
  </section>;
}

/** The shape of a metric, small: a line for weight, bars for the rest. */
function Spark({ m }: { m: Pick<Metric, "values" | "kind"> }) {
  const W = 72, H = 32, all = m.values.length > 30 ? Array.from({ length: 12 }, (_, i) => mean(m.values.slice(i * 7, i * 7 + 7))) : m.values, known = all.filter((v): v is number => v != null);
  if (!known.length) return <span/>;
  const low = m.kind === "line" ? Math.min(...known) : 0, high = Math.max(...known), y = (v: number) => H - 4 - (high === low ? .5 : (v - low) / (high - low)) * (H - 8);
  if (m.kind === "line") { const x = (i: number) => 4 + i / Math.max(1, all.length - 1) * (W - 8), at = all.flatMap((v, i) => v == null ? [] : [{ x: x(i), y: y(v) }]), last = at.at(-1)!;
    return <span className="cvg-spark"><StepUnder fine runs={[at]} bottom={H} color="var(--cv-ink)"/><svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true"><path d={smoothPath(at)}/><circle cx={last.x} cy={last.y} r="4"/></svg></span>; }
  const step = W / all.length, wide = Math.max(1.5, step - Math.max(1, step * .3));
  return <span className="cvg-spark" aria-hidden="true">{all.map((v, i) => v ? <i key={i} className="dth-up-fine" style={{ left: i * step + (step - wide) / 2, width: wide, height: Math.max(2, v / high * H), borderRadius: Math.min(2, wide / 2) }}/> : null)}</span>;
}

/** What a row says is also its name out loud, in the same order, so Voice Control finds it by the words on it. */
function Line({ name, card, note, value, unit, spark }: { name: string; card: ReactNode; note: string; value: string; unit?: string; spark?: Pick<Metric, "values" | "kind"> }) {
  return <li><As card={card} kind="cvg-line" label={[name, note, `${value} ${unit ?? ""}`.trim()].filter(Boolean).join(" ")} face={<>
    <span>{name} <small>{note}</small></span>{" "}{spark ? <Spark m={spark}/> : <span/>}<b>{value}{unit ? <> <small>{unit}</small></> : null}</b><Icon name="chevronRight" size={16}/></>}/></li>;
}
const GLUCOSE: Partial<Record<TrendsCanvas["glucose"]["status"], string>> = { disconnected: "Connect Apple Health", loading: "", unavailable: "In the iPhone app", denied: "No access" };

function Body(p: TrendsCanvas & { span: Span }) {
  const { metrics } = useMetrics(p, p.span);
  const unit = (m: Metric) => m.id === "weight" ? p.imperial ? "lb" : "kg" : m.unit;
  const moved = (m: Metric) => { const by = m.change ?? 0, before = (m.headline ?? 0) - by, size = m.id === "training" ? before ? `${whole(Math.abs(by) / before * 100)}%` : "" : m.id === "sleep" ? `${Math.round(Math.abs(by))} min` : `${m.format(Math.abs(by))} ${unit(m)}`;
    return m.headline == null || m.change == null || !size ? "No change yet" : /^0(%| )/.test(size) ? "No change" : `${by < 0 ? "Down" : "Up"} ${size}`; };
  const row = (id: Metric["id"], name: string, card: ReactNode) => {
    const m = metrics.find(x => x.id === id), none = !m || m.headline == null || id === "training" && !m.headline, off = id === "sleep" && !p.healthOn;
    const note = off ? "Connect Apple Health" : m ? moved(m) : "", value = none ? "–" : m.format(m.headline!), of = none || id === "sleep" ? "" : unit(m!);
    return card ? <Line name={name} card={card} note={note} value={off ? "" : value} unit={of} spark={m}/> : null;
  };
  const sugar = () => {
    const { status, readings, daily } = p.glucose, by = new Map(daily.map(d => [d.date, d.avgMgDl])), average = status === "ok" ? summarizeGlucose(readings).averageMgDl : null, today = todayKey();
    return average == null ? <Line name="Glucose" card={p.cards.glucose} note={GLUCOSE[status] ?? "No readings yet"} value=""/>
      // An average, never a "current" number: readings arrive late. The card says when the newest was taken.
      : <Line name="Glucose" card={p.cards.glucose} note="14-day avg" value={formatGlucose(average, p.glucoseUnit)} unit={p.glucoseUnit} spark={{ kind: "line", values: Array.from({ length: 14 }, (_, i) => by.get(addDays(today, i - 13)) ?? null) }}/>;
  };
  return <section className="cv-card cvg-card" aria-label="Body and training">
    <header><h2>Body and training</h2><button type="button" className="cvg-text" onClick={e => p.logWeight(e.currentTarget)}><Icon name="plus" size={16}/>Log weight</button></header>
    <ul className="cvg-rows">{row("weight", "Weight", p.cards.weight)}{row("sleep", "Sleep", p.cards.sleep)}
      {p.cards.glucose ? sugar() : null}
      {p.cards.training ? row("training", "Lifted", <TrendTile id="training" testId="trends-lifted" title="Training and your body" label="" scope="tr trends-focus cvg-overlay" expanded={() => p.cards.training}>{null}</TrendTile>) : null}</ul>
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
