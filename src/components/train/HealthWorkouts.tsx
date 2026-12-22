import { useState } from "react";
import { t, useT } from "../../i18n";
import { formatShort } from "../../lib/dates";
import { haptic } from "../../lib/haptics";
import type { HealthWorkout } from "../../lib/train/healthWorkouts";
import { sessionDurationLabel } from "../../lib/train/stats";
import { Icon } from "../ui/Icon";
import { useTrainNav } from "./nav";
import { useTraining } from "./TrainingContext";
import "./healthWorkouts.css";

export function healthMetrics(row: HealthWorkout) {
  const parts = [sessionDurationLabel(row.session)];
  if (row.activeKcal != null) parts.push(t("{kcal} active kcal", { kcal: row.activeKcal }));
  if (row.averageBpm != null) parts.push(t("{bpm} bpm avg", { bpm: row.averageBpm }));
  return parts.join(" · ");
}

export function HealthRow({ row }: { row: HealthWorkout }) {
  const t = useT();
  const { push } = useTrainNav();
  const { session, source } = row;
  const time = new Date(session.startedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const sets = session.exercises.reduce((n, exercise) => n + exercise.sets.length, 0);
  return <button type="button" className="tr-health-row" onClick={() => {
    haptic("selection");
    push({ name: "edit-session", id: session.id });
  }}>
    <span>
      <small>{source} · {formatShort(session.date)} · {time}</small>
      <strong>{session.name ? t(session.name) : t("Workout")}</strong>
      <small>{healthMetrics(row)}</small>
      <span className="tr-accent">{sets ? t("Edit sets & reps") : t("Add sets & reps")}</span>
    </span>
    <Icon name="chevronRight" size={20}/>
  </button>;
}

export function HealthWorkouts() {
  const t = useT();
  const { health } = useTraining();
  const { push } = useTrainNav();
  const [open, setOpen] = useState(false);
  if (!health || health.status === "hidden") return null;
  const { status, error, byId } = health;
  const recent = [...byId.values()].sort((a, b) => b.session.startedAt.localeCompare(a.session.startedAt));
  const count = recent.length;
  const action = status === "connect" ? t("Connect") : status === "off" ? t("Turn on") :
    status === "loading" ? t("Syncing…") : status === "error" ? t("Try again") : t("Refresh");
  const statusLine = status === "error" ? t("Couldn’t read workouts")
    : status === "off" ? t("Imports are off")
    : status === "connect" ? t("Not connected")
    : status === "loading" && !count ? t("Syncing…")
    : count ? t("{count, plural, one {# recent workout} other {# recent workouts}}", { count })
    : t("No recent workouts");
  const explanation = error ? t(error)
    : status === "off" ? t("Workout imports are off. Turn them on to see recent sessions here and in Today.")
    : status === "connect" ? t("No Apple Watch needed. See workouts from WHOOP, Garmin or other apps that share with Apple Health. Log sets and reps here or during a Mike workout.")
    : status === "ready" && !count ? t("No workouts found in the last 30 days. Sync your tracker, then check Workouts in Health → Profile → Apps → Mike. No Apple Watch needed.")
    : null;
  return <section className="tr-card tr-health" data-open={open} data-testid="train-health-card" aria-label={t("Apple Health workouts")}>
    <button type="button" className="tr-health-toggle" aria-expanded={open} aria-controls="train-health-panel"
      data-testid="train-health-toggle"
      onClick={() => { haptic("light"); setOpen(o => !o); }}>
      <span className="tr-tile"><Icon name="heart"/></span>
      <span className="tr-health-heading">Apple Health<small role="status">{statusLine}</small></span>
      <Icon name="chevronDown" className="tr-health-chevron"/>
    </button>
    <div id="train-health-panel" className="tr-health-panel" data-testid="train-health-panel" {...(!open ? { inert: "" } : {})}>
      <div className="tr-health-panel-clip">
        <div className="tr-health-panel-body">
          {explanation && <small className="tr-health-note">{explanation}</small>}
          {recent.slice(0, 3).map(row => <HealthRow key={row.session.id} row={row}/>)}
          <div className="tr-health-footer">
            <button type="button" className="tr-accent" disabled={status === "loading"}
              onClick={() => { haptic("light"); void health.sync(); }}>{action}</button>
            {count > 0 && <button type="button" className="tr-health-all"
              onClick={() => { haptic("selection"); push({ name: "history" }); }}>
              {t("All workouts")} <Icon name="chevronRight" size={16}/>
            </button>}
          </div>
        </div>
      </div>
    </div>
  </section>;
}
