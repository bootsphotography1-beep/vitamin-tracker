/** PostgREST as the signed-in person. The user's own JWT + the public anon key: Row Level Security enforces ownership.
 *  There is no service-role key anywhere in this service. */
import type { CustomFoodRow, DayRow, EntryRow } from "../app";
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
}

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
      if (rows.length) await call("custom_foods", { method: "POST", body: rows, prefer: "return=minimal" });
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
    async getProfileDocument() {
      const rows = (await call("account_documents", {
        method: "GET",
        query: { select: "body", owner_id: owner, doc_key: "eq.nutrition_profile", limit: "1" },
      })) as { body: unknown }[];
      return rows[0]?.body ?? null;
    },
    async getMealsDocument() {
      const rows = (await call("account_documents", {
        method: "GET",
        query: { select: "body", owner_id: owner, doc_key: "eq.diary_meals", limit: "1" },
      })) as { body: unknown }[];
      return rows[0]?.body ?? null;
    },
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
  };
}
