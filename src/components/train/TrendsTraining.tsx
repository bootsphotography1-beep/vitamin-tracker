import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { formatDate, formatNumber, msg, useT } from "../../i18n";
import { addDays } from "../../lib/dates";
import { formatSleepDuration, type MergedWeightPoint } from "../../lib/bodyMetrics";
import { readAppleHealthSleep } from "../../lib/appleHealth";
import { haptic } from "../../lib/haptics";
import { trainingBodyOverlay, type DaySplit, type TrendRange } from "../../lib/train/engines";
import { exerciseLabel } from "../../lib/train/exerciseLabel";
import { average, fillDays, liftTrend, LIFT_METRICS, rankedLifts, trainedDays, twelveMonths, weeklyVolumes, type LiftMetric } from "../../lib/train/trendsView";
import type { WeightUnit } from "../../lib/train/types";
import { convert, formatAmount, roundHalf, unitLabel } from "../../lib/train/units";
import { ChartsDetailShell } from "../ChartsDetailPages";
import { SlideStackView } from "../motion/SlideStackView";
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

/* ── One line chart for every training trend ──────────────────────────── */

interface Point { x: number; y: number | null; trained?: boolean }
const W = 320;
function TrendLine({ points, height = 132, target, picked, onPick, dots, label, drawKey }: {
  points: readonly Point[]; height?: number; target?: number; picked: number | null; onPick: (index: number) => void;
  /** Mark every point, or only the trained days. */
  dots: "all" | "trained"; label: string; drawKey: string;
}) {
  const known = points.flatMap((p, i) => p.y == null ? [] : [{ ...p, y: p.y, i }]);
  const values = [...known.map(p => p.y), ...(target == null ? [] : [target])];
  const low = Math.min(...values), high = Math.max(...values), pad = (high - low || Math.abs(high) || 1) * .12;
  const px = (x: number) => 6 + x * (W - 12);
  const py = (y: number) => 8 + (1 - (y - low + pad) / (high - low + pad * 2)) * (height - 16);
  const line = known.map((p, n) => `${n && known[n - 1].i === p.i - 1 || (n && dots === "all") ? "L" : "M"}${px(p.x).toFixed(1)} ${py(p.y).toFixed(1)}`).join("");
  const at = picked == null ? undefined : known.find(p => p.i === picked);
  const pick = (e: PointerEvent<SVGSVGElement>) => {
    if (e.type === "pointermove" && !e.buttons) return;
    const box = e.currentTarget.getBoundingClientRect();
    if (!box.width || !known.length) return;
    const x = ((e.clientX - box.left) / box.width * W - 6) / (W - 12);
    const near = known.reduce((a, b) => Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a);
    if (near.i !== picked) { haptic("selection"); onPick(near.i); }
  };
  return <svg className="tr-line-chart" viewBox={`0 0 ${W} ${height}`} role="img" aria-label={label} onPointerDown={pick} onPointerMove={pick}>
    {target != null && <line className="tr-line-target" x1="0" x2={W} y1={py(target)} y2={py(target)}/>}
    <g key={drawKey}>
      <path className="tr-line-path" d={line} pathLength={1}/>
      {known.filter(p => dots === "all" ? known.length < 40 : p.trained).map(p => <circle key={p.i} className="tr-line-dot" cx={px(p.x)} cy={py(p.y)} r={dots === "all" ? 2.6 : 3.4} style={{ animationDelay: `${160 + p.x * 420}ms` }}/>)}
    </g>
    {at && <g className="tr-line-pick" style={{ transform: `translateX(${px(at.x)}px)` }}><line y1="0" y2={height}/><circle cy={py(at.y)} r="5.5"/></g>}
  </svg>;
}

function Spark({ values }: { values: readonly number[] }) {
  if (values.length < 2) return <span className="tr-spark"/>;
  const low = Math.min(...values), span = Math.max(...values) - low || 1;
  const d = values.map((v, i) => `${i ? "L" : "M"}${(2 + i / (values.length - 1) * 60).toFixed(1)} ${(22 - (v - low) / span * 18).toFixed(1)}`).join("");
  return <svg className="tr-spark" viewBox="0 0 64 26" aria-hidden="true"><path d={d} pathLength={1}/></svg>;
}

/** Holds a card's drawing until it scrolls into view, so the motion is seen. */
function useSeen<E extends HTMLElement>() {
  const ref = useRef<E>(null);
  const [seen, setSeen] = useState(false);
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

/** Weekly volume, one key number for every lift, and a way into each lift's own trend. */
export function LiftsCard({ weight }: { weight: Weight }) {
  const t = useT();
  const { data, today } = useTraining();
  const unit = data.settings.unit;
  const { ref, seen } = useSeen<HTMLElement>();
  const [metric, setMetric] = useState<LiftMetric>("top");
  const [week, setWeek] = useState(WEEKS - 1);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const weeks = useMemo(() => weeklyVolumes(data.sessions, today, unit, WEEKS), [data.sessions, today, unit]);
  const lifts = useMemo(() => rankedLifts(data.sessions, today), [data.sessions, today]);
  const trends = useMemo(() => new Map(lifts.slice(0, all ? undefined : FIRST_LIFTS).map(id => [id, liftTrend(data.sessions, id, "3M", today, unit, metric, weight).map(p => p.value)])),
    [lifts, all, data.sessions, today, unit, metric, weight]);
  const max = Math.max(1, ...weeks.map(w => w.volume));
  const shown = weeks[week];
  if (!lifts.length) return <section className="tr-card tr-focus tr-trend" data-testid="trends-lifts">
    <b className="tr-trend-title">{t("Lifts")}</b><p className="tr-trend-note">{t("Finish a workout and your volume and lifts start here.")}</p></section>;
  return <section ref={ref} className="tr-card tr-focus tr-trend" data-testid="trends-lifts" data-seen={seen} aria-label={t("Lifts")}>
    <div><b className="tr-trend-title">{t("Lifts")}</b>
      <p className="tr-trend-value"><strong>{formatNumber(shown.volume)}</strong> {unitLabel(unit)}</p>
      <p className="tr-trend-note">{t("Volume, {range}", { range: weekRange(shown.start) })} · {t("{count, plural, one {# workout} other {# workouts}}", { count: shown.workouts })}</p></div>
    <div className="tr-trend-bars" role="group" aria-label={t("Weekly volume")}>
      {weeks.map((w, i) => <button key={w.start} type="button" aria-pressed={week === i} onClick={() => { if (week !== i) haptic("selection"); setWeek(i); }}
        aria-label={t("{range}, {amount} {unit}", { range: weekRange(w.start), amount: formatNumber(w.volume), unit: unitLabel(unit) })}>
        <i style={{ transform: `scaleY(${seen ? Math.max(.03, w.volume / max) : 0})`, transitionDelay: `${i * 22}ms` }}/></button>)}
    </div>
    <PillTabs label={t("Lift number")} testId="trends-lift-metric" value={metric} onChange={setMetric} items={LIFT_METRICS.map(id => ({ id, label: metricLabel(t, id) }))}/>
    <ul className="tr-trend-lifts">
      {[...trends].map(([id, values]) => {
        const last = values.at(-1), change = values.length > 1 ? roundHalf(last! - values[0]) : 0;
        return <li key={id}><button type="button" onClick={() => { haptic("selection"); setOpen(id); }}>
          <ExerciseThumb exerciseId={id} size={36}/>
          <span className="tr-trend-name">{exerciseLabel(id)}</span>
          <Spark key={metric} values={values}/>
          <span className="tr-trend-now"><b>{last == null ? "–" : metricText(t, metric, last, unit)}</b>
            {change !== 0 && <small data-up={change > 0}>{change > 0 ? "+" : "−"}{formatAmount(Math.abs(change))}{metric === "bw" ? "%" : metric === "reps" ? "" : ` ${unitLabel(unit)}`}</small>}</span>
        </button></li>;
      })}
    </ul>
    <div className="tr-trend-under"><small>{t("Change over 3 months")}</small>
      {lifts.length > FIRST_LIFTS && <button type="button" className="tr-trend-all" onClick={() => { haptic("light"); setAll(a => !a); }}>
        {all ? t("Show fewer") : t("Show all {count}", { count: lifts.length })}</button>}</div>
    <PushedPage open={!!open} onClose={() => setOpen(null)}>{open && <LiftTrendPage key={open} exerciseId={open} weight={weight} startMetric={metric} onClose={() => setOpen(null)}/>}</PushedPage>
  </section>;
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
            <TrendLine height={176} dots="all" drawKey={range + metric} picked={picked} onPick={setPicked} label={t("{exercise}, {metric}", { exercise: exerciseLabel(exerciseId), metric: metricLabel(t, metric) })}
              points={points.map(p => ({ x: (time(p.date) - from) / span, y: p.value }))}/>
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
      .then(rows => { if (live) setNights(new Map(rows.flatMap(([d, m]) => m == null ? [] : [[d, m] as const]))); });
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
  const at = picked ?? known.at(-1);
  const max = Math.max(1, ...weeks.map(w => w.weeklyVolume));
  const side = (title: string, list: string[], split: DaySplit) => {
    const metric = body === "sleep" ? split.sleepMinutes : body === "protein" ? split.proteinG : split.kcal;
    return <div><small>{title}</small><b>{metric.avg == null ? "?" : text(metric.avg)}</b>
      {target ? <small>{t("{hit} of {count} on target", { hit: hit(list), count: metric.n })}</small> : null}</div>;
  };
  return <section ref={ref} className="tr-card tr-focus tr-trend" data-testid="trends-training-overlay" data-seen={seen} aria-label={t("Training and your body")}>
    <b className="tr-trend-title">{t("Training and your body")}</b>
    <PillTabs label={t("Compare training with")} testId="trends-overlay-metric" value={body} onChange={setBody}
      items={[{ id: "weight", label: t("Weight") }, { id: "sleep", label: t("Sleep") }, { id: "protein", label: t("Protein") }, { id: "energy", label: t("Calories") }]}/>
    {known.length > 1 && at != null ? <>
      <div><p className="tr-trend-value"><strong>{text(line[at]!)}</strong></p>
        <p className="tr-trend-note">{longDay(days[at])}{trained.has(days[at]) && <> · <span data-up="true">{t("Training day")}</span></>}</p></div>
      {seen && <TrendLine dots="trained" drawKey={body} target={target ?? undefined} picked={picked} onPick={setPicked} label={t("Last 8 weeks, with training days marked")}
        points={line.map((y, i) => ({ x: i / (DAYS - 1), y, trained: trained.has(days[i]) }))}/>}
      <div className="tr-overlay-weeks" aria-label={t("Weekly volume")} role="img">{weeks.map((w, i) => <i key={w.weekStart}><b style={{ transform: `scaleY(${seen ? Math.max(.04, w.weeklyVolume / max) : 0})`, transitionDelay: `${i * 30}ms` }}/></i>)}</div>
      <div className="tr-trend-axis"><span>{shortDay(days[0])}</span><span>{t("Volume each week")}</span><span>{shortDay(end)}</span></div>
      {body === "weight"
        ? <div className="tr-overlay-sides"><div><small>{t("Weight in 8 weeks")}</small><b>{change(t, line[known.at(-1)!]! - line[known[0]]!, imperial ? "lb" : "kg")}</b></div>
          <div><small>{t("Average volume")}</small><b>{t("{amount} {unit} a week", { amount: formatNumber(Math.round(average(weeks.map(w => w.weeklyVolume)) ?? 0)), unit: unitLabel(unit) })}</b></div></div>
        : <div className="tr-overlay-sides">{side(t("Training days"), on, overlay.trainingDays)}{side(t("Rest days"), off, overlay.restDays)}</div>}
    </> : <p className="tr-trend-note tr-trend-empty">{body === "sleep" ? (healthOn ? t("No sleep in Apple Health for these weeks.") : t("Connect Apple Health to see sleep next to your training."))
      : body === "weight" ? t("Log your weight a few times to see it next to your training.") : t("Log a few days of food to see it next to your training.")}</p>}
  </section>;
}
function change(t: T, value: number, unit: string) {
  const v = Math.round(value * 10) / 10;
  return t("{amount} {unit}", { amount: (v > 0 ? "+" : v < 0 ? "−" : "") + formatNumber(Math.abs(v)), unit });
}

/* ── Twelve months ────────────────────────────────────────────────────── */

/** A year of training days. Tap one to open that workout. */
export function ConsistencyCard() {
  const t = useT();
  const { data, health, today } = useTraining();
  const { ref, seen } = useSeen<HTMLElement>();
  const [open, setOpen] = useState<string | null>(null);
  const [tapped, setTapped] = useState<string | null>(null);
  const sessions = health?.sessions ?? data.sessions;
  const months = useMemo(() => twelveMonths(today, sessions, data.settings.unit), [today, sessions, data.settings.unit]);
  const trained = useMemo(() => trainedDays(sessions), [sessions]);
  const inYear = months.flatMap(m => m.days.filter(d => d.count));
  const other = inYear.some(d => trained.get(d.date)?.mark === "other");
  const show = useCallback((day: string) => { haptic("selection"); setTapped(day); setOpen(trained.get(day)!.sessionId); }, [trained]);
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
  return <section ref={ref} className="tr-card tr-focus tr-trend" data-testid="trends-consistency" data-seen={seen} aria-label={t("Consistency")}>
    <div><b className="tr-trend-title">{t("Consistency")}</b>
      <p className="tr-trend-note">{t("{count, plural, one {# training day in 12 months} other {# training days in 12 months}}", { count: inYear.length })}</p></div>
    <div className="tr-year" onClick={nearest}>
      {months.map((m, i) => <div key={m.key} className="tr-year-month" role="group" aria-label={formatDate(m.first, { month: "long", year: "numeric" })} style={{ transitionDelay: `${i * 24}ms` }}>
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
    <WorkoutPages id={open} onClose={() => setOpen(null)}/>
  </section>;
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
