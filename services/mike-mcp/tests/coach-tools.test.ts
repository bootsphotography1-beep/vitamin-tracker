import { describe, expect, it } from "vitest";
import type { WorkoutSession } from "../src/app";
import { harness, type Harness } from "./support/harness";

const ALL = ["diary:read", "diary:write", "profile:read", "workout:read"] as const;
const NOW = "2026-12-22T12:30:00Z";
const open = (extra: Parameters<typeof harness>[0] = {}) => harness({ now: NOW, scopes: [...ALL], ...extra });

/* ------------------------------------------------------------------ photo and quick logging */

describe("log_meal from a photo", () => {
  it("photo log this keeps the portion, nutrients and note without creating a custom food", async () => {
    const h = await open();
    const r = await h.call("log_meal", {
      request_id: "photo-lunch-1", timezone: "UTC", meal: "lunch", source: "photo", note: "restaurant portion",
      items: [
        { name: "banana", servings: { count: 2, label: "medium banana", grams: 118 } },
        { name: "zzyzx house stew", servings: { count: 1.5, label: "bowl", grams: 300 }, estimate: { kcal: 540, protein_g: 30, carbs_g: 45, fat_g: 24, micros: { iron: 4.5 } } },
      ],
    });
    expect(r.isError, r.text).toBe(false);
    expect(r.data.items.map((i: any) => [i.grams, i.servings, i.source])).toEqual([[236, "2 × medium banana", "catalogue"], [450, "1.5 × bowl", "agent_estimate"]]);
    expect(r.data.items[1].kcal).toBe(540);

    const stew = h.mock.tables.diary_entries[1] as any;
    expect(h.mock.tables.custom_foods).toHaveLength(0);
    expect(stew).toMatchObject({ food_ref_type: "catalogue", food_ref_id: null, food_name: "zzyzx house stew" });
    expect(stew.servings_snapshot.mike.foodId).toBe(`snap-${stew.client_entry_id}`);
    expect(stew.servings_snapshot.servings).toEqual([{ label: "bowl", grams: 300 }]); // the app offers it as "bowl (300 g)"
    expect(stew.servings_snapshot.agent).toMatchObject({ source: "photo", note: "restaurant portion", serving: { count: 1.5, label: "bowl" } });

    const day = await h.call("get_day", { timezone: "UTC", include_micros: true });
    expect(day.data.entries[1]).toMatchObject({ kcal: 540, protein_g: 30, carbs_g: 45, fat_g: 24, fiber_g: null, source: "photo", note: "restaurant portion", servings: "1.5 × bowl" });
    expect(day.data.micronutrients).toHaveLength(28);
    expect(day.data.micronutrients.find((m: any) => m.id === "iron")).toMatchObject({ unit: "mg", amount: expect.any(Number), target: 18, percent_of_target: expect.any(Number) });
    expect((await h.call("get_day", { timezone: "UTC" })).data.micronutrients).toBeUndefined();
  });

  it("logs the numbers of a label exactly when asked, even for a food the catalogue knows", async () => {
    const h = await open();
    const item = { name: "banana", grams: 100, estimate: { kcal: 321, protein_g: 9, carbs_g: 8, fat_g: 7 } };
    const matched = await h.call("log_meal", { timezone: "UTC", items: [item] });
    const exact = await h.call("log_meal", { timezone: "UTC", source: "label", items: [{ ...item, use_estimate: true }] });
    expect(matched.data.items[0].source).toBe("catalogue");
    expect(exact.data.items[0]).toMatchObject({ source: "agent_estimate", kcal: 321, protein_g: 9, note: expect.stringContaining("exactly") });
  });

  it("refuses a food without a portion, and use_estimate without numbers, and logs nothing", async () => {
    const h = await open();
    for (const [item, why] of [
      [{ name: "banana" }, /no portion/],
      [{ name: "banana", grams: 100, use_estimate: true }, /use_estimate needs an estimate/],
      [{ name: "banana", servings: { count: 100, label: "crate", grams: 3000 } }, /not between 1 g and 3000 g/],
    ] as const) {
      const r = await h.call("log_meal", { timezone: "UTC", items: [{ name: "apple", grams: 100 }, item] });
      expect(r.data.error).toBe("unresolved_items");
      expect(r.text).toMatch(why);
    }
    expect(h.mock.tables.diary_entries).toHaveLength(0);
  });
});

describe("quick_log", () => {
  it("saves only on explicit request and preserves the food after deleting the log", async () => {
    const h = await open();
    const args = { request_id: "save-quick-1", name: "Test mix", kcal: 80, carbs_g: 20, save_as_custom_food: true };
    const logged = await h.call("quick_log", args);
    expect(h.mock.tables.custom_foods).toHaveLength(1);
    expect(h.mock.tables.custom_foods[0].per_serving).toEqual({ energy: 80, carbohydrates: 20 });
    expect((await h.call("quick_log", { ...args, save_as_custom_food: false })).data.error).toBe("request_id_reused");
    expect((await h.call("delete_entry", { entry_id: logged.data.items[0].entry_id })).isError).toBe(false);
    expect(h.mock.tables.custom_foods[0].deleted_at).toBeNull();
  });

  it("logs exactly what it is given, leaves the rest unknown, replays and undoes", async () => {
    const h = await open();
    const args = { request_id: "quick-shake-1", timezone: "UTC", meal: "snacks", name: "Banana shake", kcal: 260, protein_g: 31, micros: { calcium: 300 }, source: "text" };
    const r = await h.call("quick_log", args);
    expect(r.data).toMatchObject({ logged: 1, already_logged: false, meal: "snacks", meal_totals: { kcal: 260, protein_g: 31 } });
    expect(r.data.items[0]).toMatchObject({ matched: "Banana shake", kcal: 260, protein_g: 31, carbs_g: null, fat_g: null });
    const row = h.mock.tables.diary_entries[0] as any;
    expect(row).toMatchObject({ food_name: "Banana shake", food_qualifier: "quick log", grams: 100, per_100g_snapshot: { energy: 260, protein: 31, calcium: 300 } });
    expect(h.mock.tables.custom_foods).toHaveLength(0);
    expect(row.servings_snapshot.servings).toEqual([{ label: "1 serving", grams: 100 }]);

    expect((await h.call("quick_log", args)).data.already_logged).toBe(true);
    expect((await h.call("quick_log", { ...args, kcal: 300 })).data.error).toBe("request_id_reused");
    expect(h.mock.tables.diary_entries).toHaveLength(1);
    expect((await h.call("undo_last")).data).toMatchObject({ count: 1, custom_foods_removed: 0 });
  });

  it("needs permission to write", async () => {
    const h = await open({ scopes: ["diary:read"] });
    expect((await h.call("quick_log", { name: "x", kcal: 1 })).data).toMatchObject({ error: "insufficient_scope", required_scope: "diary:write" });
  });
});

/* ------------------------------------------------------------------ nutrition history */

describe("get_nutrition_history", () => {
  const quick = (h: Harness, date: string, kcal: number, protein_g: number, extra = {}) => h.call("quick_log", { name: "Day", date, timezone: "UTC", kcal, protein_g, ...extra });

  it("gives each logged day, the missing ones, and an average that leaves today out", async () => {
    const h = await open();
    await quick(h, "2026-12-18", 1800, 90, { micros: { iron: 9 } });
    await quick(h, "2026-12-20", 1200, 60);
    await quick(h, "2026-12-20", 1000, 50, { micros: { iron: 18 } });
    await quick(h, "2026-12-22", 300, 10);
    h.reads.calls = 0;
    const r = await h.call("get_nutrition_history", { timezone: "UTC" });
    expect(r.data).toMatchObject({ from: "2026-12-16", to: "2026-12-22", days_logged: 3, days_without_food: ["2026-12-16", "2026-12-17", "2026-12-19", "2026-12-21"], trend: null });
    expect(r.data.days.map((d: any) => [d.date, d.entries, d.kcal, d.so_far])).toEqual([["2026-12-18", 1, 1800, undefined], ["2026-12-20", 2, 2200, undefined], ["2026-12-22", 1, 300, true]]);
    expect(r.data.daily_average).toMatchObject({ over_days: 2, kcal: 2000, protein_g: 100 });
    expect(r.data.average_micronutrients).toHaveLength(28);
    expect(r.data.average_micronutrients.find((m: any) => m.id === "iron")).toMatchObject({ amount: 13.5, target: 18, percent_of_target: 75 });
    expect(r.data.average_micronutrients.find((m: any) => m.id === "vitaminC").amount).toBeNull(); // unknown, not zero
    expect(r.data.targets.kcal).toBe(2000);
    expect(h.reads.calls).toBe(1);
  });

  it("compares the later days with the earlier ones once there are enough", async () => {
    const h = await open();
    for (let i = 0; i < 6; i++) await quick(h, `2026-12-1${i}`, i < 3 ? 2400 : 2000, i < 3 ? 80 : 110);
    const r = await h.call("get_nutrition_history", { timezone: "UTC", from: "2026-12-10", to: "2026-12-15" });
    expect(r.data.trend).toMatchObject({ kcal: { earlier_average: 2400, later_average: 2000, change: -400 }, protein_g: { change: 30 } });
  });

  it("reads a long range whole, and refuses impossible ones", async () => {
    const h = await open();
    const day = { id: crypto.randomUUID(), owner_id: h.user.id, local_date: "2026-12-01", timezone: "UTC" };
    h.mock.tables.diary_days.push(day);
    for (let i = 0; i < 1005; i++) h.mock.tables.diary_entries.push({ id: String(i).padStart(6, "0"), owner_id: h.user.id, diary_day_id: day.id, per_100g_snapshot: { energy: 100 }, grams: 1, deleted_at: null, client_entry_id: `x${i}` });
    const r = await h.call("get_nutrition_history", { timezone: "UTC", from: "2026-10-01", to: "2026-12-22" });
    expect(r.data.days).toMatchObject([{ entries: 1005, kcal: 1005 }]); // past one 1,000-row page
    for (const [args, error] of [
      [{ from: "2026-01-01" }, "range_too_long"], [{ from: "2026-12-22", to: "2026-12-01" }, "invalid_date"], [{ from: "2026-02-30" }, "invalid_date"], [{ timezone: "Mars/Base" }, "invalid_timezone"],
    ] as const) expect((await h.call("get_nutrition_history", { timezone: "UTC", ...args })).data.error, JSON.stringify(args)).toBe(error);
    expect((await h.call("get_nutrition_history", { timezone: "UTC", from: "2025-01-01", to: "2025-01-02" })).data.note).toMatch(/Nothing is logged/);
  });
});

/* ------------------------------------------------------------------ profile */

describe("get_profile", () => {
  const put = (h: Harness, doc_key: string, value: unknown) => h.mock.tables.account_documents.push({ owner_id: h.user.id, doc_key, body: { v: 1, value } });

  it("is its own permission: a diary connection from before cannot read body data", async () => {
    const h = await harness({ now: NOW });
    expect((await h.call("get_profile")).data).toMatchObject({ error: "insufficient_scope", required_scope: "profile:read" });
  });

  it("returns goal, body data and diet, and says plainly what Mike can't give", async () => {
    const h = await open();
    put(h, "nutrition_profile", { sex: "female", age: 34, heightCm: 168, weightKg: 64.5, activity: "light", goal: "lose", goalDeltaKg: -4 });
    put(h, "diet_preferences", { diet: "vegetarian", exclusions: ["dairy"] });
    const { data } = await h.call("get_profile");
    expect(data).toMatchObject({ sex: "female", age: 34, height_cm: 168, weight_kg: 64.5, diet: "vegetarian", avoids: ["dairy"] });
    expect(data.not_available.hydration).toMatch(/does not track water/);
    expect(data.not_available.weight_history).toMatch(/device/);
    expect((await (await open()).call("get_profile")).data).toMatchObject({ weight_kg: null, avoids: [], note: expect.stringContaining("No profile") });
  });
});

/* ------------------------------------------------------------------ workouts */

const set = (id: string, amount: number | null, reps: number, more = {}) => ({ id, kind: "working", load: amount === null ? null : { amount, unit: "kg" }, reps, completedAt: "2026-12-01T09:00:00Z", ...more });
function workout(id: string, date: string, exercises: [string, ReturnType<typeof set>[], string?][], more: Partial<WorkoutSession> = {}) {
  return { id, name: "Push", date, startedAt: `${date}T08:00:00.000Z`, endedAt: `${date}T08:45:00.000Z`, deload: false, updatedAt: `${date}T08:45:00.000Z`, editVersion: 1, deletedAt: null,
    exercises: exercises.map(([exerciseId, sets, note]) => ({ exerciseId, sets, ...(note ? { note } : {}) })), ...more };
}
const BENCH = "barbell-bench-press";
const store = (h: Harness, kind: string, body: any, more = {}) =>
  h.mock.tables.workout_items.push({ owner_id: h.user.id, kind, item_id: body.id, local_date: body.date ?? null, body, edit_version: 1, deleted_at: null, ...more });

async function trained(extra = {}) {
  const h = await open(extra);
  h.mock.tables.workout_sync.push({ owner_id: h.user.id, enabled: true });
  store(h, "exercise", { id: "custom-sled", name: "Sled push" });
  store(h, "session", workout("w1", "2026-12-01", [[BENCH, [set("a", 40, 10, { kind: "warmup" }), set("b", 60, 8), set("c", 60, 8)]], ["custom-sled", [set("d", null, 20)]]]));
  store(h, "session", workout("w2", "2026-12-15", [[BENCH, [set("e", 65, 6, { rir: 1 }), set("f", 50, 12, { kind: "myo-reps", pain: true })], "felt strong"]], { note: "Good sleep" }));
  store(h, "session", workout("w3", "2026-12-16", [[BENCH, [set("g", 200, 1)]]]), { deleted_at: "2026-12-17T00:00:00Z", body: {} });
  return h;
}
const TOOLS: [string, object][] = [["list_workouts", { timezone: "UTC" }], ["get_workout_details", {}], ["get_exercise_history", { exercise: "bench" }], ["get_personal_records", {}], ["list_routines", {}]];

describe("workout reads", () => {
  it("need the workout permission and the person's own switch, and say which is missing", async () => {
    const diaryOnly = await trained({ scopes: ["diary:read", "diary:write"] });
    const off = await open();
    off.mock.tables.workout_sync.push({ owner_id: off.user.id, enabled: false });
    const never = await open();
    const old = await open();
    delete old.mock.tables.workout_sync;
    for (const [name, args] of TOOLS) {
      expect((await diaryOnly.call(name, args as never)).data, name).toMatchObject({ error: "insufficient_scope", required_scope: "workout:read" });
      expect((await off.call(name, args as never)).data.error, name).toBe("workout_history_off");
      expect((await never.call(name, args as never)).text, name).toMatch(/Save workouts to your account/);
      expect((await old.call(name, args as never)).data.error, name).toBe("workout_history_unavailable");
    }
    expect(off.mock.requests.some((r) => r.path.endsWith("workout_items"))).toBe(false);
  });

  it("spend one read each and never another person's rows", async () => {
    const h = await trained();
    const other = h.mock.addUser("other@example.test");
    h.mock.tables.workout_items.push({ owner_id: other.id, kind: "session", item_id: "theirs", local_date: "2026-12-20", deleted_at: null, body: workout("theirs", "2026-12-20", [[BENCH, [set("z", 300, 1)]]]) });
    h.reads.calls = 0;
    for (const [name, args] of TOOLS) expect(JSON.stringify((await h.call(name, args as never)).data), name).not.toMatch(/theirs|300 kg/);
    expect(h.reads.calls).toBe(TOOLS.length);
  });

  it("list_workouts: newest first with sets as typed, the app's volume, and the range respected", async () => {
    const h = await trained();
    const { data } = await h.call("list_workouts", { timezone: "UTC" });
    expect(data.workouts.map((w: any) => w.workout_id)).toEqual(["w2", "w1"]);
    expect(data.workouts[1]).toMatchObject({ minutes: 45, sets: 3, volume_kg: 960, volume_lb: 2116 }); // the warm-up isn't volume
    expect(data.workouts[1].exercises[0].sets).toEqual(["40 kg x 10 (warmup)", "60 kg x 8", "60 kg x 8"]);
    expect(data.workouts[1].exercises[1]).toEqual({ exercise: "Sled push", sets: ["bodyweight x 20"] });
    expect(data.workouts[0]).toMatchObject({ note: "Good sleep", exercises: [{ sets: ["65 kg x 6", "50 kg x 12 (myo-reps)"] }] });
    expect(data.totals.workouts).toBe(2);
    expect((await h.call("list_workouts", { timezone: "UTC", from: "2026-12-10" })).data.totals.workouts).toBe(1);
    expect((await h.call("list_workouts", { timezone: "UTC", limit: 1 })).data).toMatchObject({ not_shown: 1, totals: { workouts: 2 } });
    expect((await h.call("list_workouts", { timezone: "UTC", from: "2025-01-01", to: "2025-02-01" })).data.note).toMatch(/No workouts/);
  });

  it("get_workout_details: every set field and the records it set; the latest by default", async () => {
    const h = await trained();
    const { data } = await h.call("get_workout_details");
    expect(data).toMatchObject({ workout_id: "w2", note: "Good sleep", exercises: [{ exercise_id: BENCH, note: "felt strong" }] });
    expect(data.exercises[0].sets).toEqual([{ kind: "working", weight: 65, unit: "kg", reps: 6, reps_in_reserve: 1 }, { kind: "myo-reps", weight: 50, unit: "kg", reps: 12, marked_painful: true }]);
    expect(data.records_set).toEqual([{ exercise: data.exercises[0].exercise, record: "heaviest weight", value_kg: 65, previous_kg: 60, set: "65 kg x 6" }]);
    expect((await h.call("get_workout_details", { workout_id: "w1" })).data.records_set).toEqual([]); // a first time beats nothing
    expect((await h.call("get_workout_details", { workout_id: "w3" })).data.error).toBe("not_found"); // deleted
  });

  it("get_exercise_history: finds the exercise by an ordinary name, asks when several match", async () => {
    const h = await trained();
    const { data } = await h.call("get_exercise_history", { exercise: "Bench press" });
    expect(data.workouts.map((w: any) => [w.workout_id, w.estimated_one_rep_max_kg])).toEqual([["w2", 78], ["w1", 76]]);
    expect(data.best).toMatchObject({ workouts: 2, last_done: "2026-12-15", heaviest_weight: { value_kg: 65, set: "65 kg x 6", date: "2026-12-15" }, best_set_volume: { value_kg: 480, date: "2026-12-01" } });
    store(h, "session", workout("w4", "2026-12-18", [["dumbbell-bench-press", [set("h", 20, 10)]]]));
    const several = await h.call("get_exercise_history", { exercise: "bench press" });
    expect(several.data.matches.map((m: any) => m.exercise_id).sort()).toEqual([BENCH, "dumbbell-bench-press"]);
    expect((await h.call("get_exercise_history", { exercise: BENCH })).data.best.exercise_id).toBe(BENCH);
    expect((await h.call("get_exercise_history", { exercise: "underwater basket press" })).data.error).toBe("not_found");
  });

  it("get_personal_records and list_routines", async () => {
    const h = await trained();
    store(h, "routine", { id: "p1", name: "Upper A", unit: "kg", createdAt: "x", updatedAt: "2026-12-10T00:00:00Z", exercises: [{ id: "e", exerciseId: BENCH, sets: [{ id: "s", weight: "60", reps: "8", rest: 90 }, { id: "t", weight: "", reps: "", rest: 60 }] }] });
    store(h, "routine", { id: "bad", name: 7 });
    const records = (await h.call("get_personal_records")).data.records;
    expect(records.map((r: any) => r.exercise_id)).toEqual([BENCH, "custom-sled"]);
    expect(records[1]).toMatchObject({ exercise: "Sled push", heaviest_weight: null, most_bodyweight_reps: { value: 20 } });
    const { routines } = (await h.call("list_routines")).data;
    expect(routines).toHaveLength(1);
    expect(routines[0]).toMatchObject({ name: "Upper A", exercises: [{ sets: [{ weight: "60 kg", reps: "8", rest_seconds: 90 }, { weight: null, reps: null, rest_seconds: 60 }] }] });
  });
});

describe("no tool asks whether the person pays", () => {
  it("lists every tool, and no description or answer mentions Pro or Premium", async () => {
    const h = await trained({ scopes: [...ALL, "workout:write"] });
    const { tools } = await h.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "delete_entry", "edit_active_exercise", "edit_active_set", "get_active_workout", "get_day", "get_exercise_history", "get_nutrition_history", "get_personal_records", "get_portion_references", "get_profile", "get_targets", "get_workout", "get_workout_details",
      "list_routines", "list_workouts", "log_meal", "log_workout", "quick_log", "search_foods", "undo_last",
    ]);
    expect(JSON.stringify(tools)).not.toMatch(/\bpro\b|premium|subscri|paywall|upgrade/i);
  });
});
