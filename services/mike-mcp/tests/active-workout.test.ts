import { describe, expect, it } from "vitest";
import { harness } from "./support/harness";
import type { ActiveWorkoutRow } from "../../../src/lib/train/activeWorkout";

const session_id = "ef6662cd-65a8-4aac-ba39-81dbee2ca129";
async function live() {
  const h = await harness({ scopes: ["workout:live"] });
  h.mock.tables.workout_sync.push({ owner_id: h.user.id, enabled: true });
  const row: ActiveWorkoutRow = {
    owner_id: h.user.id, session_id, started_ms: h.ctx.now().getTime(), updated_at: h.ctx.now().toISOString(),
    source: "phone", edit_version: 1, body: { name: "Gym", note: "", unit: "kg", lifts: [] },
  };
  h.mock.tables.active_workouts.push({ ...row });
  const write = (name: string, edit: object, version = h.mock.tables.active_workouts[0].edit_version) =>
    h.call(name, { session_id, version, edit });
  return { ...h, exercise: (edit: object) => write("edit_active_exercise", edit),
    set: (edit: object, version?: number) => write("edit_active_set", edit, version) };
}

describe("live sessions over MCP and PostgREST", () => {
  it("does not widen old grants, bypass budgets or read another owner", async () => {
    const h = await live();
    const old = await harness({ scopes: ["workout:read", "workout:write"] });
    expect((await old.call("get_active_workout")).data.required_scope).toBe("workout:live");
    const other = await harness({ mock: h.mock, user: h.mock.addUser("other@example.test"), scopes: ["workout:live"] });
    expect((await other.call("get_active_workout")).data.error).toBe("workout_history_off");
    h.mock.tables.workout_sync.push({ owner_id: other.user.id, enabled: true });
    expect((await other.call("get_active_workout")).data.active_workout).toBeNull();
    h.budget.limit = 0;
    expect((await h.exercise({ action: "add", exercise_id: "leg-press" })).data.error).toBe("rate_limited");
    h.reads.limit = 0;
    expect((await h.call("get_active_workout")).data.error).toBe("rate_limited");
  });

  it("edits sets by stable id with completion validation, replay protection and units", async () => {
    const h = await live();
    const read = await h.call("get_active_workout", { exercise_search: "leg press" });
    expect(read.data.matches).toContainEqual({ exercise_id: "leg-press", name: "Leg press" });
    const add = await h.exercise({ action: "add", exercise_id: "leg-press" });
    const { lift_id, sets } = add.data.active_workout.exercises[0];
    const update = { action: "update", lift_id, set_id: sets[0].set_id };
    expect((await h.set({ ...update, complete: true })).data.error).toBe("invalid_edit");
    expect((await h.set({ ...update, rest_seconds: -1 })).isError).toBe(true);
    const change = await h.set({ ...update, complete: true, weight: 62.5, reps: 8, rest_seconds: 75 });
    expect(change.data.active_workout.exercises[0].sets[0]).toMatchObject({
      weight: "62.5", unit: "kg", reps: "8", rest_seconds: 75, complete: true,
    });
    expect((await h.set({ ...update, complete: false }, 2)).data.error).toBe("workout_conflict");
    expect((await h.exercise({ action: "swap", lift_id, exercise_id: "push-up" })).data.error).toBe("invalid_edit");
    expect((await h.set({ ...update, complete: false })).data.active_workout.exercises[0].sets[0].complete).toBe(false);
    expect((await h.set({ action: "add", lift_id })).data.active_workout.exercises[0].sets).toHaveLength(2);
    expect((await h.set({ ...update, action: "remove" })).data.active_workout.exercises[0].sets).toHaveLength(1);
    expect(h.mock.tables.active_workouts[0].source).toBe("agent");
  });

  it("supports notes, swap, exact permutations, removal and a concurrent phone CAS", async () => {
    const h = await live();
    const add = await h.exercise({ action: "add", exercise_id: "leg-press", sets: 3 });
    const lift_id = add.data.active_workout.exercises[0].lift_id;
    await h.exercise({ action: "note", lift_id, note: "Slow" });
    await h.exercise({ action: "note", note: "Day 1" });
    await h.exercise({ action: "swap", lift_id, exercise_id: "push-up" });
    const two = await h.exercise({ action: "add", exercise_id: "leg-press" });
    const [a, b] = two.data.active_workout.exercises;
    expect(a).toMatchObject({ note: "Slow", exercise_id: "push-up" });
    expect(two.data.active_workout.note).toBe("Day 1");
    expect((await h.exercise({ action: "reorder", lift_ids: [a.lift_id, a.lift_id] })).data.error).toBe("invalid_edit");
    const moved = await h.exercise({ action: "reorder", lift_ids: [b.lift_id, a.lift_id] });
    expect(moved.data.active_workout.exercises[0].lift_id).toBe(b.lift_id);
    expect((await h.exercise({ action: "remove", lift_id: b.lift_id })).data.active_workout.exercises).toHaveLength(1);
    const save = h.ctx.db.editActiveWorkout;
    h.ctx.db.editActiveWorkout = (row, body) => {
      h.mock.tables.active_workouts[0].edit_version = row.edit_version + 1;
      return save(row, body);
    };
    expect((await h.exercise({ action: "remove", lift_id: a.lift_id })).data.error).toBe("workout_conflict");
    expect((await h.call("get_active_workout")).data.active_workout.exercises).toHaveLength(1);
  });
});
