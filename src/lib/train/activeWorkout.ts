/** Wire format shared with Mike MCP. Hints, timers, heart-rate data and UI selection stay on the device. */
import { SET_KINDS, type LoadKind, type SetKind, type WeightUnit } from "./types";
import { isRecord } from "./workoutItems";

export interface ActiveSet {
  id: string;
  kind: SetKind;
  weight: string;
  unit: WeightUnit | null;
  reps: string;
  rest: number;
  done: string | null;
}
export interface ActiveLift {
  id: string;
  exerciseId: string;
  name: string;
  loadKind: LoadKind;
  supersetId: string | null;
  note: string;
  rows: ActiveSet[];
}
export interface ActiveBody {
  name: string;
  unit: WeightUnit;
  note: string;
  lifts: ActiveLift[];
}
export interface ActiveWorkoutRow {
  owner_id: string;
  session_id: string;
  started_ms: number;
  edit_version: number;
  updated_at: string;
  source: "phone" | "agent";
  body: ActiveBody | null;
}

const text = (s: unknown): s is string => typeof s === "string";
const unit = (s: unknown) => s === "kg" || s === "lb";
const loads: LoadKind[] = ["barbell", "dumbbell-pair", "dumbbell-single", "machine-stack", "bodyweight", "bodyweight-plus"];

export function isActiveBody(body: unknown): body is ActiveBody {
  const ids = new Set<string>();
  function unique(s: unknown) {
    if (!text(s) || !s || ids.has(s)) return false;
    ids.add(s);
    return true;
  }
  return isRecord(body) && text(body.name) && text(body.note) && unit(body.unit) && Array.isArray(body.lifts) &&
    body.lifts.every(l => isRecord(l) && unique(l.id) && text(l.exerciseId) && text(l.name) && text(l.note) &&
      loads.includes(l.loadKind as LoadKind) && (l.supersetId === null || text(l.supersetId)) &&
      Array.isArray(l.rows) && l.rows.every(r => isRecord(r) && unique(r.id) && SET_KINDS.includes(r.kind as SetKind) &&
        text(r.weight) && text(r.reps) && (r.unit === null || unit(r.unit)) && Number.isFinite(r.rest) &&
        (r.done === null || (text(r.done) && Number.isFinite(Date.parse(r.done))))));
}

export function canComplete(row: { weight: string; reps: string }, exercise: { loadKind: LoadKind }, unit: WeightUnit) {
  if (!/^\d+$/.test(row.reps) || +row.reps < 1 || +row.reps > 999) return false;
  if (exercise.loadKind === "bodyweight") return true;
  const kg = +row.weight * (unit === "kg" ? 1 : 0.45359237);
  const limit = exercise.loadKind.startsWith("dumbbell") ? 200 : exercise.loadKind === "machine-stack" ? 1000 : 600;
  return (kg > 0 || (exercise.loadKind === "bodyweight-plus" && !row.weight)) && kg <= limit;
}
