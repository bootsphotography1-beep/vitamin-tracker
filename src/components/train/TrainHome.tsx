import { useMemo } from "react";
import { formatDate, useT, weekdayNames } from "../../i18n";
import { addDays } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { countedSets, liveSessions, sessionDurationLabel, weekStart, weekStats } from "../../lib/train/stats";
import { countedSets as draftSets } from "../../lib/train/suggestions";
import { formatAmount, unitLabel } from "../../lib/train/units";
import { plans, startDraft, startHintedDraft } from "../../lib/train/workout";
import { Icon } from "../ui/Icon";
import { WeekMuscles } from "./MuscleMap";
import { useTrainNav } from "./nav";
import { sessionName } from "./PastLifts";
import { useTraining } from "./TrainingContext";
import { weekRange } from "./weekRange";
import "./home.css";

/** One way in: today's planned day, or the workout already running, with the other ways to log under it. */
export function StartCard() {
  const t = useT();
  const { data, setData, show } = useTraining();
  const { push } = useTrainNav();
  const unit = data.settings.unit;
  const plan = plans.find(p => p.id === data.planId) ?? plans[3];
  const day = plan.days[data.day] ?? plan.days[0];
  const dayName = day.name.replace("Full body ", "Day ");
  const draft = data.draft;
  const open = () => { haptic("medium"); show("logger"); };
  // An empty workout is always blank: no program, exercises, sets or hints. The person adds exercises as they go.
  const startEmpty = () => {
    setData(old => old.draft ? old : { ...old, draft: startDraft(unit) });
    open();
  };
  // Today's program day, with last session's values as hints.
  const startPlan = () => {
    if (!data.draft) {
      const next = startHintedDraft(unit, data.sessions, plan, data.day);
      setData(old => old.draft ? old : { ...old, draft: next, planId: plan.id, day: data.day });
    }
    open();
  };
  return <section className="tr-card tr-start" data-testid="train-start-card" aria-label={t("Start a workout")}>
    <h2>{draft ? draft.name : dayName}</h2>
    <p>{draft
      ? t("{done} of {total} sets", { done: draftSets(draft), total: draft.lifts.reduce((n, l) => n + l.rows.length, 0) })
      : t("{plan} · {count, plural, one {# exercise} other {# exercises}} · {minutes} min", { plan: plan.name, count: day.slots.length, minutes: plan.sessionMinutes })}</p>
    <button type="button" className="tr-primary" onClick={draft ? open : startPlan}>
      <Icon name="train"/>{draft ? t("Resume workout") : t("Start {day}", { day: dayName })}</button>
    <div className="tr-start-more">
      {!draft && <button type="button" onClick={startEmpty}><Icon name="plus" size={20}/><span>{t("Empty workout")}</span></button>}
      <button type="button" onClick={() => { haptic("light"); show("workoutEntry"); }}><Icon name="edit" size={20}/><span>{t("Type a workout")}</span></button>
      <button type="button" onClick={() => { haptic("selection"); push({ name: "plans" }); }}><Icon name="library" size={20}/><span>{t("Plans & programs")}</span></button>
    </div>
  </section>;
}

/** Every past workout behind one card: this month at a glance and the last one done. */
export function HistoryCard() {
  const t = useT();
  const { data, health, today } = useTraining();
  const { push } = useTrainNav();
  const date = new Date(today + "T12:00");
  const first = new Date(date.getFullYear(), date.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const month = today.slice(0, 7);
  const days = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  const live = liveSessions(health?.sessions ?? data.sessions);
  const dates = live.filter(s => s.date.startsWith(month)).map(s => s.date);
  const last = live.slice().sort((a, b) => (a.endedAt! < b.endedAt! ? 1 : -1))[0];
  const narrow = weekdayNames("narrow");
  return <button type="button" className="tr-card tr-history-card" data-testid="train-history-card" aria-label={t("Workout history")}
    onClick={() => { haptic("selection"); push({ name: "history" }); }}>
    <span className="tr-between"><span><b>{formatDate(date, { month: "long" })}</b> <small>· {t("{count, plural, one {# workout} other {# workouts}}", { count: dates.length })}</small></span><Icon name="chevronRight"/></span>
    <span className="tr-days">
      {[...narrow.slice(1), narrow[0]].map((s, i) => <small key={i}>{s}</small>)}
      {Array.from({ length: Math.ceil((days + offset) / 7) * 7 }, (_, i) => {
        const d = new Date(first.getFullYear(), first.getMonth(), i + 1 - offset);
        const dayKey = month + "-" + String(d.getDate()).padStart(2, "0");
        const inside = d.getMonth() === first.getMonth();
        return <span key={dayKey + i} data-done={inside && dates.includes(dayKey)} data-today={inside && today === dayKey} data-muted={!inside || dayKey > today}>{d.getDate()}</span>;
      })}
    </span>
    <span className="tr-history-last">{last ? <>
      <b>{sessionName(last, data.plans)}</b>
      <small>{formatDate(new Date(last.date + "T12:00"), { weekday: "short", month: "short", day: "numeric" })} · {sessionDurationLabel(last)}</small>
    </> : <small>{t("Finish a workout to see it here")}</small>}</span>
  </button>;
}

/** This week's numbers and where the work went. The charts live in Trends. */
export function WeekCard() {
  const t = useT();
  const { data, today } = useTraining();
  const { push } = useTrainNav();
  const unit = data.settings.unit;
  const thisWeek = weekStart(today);
  // Early in a week with nothing logged yet, the card shows last week.
  const stats = useMemo(() => {
    const now = weekStats(data.sessions, thisWeek, unit);
    const before = now.workouts ? now : weekStats(data.sessions, addDays(thisWeek, -7), unit);
    return before.workouts ? before : now;
  }, [data.sessions, thisWeek, unit]);
  const sessions = useMemo(() => liveSessions(data.sessions).filter(s => s.date >= stats.start && s.date <= stats.end), [data.sessions, stats]);
  // Converted volume reads as approximate, like the stats page.
  const mixed = sessions.some(s => s.exercises.some(e => countedSets(e.sets).some(set => set.load && set.load.unit !== unit)));
  const max = Math.max(1, ...stats.days);
  return <section className="tr-card tr-week" data-testid="train-week-card" aria-label={t("Weekly stats, {range}", { range: weekRange(stats.start) })}>
    <button type="button" className="tr-hub-stats" aria-label={t("Weekly stats, {range}", { range: weekRange(stats.start) })}
      onClick={() => { haptic("selection"); push({ name: "stats", week: stats.start }); }}>
      <span className="tr-between"><span><b>{stats.start === thisWeek ? t("This week") : t("Last week")}</b> <small>· {weekRange(stats.start)}</small></span><Icon name="chevronRight"/></span>
      <span className="tr-hub-row">
        <span><strong>{mixed ? "≈" : ""}{formatAmount(stats.volume)} {unitLabel(unit)}</strong><small>{t("Volume")}</small></span>
        <span><strong>{stats.workouts}</strong><small>{t("Lifts")}</small></span>
        <span><strong className="tr-accent">{stats.prs.length}</strong><small>{t("PRs")}</small></span>
        <span className="tr-hub-bars" aria-hidden="true">{stats.days.map((v, i) =>
          <i key={i} data-empty={!v} style={{ transform: "scaleY(" + (v ? Math.max(.18, v / max) : .12) + ")", animationDelay: i * 30 + "ms" }}/>)}</span>
      </span>
    </button>
    <WeekMuscles sessions={sessions} onOpen={() => { haptic("selection"); push({ name: "muscles" }); }}/>
  </section>;
}
