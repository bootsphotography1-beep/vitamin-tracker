import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { formatDate, formatNumber, msg, useT } from "../../i18n";
import { addDays } from "../../lib/dates";
import { formatSleepDuration, type MergedWeightPoint } from "../../lib/bodyMetrics";
import { readAppleHealthSleep } from "../../lib/appleHealth";
import { haptic } from "../../lib/haptics";
import { trainingBodyOverlay, type DaySplit, type TrendRange } from "../../lib/train/engines";
import { exerciseLabel } from "../../lib/train/exerciseLabel";
import { weekStart } from "../../lib/train/stats";
import { average, fillDays, liftGrowth, liftTrend, LIFT_METRICS, rankedLifts, recentWeeks, trainedDays, twelveMonths, weeklyVolumes, type LiftMetric } from "../../lib/train/trendsView";
import type { WeightUnit, WorkoutSession } from "../../lib/train/types";
import { convert, formatAmount, roundHalf, unitLabel } from "../../lib/train/units";
import { ChartsDetailShell } from "../ChartsDetailPages";
import { useAlreadyShown } from "../motion/alreadyShown";
import { SlideStackView } from "../motion/SlideStackView";
import { evenPoints, smoothPath, StockLine } from "../trends/StockLine";
import { TrendTile } from "../trends/TrendTile";
import { StepFill } from "../dither/StepFill";
import { StepUnder } from "../dither/StepUnder";
import { Icon } from "../ui/Icon";
import { PushedPage } from "../ui/PushedPage";
import { ExerciseThumb } from "./ExerciseThumb";
import { routeKey, TrainNavContext, type TrainNav, type TrainRoute } from "./nav";
import { PAGES } from "./pages";
import { PillTabs } from "./PillTabs";
import { useTraining } from "./TrainingContext";
import { weekRange } from "./weekRange";
import "./trendsTraining.css";

type T = ReturnType<typeof useT>;
const shortDay = (day: string) => formatDate(new Date(day + "T12:00"), { month: "short", day: "numeric" });
const longDay = (day: string) => formatDate(new Date(day + "T12:00"), { weekday: "short", month: "short", day: "numeric" });

function metricLabel(t: T, metric: LiftMetric) {
  return { top: t("Top set"), e1rm: t("Est. 1RM"), perSet: t("Per set"), reps: t("Max reps"), bw: t("% BW") }[metric];
}
function metricText(t: T, metric: LiftMetric, value: number, unit: WeightUnit) {
  if (metric === "reps") return t("{reps, plural, one {# rep} other {# reps}}", { reps: value });
  if (metric === "bw") return t("{percent}% BW", { percent: formatNumber(Math.round(value)) });
  return t("{amount} {unit}", { amount: formatAmount(value), unit: unitLabel(unit) });
}

/** A change in percent, signed: "+8%", "−3%", "0%". */
const percent = (value: number) => formatNumber(value / 100, { style: "percent", maximumFractionDigits: 0, signDisplay: "exceptZero" }).replace("-", "−");

function Spark({ values }: { values: readonly number[] }) {
  if (values.length < 2) return <span className="tr-spark"/>;
  const low = Math.min(...values), span = Math.max(...values) - low || 1;
  const line = values.map((v, i) => ({ x: 2 + i / (values.length - 1) * 52, y: 20 - (v - low) / span * 17 }));
  return <span className="tr-spark"><StepUnder fine runs={[line]} bottom={24} color="var(--tr-green)"/>
    <svg viewBox="0 0 56 24" aria-hidden="true"><path d={smoothPath(line)} pathLength={1}/></svg></span>;
}

/** Holds a card's drawing until it scrolls into view, so the motion is seen. */
function useSeen<E extends HTMLElement>() {
  const ref = useRef<E>(null);
  const [seen, setSeen] = useState(useAlreadyShown());
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    if (typeof IntersectionObserver !== "function") { setSeen(true); return; }
    const io = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) { io.disconnect(); setSeen(true); } }, { threshold: .2 });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return { ref, seen };
}

/* ── Lifts ────────────────────────────────────────────────────────────── */

const WEEKS = 12, FIRST_LIFTS = 5;
type Weight = readonly Pick<MergedWeightPoint, "date" | "kg">[];

/** A square with one line for how the main lifts are going; it opens into volume and every lift. */
export function LiftsCard({ weight }: { weight: Weight }) {
  const t = useT();
  const { data, today } = useTraining();
  const unit = data.settings.unit;
  const [open, setOpen] = useState<{ id: string; metric: LiftMetric } | null>(null);
  const growth = useMemo(() => liftGrowth(data.sessions, today, unit, "top", weight), [data.sessions, today, unit, weight]);
  const any = useMemo(() => rankedLifts(data.sessions, today).length > 0, [data.sessions, today]);
  const change = growth.length ? Math.round(growth.at(-1)!.value - 100) : null;
  const empty = any ? t("Needs two workouts") : t("No lifts yet");
  return <>
    <TrendTile id="lifts" testId="trends-lifts" title={t("Lifts")} scope="tr trends-focus"
      label={change == null ? `${t("Lifts")}, ${empty}` : `${t("Lifts")}, ${percent(change)}, ${t("Change over 3 months")}`}
      expanded={() => <LiftsDetail weight={weight} onOpenLift={(id, metric) => setOpen({ id, metric })}/>}>
      {change == null ? <span className="tr-tile-empty">{empty}</span> : <>
        <span className="tt-plot"><StockLine Fill={StepFill} color="var(--tr-green)" points={evenPoints(growth.map(g => g.value))}/></span>
        <span className="tt-note tr-tile-growth" data-up={change > 0}>{percent(change)}</span>
      </>}
    </TrendTile>
    <PushedPage open={!!open} onClose={() => setOpen(null)}>{open && <LiftTrendPage key={open.id} exerciseId={open.id} weight={weight} startMetric={open.metric} onClose={() => setOpen(null)}/>}</PushedPage>
  </>;
}

function LiftsDetail({ weight, onOpenLift }: { weight: Weight; onOpenLift: (id: string, metric: LiftMetric) => void }) {
  const t = useT();
  const { data, today } = useTraining();
  const unit = data.settings.unit;
  const [metric, setMetric] = useState<LiftMetric>("top");
  const [picked, setPicked] = useState<number | null>(null);
  const [week, setWeek] = useState(WEEKS - 1);
  const [all, setAll] = useState(false);
  // The bars start folded and grow once the card has opened around them.
  const [grown, setGrown] = useState(false);
  useEffect(() => { const timer = window.setTimeout(() => setGrown(true), 160); return () => window.clearTimeout(timer); }, []);
  const weeks = useMemo(() => weeklyVolumes(data.sessions, today, unit, WEEKS), [data.sessions, today, unit]);
  const lifts = useMemo(() => rankedLifts(data.sessions, today), [data.sessions, today]);
  const growth = useMemo(() => liftGrowth(data.sessions, today, unit, metric, weight), [data.sessions, today, unit, metric, weight]);
  const hasLine = useMemo(() => liftGrowth(data.sessions, today, unit, "top", weight).length > 0, [data.sessions, today, unit, weight]);
  const trends = useMemo(() => lifts.map(id => ({ id, values: liftTrend(data.sessions, id, "3M", today, unit, metric, weight).map(p => p.value) })),
    [lifts, data.sessions, today, unit, metric, weight]);
  if (!lifts.length) return <p className="tr-trend-note">{t("Finish a workout and your volume and lifts start here.")}</p>;
  const max = Math.max(1, ...weeks.map(w => w.volume));
  const shown = weeks[week];
  const at = picked != null && growth[picked] ? growth[picked] : growth.at(-1);
  const row = ({ id, values }: { id: string; values: number[] }) => {
    const last = values.at(-1), change = values.length > 1 ? roundHalf(last! - values[0]) : 0;
    return <li key={id}><button type="button" onClick={() => { haptic("selection"); onOpenLift(id, metric); }}>
      <ExerciseThumb exerciseId={id} size={36}/>
      <span className="tr-trend-name">{exerciseLabel(id)}</span>
      <Spark key={metric} values={values}/>
      <span key={`now-${metric}`} className="tr-trend-now tr-swap"><b>{last == null ? "–" : metricText(t, metric, last, unit)}</b>
        {change !== 0 && <small data-up={change > 0}>{change > 0 ? "+" : "−"}{formatAmount(Math.abs(change))}{metric === "bw" ? "%" : metric === "reps" ? "" : ` ${unitLabel(unit)}`}</small>}</span>
    </button></li>;
  };
  return <div className="tt-stack tr-lifts-detail">
    <PillTabs label={t("Lift number")} testId="trends-lift-metric" value={metric} onChange={next => { setPicked(null); setMetric(next); }}
      items={LIFT_METRICS.map(id => ({ id, label: metricLabel(t, id) }))}/>
    <div className="tr-lift-growth" data-tall={hasLine || undefined}>
      {at ? <>
        <div key={metric} className="tr-swap">
          <p className="tt-headline" data-testid="trends-lift-growth">{percent(Math.round(at.value - 100))}</p>
          <p className="tt-sub">{t("All lifts")} · {picked == null ? t("Change over 3 months") : weekRange(weekStart(at.date))}</p>
        </div>
        <div className="tr-big-line"><StockLine Fill={StepFill} color="var(--tr-green)" drawKey={metric} picked={picked} onPick={setPicked} label={t("All lifts")}
          points={evenPoints(growth.map(g => g.value))}/></div>
        <div className="tt-axis"><span>{shortDay(growth[0].date)}</span><span>{shortDay(today)}</span></div>
      </> : <p key={metric} className="tr-trend-note tr-swap">{metric === "bw" && !weight.length ? t("Log your weight to see this lift against it.") : t("One workout in this range. The line starts with the next one.")}</p>}
    </div>
    <div className="tr-lift-volume">
      <p className="tr-trend-value"><strong>{formatNumber(shown.volume)}</strong> {unitLabel(unit)}</p>
      <p className="tr-trend-note">{t("Volume, {range}", { range: weekRange(shown.start) })} · {t("{count, plural, one {# workout} other {# workouts}}", { count: shown.workouts })}</p>
      <div className="tr-trend-bars" role="group" aria-label={t("Weekly volume")}>
        {weeks.map((w, i) => <button key={w.start} type="button" aria-pressed={week === i} onClick={() => { if (week !== i) haptic("selection"); setWeek(i); }}
          aria-label={t("{range}, {amount} {unit}", { range: weekRange(w.start), amount: formatNumber(w.volume), unit: unitLabel(unit) })}>
          <i className="dth-up" style={{ height: `${grown ? Math.max(3, w.volume / max * 100) : 0}%`, transitionDelay: `${i * 22}ms` }}/></button>)}
      </div>
    </div>
    <div>
      <ul className="tr-trend-lifts">{trends.slice(0, FIRST_LIFTS).map(row)}</ul>
      {trends.length > FIRST_LIFTS && <div className="tr-more" data-open={all}><ul className="tr-trend-lifts">{trends.slice(FIRST_LIFTS).map(row)}</ul></div>}
      <div className="tr-trend-under"><small>{t("Change over 3 months")}</small>
        {lifts.length > FIRST_LIFTS && <button type="button" className="tr-trend-all" aria-expanded={all} onClick={() => { haptic("light"); setAll(a => !a); }}>
          {all ? t("Show fewer") : t("Show all {count}", { count: lifts.length })}</button>}</div>
    </div>
  </div>;
}

const RANGES: readonly TrendRange[] = ["1M", "3M", "1Y", "all"];
/** One lift over a month, three months, a year or everything. */
function LiftTrendPage({ exerciseId, weight, startMetric, onClose }: { exerciseId: string; weight: Weight; startMetric: LiftMetric; onClose: () => void }) {
  const t = useT();
  const { data, today } = useTraining();
  const unit = data.settings.unit;
  const [range, setRange] = useState<TrendRange>("3M");
  const [metric, setMetric] = useState<LiftMetric>(startMetric);
  const [picked, setPicked] = useState<number | null>(null);
  const [session, setSession] = useState<string | null>(null);
  const points = useMemo(() => liftTrend(data.sessions, exerciseId, range, today, unit, metric, weight), [data.sessions, exerciseId, range, today, unit, metric, weight]);
  useEffect(() => setPicked(null), [range, metric]);
  const time = (day: string) => new Date(day + "T12:00").getTime();
  const from = points.length ? time(points[0].date) : 0, span = points.length ? time(points.at(-1)!.date) - from || 1 : 1;
  const now = picked != null ? points[picked] : points.at(-1);
  const change = now && points.length > 1 ? roundHalf(now.value - points[0].value) : 0;
  const best = points.length ? points.reduce((a, b) => b.value > a.value ? b : a) : null;
  const label = { "1M": t("1M"), "3M": t("3M"), "1Y": t("1Y"), all: t("All") };
  return <ChartsDetailShell title={msg("Lift progress")} testId="lift-trend-page" onClose={onClose}>
    <div className="tr trends-focus tr-lift-page">
      <div className="tr-lift-page-name"><ExerciseThumb exerciseId={exerciseId} size={48}/><h3>{exerciseLabel(exerciseId)}</h3></div>
      <PillTabs label={t("Lift number")} value={metric} onChange={setMetric} items={LIFT_METRICS.map(id => ({ id, label: metricLabel(t, id) }))}/>
      <div className="tr-card tr-focus tr-trend">
        {now ? <>
          <div><p className="tr-trend-value"><strong>{metricText(t, metric, now.value, unit)}</strong></p>
            <p className="tr-trend-note">{longDay(now.date)}{change !== 0 && <> · <span data-up={change > 0}>{t("{change} since {date}", { change: `${change > 0 ? "+" : "−"}${metricText(t, metric, Math.abs(change), unit)}`, date: shortDay(points[0].date) })}</span></>}</p></div>
          {points.length > 1 ? <>
            <div className="tr-big-line"><StockLine Fill={StepFill} color="var(--tr-green)" drawKey={range + metric} picked={picked} onPick={setPicked}
              label={t("{exercise}, {metric}", { exercise: exerciseLabel(exerciseId), metric: metricLabel(t, metric) })}
              points={points.map(p => ({ x: (time(p.date) - from) / span, y: p.value }))}/></div>
            <div className="tr-trend-axis"><span>{shortDay(points[0].date)}</span><span>{shortDay(points.at(-1)!.date)}</span></div>
          </> : <p className="tr-trend-note">{t("One workout in this range. The line starts with the next one.")}</p>}
        </> : <p className="tr-trend-note">{metric === "bw" ? t("Log your weight to see this lift against it.") : t("No numbers for this lift in this range.")}</p>}
        <PillTabs label={t("Range")} testId="lift-trend-range" value={range} onChange={setRange} items={RANGES.map(id => ({ id, label: label[id] }))}/>
      </div>
      {best && <><h4>{t("Workouts")}</h4>
        <ul className="tr-card tr-focus tr-trend tr-lift-sessions">{[...points].reverse().slice(0, 8).map(p => <li key={p.sessionId}>
          <button type="button" onClick={() => { haptic("selection"); setSession(p.sessionId); }}><span>{longDay(p.date)}</span>
            <b>{metricText(t, metric, p.value, unit)}</b>{p === best && <small>{t("Best")}</small>}<Icon name="chevronRight" size={16}/></button></li>)}</ul></>}
    </div>
    <WorkoutPages id={session} onClose={() => setSession(null)}/>
  </ChartsDetailShell>;
}

/* ── Training next to weight, sleep and food ──────────────────────────── */

const DAYS = 56;
type Body = "weight" | "sleep" | "protein" | "energy";
export interface BodyHistory { get: (date: string) => { protein: { sum: number | null }; energy: { sum: number | null } } | undefined }

/** The tallest this block has been at this width, so an empty metric does not pull the page up under a finger. */
function useHeldHeight() {
  const ref = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState(0);
  useEffect(() => {
    const height = ref.current?.offsetHeight ?? 0;
    if (height > held) setHeld(height);
  });
  return { ref, style: held ? { minHeight: held } : undefined };
}

/** Eight weeks of one body or food trend, with the days that were trained and the week's volume under it. */
export function TrainingOverlayCard({ weight, history, healthOn, targets, imperial, end }: {
  weight: Weight; history: BodyHistory; healthOn: boolean; targets: { protein?: number | null; energy?: number | null }; imperial: boolean;
  /** The day Trends is showing. */
  end: string;
}) {
  const t = useT();
  const { data, today } = useTraining();
  const unit = data.settings.unit;
  const { ref, seen } = useSeen<HTMLElement>();
  const [body, setBody] = useState<Body>("weight");
  const [picked, setPicked] = useState<number | null>(null);
  const [nights, setNights] = useState<ReadonlyMap<string, number>>(new Map());
  const [sleepFor, setSleepFor] = useState("");
  const hold = useHeldHeight();
  const days = useMemo(() => Array.from({ length: DAYS }, (_, i) => addDays(end, i - DAYS + 1)), [end]);
  const trained = useMemo(() => trainedDays(data.sessions), [data.sessions]);
  const overlay = useMemo(() => trainingBodyOverlay(data.sessions, { from: days[0], to: end }, unit, {
    weight,
    sleep: healthOn ? [...nights].map(([date, minutes]) => ({ date, minutes })) : [],
    nutrition: days.filter(d => d !== today).map(date => {
      const day = history.get(date);
      return { date, proteinG: day?.protein.sum || null, kcal: day?.energy.sum || null,
        proteinTargetG: targets.protein, calorieTargetKcal: targets.energy };
    }),
  }), [data.sessions, days, end, unit, weight, healthOn, nights, history, today, targets.protein, targets.energy]);
  const weeks = overlay.weeks;
  // Eight weeks of nights is a long read, so it waits until sleep is the thing being looked at.
  useEffect(() => {
    if (body !== "sleep" || !healthOn) return;
    let live = true;
    void Promise.all(days.map(async d => [d, await readAppleHealthSleep(d, { passive: true }).catch(() => null)] as const))
      .then(rows => { if (live) { setNights(new Map(rows.flatMap(([d, m]) => m == null ? [] : [[d, m] as const]))); setSleepFor(days[0] + days.at(-1)); } });
    return () => { live = false; };
  }, [body, healthOn, days]);
  useEffect(() => setPicked(null), [body, end]);
  const values = useMemo(() => {
    if (body === "sleep") return healthOn ? nights : new Map<string, number>();
    if (body === "weight") return new Map([...weight].sort((a, b) => a.date.localeCompare(b.date)).map(w => [w.date, imperial ? convert(w.kg, "kg", "lb") : w.kg]));
    // Today's food is still being logged, so it would read as a dip.
    return new Map(days.filter(d => d !== today).flatMap(d => { const sum = history.get(d)?.[body].sum; return sum ? [[d, sum] as const] : []; }));
  }, [body, nights, weight, imperial, days, history, today, healthOn]);
  const line = useMemo(() => fillDays(days, values), [days, values]);
  const target = body === "protein" ? targets.protein : body === "energy" ? targets.energy : null;
  const text = (v: number) => body === "sleep" ? formatSleepDuration(v)
    : body === "weight" ? t("{amount} {unit}", { amount: formatNumber(Math.round(v * 10) / 10), unit: imperial ? "lb" : "kg" })
    : body === "protein" ? t("{amount} g", { amount: formatNumber(Math.round(v)) }) : t("{amount} kcal", { amount: formatNumber(Math.round(v)) });
  const on = days.filter(d => values.has(d) && trained.has(d)), off = days.filter(d => values.has(d) && !trained.has(d));
  const hit = (list: string[]) => list.filter(d => body === "protein" ? values.get(d)! >= target! * .95 : Math.abs(values.get(d)! - target!) <= target! * .1).length;
  const known = line.flatMap((v, i) => v == null ? [] : [i]);
  const at = picked != null && line[picked] != null ? picked : known.at(-1);
  const max = Math.max(1, ...weeks.map(w => w.weeklyVolume));
  const side = (title: string, list: string[], split: DaySplit) => {
    const metric = body === "sleep" ? split.sleepMinutes : body === "protein" ? split.proteinG : split.kcal;
    return <div><small>{title}</small><b>{metric.avg == null ? "–" : text(metric.avg)}</b>
      {target ? <small>{t("{hit} of {count} on target", { hit: hit(list), count: metric.n })}</small> : null}</div>;
  };
  // Where StockLine draws each value: it keeps 8% above the highest and 10% under the lowest.
  const readings = known.map(i => line[i]!), low = Math.min(...readings), high = Math.max(...readings);
  const height = (v: number) => high === low ? 50 : 8 + (1 - (v - low) / (high - low)) * 82;
  // Sleep is read a day at a time; until it arrives the card holds its space instead of saying there is none.
  const reading = body === "sleep" && healthOn && sleepFor !== days[0] + end;
  return <section ref={ref} className="tr-card tr-focus tr-trend tr-overlay" data-testid="trends-training-overlay" data-seen={seen} aria-label={t("Training and your body")}>
    <b className="tr-trend-title">{t("Training and your body")}</b>
    <PillTabs label={t("Compare training with")} testId="trends-overlay-metric" value={body} onChange={setBody}
      items={[{ id: "weight", label: t("Weight") }, { id: "sleep", label: t("Sleep") }, { id: "protein", label: t("Protein") }, { id: "energy", label: t("Calories") }]}/>
    <div ref={hold.ref} className="tr-overlay-body" style={hold.style}>
      {known.length > 1 && at != null ? <>
        <div key={body} className="tr-swap"><p className="tr-trend-value"><strong>{text(line[at]!)}</strong></p>
          <p className="tr-trend-note">{longDay(days[at])}{trained.has(days[at]) && <> · <span data-up="true">{t("Training day")}</span></>}</p></div>
        <div className="tr-overlay-plot">
          {seen && <>
            <StockLine Fill={StepFill} color="var(--tr-ink)" drawKey={body} picked={picked != null && known.includes(picked) ? known.indexOf(picked) : null}
              onPick={i => setPicked(known[i])} label={t("Last 8 weeks, with training days marked")}
              points={known.map(i => ({ x: i / (DAYS - 1), y: line[i]! }))}/>
            <span key={body} className="tr-overlay-dots" aria-hidden="true">{known.filter(i => trained.has(days[i])).map(i =>
              <i key={i} style={{ left: `${i / (DAYS - 1) * 100}%`, top: `${height(line[i]!)}%`, "--at": i / (DAYS - 1) } as CSSProperties}/>)}</span>
          </>}
        </div>
        <div className="tr-overlay-weeks" aria-label={t("Weekly volume")} role="img">{weeks.map((w, i) => <i key={w.weekStart}><b className="dth-up-fine" style={{ height: `${seen ? Math.max(4, w.weeklyVolume / max * 100) : 0}%`, transitionDelay: `${i * 30}ms` }}/></i>)}</div>
        <div className="tr-trend-axis"><span>{shortDay(days[0])}</span><span>{t("Volume each week")}</span><span>{shortDay(end)}</span></div>
        <div key={`sides-${body}`} className="tr-overlay-sides tr-swap" data-targets={!!(targets.protein || targets.energy) || undefined}>{body === "weight"
          ? <><div><small>{t("Weight in 8 weeks")}</small><b>{change(t, line[known.at(-1)!]! - line[known[0]]!, imperial ? "lb" : "kg")}</b></div>
            <div><small>{t("Average volume")}</small><b>{t("{amount} {unit} a week", { amount: formatNumber(Math.round(average(weeks.map(w => w.weeklyVolume)) ?? 0)), unit: unitLabel(unit) })}</b></div></>
          : <>{side(t("Training days"), on, overlay.trainingDays)}{side(t("Rest days"), off, overlay.restDays)}</>}</div>
      </> : reading ? null : <p key={body} className="tr-trend-note tr-trend-empty tr-swap">{body === "sleep" ? (healthOn ? t("No sleep in Apple Health for these weeks.") : t("Connect Apple Health to see sleep next to your training."))
        : body === "weight" ? t("Log your weight a few times to see it next to your training.") : t("Log a few days of food to see it next to your training.")}</p>}
    </div>
  </section>;
}
function change(t: T, value: number, unit: string) {
  const v = Math.round(value * 10) / 10;
  return t("{amount} {unit}", { amount: (v > 0 ? "+" : v < 0 ? "−" : "") + formatNumber(Math.abs(v)), unit });
}

/* ── Twelve months ────────────────────────────────────────────────────── */

/** Three months of training days in a square; the card holds the whole year, and a day opens its workout. */
export function ConsistencyCard() {
  const t = useT();
  const { data, health, today } = useTraining();
  const [open, setOpen] = useState<string | null>(null);
  const sessions = health?.sessions ?? data.sessions;
  const days = useMemo(() => recentWeeks(today, sessions, data.settings.unit), [today, sessions, data.settings.unit]);
  const count = days.filter(d => d.mark).length;
  const columns = days.length / 7;
  const dot = (d: (typeof days)[number], i: number) => <circle key={d.date} cx={Math.floor(i / 7) + .5} cy={i % 7 + .5} r=".38" data-mark={d.mark} data-later={d.later || undefined}
    data-today={d.date === today || undefined} style={d.mark === "lift" ? { opacity: .65 + .35 * d.intensity } : undefined}/>;
  return <>
    <TrendTile id="consistency" testId="trends-consistency" title={t("Consistency")} scope="tr trends-focus"
      label={`${t("Consistency")}, ${t("{count, plural, one {# training day in 3 months} other {# training days in 3 months}}", { count })}`}
      expanded={() => <Year sessions={sessions} onOpen={setOpen}/>}>
      <span className="tt-plot tr-quarter">
        <svg viewBox={`0 0 ${columns} 7`} aria-hidden="true">
          {days.map((d, i) => d.mark ? null : dot(d, i))}
          {days.map((d, i) => d.date === today && <circle key="today" className="tr-quarter-today" cx={Math.floor(i / 7) + .5} cy={i % 7 + .5} r=".48"/>)}
        </svg>
        {/* Trained days on their own, so the days without training stay plain. */}
        <svg className="dth-flat" viewBox={`0 0 ${columns} 7`} aria-hidden="true">{days.map((d, i) => d.mark ? dot(d, i) : null)}</svg>
      </span>
      <span className="tt-note tr-tile-count">{t("{count, plural, one {# day} other {# days}}", { count })}</span>
    </TrendTile>
    <WorkoutPages id={open} onClose={() => setOpen(null)}/>
  </>;
}

/** A year of training days. Tap one to open that workout. */
function Year({ sessions, onOpen }: { sessions: readonly WorkoutSession[]; onOpen: (sessionId: string) => void }) {
  const t = useT();
  const { data, today } = useTraining();
  const [tapped, setTapped] = useState<string | null>(null);
  const months = useMemo(() => twelveMonths(today, sessions, data.settings.unit), [today, sessions, data.settings.unit]);
  const trained = useMemo(() => trainedDays(sessions), [sessions]);
  const inYear = months.flatMap(m => m.days.filter(d => d.count));
  const other = inYear.some(d => trained.get(d.date)?.mark === "other");
  const show = useCallback((day: string) => { haptic("selection"); setTapped(day); onOpen(trained.get(day)!.sessionId); }, [trained, onOpen]);
  // The dots are small, so a tap anywhere near one counts.
  const nearest = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target instanceof Element && e.target.closest("button")) return;
    let best: { day: string; far: number } | null = null;
    for (const el of e.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-day]")) {
      const r = el.getBoundingClientRect(), far = Math.hypot(e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2);
      if (far <= 22 && (!best || far < best.far)) best = { day: el.dataset.day!, far };
    }
    if (best) show(best.day);
  };
  return <div className="tt-stack tr-year-card">
    <p className="tt-sub">{t("{count, plural, one {# training day in 12 months} other {# training days in 12 months}}", { count: inYear.length })}</p>
    <div className="tr-year" onClick={nearest}>
      {months.map((m, i) => <div key={m.key} className="tr-year-month" role="group" aria-label={formatDate(m.first, { month: "long", year: "numeric" })} style={{ animationDelay: `${140 + i * 24}ms` }}>
        <small>{formatDate(m.first, { month: "short" })}</small>
        <div>{m.days.map(({ date: day, count, intensity }, d) => {
          const mark = count ? trained.get(day)?.mark : undefined;
          const style = { gridColumnStart: d ? undefined : m.blanks + 1, opacity: mark === "lift" ? .65 + .35 * intensity : undefined };
          return mark && day <= today
            ? <button key={day} type="button" data-day={day} data-mark={mark} data-today={day === today || undefined} data-tapped={tapped === day || undefined} style={style} aria-label={t("Open workout, {date}", { date: longDay(day) })} onClick={() => show(day)}/>
            : <i key={day} data-today={day === today || undefined} data-later={day > today || undefined} style={style}/>;
        })}</div>
      </div>)}
    </div>
    {other && <div className="tr-year-key"><span><i data-mark="lift"/>{t("Lifting")}</span><span><i data-mark="other"/>{t("Other workouts")}</span></div>}
  </div>;
}

/** A workout opened from Trends, with Train's own pages behind its buttons. */
function WorkoutPages({ id, onClose }: { id: string | null; onClose: () => void }) {
  return <PushedPage open={!!id} onClose={onClose}>{id && <WorkoutStack key={id} id={id} onClose={onClose}/>}</PushedPage>;
}
function WorkoutStack({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useT();
  const { data } = useTraining();
  const [stack, setStack] = useState<TrainRoute[]>(() => [data.sessions.some(s => s.id === id) ? { name: "session", id } : { name: "edit-session", id }]);
  const route = stack.at(-1)!;
  const nav = useMemo<TrainNav>(() => ({
    route, backLabel: stack.length > 1 ? undefined : t("Trends"), push: next => setStack(s => [...s, next]), replace: next => setStack(s => [...s.slice(0, -1), next]),
    back: () => stack.length > 1 ? setStack(s => s.slice(0, -1)) : onClose(), home: onClose,
  }), [route, stack.length, onClose, t]);
  if (route.name === "home") return null;
  const Page = PAGES[route.name];
  return <TrainNavContext.Provider value={nav}><div className="tr-pushed-workout" role="dialog" aria-modal="true" aria-label={t("Workout")}>
    <SlideStackView viewKey={routeKey(route)} isChild={stack.length > 1} onBack={nav.back}><Page/></SlideStackView></div></TrainNavContext.Provider>;
}
