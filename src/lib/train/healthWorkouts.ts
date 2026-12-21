import { msg } from "../../i18n";
import { localDateKey } from "../dates";
import type { WorkoutSession } from "./types";

/** Source and metrics stay outside Training, which is persisted and exported. */
export interface HealthWorkout {
  session: WorkoutSession;
  source: string;
  averageBpm?: number;
  activeKcal?: number;
}

/** English activity names MikeHealthPlugin.activityName sends; rows show them through t(). */
export const HEALTH_ACTIVITY_NAMES = [
  msg("Strength training"), msg("Functional strength"), msg("HIIT"), msg("Cross training"),
  msg("Core training"), msg("Run"), msg("Walk"), msg("Cycling"), msg("Swim"), msg("Hike"),
  msg("Rowing"), msg("Elliptical"), msg("Stairs"), msg("Yoga"), msg("Pilates"), msg("Stretching"),
  msg("Dance"), msg("Boxing"), msg("Martial arts"), msg("Tennis"), msg("Pickleball"),
  msg("Basketball"), msg("Soccer"), msg("Golf"), msg("Climbing"), msg("Snowboarding"),
  msg("Skiing"), msg("Mixed cardio"), msg("Cooldown"), msg("Workout"),
] as const;

function label(value: unknown, fallback: string) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 80) : fallback;
}

export function parseHealthWorkouts(payload: unknown, includeEnergy: boolean, now = Date.now()): HealthWorkout[] {
  if (!payload || typeof payload !== "object" || !("workouts" in payload) || !Array.isArray(payload.workouts)) {
    throw new Error("Invalid workout response");
  }
  const rows: HealthWorkout[] = [];
  for (const item of payload.workouts) {
    if (!item || typeof item !== "object") continue;
    const { id, start, end, seconds, averageBpm, activeKcal } = item;
    if (typeof id !== "string" || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id) ||
        typeof start !== "string" || typeof end !== "string") continue;
    const from = Date.parse(start), to = Date.parse(end);
    if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to || to > now ||
        !Number.isFinite(seconds) || seconds <= 0 || seconds > (to - from) / 1000 + 1) continue;
    const endedAt = new Date(to).toISOString();
    rows.push({
      source: label(item.source, "Apple Health"),
      averageBpm: Number.isFinite(averageBpm) && averageBpm > 0 && averageBpm <= 300 ? Math.round(averageBpm) : undefined,
      activeKcal: includeEnergy && Number.isFinite(activeKcal) && activeKcal >= 0 ? Math.round(activeKcal) : undefined,
      session: {
        id: "health:" + id.toLowerCase(), name: label(item.type, msg("Workout")),
        startedAt: new Date(from).toISOString(), endedAt, date: localDateKey(new Date(from)),
        durationSeconds: seconds, updatedAt: endedAt, editVersion: 0, deletedAt: null,
        exercises: [], deload: false,
      },
    });
  }
  return rows.sort((a, b) => b.session.startedAt.localeCompare(a.session.startedAt));
}

// Require most of BOTH intervals. A short warm-up inside a long gym visit,
// adjacent sessions and quick logs with no measured interval stay separate.
function overlap(a: WorkoutSession, b: WorkoutSession) {
  if (!a.endedAt || !b.endedAt || a.untimed || b.untimed) return 0;
  const a0 = Date.parse(a.startedAt), a1 = Date.parse(a.endedAt);
  const b0 = Date.parse(b.startedAt), b1 = Date.parse(b.endedAt);
  return (Math.min(a1, b1) - Math.max(a0, b0)) / Math.max(a1 - a0, b1 - b0);
}

/** Rebuild a view on each read. Never mutate a saved lift, draft or deletion. */
export function workoutTimeline(local: WorkoutSession[], imports: HealthWorkout[]) {
  const sessions = local.slice();
  const byId = new Map<string, HealthWorkout>();
  const seen = new Set<string>();
  for (const row of imports) {
    const incoming = row.session;
    if (seen.has(incoming.id)) continue;
    seen.add(incoming.id);
    let match = sessions.find(s => s.id === incoming.id);
    if (!match) {
      let best = .7;
      for (const candidate of sessions) {
        const score = overlap(candidate, incoming);
        if (score >= best) { match = candidate; best = score; }
      }
    }
    if (match?.deletedAt) continue;
    if (!match) sessions.push(incoming);
    const session = match ?? incoming;
    const previous = byId.get(session.id);
    // Prefer the source with more recorded metrics, without adding calories
    // or averaging across different devices.
    const quality = (r: HealthWorkout) => Number(r.activeKcal != null) + Number(r.averageBpm != null);
    if (!previous || quality(row) > quality(previous)) byId.set(session.id, { ...row, session });
  }
  return { sessions, byId };
}
