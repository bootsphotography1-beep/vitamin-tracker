/**
 * The Mike tools. Transport-independent: `registerMikeTools(server, ctx)` is given everything it touches through `ctx`
 * (the signed-in person's database access, the grant's vault, a clock), so it runs the same in the Durable Object and in tests.
 *
 * Privacy: nothing here logs a token or food text. Errors returned to the agent are plain sentences with no row data.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  CUSTOM_FOOD_COLUMNS,
  LIT_PERCENT,
  NUTRIENT_MAP,
  packServingsSnapshot,
  round,
  type CustomFoodRow,
  type DayRow,
  type EntryRow,
  type Food,
  type MealSlot,
  type NutrientId,
} from "./app";
import { catalogueSize, getFoodById, matchByName, per100gOf, searchFoods, type MatchConfidence } from "./catalogue";
import { LOG_FOOD_PHOTO_PROMPT, SAVE_GUIDANCE } from "./instructions";
import { resolveAccountMeal } from "./meals";
import { registerActiveWorkoutTools } from "./activeWorkoutTools";
import { referenceImage, referenceLegend, weighedPortions } from "../../../references/food-portions/visualReferences";
import { portionGuidance, portionSources } from "../../../references/food-portions/portionWeightReferences";
import { registerCoachTools } from "./coachTools";
import { biggestGaps, coverageOf, knownMacrosOf, macrosOf, microsOf, sumPortions, targetsFor, type Totals } from "./nutrition";
import { DbError } from "./supabase/rest";
import { localParts, mealSlotAt } from "./time";
import { fail, isDayRef, loadProfile, needReadBudget, needScope, needWriteBudget, ok, resolveDay, track, writeLimitError, type ToolContext } from "./toolkit";
import { WORKOUT_REQUEST_ID_PATTERN, WORKOUT_TEXT_MAX } from "./workout";

export type { ToolContext } from "./toolkit";

const MEALS = ["breakfast", "lunch", "dinner", "snacks"] as const;
const NUTRIENT_IDS = Object.keys(NUTRIENT_MAP) as [NutrientId, ...NutrientId[]];
const AGENT_QUALIFIER = "agent estimate";
const QUICK_QUALIFIER = "quick log";
/** quick_log foods have no weight. The diary needs one, so without `grams` they are stored as one 100 g serving. */
const QUICK_GRAMS = 100;
const SOURCES = ["photo", "label", "text", "voice", "other"] as const;
/** Mirrors SNAP_PREFIX in src/lib/sync/adapter.ts (a test pins it to the app's own isSnapshotFoodId). */
export const SNAPSHOT_FOOD_PREFIX = "snap-";
export const MAX_ITEMS = 20;
/** The caller's own id for one meal. Reusing it on a retry makes the retry a replay (see log_meal). */
const REQUEST_ID = z
  .string()
  .min(8)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);

/** A vault answer that is not a normal tool result: revoked access, a storage problem, or a value the tool already checks. */
function workoutFailure(code: "grant_revoked" | "storage_error" | "invalid_request" | "invalid_summary"): CallToolResult {
  if (code === "grant_revoked") {
    return fail("reconnect_required", "This connection's access to Mike has expired or was revoked. Ask the person to reconnect the Mike connector.");
  }
  if (code === "storage_error") {
    return fail("storage_error", "Mike could not read the workout exchange just now. Nothing was changed; try again shortly.");
  }
  return fail("internal_error", "Something went wrong inside Mike. Nothing was changed; try again.");
}

/** The meal a log goes to: the requested (or clock) default meal, or the first visible meal when the person hid it. A missing or
 *  unreadable `diary_meals` document means the four defaults: the requested meal is kept. */
async function resolveMealForAccount(ctx: ToolContext, requested: MealSlot): Promise<string> {
  try {
    return resolveAccountMeal(requested, await ctx.db.getMealsDocument());
  } catch {
    return requested;
  }
}

/** What this service keeps with an entry it wrote, inside the app's schemaless `servings_snapshot`. */
interface AgentMeta {
  client?: string;
  grantId?: string;
  batch?: string;
  estimate?: boolean;
  savedAsCustomFood?: boolean;
  /** How the agent knew: a photo, a package label, what the person said. */
  source?: string;
  note?: string;
  serving?: { count: number; label: string };
}
function agentMeta(entry: EntryRow): AgentMeta {
  return (entry.servings_snapshot as { agent?: AgentMeta } | null)?.agent ?? {};
}


function portionsOf(entries: EntryRow[]) {
  return entries.map((e) => ({ per100: e.per_100g_snapshot, grams: Number(e.grams) }));
}

/** Idempotency key of item `index` of a log_meal call that carries a request_id. Shared by its entry and its custom food. */
const replayKey = (grantId: string, requestId: string, index: number) => `agent:${grantId}:${requestId}:${index}`;

/** Every key a request_id can own (one per possible item), so a lookup finds the whole meal and any stray rows. */
const replayKeys = (grantId: string, requestId: string) => Array.from({ length: MAX_ITEMS }, (_, index) => replayKey(grantId, requestId, index));

/** Postgres unique violation (23505), which PostgREST reports as HTTP 409. */
const isUniqueConflict = (error: unknown) => error instanceof DbError && (error.status === 409 || error.code === "23505");

const reusedRequestId = () => fail("request_id_reused", "This request_id was already used for a different meal. Use a new request_id for this meal.");

/* ------------------------------------------------------------------ schemas */

const estimateSchema = z
  .object({
    kcal: z.number().min(0).max(10_000).describe("Calories of the WHOLE portion at the stated grams (not per 100 g)."),
    protein_g: z.number().min(0).max(1000).describe("Protein in grams for the whole portion."),
    carbs_g: z.number().min(0).max(2000).describe("Carbohydrate in grams for the whole portion."),
    fat_g: z.number().min(0).max(1000).describe("Fat in grams for the whole portion."),
    fiber_g: z.number().min(0).max(500).optional().describe("Fibre in grams for the whole portion, if you can estimate it."),
    micros: z
      .partialRecord(z.enum(NUTRIENT_IDS), z.number().min(0).max(1_000_000))
      .optional()
      .describe("Optional vitamin/mineral amounts for the whole portion, keyed by Mike nutrient id (e.g. calcium, iron, vitaminC) in each nutrient's usual unit. Only include values you actually know."),
  })
  .describe("Your own nutrition estimate for this food. Used when there is no confident catalogue match, or when use_estimate is true.");

const saveAsCustomFood = z.boolean().default(false).describe(SAVE_GUIDANCE);

const itemSchema = z.object({
  save_as_custom_food: saveAsCustomFood,
  name: z.string().trim().min(1).max(120).describe('What the food is, e.g. "grilled chicken breast". Used to find the catalogue record when catalogue_id is not given.'),
  grams: z.number().min(1).max(3000).optional().describe("Estimated weight eaten, in grams. Required unless servings is given."),
  servings: z
    .object({
      count: z.number().min(0.05).max(100).describe("How many were eaten, e.g. 2 or 0.5."),
      label: z.string().trim().min(1).max(40).describe('What one is, e.g. "slice", "cup" or "bar".'),
      grams: z.number().min(0.5).max(3000).describe("Weight of ONE serving, in grams."),
    })
    .optional()
    .describe("The portion as the person would count it, e.g. 2 slices of 40 g. Used for the weight when grams is omitted."),
  catalogue_id: z.string().trim().min(1).max(64).optional().describe('Id from search_foods (e.g. "usda-171477"). Never invent one; omit it if unsure.'),
  estimate: estimateSchema.optional(),
  use_estimate: z.boolean().optional().describe("Log the numbers in estimate exactly, without a catalogue match. Use it when you read them from a package label or the person gave them."),
});
type Item = z.infer<typeof itemSchema>;

const whenFields = {
  meal: z.enum(MEALS).optional().describe("breakfast, lunch, dinner or snacks. Omit to let Mike choose from the person's local time; ask the person first if it is genuinely unclear. If the person hid that meal in the app, the log goes to their first visible meal instead."),
  date: z.string().optional().describe("Local date eaten, YYYY-MM-DD. Defaults to today in the person's time zone."),
  timezone: z.string().max(64).optional().describe('IANA time zone, e.g. "Europe/London". Defaults to the one on the person\'s diary.'),
  source: z.enum(SOURCES).optional().describe("How you know what was eaten: photo, label, text, voice or other. Send photo when you worked it out from a picture."),
  note: z.string().trim().max(300).optional().describe('A short note to keep with the log, e.g. "restaurant portion, sauce guessed". get_day returns it.'),
};

/* ------------------------------------------------------------------ registration */

export function registerMikeTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool("get_portion_references", {
    title: "Estimate food portions",
    description: "Get one weighed photo sheet with macros, household weights and scale cues for the whole meal. Takes no image or food data.",
    inputSchema: {},
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, async () => {
    // Public, static examples require no personal data or diary permission.
    const denied = await needReadBudget(ctx);
    if (denied) return denied;
    const result = ok({ guidance: portionGuidance, legend: referenceLegend, weighed_portions: weighedPortions, sources: portionSources });
    result.content.push({ type: "image", mimeType: referenceImage.mime, data: referenceImage.base64 });
    return result;
  });

  /* ---------------------------------------------------------- search_foods */
  server.registerTool(
    "search_foods",
    {
      title: "Search Mike's food catalogue",
      description:
        "Find catalogue records for one food name, with their ids. Use it ONLY when log_meal returns unresolved_items for a food, or when the person asks you to choose a match; then pass the chosen id as catalogue_id to log_meal. Returns id, name, calories, protein, carbs and fat per 100 g, and serving sizes in grams.",
      inputSchema: {
        query: z.string().trim().min(1).max(100).describe('Food name, e.g. "salmon fillet baked" or "oatmeal cooked".'),
        limit: z.number().int().min(1).max(20).default(5).describe("How many matches to return (default 5)."),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ query, limit }) => {
      const denied = needScope(ctx, "diary:read");
      if (denied) return denied;
      const limited = await needReadBudget(ctx);
      if (limited) return limited;
      const foods = searchFoods(query, limit);
      return ok({
        query,
        count: foods.length,
        foods: foods.map((f) => ({
          id: f.id,
          name: f.name,
          ...(f.qualifier ? { qualifier: f.qualifier } : {}),
          per_100g: {
            kcal: Math.round(f.per100g.energy ?? 0),
            protein_g: round(f.per100g.protein ?? 0, 1),
            carbs_g: round(f.per100g.carbohydrates ?? 0, 1),
            fat_g: round(f.per100g.totalFat ?? 0, 1),
          },
          servings_g: f.servings.map((s) => ({ label: s.label, grams: s.grams })),
        })),
        ...(foods.length === 0 ? { hint: "No match. Try a simpler or more common name, or log it with log_meal's estimate field." } : {}),
      });
    },
  );

  /* ---------------------------------------------------------- log_meal */
  server.registerTool(
    "log_meal",
    {
      title: "Log a meal to the person's Mike diary",
      description:
        "Log a WHOLE meal in one call: every food in items (1 to 20), each with a name and grams. Mike matches names to its USDA catalogue itself, so do not search first. For a photo, look at it yourself and send each food you see with its portion (grams, or servings) and source \"photo\"; add an estimate with calories, macros and any micros you know for foods Mike may not have. Always pass a request_id; after a network error, retry ONCE with the SAME request_id (a replay returns the original result with already_logged true and logs nothing twice). Returns each item as logged, the meal and day totals, and how many of the 28 nutrients the meal reached 10% of a day. If an item has no confident match the call logs nothing and returns unresolved_items: search_foods for that item, or add its estimate. Undo the whole call with undo_last. " + SAVE_GUIDANCE,
      inputSchema: {
        request_id: REQUEST_ID.optional().describe("a unique id for this meal; reuse it when you retry the same call. 8–64 characters: letters, digits, _ or -."),
        ...whenFields,
        items: z.array(itemSchema).min(1).max(MAX_ITEMS).describe("Every food in this meal."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) => {
      const denied = needScope(ctx, "diary:write");
      if (denied) return denied;
      return track(async () => {
        // resolve every item BEFORE writing anything: a bad id or an unmatched food fails the whole call cleanly. No database, no budget.
        const resolved: Resolved[] = [];
        const problems: string[] = [];
        for (const [index, item] of input.items.entries()) {
          const r = resolveItem(item);
          if ("problem" in r) problems.push(`items[${index}] "${item.name.slice(0, 60)}": ${r.problem}`);
          else resolved.push({ ...r, save: item.save_as_custom_food });
        }
        if (problems.length) {
          return fail("unresolved_items", `Nothing was logged. ${problems.join(" ")}`, { problems });
        }
        return logFoods(ctx, input, resolved);
      });
    },
  );

  /* ---------------------------------------------------------- quick_log */
  server.registerTool(
    "quick_log",
    {
      title: "Quick-log calories and macros",
      description:
        "Log ONE entry with numbers you already have, exactly as given: calories, and any macros, vitamins and minerals the person told you or you read from a label. Nothing is matched to the catalogue, and anything you leave out stays unknown, not zero. Use log_meal instead whenever you know the foods, because it fills in all 28 nutrients. Always pass a request_id and retry ONCE with the SAME request_id. undo_last removes it. " + SAVE_GUIDANCE,
      inputSchema: {
        request_id: REQUEST_ID.optional().describe("A unique id for this entry; reuse it when you retry the same call. 8–64 characters: letters, digits, _ or -."),
        save_as_custom_food: saveAsCustomFood,
        name: z.string().trim().min(1).max(120).describe('What to call it in the diary, e.g. "Protein shake" or "Lunch out".'),
        kcal: z.number().min(0).max(10_000).describe("Calories in total."),
        protein_g: z.number().min(0).max(1000).optional().describe("Protein in grams, in total."),
        carbs_g: z.number().min(0).max(2000).optional().describe("Carbohydrate in grams, in total."),
        fat_g: z.number().min(0).max(1000).optional().describe("Fat in grams, in total."),
        fiber_g: z.number().min(0).max(500).optional().describe("Fibre in grams, in total."),
        micros: estimateSchema.shape.micros,
        grams: z.number().min(1).max(3000).optional().describe("Weight, if you know it. Without it the entry shows as one 100 g serving."),
        ...whenFields,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) => {
      const denied = needScope(ctx, "diary:write");
      if (denied) return denied;
      return track(() => logFoods(ctx, input, [estimated(input.name, input.grams ?? QUICK_GRAMS, input, { quick: true, save: input.save_as_custom_food })]));
    },
  );

  /* ---------------------------------------------------------- get_day */
  server.registerTool(
    "get_day",
    {
      title: "See what is logged for a day",
      description:
        "Read one day of the person's diary: every entry (id, food, meal, grams, calories, macros, and any note), totals, targets and the 5 nutrients furthest from target. Set include_micros for all 28 vitamins and minerals. Call it only when the person asks about that day, or to check for a duplicate before logging a meal you are unsure of. Do not call it after each log. For several days, use get_nutrition_history.",
      inputSchema: {
        date: z.string().optional().describe("Local date, YYYY-MM-DD. Defaults to today."),
        timezone: z.string().max(64).optional().describe("IANA time zone. Defaults to the one on the person's diary."),
        include_micros: z.boolean().optional().describe("Also return the day's amount, target and percent for all 28 vitamins and minerals."),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (input) => {
      const denied = needScope(ctx, "diary:read");
      if (denied) return denied;
      const limited = await needReadBudget(ctx);
      if (limited) return limited;
      return track(async () => {
        const day = await resolveDay(ctx, input);
        if (!isDayRef(day)) return day;
        const [dayRow, profile] = await Promise.all([ctx.db.findDay(day.date), loadProfile(ctx)]);
        const entries = dayRow ? await ctx.db.listEntries(dayRow.id) : [];
        const totals: Totals = sumPortions(portionsOf(entries));
        const targets = targetsFor(profile);
        return ok({
          date: day.date,
          timezone: day.timezone,
          entries: entries.map((e) => {
            const meta = agentMeta(e);
            return {
              id: e.id,
              name: e.food_name,
              grams: Number(e.grams),
              ...(meta.serving ? { servings: `${meta.serving.count} × ${meta.serving.label}` } : {}),
              meal: e.meal,
              ...knownMacrosOf(sumPortions(portionsOf([e]))),
              by_agent: e.client_entry_id.startsWith("agent:"),
              ...(meta.source ? { source: meta.source } : {}),
              ...(meta.note ? { note: meta.note } : {}),
            };
          }),
          totals: macrosOf(totals),
          targets: { source: targets.source, kcal: targets.kcal.target, protein_g: targets.protein_g, carbs_g: targets.carbs_g, fat_g: targets.fat_g, note: targets.note },
          biggest_gaps: entries.length ? biggestGaps(totals, profile, 5) : [],
          ...(input.include_micros ? { micronutrients: microsOf(totals, profile) } : {}),
          ...(entries.length === 0 ? { note: "Nothing is logged for this day yet." } : {}),
        });
      });
    },
  );

  /* ---------------------------------------------------------- get_targets */
  server.registerTool(
    "get_targets",
    {
      title: "The person's nutrition targets",
      description: "The person's daily calorie, macro and 28 vitamin and mineral targets. Call at most once per conversation. If no profile is synced, general FDA Daily Values are returned and the response says so.",
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async () => {
      const denied = needScope(ctx, "diary:read");
      if (denied) return denied;
      const limited = await needReadBudget(ctx);
      if (limited) return limited;
      return track(async () => ok({ ...targetsFor(await loadProfile(ctx)) }));
    },
  );

  /* ---------------------------------------------------------- delete_entry */
  server.registerTool(
    "delete_entry",
    {
      title: "Remove one entry this connection logged",
      description:
        "Remove ONE food this connection logged, by its entry_id (from log_meal or get_day). Use it only when the person asks to remove a food; to remove a whole meal, use undo_last. Entries made in the Mike app or by other connections cannot be removed here. Removing an entry that is already removed succeeds with already_deleted true.",
      inputSchema: { entry_id: z.uuid().describe("An entry_id returned by log_meal or get_day.") },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ entry_id }) => {
      const denied = needScope(ctx, "diary:write");
      if (denied) return denied;
      const grantId = ctx.props.grantId;
      if (!grantId) return fail("reconnect_required", "This connection is not fully set up. Ask the person to reconnect the Mike connector.");
      const limited = await needWriteBudget(ctx);
      if (limited) return limited;
      return track(async () => {
        const entry = await ctx.db.getEntry(entry_id);
        if (!entry || !entry.client_entry_id.startsWith(`agent:${grantId}:`)) {
          return fail("not_found", "No such entry that this connection created. Entries added in the Mike app (or by another connection) can only be removed in the app.");
        }
        const nowIso = ctx.now().toISOString();
        const deleted = [{ entry_id, name: entry.food_name, grams: Number(entry.grams) }];
        if (entry.deleted_at) {
          // already removed (a retry): the same success, and it sweeps up any estimate food an earlier removal left behind.
          await removeOrphanedFoods(ctx, grantId, [entry], nowIso);
          return ok({ deleted, already_deleted: true });
        }
        const done = await ctx.db.softDelete(entry, nowIso);
        if (!done) return fail("conflict", "That entry changed on another device just now. Call get_day and try again.");
        await removeOrphanedFoods(ctx, grantId, [entry], nowIso);
        return ok({ deleted, already_deleted: false });
      });
    },
  );

  /* ---------------------------------------------------------- undo_last */
  server.registerTool(
    "undo_last",
    {
      title: "Undo the last meal this connection logged",
      description:
        "Remove the whole most recent log_meal or quick_log this connection made, every food in it, in one step. Use it only when the person asks to undo or correct the last meal. It never removes entries the person added in the app or that other connections added. To remove one food, use delete_entry.",
      inputSchema: {},
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async () => {
      const denied = needScope(ctx, "diary:write");
      if (denied) return denied;
      const grantId = ctx.props.grantId;
      if (!grantId) return fail("reconnect_required", "This connection is not fully set up. Ask the person to reconnect the Mike connector.");
      const limited = await needWriteBudget(ctx);
      if (limited) return limited;
      return track(async () => {
        const mine = (await ctx.db.listGrantEntries(grantId, 100)).filter((e) => agentMeta(e).grantId === grantId);
        const last = mine[0];
        if (!last) return fail("nothing_to_undo", "This connection has no logged entries to undo.");
        const batch = agentMeta(last).batch;
        const group = batch ? mine.filter((e) => agentMeta(e).batch === batch) : [last];
        const nowIso = ctx.now().toISOString();
        const deleted: Record<string, unknown>[] = [];
        const removed: EntryRow[] = [];
        for (const entry of group) {
          if (await ctx.db.softDelete(entry, nowIso)) {
            deleted.push({ entry_id: entry.id, name: entry.food_name, grams: Number(entry.grams) });
            removed.push(entry);
          }
        }
        const customFoodsRemoved = await removeOrphanedFoods(ctx, grantId, removed, nowIso);
        return ok({ deleted, count: deleted.length, custom_foods_removed: customFoodsRemoved });
      });
    },
  );

  /* ---------------------------------------------------------- get_workout */
  server.registerTool(
    "get_workout",
    {
      title: "Read the workout summary the person shared",
      description:
        "Read the ONE workout summary the person explicitly chose to share with this connection. It is not their diary, their full training history (use list_workouts for that) or anything an agent queued for review. If they have not shared one, summary is null. Call it only when the person asks about the workout summary they shared.",
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async () => {
      const denied = needScope(ctx, "workout:read");
      if (denied) return denied;
      const limited = await needReadBudget(ctx);
      if (limited) return limited;
      return track(async () => {
        const r = await ctx.vault.getWorkoutSummary();
        if (!r.ok) return workoutFailure(r.code);
        if (!r.summary) return ok({ summary: null, note: "The person has not shared a workout summary with this connection." });
        return ok({ summary: r.summary });
      });
    },
  );

  /* ---------------------------------------------------------- log_workout */
  server.registerTool(
    "log_workout",
    {
      title: "Queue today's strength workout for review",
      description:
        'Queue ONE short, typed strength workout for today so the person can review it in the Mike app. Use one line per exercise with sets, reps and weight, e.g. "Bench press 3x8 60kg". This does not save a workout: nothing enters their training until they approve it in the app. Only one workout can wait at a time. Always pass a request_id; after a network error retry ONCE with the SAME request_id (a replay returns already_queued and queues nothing twice).',
      inputSchema: {
        request_id: z
          .string()
          .regex(WORKOUT_REQUEST_ID_PATTERN)
          .describe("A unique id for this workout; reuse it when you retry the same call. 8–64 characters: letters, digits, _ or -."),
        text: z
          .string()
          .trim()
          .min(1)
          .max(WORKOUT_TEXT_MAX)
          .describe('Today\'s strength workout, one short line per exercise with sets, reps and weight, e.g. "Bench press 3x8 60kg". At most 500 characters.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ request_id, text }) => {
      const denied = needScope(ctx, "workout:write");
      if (denied) return denied;
      return track(async () => {
        const r = await ctx.vault.queueWorkout({ requestId: request_id, text });
        if (!r.ok) {
          if (r.code === "rate_limited") return writeLimitError(r.budget)!;
          if (r.code === "already_reviewed") {
            return ok({ queued: false, already_reviewed: true, request_id, message: "This request was already reviewed in Mike. Do not resend it." });
          }
          if (r.code === "pending_exists") {
            return fail("pending_exists", "A workout is already waiting for the person to review in Mike. They need to review or discard it in the app before another can be queued.", {
              pending_request_id: r.pending.requestId,
            });
          }
          if (r.code === "request_id_reused") {
            return fail("request_id_reused", "This request_id already holds a different workout. Use a new request_id for this workout.", {
              pending_request_id: r.pending.requestId,
            });
          }
          return workoutFailure(r.code);
        }
        return ok({
          queued: true,
          already_queued: r.state === "already_queued",
          request_id: r.pending.requestId,
          message:
            r.state === "already_queued"
              ? "This workout was already queued; nothing was added twice. It is still waiting for the person to review it in the Mike app."
              : "Queued for the person to review in the Mike app. Nothing is saved to their training until they approve it.",
        });
      });
    },
  );

  registerCoachTools(server, ctx);
  registerActiveWorkoutTools(server, ctx);

  /* ---------------------------------------------------------- prompt */
  server.registerPrompt(
    "log_food_photo",
    {
      title: "Log a meal from a photo",
      description: "Walks the agent through logging the meal in a photo the person sent: identify foods, estimate grams, find catalogue matches, log once.",
      argsSchema: {
        meal: z.enum(MEALS).optional().describe("Which meal it was, if the person said."),
        note: z.string().max(500).optional().describe("Anything the person said about the meal."),
      },
    },
    ({ meal, note }) => ({
      messages: [{ role: "user", content: { type: "text", text: LOG_FOOD_PHOTO_PROMPT({ meal, note }) } }],
    }),
  );
}

/* ------------------------------------------------------------------ logging */

interface LogRequest {
  request_id?: string;
  meal?: MealSlot;
  date?: string;
  timezone?: string;
  source?: string;
  note?: string;
}

/** Writes resolved foods as one batch and reports it. Shared by log_meal and quick_log, so both replay, undo and count the same. */
async function logFoods(ctx: ToolContext, input: LogRequest, resolved: Resolved[]): Promise<CallToolResult> {
  const grantId = ctx.props.grantId;
  if (!grantId) return fail("reconnect_required", "This connection is not fully set up. Ask the person to reconnect the Mike connector.");

  // 1. a retry of a meal already in the diary under this request_id is a replay: answer from the diary, spend no write budget.
  const requestId = input.request_id;
  if (requestId) {
    // the replay lookup is a read: a runaway agent resending one request_id is stopped by the same daily cap
    const readLimited = await needReadBudget(ctx);
    if (readLimited) return readLimited;
    const earlier = await ctx.db.listEntriesByClientIds(replayKeys(grantId, requestId));
    if (earlier.length) return replayMeal(ctx, grantId, requestId, resolved, earlier);
  }

  const limited = await needWriteBudget(ctx);
  if (limited) return limited;

  const day = await resolveDay(ctx, input);
  if (!isDayRef(day)) return day;
  const now = ctx.now();
  const nowIso = now.toISOString();
  const local = localParts(now, day.timezone);
  const requestedMeal: MealSlot = input.meal ?? mealSlotAt(local.hour, local.minute);
  const meal = await resolveMealForAccount(ctx, requestedMeal);
  const batch = ctx.uuid();
  const dayRow = await ctx.db.getOrCreateDay(day.date, day.timezone, nowIso, ctx.uuid());

  // 2. Only explicitly requested custom foods need a row. With a request_id their keys are deterministic, so a retry reuses them.
  const owner = ctx.props.userId;
  const client = ctx.props.clientName.slice(0, 80);
  const customRows: CustomFoodRow[] = [];
  const customClientOf = new Map<number, string>();
  for (const [index, r] of resolved.entries()) {
    if (!r.save) continue;
    const clientId = requestId ? replayKey(grantId, requestId, index) : `agent:${grantId}:${ctx.uuid()}`;
    customRows.push(customFoodRow(r, owner, ctx.uuid(), clientId, nowIso));
    customClientOf.set(index, clientId);
  }
  const storedIds = await storeCustomFoods(ctx, customRows, requestId !== undefined);
  if (!storedIds) return reusedRequestId();

  // 3. entries: immutable snapshots, idempotency keys, agent provenance inside the packed servings snapshot.
  const entryRows: EntryRow[] = [];
  const itemsOut: Record<string, unknown>[] = [];
  for (const [index, r] of resolved.entries()) {
    const entryUuid = ctx.uuid();
    const clientEntryId = requestId ? replayKey(grantId, requestId, index) : `agent:${grantId}:${entryUuid}`;
    const agent: AgentMeta = {
      client,
      grantId,
      batch,
      ...(r.kind === "estimate" ? { estimate: true } : {}),
      ...(r.save ? { savedAsCustomFood: true } : {}),
      ...(input.source ? { source: input.source } : {}),
      ...(input.note ? { note: input.note } : {}),
      ...(r.serving ? { serving: { count: r.serving.count, label: r.serving.label } } : {}),
    };
    const foodRefId = storedIds.get(customClientOf.get(index) ?? "") ?? null;
    if (r.save && !foodRefId) throw new Error("missing explicitly saved custom food");
    let servingsSnapshot: unknown;
    if (r.kind === "catalogue") {
      servingsSnapshot = { ...(packServingsSnapshot(r.food.id, r.food.servings) as object), agent };
    } else {
      // The app resolves snap- ids from immutable entry data, independent of any saved food.
      // Its normal snapshot-only wire format is catalogue with a null food_ref_id.
      servingsSnapshot = { ...(packServingsSnapshot(`${SNAPSHOT_FOOD_PREFIX}${clientEntryId}`, [r.serving ? { label: r.serving.label, grams: r.serving.grams } : { label: r.quick ? "1 serving" : `${r.grams} g`, grams: r.grams }]) as object), agent };
    }
    const per100 = r.kind === "catalogue" ? per100gOf(r.food) : r.per100;
    const row: EntryRow = {
      id: entryUuid,
      owner_id: owner,
      diary_day_id: dayRow.id,
      client_entry_id: clientEntryId,
      food_ref_type: foodRefId ? "custom" : "catalogue",
      food_ref_id: foodRefId,
      food_name: r.kind === "catalogue" ? r.food.name : r.name,
      food_qualifier: r.kind === "catalogue" ? (r.food.qualifier ?? null) : r.quick ? QUICK_QUALIFIER : AGENT_QUALIFIER,
      food_source: r.kind === "catalogue" ? r.food.source : "label",
      fdc_id: r.kind === "catalogue" ? (r.food.fdcId ?? null) : null,
      catalogue_version: null,
      per_100g_snapshot: per100,
      servings_snapshot: servingsSnapshot,
      grams: r.grams,
      meal,
      added_at: nowIso,
      updated_at: nowIso,
      edit_version: 1,
      deleted_at: null,
    };
    entryRows.push(row);
    itemsOut.push(itemOut(r, row));
  }

  // 4. write the entries in one request. If a parallel call with the same request_id wrote them first, this is a replay.
  try {
    await ctx.db.insertEntries(entryRows);
  } catch (error) {
    if (!requestId || !isUniqueConflict(error)) throw error;
    const raced = await ctx.db.listEntriesByClientIds(replayKeys(grantId, requestId));
    if (!raced.length) throw error;
    return replayMeal(ctx, grantId, requestId, resolved, raced);
  }

  // 5. report.
  return mealReport(ctx, {
    dayRow,
    meal,
    mealChosenBy: (input.meal ? "agent" : `mike from local time (${String(local.hour).padStart(2, "0")}:${String(local.minute).padStart(2, "0")} ${day.timezone})`) + (meal !== requestedMeal ? ` (the person hid ${requestedMeal}, so it went to their first visible meal)` : ""),
    items: itemsOut,
    mealRows: entryRows,
    alreadyLogged: false,
  });
}

/* ------------------------------------------------------------------ log_meal helpers */

/** The report log_meal returns. A first write and a replay share this shape; only `already_logged` differs. */
async function mealReport(
  ctx: ToolContext,
  report: { dayRow: DayRow; meal: string; mealChosenBy: string; items: Record<string, unknown>[]; mealRows: EntryRow[]; alreadyLogged: boolean },
): Promise<CallToolResult> {
  const profile = await loadProfile(ctx);
  const dayEntries = await ctx.db.listEntries(report.dayRow.id);
  const dayTotals = sumPortions(portionsOf(dayEntries.length ? dayEntries : report.mealRows));
  const mealTotals = sumPortions(portionsOf(report.mealRows));
  const coverage = coverageOf(mealTotals, profile);
  return ok({
    logged: report.items.length,
    date: report.dayRow.local_date,
    meal: report.meal,
    meal_chosen_by: report.mealChosenBy,
    already_logged: report.alreadyLogged,
    items: report.items,
    meal_totals: macrosOf(mealTotals),
    day_totals: macrosOf(dayTotals),
    micronutrient_coverage: {
      nutrients_reaching_10_percent_of_a_day: coverage.lit_count,
      out_of: coverage.of,
      basis: coverage.basis,
      ...(coverage.top ? { strongest: coverage.top } : {}),
    },
    undo: "Call undo_last to remove this meal, or delete_entry with an entry_id.",
  });
}

/** One item of a log_meal report, read from the entry that holds it, so a replay reports exactly what is stored. */
function itemOut(r: Resolved, row: EntryRow): Record<string, unknown> {
  const m = knownMacrosOf(sumPortions([{ per100: row.per_100g_snapshot, grams: Number(row.grams) }]));
  return {
    entry_id: row.id,
    requested: r.requestedName,
    saved_as_custom_food: agentMeta(row).savedAsCustomFood === true,
    matched: row.food_name + (row.food_qualifier && r.kind === "catalogue" ? `, ${row.food_qualifier}` : ""),
    source: r.kind === "catalogue" ? "catalogue" : "agent_estimate",
    ...(r.kind === "catalogue" ? { match: r.how, confidence: r.confidence } : { note: r.exact ? "Logged with exactly the numbers you gave (only those nutrients are known)." : "No confident catalogue match: logged from your estimate (only the nutrients you gave are known)." }),
    grams: r.grams,
    ...(r.serving ? { servings: `${r.serving.count} × ${r.serving.label}` } : {}),
    kcal: m.kcal,
    protein_g: m.protein_g,
    carbs_g: m.carbs_g,
    fat_g: m.fat_g,
  };
}

/**
 * A retry of a meal the diary already holds under this request_id. Writes nothing and spends no write budget: it answers with the
 * stored rows. A request_id reused for different foods is refused, and so is one whose meal has since been removed.
 */
async function replayMeal(ctx: ToolContext, grantId: string, requestId: string, resolved: Resolved[], earlier: EntryRow[]): Promise<CallToolResult> {
  const byKey = new Map(earlier.map((row) => [row.client_entry_id, row] as const));
  const rowsInOrder = resolved.map((_, index) => byKey.get(replayKey(grantId, requestId, index)));
  const sameFoods = resolved.every((r, index) => {
    const row = rowsInOrder[index];
    return !!row && !!r.save === !!agentMeta(row).savedAsCustomFood && Number(row.grams) === r.grams && row.food_name === (r.kind === "catalogue" ? r.food.name : r.name)
      // numbers given to be logged exactly are part of what makes it the same request
      && !(r.kind === "estimate" && r.exact && Number((row.per_100g_snapshot as Record<string, number>).energy) !== r.per100.energy);
  });
  if (earlier.length !== resolved.length || !sameFoods) return reusedRequestId();
  if (earlier.some((row) => row.deleted_at)) {
    return fail("request_id_removed", "This meal was already logged with this request_id and has since been removed. Use a new request_id to log it again.");
  }
  const rows = rowsInOrder as EntryRow[];
  const dayRow = await ctx.db.getDayById(rows[0].diary_day_id);
  if (!dayRow) return fail("storage_error", "Mike could not read the diary day for this meal just now. Nothing was changed; try again shortly.");
  return mealReport(ctx, {
    dayRow,
    meal: rows[0].meal,
    mealChosenBy: "as first logged",
    items: resolved.map((r, index) => itemOut(r, rows[index])),
    mealRows: rows,
    alreadyLogged: true,
  });
}

/**
 * Stores this call's custom foods. A row whose key is already stored (an earlier attempt of the same request_id) is reused rather
 * than duplicated, but only if it describes the same food. Returns the stored id per key, or null when the reused food differs.
 */
async function storeCustomFoods(ctx: ToolContext, rows: CustomFoodRow[], replayable: boolean): Promise<Map<string, string> | null> {
  if (!rows.length) return new Map();
  const keyOf = (row: { client_entry_id: string | null }) => row.client_entry_id ?? "";
  try {
    await ctx.db.insertCustomFoods(rows);
    return new Map(rows.map((row) => [keyOf(row), row.id as string]));
  } catch (error) {
    if (!replayable || !isUniqueConflict(error)) throw error;
  }
  const have = new Map<string, string>();
  for (const food of await ctx.db.listCustomFoodsByClientIds(rows.map(keyOf))) {
    const row = rows.find((r) => keyOf(r) === keyOf(food));
    if (!row || food.name !== row.name || Number(food.serving_grams) !== row.serving_grams) return null;
    have.set(keyOf(food), food.id as string);
  }
  const missing = rows.filter((row) => !have.has(keyOf(row)));
  if (missing.length) await ctx.db.insertCustomFoods(missing);
  for (const row of missing) have.set(keyOf(row), row.id as string);
  return have;
}

/**
 * Soft-delete legacy auto-created foods when their last live entry is removed. Explicit saves survive undo.
 */
async function removeOrphanedFoods(ctx: ToolContext, grantId: string, entries: EntryRow[], nowIso: string): Promise<number> {
  const ids = new Set(entries.flatMap((e) =>
    e.food_ref_type === "custom" && e.food_ref_id && !agentMeta(e).savedAsCustomFood ? [e.food_ref_id] : [],
  ));
  let removed = 0;
  for (const id of ids) {
    const food = await ctx.db.getCustomFood(id);
    if (!food || food.deleted_at || !(food.client_entry_id ?? "").startsWith(`agent:${grantId}:`)) continue;
    if (await ctx.db.hasLiveEntryUsingFood(id)) continue;
    if (await ctx.db.softDeleteCustomFood(food, nowIso)) removed += 1;
  }
  return removed;
}

/* ------------------------------------------------------------------ item resolution */

type Resolved = { save?: boolean } & (
  | { kind: "catalogue"; food: Food; grams: number; serving?: Item["servings"]; requestedName: string; how: "catalogue_id" | "name_match"; confidence: MatchConfidence | "given" }
  | { kind: "estimate"; name: string; grams: number; serving?: Item["servings"]; requestedName: string; per100: Record<string, number>; perPortion: Partial<Record<NutrientId, number>>; exact?: boolean; quick?: boolean }
);

/** A food from the agent's own numbers for the whole portion. A nutrient it left out stays unknown. */
function estimated(
  name: string,
  grams: number,
  n: { kcal: number; protein_g?: number; carbs_g?: number; fat_g?: number; fiber_g?: number; micros?: Partial<Record<NutrientId, number>> },
  how: { exact?: boolean; quick?: boolean; save?: boolean; serving?: Item["servings"] } = {},
): Extract<Resolved, { kind: "estimate" }> {
  const perPortion: Partial<Record<NutrientId, number>> = {};
  const given: [NutrientId, number | undefined][] = [["energy", n.kcal], ["protein", n.protein_g], ["carbohydrates", n.carbs_g], ["totalFat", n.fat_g], ["fiber", n.fiber_g]];
  for (const [id, v] of given) if (v !== undefined) perPortion[id] = v;
  for (const [id, v] of Object.entries(n.micros ?? {})) if (typeof v === "number" && !(id in perPortion)) perPortion[id as NutrientId] = v;
  const per100: Record<string, number> = {};
  for (const [id, v] of Object.entries(perPortion)) per100[id] = round((v * 100) / grams, 3);
  return { kind: "estimate", name, grams, requestedName: name, per100, perPortion, ...how, exact: how.exact || how.quick };
}

function resolveItem(item: Item): Resolved | { problem: string } {
  const weight = item.grams ?? (item.servings ? item.servings.count * item.servings.grams : null);
  if (weight === null) return { problem: "no portion. Send grams, or servings with count, label and the grams of one." };
  if (weight < 1 || weight > 3000) return { problem: "that portion is not between 1 g and 3000 g." };
  const grams = Math.round(weight * 10) / 10;
  const requestedName = item.name;
  // `serving` is only kept when it explains the weight that is stored
  const serving = item.servings && Math.abs(item.servings.count * item.servings.grams - grams) <= Math.max(1, grams * 0.02) ? item.servings : undefined;
  if (item.use_estimate) {
    return item.estimate
      ? estimated(item.name, grams, item.estimate, { exact: true, serving })
      : { problem: "use_estimate needs an estimate (kcal, protein_g, carbs_g, fat_g)." };
  }
  if (item.catalogue_id) {
    const food = getFoodById(item.catalogue_id);
    if (!food) return { problem: `catalogue_id "${item.catalogue_id.slice(0, 40)}" does not exist. Call search_foods and use an id it returned, or omit catalogue_id.` };
    return { kind: "catalogue", food, grams, serving, requestedName, how: "catalogue_id", confidence: "given" };
  }
  const match = catalogueSize() > 0 ? matchByName(item.name) : null;
  if (match && match.confidence !== "low") {
    return { kind: "catalogue", food: match.food, grams, serving, requestedName, how: "name_match", confidence: match.confidence };
  }
  if (item.estimate) return estimated(item.name, grams, item.estimate, { serving });
  const near = match ? ` The closest catalogue record was "${match.food.name}" but it is not a confident match.` : "";
  return { problem: `no confident catalogue match.${near} Call search_foods, then pass catalogue_id; or include an estimate (kcal, protein_g, carbs_g, fat_g).` };
}

function customFoodRow(r: Resolved, owner: string, id: string, clientEntryId: string, nowIso: string): CustomFoodRow {
  // Preserve one labelled serving and all known nutrients for reuse. Estimates are totals for the portion.
  const grams = r.serving?.grams ?? r.grams;
  const amounts = r.kind === "catalogue" ? per100gOf(r.food) : r.perPortion;
  const factor = r.kind === "catalogue" ? grams / 100 : grams / r.grams;
  const perServing = Object.fromEntries(Object.entries(amounts).map(([key, value]) => [key, round(value * factor, 6)]));
  const row: CustomFoodRow = {
    id,
    owner_id: owner,
    client_entry_id: clientEntryId,
    name: r.requestedName,
    serving_grams: grams,
    serving_label: r.serving?.label ?? `${grams} g`,
    per_serving: perServing,
    energy: null,
    protein: null,
    fiber: null,
    calcium: null,
    iron: null,
    magnesium: null,
    vitamin_c: null,
    vitamin_d: null,
    vitamin_b12: null,
    folate_dfe: null,
    created_at: nowIso,
    updated_at: nowIso,
    edit_version: 1,
    deleted_at: null,
  };
  // Mirror the legacy columns for older clients.
  for (const [key, column] of Object.entries(CUSTOM_FOOD_COLUMNS)) {
    const v = perServing[key];
    if (typeof v === "number") (row as unknown as Record<string, number | null>)[column] = v;
  }
  return row;
}

export { LIT_PERCENT };
