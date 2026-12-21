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
  if (!health || health.status === "hidden") return null;
  const { status, error, byId } = health;
  const recent = [...byId.values()];
  const action = status === "connect" ? t("Connect") : status === "off" ? t("Turn on") :
    status === "loading" ? t("Syncing…") : status === "error" ? t("Try again") : t("Refresh");
  return <section className="tr-card tr-health" aria-label={t("Apple Health workouts")}>
    <div className="tr-between">
      <b>Apple Health</b>
      <button type="button" className="tr-accent" disabled={status === "loading"}
        onClick={() => { haptic("light"); void health.sync(); }}>{action}</button>
    </div>
    <small role="status">{error != null ? t(error) : status === "off" ? t("Workout imports are off. Turn them on to see recent sessions here and in Today.") :
      status === "ready" && !recent.length ? t("No workouts found in the last 30 days. Sync your tracker, then check Workouts in Health → Profile → Apps → Mike. No Apple Watch needed.") :
      recent.length ? t("No Apple Watch needed. Workouts sync automatically. Add sets and reps only if you want to track lifts.") :
      t("No Apple Watch needed. See workouts from WHOOP, Garmin or other apps that share with Apple Health. Log sets and reps here or during a Mike workout.")}</small>
    {recent.slice(0, 2).map(row => <HealthRow key={row.session.id} row={row}/>)}
    {recent.length > 2 && <button type="button" className="tr-health-all" onClick={() => push({ name: "history" })}>
      {t("All workouts")} <Icon name="chevronRight" size={16}/>
    </button>}
  </section>;
}
