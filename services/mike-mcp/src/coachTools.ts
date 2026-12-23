/** Read-only tools that let a person's own agent coach them: nutrition over time, their profile, and their saved workouts. */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { round } from "./app";
import { averageTotals, macrosOf, microsOf, sumPortions, targetsFor, type Totals } from "./nutrition";
import { daysBetween, isValidDateKey } from "./time";
import { fail, isDayRef, loadProfile, needReadBudget, needScope, ok, resolveDay, track, type ToolContext } from "./toolkit";
import { allRecords, exerciseSessions, historyFrom, matchExercise, planOut, plansFrom, recordsFor, workoutDetail, workoutSummary, type History } from "./workoutHistory";

const MAX_NUTRITION_DAYS = 92;
const MAX_WORKOUT_DAYS = 366;
/** About six years of training five times a week. */
const MAX_SESSIONS = 1500;
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;

const shift = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const rangeFields = (days: number, max: number) => ({
  from: z.string().optional().describe(`First local date, YYYY-MM-DD. Defaults to ${days} days ending on \`to\`. At most ${max} days in all.`),
  to: z.string().optional().describe("Last local date, YYYY-MM-DD. Defaults to today."),
  timezone: z.string().max(64).optional().describe("IANA time zone. Defaults to the one on the person's diary."),
});

interface Range { from: string; to: string; today: string; timezone: string }
const isRange = (v: Range | CallToolResult): v is Range => "from" in v;

async function resolveRange(ctx: ToolContext, input: { from?: string; to?: string; timezone?: string }, days: number, max: number): Promise<Range | CallToolResult> {
  const now = await resolveDay(ctx, { timezone: input.timezone });
  if (!isDayRef(now)) return now;
  const to = input.to ?? now.date;
  if (!isValidDateKey(to)) return fail("invalid_date", "to must be a real calendar date written YYYY-MM-DD.");
  const from = input.from ?? shift(to, 1 - days);
  if (!isValidDateKey(from)) return fail("invalid_date", "from must be a real calendar date written YYYY-MM-DD.");
  if (from > to) return fail("invalid_date", "from must not be after to.");
  if (daysBetween(from, to) + 1 > max) return fail("range_too_long", `Ask for at most ${max} days at a time.`);
  return { from, to, today: now.date, timezone: now.timezone };
}

/** Second half against first half of the logged days. Too few days say nothing. */
function trendOf(days: ReturnType<typeof macrosOf>[]) {
  if (days.length < 6) return null;
  const half = days.length >> 1;
  const mean = (list: typeof days, key: "kcal" | "protein_g") => list.reduce((sum, d) => sum + d[key], 0) / list.length;
  const change = (key: "kcal" | "protein_g") => {
    const before = mean(days.slice(0, half), key), after = mean(days.slice(-half), key);
    return { earlier_average: round(before, 0), later_average: round(after, 0), change: round(after - before, 0) };
  };
  return { compares: `the first ${half} logged days with the last ${half}`, kcal: change("kcal"), protein_g: change("protein_g") };
}

export function registerCoachTools(server: McpServer, ctx: ToolContext): void {
  /* ---------------------------------------------------------- get_nutrition_history */
  server.registerTool(
    "get_nutrition_history",
    {
      title: "Nutrition over several days",
      description:
        `Read the person's nutrition over a date range (default the last 7 days, at most ${MAX_NUTRITION_DAYS}): calories, protein, carbs, fat and fibre per logged day, days with nothing logged, the daily average against their targets, the average of all 28 vitamins and minerals, and how the later days compare with the earlier ones. Use ONE call for any question about a week, a month or a trend. For the foods of one day, use get_day.`,
      inputSchema: rangeFields(7, MAX_NUTRITION_DAYS),
      annotations: READ_ONLY,
    },
    async (input) => {
      const denied = needScope(ctx, "diary:read") ?? (await needReadBudget(ctx));
      if (denied) return denied;
      return track(async () => {
        const range = await resolveRange(ctx, input, 7, MAX_NUTRITION_DAYS);
        if (!isRange(range)) return range;
        const [stored, profile] = await Promise.all([ctx.db.listDays(range.from, range.to), loadProfile(ctx)]);
        const logged = stored.filter((d) => d.entries.length).map((d) => ({
          date: d.day.local_date,
          entries: d.entries.length,
          totals: sumPortions(d.entries.map((e) => ({ per100: e.per_100g_snapshot, grams: Number(e.grams) }))),
        }));
        // Today is still being eaten, so it is listed but not averaged, unless it is all there is.
        const whole = logged.filter((d) => d.date < range.today);
        const averaged = whole.length ? whole : logged;
        const average: Totals = averageTotals(averaged.map((d) => d.totals));
        const targets = targetsFor(profile);
        const last = range.to < range.today ? range.to : range.today;
        const have = new Set(logged.map((d) => d.date));
        const empty: string[] = [];
        for (let date = range.from; date <= last; date = shift(date, 1)) if (!have.has(date)) empty.push(date);
        return ok({
          from: range.from,
          to: range.to,
          timezone: range.timezone,
          days_logged: logged.length,
          days_without_food: empty,
          days: logged.map((d) => ({ date: d.date, entries: d.entries, ...macrosOf(d.totals), ...(d.date === range.today ? { so_far: true } : {}) })),
          daily_average: averaged.length ? { over_days: averaged.length, ...macrosOf(average) } : null,
          targets: { source: targets.source, kcal: targets.kcal.target, protein_g: targets.protein_g, carbs_g: targets.carbs_g, fat_g: targets.fat_g, fiber_g: targets.fiber_g, note: targets.note },
          trend: trendOf(averaged.map((d) => macrosOf(d.totals))),
          average_micronutrients: averaged.length ? microsOf(average, profile) : [],
          note: logged.length
            ? "Averages cover only days with food logged, and leave today out while it is still going. A day may be partly logged, so low numbers can mean missing entries, not low intake."
            : "Nothing is logged in this range.",
        });
      });
    },
  );

  /* ---------------------------------------------------------- get_profile */
  server.registerTool(
    "get_profile",
    {
      title: "The person's profile and goal",
      description:
        "Read what the person told Mike about themselves, for coaching: age, sex, height, current weight, activity, goal and pace, diet and foods they avoid. Call at most once per conversation, and only when it helps answer the person. Weigh-in history and water are not available from Mike.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      const denied = needScope(ctx, "profile:read") ?? (await needReadBudget(ctx));
      if (denied) return denied;
      return track(async () => {
        const [profile, dietBody] = await Promise.all([loadProfile(ctx), ctx.db.getDietDocument().catch(() => null)]);
        const diet = (dietBody as { value?: { diet?: unknown; exclusions?: unknown } } | null)?.value;
        return ok({
          first_name: profile?.firstName ?? null,
          sex: profile?.sex ?? null,
          age: profile?.age ?? null,
          age_band: profile?.ageBand ?? null,
          height_cm: profile?.heightCm ?? null,
          weight_kg: profile?.weightKg ?? null,
          activity: profile?.activity ?? null,
          goal: profile?.goal ?? null,
          goal_change_kg: profile?.goalDeltaKg ?? null,
          goal_pace_kg_per_week: profile?.goalPaceKgPerWeek ?? null,
          diet: typeof diet?.diet === "string" ? diet.diet : null,
          avoids: Array.isArray(diet?.exclusions) ? diet.exclusions.filter((x) => typeof x === "string") : [],
          not_available: {
            weight_history: "Weigh-ins stay on the person's device. weight_kg is the latest weight in their profile.",
            hydration: "Mike does not track water.",
          },
          ...(profile ? {} : { note: "No profile is synced. The person can add one in the Mike app under their goals." }),
        });
      });
    },
  );

  /* ---------------------------------------------------------- workouts */

  /** Scope, budget, then the person's own switch. Null means go ahead. */
  async function needWorkouts(): Promise<CallToolResult | null> {
    const denied = needScope(ctx, "workout:read") ?? (await needReadBudget(ctx));
    if (denied) return denied;
    const on = await ctx.db.workoutSyncOn();
    if (on) return null;
    return on === null
      ? fail("workout_history_unavailable", "This version of Mike can't share workout history yet. get_workout still reads a summary the person shares.")
      : fail("workout_history_off", "The person's workouts are only on their device. To let you read them, they can open Train settings in the Mike app and turn on \"Save workouts to your account\".");
  }

  const readHistory = async (range?: { from: string; to: string }): Promise<History & { complete: boolean }> => {
    const [sessions, exercises] = await Promise.all([ctx.db.listWorkoutItems("session", { ...range, max: MAX_SESSIONS }), ctx.db.listWorkoutItems("exercise", { max: 1000 })]);
    return { ...historyFrom(sessions, exercises), complete: sessions.length < MAX_SESSIONS };
  };
  const partial = (h: { complete: boolean }) => (h.complete ? {} : { note: `Based on the latest ${MAX_SESSIONS} workouts.` });

  server.registerTool(
    "list_workouts",
    {
      title: "Workouts the person has done",
      description:
        "List the person's finished workouts in a date range (default the last 30 days), newest first: date, name, minutes, volume and every set, e.g. \"60 kg x 8\". Volume leaves out warm-ups. Use it for \"what did I train this week\" and to plan the next session.",
      inputSchema: { ...rangeFields(30, MAX_WORKOUT_DAYS), limit: z.number().int().min(1).max(50).default(20).describe("How many workouts to return (default 20).") },
      annotations: READ_ONLY,
    },
    (input) => track(async () => {
      const denied = await needWorkouts();
      if (denied) return denied;
      const range = await resolveRange(ctx, input, 30, MAX_WORKOUT_DAYS);
      if (!isRange(range)) return range;
      const h = await readHistory(range);
      const all = h.sessions.map((s) => workoutSummary(s, h)).reverse();
      const sum = (key: "sets" | "volume_kg" | "volume_lb" | "minutes") => all.reduce((n, w) => n + (w[key] ?? 0), 0);
      return ok({
        from: range.from,
        to: range.to,
        totals: { workouts: all.length, sets: sum("sets"), minutes: sum("minutes"), volume_kg: sum("volume_kg"), volume_lb: sum("volume_lb") },
        workouts: all.slice(0, input.limit),
        ...(all.length > input.limit ? { not_shown: all.length - input.limit } : {}),
        ...(all.length ? {} : { note: "No workouts in this range." }),
      });
    }),
  );

  server.registerTool(
    "get_workout_details",
    {
      title: "One workout in full",
      description:
        "Read one finished workout: every exercise and set with its kind (warm-up, working, drop…), weight, reps, reps in reserve, notes, and the personal records it set. Pass a workout_id from list_workouts, or leave it out for the latest workout.",
      inputSchema: { workout_id: z.string().trim().min(1).max(120).optional().describe("A workout_id from list_workouts. Omit it for the latest workout.") },
      annotations: READ_ONLY,
    },
    ({ workout_id }) => track(async () => {
      const denied = await needWorkouts();
      if (denied) return denied;
      const h = await readHistory();
      const found = workout_id ? h.sessions.find((s) => s.id === workout_id) : h.sessions.at(-1);
      if (found) return ok(workoutDetail(found, h));
      return workout_id ? fail("not_found", "No such workout. Use a workout_id from list_workouts.") : ok({ workout_id: null, note: "No workouts are saved yet." });
    }),
  );

  server.registerTool(
    "get_exercise_history",
    {
      title: "Progress on one exercise",
      description:
        "Read how one exercise has gone: the sets of each workout that had it, newest first, with volume and estimated one-rep max, plus the person's best ever sets. Name the exercise as the person does, e.g. \"bench press\". If several match, the answer lists them so you can ask.",
      inputSchema: {
        exercise: z.string().trim().min(1).max(100).describe('Exercise name, e.g. "bench press", or an exercise_id from another answer.'),
        limit: z.number().int().min(1).max(50).default(12).describe("How many workouts to return (default 12)."),
      },
      annotations: READ_ONLY,
    },
    ({ exercise, limit }) => track(async () => {
      const denied = await needWorkouts();
      if (denied) return denied;
      const h = await readHistory();
      const ids = matchExercise(exercise, h);
      if (ids.length > 1) {
        return ok({ matches: ids.slice(0, 20).map((id) => ({ exercise_id: id, exercise: h.nameOf(id) })), note: "Several exercises match. Ask the person which one, or call again with an exercise_id." });
      }
      if (!ids.length) return fail("not_found", "The person has not logged an exercise with that name. get_personal_records lists the ones they have.");
      return ok({ best: recordsFor(ids[0], h), workouts: exerciseSessions(ids[0], h, limit), ...partial(h) });
    }),
  );

  server.registerTool(
    "get_personal_records",
    {
      title: "Personal records",
      description:
        "Read the person's best working sets for every exercise they have logged, most recently trained first: heaviest weight, estimated one-rep max (sets of 12 reps or fewer), best set volume, and most reps for bodyweight sets, each with its date.",
      inputSchema: { limit: z.number().int().min(1).max(100).default(25).describe("How many exercises to return (default 25).") },
      annotations: READ_ONLY,
    },
    ({ limit }) => track(async () => {
      const denied = await needWorkouts();
      if (denied) return denied;
      const h = await readHistory();
      const records = allRecords(h);
      return ok({
        records: records.slice(0, limit),
        ...(records.length > limit ? { not_shown: records.length - limit } : {}),
        ...(records.length ? partial(h) : { note: "No workouts are saved yet." }),
      });
    }),
  );

  server.registerTool(
    "list_routines",
    {
      title: "The person's own routines",
      description: "Read the workout routines the person built in Mike: exercises in order, with the planned sets, weights, reps and rest. Read-only: suggest changes in the chat, and the person edits routines in the app.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    () => track(async () => {
      const denied = await needWorkouts();
      if (denied) return denied;
      const [plans, exercises] = await Promise.all([ctx.db.listWorkoutItems("routine", { max: 200 }), ctx.db.listWorkoutItems("exercise", { max: 1000 })]);
      const h = historyFrom([], exercises);
      const routines = plansFrom(plans).map((p) => planOut(p, h));
      return ok({ routines, ...(routines.length ? {} : { note: "The person has not built any routines." }) });
    }),
  );
}
