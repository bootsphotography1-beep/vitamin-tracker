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
  if (row.activeKcal != null) parts.push(row.activeKcal + " active kcal");
  if (row.averageBpm != null) parts.push(row.averageBpm + " bpm avg");
  return parts.join(" · ");
}

export function HealthRow({ row }: { row: HealthWorkout }) {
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
      <strong>{session.name || "Workout"}</strong>
      <small>{healthMetrics(row)}</small>
      <span className="tr-accent">{sets ? "Edit sets & reps" : "Add sets & reps"}</span>
    </span>
    <Icon name="chevronRight" size={20}/>
  </button>;
}

export function HealthWorkouts() {
  const { health } = useTraining();
  const { push } = useTrainNav();
  if (!health || health.status === "hidden") return null;
  const { status, error, byId } = health;
  const recent = [...byId.values()];
  const action = status === "connect" ? "Connect" : status === "off" ? "Turn on" :
    status === "loading" ? "Syncing…" : status === "error" ? "Try again" : "Refresh";
  return <section className="tr-card tr-health" aria-label="Apple Health workouts">
    <div className="tr-between">
      <b>Apple Health</b>
      <button type="button" className="tr-accent" disabled={status === "loading"}
        onClick={() => { haptic("light"); void health.sync(); }}>{action}</button>
    </div>
    <small role="status">{error ?? (status === "off" ? "Workout imports are off. Turn them on to see recent sessions here and in Today." :
      status === "ready" && !recent.length ? "No workouts found in the last 30 days. Sync your tracker, then check Workouts in Health → Profile → Apps → Mike. No Apple Watch needed." :
      recent.length ? "No Apple Watch needed. Workouts sync automatically. Add sets and reps only if you want to track lifts." :
      "No Apple Watch needed. See workouts from WHOOP, Garmin or other apps that share with Apple Health. Log sets and reps here or during a Mike workout.")}</small>
    {recent.slice(0, 2).map(row => <HealthRow key={row.session.id} row={row}/>)}
    {recent.length > 2 && <button type="button" className="tr-health-all" onClick={() => push({ name: "history" })}>
      All workouts <Icon name="chevronRight" size={16}/>
    </button>}
  </section>;
}
