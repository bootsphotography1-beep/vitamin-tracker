/** PostgREST as the signed-in person. The user's own JWT + the public anon key: Row Level Security enforces ownership.
 *  There is no service-role key anywhere in this service. */
import type { CustomFoodRow, DayRow, EntryRow, WorkoutItemKind } from "../app";
import type { ActiveBody, ActiveWorkoutRow } from "../../../../src/lib/train/activeWorkout";
import type { SupabaseConfig } from "./auth";

/** PostgREST `in.(...)` list of exact values. Keys are built by this service from validated parts (no quotes or commas). */
const inList = (values: string[]) => `in.(${values.map((v) => `"${v}"`).join(",")})`;

export class DbError extends Error {
  constructor(
    readonly status: number,
    readonly table: string,
    readonly code: string,
  ) {
    super(`Database ${status} on ${table}${code ? ` (${code})` : ""}`);
    this.name = "DbError";
  }
}

export type SessionSource = (opts?: { force?: boolean }) => Promise<{ accessToken: string }>;

export interface DiaryDb {
  latestTimezone(): Promise<string | null>;
  findDay(localDate: string): Promise<DayRow | null>;
  getOrCreateDay(localDate: string, timezone: string, nowIso: string, newId: string): Promise<DayRow>;
  insertCustomFoods(rows: CustomFoodRow[]): Promise<void>;
  insertEntries(rows: EntryRow[]): Promise<void>;
  listEntries(dayId: string): Promise<EntryRow[]>;
  /** Live (not deleted) entries this grant created, newest first. */
  listGrantEntries(grantId: string, limit: number): Promise<EntryRow[]>;
  getEntry(id: string): Promise<EntryRow | null>;
  /** Soft delete with compare-and-set on edit_version. Resolves false when someone else changed the row first. */
  softDelete(entry: EntryRow, nowIso: string): Promise<boolean>;
  getProfileDocument(): Promise<unknown | null>;
  /** The synced `diary_meals` document body (the account's own meals), or null when none is synced. */
  getMealsDocument(): Promise<unknown | null>;
  getDayById(id: string): Promise<DayRow | null>;
  /** Entries with exactly these client_entry_ids, live or soft-deleted. */
  listEntriesByClientIds(clientIds: string[]): Promise<EntryRow[]>;
  /** Custom foods with exactly these client_entry_ids, live or soft-deleted. */
  listCustomFoodsByClientIds(clientIds: string[]): Promise<CustomFoodRow[]>;
  getCustomFood(id: string): Promise<CustomFoodRow | null>;
  /** True when one of this person's live (not soft-deleted) entries uses the custom food. */
  hasLiveEntryUsingFood(customFoodId: string): Promise<boolean>;
  /** Soft delete of a custom food, compare-and-set on edit_version. Resolves false when it changed first. */
  softDeleteCustomFood(food: CustomFoodRow, nowIso: string): Promise<boolean>;
  /** Live entries of every day from `from` to `to` (inclusive), with only what totals need. */
  listDays(from: string, to: string): Promise<{ day: DayRow; entries: Pick<EntryRow, "per_100g_snapshot" | "grams">[] }[]>;
  /** The synced `diet_preferences` document body, or null when none is synced. */
  getDietDocument(): Promise<unknown | null>;
  activeWorkout(): Promise<ActiveWorkoutRow | null>;
  /** Null if the session or its version changed after the read. */
  editActiveWorkout(row: ActiveWorkoutRow, body: ActiveBody): Promise<ActiveWorkoutRow | null>;
  /** Whether the person saves workouts to their account. Null when this Mike has no workout tables yet. */
  workoutSyncOn(): Promise<boolean | null>;
  /** Saved bodies of one kind, newest day first, at most `max`. `id` or a day range narrows it. */
  listWorkoutItems(kind: WorkoutItemKind, opts: { from?: string; to?: string; id?: string; max: number }): Promise<unknown[]>;
}

/** Supabase answers at most this many rows per request (supabase/config.toml max_rows). */
const PAGE = 1000;

const ENTRY_COLUMNS =
  "id,owner_id,diary_day_id,client_entry_id,food_ref_type,food_ref_id,food_name,food_qualifier,food_source,fdc_id,catalogue_version,per_100g_snapshot,servings_snapshot,grams,meal,added_at,updated_at,edit_version,deleted_at";

export function createDiaryDb(cfg: SupabaseConfig, userId: string, session: SessionSource, f: typeof fetch = fetch): DiaryDb {
  const root = cfg.url.replace(/\/+$/, "") + "/rest/v1/";

  async function call(table: string, init: { method: string; query?: Record<string, string>; body?: unknown; prefer?: string }, retried = false): Promise<unknown> {
    const { accessToken } = await session({ force: retried });
    const url = new URL(root + table);
    for (const [k, v] of Object.entries(init.query ?? {})) url.searchParams.set(k, v);
    let res: Response;
    try {
      res = await f(url.toString(), {
        method: init.method,
        headers: {
          apikey: cfg.anonKey,
          authorization: `Bearer ${accessToken}`,
          "content-type": "application/json",
          ...(init.prefer ? { prefer: init.prefer } : {}),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
    } catch {
      throw new DbError(0, table, "network"); // unreachable: say so, never echo the request
    }
    if (res.status === 401 && !retried) return call(table, init, true);
    if (!res.ok) {
      let code = "";
      try {
        code = String(((await res.json()) as { code?: string }).code ?? "").slice(0, 20);
      } catch {
        // not JSON
      }
      throw new DbError(res.status, table, code);
    }
    if (res.status === 204) return null;
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  const owner = `eq.${userId}`;

  /** Reads page by page until the answer is complete or `max` rows are in. The order must be total. */
  async function all(table: string, query: Record<string, string>, max: number): Promise<unknown[]> {
    const rows: unknown[] = [];
    while (rows.length < max) {
      const limit = Math.min(PAGE, max - rows.length);
      const page = (await call(table, { method: "GET", query: { ...query, limit: String(limit), offset: String(rows.length) } })) as unknown[];
      rows.push(...page);
      if (page.length < limit) break;
    }
    return rows;
  }

  async function document(key: string): Promise<unknown | null> {
    const rows = (await call("account_documents", { method: "GET", query: { select: "body", owner_id: owner, doc_key: `eq.${key}`, limit: "1" } })) as { body: unknown }[];
    return rows[0]?.body ?? null;
  }

  return {
    async latestTimezone() {
      const rows = (await call("diary_days", { method: "GET", query: { select: "timezone", owner_id: owner, order: "local_date.desc", limit: "1" } })) as { timezone: string }[];
      return rows[0]?.timezone ?? null;
    },
    async findDay(localDate) {
      const rows = (await call("diary_days", { method: "GET", query: { select: "*", owner_id: owner, local_date: `eq.${localDate}`, limit: "1" } })) as DayRow[];
      return rows[0] ?? null;
    },
    async getOrCreateDay(localDate, timezone, nowIso, newId) {
      const existing = await this.findDay(localDate);
      if (existing) return existing;
      const row: DayRow = { id: newId, owner_id: userId, local_date: localDate, timezone, completed_at: null, created_at: nowIso, updated_at: nowIso };
      try {
        await call("diary_days", { method: "POST", body: row, prefer: "return=minimal" });
        return row;
      } catch (error) {
        // Another device (or a parallel call) created the day first: unique (owner_id, local_date).
        if (error instanceof DbError && error.status === 409) {
          const again = await this.findDay(localDate);
          if (again) return again;
        }
        throw error;
      }
    },
    async insertCustomFoods(rows) {
      if (!rows.length) return;
      const insert = (body: CustomFoodRow[]) => call("custom_foods", { method: "POST", body, prefer: "return=minimal" });
      try {
        await insert(rows);
      } catch (error) {
        // Match app sync on servers predating the per_serving column. The entry always keeps the full snapshot.
        if (!(error instanceof DbError) || error.code !== "PGRST204") throw error;
        await insert(rows.map(({ per_serving: _, ...legacy }) => legacy));
      }
    },
    async insertEntries(rows) {
      if (rows.length) await call("diary_entries", { method: "POST", body: rows, prefer: "return=minimal" });
    },
    async listEntries(dayId) {
      return (await call("diary_entries", {
        method: "GET",
        query: { select: ENTRY_COLUMNS, owner_id: owner, diary_day_id: `eq.${dayId}`, deleted_at: "is.null", order: "added_at.asc,id.asc", limit: "500" },
      })) as EntryRow[];
    },
    async listGrantEntries(grantId, limit) {
      return (await call("diary_entries", {
        method: "GET",
        query: {
          select: ENTRY_COLUMNS,
          owner_id: owner,
          client_entry_id: `like.agent:${grantId}:*`,
          deleted_at: "is.null",
          order: "added_at.desc,id.desc",
          limit: String(limit),
        },
      })) as EntryRow[];
    },
    async getEntry(id) {
      const rows = (await call("diary_entries", { method: "GET", query: { select: ENTRY_COLUMNS, owner_id: owner, id: `eq.${id}`, limit: "1" } })) as EntryRow[];
      return rows[0] ?? null;
    },
    async softDelete(entry, nowIso) {
      const rows = (await call("diary_entries", {
        method: "PATCH",
        query: { id: `eq.${entry.id}`, owner_id: owner, edit_version: `eq.${entry.edit_version}`, deleted_at: "is.null" },
        body: { deleted_at: nowIso, updated_at: nowIso, edit_version: entry.edit_version + 1 },
        prefer: "return=representation",
      })) as unknown[] | null;
      return Array.isArray(rows) && rows.length > 0;
    },
    getProfileDocument: () => document("nutrition_profile"),
    getMealsDocument: () => document("diary_meals"),
    async getDayById(id) {
      const rows = (await call("diary_days", { method: "GET", query: { select: "*", owner_id: owner, id: `eq.${id}`, limit: "1" } })) as DayRow[];
      return rows[0] ?? null;
    },
    async listEntriesByClientIds(clientIds) {
      if (!clientIds.length) return [];
      return (await call("diary_entries", {
        method: "GET",
        query: { select: ENTRY_COLUMNS, owner_id: owner, client_entry_id: inList(clientIds), limit: "500" },
      })) as EntryRow[];
    },
    async listCustomFoodsByClientIds(clientIds) {
      if (!clientIds.length) return [];
      return (await call("custom_foods", {
        method: "GET",
        query: { select: "*", owner_id: owner, client_entry_id: inList(clientIds), limit: "500" },
      })) as CustomFoodRow[];
    },
    async getCustomFood(id) {
      const rows = (await call("custom_foods", { method: "GET", query: { select: "*", owner_id: owner, id: `eq.${id}`, limit: "1" } })) as CustomFoodRow[];
      return rows[0] ?? null;
    },
    async hasLiveEntryUsingFood(customFoodId) {
      const rows = (await call("diary_entries", {
        method: "GET",
        query: { select: "id", owner_id: owner, food_ref_id: `eq.${customFoodId}`, deleted_at: "is.null", limit: "1" },
      })) as { id: string }[];
      return rows.length > 0;
    },
    async softDeleteCustomFood(food, nowIso) {
      const rows = (await call("custom_foods", {
        method: "PATCH",
        query: { id: `eq.${food.id}`, owner_id: owner, edit_version: `eq.${food.edit_version}`, deleted_at: "is.null" },
        body: { deleted_at: nowIso, updated_at: nowIso, edit_version: food.edit_version + 1 },
        prefer: "return=representation",
      })) as unknown[] | null;
      return Array.isArray(rows) && rows.length > 0;
    },
    async listDays(from, to) {
      const days = (await call("diary_days", { method: "GET", query: { select: "*", owner_id: owner, and: `(local_date.gte.${from},local_date.lte.${to})`, order: "local_date.asc", limit: "400" } })) as DayRow[];
      const entries = new Map(days.map((d) => [d.id, [] as Pick<EntryRow, "per_100g_snapshot" | "grams">[]]));
      // Ids are uuids: 40 of them keep the address short.
      const chunks = Array.from({ length: Math.ceil(days.length / 40) }, (_, i) => days.slice(i * 40, (i + 1) * 40).map((d) => d.id));
      const found = await Promise.all(chunks.map((ids) =>
        all("diary_entries", { select: "diary_day_id,per_100g_snapshot,grams", owner_id: owner, diary_day_id: inList(ids), deleted_at: "is.null", order: "id.asc" }, 20_000)));
      for (const row of found.flat() as EntryRow[]) entries.get(row.diary_day_id)?.push(row);
      return days.map((day) => ({ day, entries: entries.get(day.id) ?? [] }));
    },
    getDietDocument: () => document("diet_preferences"),
    async activeWorkout() {
      const rows = await call("active_workouts", { method: "GET", query: { owner_id: owner, limit: "1" } });
      return (rows as ActiveWorkoutRow[])[0] ?? null;
    },
    async editActiveWorkout(row, body) {
      const rows = await call("active_workouts", {
        method: "PATCH", prefer: "return=representation",
        query: { owner_id: owner, session_id: `eq.${row.session_id}`, edit_version: `eq.${row.edit_version}` },
        body: { body, source: "agent", edit_version: row.edit_version + 1 },
      });
      return (rows as ActiveWorkoutRow[])[0] ?? null;
    },
    async workoutSyncOn() {
      try {
        const rows = (await call("workout_sync", { method: "GET", query: { select: "enabled", owner_id: owner, limit: "1" } })) as { enabled: boolean }[];
        return rows[0]?.enabled === true;
      } catch (error) {
        if (error instanceof DbError && (error.status === 404 || error.code === "42P01" || error.code.startsWith("PGRST2"))) return null;
        throw error;
      }
    },
    async listWorkoutItems(kind, { from, to, id, max }) {
      const range = [from && `local_date.gte.${from}`, to && `local_date.lte.${to}`].filter(Boolean);
      const rows = (await all("workout_items", {
        select: "body",
        owner_id: owner,
        kind: `eq.${kind}`,
        deleted_at: "is.null",
        ...(id ? { item_id: `eq.${id}` } : {}),
        ...(range.length ? { and: `(${range.join(",")})` } : {}),
        order: "local_date.desc.nullslast,item_id.asc",
      }, max)) as { body: unknown }[];
      return rows.map((row) => row.body);
    },
  };
}
