import { Fragment, useContext, useLayoutEffect, useMemo, useState } from "react";
import { formatDate, weekdayNames } from "../../i18n";
import { addDays } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { coachChatEnabled } from "../../lib/mikeFeatures";
import { countedSets, liveSessions, weekStart, weekStats } from "../../lib/train/stats";
import { countedSets as draftSets } from "../../lib/train/suggestions";
import { trainedDays } from "../../lib/train/trendsView";
import { formatAmount, unitLabel } from "../../lib/train/units";
import { RoutePreviewContext } from "../motion/RouteBlend";
import { Coach } from "../train/shared";
import { WeekMuscles } from "../train/MuscleMap";
import { useTrainNav } from "../train/nav";
import { sessionName } from "../train/PastLifts";
import { useTraining } from "../train/TrainingContext";
import { weekRange } from "../train/weekRange";
import { stepSpan } from "../dither/steps";
import { Tones } from "../dither/Tones";
import { Icon } from "../ui/Icon";
import { whole, useNextWorkout } from "./data";
import { Frame } from "./DateCapsule";
import { Reveal } from "./kit";
import { Bookmarked, useBookmark, wasAt } from "./left";
import { Behind } from "./ring";

/** Train in the Ring language, as it came out of the argument in docs/design/ring-train-2026-12-25.md. The bar on top moves by week and unfolds the month.
 *  Under it the week: a ring of its seven days, filled where there was a lift, with the numbers in one grid. No goal, because nobody sets one. Then the
 *  workout to start, with its exercises one tap away, and the muscles of that week. Everything opens the pages it opens today. */

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const day = (key: string) => new Date(key + "T12:00");
const short = (key: string) => formatDate(day(key), { weekday: "short", month: "short", day: "numeric" });

/* ---- the bar ---- */

function Month({ month, week, onWeek, onHistory }: { month: string; week: string; onWeek: (start: string) => void; onHistory: () => void }) {
  const { data, health, today } = useTraining();
  const marks = useMemo(() => trainedDays(health?.sessions ?? data.sessions), [health?.sessions, data.sessions]);
  const letters = weekdayNames("narrow"), last = formatDate(new Date(day(month + "-01").getFullYear(), day(month + "-01").getMonth() + 1, 0, 12), { day: "numeric" });
  const rows: string[] = [];
  for (let at = weekStart(month + "-01"); at <= `${month}-${last.padStart(2, "0")}`; at = addDays(at, 7)) rows.push(at);
  const others = [...marks].some(([key, m]) => m.mark === "other" && key >= rows[0]! && key <= addDays(rows.at(-1)!, 6));
  return <div className="cv cvg-month">
    <p aria-hidden="true">{[...letters.slice(1), letters[0]].map((s, i) => <span key={i}>{s}</span>)}</p>
    {rows.map(start => { const days = Array.from({ length: 7 }, (_, i) => addDays(start, i)), lifts = days.filter(d => marks.get(d)?.mark === "lift").length, rest = days.filter(d => marks.get(d)?.mark === "other").length;
      return <button key={start} type="button" data-week={start} disabled={start > today} aria-pressed={start === week} aria-label={`${weekRange(start)}, ${count(lifts, "lifting day")}${rest ? `, ${count(rest, "day")} with other workouts` : ""}`} onClick={() => onWeek(start)}>
        {days.map(d => <span key={d} data-mark={marks.get(d)?.mark} data-today={d === today || undefined} data-out={!d.startsWith(month) || d > today || undefined}><i>{Number(d.slice(8))}</i></span>)}</button>; })}
    <footer>{others ? <p><i data-mark="lift"/>Lifting <i data-mark="other"/>Other</p> : <p/>}<button type="button" className="cvg-text" onClick={onHistory}>All workouts<Icon name="chevronRight" size={16}/></button></footer>
  </div>;
}

function Bar({ week, onWeek }: { week: string; onWeek: (start: string) => void }) {
  const { data, health, today, show } = useTraining(), { push } = useTrainNav();
  // The shipped Train hides the shared top bar. It is back for as long as the week is in it, and goes again under a page pushed over Train.
  useLayoutEffect(() => { const root = document.documentElement; root.dataset.canvasWeek = ""; return () => { delete root.dataset.canvasWeek; }; }, []);
  const now = weekStart(today), ago = Math.round((day(now).getTime() - day(week).getTime()) / 604_800_000);
  const go = (start: string) => { haptic("selection"); onWeek(start > now ? now : start); };
  // A week across two months shows the month that has more of it.
  const [moved, setMoved] = useState({ week, by: 0 }), by = moved.week === week ? moved.by : 0;
  const base = day(addDays(week, ago === 0 ? (day(today).getDay() + 6) % 7 : 3)), first = new Date(base.getFullYear(), base.getMonth() + by, 1, 12);
  const month = `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, "0")}`;
  const workouts = liveSessions(health?.sessions ?? data.sessions).filter(s => s.date.startsWith(month)).length;
  const title = ago === 0 ? "This week" : ago === 1 ? "Last week" : `${ago} weeks ago`, detail = weekRange(week);
  const turn = (n: number) => { haptic("selection"); setMoved({ week, by: by + n }); };
  return <Frame title={title} detail={detail} name={`${title}, ${detail}`} testId="train-week" more
    prev={{ label: "Previous week", go: () => go(addDays(week, -7)) }} next={{ label: "Next week", go: () => go(addDays(week, 7)), disabled: week >= now }}
    beside={coachChatEnabled() ? <button type="button" className="tw-head-edit dc-edit" aria-label="Coach" onClick={() => show("chat", "recommendations")}><Coach size={28}/></button> : undefined}
    panel={done => <>
      <div className="dc-month"><span>{formatDate(first, first.getFullYear() === day(today).getFullYear() ? { month: "long" } : { month: "long", year: "numeric" })}<small className="cvg-many">{count(workouts, "workout")}</small></span>
        <button type="button" className="dc-arrow" aria-label="Previous month" onClick={() => turn(-1)}><Icon name="chevronLeft" size={20}/></button>
        <button type="button" className="dc-arrow" aria-label="Next month" disabled={month >= today.slice(0, 7)} onClick={() => turn(1)}><Icon name="chevronRight" size={20}/></button></div>
      <Month month={month} week={week} onWeek={start => { go(start); done(); }} onHistory={() => { haptic("selection"); push({ name: "history" }); }}/>
    </>}/>;
}

/* ---- the week ---- */

const BOX = 136, R = 46, STROKE = 11, ROUND = 2 * Math.PI * R, GAP = 4;
/** Seven days, Monday at the top and on round to the right. A day with a lift is filled. */
function Days({ lifted, today, children, label }: { lifted: readonly boolean[]; /** 0 to 6, or -1 in another week. */ today: number; label: string; children: React.ReactNode }) {
  const letters = weekdayNames("narrow"), slice = ROUND / 7, ring = { cx: BOX / 2, cy: BOX / 2, r: R, transform: `rotate(-90 ${BOX / 2} ${BOX / 2})` };
  return <div className="cvg-ring cvg-seven" role="img" aria-label={label}><svg viewBox={`0 0 ${BOX} ${BOX}`} aria-hidden="true">
    {lifted.map((on, i) => { const turn = (i + .5) / 7 * 2 * Math.PI, at = 60;
      return <Fragment key={i}><circle className={on ? "cvg-arc" : "cvg-track"} data-on={on || undefined} {...ring} style={{ strokeDasharray: `${slice - GAP} ${ROUND}`, strokeDashoffset: -(i * slice + GAP / 2), strokeWidth: STROKE }}/>
        <text data-today={i === today || undefined} x={BOX / 2 + Math.sin(turn) * at} y={BOX / 2 - Math.cos(turn) * at} textAnchor="middle" dominantBaseline="central">{letters[(i + 1) % 7]}</text></Fragment>; })}
    <Tones box={[0, 0, BOX, BOX]}>{step => lifted.map((on, i) => { const [from, to] = stepSpan(i * slice + GAP / 2, (i + 1) * slice - GAP / 2, step);
      return on ? <circle key={i} className="cvg-tone" {...ring} style={{ strokeDasharray: `${to - from} ${ROUND}`, strokeDashoffset: -from, strokeWidth: STROKE }}/> : null; })}</Tones>
  </svg><p>{children}</p></div>;
}

function Week({ week }: { week: string }) {
  const { data, today } = useTraining(), { push } = useTrainNav(), unit = data.settings.unit;
  const stats = useMemo(() => weekStats(data.sessions, week, unit), [data.sessions, week, unit]);
  const sessions = useMemo(() => liveSessions(data.sessions).filter(s => s.date >= stats.start && s.date <= stats.end), [data.sessions, stats]);
  // Converted volume reads as approximate, like the stats page.
  const mixed = sessions.some(s => s.exercises.some(e => countedSets(e.sets).some(set => set.load && set.load.unit !== unit)));
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i)), lifted = days.map(d => sessions.some(s => s.date === d)), on = days.filter((_, i) => lifted[i]);
  const rows: [string, string, string][] = [["Volume", (mixed ? "≈" : "") + formatAmount(stats.volume), unitLabel(unit)], ["Sets", whole(stats.sets), "done"], ["Records", whole(stats.prs.length), "new"]];
  return <section className="cv cv-card cvg cvg-today cvg-week" data-testid="train-week-card" aria-label={`Week of ${weekRange(week)}`}>
    <Days lifted={lifted} today={days.indexOf(today)} label={`${count(stats.workouts, "lift")}${on.length ? `, on ${on.map(d => formatDate(day(d), { weekday: "long" })).join(", ")}` : ""}`}>
      <b>{stats.workouts}</b><span>{stats.workouts === 1 ? "lift" : "lifts"}</span></Days>
    <div className="cvg-side"><ul className="cvg-grid">{rows.map(([name, value, of]) => <li key={name}><span>{name}</span> <b data-good={name === "Records" && stats.prs.length > 0 || undefined}>{value}</b> <small>{of}</small></li>)}</ul>
      <Behind onOpen={() => { haptic("selection"); push({ name: "stats", week }); }}>Weekly stats</Behind></div>
  </section>;
}

/* ---- the workout ---- */

function Start() {
  const w = useNextWorkout(), { show, data } = useTraining(), { push } = useTrainNav(), [open, setOpen] = useState(false);
  // Older installs did not store the choice. Retain a program with recorded
  // progress, while the untouched Full Body placeholder still starts blank.
  const { running, plan } = w;
  const selected = data.programPicked || plan.id !== "full-body" || data.day > 0 ||
    data.sessions.some(session => !session.deletedAt && session.programId === plan.id);
  const blank = !running && !selected;
  const name = running ? running.name : blank ? "Today’s workout" : w.name;
  const last = !running && w.lifts.some(l => l.last);
  const ways = [
    ...(running || blank ? [] : [["plus", "Empty workout", w.startEmpty] as const]),
    ["edit", "Type a workout", () => { haptic("light"); show("workoutEntry"); }] as const,
    ["library", "Plans & programs", () => { haptic("selection"); push({ name: "plans" }); }] as const,
  ];
  return <section className="cv-card cvg-card cvg-start" data-testid="train-start-card" aria-label="Start a workout">
    <header><h2>{name}</h2>{blank ? null : <span>{running ? `${draftSets(running)} of ${w.sets} sets` : `${w.plan.name} · ${w.minutes} min`}</span>}
      {w.lifts.length && !blank ? <button type="button" className="cvg-text cvg-fold" aria-expanded={open} aria-controls="cvg-lifts" onClick={() => { haptic("selection"); setOpen(!open); }}>{count(w.lifts.length, "exercise")}<Icon name="chevronDown" size={16}/></button> : null}</header>
    {blank ? <p className="cvg-blank">Starts blank. Add exercises as you go.</p> : <Reveal open={open} id="cvg-lifts"><div className="cvg-lifts" data-last={last || undefined}>
      <p aria-hidden="true"><span>Exercise</span><span>{running ? "Done" : "Sets × reps"}</span>{last ? <span>Last</span> : null}</p>
      {w.lifts.map(l => <button key={l.id} type="button" onClick={() => { haptic("selection"); push({ name: "exercise", id: l.exerciseId }); }}>
        <span>{l.name}</span> <span>{running ? <><b>{l.done}</b> of {l.sets}</> : `${l.sets} × ${l.reps}`}</span>{last ? <span>{l.last ? <LastTime text={l.last}/> : "–"}</span> : null}</button>)}
    </div></Reveal>}
    <button type="button" className="cv-cta cvg-go" onClick={blank ? w.startEmpty : w.start}><span><Icon name="train"/>{running ? "Resume workout" : "Start workout"}</span></button>
    <div className="cvg-ways">{ways.map(([icon, label, go]) => <button key={label} type="button" onClick={go}><Icon name={icon} size={20}/><span>{label}</span></button>)}</div>
  </section>;
}
/** "80 kg × 8": the weight is what people look for. */
function LastTime({ text }: { text: string }) { const [load, reps] = text.split(" × "); return <><b>{load}</b>{reps ? ` × ${reps}` : ""}</>; }

/* ---- muscles and the past ---- */

function Past({ week }: { week: string }) {
  const { data, health, today } = useTraining(), { push } = useTrainNav();
  const sessions = useMemo(() => liveSessions(data.sessions).filter(s => s.date >= week && s.date <= addDays(week, 6)), [data.sessions, week]);
  const all = liveSessions(health?.sessions ?? data.sessions), last = all.reduce<(typeof all)[number] | null>((a, b) => !a || a.endedAt! < b.endedAt! ? b : a, null);
  const month = all.filter(s => s.date.startsWith(today.slice(0, 7))).length;
  return <section className="cv-card cvg-card cvg-body" data-testid="train-body-card" aria-label="Muscles and past workouts">
    <div className="cvg-muscles"><header><h2>Muscles</h2><span>{weekRange(week)}</span><Icon name="chevronRight" size={16}/></header>
      <WeekMuscles key={week} sessions={sessions} onOpen={() => { haptic("selection"); push({ name: "muscles", week }); }}/></div>
    <button type="button" className="cvg-line cvg-past" data-testid="train-history-card" onClick={() => { haptic("selection"); push({ name: "history" }); }}>
      <span>All workouts<small>{last ? `Last: ${sessionName(last, data.plans)}, ${short(last.date)}` : "Finish a workout to see it here"}</small></span><b>{month} <small>in {formatDate(day(today), { month: "short" })}</small></b><Icon name="chevronRight" size={16}/></button>
  </section>;
}

function Screen({ first }: { first: "week" | "start" }) {
  const { today } = useTraining(), preview = useContext(RoutePreviewContext), now = weekStart(today), [picked, setWeek] = useState<string | null>(() => wasAt("train")?.week ?? null), week = picked ?? now;
  const nav = useBookmark("train", useMemo(() => ({ week: picked }), [picked]), !preview);
  const card = <Week week={week}/>;
  return <Bookmarked value={nav}>{preview ? null : <Bar week={week} onWeek={start => setWeek(start === now ? null : start)}/>}
    <div className="cv cvg-trends cvg-train" data-testid="canvas-train">{first === "week" ? card : null}<Start/>{first === "start" ? card : null}<Past week={week}/></div></Bookmarked>;
}
export const RingTrain = () => <Screen first="week"/>;
/** The other order the argument could not settle outright. */
export const RingTrainStart = () => <Screen first="start"/>;
