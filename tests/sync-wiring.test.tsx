import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  createLeaseLock,
  createMemoryStore,
  createOutbox,
  createSyncController,
  type KeyValueStore,
  type LocalSnapshot,
  type LocalStore,
  type SyncController,
  ROW_OWNERS_KEY,
} from "../src/lib/sync";
import { getFoodResolver } from "../src/lib/foods";
import type { CustomFood, DiaryEntry } from "../src/lib/storage";
import { AuthProvider, useAuth } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { SyncProvider, useSyncStatus, type SyncStatusApi } from "../src/state/SyncContext";
import { AUTH_SESSION_KEY } from "../src/lib/supabaseAuth";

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

/* ================================================================== reducer → outbox */

describe("S-02 · local changes become outbox ops", () => {
  it("add, edit (edit_version + 1), delete (soft) and undo (restore) of a diary entry", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = tab(server, b);
    await c.start();
    expect(c.getView().roundTripConfirmed).toBe(true);

    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1")] }));
    expect(outboxOf(b)).toHaveLength(1);
    await settle(c, b);
    expect(entryRow(server, "e1")).toMatchObject({ grams: 100, meal: "lunch", edit_version: 1, deleted_at: null, food_name: "Chicken breast, roasted" });
    expect(entryRow(server, "e1")?.servings_snapshot).toMatchObject({ mike: { foodId: CHICKEN } });
    expect(entryRow(server, "e1")?.per_100g_snapshot.protein).toBeGreaterThan(0);
    expect(c.getView().pendingCount).toBe(0);

    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 150, meal: "dinner" })] }));
    await settle(c, b);
    expect(entryRow(server, "e1")).toMatchObject({ grams: 150, meal: "dinner", edit_version: 2, deleted_at: null });

    edit(c, b, (s) => ({ ...s, diary: [] }));
    await settle(c, b);
    expect(entryRow(server, "e1")).toMatchObject({ edit_version: 3 });
    expect(entryRow(server, "e1")?.deleted_at).toBeTruthy();
    expect(entryRows(server)).toHaveLength(1); // a tombstone, never a hard delete

    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 150, meal: "dinner" })] })); // Undo
    await settle(c, b);
    expect(entryRow(server, "e1")).toMatchObject({ edit_version: 4, deleted_at: null });
    // Nothing changed: no new version.
    edit(c, b, (s) => ({ ...s, diary: [...s.diary] }));
    expect(outboxOf(b)).toHaveLength(0);
    c.stop();
  });

  it("a food/date change on the same id ends the old row and carries on under a new client id", async () => {
    const server = createFakeSupabase();
    const b = browser({ diary: [diaryEntry("e1")] });
    const c = tab(server, b);
    await c.start();
    await c.adoptGuestData(); // the guest row e1 is added to the account (R5-D1LEGACY)
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1", { foodId: OATS, name: "Oats" })] }));
    await settle(c, b);
    const rows = entryRows(server);
    expect(rows).toHaveLength(2);
    expect(entryRow(server, "e1")?.deleted_at).toBeTruthy();
    const successor = rows.find((row) => row.client_entry_id !== "e1");
    expect(successor).toMatchObject({ food_name: "Oats", edit_version: 1, deleted_at: null });
    expect(String(successor?.client_entry_id).startsWith("e1~")).toBe(true);
    c.stop();
  });

  it("custom foods: add, edit, delete, and an entry that uses one", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = tab(server, b);
    await c.start();
    edit(c, b, (s) => ({ customFoods: [homemade("cf1")], diary: [diaryEntry("e1", { foodId: "cf1", name: "Chickpea salad" })] }));
    await settle(c, b);
    const food = server.db.custom_foods[0];
    expect(food).toMatchObject({ client_entry_id: "cf1", name: "Chickpea salad", energy: 320, protein: 14, iron: null, edit_version: 1 });
    expect(entryRow(server, "e1")).toMatchObject({ food_ref_type: "custom", food_ref_id: food.id });

    edit(c, b, (s) => ({ ...s, customFoods: [homemade("cf1", { name: "Chickpea bowl" })] }));
    await settle(c, b);
    expect(server.db.custom_foods[0]).toMatchObject({ name: "Chickpea bowl", edit_version: 2 });
    // A local-only field (brand) changes nothing on the server.
    edit(c, b, (s) => ({ ...s, customFoods: [homemade("cf1", { name: "Chickpea bowl", brand: "Nan's" })] }));
    expect(outboxOf(b)).toHaveLength(0);

    edit(c, b, (s) => ({ ...s, customFoods: [] }));
    await settle(c, b);
    expect(server.db.custom_foods[0]).toMatchObject({ edit_version: 3 });
    expect(server.db.custom_foods[0].deleted_at).toBeTruthy();
    expect(server.db.custom_foods).toHaveLength(1);
    c.stop();
  });

  it("never enqueues an unknown nutrient as a number", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = tab(server, b);
    await c.start();
    edit(c, b, () => ({ customFoods: [homemade("cf1", { perServing: { energy: 100, protein: null } })], diary: [] }));
    await settle(c, b);
    expect(server.db.custom_foods[0]).toMatchObject({ energy: 100, protein: null, iron: null, fiber: null });
    c.stop();
  });
});

/* ================================================================== pull → state */

describe("S-02 · pulled remote changes merge into local state", () => {
  function seedRemoteEntry(server: Fake, id: string, over: Row = {}) {
    const day = server.db.diary_days.find((d) => d.local_date === DAY && d.owner_id === OWNER) ?? server.seedDay(OWNER, DAY);
    return server.seedEntry(OWNER, day.id, id, "2026-12-02T09:00:00.000Z", {
      food_name: "Oats", servings_snapshot: { mike: { foodId: OATS }, servings: null }, grams: 40, meal: "breakfast", fdc_id: 173904, ...over,
    });
  }

  it("adds, edits and deletes arrive in the diary; food is never dropped", async () => {
    const server = createFakeSupabase();
    const row = seedRemoteEntry(server, "remote-1");
    const b = browser();
    const c = tab(server, b);
    await c.start();
    expect(b.disk.diary).toEqual([expect.objectContaining({ id: "remote-1", foodId: OATS, grams: 40, meal: "breakfast", date: DAY, name: "Oats" })]);
    expect(b.disk.writes).toBeGreaterThan(0);

    // Another device edits it (higher version wins)…
    Object.assign(row, { grams: 55, edit_version: 2, updated_at: pgTime("2026-12-02T10:00:00.000Z") });
    await settle(c, b);
    expect(b.disk.diary.find((e) => e.id === "remote-1")?.grams).toBe(55);

    // …and deletes it (the tombstone applies).
    Object.assign(row, { deleted_at: pgTime("2026-12-02T11:00:00.000Z"), edit_version: 3, updated_at: pgTime("2026-12-02T11:00:00.000Z") });
    await settle(c, b);
    expect(b.disk.diary).toHaveLength(0);
    // The local delete is not echoed back as a new edit.
    expect(outboxOf(b)).toHaveLength(0);
    expect(entryRow(server, "remote-1")?.edit_version).toBe(3);
    c.stop();
  });

  it("a remote row whose food this device cannot resolve keeps its nutrients", async () => {
    const server = createFakeSupabase();
    seedRemoteEntry(server, "remote-x", { servings_snapshot: { mike: { foodId: "barcode-from-another-phone" }, servings: null }, per_100g_snapshot: { energy: 250, protein: 11 }, food_name: "Mystery bar", fdc_id: null });
    const b = browser();
    const c = tab(server, b);
    await c.start();
    const entry = b.disk.diary.find((e) => e.id === "remote-x");
    expect(entry).toBeDefined();
    const food = getFoodResolver(b.disk.customFoods)(entry!.foodId);
    expect(food?.per100g.energy).toBe(250);
    expect(food?.per100g.protein).toBe(11);
    // The helper food is not pushed back as a custom food.
    await settle(c, b);
    expect(server.db.custom_foods).toHaveLength(0);
    c.stop();
  });

  it("remote custom foods arrive; entries that use them resolve", async () => {
    const server = createFakeSupabase();
    const food = seedCustom(server, "cf-remote");
    const day = server.seedDay(OWNER, DAY);
    server.seedEntry(OWNER, day.id, "remote-c", "2026-12-02T09:00:00.000Z", { food_ref_type: "custom", food_ref_id: food.id, food_name: "Remote soup", servings_snapshot: null, grams: 200 });
    const b = browser();
    const c = tab(server, b);
    await c.start();
    expect(b.disk.customFoods.map((f) => f.id)).toEqual(["cf-remote"]);
    expect(b.disk.diary[0]).toMatchObject({ id: "remote-c", foodId: "cf-remote" });
    expect(getFoodResolver(b.disk.customFoods)("cf-remote")?.per100g.energy).toBeCloseTo(60);
    c.stop();
  });

  it("a local edit queued before a pull is flushed first and is not overwritten", async () => {
    const server = createFakeSupabase();
    const row = seedRemoteEntry(server, "remote-1");
    const b = browser();
    const c = tab(server, b);
    await c.start();
    // The user edits (disk changes) but this tab's effect has not recorded it yet…
    b.disk.diary = b.disk.diary.map((e) => ({ ...e, grams: 80 }));
    // …and another device edits the same entry with the SAME version number but earlier content.
    Object.assign(row, { grams: 41, edit_version: 1, updated_at: pgTime("2026-12-02T09:30:00.000Z") });
    await settle(c, b);
    expect(b.disk.diary[0].grams).toBe(80);
    expect(entryRow(server, "remote-1")?.grams).toBe(80);
    expect(entryRow(server, "remote-1")?.edit_version).toBe(2);
    c.stop();
  });

  it("a failed local write keeps the cursor: nothing is skipped, the pull replays", async () => {
    const server = createFakeSupabase();
    seedRemoteEntry(server, "remote-1");
    const b = browser();
    const real = b.disk.write.bind(b.disk);
    let fail = true;
    b.disk.write = (next) => {
      if (fail) throw new Error("quota");
      real(next);
    };
    const c = tab(server, b);
    await c.start();
    expect(b.disk.diary).toHaveLength(0);
    expect(c.getView().phase).toBe("error");
    expect(c.getView().roundTripConfirmed).toBe(false);
    fail = false;
    await settle(c, b);
    expect(b.disk.diary).toHaveLength(1);
    c.stop();
  });
});

/* ================================================================== first sign-in */

describe("S-02 · first sign-in with an existing local diary", () => {
  it("unions local + account diary and records exactly one guest_migrations row", async () => {
    const server = createFakeSupabase();
    const day = server.seedDay(OWNER, DAY);
    server.seedEntry(OWNER, day.id, "account-1", "2026-11-30T09:00:00.000Z", { food_name: "Oats", servings_snapshot: { mike: { foodId: OATS }, servings: null }, grams: 40, meal: "breakfast" });
    const b = browser({ diary: [diaryEntry("guest-1"), diaryEntry("guest-2", { meal: "dinner", grams: 220 })], customFoods: [homemade("cf1")] });
    const c = tab(server, b);
    await c.start();
    // R5-D1LEGACY: starting never hands the guest diary over; the person's Add does.
    expect(c.getView().adoption).toMatchObject({ entries: 2, customFoods: 1 });
    expect(entryRows(server).map((r) => r.client_entry_id)).toEqual(["account-1"]);
    expect(server.db.guest_migrations).toHaveLength(0);
    await c.adoptGuestData();

    expect(b.disk.diary.map((e) => e.id).sort()).toEqual(["account-1", "guest-1", "guest-2"]);
    expect(entryRows(server).map((r) => r.client_entry_id).sort()).toEqual(["account-1", "guest-1", "guest-2"]);
    expect(server.db.custom_foods.map((f) => f.client_entry_id)).toEqual(["cf1"]);
    expect(server.db.guest_migrations).toHaveLength(1);
    expect(server.db.guest_migrations[0]).toMatchObject({ user_id: OWNER, client_migration_id: "guest-marker-1", status: "completed", imported_counts: { entries: 2, custom_foods: 1 } });
    expect(c.getView()).toMatchObject({ phase: "idle", roundTripConfirmed: true, migration: "completed", pendingCount: 0 });
    c.stop();

    // A reload and a second tab: idempotent, still one row, nothing duplicated.
    const reload = tab(server, b);
    const second = tab(server, b);
    await Promise.all([reload.start(), second.start()]);
    expect(server.db.guest_migrations).toHaveLength(1);
    expect(entryRows(server)).toHaveLength(3);
    expect(b.disk.diary).toHaveLength(3);
    reload.stop();
    second.stop();
  });

  it("two tabs signing in at the same moment still record ONE migration row and one copy of each entry", async () => {
    const server = createFakeSupabase();
    const b = browser({ diary: [diaryEntry("guest-1"), diaryEntry("guest-2")] });
    const a = tab(server, b);
    const other = tab(server, b);
    await Promise.all([a.start(), other.start()]);
    await Promise.all([a.adoptGuestData(), other.adoptGuestData()]); // both tabs show the question; both people tap Add
    await settle(a, b);
    expect(server.db.guest_migrations).toHaveLength(1);
    expect(entryRows(server).map((r) => r.client_entry_id).sort()).toEqual(["guest-1", "guest-2"]);
    a.stop();
    other.stop();
  });

  it("an empty guest diary claims the diary without a migration row; another account never inherits it", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = tab(server, b);
    await c.start();
    expect(server.db.guest_migrations).toHaveLength(0);
    c.stop();
    // The first account logs food, signs out (the diary stays), a SECOND account signs in on the same device.
    b.disk.diary = [diaryEntry("first-account-food")];
    const second = tab(server, b, {
      userId: OTHER,
      getCredentials: async () => ({ userId: OTHER, accessToken: `token-${OTHER}` }),
    });
    await second.start();
    expect(server.db.diary_entries.filter((r) => r.owner_id === OTHER)).toHaveLength(0);
    expect(server.db.guest_migrations).toHaveLength(0);
    // Food that account B logs from now on does sync.
    edit(second, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("b-food")] }));
    b.clock.t += 60_000;
    expect((await second.syncNow()).error).toBeNull();
    expect(server.db.diary_entries.filter((r) => r.owner_id === OTHER).map((r) => r.client_entry_id)).toEqual(["b-food"]);
    // …and editing or deleting the other account's food never reaches account B.
    edit(second, b, (s) => ({ ...s, diary: s.diary.filter((e) => e.id !== "first-account-food") }));
    b.clock.t += 60_000;
    await second.syncNow();
    expect(server.db.diary_entries.filter((r) => r.owner_id === OTHER).map((r) => r.client_entry_id)).toEqual(["b-food"]);
    second.stop();
  });
});

/* ================================================================== sign-out */

describe("S-02 · sign-out", () => {
  it("stops the engine, clears outbox/cursors/ledger/status and keeps the local diary", async () => {
    const server = createFakeSupabase();
    const b = browser({ diary: [diaryEntry("e1")], customFoods: [homemade("cf1")] });
    const win = fakeWindow();
    const doc = fakeDocument();
    const c = tab(server, b, { autoSync: true, autoSyncOptions: { win, doc, setIntervalFn: win.setIntervalFn, clearIntervalFn: win.clearIntervalFn } });
    await c.start();
    edit(c, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("e2")] })); // queued, not yet pushed
    expect(syncKeys(b).length).toBeGreaterThan(0);
    const before = server.log.length;

    c.signOut();
    expect(syncKeys(b)).toEqual([]);
    expect(b.disk.diary.map((e) => e.id).sort()).toEqual(["e1", "e2"]);
    expect(b.disk.customFoods.map((f) => f.id)).toEqual(["cf1"]);
    expect(win.listeners.size).toBe(0);
    expect(win.timers.size).toBe(0);
    // No trigger reaches the network any more.
    win.emit("focus");
    doc.emit("visibilitychange");
    await Promise.resolve();
    expect(server.log.length).toBe(before);
  });
});

/* ================================================================== S-02-R2 · what the device did while signed out */

describe("S-02-R2 · last-synced snapshot across sign-out", () => {
  const LAST = "mike:sync:last-synced:v1";
  const otherTab = (server: Fake, b: Browser) =>
    tab(server, b, { userId: OTHER, getCredentials: async () => ({ userId: OTHER, accessToken: `token-${OTHER}` }) });
  const rowsOf = (server: Fake, owner: string) => server.db.diary_entries.filter((r) => r.owner_id === owner);

  async function signedInWith(server: Fake, b: Browser, entries: DiaryEntry[], customFoods: CustomFood[] = []) {
    const c = tab(server, b);
    await c.start();
    edit(c, b, (s) => ({ ...s, diary: [...s.diary, ...entries], customFoods: [...s.customFoods, ...customFoods] }));
    b.clock.t += 60_000;
    expect((await c.syncNow()).error).toBeNull();
    return c;
  }

  it("keeps ONE inert, owner-scoped key: no token, outbox, cursor or status; every other sync key is gone", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    c.signOut();
    expect(syncKeys(b)).toEqual([]); // nothing carries the account id in its name
    const kept = Object.keys(b.store.dump()).filter((key) => key.startsWith("mike:sync:") && key !== "mike:sync:guest-marker:v1" && key !== ROW_OWNERS_KEY);
    expect(kept).toEqual([LAST]); // S-02-R4: the row-owner registry (account ids + row ids only) is the one other device key
    const raw = b.store.dump()[LAST]!;
    const snapshot = JSON.parse(raw);
    expect(snapshot.ownerId).toBe(OWNER);
    expect(Object.keys(snapshot).sort()).toEqual(["ownerId", "pending", "savedAt", "shadow", "version"]);
    expect(raw).not.toMatch(/token|refresh|password|cursor|backoff/i);
    expect(snapshot.shadow.entries.e1.editVersion).toBe(1);
  });

  it("an edit made while signed out is sent as edit_version + 1 on re-sign-in and reported as carried over", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    c.signOut();
    b.disk.diary = [diaryEntry("e1", { grams: 150 })];
    const again = tab(server, b);
    await again.start();
    b.clock.t += 60_000;
    expect((await again.syncNow()).error).toBeNull();
    expect(entryRow(server, "e1")?.grams).toBe(150);
    expect(entryRow(server, "e1")?.edit_version).toBe(2);
    expect(b.disk.diary.find((e) => e.id === "e1")?.grams).toBe(150);
    expect(again.getView().signedOutChanges).toEqual({ kind: "carried", edited: 1, removed: 0, added: 0 });
    // the snapshot is spent: it is the live ledger again, not a second copy
    expect(b.store.dump()[LAST]).toBeUndefined();
    again.stop();
  });

  it("a removal while signed out becomes a soft delete (never a hard delete) and stays removed", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1"), diaryEntry("e2", { meal: "dinner" })]);
    c.signOut();
    b.disk.diary = [diaryEntry("e2", { meal: "dinner" })];
    const again = tab(server, b);
    await again.start();
    b.clock.t += 60_000;
    expect((await again.syncNow()).error).toBeNull();
    expect(entryRow(server, "e1")?.deleted_at).toBeTruthy();
    expect(entryRow(server, "e1")?.edit_version).toBe(2);
    expect(entryRow(server, "e2")?.deleted_at).toBeNull();
    expect(b.disk.diary.map((e) => e.id)).toEqual(["e2"]);
    expect(again.getView().signedOutChanges).toEqual({ kind: "carried", edited: 0, removed: 1, added: 0 });
    again.stop();
  });

  it("food added, edited and deleted while signed out all reach the account, custom foods included", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("keep"), diaryEntry("drop")], [homemade("cf-edit"), homemade("cf-drop", { name: "Old soup" })]);
    c.signOut();
    b.disk.diary = [diaryEntry("keep", { meal: "snacks" }), diaryEntry("new", { grams: 40 })];
    b.disk.customFoods = [homemade("cf-edit", { name: "Chickpea salad v2" })];
    const again = tab(server, b);
    await again.start();
    b.clock.t += 60_000;
    expect((await again.syncNow()).error).toBeNull();
    expect(entryRow(server, "keep")?.meal).toBe("snacks");
    // R5-D1LEGACY: a row made while signed out is guest data: it waits for the person's Add, it is not carried silently.
    expect(entryRow(server, "new")).toBeUndefined();
    expect(again.getView().adoption).toMatchObject({ entries: 1 });
    await again.adoptGuestData();
    b.clock.t += 60_000;
    expect((await again.syncNow()).error).toBeNull();
    expect(entryRow(server, "new")?.grams).toBe(40);
    expect(entryRow(server, "drop")?.deleted_at).toBeTruthy();
    const customs = server.db.custom_foods.filter((r) => r.owner_id === OWNER);
    expect(customs.find((r) => r.client_entry_id === "cf-edit")?.name).toBe("Chickpea salad v2");
    expect(customs.find((r) => r.client_entry_id === "cf-drop")?.deleted_at).toBeTruthy();
    expect(again.getView().signedOutChanges).toEqual({ kind: "carried", edited: 2, removed: 2, added: 0 });
    again.stop();
  });

  it("a change still queued at sign-out is not lost with the outbox: it goes out on re-sign-in", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 175 }), diaryEntry("e2")] })); // queued, never pushed
    expect(outboxOf(b).length).toBeGreaterThan(0);
    c.signOut();
    expect(outboxOf(b)).toEqual([]); // the outbox itself is cleared
    const again = tab(server, b);
    await again.start();
    b.clock.t += 60_000;
    expect((await again.syncNow()).error).toBeNull();
    expect(entryRow(server, "e1")?.grams).toBe(175);
    expect(entryRow(server, "e1")?.edit_version).toBe(2);
    expect(entryRow(server, "e2")).toBeDefined();
    again.stop();
  });

  it("a delete still queued at sign-out is not forgotten", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1"), diaryEntry("e2")]);
    edit(c, b, (s) => ({ ...s, diary: s.diary.filter((e) => e.id !== "e1") })); // queued, never pushed
    c.signOut();
    const again = tab(server, b);
    await again.start();
    b.clock.t += 60_000;
    expect((await again.syncNow()).error).toBeNull();
    expect(entryRow(server, "e1")?.deleted_at).toBeTruthy();
    expect(b.disk.diary.map((e) => e.id)).toEqual(["e2"]);
    again.stop();
  });

  it("nothing changed while signed out: no extra writes, no notice", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    c.signOut();
    const before = server.log.filter((l) => l.method !== "GET").length;
    const again = tab(server, b);
    await again.start();
    b.clock.t += 60_000;
    await again.syncNow();
    expect(server.log.filter((l) => l.method !== "GET").length).toBe(before);
    expect(again.getView().signedOutChanges).toBeUndefined();
    expect(entryRow(server, "e1")?.edit_version).toBe(1);
    again.stop();
  });

  it("ANOTHER account signing in discards the snapshot and gets the plain first-sign-in union; the first account's rows are never touched", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("a-food")]);
    c.signOut();
    b.disk.diary = []; // a deleted-while-signed-out row must not become a delete in account B
    const second = otherTab(server, b);
    await second.start();
    expect(b.store.dump()[LAST]).toBeUndefined(); // discarded
    edit(second, b, (s) => ({ ...s, diary: [diaryEntry("b-food")] }));
    b.clock.t += 60_000;
    expect((await second.syncNow()).error).toBeNull();
    expect(rowsOf(server, OTHER).map((r) => r.client_entry_id)).toEqual(["b-food"]);
    expect(entryRow(server, "a-food")?.deleted_at).toBeNull();
    expect(second.getView().signedOutChanges).toBeUndefined();
    second.stop();
    // Account A signs in again later: its snapshot is gone, so the device cannot say what changed while
    // it was away — both sides are kept and the view says so.
    second.signOut();
    b.disk.diary = [diaryEntry("a-food")];
    const back = tab(server, b);
    await back.start();
    b.clock.t += 60_000;
    expect((await back.syncNow()).error).toBeNull();
    expect(back.getView().signedOutChanges).toEqual({ kind: "unknown" });
    expect(entryRow(server, "a-food")?.deleted_at).toBeNull();
    expect(b.disk.diary.map((e) => e.id)).toEqual(["a-food"]);
    back.stop();
  });

  it("a diary that was replaced wholesale (none of the synced rows left) is not read as 'delete everything'", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1"), diaryEntry("e2")]);
    c.signOut();
    b.disk.diary = [diaryEntry("someone-else", { grams: 30 })]; // cleared data / another diary
    const again = tab(server, b);
    await again.start();
    b.clock.t += 60_000;
    expect((await again.syncNow()).error).toBeNull();
    expect(entryRow(server, "e1")?.deleted_at).toBeNull();
    expect(entryRow(server, "e2")?.deleted_at).toBeNull();
    expect(b.disk.diary.map((e) => e.id).sort()).toEqual(["e1", "e2", "someone-else"]); // union: nothing dropped
    expect(again.getView().signedOutChanges).toEqual({ kind: "unknown" });
    again.stop();
  });

  it("a snapshot that cannot be read is discarded safely: nothing dropped, divergence reported", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    c.signOut();
    b.store.setItem(LAST, "{not json");
    b.disk.diary = [diaryEntry("e1", { grams: 150 })];
    const again = tab(server, b);
    await again.start();
    b.clock.t += 60_000;
    expect((await again.syncNow()).error).toBeNull();
    expect(b.store.dump()[LAST]).toBeUndefined();
    expect(b.disk.diary.map((e) => e.id)).toEqual(["e1"]);
    expect(entryRow(server, "e1")).toBeDefined();
    expect(again.getView().signedOutChanges).toEqual({ kind: "unknown" });
    again.stop();
  });

  it("another device changed the same row meanwhile: the higher edit_version wins and the losing local edit is reported", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    c.signOut();
    // Another device edited e1 twice (edit_version 3) while this one was signed out and edited it once (→ 2).
    const row = entryRow(server, "e1")!;
    row.grams = 220;
    row.edit_version = 3;
    row.updated_at = pgTime(new Date(T0 + 30_000).toISOString());
    b.disk.diary = [diaryEntry("e1", { grams: 150 })];
    const overridden: unknown[] = [];
    const again = tab(server, b, { onOverridden: (rows) => void overridden.push(...rows) });
    await again.start();
    b.clock.t += 60_000;
    await again.syncNow();
    expect(entryRow(server, "e1")?.grams).toBe(220);
    expect(b.disk.diary.find((e) => e.id === "e1")?.grams).toBe(220);
    expect(overridden.length).toBeGreaterThan(0); // reported, not silently dropped
    again.stop();
  });
});

describe("S-02 · sign-out while a run is in flight", () => {
  it("the finishing run cannot bring the cleared sync state back", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = tab(server, b);
    await c.start();
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1")] }));
    b.clock.t += 60_000;
    let release!: () => void;
    server.control.gate = new Promise<void>((resolve) => (release = resolve));
    const running = c.syncNow();
    await flush();
    c.signOut(); // the request is parked at the server
    release();
    server.control.gate = null;
    await running.catch(() => undefined);
    await flush();
    expect(syncKeys(b)).toEqual([]);
    expect(b.disk.diary.map((e) => e.id)).toEqual(["e1"]);
  });
});

/* ================================================================== triggers */

function fakeWindow() {
  const listeners = new Map<string, Set<() => void>>();
  const timers = new Map<number, () => void>();
  let next = 0;
  return {
    listeners: { get size() { return [...listeners.values()].reduce((n, set) => n + set.size, 0); } },
    timers,
    addEventListener: (type: string, fn: () => void) => void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn),
    removeEventListener: (type: string, fn: () => void) => void listeners.get(type)?.delete(fn),
    emit: (type: string) => void [...(listeners.get(type) ?? [])].forEach((fn) => fn()),
    setIntervalFn: (fn: () => void) => {
      next += 1;
      timers.set(next, fn);
      return next;
    },
    clearIntervalFn: (handle: unknown) => void timers.delete(handle as number),
    tick: () => void [...timers.values()].forEach((fn) => fn()),
  };
}
function fakeDocument() {
  const listeners = new Set<() => void>();
  const doc = {
    visibilityState: "visible" as DocumentVisibilityState,
    addEventListener: (_type: string, fn: () => void) => void listeners.add(fn),
    removeEventListener: (_type: string, fn: () => void) => void listeners.delete(fn),
    emit: (_type: string) => void [...listeners].forEach((fn) => fn()),
  };
  return doc;
}

describe("S-02 · sync triggers", () => {
  it("runs on sign-in, focus, visibilitychange → visible, every 60 s while visible, and manual syncNow()", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const win = fakeWindow();
    const doc = fakeDocument();
    const c = tab(server, b, { autoSync: true, intervalMs: 60_000, autoSyncOptions: { win, doc, setIntervalFn: win.setIntervalFn, clearIntervalFn: win.clearIntervalFn } });
    const reasons: string[] = [];
    const real = c.engine.syncNow.bind(c.engine);
    c.engine.syncNow = ((reason?: Parameters<typeof real>[0], options?: Parameters<typeof real>[1]) => {
      reasons.push(String(reason));
      return real(reason, options);
    }) as typeof c.engine.syncNow;

    await c.start();
    expect(reasons).toEqual(["signin"]);

    win.emit("focus");
    await flush();
    doc.emit("visibilitychange"); // visible
    await flush();
    win.tick(); // the 60 s interval
    await flush();
    await c.syncNow();
    expect(reasons).toEqual(["signin", "focus", "visibility", "interval", "manual"]);

    doc.visibilityState = "hidden";
    doc.emit("visibilitychange");
    win.tick();
    await flush();
    expect(reasons).toEqual(["signin", "focus", "visibility", "interval", "manual"]);
    expect([...win.timers.keys()]).toHaveLength(1);
    c.stop();
    expect(win.timers.size).toBe(0);
  });

  it("a local change schedules a debounced push", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const server = createFakeSupabase();
      const b = browser();
      const c = tab(server, b, { enqueueDelayMs: 1500 });
      await c.start();
      const before = server.calls("POST", "diary_entries").length;
      edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1")] }));
      edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 120 })] }));
      expect(server.calls("POST", "diary_entries")).toHaveLength(before);
      await vi.advanceTimersByTimeAsync(1600);
      expect(entryRow(server, "e1")).toMatchObject({ grams: 120, edit_version: 2 });
      c.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("status: no answer while the device is online keeps changes queued, says it is trying again, and a later run drains them", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = tab(server, b);
    await c.start();
    server.control.offline = true;
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1")] }));
    b.clock.t += 60_000;
    await c.syncNow();
    expect(c.getView()).toMatchObject({ phase: "error", pendingCount: 1, retrying: { attempt: 1, of: 5 } });
    server.control.offline = false;
    b.clock.t += 600_000;
    await c.syncNow();
    expect(c.getView()).toMatchObject({ phase: "idle", pendingCount: 0, roundTripConfirmed: true });
    expect(c.getView().retrying).toBeUndefined(); // a success clears the sequence
    expect(c.getView().lastSyncedAt).not.toBeNull();
    c.stop();
  });

  it("status: roundTripConfirmed stays false until a push + pull succeeded", async () => {
    const server = createFakeSupabase();
    server.control.offline = true;
    const b = browser();
    const c = tab(server, b);
    await c.start();
    expect(c.getView()).toMatchObject({ phase: "error", roundTripConfirmed: false, lastSyncedAt: null, retrying: { attempt: 1, of: 5 } });
    server.control.offline = false;
    b.clock.t += 60_000;
    await c.syncNow();
    expect(c.getView().roundTripConfirmed).toBe(true);
    c.stop();
  });

  it("an expired session is an error with a clear message, never a silent success", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = tab(server, b, { getCredentials: async () => null });
    await c.start();
    expect(c.getView()).toMatchObject({ phase: "error", roundTripConfirmed: false });
    expect(c.getView().error?.message).toMatch(/sign/i);
    expect(server.log).toHaveLength(0);
    c.stop();
  });
});

async function flush(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 5));
}

/* ================================================================== single writer */

describe("S-02 · single writer across tabs", () => {
  it("two tabs of one browser: only one of them pushes", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const a = tab(server, b);
    const other = tab(server, b);
    await a.start();
    await other.start();
    edit(a, b, (s) => ({ ...s, diary: [diaryEntry("e1")] }));
    b.clock.t += 60_000;
    let release!: () => void;
    server.control.gate = new Promise<void>((resolve) => (release = resolve));
    const first = a.syncNow();
    const second = other.syncNow();
    await flush();
    release();
    server.control.gate = null;
    const [one, two] = await Promise.all([first, second]);
    const skipped = [one.skipped, two.skipped];
    expect(skipped.filter((value) => value === "locked")).toHaveLength(1);
    expect(skipped.filter((value) => value === null)).toHaveLength(1);
    expect(server.calls("POST", "diary_entries").filter((call) => call.body?.client_entry_id === "e1")).toHaveLength(1);
    expect(entryRows(server)).toHaveLength(1);
    // The tab that did not run sees the shared result through the shared keys.
    expect(createOutbox({ ownerId: OWNER, store: b.store }).status().pending).toBe(0);
    a.stop();
    other.stop();
  });

  it("an edit made in one tab and a pull applied by the other never double-send or lose it", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const a = tab(server, b);
    const other = tab(server, b);
    await a.start();
    await other.start();
    edit(a, b, (s) => ({ ...s, diary: [diaryEntry("e1")] }));
    // The other tab learns about it from storage (a reload of the diary) and observes the same transition.
    other.observe({ diary: [], customFoods: [] }, b.disk.snapshot());
    expect(outboxOf(b)).toHaveLength(1);
    expect(outboxOf(b)[0].payload).toMatchObject({ editVersion: 1 });
    await settle(other, b);
    expect(entryRow(server, "e1")?.edit_version).toBe(1);
    a.stop();
    other.stop();
  });
});

/* ================================================================== guests: zero network */

function mount(node: ReactNode): { root: Root; host: HTMLElement; unmount: () => void } {
  const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  environment.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  return { root, host, unmount: () => { act(() => root.unmount()); host.remove(); } };
}

let latestSync: SyncStatusApi;
let latestApp: ReturnType<typeof useAppState>;
let latestAuth: ReturnType<typeof useAuth>;
function Probe() {
  latestSync = useSyncStatus();
  latestApp = useAppState();
  latestAuth = useAuth();
  return null;
}

function tree(props: Partial<Parameters<typeof SyncProvider>[0]> = {}) {
  return createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(SyncProvider, { config: { url: BASE_URL, anonKey: ANON }, ...props }, createElement(Probe))));
}

function seedSession(userId: string, token: string): void {
  window.localStorage.setItem(
    AUTH_SESSION_KEY,
    JSON.stringify({ accessToken: token, refreshToken: "refresh-test", expiresAt: Date.now() + 3_600_000, user: { id: userId, email: "test@example.invalid" } }),
  );
}

/** Poll until `check` passes, letting React flush the provider's async updates between tries. */
async function waitFor(check: () => void): Promise<void> {
  const end = Date.now() + 5000;
  for (;;) {
    try {
      check();
      return;
    } catch (error) {
      if (Date.now() > end) throw error;
      await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 25))));
    }
  }
}

const sampleEntry = (id: string, over: Partial<DiaryEntry> = {}): DiaryEntry => diaryEntry(id, { date: "2026-12-03", addedAt: Date.now(), ...over });

const sentinelKeys = () => {
  const keys: string[] = [];
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const key = window.localStorage.key(i);
    if (key?.startsWith("mike:sync:")) keys.push(key);
  }
  return keys;
};

describe("S-02 · guests make ZERO sync requests", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchSpy = vi.fn(async () => {
      throw new Error("a guest must not touch the network");
    });
    vi.stubGlobal("fetch", fetchSpy);
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("signed out: add/edit/delete food, focus, visibility and 2+ minutes of timers → no fetch, no sync keys", async () => {
    const view = mount(tree());
    expect(latestAuth.status).toBe("guest");
    expect(latestSync.phase).toBe("disabled");
    act(() => latestApp.dispatch({ type: "saveEntry", entry: sampleEntry("g1") }));
    act(() => latestApp.dispatch({ type: "saveEntry", entry: sampleEntry("g2", { meal: "dinner" }) }));
    act(() => latestApp.dispatch({ type: "removeEntry", entryId: "g1" }));
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(130_000);
    });
    expect(latestApp.state.diary.map((e) => e.id)).toEqual(["g2"]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sentinelKeys()).toEqual([]);
    expect(latestSync).toMatchObject({ phase: "disabled", roundTripConfirmed: false, pendingCount: 0, lastSyncedAt: null });
    expect(fetchSpy).not.toHaveBeenCalled();
    view.unmount();
  });

  it("an on-device account (acct-… id, local-… token) is a guest as far as sync goes", async () => {
    seedSession("acct-local-1", "local-token-1");
    const view = mount(tree());
    expect(latestAuth.status).toBe("authenticated");
    expect(latestSync.phase).toBe("disabled");
    act(() => latestApp.dispatch({ type: "saveEntry", entry: sampleEntry("g1") }));
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await vi.advanceTimersByTimeAsync(130_000);
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sentinelKeys()).toEqual([]);
    view.unmount();
  });

  it("a signed-in user in a build with no cloud config does not sync either", async () => {
    seedSession(OWNER, `token-${OWNER}`);
    const view = mount(tree({ config: null }));
    expect(latestSync.phase).toBe("disabled");
    await act(async () => void (await vi.advanceTimersByTimeAsync(130_000)));
    expect(fetchSpy).not.toHaveBeenCalled();
    view.unmount();
  });
});

/* ================================================================== the provider, signed in */

describe("S-02 · SyncProvider with a signed-in account", () => {
  it("migrates the local diary on sign-in, pushes new food, and sign-out keeps the diary and clears sync state", async () => {
    const server = createFakeSupabase();
    seedSession(OWNER, `token-${OWNER}`);
    window.localStorage.setItem(
      "bloom:v1",
      JSON.stringify({ version: 1, diary: [sampleEntry("guest-1")], customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [] }),
    );
    // Auto-sync on (as in the app): the other device's food arrives by itself, with nobody tapping anything.
    const view = mount(tree({ fetchImpl: server.fetch, enqueueDelayMs: 20, realtime: false }));
    await waitFor(() => expect(latestSync.roundTripConfirmed).toBe(true));
    // R5-D1LEGACY: signing in sends nothing of the guest diary; the person's Add does.
    expect(entryRows(server)).toEqual([]);
    expect(latestSync.adoption).toMatchObject({ entries: 1 });
    await act(async () => {
      await latestSync.adoptGuestData();
    });
    await waitFor(() => expect(latestSync.migration).toBe("completed"));
    expect(latestSync.phase).toBe("idle");
    expect(entryRows(server).map((r) => r.client_entry_id)).toEqual(["guest-1"]);
    expect(server.db.guest_migrations).toHaveLength(1);

    act(() => latestApp.dispatch({ type: "saveEntry", entry: sampleEntry("new-1", { foodId: OATS, name: "Oats", meal: "breakfast" }) }));
    await waitFor(() => expect(entryRow(server, "new-1")).toBeDefined());
    await waitFor(() => expect(latestSync.pendingCount).toBe(0));

    // Another device adds food: the next automatic pull (here a connectivity event) brings it into app state; nobody taps anything.
    const day = server.db.diary_days.find((d) => d.local_date === "2026-12-03" && d.owner_id === OWNER)!;
    server.seedEntry(OWNER, day.id, "other-device", new Date().toISOString(), {
      food_name: "Oats", servings_snapshot: { mike: { foodId: OATS }, servings: null }, grams: 60, meal: "snacks",
    });
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(latestApp.state.diary.map((e) => e.id)).toContain("other-device"));
    expect(JSON.parse(window.localStorage.getItem("bloom:v1")!).diary.map((e: { id: string }) => e.id)).toContain("other-device");
    expect(latestApp.state.tabNotice ?? null).toBeNull(); // not "changed in another tab"

    const ownerKeys = sentinelKeys().filter((key) => key.includes(OWNER));
    expect(ownerKeys.length).toBeGreaterThan(0);
    const diaryBefore = latestApp.state.diary.map((e) => e.id).sort();
    const callsBefore = server.log.length;
    await act(async () => {
      await latestAuth.signOut();
    });
    expect(latestAuth.status).toBe("guest");
    expect(latestSync.phase).toBe("disabled");
    expect(sentinelKeys().filter((key) => key.includes(OWNER))).toEqual([]);
    // The provider path keeps the same single inert snapshot (owner inside, no token), nothing else of the account.
    const snapshotRaw = window.localStorage.getItem("mike:sync:last-synced:v1");
    expect(snapshotRaw).not.toBeNull();
    expect(JSON.parse(snapshotRaw!).ownerId).toBe(OWNER);
    expect(snapshotRaw).not.toContain(`token-${OWNER}`);
    expect(sentinelKeys().sort()).toEqual(["mike:sync:adoption:v1", "mike:sync:guest-marker:v1", "mike:sync:last-synced:v1", ROW_OWNERS_KEY]); // S-02-R4: + the row-owner registry
    expect(latestApp.state.diary.map((e) => e.id).sort()).toEqual(diaryBefore);
    expect(JSON.parse(window.localStorage.getItem("bloom:v1")!).diary.map((e: { id: string }) => e.id).sort()).toEqual(diaryBefore);
    // As a guest again: deleting food reaches nobody.
    act(() => latestApp.dispatch({ type: "removeEntry", entryId: "new-1" }));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 80))));
    expect(server.log.length).toBe(callsBefore);
    view.unmount();
  });
});

/* ================================================================== S-02-R3 · explicit signed-out journal, compare-and-set carry, provenance */

describe("S-02-R3 · signed-out journal, compare-and-set carry and provenance", () => {
  const LAST = "mike:sync:last-synced:v1";
  const otherTab = (server: Fake, b: Browser, over: Partial<Parameters<typeof createSyncController>[0]> = {}) =>
    tab(server, b, { userId: OTHER, getCredentials: async () => ({ userId: OTHER, accessToken: `token-${OTHER}` }), ...over });
  const rowsOf = (server: Fake, owner: string) => server.db.diary_entries.filter((r) => r.owner_id === owner);
  const MIN = 60_000;

  async function signedInWith(server: Fake, b: Browser, entries: DiaryEntry[], customFoods: CustomFood[] = []) {
    const c = tab(server, b);
    await c.start();
    edit(c, b, (s) => ({ ...s, diary: [...s.diary, ...entries], customFoods: [...s.customFoods, ...customFoods] }));
    b.clock.t += MIN;
    expect((await c.syncNow()).error).toBeNull();
    return c;
  }
  const readLast = (b: Browser) => JSON.parse(b.store.dump()[LAST]!);

  it("the journal records the explicit action (edit / delete / add) with its base version and time; added-then-removed leaves nothing", async () => {
    const { recordSignedOutChange } = await import("../src/lib/sync");
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1"), diaryEntry("e2", { meal: "dinner" })]);
    c.signOut();
    const store = b.store;
    const s0 = { diary: [diaryEntry("e1"), diaryEntry("e2", { meal: "dinner" })], customFoods: [] };
    const s1 = { diary: [diaryEntry("e1", { grams: 150 }), diaryEntry("e2", { meal: "dinner" }), diaryEntry("n1")], customFoods: [] };
    expect(recordSignedOutChange(store, s0, s1, T0 + 5 * MIN)).toBe(true);
    const s2 = { diary: [diaryEntry("e1", { grams: 150 }), diaryEntry("n1")], customFoods: [] }; // e2 deleted
    expect(recordSignedOutChange(store, s1, s2, T0 + 6 * MIN)).toBe(true);
    const s3 = { diary: [diaryEntry("e1", { grams: 150 })], customFoods: [] }; // n1 added then removed
    expect(recordSignedOutChange(store, s2, s3, T0 + 7 * MIN)).toBe(true);
    const journal = readLast(b).journal;
    expect(journal.entries).toEqual({
      e1: { op: "edit", base: 1, madeAt: T0 + 5 * MIN },
      e2: { op: "delete", base: 1, madeAt: T0 + 6 * MIN },
    });
    expect(readLast(b).ownerId).toBe(OWNER);
  });

  it("a guest with no snapshot writes nothing", async () => {
    const { recordSignedOutChange } = await import("../src/lib/sync");
    const b = browser();
    expect(recordSignedOutChange(b.store, { diary: [], customFoods: [] }, { diary: [diaryEntry("x")], customFoods: [] }, T0)).toBe(false);
    expect(Object.keys(b.store.dump())).toEqual([]);
  });

  it("F4 root cause: with a journal, a row that is merely missing is never a deletion, and only the journaled delete is sent", async () => {
    const { recordSignedOutChange } = await import("../src/lib/sync");
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1"), diaryEntry("e2", { meal: "dinner" }), diaryEntry("e3", { meal: "snacks" }), diaryEntry("e4", { meal: "breakfast" })]);
    c.signOut();
    const before = b.disk.snapshot();
    // The user deletes e1 (journaled); e3 and e4 vanish from the disk by some other means (nothing observed them).
    b.disk.diary = [diaryEntry("e2", { meal: "dinner" })];
    recordSignedOutChange(b.store, before, { diary: before.diary.filter((e) => e.id !== "e1"), customFoods: [] }, T0 + 4 * MIN);
    const again = tab(server, b);
    await again.start();
    b.clock.t += MIN;
    expect((await again.syncNow()).error).toBeNull();
    expect(entryRow(server, "e1")?.deleted_at).toBeTruthy();
    for (const id of ["e2", "e3", "e4"]) expect(entryRow(server, id)?.deleted_at).toBeNull();
    expect(b.disk.diary.map((e) => e.id).sort()).toEqual(["e2", "e3", "e4"]); // the missing rows came back
    again.stop();
  });

  it("a signed-out removal is sent only while the account's row is still at the version the device saw; the account's edit survives (F6)", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1"), diaryEntry("e2", { meal: "dinner" })]);
    c.signOut();
    b.disk.diary = [diaryEntry("e2", { meal: "dinner" })];
    const row = entryRow(server, "e1")!; // another device edits e1 after the sign-out
    row.grams = 200;
    row.edit_version = 2;
    row.updated_at = pgTime(new Date(T0 + 30_000).toISOString());
    const overridden: unknown[] = [];
    const again = tab(server, b, { onOverridden: (rows) => void overridden.push(...rows) });
    await again.start();
    b.clock.t += MIN;
    expect((await again.syncNow()).error).toBeNull();
    expect(entryRow(server, "e1")?.deleted_at).toBeNull();
    expect(entryRow(server, "e1")?.grams).toBe(200);
    expect(entryRow(server, "e1")?.edit_version).toBe(2);
    expect(b.disk.diary.map((e) => e.id).sort()).toEqual(["e1", "e2"]); // the account's row is back
    expect(overridden.length).toBe(1);
    expect(again.getView().signedOutChanges).toMatchObject({ kind: "carried", removed: 1, conflicts: 1 });
    expect(server.calls("PATCH", "diary_entries").filter((l) => l.body?.deleted_at)).toEqual([]); // the delete was never sent
    again.stop();
  });

  it("the local copy that lost is kept as a conflict record (inert, in the ledger), and survives another sign-out", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    c.signOut();
    b.disk.diary = [diaryEntry("e1", { grams: 150 })];
    const row = entryRow(server, "e1")!;
    row.grams = 220;
    row.edit_version = 2;
    row.updated_at = pgTime(new Date(T0 + 30_000).toISOString());
    const again = tab(server, b);
    await again.start();
    b.clock.t += MIN;
    await again.syncNow();
    again.signOut();
    const kept = readLast(b).shadow.conflicts;
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ kind: "entry", id: "e1", grams: 150, localVersion: 2, remoteVersion: 2 });
    expect(typeof kept[0].madeAt).toBe("string");
  });

  it("an edit the account already holds (same change made elsewhere) is adopted without a conflict", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    c.signOut();
    b.disk.diary = [diaryEntry("e1", { grams: 150 })];
    const row = entryRow(server, "e1")!;
    row.grams = 150;
    row.edit_version = 2;
    row.updated_at = pgTime(new Date(T0 + 30_000).toISOString());
    const again = tab(server, b);
    await again.start();
    b.clock.t += MIN;
    await again.syncNow();
    expect(again.getView().signedOutChanges).toEqual({ kind: "carried", edited: 1, removed: 0, added: 0 });
    expect(entryRow(server, "e1")?.edit_version).toBe(2);
    again.stop();
  });

  it("the stamp is the time the change was made, not the re-sign-in time, and the check runs before any write", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    c.signOut();
    b.disk.diary = [diaryEntry("e1", { grams: 150 })];
    const again = tab(server, b);
    b.clock.t += 30 * MIN;
    await again.start();
    const shadowKey = `mike:sync:shadow:v1:${OWNER}`;
    const shadow = JSON.parse(b.store.dump()[shadowKey]!);
    // Still waiting for its check or already sent: either way its recorded time is the sign-out time (no journal), never "now".
    const next = shadow.carry?.entries?.e1?.next ?? shadow.entries.e1;
    expect(Date.parse(next.updatedAt)).toBeLessThan(b.clock.t - 20 * MIN);
    const getAt = server.log.findIndex((l) => l.method === "GET" && l.table === "diary_entries" && l.query.client_entry_id === "eq.e1");
    const patchAt = server.log.findIndex((l) => l.method === "PATCH" && l.table === "diary_entries");
    if (patchAt >= 0) expect(getAt).toBeGreaterThan(-1);
    again.stop();
  });

  it("offline at re-sign-in: nothing is sent, the change counts as pending, and it goes out (checked) once the service answers", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    c.signOut();
    b.disk.diary = [diaryEntry("e1", { grams: 150 })];
    server.control.offline = true;
    const again = tab(server, b);
    await again.start();
    b.clock.t += MIN;
    await again.syncNow();
    expect(again.getView().pendingCount).toBeGreaterThan(0);
    expect(again.getView().roundTripConfirmed).toBe(false);
    expect(server.log.filter((l) => l.method === "PATCH")).toEqual([]);
    server.control.offline = false;
    b.clock.t += MIN;
    expect((await again.syncNow()).error).toBeNull();
    expect(entryRow(server, "e1")?.grams).toBe(150);
    expect(entryRow(server, "e1")?.edit_version).toBe(2);
    expect(again.getView().pendingCount).toBe(0);
    again.stop();
  });

  it("an unverified change is not re-detected as a new edit by the next run (no second version bump)", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    c.signOut();
    b.disk.diary = [diaryEntry("e1", { grams: 150 })];
    server.control.offline = true;
    const again = tab(server, b);
    await again.start();
    for (let n = 0; n < 3; n += 1) {
      b.clock.t += MIN;
      await again.syncNow();
    }
    server.control.offline = false;
    b.clock.t += MIN;
    await again.syncNow();
    expect(entryRow(server, "e1")?.edit_version).toBe(2);
    again.stop();
  });

  it("provenance: rows entered under another account stay local, and the knowledge survives that account's sign-out (F3)", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const a = await signedInWith(server, b, [diaryEntry("a-food")]);
    a.signOut();
    const second = otherTab(server, b);
    await second.start();
    edit(second, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("b-food", { meal: "dinner" })], customFoods: [homemade("b-custom")] }));
    b.clock.t += MIN;
    await second.syncNow();
    second.signOut();
    const snapshot = readLast(b);
    expect(snapshot.ownerId).toBe(OTHER);
    expect(snapshot.shadow.foreign["entry:a-food"]).toBe(OWNER); // the previous account's rows are remembered
    const back = tab(server, b);
    await back.start();
    b.clock.t += MIN;
    await back.syncNow();
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id)).toEqual(["a-food"]);
    expect(server.db.custom_foods.filter((r) => r.owner_id === OWNER)).toEqual([]);
    // and it stays that way for the later runs of the same session
    edit(back, b, (s) => ({ ...s, diary: s.diary.map((e) => (e.id === "b-food" ? { ...e, grams: 999 } : e)) }));
    b.clock.t += MIN;
    await back.syncNow();
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id)).toEqual(["a-food"]);
    expect(rowsOf(server, OTHER).map((r) => r.client_entry_id)).toEqual(["b-food"]);
    back.stop();
  });

  it("guest-created rows (no owner) are NOT taken by a sign-in (R5-D1LEGACY); the first-sign-in union happens on the person's Add", async () => {
    const server = createFakeSupabase();
    const b = browser({ diary: [diaryEntry("guest-1")] });
    const c = tab(server, b);
    await c.start();
    b.clock.t += MIN;
    expect((await c.syncNow()).error).toBeNull();
    expect(rowsOf(server, OWNER)).toEqual([]);
    expect(c.getView().adoption).toMatchObject({ entries: 1 });
    await c.adoptGuestData();
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id)).toEqual(["guest-1"]);
    c.stop();
  });

  it("a diary that lost most of its rows with no journal is a replaced diary, not many deletes; one deleted row of two still is a delete", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1"), diaryEntry("e2", { meal: "dinner" }), diaryEntry("e3", { meal: "snacks" })]);
    c.signOut();
    b.disk.diary = [diaryEntry("e1")];
    const again = tab(server, b);
    await again.start();
    b.clock.t += MIN;
    await again.syncNow();
    expect(rowsOf(server, OWNER).filter((r) => r.deleted_at == null).map((r) => r.client_entry_id).sort()).toEqual(["e1", "e2", "e3"]);
    expect(again.getView().signedOutChanges).toEqual({ kind: "unknown" });
    again.stop();
  });
});

describe("S-02-R3 · the provider writes the journal while signed out", () => {
  it("signed out → the user deletes a row → the snapshot's journal says so; a guest with no snapshot stores nothing", async () => {
    const server = createFakeSupabase();
    seedSession(OWNER, `token-${OWNER}`);
    window.localStorage.setItem(
      "bloom:v1",
      JSON.stringify({ version: 1, diary: [sampleEntry("g1"), sampleEntry("g2", { meal: "dinner" })], customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [] }),
    );
    const view = mount(tree({ fetchImpl: server.fetch, enqueueDelayMs: 20, autoSync: false }));
    await waitFor(() => expect(latestSync.roundTripConfirmed).toBe(true));
    await act(async () => {
      await latestSync.adoptGuestData(); // the rows are the account's only after Add (R5-D1LEGACY)
    });
    await waitFor(() => expect(latestSync.migration).toBe("completed"));
    await act(async () => {
      await latestAuth.signOut();
    });
    const snapshotKey = "mike:sync:last-synced:v1";
    expect(JSON.parse(window.localStorage.getItem(snapshotKey)!).journal).toBeUndefined();
    act(() => latestApp.dispatch({ type: "removeEntry", entryId: "g1" }));
    const journal = JSON.parse(window.localStorage.getItem(snapshotKey)!).journal;
    expect(journal.entries.g1).toMatchObject({ op: "delete", base: 1 });
    expect(journal.entries.g2).toBeUndefined();
    view.unmount();
  });

  it("a guest that never signed in writes no sync key when it logs and deletes food", async () => {
    window.localStorage.setItem(
      "bloom:v1",
      JSON.stringify({ version: 1, diary: [sampleEntry("g1")], customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [] }),
    );
    const view = mount(tree({ autoSync: false }));
    act(() => latestApp.dispatch({ type: "saveEntry", entry: sampleEntry("g2", { meal: "dinner" }) }));
    act(() => latestApp.dispatch({ type: "removeEntry", entryId: "g1" }));
    expect(sentinelKeys()).toEqual([]);
    view.unmount();
  });
});
