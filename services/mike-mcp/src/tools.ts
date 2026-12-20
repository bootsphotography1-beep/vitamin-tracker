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
  scaleFood,
  type CustomFoodRow,
  type DayRow,
  type EntryRow,
  type Food,
  type MealSlot,
  type NutrientId,
  type NutritionProfile,
} from "./app";
import { catalogueSize, getFoodById, matchByName, per100gOf, searchFoods, type MatchConfidence } from "./catalogue";
import type { GrantProps, Scope } from "./env";
import { LOG_FOOD_PHOTO_PROMPT } from "./instructions";
import { resolveAccountMeal } from "./meals";
import { biggestGaps, coverageOf, macrosOf, profileFromDocument, sumPortions, targetsFor, type Totals } from "./nutrition";
import { SupabaseAuthError } from "./supabase/auth";
import { DbError, type DiaryDb } from "./supabase/rest";
import { daysBetween, isValidDateKey, isValidTimezone, localParts, mealSlotAt } from "./time";
import { READ_LIMIT_PER_DAY, WRITE_LIMIT_PER_HOUR, type Budget } from "./limits";
import { WORKOUT_REQUEST_ID_PATTERN, WORKOUT_TEXT_MAX, type WorkoutQueueResult, type WorkoutSummaryRead } from "./workout";

export interface ToolContext {
  props: GrantProps;
  db: DiaryDb;
  vault: {
    consumeWrite(): Promise<Budget>;
    consumeRead(): Promise<Budget>;
    getWorkoutSummary(): Promise<WorkoutSummaryRead>;
    queueWorkout(args: { requestId: string; text: string }): Promise<WorkoutQueueResult>;
  };
  now(): Date;
  uuid(): string;
}

const MEALS = ["breakfast", "lunch", "dinner", "snacks"] as const;
const NUTRIENT_IDS = Object.keys(NUTRIENT_MAP) as [NutrientId, ...NutrientId[]];
const AGENT_QUALIFIER = "agent estimate";
/** Mirrors SNAP_PREFIX in src/lib/sync/adapter.ts (a test pins it to the app's own isSnapshotFoodId). */
export const SNAPSHOT_FOOD_PREFIX = "snap-";
export const MAX_ITEMS = 20;
/** The caller's own id for one meal. Reusing it on a retry makes the retry a replay (see log_meal). */
const REQUEST_ID = z
  .string()
  .min(8)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);

/* ------------------------------------------------------------------ results */

function ok(data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 1) }], structuredContent: data };
}
function fail(error: string, message: string, extra: Record<string, unknown> = {}): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }], structuredContent: { error, message, ...extra } };
}

function describeFailure(error: unknown): CallToolResult {
  if (error instanceof SupabaseAuthError) {
    return fail("reconnect_required", "Mike's sign-in for this connection has expired or was revoked. Ask the person to reconnect the Mike connector in their AI app.");
  }
  if (error instanceof DbError) {
    if (error.status === 401 || error.status === 403) return fail("reconnect_required", "Mike refused this connection's access. Ask the person to reconnect the Mike connector.");
    return fail("storage_error", "Mike could not read or save the diary just now. Nothing was changed that the response does not confirm; try again shortly.");
  }
  console.error("mike-mcp tool error", error instanceof Error ? error.name : "unknown");
  return fail("internal_error", "Something went wrong inside Mike. Nothing was logged; try again.");
}

function needScope(ctx: ToolContext, scope: Scope): CallToolResult | null {
  return ctx.props.scopes.includes(scope)
    ? null
    : fail("insufficient_scope", `This connection was not granted "${scope}". The person must reconnect Mike and allow it.`, { required_scope: scope });
}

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

/** How long to wait, in words an agent can pass on to the person. */
const waitInWords = (seconds: number) => (seconds < 120 ? `${seconds} second(s)` : `${Math.ceil(seconds / 60)} minute(s)`);

/**
 * The structured rate-limit result. `retry_after` is in seconds; `scope` says which limit was reached. The agent must stop
 * and tell the person, then wait `retry_after` seconds before any further call (see the server instructions, rule 9).
 */
function rateLimited(scope: "writes" | "reads", budget: Budget, message: string): CallToolResult {
  return fail("rate_limited", message, { scope, retry_after: budget.retryAfterSec });
}

async function needWriteBudget(ctx: ToolContext): Promise<CallToolResult | null> {
  return writeLimitError(await ctx.vault.consumeWrite());
}

function writeLimitError(budget: Budget): CallToolResult | null {
  return budget.ok
    ? null
    : rateLimited("writes", budget, `Too many changes from this connection (limit ${WRITE_LIMIT_PER_HOUR} per hour). Stop, tell the person, and try again in about ${waitInWords(budget.retryAfterSec)}.`);
}

/** Every tool that reads the diary or the catalogue spends a read. Resets at 00:00 UTC. */
async function needReadBudget(ctx: ToolContext): Promise<CallToolResult | null> {
  const budget = await ctx.vault.consumeRead();
  return budget.ok
    ? null
    : rateLimited("reads", budget, `Too many reads from this connection today (limit ${READ_LIMIT_PER_DAY}). Stop, tell the person, and try again in about ${waitInWords(budget.retryAfterSec)}.`);
}

/* ------------------------------------------------------------------ shared helpers */

interface DayRef {
  date: string;
  timezone: string;
}

async function resolveDay(ctx: ToolContext, input: { date?: string; timezone?: string }): Promise<DayRef | CallToolResult> {
  let timezone = input.timezone;
  if (timezone !== undefined && !isValidTimezone(timezone)) return fail("invalid_timezone", `"${timezone.slice(0, 40)}" is not an IANA time zone such as "America/New_York".`);
  timezone ??= (await ctx.db.latestTimezone()) ?? "UTC";
  if (!isValidTimezone(timezone)) timezone = "UTC";
  const today = localParts(ctx.now(), timezone).date;
  const date = input.date ?? today;
  if (!isValidDateKey(date)) return fail("invalid_date", "date must be a real calendar date written YYYY-MM-DD.");
  const ahead = daysBetween(today, date);
  if (ahead > 1) return fail("invalid_date", "That date is in the future. Mike only logs food that has been eaten.");
  if (ahead < -366) return fail("invalid_date", "That date is more than a year ago. Ask the person to add it in the Mike app.");
  return { date, timezone };
}

const isDayRef = (v: DayRef | CallToolResult): v is DayRef => "timezone" in v;

/** The meal a log goes to: the requested (or clock) default meal, or the first visible meal when the person hid it. A missing or
 *  unreadable `diary_meals` document means the four defaults: the requested meal is kept. */
async function resolveMealForAccount(ctx: ToolContext, requested: MealSlot): Promise<string> {
  try {
    return resolveAccountMeal(requested, await ctx.db.getMealsDocument());
  } catch {
    return requested;
  }
}

async function loadProfile(ctx: ToolContext): Promise<NutritionProfile | undefined> {
  try {
    return profileFromDocument(await ctx.db.getProfileDocument());
  } catch {
    return undefined; // table missing or unreadable: general values, said honestly in the response
  }
}

function agentMeta(entry: EntryRow): { grantId?: string; batch?: string } {
  const snap = entry.servings_snapshot as { agent?: { grantId?: string; batch?: string } } | null;
  return snap?.agent ?? {};
}

const entryKcal = (e: EntryRow) => Math.round(scaleFood({ per100g: e.per_100g_snapshot as Record<string, number> }, Number(e.grams)).energy ?? 0);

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
  .describe("Your own nutrition estimate for this food. Used ONLY when there is no confident catalogue match.");

const itemSchema = z.object({
  name: z.string().trim().min(1).max(120).describe('What the food is, e.g. "grilled chicken breast". Used to find the catalogue record when catalogue_id is not given.'),
  grams: z.number().min(1).max(3000).describe("Estimated weight eaten, in grams."),
  catalogue_id: z.string().trim().min(1).max(64).optional().describe('Id from search_foods (e.g. "usda-171477"). Never invent one; omit it if unsure.'),
  estimate: estimateSchema.optional(),
});
type Item = z.infer<typeof itemSchema>;

/* ------------------------------------------------------------------ registration */

export function registerMikeTools(server: McpServer, ctx: ToolContext): void {
  const track = async <T>(fn: () => Promise<T>): Promise<T | CallToolResult> => {
    try {
      return await fn();
    } catch (error) {
      return describeFailure(error);
    }
  };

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
      annotations: { readOnlyHint: true, openWorldHint: false },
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
        "Log a WHOLE meal in one call: every food in items (1 to 20), each with a name and grams. Mike matches names to its USDA catalogue itself, so do not search first. Always pass a request_id; after a network error, retry ONCE with the SAME request_id (a replay returns the original result with already_logged true and logs nothing twice). Returns each item as logged, the meal and day totals, and how many of the 28 nutrients the meal reached 10% of a day. If an item has no confident match the call logs nothing and returns unresolved_items: search_foods for that item, or add its estimate. Undo the whole call with undo_last.",
      inputSchema: {
        request_id: REQUEST_ID.optional().describe("a unique id for this meal; reuse it when you retry the same call. 8–64 characters: letters, digits, _ or -."),
        meal: z.enum(MEALS).optional().describe("breakfast, lunch, dinner or snacks. Omit to let Mike choose from the person's local time; ask the person first if it is genuinely unclear. If the person hid that meal in the app, the log goes to their first visible meal instead."),
        date: z.string().optional().describe("Local date eaten, YYYY-MM-DD. Defaults to today in the person's time zone."),
        timezone: z.string().max(64).optional().describe('IANA time zone, e.g. "Europe/London". Defaults to the one on the person\'s diary.'),
        items: z.array(itemSchema).min(1).max(MAX_ITEMS).describe("Every food in this meal."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) => {
      const denied = needScope(ctx, "diary:write");
      if (denied) return denied;
      const grantId = ctx.props.grantId;
      if (!grantId) return fail("reconnect_required", "This connection is not fully set up. Ask the person to reconnect the Mike connector.");

      return track(async () => {
        // 1. resolve every item BEFORE writing anything: a bad id or an unmatched food fails the whole call cleanly. No database, no budget.
        const resolved: Resolved[] = [];
        const problems: string[] = [];
        for (const [index, item] of input.items.entries()) {
          const r = resolveItem(item);
          if ("problem" in r) problems.push(`items[${index}] "${item.name.slice(0, 60)}": ${r.problem}`);
          else resolved.push(r);
        }
        if (problems.length) {
          return fail("unresolved_items", `Nothing was logged. ${problems.join(" ")}`, { problems });
        }

        // 2. a retry of a meal already in the diary under this request_id is a replay: answer from the diary, spend no write budget.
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

        // 3. custom foods first (entries reference them). With a request_id their keys are deterministic, so a retry reuses them.
        const owner = ctx.props.userId;
        const client = ctx.props.clientName.slice(0, 80);
        const customRows: CustomFoodRow[] = [];
        const customClientOf = new Map<number, string>();
        for (const [index, r] of resolved.entries()) {
          if (r.kind !== "estimate") continue;
          const clientId = requestId ? replayKey(grantId, requestId, index) : `agent:${grantId}:${ctx.uuid()}`;
          customRows.push(customFoodRow(r, owner, ctx.uuid(), clientId, nowIso));
          customClientOf.set(index, clientId);
        }
        const storedIds = await storeCustomFoods(ctx, customRows, requestId !== undefined);
        if (!storedIds) return reusedRequestId();

        // 4. entries: immutable snapshots, idempotency keys, agent provenance inside the packed servings snapshot.
        const entryRows: EntryRow[] = [];
        const itemsOut: Record<string, unknown>[] = [];
        for (const [index, r] of resolved.entries()) {
          const entryUuid = ctx.uuid();
          const clientEntryId = requestId ? replayKey(grantId, requestId, index) : `agent:${grantId}:${entryUuid}`;
          const agent = { client, grantId, batch, ...(r.kind === "estimate" ? { estimate: true } : {}) };
          let foodRefId: string | null = null;
          let servingsSnapshot: unknown;
          if (r.kind === "catalogue") {
            servingsSnapshot = { ...(packServingsSnapshot(r.food.id, r.food.servings) as object), agent };
          } else {
            foodRefId = storedIds.get(customClientOf.get(index) ?? "") ?? null;
            if (!foodRefId) throw new Error("custom food missing for an estimate item");
            // custom_foods has only 10 nutrient columns; the entry's snapshot has everything. Pack the app's own snapshot-food id
            // (`snap-<clientEntryId>`, see sync/adapter.ts) so the app builds the food from the full snapshot instead of resolving
            // the 10-column row, which would drop carbs, fat and the other micros from its day totals.
            servingsSnapshot = { ...(packServingsSnapshot(`${SNAPSHOT_FOOD_PREFIX}${clientEntryId}`, [{ label: `${r.grams} g`, grams: r.grams }]) as object), agent };
          }
          const per100 = r.kind === "catalogue" ? per100gOf(r.food) : r.per100;
          const row: EntryRow = {
            id: entryUuid,
            owner_id: owner,
            diary_day_id: dayRow.id,
            client_entry_id: clientEntryId,
            food_ref_type: r.kind === "catalogue" ? "catalogue" : "custom",
            food_ref_id: foodRefId,
            food_name: r.kind === "catalogue" ? r.food.name : r.name,
            food_qualifier: r.kind === "catalogue" ? (r.food.qualifier ?? null) : AGENT_QUALIFIER,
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

        // 5. write the entries in one request. If a parallel call with the same request_id wrote them first, this is a replay.
        try {
          await ctx.db.insertEntries(entryRows);
        } catch (error) {
          if (!requestId || !isUniqueConflict(error)) throw error;
          const raced = await ctx.db.listEntriesByClientIds(replayKeys(grantId, requestId));
          if (!raced.length) throw error;
          return replayMeal(ctx, grantId, requestId, resolved, raced);
        }

        // 6. report.
        return mealReport(ctx, {
          dayRow,
          meal,
          mealChosenBy: (input.meal ? "agent" : `mike from local time (${String(local.hour).padStart(2, "0")}:${String(local.minute).padStart(2, "0")} ${day.timezone})`) + (meal !== requestedMeal ? ` (the person hid ${requestedMeal}, so it went to their first visible meal)` : ""),
          items: itemsOut,
          mealRows: entryRows,
          alreadyLogged: false,
        });
      });
    },
  );

  /* ---------------------------------------------------------- get_day */
  server.registerTool(
    "get_day",
    {
      title: "See what is logged for a day",
      description:
        "Read one day of the person's diary: entries (with entry_id), totals, targets and the 5 nutrients furthest from target. Call it only when the person asks what they have logged, or to check for a duplicate before logging a meal you are unsure of. Do not call it after each log.",
      inputSchema: {
        date: z.string().optional().describe("Local date, YYYY-MM-DD. Defaults to today."),
        timezone: z.string().max(64).optional().describe("IANA time zone. Defaults to the one on the person's diary."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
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
          entries: entries.map((e) => ({ id: e.id, name: e.food_name, grams: Number(e.grams), meal: e.meal, kcal: entryKcal(e), by_agent: e.client_entry_id.startsWith("agent:") })),
          totals: macrosOf(totals),
          targets: { source: targets.source, kcal: targets.kcal.target, protein_g: targets.protein_g, carbs_g: targets.carbs_g, fat_g: targets.fat_g, note: targets.note },
          biggest_gaps: entries.length ? biggestGaps(totals, profile, 5) : [],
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
      annotations: { readOnlyHint: true, openWorldHint: false },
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
        "Remove the whole most recent log_meal this connection made, every food in it, in one step. Use it only when the person asks to undo or correct the last meal. It never removes entries the person added in the app or that other connections added. To remove one food, use delete_entry.",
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
        "Read the ONE workout summary the person explicitly chose to share with this connection. It is not their diary, their full training history or anything an agent queued for review. If they have not shared one, summary is null. Call it only when the person asks about the workout summary they shared.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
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
  const m = macrosOf(sumPortions([{ per100: row.per_100g_snapshot, grams: Number(row.grams) }]));
  return {
    entry_id: row.id,
    requested: r.requestedName,
    matched: row.food_name + (row.food_qualifier && r.kind === "catalogue" ? `, ${row.food_qualifier}` : ""),
    source: r.kind === "catalogue" ? "catalogue" : "agent_estimate",
    ...(r.kind === "catalogue" ? { match: r.how, confidence: r.confidence } : { note: "No confident catalogue match: logged from your estimate (only the nutrients you gave are known)." }),
    grams: r.grams,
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
    return !!row && Number(row.grams) === r.grams && row.food_name === (r.kind === "catalogue" ? r.food.name : r.name);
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
 * After entries are soft-deleted: soft-delete the agent-created custom foods they used, but only those that no live entry of this
 * person still uses. RLS has no hard delete, so a soft delete is the cleanup. Returns how many custom foods were removed.
 */
async function removeOrphanedFoods(ctx: ToolContext, grantId: string, entries: EntryRow[], nowIso: string): Promise<number> {
  const ids = [...new Set(entries.filter((e) => e.food_ref_type === "custom" && e.food_ref_id).map((e) => e.food_ref_id as string))];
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

type Resolved =
  | { kind: "catalogue"; food: Food; grams: number; requestedName: string; how: "catalogue_id" | "name_match"; confidence: MatchConfidence | "given" }
  | { kind: "estimate"; name: string; grams: number; requestedName: string; per100: Record<string, number>; perPortion: Partial<Record<NutrientId, number>> };

function resolveItem(item: Item): Resolved | { problem: string } {
  const grams = Math.round(item.grams * 10) / 10;
  const requestedName = item.name;
  if (item.catalogue_id) {
    const food = getFoodById(item.catalogue_id);
    if (!food) return { problem: `catalogue_id "${item.catalogue_id.slice(0, 40)}" does not exist. Call search_foods and use an id it returned, or omit catalogue_id.` };
    return { kind: "catalogue", food, grams, requestedName, how: "catalogue_id", confidence: "given" };
  }
  const match = catalogueSize() > 0 ? matchByName(item.name) : null;
  if (match && match.confidence !== "low") {
    return { kind: "catalogue", food: match.food, grams, requestedName, how: "name_match", confidence: match.confidence };
  }
  if (item.estimate) {
    const perPortion: Partial<Record<NutrientId, number>> = {
      energy: item.estimate.kcal,
      protein: item.estimate.protein_g,
      carbohydrates: item.estimate.carbs_g,
      totalFat: item.estimate.fat_g,
      ...(item.estimate.fiber_g !== undefined ? { fiber: item.estimate.fiber_g } : {}),
    };
    for (const [id, v] of Object.entries(item.estimate.micros ?? {})) if (typeof v === "number" && !(id in perPortion)) perPortion[id as NutrientId] = v;
    const per100: Record<string, number> = {};
    for (const [id, v] of Object.entries(perPortion)) per100[id] = round((v * 100) / grams, 3);
    return { kind: "estimate", name: item.name, grams, requestedName, per100, perPortion };
  }
  const near = match ? ` The closest catalogue record was "${match.food.name}" but it is not a confident match.` : "";
  return { problem: `no confident catalogue match.${near} Call search_foods, then pass catalogue_id; or include an estimate (kcal, protein_g, carbs_g, fat_g).` };
}

function customFoodRow(r: Extract<Resolved, { kind: "estimate" }>, owner: string, id: string, clientEntryId: string, nowIso: string): CustomFoodRow {
  const row: CustomFoodRow = {
    id,
    owner_id: owner,
    client_entry_id: clientEntryId,
    name: r.name,
    serving_grams: r.grams,
    serving_label: `${r.grams} g`,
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
  // custom_foods keeps amounts PER SERVING (here: the portion eaten) in its ten columns only; the rest lives in the entry's snapshot.
  for (const [key, column] of Object.entries(CUSTOM_FOOD_COLUMNS)) {
    const v = r.perPortion[key as NutrientId];
    if (typeof v === "number") (row as unknown as Record<string, number | null>)[column] = v;
  }
  return row;
}

export { LIT_PERCENT };
