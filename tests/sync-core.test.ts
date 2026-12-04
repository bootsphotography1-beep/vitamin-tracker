import { describe, expect, it, vi } from "vitest";
import {
  SyncError,
  casFilter,
  compareVersions,
  createLeaseLock,
  createMemoryStore,
  createOutbox,
  DEFAULT_TIMEOUT_MS,
  createSyncClient,
  createSyncEngine,
  createSyncStateStore,
  editEntry,
  isRemoteIdentity,
  keysetFilter,
  mergeCustomFood,
  mergeDay,
  mergeEntries,
  mergeEntry,
  packServingsSnapshot,
  restoreEntry,
  softDeleteEntry,
  startAutoSync,
  unionDiaries,
  unpackFoodId,
  type KeyValueStore,
  type RemoteBatch,
  type SyncCustomFood,
  type SyncEngine,
  type SyncEntry,
  type SyncReason,
} from "../src/lib/sync";

/* S-01 sync core. EVERYTHING here talks to an in-memory PostgREST double:
 * no real network, no Supabase project, no credentials. The double enforces
 * what the real schema enforces (RLS owner scoping, unique keys, FK, grams
 * check, the immutable-snapshot trigger) and, like the real schema, has NO
 * trigger that maintains updated_at / edit_version. */

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const BASE_URL = "https://sync-test.invalid";
const T0 = Date.parse("2026-12-03T10:00:00.000Z");

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const IMMUTABLE = [
  "owner_id", "diary_day_id", "client_entry_id", "food_ref_type", "food_ref_id", "food_name",
  "food_qualifier", "food_source", "fdc_id", "catalogue_version", "per_100g_snapshot", "servings_snapshot",
];
const MUTABLE_PATCH_KEYS = ["grams", "meal", "added_at", "updated_at", "edit_version", "deleted_at"];
const TIME_COLUMNS = new Set(["created_at", "updated_at", "added_at", "deleted_at", "completed_at"]);
const UNIQUE: Record<string, string[]> = {
  diary_days: ["owner_id", "local_date"],
  diary_entries: ["owner_id", "client_entry_id"],
  custom_foods: ["owner_id", "client_entry_id"],
  guest_migrations: ["user_id", "client_migration_id"],
};

function pgTime(value: string): string {
  return new Date(value).toISOString().replace("Z", "000+00:00");
}

interface Logged {
  method: string;
  table: string;
  query: Record<string, string>;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  authorization: string | null;
  apikey: string | null;
}

function createFakeSupabase() {
  const db: Record<string, Row[]> = { diary_days: [], diary_entries: [], custom_foods: [], guest_migrations: [] };
  const log: Logged[] = [];
  const control = {
    offline: false,
    /** Statuses to answer with for the next requests (503, 429…). */
    failNext: [] as number[],
    /** Do the next write to this table, then lose the response (the client sees a network error). */
    dropResponseFor: null as string | null,
    gate: null as Promise<void> | null,
    /** Answer EVERY request with this status (a real outage). */
    failAll: null as number | null,
    /** client_entry_ids whose entry writes always answer 500 (a deterministic row failure). */
    poison: new Set<string>(),
    /** Answer the next request with headers and a body that never finishes. */
    stallBody: false,
  };
  let counter = 0;
  const uuid = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;

  function splitTop(value: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let current = "";
    for (const char of value) {
      if (char === "(") depth += 1;
      if (char === ")") depth -= 1;
      if (char === "," && depth === 0) {
        parts.push(current);
        current = "";
      } else current += char;
    }
    if (current) parts.push(current);
    return parts;
  }

  function cmp(column: string, a: unknown, b: string): number {
    if (TIME_COLUMNS.has(column)) {
      const ta = Date.parse(String(a));
      const tb = Date.parse(b);
      if (Number.isNaN(tb)) throw new Error(`bad timestamp in filter: ${b}`); // a raw "+" would land here
      return ta - tb;
    }
    if (typeof a === "number") return a - Number(b);
    return String(a) < b ? -1 : String(a) > b ? 1 : 0;
  }

  function test(row: Row, expression: string): boolean {
    if (expression.startsWith("and(")) return splitTop(expression.slice(4, -1)).every((part) => test(row, part));
    if (expression.startsWith("or(")) return splitTop(expression.slice(3, -1)).some((part) => test(row, part));
    const [column, op, ...rest] = expression.split(".");
    const value = rest.join(".");
    const actual = row[column];
    switch (op) {
      case "eq": return actual != null && cmp(column, actual, value) === 0;
      case "lt": return actual != null && cmp(column, actual, value) < 0;
      case "gt": return actual != null && cmp(column, actual, value) > 0;
      case "gte": return actual != null && cmp(column, actual, value) >= 0;
      case "in": return value.slice(1, -1).split(",").includes(String(actual));
      default: throw new Error(`unsupported operator ${op}`);
    }
  }

  function matches(row: Row, query: Record<string, string>): boolean {
    for (const [key, value] of Object.entries(query)) {
      if (["select", "order", "limit", "on_conflict"].includes(key)) continue;
      if (key === "or") {
        if (!splitTop(value.slice(1, -1)).some((part) => test(row, part))) return false;
      } else if (!test(row, `${key}.${value}`)) return false;
    }
    return true;
  }

  const ownerColumn = (table: string) => (table === "guest_migrations" ? "user_id" : "owner_id");
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  function normalise(_table: string, row: Row): Row {
    const next: Row = { ...row };
    for (const column of TIME_COLUMNS) if (typeof next[column] === "string") next[column] = pgTime(next[column]);
    return next;
  }

  function insertRows(table: string, rows: Row[], uid: string, ignore: boolean): { status: number; body: unknown } {
    const inserted: Row[] = [];
    for (const input of rows) {
      if (input[ownerColumn(table)] !== uid) return { status: 403, body: { code: "42501", message: "RLS" } }; // RLS WITH CHECK
      const row = normalise(table, input);
      row.id ??= uuid();
      row.created_at ??= pgTime(new Date(T0 - 3_600_000).toISOString()); // server now(), deterministic
      if (table !== "guest_migrations" && table !== "diary_days") row.updated_at ??= row.created_at;
      if (table === "diary_days") {
        row.updated_at ??= row.created_at;
        row.completed_at ??= null;
      }
      if (table === "diary_entries" || table === "custom_foods") {
        row.edit_version ??= 1;
        row.deleted_at ??= null;
      }
      if (table === "diary_entries") {
        if (!(row.grams > 0)) return { status: 400, body: { code: "23514", message: "check grams" } };
        if (!db.diary_days.some((d) => d.owner_id === row.owner_id && d.id === row.diary_day_id)) {
          return { status: 409, body: { code: "23503", message: "fk day" } };
        }
        if (row.food_ref_type === "custom" && !db.custom_foods.some((c) => c.id === row.food_ref_id && c.owner_id === row.owner_id)) {
          return { status: 409, body: { code: "23503", message: "custom food" } };
        }
      }
      const keys = UNIQUE[table];
      const duplicate = row[keys[1]] != null && db[table].some((existing) => keys.every((key) => existing[key] === row[key]));
      if (duplicate) {
        if (ignore) continue;
        return { status: 409, body: { code: "23505", message: "duplicate" } };
      }
      db[table].push(row);
      inserted.push(row);
    }
    return { status: 201, body: inserted };
  }

  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const method = String(init?.method ?? "GET");
    const table = url.pathname.replace("/rest/v1/", "");
    const query = Object.fromEntries(url.searchParams.entries());
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    log.push({ method, table, query, body, authorization: headers.Authorization ?? null, apikey: headers.apikey ?? null });
    if (control.gate) await control.gate;
    if (control.offline) throw new TypeError("Failed to fetch");
    if (control.stallBody) {
      control.stallBody = false;
      return { ok: true, status: 200, text: () => new Promise<string>(() => undefined), json: () => new Promise(() => undefined) } as unknown as Response;
    }
    if (control.failAll) return json(control.failAll, { code: "PGRST000", message: "down" });
    if (control.poison.size && table === "diary_entries" && (method === "POST" || method === "PATCH") && control.poison.has(body?.client_entry_id)) {
      return json(500, { code: "XX000", message: "row-specific failure" });
    }
    const failure = control.failNext.shift();
    if (failure) return json(failure, { code: "PGRST000", message: "boom" });

    const token = (headers.Authorization ?? "").replace("Bearer ", "");
    if (!token.startsWith("token-")) return json(401, { code: "PGRST301", message: "JWT expired" });
    const uid = token.slice("token-".length);
    const prefer = headers.Prefer ?? "";

    let status = 200;
    let payload: unknown = [];
    if (method === "POST") {
      const result = insertRows(table, Array.isArray(body) ? body : [body], uid, prefer.includes("ignore-duplicates"));
      status = result.status;
      payload = result.body;
    } else if (method === "PATCH") {
      const owned = db[table].filter((row) => row[ownerColumn(table)] === uid && matches(row, query));
      for (const row of owned) {
        if (table === "diary_entries") {
          // 202611150004: immutable snapshot / provenance trigger.
          for (const column of IMMUTABLE) {
            if (column in body && JSON.stringify(body[column]) !== JSON.stringify(row[column])) {
              return json(403, { code: "42501", message: "immutable snapshot/provenance columns cannot be modified" });
            }
          }
        }
        Object.assign(row, normalise(table, body)); // NOTE: no updated_at trigger, like the real schema
      }
      payload = owned;
    } else {
      let rows = db[table].filter((row) => row[ownerColumn(table)] === uid && matches(row, query));
      if (query.order) {
        const columns = query.order.split(",").map((part) => part.split(".")[0]);
        rows = [...rows].sort((a, b) => {
          for (const column of columns) {
            const order = TIME_COLUMNS.has(column) ? Date.parse(a[column]) - Date.parse(b[column]) : a[column] < b[column] ? -1 : a[column] > b[column] ? 1 : 0;
            if (order) return order;
          }
          return 0;
        });
      }
      if (query.limit) rows = rows.slice(0, Number(query.limit));
      payload = rows;
    }
    if (control.dropResponseFor === table && method !== "GET") {
      control.dropResponseFor = null;
      throw new TypeError("Failed to fetch");
    }
    return json(status, payload);
  };

  return {
    db,
    log,
    control,
    fetch: fetchImpl as unknown as typeof fetch,
    uuid,
    calls: (method: string, table: string) => log.filter((entry) => entry.method === method && entry.table === table),
    /** Seed an entry straight into the "server" (as another client would have). */
    seedEntry(owner: string, dayId: string, id: string, updatedAt: string, over: Row = {}): Row {
      const row = normalise("diary_entries", {
        id: uuid(), owner_id: owner, diary_day_id: dayId, client_entry_id: id, food_ref_type: "catalogue", food_ref_id: null,
        food_name: "Seeded", food_qualifier: null, food_source: "usda", fdc_id: null, catalogue_version: null,
        per_100g_snapshot: { energy: 10 }, servings_snapshot: null, grams: 50, meal: "snacks",
        added_at: updatedAt, updated_at: updatedAt, created_at: updatedAt, edit_version: 1, deleted_at: null, ...over,
      });
      db.diary_entries.push(row);
      return row;
    },
    seedDay(owner: string, date: string): Row {
      const row = normalise("diary_days", { id: uuid(), owner_id: owner, local_date: date, timezone: "UTC", completed_at: null, created_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-01T00:00:00.000Z" });
      db.diary_days.push(row);
      return row;
    },
  };
}
type Fake = ReturnType<typeof createFakeSupabase>;

function entry(id: string, over: Partial<SyncEntry> = {}): SyncEntry {
  return {
    clientEntryId: id,
    date: "2026-12-01",
    refType: "catalogue",
    customFoodClientId: null,
    name: "Spinach",
    qualifier: null,
    source: "usda",
    fdcId: 168462,
    catalogueVersion: "v1",
    per100gSnapshot: { energy: 23, iron: 2.71, vitaminB12: 0, folateDfe: null },
    servingsSnapshot: packServingsSnapshot("spinach-raw"),
    grams: 100,
    meal: "lunch",
    addedAt: "2026-12-01T12:00:00.000Z",
    updatedAt: "2026-12-01T12:00:00.000Z",
    editVersion: 1,
    deletedAt: null,
    ...over,
  };
}

function customFood(id: string, over: Partial<SyncCustomFood> = {}): SyncCustomFood {
  return {
    clientId: id,
    name: "Chickpea salad",
    servingGrams: 150,
    servingLabel: "1 bowl",
    perServing: { energy: 320, protein: 14, iron: 0, vitaminB12: null },
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    editVersion: 1,
    deletedAt: null,
    extra: { carbohydrates: 40, brand: "Home" },
    ...over,
  };
}

interface DeviceOptions {
  owner?: string;
  store?: KeyValueStore;
  guestStore?: KeyValueStore;
  clock?: { t: number };
  pageSize?: number;
  overlapMs?: number;
  timeoutMs?: number;
  maxAttempts?: number;
  maxPages?: number;
  getCredentials?: Parameters<typeof createSyncClient>[0]["getCredentials"];
  applyRemote?: (batch: RemoteBatch) => void | Promise<void>;
}

let holderCounter = 0; // unique lease holder per lock instance, like the random token in production

function device(server: Fake, options: DeviceOptions = {}) {
  const owner = options.owner ?? OWNER;
  const store = options.store ?? createMemoryStore();
  const guestStore = options.guestStore ?? createMemoryStore();
  const clock = options.clock ?? { t: T0 };
  const now = () => clock.t;
  const getCredentials = options.getCredentials ?? (vi.fn(async () => ({ userId: owner, accessToken: `token-${owner}` })) as never);
  const local = new Map<string, SyncEntry>();
  const localFoods = new Map<string, SyncCustomFood>();
  const applied: RemoteBatch[] = [];
  const engine = createSyncEngine({
    ownerId: owner,
    client: createSyncClient({ baseUrl: BASE_URL, anonKey: "anon-test-key", ownerId: owner, getCredentials, fetchImpl: server.fetch, timeoutMs: options.timeoutMs }),
    outbox: createOutbox({ ownerId: owner, store, now, random: () => 0.5 }),
    state: createSyncStateStore(owner, store),
    lock: createLeaseLock(store, { now, sleep: async () => undefined, token: () => `holder-${(holderCounter += 1)}` }),
    getCredentials,
    guestStore,
    now,
    newId: () => "guest-marker-1",
    timezone: () => "UTC",
    pageSize: options.pageSize,
    overlapMs: options.overlapMs ?? 0,
    maxAttempts: options.maxAttempts,
    maxPages: options.maxPages,
    applyRemote: async (batch) => {
      if (options.applyRemote) await options.applyRemote(batch);
      applied.push(batch);
      const merged = mergeEntries([...local.values()], batch.entries);
      for (const row of merged.toApply) local.set(row.clientEntryId, row);
      for (const food of batch.customFoods) {
        const current = localFoods.get(food.clientId);
        localFoods.set(food.clientId, current ? mergeCustomFood(current, food).value : food);
      }
    },
  });
  return { engine, store, guestStore, clock, local, localFoods, applied, getCredentials, owner };
}

const ok = (result: Awaited<ReturnType<SyncEngine["syncNow"]>>) => {
  expect(result.error).toBeNull();
  return result;
};

/* ================================================================== push */

describe("push: insert, idempotency, edits, tombstones", () => {
  it("pushes a new entry once, creates its diary_day, keeps unknown nutrients null, and sends credentials only as headers", async () => {
    const server = createFakeSupabase();
    const d = device(server);
    d.engine.enqueueEntry(entry("e1"));
    const result = ok(await d.engine.syncNow("manual"));
    expect(result.pushed).toBe(1);

    expect(server.db.diary_days).toHaveLength(1);
    expect(server.db.diary_days[0]).toMatchObject({ owner_id: OWNER, local_date: "2026-12-01", timezone: "UTC" });
    expect(server.db.diary_entries).toHaveLength(1);
    const row = server.db.diary_entries[0];
    expect(row.diary_day_id).toBe(server.db.diary_days[0].id);
    expect(row.per_100g_snapshot).toEqual({ energy: 23, iron: 2.71, vitaminB12: 0, folateDfe: null }); // null != 0
    expect(unpackFoodId(row.servings_snapshot)).toBe("spinach-raw");

    // every request is owner scoped and authenticated with the injected token
    for (const call of server.log) {
      expect(call.authorization).toBe(`Bearer token-${OWNER}`);
      expect(call.apikey).toBe("anon-test-key");
      if (call.method === "GET") expect(call.query.owner_id).toBe(`eq.${OWNER}`);
      expect(JSON.stringify(call.query)).not.toContain("token-");
    }
    expect(server.log.some((call) => call.method === "DELETE")).toBe(false);
    expect(d.engine.getStatus()).toMatchObject({ phase: "idle", pending: 0, blocked: 0 });
    expect(d.engine.getStatus().lastSyncedAt).toBe(T0);
  });

  it("is idempotent when the first reply is lost: one row, op stays queued, then clears", async () => {
    const server = createFakeSupabase();
    const d = device(server);
    d.engine.enqueueEntry(entry("e1"));
    server.control.dropResponseFor = "diary_days"; // the day insert happens, its reply is lost
    const first = await d.engine.syncNow("manual");
    expect(first.error?.kind).toBe("network");
    expect(d.engine.getStatus()).toMatchObject({ phase: "offline", pending: 1 });
    expect(d.engine.getStatus().lastSyncedAt).toBeNull(); // not "synced" until a round trip succeeded

    server.control.dropResponseFor = "diary_entries"; // the entry insert happens, its reply is lost too
    const second = await d.engine.syncNow("manual");
    expect(second.error?.kind).toBe("network");
    expect(server.db.diary_entries).toHaveLength(1);
    expect(d.engine.getStatus().pending).toBe(1);

    ok(await d.engine.syncNow("manual")); // replay: insert ignored, same version => done
    expect(server.db.diary_entries).toHaveLength(1);
    expect(server.db.diary_days).toHaveLength(1);
    expect(d.engine.getStatus()).toMatchObject({ phase: "idle", pending: 0 });
  });

  it("an edit PATCHes only the columns the immutable-snapshot trigger allows and bumps edit_version", async () => {
    const server = createFakeSupabase();
    const d = device(server);
    const v1 = entry("e1");
    d.engine.enqueueEntry(v1);
    ok(await d.engine.syncNow("manual"));

    d.clock.t += 60_000;
    d.engine.enqueueEntry(editEntry(v1, { grams: 175, meal: "dinner" }, d.clock.t));
    ok(await d.engine.syncNow("manual"));

    const patches = server.calls("PATCH", "diary_entries");
    expect(patches).toHaveLength(1);
    expect(Object.keys(patches[0].body).sort()).toEqual([...MUTABLE_PATCH_KEYS].sort());
    expect(patches[0].query.diary_day_id).toMatch(/^eq\./);
    // S-02-R4: ONE conditional write: only if the row is still at the version the edit was made on (v1 -> v2).
    expect(patches[0].query.edit_version).toBe("eq.1");
    expect(patches[0].query.or).toBeUndefined();
    expect(server.db.diary_entries[0]).toMatchObject({ grams: 175, meal: "dinner", edit_version: 2, food_name: "Spinach" });
    expect(server.db.diary_entries).toHaveLength(1);
  });

  it("the double really enforces the immutable snapshot trigger (so the PATCH shape above is meaningful)", async () => {
    const server = createFakeSupabase();
    const d = device(server);
    d.engine.enqueueEntry(entry("e1"));
    ok(await d.engine.syncNow("manual"));
    const raw = await server.fetch(`${BASE_URL}/rest/v1/diary_entries?client_entry_id=eq.e1`, {
      method: "PATCH",
      headers: { Authorization: `Bearer token-${OWNER}`, apikey: "k" },
      body: JSON.stringify({ food_name: "Changed" }),
    });
    expect(raw.status).toBe(403);
  });

  it("soft delete pushes a tombstone (never a hard delete) and a restore outranks it", async () => {
    const server = createFakeSupabase();
    const d = device(server);
    const v1 = entry("e1");
    d.engine.enqueueEntry(v1);
    ok(await d.engine.syncNow("manual"));

    d.clock.t += 1000;
    const deleted = softDeleteEntry(v1, d.clock.t);
    d.engine.enqueueEntry(deleted);
    ok(await d.engine.syncNow("manual"));
    expect(server.db.diary_entries).toHaveLength(1);
    expect(server.db.diary_entries[0]).toMatchObject({ edit_version: 2 });
    expect(server.db.diary_entries[0].deleted_at).not.toBeNull();
    expect(server.log.some((call) => call.method === "DELETE")).toBe(false);

    d.clock.t += 1000;
    d.engine.enqueueEntry(restoreEntry(deleted, d.clock.t));
    ok(await d.engine.syncNow("manual"));
    expect(server.db.diary_entries[0]).toMatchObject({ edit_version: 3, deleted_at: null });
  });

  it("a delete queued before the create ever reached the server still lands as a retained tombstone", async () => {
    const server = createFakeSupabase();
    const d = device(server);
    const v1 = entry("e1");
    d.engine.enqueueEntry(v1);
    d.engine.enqueueEntry(softDeleteEntry(v1, T0)); // coalesces onto the same key
    expect(d.engine.getStatus().pending).toBe(1);
    ok(await d.engine.syncNow("manual"));
    expect(server.db.diary_entries).toHaveLength(1);
    expect(server.db.diary_entries[0].deleted_at).not.toBeNull();
  });

  it("custom food: pushes before an entry that references it, maps its uuid, and keeps schema-less extras local", async () => {
    const server = createFakeSupabase();
    const d = device(server);
    // enqueued in the "wrong" order on purpose
    d.engine.enqueueEntry(entry("e1", { refType: "custom", customFoodClientId: "cf1", name: "Chickpea salad", source: "label" }));
    d.engine.enqueueCustomFood(customFood("cf1"));
    ok(await d.engine.syncNow("manual"));

    expect(server.db.custom_foods).toHaveLength(1);
    const food = server.db.custom_foods[0];
    expect(food).toMatchObject({ client_entry_id: "cf1", owner_id: OWNER, energy: 320, iron: 0, vitamin_b12: null, folate_dfe: null });
    expect(JSON.stringify(food)).not.toContain("carbohydrates"); // no column => never sent
    expect(server.db.diary_entries[0]).toMatchObject({ food_ref_type: "custom", food_ref_id: food.id });
    expect(server.calls("POST", "custom_foods")).toHaveLength(1);
  });

  it("an entry whose custom food is neither remote nor queued stays queued as a retryable dependency (nothing dropped)", async () => {
    const server = createFakeSupabase();
    const d = device(server);
    d.engine.enqueueEntry(entry("e1", { refType: "custom", customFoodClientId: "missing" }));
    const result = await d.engine.syncNow("manual");
    expect(result.error?.kind).toBe("dependency");
    expect(d.engine.getStatus()).toMatchObject({ pending: 1, blocked: 0, phase: "error" });
    expect(server.db.diary_entries).toHaveLength(0);
  });
});

/* ================================================================== conflicts */

describe("conflicts: higher edit_version; at the same version the server's row wins (no client clock)", () => {
  // R6-SYNC contract change (was: "same version: later updated_at wins", "a tombstone beats a live row on a tie", and a
  // content-based tie-break): updated_at is a client clock and decides nothing. In mergeEntry `remote` is the server's row.
  it("compareVersions / mergeEntry rules", () => {
    const base = entry("x");
    expect(mergeEntry(base, { ...base, editVersion: 3, grams: 300 }).source).toBe("remote");
    expect(mergeEntry({ ...base, editVersion: 3, grams: 300 }, base).source).toBe("local");
    // same version, different content: the server's row wins whatever the stamps say, and the local copy is handed back
    const early = { ...base, editVersion: 2, grams: 150, updatedAt: "2026-12-02T10:00:00.000Z" };
    const late = { ...base, editVersion: 2, grams: 200, updatedAt: "2026-12-02T10:05:00.000Z" };
    expect(mergeEntry(early, late).value.grams).toBe(200); // late is the server's
    expect(mergeEntry(late, early).value.grams).toBe(150); // early is the server's
    expect(mergeEntry(late, early).overridden).toMatchObject({ loser: { grams: 200 }, winner: { grams: 150 } });
    // same version: a tombstone is not preferred either (the server's row is)
    const live = { ...base, editVersion: 2, updatedAt: late.updatedAt };
    const tomb = { ...live, deletedAt: late.updatedAt };
    expect(mergeEntry(live, tomb).value.deletedAt).not.toBeNull();
    expect(mergeEntry(tomb, live).value.deletedAt).toBeNull();
    expect(compareVersions(tomb, live)).toBe(0);
    expect(compareVersions({ ...live, editVersion: 3 }, { ...tomb, updatedAt: "2099-01-01T00:00:00.000Z" })).toBeGreaterThan(0);
    // identical content: no churn
    expect(mergeEntry(base, { ...base, updatedAt: "2027-01-01T00:00:00.000Z" }).source).toBe("same");
  });

  it("is deterministic: both devices converge on the server's copy when the version ties", () => {
    const a = { ...entry("x"), editVersion: 2, grams: 120, updatedAt: "2026-12-02T10:00:00.000Z" };
    const b = { ...a, grams: 180 };
    expect(mergeEntry(a, b).value.grams).toBe(180);
    expect(mergeEntry(b, a).value.grams).toBe(120);
  });

  it("reports (never silently drops) a live row that lost to a tombstone", () => {
    const live = { ...entry("x"), editVersion: 2, grams: 200, updatedAt: "2026-12-02T10:00:00.000Z" };
    const tomb = softDeleteEntry({ ...live, editVersion: 2 }, Date.parse("2026-12-02T11:00:00.000Z"));
    const result = mergeEntries([live], [tomb]);
    expect(result.merged[0].deletedAt).not.toBeNull();
    expect(result.overridden).toHaveLength(1);
    expect(result.overridden[0]).toMatchObject({ material: true });
    expect(result.overridden[0].loser.grams).toBe(200);
  });

  it("custom food merge takes remote columns but keeps local-only extras", () => {
    const local = customFood("cf1", { editVersion: 1 });
    const remote = customFood("cf1", { editVersion: 2, name: "Chickpea salad v2", extra: undefined });
    const merged = mergeCustomFood(local, remote);
    expect(merged.source).toBe("remote");
    expect(merged.value.name).toBe("Chickpea salad v2");
    expect(merged.value.extra).toEqual({ carbohydrates: 40, brand: "Home" });
  });

  it("a stale offline edit does NOT overwrite a newer remote row; the remote row is delivered instead", async () => {
    const server = createFakeSupabase();
    const phone = device(server);
    const web = device(server);
    const v1 = entry("e1");
    phone.engine.enqueueEntry(v1);
    ok(await phone.engine.syncNow("manual"));
    ok(await web.engine.syncNow("manual"));
    expect(web.local.get("e1")?.editVersion).toBe(1);

    // web edits twice (v3), phone edited once offline (v2)
    web.clock.t += 60_000;
    const v2web = editEntry(v1, { grams: 250 }, web.clock.t);
    const v3web = editEntry(v2web, { grams: 300 }, web.clock.t + 1);
    web.engine.enqueueEntry(v3web);
    ok(await web.engine.syncNow("manual"));

    phone.clock.t += 120_000;
    phone.engine.enqueueEntry(editEntry(v1, { grams: 150 }, phone.clock.t));
    const result = ok(await phone.engine.syncNow("manual"));
    expect(result.superseded).toBe(1);
    expect(server.db.diary_entries[0]).toMatchObject({ grams: 300, edit_version: 3 }); // not overwritten
    expect(phone.local.get("e1")).toMatchObject({ grams: 300, editVersion: 3 }); // adopted
    expect(phone.engine.getStatus().pending).toBe(0);
  });

  // R6-SYNC contract change (was: "the later updated_at wins, the earlier one yields", re-sent as v3 with grams 222): b's clock being
  // 10 minutes ahead no longer matters. a's v2 reached the server first and stays; b's v2 is kept as a copy.
  it("same edit_version on two devices: the server's row stays whatever the clocks say, the other change is kept as a copy", async () => {
    const server = createFakeSupabase();
    const a = device(server, { clock: { t: T0 } });
    const b = device(server, { clock: { t: T0 + 600_000 } }); // b's clock is 10 min later
    const v1 = entry("e1");
    a.engine.enqueueEntry(v1);
    ok(await a.engine.syncNow("manual"));

    a.engine.enqueueEntry(editEntry(v1, { grams: 111 }, a.clock.t));
    b.engine.enqueueEntry(editEntry(v1, { grams: 222 }, b.clock.t));
    ok(await a.engine.syncNow("manual")); // a first: v2
    expect(server.db.diary_entries[0].grams).toBe(111);
    const result = ok(await b.engine.syncNow("manual")); // b: v2 from the same base, a conflict: the server's v2 stays
    expect(server.db.diary_entries[0]).toMatchObject({ grams: 111, edit_version: 2 });
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0]).toMatchObject({ kind: "entry", material: true, local: { grams: 222 }, remote: { grams: 111 } });
    expect(b.local.get("e1")?.grams).toBe(111);
  });

  it("a remote tombstone applies locally and a stale live edit cannot resurrect it; the row stays on the server", async () => {
    const server = createFakeSupabase();
    const phone = device(server);
    const web = device(server);
    const v1 = entry("e1");
    phone.engine.enqueueEntry(v1);
    ok(await phone.engine.syncNow("manual"));
    ok(await web.engine.syncNow("manual"));

    web.clock.t += 1000;
    const tomb = softDeleteEntry(editEntry(v1, { grams: 130 }, web.clock.t), web.clock.t + 1);
    web.engine.enqueueEntry(tomb); // v3 tombstone
    ok(await web.engine.syncNow("manual"));

    phone.engine.enqueueEntry(editEntry(v1, { grams: 140 }, phone.clock.t + 5_000)); // stale v2
    ok(await phone.engine.syncNow("manual"));
    expect(server.db.diary_entries).toHaveLength(1);
    expect(server.db.diary_entries[0].deleted_at).not.toBeNull();
    expect(phone.local.get("e1")?.deletedAt).not.toBeNull();
  });

  it("an entry that would have to change its day is refused as a permanent, parked error, not silently re-homed", async () => {
    const server = createFakeSupabase();
    const d = device(server);
    d.engine.enqueueEntry(entry("e1", { date: "2026-12-01" }));
    ok(await d.engine.syncNow("manual"));
    d.engine.enqueueEntry(entry("e1", { date: "2026-12-02", editVersion: 2, updatedAt: "2026-12-02T08:00:00.000Z" }));
    const result = await d.engine.syncNow("manual");
    expect(result.blocked).toBe(1);
    expect(d.engine.getStatus()).toMatchObject({ blocked: 1, phase: "error" });
    expect(server.db.diary_entries[0]).toMatchObject({ edit_version: 1 });
    expect(d.engine.retryBlocked()).toBe(1);
  });
});

/* ================================================================== pull */

describe("pull: updated_at cursor, tie and paging safety", () => {
  function seededServer(count: number, updatedAt = "2026-12-03T09:00:00.000Z") {
    const server = createFakeSupabase();
    const day = server.seedDay(OWNER, "2026-12-01");
    const rows = Array.from({ length: count }, (_, i) => server.seedEntry(OWNER, day.id, `s${i + 1}`, updatedAt));
    return { server, day, rows };
  }

  it("pages through rows that ALL share one updated_at without losing or repeating any, and encodes the cursor", async () => {
    const { server } = seededServer(5);
    const d = device(server, { pageSize: 2 });
    const result = ok(await d.engine.fullPull());
    expect(result.pulled.entries).toBe(5);
    expect([...d.local.keys()].sort()).toEqual(["s1", "s2", "s3", "s4", "s5"]);
    const pages = server.calls("GET", "diary_entries");
    expect(pages).toHaveLength(3); // 2 + 2 + 1
    expect(pages[0].query.or).toBeUndefined();
    expect(pages[1].query.or).toMatch(/updated_at\.gt\..*and\(updated_at\.eq\..*id\.gt\./);
    expect(pages[0].query.order).toBe("updated_at.asc,id.asc");
    const cursor = JSON.parse(d.store.getItem(`mike:sync:state:v1:${OWNER}`)!).cursors.diary_entries;
    expect(cursor.updatedAt).toBe("2026-12-03T09:00:00.000000+00:00"); // raw server precision kept
    expect(pages[1].query.or).toContain("+00:00"); // survived URL encoding (a raw "+" would have thrown in the double)
  });

  it("inclusive tie: a late row with the SAME updated_at as the cursor is still found", async () => {
    const { server, day } = seededServer(3);
    const d = device(server, { pageSize: 2, overlapMs: 0 });
    ok(await d.engine.syncNow("manual"));
    expect(d.local.size).toBe(3);
    server.seedEntry(OWNER, day.id, "late", "2026-12-03T09:00:00.000Z"); // same stamp, arrives after the cursor moved
    ok(await d.engine.syncNow("manual"));
    expect(d.local.has("late")).toBe(true);
  });

  it("overlap window re-reads recent rows idempotently (cursor never regresses, no duplicate local rows)", async () => {
    const { server, day } = seededServer(2);
    const d = device(server, { overlapMs: 120_000 });
    ok(await d.engine.syncNow("manual"));
    const before = JSON.parse(d.store.getItem(`mike:sync:state:v1:${OWNER}`)!).cursors.diary_entries;
    // a row written by a device whose clock is 1 minute behind
    server.seedEntry(OWNER, day.id, "skewed", "2026-12-03T08:59:00.000Z");
    ok(await d.engine.syncNow("manual"));
    expect(d.local.has("skewed")).toBe(true);
    expect(d.local.size).toBe(3);
    const after = JSON.parse(d.store.getItem(`mike:sync:state:v1:${OWNER}`)!).cursors.diary_entries;
    expect(after).toEqual(before);
    const from = server.calls("GET", "diary_entries").at(-1)!.query.updated_at;
    expect(from).toBe("gte.2026-12-03T08:58:00.000Z");
  });

  it("does not advance the cursor when applying the page fails, and redelivers it next time", async () => {
    const { server } = seededServer(3);
    let fail = true;
    const d = device(server, {
      applyRemote: () => {
        if (fail) throw new Error("disk full");
      },
    });
    const first = await d.engine.syncNow("manual");
    expect(first.error?.kind).toBe("apply");
    expect(d.store.getItem(`mike:sync:state:v1:${OWNER}`) ?? "").not.toContain("diary_entries");
    expect(d.engine.getStatus().lastSyncedAt).toBeNull();
    fail = false;
    ok(await d.engine.syncNow("manual"));
    expect(d.local.size).toBe(3);
  });

  it("holds the cursor (does not skip) an entry whose day cannot be placed", async () => {
    const server = createFakeSupabase();
    server.seedEntry(OWNER, "99999999-9999-4999-8999-999999999999", "orphan", "2026-12-03T09:00:00.000Z");
    const d = device(server);
    const result = await d.engine.syncNow("manual");
    expect(result.error?.kind).toBe("dependency");
    expect(d.local.size).toBe(0);
  });

  it("round-trips an entry to another device: unknown nutrient stays null, 0 stays 0, local foodId and custom link recovered", async () => {
    const server = createFakeSupabase();
    const phone = device(server);
    const web = device(server);
    phone.engine.enqueueCustomFood(customFood("cf1"));
    phone.engine.enqueueEntry(entry("e1", { refType: "custom", customFoodClientId: "cf1", source: "label", servingsSnapshot: packServingsSnapshot("custom:cf1") }));
    phone.engine.enqueueEntry(entry("e2"));
    ok(await phone.engine.syncNow("manual"));
    ok(await web.engine.syncNow("manual"));

    const e2 = web.local.get("e2")!;
    expect(e2.per100gSnapshot.folateDfe).toBeNull();
    expect(e2.per100gSnapshot.vitaminB12).toBe(0);
    expect(e2.date).toBe("2026-12-01");
    expect(unpackFoodId(e2.servingsSnapshot)).toBe("spinach-raw");
    expect(web.local.get("e1")).toMatchObject({ refType: "custom", customFoodClientId: "cf1" });
    const food = web.localFoods.get("cf1")!;
    expect(food.perServing).toMatchObject({ energy: 320, iron: 0, vitaminB12: null });
    expect(food.extra).toBeUndefined(); // documented schema limit
  });

  it("pulls diary_days (completion) and merges by updated_at", async () => {
    const server = createFakeSupabase();
    const phone = device(server);
    const web = device(server);
    phone.engine.enqueueDay({ date: "2026-12-01", timezone: "UTC", completedAt: "2026-12-01T21:00:00.000Z", updatedAt: "2026-12-01T21:00:00.000Z" });
    ok(await phone.engine.syncNow("manual"));
    expect(server.db.diary_days[0].completed_at).not.toBeNull();
    ok(await web.engine.syncNow("manual"));
    expect(web.applied.flatMap((batch) => batch.days)).toEqual([expect.objectContaining({ date: "2026-12-01", completedAt: expect.any(String) })]);
  });

  it("keysetFilter / casFilter are the documented shapes", () => {
    expect(keysetFilter({ updatedAt: "2026-01-01T00:00:00.000000+00:00", id: "abc" })).toBe(
      "(updated_at.gt.2026-01-01T00:00:00.000000+00:00,and(updated_at.eq.2026-01-01T00:00:00.000000+00:00,id.gt.abc))",
    );
    expect(casFilter(3, "T")).toBe("(edit_version.lt.3,and(edit_version.eq.3,updated_at.lt.T))");
  });
});

/* ================================================================== first sign-in */

describe("first sign-in: union + one guest_migrations row", () => {
  async function accountWithTwoEntries(server: Fake) {
    const other = device(server);
    other.engine.enqueueEntry(entry("a1", { name: "Account oats", date: "2026-11-30" }));
    other.engine.enqueueEntry(entry("a2", { name: "Account soup", date: "2026-12-01" }));
    other.engine.enqueueEntry(entry("shared", { grams: 100, date: "2026-12-01" }));
    ok(await other.engine.syncNow("manual"));
    return other;
  }

  it("unions local and account diaries, loses nothing, and records exactly one completed migration row", async () => {
    const server = createFakeSupabase();
    await accountWithTwoEntries(server);
    const guest = device(server);
    const localEntries = [
      entry("l1", { name: "Guest toast" }),
      entry("l2", { name: "Guest tea", date: "2026-12-02" }),
      entry("l3", { refType: "custom", customFoodClientId: "cf1", source: "label", name: "Chickpea salad" }),
      entry("shared", { grams: 150, editVersion: 2, updatedAt: "2026-12-01T13:00:00.000Z" }),
    ];
    for (const row of localEntries) guest.local.set(row.clientEntryId, row);

    const result = await guest.engine.firstSignIn({ localEntries, localCustomFoods: [customFood("cf1")] });
    expect(result.status).toBe("synced");
    expect(result.run?.error).toBeNull();

    expect(result.union!.entries.map((row) => row.clientEntryId).sort()).toEqual(["a1", "a2", "l1", "l2", "l3", "shared"]);
    expect(result.union!.localOnly.map((row) => row.clientEntryId).sort()).toEqual(["l1", "l2", "l3"]);
    expect(result.union!.remoteOnly.map((row) => row.clientEntryId).sort()).toEqual(["a1", "a2"]);
    expect(result.union!.both).toBe(1);

    // the account now holds the union, with the newer shared edit
    const remoteIds = server.db.diary_entries.map((row) => row.client_entry_id).sort();
    expect(remoteIds).toEqual(["a1", "a2", "l1", "l2", "l3", "shared"]);
    expect(server.db.diary_entries.find((row) => row.client_entry_id === "shared")).toMatchObject({ grams: 150, edit_version: 2 });
    // and the guest device received the account rows through applyRemote
    expect([...guest.local.keys()].sort()).toEqual(["a1", "a2", "l1", "l2", "l3", "shared"]);

    expect(server.db.guest_migrations).toHaveLength(1);
    expect(server.db.guest_migrations[0]).toMatchObject({
      user_id: OWNER, client_migration_id: "guest-marker-1", status: "completed",
      imported_counts: { entries: 4, custom_foods: 1, days: 0 },
    });
    expect(server.db.guest_migrations[0].completed_at).not.toBeNull();
    expect(guest.engine.getStatus().migration).toBe("completed");
  });

  it("is safe to repeat: no second migration row, no duplicate entries", async () => {
    const server = createFakeSupabase();
    const guest = device(server);
    const localEntries = [entry("l1")];
    const first = await guest.engine.firstSignIn({ localEntries, localCustomFoods: [] });
    expect(first.status).toBe("synced");
    const requestsBefore = server.log.length;
    const second = await guest.engine.firstSignIn({ localEntries, localCustomFoods: [] });
    expect(second.status).toBe("already-migrated");
    expect(server.log.length).toBe(requestsBefore);
    expect(server.db.guest_migrations).toHaveLength(1);
    expect(server.db.diary_entries).toHaveLength(1);
  });

  it("an interrupted migration stays pending with everything queued, then completes later without a second row", async () => {
    const server = createFakeSupabase();
    const guest = device(server);
    const localEntries = [entry("l1"), entry("l2")];
    server.control.offline = true;
    const first = await guest.engine.firstSignIn({ localEntries, localCustomFoods: [] });
    expect(first.status).toBe("pending");
    expect(first.union).toBeNull();
    expect(guest.engine.getStatus()).toMatchObject({ migration: "pending", pending: 2, phase: "offline" });

    server.control.offline = false;
    ok(await guest.engine.syncNow("manual"));
    expect(guest.engine.getStatus().migration).toBe("completed");
    expect(server.db.guest_migrations).toHaveLength(1);
    expect(server.db.guest_migrations[0].status).toBe("completed");
    expect(server.db.diary_entries).toHaveLength(2);
  });

  it("a diary already claimed by one account is never unioned into another account", async () => {
    const server = createFakeSupabase();
    const guestStore = createMemoryStore();
    const a = device(server, { guestStore });
    await a.engine.firstSignIn({ localEntries: [entry("l1")], localCustomFoods: [] });
    const before = server.log.length;
    const b = device(server, { owner: OTHER, guestStore });
    const result = await b.engine.firstSignIn({ localEntries: [entry("l1")], localCustomFoods: [] });
    expect(result).toMatchObject({ status: "skipped", reason: "claimed-by-other-account" });
    expect(server.log.length).toBe(before);
    expect(server.db.diary_entries.every((row) => row.owner_id === OWNER)).toBe(true);
  });

  it("unionDiaries never collapses two different ids that describe the same meal", () => {
    const union = unionDiaries([entry("local-1")], [entry("remote-1")]);
    expect(union.entries).toHaveLength(2);
  });
});

/* ================================================================== signed-in only */

describe("signed-in only, owner scoped, credentials injected", () => {
  it("never reaches the network for a guest, an on-device account, or another user's session", async () => {
    const server = createFakeSupabase();
    expect(isRemoteIdentity({ userId: "acct-abc", accessToken: "local-acct-abc" })).toBe(false);
    expect(() => device(server, { owner: "acct-abc123" })).toThrow(SyncError);

    const guest = device(server, { getCredentials: vi.fn(async () => null) as never });
    guest.engine.enqueueEntry(entry("e1"));
    const r1 = await guest.engine.syncNow("manual");
    expect(r1.skipped).toBe("signed-out");
    expect(guest.engine.getStatus()).toMatchObject({ phase: "signed-out", pending: 1 });

    const local = device(server, { getCredentials: vi.fn(async () => ({ userId: OWNER, accessToken: "local-session" })) as never });
    local.engine.enqueueEntry(entry("e2"));
    expect((await local.engine.syncNow("manual")).skipped).toBe("signed-out");

    const swapped = device(server, { getCredentials: vi.fn(async () => ({ userId: OTHER, accessToken: `token-${OTHER}` })) as never });
    swapped.engine.enqueueEntry(entry("e3"));
    const r3 = await swapped.engine.syncNow("manual");
    expect(r3.error?.kind).toBe("owner-mismatch");
    expect(swapped.engine.getStatus().phase).toBe("error");

    expect(server.log).toHaveLength(0);
    expect(server.db.diary_entries).toHaveLength(0);
  });

  it("an expired token refreshes once through the injected provider and the op still lands", async () => {
    const server = createFakeSupabase();
    const provider = vi.fn(async (opts?: { forceRefresh?: boolean }) => ({
      userId: OWNER,
      accessToken: opts?.forceRefresh ? `token-${OWNER}` : "expired-jwt",
    }));
    const d = device(server, { getCredentials: provider as never });
    d.engine.enqueueEntry(entry("e1"));
    ok(await d.engine.syncNow("manual"));
    expect(provider).toHaveBeenCalledWith({ forceRefresh: true });
    expect(server.db.diary_entries).toHaveLength(1);
  });

  it("a session that stays expired stops the run, keeps the food queued and reports an auth error", async () => {
    const server = createFakeSupabase();
    const d = device(server, { getCredentials: vi.fn(async () => ({ userId: OWNER, accessToken: "expired-jwt" })) as never });
    d.engine.enqueueEntry(entry("e1"));
    const result = await d.engine.syncNow("manual");
    expect(result.error?.kind).toBe("auth");
    expect(d.engine.getStatus()).toMatchObject({ pending: 1, blocked: 0, phase: "error" });
    expect(JSON.stringify(d.engine.getStatus())).not.toContain("expired-jwt");
  });

  it("RLS-style rejection (403) parks the op as blocked instead of dropping it", async () => {
    const server = createFakeSupabase();
    server.control.failNext = [];
    const d = device(server);
    d.engine.enqueueEntry(entry("e1"));
    ok(await d.engine.syncNow("manual"));
    // a 403 on the next write
    const patchBody = editEntry(entry("e1"), { grams: 10 }, T0 + 1);
    d.engine.enqueueEntry(patchBody);
    server.control.failNext = [403];
    const result = await d.engine.syncNow("manual");
    expect(result.blocked).toBe(1);
    expect(d.engine.getStatus()).toMatchObject({ blocked: 1, phase: "error" });
    expect(d.engine.retryBlocked()).toBe(1);
    ok(await d.engine.syncNow("manual"));
    expect(d.engine.getStatus()).toMatchObject({ blocked: 0, pending: 0, phase: "idle" });
  });
});

/* ================================================================== concurrency */

describe("single writer", () => {
  it("two tabs sharing storage never push the same op twice, and the loser reports 'locked'", async () => {
    const server = createFakeSupabase();
    const store = createMemoryStore();
    const guestStore = createMemoryStore();
    const tabA = device(server, { store, guestStore });
    const tabB = device(server, { store, guestStore });
    tabA.engine.enqueueEntry(entry("e1"));
    tabA.engine.enqueueEntry(entry("e2"));

    let release!: () => void;
    server.control.gate = new Promise<void>((resolve) => (release = resolve));
    const runA = tabA.engine.syncNow("manual");
    await vi.waitFor(() => expect(server.log.length).toBeGreaterThan(0)); // A holds the lock, parked on the gate
    const runB = await tabB.engine.syncNow("manual");
    expect(runB.skipped).toBe("locked");
    server.control.gate = null;
    release();
    const resultA = ok(await runA);
    expect(resultA.pushed).toBe(2);
    expect(server.calls("POST", "diary_entries")).toHaveLength(2); // not 4
    expect(server.db.diary_entries).toHaveLength(2);

    // the lock is gone afterwards: tab B can run
    const after = await tabB.engine.syncNow("manual");
    expect(after.skipped).toBeNull();
  });

  it("releases the lock after a failed run so a later run is not wedged", async () => {
    const server = createFakeSupabase();
    const store = createMemoryStore();
    const d = device(server, { store });
    d.engine.enqueueEntry(entry("e1"));
    server.control.offline = true;
    const failed = await d.engine.syncNow("manual");
    expect(failed.error?.kind).toBe("network");
    expect(Object.keys((store as ReturnType<typeof createMemoryStore>).dump()).some((key) => key.includes(":lease:"))).toBe(false);
    server.control.offline = false;
    ok(await d.engine.syncNow("manual"));
    expect(server.db.diary_entries).toHaveLength(1);
  });

  it("coalesces overlapping triggers inside one engine into a single run", async () => {
    const server = createFakeSupabase();
    const d = device(server);
    d.engine.enqueueEntry(entry("e1"));
    const a = d.engine.syncNow("focus");
    const b = d.engine.syncNow("visibility");
    expect(await a).toBe(await b);
    expect(server.calls("POST", "diary_entries")).toHaveLength(1);
  });

  it("background triggers are throttled only inside the 2 s window after a clean sync; manual, sign-in and live nudges are not", async () => {
    const server = createFakeSupabase();
    const d = device(server);
    ok(await d.engine.syncNow("manual"));
    d.clock.t += 1_000;
    expect((await d.engine.syncNow("focus")).skipped).toBe("throttled");
    expect((await d.engine.syncNow("visibility")).skipped).toBe("throttled");
    expect((await d.engine.syncNow("interval")).skipped).toBe("throttled");
    expect((await d.engine.syncNow("realtime")).skipped).toBeNull();
    d.clock.t += 2_500;
    expect((await d.engine.syncNow("focus")).skipped).toBeNull(); // a tab switch 2.5 s later pulls
    d.clock.t += 500;
    expect((await d.engine.syncNow("manual")).skipped).toBeNull();
    d.clock.t += 60_000;
    expect((await d.engine.syncNow("interval")).skipped).toBeNull();
  });
});

/* ================================================================== triggers */

describe("startAutoSync (focus, visibility, online, 8 s while visible)", () => {
  it("fires the right reasons and stops cleanly", () => {
    const reasons: SyncReason[] = [];
    const engine = { syncNow: vi.fn(async (reason?: SyncReason) => { reasons.push(reason!); return {} as never; }) };
    const handlers: Record<string, () => void> = {};
    const win = { addEventListener: (n: string, h: () => void) => void (handlers[`w:${n}`] = h), removeEventListener: (n: string) => void delete handlers[`w:${n}`] };
    const doc = { visibilityState: "visible" as DocumentVisibilityState, addEventListener: (n: string, h: () => void) => void (handlers[`d:${n}`] = h), removeEventListener: (n: string) => void delete handlers[`d:${n}`] };
    let tick: () => void = () => undefined;
    const stop = startAutoSync(engine, {
      win: win as never, doc: doc as never,
      setIntervalFn: (fn, ms) => { expect(ms).toBe(8_000); tick = fn; return 1; },
      clearIntervalFn: () => undefined,
    });
    handlers["w:focus"]();
    handlers["d:visibilitychange"]();
    handlers["w:online"]();
    tick();
    (doc as { visibilityState: string }).visibilityState = "hidden";
    handlers["d:visibilitychange"]();
    tick();
    expect(reasons).toEqual(["focus", "visibility", "online", "interval"]);
    stop();
    expect(Object.keys(handlers)).toHaveLength(0);
  });
});

/* ================================================================== status truthfulness */

describe("status is truthful", () => {
  it("offline -> 'offline', server error -> 'error' (the service answered), recovery -> idle with a fresh lastSyncedAt", async () => {
    const server = createFakeSupabase();
    const d = device(server);
    const seen: string[] = [];
    d.engine.subscribe((status) => seen.push(status.phase));
    d.engine.enqueueEntry(entry("e1"));
    server.control.offline = true;
    const off = await d.engine.syncNow("manual");
    expect(off.error?.kind).toBe("network");
    expect(d.engine.getStatus()).toMatchObject({ phase: "offline", pending: 1, lastSyncedAt: null });
    server.control.offline = false;
    d.clock.t += 60_000;
    server.control.failNext = [503];
    const r = await d.engine.syncNow("manual");
    expect(r.error?.kind).toBe("server");
    expect(d.engine.getStatus()).toMatchObject({ phase: "error", pending: 1, lastSyncedAt: null, error: { kind: "server" } });
    d.clock.t += 10_000;
    ok(await d.engine.syncNow("manual"));
    expect(d.engine.getStatus()).toMatchObject({ phase: "idle", pending: 0, lastSyncedAt: d.clock.t });
    expect(seen).toContain("syncing");
    expect(seen).toContain("offline");
    expect(seen.at(-1)).toBe("idle");
  });
});


/* ================================================================== round-3 regressions (S-01 review findings) */

describe("client: the request bound covers the response body", () => {
  it("a 200 whose body never finishes times out instead of holding the lease forever", async () => {
    const server = createFakeSupabase();
    const d = device(server, { timeoutMs: 25 });
    d.engine.enqueueEntry(entry("e1"));
    server.control.stallBody = true;
    const stalled = await d.engine.syncNow("manual");
    expect(stalled.error?.kind).toBe("timeout");
    expect(d.engine.getStatus()).toMatchObject({ phase: "offline", pending: 1, error: { kind: "timeout" } });
    // the lease was released: the next run is not "locked" and the op lands
    d.clock.t += 60_000;
    const next = ok(await d.engine.syncNow("manual"));
    expect(next.skipped).toBeNull();
    expect(next.pushed).toBe(1);
    expect(server.db.diary_entries).toHaveLength(1);
  });

  it("client level: the same stalled body rejects with a timeout SyncError", async () => {
    const stalled = (() => ({ ok: true, status: 200, text: () => new Promise<string>(() => undefined) }) as unknown as Response);
    const client = createSyncClient({
      baseUrl: BASE_URL, anonKey: "anon-test-key", ownerId: OWNER, timeoutMs: 20,
      getCredentials: async () => ({ userId: OWNER, accessToken: `token-${OWNER}` }),
      fetchImpl: (async () => stalled()) as unknown as typeof fetch,
    });
    await expect(client.getDay("2026-12-01")).rejects.toMatchObject({ kind: "timeout" });
  });
});

describe("push: a row-specific 5xx must not starve everything else", () => {
  it("other ops push and the pull runs; the bad op backs off, is reported, and parks after bounded retries", async () => {
    const server = createFakeSupabase();
    const phone = device(server);
    const web = device(server, { maxAttempts: 3 });
    const day = server.seedDay(OWNER, "2026-12-01");
    server.seedEntry(OWNER, day.id as string, "remote-1", "2026-12-03T09:00:00.000Z");
    server.control.poison.add("bad");
    web.engine.enqueueEntry(entry("bad"));
    web.engine.enqueueEntry(entry("good-1"));
    web.engine.enqueueEntry(entry("good-2"));

    const first = await web.engine.syncNow("manual");
    expect(first.pushed).toBe(2);
    expect(first.failed).toBe(1);
    expect(first.error?.kind).toBe("server");
    expect(web.local.has("remote-1")).toBe(true); // the pull still ran
    expect(server.db.diary_entries.map((row) => row.client_entry_id).sort()).toEqual(["good-1", "good-2", "remote-1"]);
    expect(web.engine.getStatus()).toMatchObject({ phase: "error", pending: 1, error: { kind: "server" } });

    // forced runs keep retrying only the bad op; healthy traffic keeps flowing around it
    web.engine.enqueueEntry(entry("good-3"));
    for (let i = 0; i < 4; i += 1) {
      web.clock.t += 10 * 60_000;
      await web.engine.syncNow("manual");
    }
    expect(server.db.diary_entries.some((row) => row.client_entry_id === "good-3")).toBe(true);
    expect(web.engine.getStatus()).toMatchObject({ blocked: 1, pending: 0, phase: "error" }); // parked, kept, visible
    expect(web.engine.getStatus().error?.message).toBeTruthy();
    expect(phone.engine.getStatus().pending).toBe(0);

    // after the server is fixed, retry re-opens it and it lands
    server.control.poison.clear();
    expect(web.engine.retryBlocked()).toBe(1);
    ok(await web.engine.syncNow("manual"));
    expect(server.db.diary_entries.some((row) => row.client_entry_id === "bad")).toBe(true);
    expect(web.engine.getStatus()).toMatchObject({ blocked: 0, pending: 0, phase: "idle" });
  });

  it("a genuine outage (every request 5xx) stops after a few tries per run and NEVER parks food", async () => {
    const server = createFakeSupabase();
    const d = device(server, { maxAttempts: 3 });
    for (const id of ["a", "b", "c", "d", "e"]) d.engine.enqueueEntry(entry(id));
    server.control.failAll = 503;
    for (let i = 0; i < 10; i += 1) {
      d.clock.t += 10 * 60_000;
      const result = await d.engine.syncNow("manual");
      expect(result.error?.kind).toBe("server");
    }
    expect(server.calls("POST", "diary_days").length).toBeLessThanOrEqual(10 * 3 + 3); // a run gives up after 3 in a row
    expect(d.engine.getStatus()).toMatchObject({ pending: 5, blocked: 0, phase: "error" });
    server.control.failAll = null;
    d.clock.t += 10 * 60_000;
    expect(ok(await d.engine.syncNow("manual")).pushed).toBe(5);
  });

  it("a request that gets no answer still stops the whole run immediately (offline behaviour unchanged)", async () => {
    const server = createFakeSupabase();
    const d = device(server);
    for (const id of ["a", "b", "c"]) d.engine.enqueueEntry(entry(id));
    server.control.offline = true;
    const result = await d.engine.syncNow("manual");
    expect(result.error?.kind).toBe("network");
    expect(server.log).toHaveLength(1);
    expect(d.engine.getStatus()).toMatchObject({ phase: "offline", pending: 3 });
  });
});

describe("status: pending-only runs say why", () => {
  it("a background run that skips an op still in backoff reports the recorded failure, not an error with no error", async () => {
    const server = createFakeSupabase();
    const d = device(server);
    d.engine.enqueueEntry(entry("e1"));
    server.control.failAll = 503;
    await d.engine.syncNow("manual");
    server.control.failAll = null;
    d.clock.t += 100; // inside the backoff window: e1 is not due
    const background = await d.engine.syncNow("interval");
    expect(background.pushed).toBe(0);
    expect(d.engine.getStatus()).toMatchObject({ phase: "error", pending: 1, error: { kind: "server" } });
    expect(d.engine.getStatus().error?.message).toBeTruthy();
    expect(d.engine.getStatus().lastSyncedAt).toBeNull();
  });

  it("a connectivity failure waiting out its backoff stays 'offline'", async () => {
    const server = createFakeSupabase();
    const d = device(server);
    d.engine.enqueueEntry(entry("e1"));
    server.control.offline = true;
    await d.engine.syncNow("manual");
    server.control.offline = false;
    d.clock.t += 100;
    await d.engine.syncNow("interval");
    expect(d.engine.getStatus()).toMatchObject({ phase: "offline", pending: 1, error: { kind: "network" } });
  });
});

describe("push conflicts are surfaced (remote still wins)", () => {
  it("reports the superseded local edit with both sides, and a lost-reply retry is NOT a conflict", async () => {
    const server = createFakeSupabase();
    const phone = device(server);
    const web = device(server);
    const v1 = entry("e1");
    phone.engine.enqueueEntry(v1);
    ok(await phone.engine.syncNow("manual"));
    ok(await web.engine.syncNow("manual"));
    web.clock.t += 60_000;
    web.engine.enqueueEntry(editEntry(editEntry(v1, { grams: 250 }, web.clock.t), { grams: 300 }, web.clock.t + 1));
    ok(await web.engine.syncNow("manual"));

    phone.clock.t += 120_000;
    phone.engine.enqueueEntry(editEntry(v1, { grams: 150 }, phone.clock.t));
    const result = ok(await phone.engine.syncNow("manual"));
    expect(result.superseded).toBe(1);
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0]).toMatchObject({
      kind: "entry",
      key: "entry:e1",
      material: true,
      local: { grams: 150, editVersion: 2 },
      remote: { grams: 300, editVersion: 3 },
    });
    expect(phone.local.get("e1")?.grams).toBe(300); // the remote row still wins

    const lost = createFakeSupabase();
    const d = device(lost);
    d.engine.enqueueEntry(entry("e9"));
    lost.control.dropResponseFor = "diary_entries";
    await d.engine.syncNow("manual");
    const retry = ok(await d.engine.syncNow("manual"));
    expect(retry.conflicts).toEqual([]);
  });
});

describe("diary day: updated_at precedence (§8.3), same rule as mergeDay", () => {
  it("an older offline completion edit does NOT clobber a newer edit already on the server, and is reported", async () => {
    const server = createFakeSupabase();
    const phone = device(server, { clock: { t: Date.parse("2026-12-03T10:00:00.000Z") } });
    const web = device(server, { clock: { t: Date.parse("2026-12-03T12:00:00.000Z") } }); // syncs later than the phone
    phone.engine.enqueueDay(completed("2026-12-01T21:30:00.000Z", "2026-12-03T09:30:00.000Z"));
    ok(await phone.engine.syncNow("manual"));
    expect(server.db.diary_days[0].completed_at).toContain("2026-12-01T21:30:00");

    // made offline BEFORE the phone's edit, but only synced after it
    web.engine.enqueueDay(completed("2026-12-01T20:00:00.000Z", "2026-12-03T09:00:00.000Z"));
    const result = ok(await web.engine.syncNow("manual"));
    expect(result.superseded).toBe(1);
    expect(result.conflicts[0]).toMatchObject({ kind: "day", key: "day:2026-12-01", local: { completedAt: "2026-12-01T20:00:00.000Z" } });
    expect(server.db.diary_days[0].completed_at).toContain("2026-12-01T21:30:00"); // untouched
    expect(server.calls("PATCH", "diary_days")).toHaveLength(1); // only the phone's own patch
    expect(web.applied.flatMap((batch) => batch.days)).toContainEqual(expect.objectContaining({ completedAt: expect.stringContaining("2026-12-01T21:30:00") }));
  });

  it("a genuinely later edit still wins even though the other device synced first", async () => {
    const server = createFakeSupabase();
    const phone = device(server, { clock: { t: Date.parse("2026-12-03T10:00:00.000Z") } });
    const web = device(server, { clock: { t: Date.parse("2026-12-03T12:00:00.000Z") } });
    phone.engine.enqueueDay(completed("2026-12-01T21:30:00.000Z", "2026-12-03T09:30:00.000Z"));
    ok(await phone.engine.syncNow("manual"));
    web.engine.enqueueDay(completed("2026-12-01T22:00:00.000Z", "2026-12-03T10:30:00.000Z")); // made after the phone's stamp
    const result = ok(await web.engine.syncNow("manual"));
    expect(result.conflicts).toEqual([]);
    expect(server.db.diary_days[0].completed_at).toContain("2026-12-01T22:00:00");
  });
});

describe("timestamps compare as instants, not text", () => {
  it("re-queuing a completion the server already holds (different spelling of the same instant) sends no PATCH", async () => {
    const server = createFakeSupabase();
    const d = device(server);
    d.engine.enqueueDay(completed("2026-12-01T21:00:00.000Z", "2026-12-02T08:00:00.000Z"));
    ok(await d.engine.syncNow("manual"));
    expect(server.db.diary_days[0].completed_at).toBe("2026-12-01T21:00:00.000000+00:00"); // Postgres spelling
    const patches = server.calls("PATCH", "diary_days").length;
    d.engine.enqueueDay(completed("2026-12-01T21:00:00.000Z", "2026-12-02T09:00:00.000Z"));
    const result = ok(await d.engine.syncNow("manual"));
    expect(result.pushed).toBe(1);
    expect(server.calls("PATCH", "diary_days")).toHaveLength(patches);
  });

  it("merge rules treat the same instant in two spellings as the same content", () => {
    const local = entry("e1", { addedAt: "2026-12-01T12:00:00.000Z" });
    const remote = entry("e1", { addedAt: "2026-12-01T12:00:00.000000+00:00" });
    expect(mergeEntry(local, remote)).toMatchObject({ source: "same", overridden: null });
    expect(
      mergeDay(
        { date: "d", timezone: "UTC", completedAt: "2026-12-01T21:00:00.000Z", updatedAt: "2026-12-02T00:00:00.000Z" },
        { date: "d", timezone: "UTC", completedAt: "2026-12-01T21:00:00+00:00", updatedAt: "2026-12-02T00:00:01.000Z" },
      ),
    ).toMatchObject({ source: "same", overridden: null });
  });
});

function completed(iso: string, updatedAt: string) {
  return { date: "2026-12-01", timezone: "UTC", completedAt: iso, updatedAt };
}


/* ================================================================== S-01F: 5xx isolation, header timeout, page cap */

describe("S-01F · 5xx never starves the queue or the pull", () => {
  it("three or more poisoned ops in a row still let the pull run and the healthy ops land, then each backs off with a persisted next attempt", async () => {
    const server = createFakeSupabase();
    const store = createMemoryStore();
    const web = device(server, { store, maxAttempts: 3 });
    const day = server.seedDay(OWNER, "2026-12-01");
    server.seedEntry(OWNER, day.id as string, "remote-1", "2026-12-03T09:00:00.000Z");
    for (const id of ["bad-1", "bad-2", "bad-3", "bad-4"]) server.control.poison.add(id);
    for (const id of ["bad-1", "bad-2", "bad-3", "bad-4", "good-1", "good-2"]) web.engine.enqueueEntry(entry(id)); // the bad ones are first in line

    const first = await web.engine.syncNow("manual");
    expect(web.local.has("remote-1")).toBe(true); // the pull ran although 3+ 5xx came back to back
    expect(server.db.diary_entries.map((row) => row.client_entry_id).sort()).toEqual(["good-1", "good-2", "remote-1"]);
    expect(first.pushed).toBe(2);
    expect(first.error?.kind).toBe("server");
    expect(web.engine.getStatus()).toMatchObject({ phase: "error", pending: 4, blocked: 0, error: { kind: "server" } });

    // the next attempt time is on disk (a reload sees it) and in the future
    const reloaded = createOutbox({ ownerId: OWNER, store, now: () => web.clock.t, random: () => 0.5 });
    const waiting = reloaded.list().filter((op) => op.key.startsWith("entry:bad"));
    expect(waiting).toHaveLength(4);
    for (const op of waiting) {
      expect(op.attempts).toBeGreaterThanOrEqual(1);
      expect(op.nextAttemptAt).toBeGreaterThan(web.clock.t);
    }
    expect(reloaded.due()).toHaveLength(0);

    // the server recovers: after the backoff every parked op retries and lands
    server.control.poison.clear();
    web.clock.t += 10 * 60_000;
    const later = ok(await web.engine.syncNow("interval"));
    expect(later.pushed).toBe(4);
    expect(web.engine.getStatus()).toMatchObject({ pending: 0, blocked: 0, phase: "idle" });
  });

  it("a genuine outage still ends the run with the server error (the pull is the probe) and never blocks food", async () => {
    const server = createFakeSupabase();
    const d = device(server, { maxAttempts: 2 });
    for (const id of ["a", "b", "c", "d", "e", "f"]) d.engine.enqueueEntry(entry(id));
    server.control.failAll = 503;
    const result = await d.engine.syncNow("manual");
    expect(result.error?.kind).toBe("server");
    expect(server.log.length).toBeLessThanOrEqual(3 + 1); // 3 failed pushes, then one failed pull probe
    expect(d.engine.getStatus()).toMatchObject({ pending: 6, blocked: 0, phase: "error" });
  });

  it("a hung connection that ignores the abort signal still times out while waiting for the headers", async () => {
    const hung = (async () => new Promise<Response>(() => undefined)) as unknown as typeof fetch; // never settles, never looks at `signal`
    const client = createSyncClient({
      baseUrl: BASE_URL, anonKey: "anon-test-key", ownerId: OWNER, timeoutMs: 20,
      getCredentials: async () => ({ userId: OWNER, accessToken: `token-${OWNER}` }),
      fetchImpl: hung,
    });
    const started = Date.now();
    await expect(client.getDay("2026-12-01")).rejects.toMatchObject({ kind: "timeout", retryable: true });
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("the header wait is bounded for the engine too: the lease is released and the op stays queued as 'offline'", async () => {
    const server = createFakeSupabase();
    let hang = true;
    const flaky = (async (input: RequestInfo | URL, init?: RequestInit) => (hang ? new Promise<Response>(() => undefined) : server.fetch(input, init))) as unknown as typeof fetch;
    const d = device({ ...server, fetch: flaky } as Fake, { timeoutMs: 25 });
    d.engine.enqueueEntry(entry("e1"));
    const stalled = await d.engine.syncNow("manual");
    expect(stalled.error?.kind).toBe("timeout");
    expect(d.engine.getStatus()).toMatchObject({ phase: "offline", pending: 1, error: { kind: "timeout" } });
    hang = false;
    d.clock.t += 60_000;
    expect(ok(await d.engine.syncNow("manual")).pushed).toBe(1);
  });

  it("the default request bound is 15 s", () => {
    expect(DEFAULT_TIMEOUT_MS).toBe(15_000);
  });
});

describe("S-01F · the maxPages cap is not 'synced'", () => {
  it("stops at the cap with rows remaining, reports moreToPull, keeps lastSyncedAt, and the next runs continue to the end", async () => {
    const server = createFakeSupabase();
    const day = server.seedDay(OWNER, "2026-12-01");
    for (let i = 1; i <= 5; i += 1) server.seedEntry(OWNER, day.id as string, `r${i}`, `2026-12-03T09:0${i}:00.000Z`);
    const web = device(server, { pageSize: 2, maxPages: 2 });

    const first = await web.engine.syncNow("manual");
    expect(first.error).toBeNull();
    expect(first.moreToPull).toBe(true);
    expect(first.pulled.entries).toBe(4);
    expect(web.engine.getStatus()).toMatchObject({ moreToPull: true, lastSyncedAt: null, pending: 0 });

    // a background trigger inside the throttle window must not be swallowed while pages remain
    web.clock.t += 1_000;
    const second = await web.engine.syncNow("interval");
    expect(second.skipped).toBeNull();
    expect(second.pulled.entries).toBeGreaterThanOrEqual(1);
    expect([...web.local.keys()].sort()).toEqual(["r1", "r2", "r3", "r4", "r5"]);

    // keep running until the pull reaches the end; only then is it "synced"
    let last = second;
    for (let i = 0; i < 3 && last.moreToPull; i += 1) last = await web.engine.syncNow("manual");
    expect(last.moreToPull).toBe(false);
    expect(web.engine.getStatus()).toMatchObject({ moreToPull: false, phase: "idle" });
    expect(web.engine.getStatus().lastSyncedAt).not.toBeNull();
  });

  it("a pull that ends exactly on a short last page under the cap is synced", async () => {
    const server = createFakeSupabase();
    const day = server.seedDay(OWNER, "2026-12-01");
    for (let i = 1; i <= 3; i += 1) server.seedEntry(OWNER, day.id as string, `r${i}`, `2026-12-03T09:0${i}:00.000Z`);
    const web = device(server, { pageSize: 2, maxPages: 2 });
    const run = await web.engine.syncNow("manual");
    expect(run.moreToPull).toBe(false);
    expect(web.engine.getStatus()).toMatchObject({ moreToPull: false });
    expect(web.engine.getStatus().lastSyncedAt).not.toBeNull();
  });
});
