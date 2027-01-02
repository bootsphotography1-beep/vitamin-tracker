import { useEffect, useMemo, useRef, useState, type TouchEvent } from "react";
import { useT, weekdayNames } from "../../i18n";
import { addDays } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import { layoutWeeklyChart } from "../../lib/train/chartLayout";
import { compact, countedSets, formatDuration, liveSessions, weekStart, weekStats, type Region, type WeekPR } from "../../lib/train/stats";
import type { WeightUnit, WorkoutSession } from "../../lib/train/types";
import { formatAmount, loggedInNote, unitLabel } from "../../lib/train/units";
import { byId } from "../../lib/train/workout";
import { toKg } from "../../lib/train/progress";
import { Icon } from "../ui/Icon";
import { useReducedMotion } from "../motion/useReducedMotion";
import { Muscles } from "./Muscles";
import { useTrainNav } from "./nav";
import { useTraining } from "./TrainingContext";
import { weekRange } from "./weekRange";
import "./stats.css";
import { chartScrubProps } from "../motion/chartScrub";

export { layoutWeeklyChart } from "../../lib/train/chartLayout";
export type { ChartBox, WeeklyChartLayout } from "../../lib/train/chartLayout";

/** Monday-first single-letter weekday initials: Intl narrow names rotated from Sunday-first. */
function dayLetters(): string[] {
  const names = weekdayNames("narrow");
  return [...names.slice(1), names[0]];
}

/** Headline volume counts to its new value (~280ms, tabular digits) on a week switch. */
function useAnimatedVolume(value: number, reduced: boolean): number {
  const [display, setDisplay] = useState(value);
  const displayRef = useRef(value);
  useEffect(() => {
    const from = displayRef.current;
    if (from === value) return;
    if (reduced || typeof requestAnimationFrame !== "function") {
      displayRef.current = value;
      setDisplay(value);
      return;
    }
    let raf = 0;
    const startedAt = Date.now();
    const step = () => {
      const p = Math.min(1, (Date.now() - startedAt) / 280);
      const eased = 1 - Math.pow(1 - p, 3);
      const next = Math.round(from + (value - from) * eased);
      displayRef.current = next;
      setDisplay(next);
      if (p < 1) raf = requestAnimationFrame(step);
      else displayRef.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, reduced]);
  return display;
}

function weekSessions(sessions: readonly WorkoutSession[], start: string): WorkoutSession[] {
  const end = addDays(start, 6);
  return liveSessions(sessions).filter(s => s.date >= start && s.date <= end);
}

/** Unit the PR-defining set was logged in, or null when it has no load. PRs compare in kg (progress.ts). */
function prLoadUnit(pr: WeekPR, sessions: readonly WorkoutSession[]): WeightUnit | null {
  const session = sessions.find(s => s.id === pr.sessionId);
  const exercise = session?.exercises.find(e => e.exerciseId === pr.exerciseId);
  if (!exercise) return null;
  const loaded = exercise.sets.filter(s => s.load && s.reps > 0 && s.completedAt);
  const working = loaded.filter(s => s.kind === "working");
  const pool = working.length ? working : loaded;
  if (!pool.length) return null;
  let best = pool[0]!;
  for (const s of pool) {
    const score = (set: typeof s) => pr.kind === "heaviest" ? toKg(set.load!) : toKg(set.load!) * set.reps;
    if (score(s) > score(best)) best = s;
  }
  return best.load ? best.load.unit : null;
}

export function WeeklyStatsPage() {
  const t = useT();
  /** Region display names; the Region values themselves stay English logic keys. */
  const regionName = (region: Region): string => {
    switch (region) {
      case "Legs & glutes": return t("Legs & glutes");
      case "Chest": return t("Chest");
      case "Back": return t.ctx("muscle", "Back");
      case "Arms, shoulders & core": return t("Arms, shoulders & core");
    }
  };
  const { data, today } = useTraining();
  const { route, back, push, home } = useTrainNav();
  const reduced = useReducedMotion();
  const unit = data.settings.unit;

  const currentWeek = weekStart(today);
  const routeWeek = route.name === "stats" ? route.week : undefined;
  const clampWeek = (w: string) => (w > currentWeek ? currentWeek : w);
  const [week, setWeek] = useState(() => clampWeek(routeWeek ? weekStart(routeWeek) : currentWeek));

  // The orchestrator may replace this route with another week while mounted.
  useEffect(() => {
    if (!routeWeek) return;
    const w = clampWeek(weekStart(routeWeek));
    setWeek(prev => (prev === w ? prev : w));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeWeek]);

  const stats = useMemo(() => weekStats(data.sessions, week, unit), [data.sessions, week, unit, t]);
  const displayVolume = useAnimatedVolume(stats.volume, reduced);

  const empty = stats.workouts === 0;
  const isCurrentWeek = week >= currentWeek;
  const relative = week === currentWeek ? t("This week") : week === addDays(currentWeek, -7) ? t("Last week") : "";

  const switchWeek = (next: string) => {
    if (next === week || next > currentWeek) return;
    haptic("selection");
    setWeek(next);
  };
  const goPrev = () => switchWeek(addDays(week, -7));
  const goNext = () => switchWeek(addDays(week, 7));

  // Horizontal swipe on the chart card switches weeks (48px, mostly horizontal).
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0];
    touchStart.current = t ? { x: t.clientX, y: t.clientY } : null;
  };
  const onTouchEnd = (e: TouchEvent) => {
    const start = touchStart.current;
    touchStart.current = null;
    const t = e.changedTouches[0];
    if (!start || !t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < 48 || Math.abs(dy) > Math.abs(dx) * 0.6) return;
    if (dx < 0) goNext(); else goPrev();
  };

  const layout = useMemo(() => layoutWeeklyChart(stats.days, stats.average), [stats.days, stats.average]);
  const maxDay = Math.max(0, ...stats.days);

  const inWeek = useMemo(() => weekSessions(data.sessions, week), [data.sessions, week]);
  const weekUnits = useMemo(() => {
    const units = new Set<WeightUnit>();
    for (const s of inWeek) for (const e of s.exercises) for (const set of countedSets(e.sets)) {
      if (set.load) units.add(set.load.unit);
    }
    return units;
  }, [inWeek]);
  const volumeApprox = [...weekUnits].some(u => u !== unit);

  const deltaText = t("{delta} {unit} vs prior", {
    delta: stats.delta > 0 ? "+" + formatAmount(stats.delta)
      : stats.delta < 0 ? "−" + formatAmount(-stats.delta) : "0",
    unit: unitLabel(unit),
  });

  const prevWeek = addDays(week, -7);

  return <div className="tr tr-page tr-stats">
    <header className="tr-stats-head">
      <button type="button" className="tr-stats-back" onClick={() => back()}>
        <Icon name="chevronLeft" size={20} /> {t("Train")}
      </button>
      <h1>{t("Weekly stats")}</h1>
      <div className="tr-stats-switcher">
        <button type="button" className="tr-stats-step" aria-label={t("Previous week")} onClick={goPrev}>
          <Icon name="chevronLeft" size={20} />
        </button>
        <p className="tr-stats-range-text" aria-live="polite">
          <span className="tr-stats-range">{weekRange(week)}</span>
          {relative ? <span className="tr-stats-rel"> · {relative}</span> : null}
        </p>
        <button type="button" className="tr-stats-step" aria-label={t("Next week")} disabled={isCurrentWeek} onClick={goNext}>
          <Icon name="chevronRight" size={20} />
        </button>
      </div>
    </header>
    <div className="tr-scroll">
      <section className="tr-card tr-stats-card tr-stats-volume" {...chartScrubProps(true, { onTouchStart })} onTouchEnd={onTouchEnd}>
        <div className="tr-stats-volume-head">
          <span className="tr-stats-card-title">{t("Weekly volume")}</span>
          {!empty ? <span className={"tr-stats-delta" + (stats.delta > 0 ? " tr-stats-delta-pos" : "")}>{deltaText}</span> : null}
        </div>
        <p className="tr-stats-big">
          {volumeApprox && !empty
            ? t("≈{amount} {unit}", { amount: formatAmount(displayVolume), unit: unitLabel(unit) })
            : t("{amount} {unit}", { amount: formatAmount(displayVolume), unit: unitLabel(unit) })}
        </p>
        <p className="tr-stats-meta">
          {t("{count, plural, one {# lift} other {# lifts}}", { count: stats.workouts })} · {t("{count, plural, one {# set} other {# sets}}", { count: stats.sets })} · {formatDuration(stats.minutes)}
        </p>

        <div className="tr-stats-chart" key={week} style={{ height: layout.height }}>
          {layout.averageLabel ? (
            <span className="tr-stats-avg-label" style={{
              left: (layout.averageLabel.x * 100) + "%",
              top: layout.averageLabel.y,
              width: (layout.averageLabel.width * 100) + "%",
            }}>
              {t("{amount} {unit} avg", { amount: formatAmount(stats.average), unit: unitLabel(unit) })}
            </span>
          ) : null}
          {layout.valueLabel && maxDay > 0 ? (
            <span className="tr-stats-value-label" style={{
              left: (layout.valueLabel.x * 100) + "%",
              top: layout.valueLabel.y,
              width: (layout.valueLabel.width * 100) + "%",
            }}>
              {compact(maxDay)}
            </span>
          ) : null}
          {layout.averageLineY !== null ? (
            <span className="tr-stats-avg-line" style={{ top: layout.averageLineY }} aria-hidden="true" />
          ) : null}
          {layout.bars.map((bar, i) => (
            <span
              key={i}
              className={stats.days[i] ? "tr-stats-bar dth-up" : "tr-stats-bar"}
              data-empty={stats.days[i] ? undefined : true}
              style={{
                left: (bar.x * 100) + "%",
                top: bar.y,
                width: (bar.width * 100) + "%",
                height: bar.height,
                animationDelay: (i * 30) + "ms",
              }}
            />
          ))}
        </div>
        <div className="tr-stats-days">
          {dayLetters().map((letter, i) => {
            const day = addDays(week, i);
            const isToday = isCurrentWeek && day === today;
            return <span key={i} className="tr-stats-day-cell">
              <span className="tr-stats-day" data-today={isToday || undefined}>{letter}</span>
            </span>;
          })}
        </div>
        {empty ? <p className="tr-stats-empty-line">{t("No lifts logged this week yet.")}</p> : null}
      </section>

      <section className="tr-card tr-stats-card tr-stats-muscles-card">
        <h2 className="tr-stats-card-title-strong">{t("Muscles worked")}</h2>
        {empty ? (
          <div className="tr-stats-muscles-empty">
            <div className="tr-stats-figure tr-stats-figure-empty">
              <Muscles worked={stats.muscles} />
            </div>
            <p className="tr-stats-muscles-empty-text">
              {t("Finish a workout to see your weekly volume, worked muscles and PRs here.")}
            </p>
          </div>
        ) : (
          <div className="tr-stats-muscles-body">
            <ul className="tr-stats-regions">
              {stats.regions.map(r => (
                <li key={r.region} className="tr-stats-region" data-zero={!r.sets || undefined}>
                  <span className="tr-stats-region-name">{regionName(r.region)}</span>
                  <span className="tr-stats-region-count">{t("{count, plural, one {# set} other {# sets}}", { count: r.sets })}</span>
                </li>
              ))}
            </ul>
            <div className="tr-stats-figure">
              <Muscles worked={stats.muscles} />
            </div>
          </div>
        )}
      </section>

      {!empty && stats.prs.length ? (
        <section className="tr-card tr-stats-card tr-stats-prs-card">
          <div className="tr-stats-volume-head">
            <h2 className="tr-stats-card-title-strong">{t("Personal records")}</h2>
            <span className="tr-stats-prs-count">{t("{count} this week", { count: stats.prs.length })}</span>
          </div>
          {stats.prs.map((pr, i) => {
            const loggedUnit = prLoadUnit(pr, data.sessions);
            const note = loggedUnit ? loggedInNote([loggedUnit], unit) : "";
            const approx = loggedUnit !== null && loggedUnit !== unit;
            const exercise = byId.get(pr.exerciseId);
            const exerciseName = exercise
              ? pr.exerciseId.startsWith("custom-") ? exercise.name : t(exercise.name)
              : t("Exercise");
            return <button
              type="button"
              key={pr.exerciseId + ":" + pr.kind + ":" + pr.basis + ":" + pr.sessionId + ":" + i}
              className="tr-stats-pr"
              onClick={() => push({ name: "exercise", id: pr.exerciseId })}
            >
              <span className="tr-tile tr-green tr-stats-pr-tile" aria-hidden="true"><Icon name="trophy" size={20} /></span>
              <span className="tr-stats-pr-main">
                <span className="tr-stats-pr-name">{exerciseName}</span>
                <span className="tr-stats-pr-detail">{pr.label} · {pr.detail}</span>
                {note ? <span className="tr-stats-pr-note">{note}</span> : null}
              </span>
              <span className="tr-stats-pr-value">
                <span className="tr-stats-pr-amount">{approx
                  ? t("≈{amount} {unit}", { amount: formatAmount(pr.value), unit: unitLabel(unit) })
                  : t("{amount} {unit}", { amount: formatAmount(pr.value), unit: unitLabel(unit) })}</span>
                {pr.gain > 0 ? <span className="tr-stats-pr-gain">{t("+{amount} {unit}", { amount: formatAmount(pr.gain), unit: unitLabel(unit) })}</span> : null}
              </span>
            </button>;
          })}
        </section>
      ) : null}

      {empty ? <>
        <button type="button" className="tr-primary tr-stats-start" onClick={() => home()}>
          <Icon name="train" size={20} /> {t("Start workout")}
        </button>
        <button
          type="button"
          className="tr-stats-last-week"
          onClick={() => switchWeek(prevWeek)}
        >
          {t("View last week ({range})", { range: weekRange(prevWeek) })}
        </button>
      </> : null}
    </div>
  </div>;
}
