import { describe, expect, it } from "vitest";
import {
  createLeaseLock,
  createMemoryStore,
  createOutbox,
  createSyncController,
  LAST_SYNCED_KEY,
  ROW_OWNERS_KEY,
  ownerSyncKeys,
  type LocalSnapshot,
  type LocalStore,
  type SyncController,
} from "../src/lib/sync";
import { getFoodResolver } from "../src/lib/foods";
import type { CustomFood, DiaryEntry } from "../src/lib/storage";

/* S-02-RETEST · independent adversarial checks of the S-02-R2 fix (commit 39ae059): the last-synced snapshot kept
 * across sign-out, re-sign-in of the same account, another account, corrupt / partial snapshots, token-free snapshot,
 * sign-out clearing, and the `updated_at` caveat (a re-sent edit is stamped with re-sign-in time).
 *
 * Harness copied (not imported) from tests/sync-wiring-verify.test.tsx: an in-memory PostgREST double (with the real
 * compare-and-set `or=` filter), an in-memory local store, and controllers wired the way SyncContext wires them.
 * No network, no real Supabase, no real account. Findings are written as `it.fails` with a "FINDING" comment. */

/* S-02 · the sync core wired into app state. EVERYTHING here uses an in-memory PostgREST double
 * (copied from tests/sync-core.test.ts): no real network, no Supabase project, no real accounts. */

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

/* ================================================================== helpers */

const ANON = "anon-test-key";
const CHICKEN = "usda-171477";
const OATS = "usda-173904";
const DAY = "2026-12-01";

function diaryEntry(id: string, over: Partial<DiaryEntry> = {}): DiaryEntry {
  return { id, date: DAY, foodId: CHICKEN, grams: 100, name: "Chicken breast, roasted", meal: "lunch", addedAt: T0 - 5_000, ...over };
}

function homemade(id: string, over: Partial<CustomFood> = {}): CustomFood {
  return {
    id,
    name: "Chickpea salad",
    brand: "Home",
    servingGrams: 150,
    servingLabel: "1 bowl",
    perServing: { energy: 320, protein: 14, carbohydrates: 40, iron: null },
    createdAt: T0 - 9_000,
    ...over,
  };
}

/** The "disk": one local store shared by every tab of a simulated browser. */
class Disk implements LocalStore {
  diary: DiaryEntry[] = [];
  customFoods: CustomFood[] = [];
  writes = 0;
  constructor(initial: Partial<LocalSnapshot> = {}) {
    this.diary = initial.diary ?? [];
    this.customFoods = initial.customFoods ?? [];
  }
  read(): LocalSnapshot {
    return { diary: [...this.diary], customFoods: [...this.customFoods] };
  }
  write(next: LocalSnapshot): void {
    this.writes += 1;
    this.diary = [...next.diary];
    this.customFoods = [...next.customFoods];
  }
  snapshot(): LocalSnapshot {
    return this.read();
  }
}

interface Browser {
  store: ReturnType<typeof createMemoryStore>;
  disk: Disk;
  clock: { t: number };
}
function browser(initial: Partial<LocalSnapshot> = {}): Browser {
  return { store: createMemoryStore(), disk: new Disk(initial), clock: { t: T0 } };
}

let holder = 0;
function tab(server: Fake, b: Browser, over: Partial<Parameters<typeof createSyncController>[0]> = {}): SyncController {
  const now = () => b.clock.t;
  return createSyncController({
    userId: OWNER,
    baseUrl: BASE_URL,
    anonKey: ANON,
    getCredentials: async () => ({ userId: OWNER, accessToken: `token-${OWNER}` }),
    local: b.disk,
    store: b.store,
    lookupFor: (customFoods) => getFoodResolver(customFoods),
    fetchImpl: server.fetch,
    lock: createLeaseLock(b.store, { now, sleep: async () => undefined, token: () => `holder-${(holder += 1)}` }),
    now,
    newId: () => "guest-marker-1",
    timezone: () => "UTC",
    autoSync: false,
    enqueueDelayMs: 0,
    minIntervalMs: 0,
    ...over,
  });
}

/** One local edit, the way the provider does it: previous state → next state. */
function edit(c: SyncController, b: Browser, change: (snapshot: LocalSnapshot) => LocalSnapshot): void {
  const prev = b.disk.snapshot();
  const next = change(prev);
  b.disk.diary = next.diary;
  b.disk.customFoods = next.customFoods;
  c.observe(prev, next);
}

async function settle(c: SyncController, b: Browser) {
  b.clock.t += 60_000;
  const result = await c.syncNow();
  expect(result.error).toBeNull();
  return result;
}

const entryRows = (server: Fake) => server.db.diary_entries.filter((row) => row.owner_id === OWNER);
const entryRow = (server: Fake, id: string) => entryRows(server).find((row) => row.client_entry_id === id);
const outboxOf = (b: Browser) => createOutbox({ ownerId: OWNER, store: b.store }).list();
const syncKeys = (b: Browser) => Object.keys(b.store.dump()).filter((key) => key.includes(OWNER));

/** A custom-food row as another device would have written it. */
function seedCustom(server: Fake, clientId: string, over: Row = {}): Row {
  const row: Row = {
    id: server.uuid(), owner_id: OWNER, client_entry_id: clientId, name: "Remote soup", serving_grams: 200, serving_label: "1 cup",
    energy: 120, protein: 6, fiber: null, calcium: null, iron: null, magnesium: null, vitamin_c: null, vitamin_d: null, vitamin_b12: null, folate_dfe: null,
    created_at: pgTime("2026-12-01T08:00:00.000Z"), updated_at: pgTime("2026-12-01T08:00:00.000Z"), edit_version: 1, deleted_at: null, ...over,
  };
  server.db.custom_foods.push(row);
  return row;
}


/* ================================================================== S-02-RETEST · helpers */

const LAST = LAST_SYNCED_KEY;
const GUEST_MARKER = "mike:sync:guest-marker:v1";

const otherTab = (server: Fake, b: Browser, over: Partial<Parameters<typeof createSyncController>[0]> = {}) =>
  tab(server, b, { userId: OTHER, getCredentials: async () => ({ userId: OTHER, accessToken: `token-${OTHER}` }), ...over });

const rowsOf = (server: Fake, owner: string) => server.db.diary_entries.filter((row) => row.owner_id === owner);
const customOf = (server: Fake, owner: string, id: string) => server.db.custom_foods.find((row) => row.owner_id === owner && row.client_entry_id === id);
const allStored = (b: Browser) => Object.entries(b.store.dump()).map(([k, v]) => `${k}=${v}`).join("\n");

/** Sign in (first sign-in), add the given rows, push them, and return the signed-in controller. */
async function signedInWith(server: Fake, b: Browser, entries: DiaryEntry[], customFoods: CustomFood[] = []) {
  const c = tab(server, b);
  await c.start();
  edit(c, b, (s) => ({ ...s, diary: [...s.diary, ...entries], customFoods: [...s.customFoods, ...customFoods] }));
  b.clock.t += 60_000;
  expect((await c.syncNow()).error).toBeNull();
  return c;
}

/** A sync run at a given device clock reading (no implicit clock advance). */
async function syncAt(c: SyncController, b: Browser, at: number) {
  b.clock.t = at;
  const result = await c.syncNow();
  expect(result.error).toBeNull();
  return result;
}

const T_MIN = 60_000;

/* ================================================================== S-02-RETEST 1 · same account: what changed while signed out */

describe("S-02-RETEST 1 · same account re-sign-in: edits, deletes, adds, custom foods, queued changes", () => {
  it("(a) an edit made while signed out survives a second sign-out before any push (server down) and reaches the account once, as edit_version 2", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    c.signOut();
    b.disk.diary = [diaryEntry("e1", { grams: 150 })];
    server.control.offline = true;
    const again = tab(server, b);
    await again.start();
    b.clock.t += T_MIN;
    await again.syncNow(); // refused: offline. The change is queued, then the user signs out again.
    again.signOut();
    server.control.offline = false;
    const third = tab(server, b);
    await third.start();
    b.clock.t += T_MIN;
    expect((await third.syncNow()).error).toBeNull();
    expect(entryRow(server, "e1")?.grams).toBe(150);
    expect(entryRow(server, "e1")?.edit_version).toBe(2);
    expect(b.disk.diary.find((e) => e.id === "e1")?.grams).toBe(150);
    third.stop();
  });

  it("(b) a row deleted while signed out stays deleted across an offline re-sign-in and a second sign-out: soft delete, edit_version 2", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1"), diaryEntry("e2", { meal: "dinner" })]);
    c.signOut();
    b.disk.diary = [diaryEntry("e2", { meal: "dinner" })];
    server.control.offline = true;
    const again = tab(server, b);
    await again.start();
    b.clock.t += T_MIN;
    await again.syncNow();
    again.signOut();
    server.control.offline = false;
    const third = tab(server, b);
    await third.start();
    b.clock.t += T_MIN;
    expect((await third.syncNow()).error).toBeNull();
    expect(entryRow(server, "e1")?.deleted_at).toBeTruthy();
    expect(entryRow(server, "e1")?.edit_version).toBe(2);
    expect(entryRow(server, "e2")?.deleted_at).toBeNull();
    expect(b.disk.diary.map((e) => e.id)).toEqual(["e2"]);
    third.stop();
  });

  it("(c) adds made while signed out are guest rows (R5-D1LEGACY): not sent by the sign-in, sent as new rows on the person's Add, and no existing row is touched", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    c.signOut();
    b.disk.diary = [diaryEntry("e1"), diaryEntry("e9", { grams: 40, meal: "snacks" }), diaryEntry("e10", { grams: 5, meal: "snacks" })];
    const again = tab(server, b);
    await again.start();
    b.clock.t += T_MIN;
    expect((await again.syncNow()).error).toBeNull();
    expect(entryRow(server, "e9")).toBeUndefined();
    expect(entryRow(server, "e10")).toBeUndefined();
    expect(again.getView().adoption).toMatchObject({ entries: 2 });
    await again.adoptGuestData();
    b.clock.t += T_MIN;
    expect((await again.syncNow()).error).toBeNull();
    expect(entryRow(server, "e9")?.grams).toBe(40);
    expect(entryRow(server, "e10")?.grams).toBe(5);
    expect(entryRow(server, "e1")?.edit_version).toBe(1);
    expect(again.getView().signedOutChanges).toBeUndefined(); // nothing signed-out was carried: the adds were the person's Add
    again.stop();
  });

  it("(d) an entry moved to another food while signed out is a new row: the old one is soft-deleted, nothing hard-deleted", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    c.signOut();
    b.disk.diary = [diaryEntry("e1", { foodId: OATS, name: "Oats, rolled" })];
    const again = tab(server, b);
    await again.start();
    b.clock.t += T_MIN;
    expect((await again.syncNow()).error).toBeNull();
    expect(entryRow(server, "e1")?.deleted_at).toBeTruthy();
    expect(rowsOf(server, OWNER).filter((r) => r.client_entry_id !== "e1" && r.deleted_at == null).length).toBe(1);
    expect(server.db.diary_entries.some((r) => r.owner_id === OWNER && r.deleted_at == null && r.food_name === "Oats, rolled")).toBe(true);
    again.stop();
  });

  it("(e) custom foods: an edit, a delete, and a delete of a food that an entry still uses; the entry is kept with its food reference", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(
      server,
      b,
      [diaryEntry("e1"), diaryEntry("e2", { foodId: "cf-used", name: "Home soup", grams: 250 })],
      [homemade("cf-edit"), homemade("cf-used", { name: "Home soup" }), homemade("cf-gone", { name: "Old soup" })],
    );
    c.signOut();
    b.disk.diary = [diaryEntry("e1"), diaryEntry("e2", { foodId: "cf-used", name: "Home soup", grams: 250 })];
    b.disk.customFoods = [homemade("cf-edit", { name: "Chickpea salad v2" }), homemade("cf-used", { name: "Home soup" })];
    const again = tab(server, b);
    await again.start();
    b.clock.t += T_MIN;
    expect((await again.syncNow()).error).toBeNull();
    expect(customOf(server, OWNER, "cf-edit")?.name).toBe("Chickpea salad v2");
    expect(customOf(server, OWNER, "cf-edit")?.edit_version).toBe(2);
    expect(customOf(server, OWNER, "cf-gone")?.deleted_at).toBeTruthy();
    expect(customOf(server, OWNER, "cf-used")?.deleted_at).toBeNull();
    expect(entryRow(server, "e2")?.deleted_at).toBeNull();
    expect(b.disk.diary.map((e) => e.id).sort()).toEqual(["e1", "e2"]);
    again.stop();
  });

  it("(e) a custom food deleted while signed out and still used by a live entry: the entry is not dropped, the food tombstone is sent", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e2", { foodId: "cf-used", name: "Home soup", grams: 250 })], [homemade("cf-used", { name: "Home soup" })]);
    c.signOut();
    b.disk.customFoods = []; // the food is gone from the device; the entry is still on it
    const again = tab(server, b);
    await again.start();
    b.clock.t += T_MIN;
    expect((await again.syncNow()).error).toBeNull();
    expect(customOf(server, OWNER, "cf-used")?.deleted_at).toBeTruthy();
    expect(entryRow(server, "e2")?.deleted_at).toBeNull();
    expect(b.disk.diary.map((e) => e.id)).toEqual(["e2"]);
    again.stop();
  });

  it("(e) a change queued at sign-out and edited again while signed out: the latest value wins, carried once", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    edit(c, b, (s) => ({ ...s, diary: s.diary.map((e) => (e.id === "e1" ? { ...e, grams: 175 } : e)) })); // queued, never pushed
    expect(outboxOf(b).length).toBeGreaterThan(0);
    c.signOut();
    b.disk.diary = [diaryEntry("e1", { grams: 180 })];
    const again = tab(server, b);
    await again.start();
    b.clock.t += T_MIN;
    expect((await again.syncNow()).error).toBeNull();
    expect(entryRow(server, "e1")?.grams).toBe(180);
    expect(entryRow(server, "e1")?.edit_version).toBe(3);
    again.stop();
  });

  it("a second sign-out with no re-sign-in in between does not wipe the snapshot", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    c.signOut();
    c.signOut();
    expect(b.store.dump()[LAST]).toBeDefined();
    b.disk.diary = [diaryEntry("e1", { grams: 150 })];
    const again = tab(server, b);
    await again.start();
    b.clock.t += T_MIN;
    expect((await again.syncNow()).error).toBeNull();
    expect(entryRow(server, "e1")?.grams).toBe(150);
    expect(entryRow(server, "e1")?.edit_version).toBe(2);
    again.stop();
  });
});

/* ================================================================== S-02-RETEST 2 · another account on the same device */

describe("S-02-RETEST 2 · another account on the same device", () => {
  it("no request made under the second account's token carries the first account's rows or owner id", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const a = await signedInWith(server, b, [diaryEntry("a-food")]);
    a.signOut();
    const second = otherTab(server, b);
    await second.start();
    edit(second, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("b-food")] }));
    b.clock.t += T_MIN;
    expect((await second.syncNow()).error).toBeNull();
    const bRequests = server.log.filter((l) => l.authorization === `Bearer token-${OTHER}`);
    expect(bRequests.length).toBeGreaterThan(0);
    const leaked = bRequests.filter((l) => {
      const text = JSON.stringify([l.body ?? null, l.query]);
      return text.includes("a-food") || text.includes(OWNER);
    });
    expect(leaked).toEqual([]);
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id)).toEqual(["a-food"]);
    expect(rowsOf(server, OWNER).find((r) => r.client_entry_id === "a-food")?.deleted_at).toBeNull();
    expect(rowsOf(server, OTHER).map((r) => r.client_entry_id)).toEqual(["b-food"]);
    expect(second.getView().signedOutChanges).toBeUndefined();
    second.stop();
  });

  it("a removal made while signed in as the second account is not sent to the first account", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const a = await signedInWith(server, b, [diaryEntry("a-food")]);
    a.signOut();
    const second = otherTab(server, b);
    await second.start();
    b.disk.diary = [];
    second.observe({ diary: [diaryEntry("a-food")], customFoods: [] }, { diary: [], customFoods: [] });
    b.clock.t += T_MIN;
    expect((await second.syncNow()).error).toBeNull();
    expect(rowsOf(server, OWNER).find((r) => r.client_entry_id === "a-food")?.deleted_at).toBeNull();
    second.stop();
  });

  // FINDING F3 (new, High, privacy): the device diary is shared by every account that signs in on it. When the FIRST
  // account signs in again, its shadow is empty (cleared at its sign-out) and the first-account claim is still
  // "completed", so every device row is treated as new and sent — including rows the SECOND account entered on this device.
  it("FINDING F3 · a row entered while signed in as the second account is not sent to the first account when that account signs in again", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const a = await signedInWith(server, b, [diaryEntry("a-food")]);
    a.signOut();
    const second = otherTab(server, b);
    await second.start();
    edit(second, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("b-food")] }));
    b.clock.t += T_MIN;
    await second.syncNow();
    second.signOut();
    const back = tab(server, b);
    await back.start();
    b.clock.t += T_MIN;
    await back.syncNow();
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id).sort()).toEqual(["a-food"]); // b-food belongs to OTHER only
    back.stop();
  });

  it("a diary removed on this device while signed out of the first account is not inferred as a removal after another account came and went", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const a = await signedInWith(server, b, [diaryEntry("e1"), diaryEntry("e2", { meal: "dinner" })]);
    a.signOut();
    const second = otherTab(server, b);
    await second.start();
    b.clock.t += T_MIN;
    await second.syncNow();
    second.signOut();
    b.disk.diary = [diaryEntry("e1")]; // e2 removed here while nobody was signed in as the first account
    const back = tab(server, b);
    await back.start();
    b.clock.t += T_MIN;
    expect((await back.syncNow()).error).toBeNull();
    expect(entryRow(server, "e2")?.deleted_at).toBeNull();
    expect(b.disk.diary.map((e) => e.id).sort()).toEqual(["e1", "e2"]);
    expect(back.getView().signedOutChanges).toEqual({ kind: "unknown" });
    back.stop();
  });
});

/* ================================================================== S-02-RETEST 3 · unreadable, missing and partial snapshots */

describe("S-02-RETEST 3 · a snapshot that cannot be trusted removes nothing on either side", () => {
  const shadowOk = { version: 1, entries: {}, customs: {}, byLocalId: {}, localOnly: {} };
  const BAD: Array<[string, string | null]> = [
    ["not JSON", "{not json"],
    ["an unknown version", JSON.stringify({ version: 2, ownerId: OWNER, savedAt: 1, shadow: shadowOk, pending: { entries: [], customs: [] } })],
    ["a shadow without its entries map", JSON.stringify({ version: 1, ownerId: OWNER, savedAt: 1, shadow: { version: 1, customs: {} }, pending: { entries: [], customs: [] } })],
    ["no pending list", JSON.stringify({ version: 1, ownerId: OWNER, savedAt: 1, shadow: shadowOk })],
    ["JSON null", "null"],
    ["a bare string", '"x"'],
    ["the key removed", null],
  ];

  it.each(BAD)("snapshot %s: e2 is not deleted, both copies are kept, and the view says it is unknown", async (_label, raw) => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1"), diaryEntry("e2", { meal: "dinner" })]);
    c.signOut();
    if (raw === null) b.store.removeItem(LAST);
    else b.store.setItem(LAST, raw);
    b.disk.diary = [diaryEntry("e1")]; // e2 removed while signed out
    const again = tab(server, b);
    await again.start();
    b.clock.t += T_MIN;
    expect((await again.syncNow()).error).toBeNull();
    expect(entryRow(server, "e2")?.deleted_at).toBeNull();
    expect(entryRow(server, "e1")?.deleted_at).toBeNull();
    expect(b.disk.diary.map((e) => e.id).sort()).toEqual(["e1", "e2"]);
    expect(again.getView().signedOutChanges).toEqual({ kind: "unknown" });
    again.stop();
  });

  it("an unreadable snapshot is dropped, not kept for a later try that could misread it", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    c.signOut();
    b.store.setItem(LAST, "{not json");
    const again = tab(server, b);
    await again.start();
    b.clock.t += T_MIN;
    await again.syncNow();
    expect(b.store.dump()[LAST]).toBeUndefined();
    again.stop();
  });

  // FINDING F4 (new, High): "NONE of the rows left" is the only guard against a replaced diary. A diary replaced by an
  // older copy that still shares ONE row passes that guard, and every other account row is then soft-deleted on the account.
  it("FINDING F4 · a diary replaced wholesale by an older copy that shares one row does not soft-delete the rest of the account", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1"), diaryEntry("e2", { meal: "breakfast" }), diaryEntry("e3", { meal: "dinner" }), diaryEntry("e4", { meal: "snacks" }), diaryEntry("e5", { meal: "lunch" })]);
    c.signOut();
    b.disk.diary = [diaryEntry("e1")]; // replaced by an older copy holding one of the same rows
    const again = tab(server, b);
    await again.start();
    b.clock.t += T_MIN;
    await again.syncNow();
    const live = rowsOf(server, OWNER).filter((r) => r.deleted_at == null).map((r) => r.client_entry_id).sort();
    expect(live).toEqual(["e1", "e2", "e3", "e4", "e5"]);
    again.stop();
  });

  it("a diary emptied entirely while signed out (cleared data) deletes nothing on the account and the rows come back", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1"), diaryEntry("e2", { meal: "dinner" })]);
    c.signOut();
    b.disk.diary = [];
    const again = tab(server, b);
    await again.start();
    b.clock.t += T_MIN;
    expect((await again.syncNow()).error).toBeNull();
    expect(rowsOf(server, OWNER).filter((r) => r.deleted_at == null).map((r) => r.client_entry_id).sort()).toEqual(["e1", "e2"]);
    expect(b.disk.diary.map((e) => e.id).sort()).toEqual(["e1", "e2"]);
    again.stop();
  });
});

/* ================================================================== S-02-RETEST 4 · the snapshot holds no token */

describe("S-02-RETEST 4 · the snapshot never holds a credential", () => {
  it("after sign-out every stored value is token-free, with a JWT-shaped access token in use", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJyZXRlc3QifQ.c2VjcmV0LXNpZ25hdHVyZS1SRVRFU1Q";
    // The fake PostgREST accepts only `token-<uid>`: rewrite the header on the way in, so the real header is the JWT.
    const wrapped = (input: RequestInfo | URL, init?: RequestInit) =>
      server.fetch(input, { ...init, headers: { ...((init?.headers ?? {}) as Record<string, string>), Authorization: `Bearer token-${OWNER}` } });
    const c = tab(server, b, { fetchImpl: wrapped as unknown as typeof fetch, getCredentials: async () => ({ userId: OWNER, accessToken: JWT }) });
    await c.start();
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1"), diaryEntry("e2", { meal: "dinner" })], customFoods: [homemade("cf-1")] }));
    b.clock.t += T_MIN;
    expect((await c.syncNow()).error).toBeNull();
    edit(c, b, (s) => ({ ...s, diary: s.diary.filter((e) => e.id !== "e2") })); // a removal still queued at sign-out
    c.signOut();
    expect(b.store.dump()[LAST]).toBeDefined(); // the scan below is only meaningful if there is a snapshot
    const stored = allStored(b);
    for (const secret of [JWT, "eyJ", "access_token", "refresh_token", "Bearer", `token-${OWNER}`]) expect(stored).not.toContain(secret);
  });

  it("an account that never held a row leaves no snapshot behind", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = tab(server, b);
    await c.start();
    c.signOut();
    expect(b.store.dump()[LAST]).toBeUndefined();
  });
});

/* ================================================================== S-02-RETEST 5 · sign-out clears everything but the snapshot */

describe("S-02-RETEST 5 · sign-out clears every other sync key", () => {
  it("outbox, backups, engine state and shadow of the owner are gone; the only sync keys left are the snapshot and the device guest marker", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    edit(c, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("e2", { meal: "dinner" })] })); // queued
    expect(outboxOf(b).length).toBeGreaterThan(0);
    c.signOut();
    for (const key of ownerSyncKeys(OWNER)) expect(b.store.dump()[key]).toBeUndefined();
    const keys = Object.keys(b.store.dump()).filter((k) => k.startsWith("mike:sync:"));
    // S-02-R4: the device-level row-owner registry (account ids + row ids, no token, no content) is the third device key.
    expect(keys.filter((k) => k !== LAST && k !== GUEST_MARKER && k !== ROW_OWNERS_KEY)).toEqual([]);
    expect(keys.filter((k) => k.includes(OWNER))).toEqual([]);
    expect(outboxOf(b)).toEqual([]);
    expect(c.engine.getStatus().pending).toBe(0);
    expect(b.disk.diary.map((e) => e.id).sort()).toEqual(["e1", "e2"]); // the diary is not touched
  });
});

/* ================================================================== S-02-RETEST 6 · the updated_at caveat */

describe("S-02-RETEST 6 · a re-sent edit is stamped with the re-sign-in time", () => {
  // R6-SYNC contract change (was: "the later edit wins an equal-version race", grams 140): no client clock decides any more; the
  // server's v2 (A's 120, pushed first) stays and B's 140 is kept as a copy.
  it("control (both devices signed in, no sign-out): an equal-version race keeps the server's row and B's edit as a copy", async () => {
    const server = createFakeSupabase();
    const bA = browser();
    const cA = tab(server, bA);
    await cA.start();
    edit(cA, bA, (s) => ({ ...s, diary: [diaryEntry("e1")] }));
    await syncAt(cA, bA, T0 + T_MIN); // e1 v1 on the account
    const bB = browser({ diary: [diaryEntry("e1")] });
    const cB = tab(server, bB);
    await cB.start();
    await syncAt(cB, bB, T0 + 2 * T_MIN); // B now holds v1
    bA.clock.t = T0 + 3 * T_MIN;
    edit(cA, bA, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 120 })] }));
    await syncAt(cA, bA, T0 + 3 * T_MIN); // A: v2 at 3 min
    bB.clock.t = T0 + 4 * T_MIN;
    edit(cB, bB, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 140 })] })); // B: also v2, from its older base, at 4 min
    await syncAt(cB, bB, T0 + 4 * T_MIN);
    expect(entryRow(server, "e1")?.grams).toBe(120);
    expect(cB.getView().keptCopies).toMatchObject({ count: 1, records: [{ grams: 140 }] });
    cA.stop();
    cB.stop();
  });

  // FINDING F5 (new, Medium): the device never recorded WHEN the signed-out edit happened, so it is stamped with the
  // re-sign-in time. On an equal edit_version that stamp beats any other device's edit, including one made AFTER the
  // sign-out and BEFORE the re-sign-in. The newer edit is overwritten and the re-signing device reports "carried 1 edit".
  it("FINDING F5 · an edit made while signed out, re-sent on re-sign-in, does not overwrite a NEWER edit another device made after the sign-out", async () => {
    const server = createFakeSupabase();
    const bA = browser();
    const cA = tab(server, bA);
    await cA.start();
    edit(cA, bA, (s) => ({ ...s, diary: [diaryEntry("e1")] }));
    await syncAt(cA, bA, T0 + T_MIN); // e1 v1 on the account
    cA.signOut(); // A signs out at 1 min
    bA.disk.diary = [diaryEntry("e1", { grams: 150 })]; // A edits e1 while signed out (really at ~2 min)
    const bB = browser({ diary: [diaryEntry("e1")] });
    const cB = tab(server, bB);
    await cB.start();
    await syncAt(cB, bB, T0 + 3 * T_MIN);
    bB.clock.t = T0 + 4 * T_MIN;
    edit(cB, bB, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 200 })] })); // B edits e1 at 4 min: newer than A's edit
    await syncAt(cB, bB, T0 + 4 * T_MIN);
    cB.stop();
    bA.clock.t = T0 + 10 * T_MIN; // A signs in again at 10 min
    const cA2 = tab(server, bA);
    await cA2.start();
    await syncAt(cA2, bA, T0 + 10 * T_MIN);
    expect(entryRow(server, "e1")?.grams).toBe(200);
    cA2.stop();
  });

  // S-02-R3: this test asserted the BUG's side effect (B's newer edit overwritten, B told about it). With F5 fixed B's edit is
  // never overwritten, so B has nothing to be told; the re-signing device A is the one that reports the conflict instead.
  it("the device that made the newer edit is NOT overridden any more; the re-signing device reports a conflict (onOverridden on A)", async () => {
    const server = createFakeSupabase();
    const bA = browser();
    const cA = tab(server, bA);
    await cA.start();
    edit(cA, bA, (s) => ({ ...s, diary: [diaryEntry("e1")] }));
    await syncAt(cA, bA, T0 + T_MIN);
    cA.signOut();
    bA.disk.diary = [diaryEntry("e1", { grams: 150 })];
    const bB = browser({ diary: [diaryEntry("e1")] });
    const overriddenOnB: unknown[] = [];
    const cB = tab(server, bB, { onOverridden: (rows) => void overriddenOnB.push(...rows) });
    await cB.start();
    await syncAt(cB, bB, T0 + 3 * T_MIN);
    bB.clock.t = T0 + 4 * T_MIN;
    edit(cB, bB, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 200 })] }));
    await syncAt(cB, bB, T0 + 4 * T_MIN);
    bA.clock.t = T0 + 10 * T_MIN;
    const overriddenOnA: unknown[] = [];
    const cA2 = tab(server, bA, { onOverridden: (rows) => void overriddenOnA.push(...rows) });
    await cA2.start();
    await syncAt(cA2, bA, T0 + 10 * T_MIN);
    await syncAt(cB, bB, T0 + 11 * T_MIN); // B's next pull: nothing was overwritten
    expect(overriddenOnB).toEqual([]);
    expect(overriddenOnA.length).toBeGreaterThan(0);
    expect(cA2.getView().signedOutChanges).toMatchObject({ kind: "carried", conflicts: 1 });
    cA2.stop();
    cB.stop();
  });

  // FINDING F6 (new, High): the same stamp lets a removal made while signed out delete a row another device edited later.
  it("FINDING F6 · a removal made while signed out does not delete a row another device edited AFTER the sign-out", async () => {
    const server = createFakeSupabase();
    const bA = browser();
    const cA = tab(server, bA);
    await cA.start();
    edit(cA, bA, (s) => ({ ...s, diary: [diaryEntry("e1"), diaryEntry("e2", { meal: "dinner" })] }));
    await syncAt(cA, bA, T0 + T_MIN);
    cA.signOut();
    bA.disk.diary = [diaryEntry("e2", { meal: "dinner" })]; // A deletes e1 while signed out
    const bB = browser({ diary: [diaryEntry("e1"), diaryEntry("e2", { meal: "dinner" })] });
    const cB = tab(server, bB);
    await cB.start();
    await syncAt(cB, bB, T0 + 3 * T_MIN);
    bB.clock.t = T0 + 4 * T_MIN;
    edit(cB, bB, (s) => ({ ...s, diary: s.diary.map((e) => (e.id === "e1" ? { ...e, grams: 200 } : e)) })); // B edits e1 at 4 min
    await syncAt(cB, bB, T0 + 4 * T_MIN);
    cB.stop();
    bA.clock.t = T0 + 10 * T_MIN;
    const cA2 = tab(server, bA);
    await cA2.start();
    await syncAt(cA2, bA, T0 + 10 * T_MIN);
    expect(entryRow(server, "e1")?.deleted_at).toBeNull();
    expect(entryRow(server, "e1")?.grams).toBe(200);
    cA2.stop();
  });
});
