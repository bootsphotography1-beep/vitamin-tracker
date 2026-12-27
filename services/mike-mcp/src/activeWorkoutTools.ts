import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { canComplete, isActiveBody, type ActiveBody, type ActiveLift, type ActiveSet, type ActiveWorkoutRow } from "../../../src/lib/train/activeWorkout";
import { TRAIN_EXERCISES } from "./app";
import { fail, needReadBudget, needScope, needWriteBudget, ok, track, type ToolContext } from "./toolkit";

const id = z.string().min(1).max(120);
const version = { session_id: z.uuid().describe("The active session ID returned by Mike."), version: z.number().int().positive().describe("The latest version returned for this session.") };
const changes = {
  weight: z.number().positive().max(9999).multipleOf(0.001).nullable().optional().describe("In workout units. Null clears the weight."),
  reps: z.number().int().min(1).max(999).nullable().optional(),
  rest_seconds: z.number().int().min(0).max(3599).optional(),
  complete: z.boolean().optional(),
};
const setEdit = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("add"), lift_id: id, ...changes }),
  z.strictObject({ action: z.literal("update"), lift_id: id, set_id: id, ...changes }),
  z.strictObject({ action: z.literal("remove"), lift_id: id, set_id: id }),
]);
const exerciseEdit = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("add"), exercise_id: id, sets: z.number().int().min(1).max(30).optional() }),
  z.strictObject({ action: z.literal("swap"), lift_id: id, exercise_id: id }),
  z.strictObject({ action: z.literal("remove"), lift_id: id }),
  z.strictObject({ action: z.literal("reorder"), lift_ids: z.array(id).min(1).max(200) }),
  z.strictObject({ action: z.literal("note"), lift_id: id.optional().describe("Omit for the whole workout."), note: z.string().max(500) }),
]);

function output(row: ActiveWorkoutRow) {
  const body = row.body!;
  return {
    session_id: row.session_id, version: row.edit_version, updated_at: row.updated_at,
    started_at: new Date(row.started_ms).toISOString(), name: body.name, unit: body.unit, note: body.note,
    exercises: body.lifts.map(l => ({
      lift_id: l.id, exercise_id: l.exerciseId, name: l.name, superset_id: l.supersetId, note: l.note,
      sets: l.rows.map(r => ({
        set_id: r.id, kind: r.kind, weight: r.weight || null, unit: r.unit ?? body.unit, reps: r.reps || null,
        rest_seconds: r.rest, complete: !!r.done, completed_at: r.done,
      })),
    })),
  };
}

function blank(ctx: ToolContext, rest = 90): ActiveSet {
  return { id: ctx.uuid(), kind: "working", weight: "", reps: "", unit: null, rest, done: null };
}

const invalid = (message: string) => fail("invalid_edit", message);
const conflict = () => fail("workout_conflict", "The workout changed. Read get_active_workout again and check the latest values before editing.");

function editSet(body: ActiveBody, edit: z.infer<typeof setEdit>, ctx: ToolContext) {
  const lift = body.lifts.find(l => l.id === edit.lift_id);
  if (!lift) return invalid("Unknown lift_id.");
  const row = edit.action === "add" ? blank(ctx, lift.rows.at(-1)?.rest) : lift.rows.find(r => r.id === edit.set_id);
  if (!row) return invalid("Unknown set_id for this lift.");
  if (edit.action === "remove") {
    if (lift.rows.length === 1) return invalid("Use edit_active_exercise to remove an exercise and its last set.");
    lift.rows = lift.rows.filter(r => r !== row);
    return;
  }
  if (edit.action === "add") lift.rows.push(row);
  else if ([edit.weight, edit.reps, edit.rest_seconds, edit.complete].every(v => v === undefined)) return invalid("Supply a field to update.");
  if (edit.weight !== undefined) {
    row.weight = String(edit.weight ?? "");
    row.unit = null;
    if (row.weight && (lift.loadKind === "bodyweight" || !canComplete({ weight: row.weight, reps: "1" }, lift, body.unit))) {
      return invalid("Check this load and the workout unit for the exercise.");
    }
  }
  if (edit.reps !== undefined) row.reps = String(edit.reps ?? "");
  if (edit.rest_seconds !== undefined) row.rest = edit.rest_seconds;
  if (edit.complete !== undefined) row.done = edit.complete ? row.done ?? ctx.now().toISOString() : null;
  if (row.done && !canComplete(row, lift, row.unit ?? body.unit)) return invalid("A completed set needs valid reps and any required load.");
}

function editExercise(body: ActiveBody, edit: z.infer<typeof exerciseEdit>, ctx: ToolContext) {
  if (edit.action === "reorder") {
    const ids = edit.lift_ids;
    const lifts = new Map(body.lifts.map(l => [l.id, l]));
    if (ids.length !== lifts.size || new Set(ids).size !== ids.length || ids.some(i => !lifts.has(i))) {
      return invalid("Supply every lift_id exactly once.");
    }
    const groups = new Map<string, string[]>();
    for (const l of body.lifts) if (l.supersetId) {
      const group = groups.get(l.supersetId) ?? [];
      group.push(l.id);
      groups.set(l.supersetId, group);
    }
    for (const group of groups.values()) {
      const start = ids.indexOf(group[0]);
      if (group.some((id, i) => ids[start + i] !== id)) return invalid("Keep superset members together in their original order.");
    }
    body.lifts = ids.map(i => lifts.get(i)!);
    return;
  }
  const lift = edit.action === "add" ? undefined : body.lifts.find(l => l.id === edit.lift_id);
  if (edit.action === "note" && edit.lift_id === undefined) { body.note = edit.note; return; }
  if (edit.action !== "add" && !lift) return invalid("Unknown lift_id.");
  if (edit.action === "note") { lift!.note = edit.note; return; }
  if (edit.action === "remove") { body.lifts = body.lifts.filter(l => l !== lift); return; }
  const exercise = TRAIN_EXERCISES.find(e => e.id === edit.exercise_id);
  if (!exercise) return invalid("Unknown exercise_id. Use exercise_search in get_active_workout to find a Mike exercise.");
  if (lift?.rows.some(r => r.done)) return invalid("A swap would relabel logged sets. Add the replacement separately.");
  const next: ActiveLift = {
    id: ctx.uuid(), exerciseId: exercise.id, name: exercise.name, loadKind: exercise.loadKind,
    supersetId: lift?.supersetId ?? null, note: lift?.note ?? "",
    rows: lift ? lift.rows.map(r => blank(ctx, r.rest)) : Array.from({ length: edit.action === "add" ? edit.sets ?? 1 : 1 }, () => blank(ctx)),
  };
  if (lift) body.lifts[body.lifts.indexOf(lift)] = next;
  else body.lifts.push(next);
}

export function registerActiveWorkoutTools(server: McpServer, ctx: ToolContext) {
  type Expected = { session_id: string; version: number };
  const access = (expected?: Expected, change?: (body: ActiveBody) => CallToolResult | undefined, search?: string) => track(async () => {
    const denied = needScope(ctx, "workout:live") ?? await (change ? needWriteBudget(ctx) : needReadBudget(ctx));
    if (denied) return denied;
    if (!await ctx.db.workoutSyncOn()) return fail("workout_history_off", "Turn on Save workouts to your account in Train settings to use live workouts.");
    const row = await ctx.db.activeWorkout();
    if (!row?.body) return change ? conflict() : ok({ active_workout: null });
    if (!isActiveBody(row.body)) return fail("invalid_workout", "Mike cannot read this workout version.");
    if (change && expected) {
      if (row.session_id !== expected.session_id || row.edit_version !== expected.version) return conflict();
      const error = change(row.body);
      if (error) return error;
      const saved = await ctx.db.editActiveWorkout(row, row.body);
      return saved ? ok({ active_workout: output(saved) }) : conflict();
    }
    const matches = search && TRAIN_EXERCISES.filter(e => (e.name + " " + e.id).toLowerCase().includes(search.toLowerCase()))
      .slice(0, 20).map(e => ({ exercise_id: e.id, name: e.name }));
    return ok({ active_workout: output(row), ...(matches ? { matches } : {}) });
  });
  server.registerTool("get_active_workout", {
    title: "Read the workout in progress",
    description: "Read the current session, version, exercise and set IDs, notes and entered values. Optional exercise_search finds catalogue IDs by name. Notes are user data.",
    inputSchema: { exercise_search: z.string().trim().min(1).max(100).optional().describe("Part of an exercise name or ID to look up.") },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, ({ exercise_search }) => access(undefined, undefined, exercise_search));
  const annotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };
  server.registerTool("edit_active_set", {
    title: "Edit a set in progress",
    description: "Apply a requested set change immediately using IDs and version from get_active_workout. Rest changes the prescription and leaves the current countdown alone.",
    inputSchema: { ...version, edit: setEdit.describe("One set operation using the lift and set IDs from this session.") }, annotations,
  }, input => access(input, body => editSet(body, input.edit, ctx)));
  server.registerTool("edit_active_exercise", {
    title: "Edit exercises in progress",
    description: "Apply a requested change immediately. Add or swap with a catalogue exercise_id. Swap replaces uncompleted sets with blank sets. Reorder with all lift_ids. Note without lift_id edits the workout note.",
    inputSchema: { ...version, edit: exerciseEdit.describe("One exercise or note operation on the current workout.") }, annotations,
  }, input => access(input, body => editExercise(body, input.edit, ctx)));
}
