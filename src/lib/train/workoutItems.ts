/** One row of `workout_items` (supabase/migrations/20261222010000_workout_sync.sql) and the check that a stored body is
 *  something Train can read. Shared by the app's sync and by the MCP Worker, so it imports nothing with side effects. */

export type WorkoutItemKind = "session" | "routine" | "exercise";

export interface WorkoutItemRow {
  owner_id: string;
  kind: WorkoutItemKind;
  item_id: string;
  local_date: string | null;
  body: Record<string, unknown>;
  edit_version: number;
  updated_at?: string;
  deleted_at: string | null;
}

export const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const text = (v: unknown): v is string => typeof v === "string";

/** Set kinds are open: a newer app may add some. */
export function isSessionBody(v: unknown): boolean {
  return isRecord(v) && text(v.id) && text(v.startedAt) && text(v.endedAt) && isDay(v.date) && text(v.updatedAt) && !v.deletedAt && Array.isArray(v.exercises) &&
    v.exercises.every(x => isRecord(x) && text(x.exerciseId) && Array.isArray(x.sets) && x.sets.every(s =>
      isRecord(s) && text(s.id) && text(s.kind) && typeof s.reps === "number" && text(s.completedAt) &&
      (s.load === null || (isRecord(s.load) && typeof s.load.amount === "number" && (s.load.unit === "kg" || s.load.unit === "lb")))));
}

export function isPlanBody(v: unknown): boolean {
  return isRecord(v) && text(v.id) && text(v.name) && (v.unit === "kg" || v.unit === "lb") && text(v.updatedAt) && Array.isArray(v.exercises) &&
    v.exercises.every(x => isRecord(x) && text(x.id) && text(x.exerciseId) && Array.isArray(x.sets) && x.sets.every(s =>
      isRecord(s) && text(s.id) && text(s.weight) && text(s.reps) && typeof s.rest === "number"));
}
