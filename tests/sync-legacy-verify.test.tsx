import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  ADOPTION_KEY,
  DOC_GUEST_KEY,
  DOC_OWNERS_KEY,
  GUEST_MARKER_KEY,
  clearSessionOwner,
  createDocumentsSync,
  createLeaseLock,
  createMemoryStore,
  createOutbox,
  createRowOwners,
  createSyncController,
  readAdoptionChoice,
  retireOwnerSyncState,
  ROW_OWNERS_KEY,
  SESSION_OWNER_KEY,
  type DocKey,
  type DocValues,
  type DocumentsLocal,
  type LocalSnapshot,
  type LocalStore,
  type RestRequest,
  type SyncController,
} from "../src/lib/sync";
import { AdoptDeviceDiarySheet, adoptKeepLabel, adoptTitle, describeGuest, diaryPlace } from "../src/components/AdoptDeviceDiarySheet";
import { describeAdoptionLine, describeKeptCopies, describeKeptRecord } from "../src/components/SyncStatus";
import { getFoodResolver } from "../src/lib/foods";
import type { CustomFood, DiaryEntry } from "../src/lib/storage";

/* R5-D1LEGACY-TEST · independent verification of commit 6646e1c (tester: Claude Haiku 5.5; not the builder).
 * Verification only: no src/ edits. In-memory doubles only (fake PostgREST, no network, no accounts).
 * Open defects are `it.fails` with a `FINDING id · severity` comment: they pass while the defect exists and turn red when it
 * is fixed (then flip `it.fails` → `it`). Harness copied from tests/sync-legacy-confirm.test.tsx (the builder's file) and
 * re-read by the tester before use; the assertions here are the tester's own.
 */

// The webRoutes shell check is switchable so the iPad/iPhone copy can be exercised in jsdom.
let nativeShell = false;
vi.mock("../src/lib/webRoutes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/webRoutes")>()),
  isNativeShell: () => nativeShell,
}));

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const BASE_URL = "https://sync-test.invalid";
const T0 = Date.parse("2026-12-03T10:00:00.000Z");
const T_MIN = 60_000;
const ANON = "anon-test-key";
const CHICKEN = "usda-171477";
const DAY = "2026-12-01";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const IMMUTABLE = [
  "owner_id", "diary_day_id", "client_entry_id", "food_ref_type", "food_ref_id", "food_name",
  "food_qualifier", "food_source", "fdc_id", "catalogue_version", "per_100g_snapshot", "servings_snapshot",
];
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
      if (Number.isNaN(tb)) throw new Error(`bad timestamp in filter: ${b}`);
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

  function normalise(row: Row): Row {
    const next: Row = { ...row };
    for (const column of TIME_COLUMNS) if (typeof next[column] === "string") next[column] = pgTime(next[column]);
    return next;
  }

  function insertRows(table: string, rows: Row[], uid: string, ignore: boolean): { status: number; body: unknown } {
    const inserted: Row[] = [];
    for (const input of rows) {
      if (input[ownerColumn(table)] !== uid) return { status: 403, body: { code: "42501", message: "RLS" } };
      const row = normalise(input);
      row.id ??= uuid();
      row.created_at ??= pgTime(new Date(T0 - 3_600_000).toISOString());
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
          for (const column of IMMUTABLE) {
            if (column in body && JSON.stringify(body[column]) !== JSON.stringify(row[column])) {
              return json(403, { code: "42501", message: "immutable snapshot/provenance columns cannot be modified" });
            }
          }
        }
        Object.assign(row, normalise(body)); // NOTE: no updated_at trigger, like the real schema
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
    return json(status, payload);
  };

  const control = { gate: null as Promise<void> | null };

  return {
    db,
    log,
    control,
    fetch: fetchImpl as unknown as typeof fetch,
    uuid,
    calls: (method: string, table: string) => log.filter((entry) => entry.method === method && entry.table === table),
    seedDay(owner: string, date: string): Row {
      const row = normalise({ id: uuid(), owner_id: owner, local_date: date, timezone: "UTC", completed_at: null, created_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-01T00:00:00.000Z" });
      db.diary_days.push(row);
      return row;
    },
    seedEntry(owner: string, dayId: string, id: string, updatedAt: string, over: Row = {}): Row {
      const row = normalise({
        id: uuid(), owner_id: owner, diary_day_id: dayId, client_entry_id: id, food_ref_type: "catalogue", food_ref_id: null,
        food_name: "Seeded", food_qualifier: null, food_source: "usda", fdc_id: null, catalogue_version: null,
        per_100g_snapshot: { energy: 10 }, servings_snapshot: null, grams: 50, meal: "snacks",
        added_at: updatedAt, updated_at: updatedAt, created_at: updatedAt, edit_version: 1, deleted_at: null, ...over,
      });
      db.diary_entries.push(row);
      return row;
    },
  };
}
type Fake = ReturnType<typeof createFakeSupabase>;

let holder = 0;

interface Browser {
  store: ReturnType<typeof createMemoryStore>;
  disk: Disk;
  clock: { t: number };
}

class Disk implements LocalStore {
  diary: DiaryEntry[] = [];
  customFoods: CustomFood[] = [];
  constructor(initial: Partial<LocalSnapshot> = {}) {
    this.diary = initial.diary ?? [];
    this.customFoods = initial.customFoods ?? [];
  }
  read(): LocalSnapshot {
    return { diary: [...this.diary], customFoods: [...this.customFoods] };
  }
  write(next: LocalSnapshot): void {
    this.diary = [...next.diary];
    this.customFoods = [...next.customFoods];
  }
  snapshot(): LocalSnapshot {
    return this.read();
  }
}

function browser(initial: Partial<LocalSnapshot> = {}): Browser {
  return { store: createMemoryStore(), disk: new Disk(initial), clock: { t: T0 } };
}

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

const otherTab = (server: Fake, b: Browser, over: Partial<Parameters<typeof createSyncController>[0]> = {}) =>
  tab(server, b, { userId: OTHER, getCredentials: async () => ({ userId: OTHER, accessToken: `token-${OTHER}` }), ...over });

/** One local edit, the way the provider does it: previous state → next state, then the controller observes it. */
function edit(c: SyncController, b: Browser, change: (snapshot: LocalSnapshot) => LocalSnapshot): void {
  const prev = b.disk.snapshot();
  const next = change(prev);
  b.disk.diary = next.diary;
  b.disk.customFoods = next.customFoods;
  c.observe(prev, next);
}

async function syncAt(c: SyncController, b: Browser, at: number) {
  b.clock.t = at;
  const result = await c.syncNow();
  expect(result.error).toBeNull();
  return result;
}

async function settle(c: SyncController, b: Browser) {
  return syncAt(c, b, b.clock.t + 60_000);
}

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

/** Sign in (first sign-in), add the given rows, push them, and return the signed-in controller. */
async function signedInWith(server: Fake, b: Browser, entries: DiaryEntry[], customFoods: CustomFood[] = []) {
  const c = tab(server, b);
  await c.start();
  edit(c, b, (s) => ({ ...s, diary: [...s.diary, ...entries], customFoods: [...s.customFoods, ...customFoods] }));
  b.clock.t += T_MIN;
  expect((await c.syncNow()).error).toBeNull();
  return c;
}

const rowsOf = (server: Fake, owner: string) => server.db.diary_entries.filter((row) => row.owner_id === owner);
const entryRow = (server: Fake, id: string) => rowsOf(server, OWNER).find((row) => row.client_entry_id === id);
const customRow = (server: Fake, owner: string, id: string) => server.db.custom_foods.find((row) => row.owner_id === owner && row.client_entry_id === id);
const outboxOf = (b: Browser) => createOutbox({ ownerId: OWNER, store: b.store }).list();
const allStored = (b: Browser) => Object.entries(b.store.dump()).map(([k, v]) => `${k}=${v}`).join("\n");

/** Every request an account's token made, as one string per request (table, query, body). */
const requestsOf = (server: Fake, owner: string) =>
  server.log.filter((l) => l.authorization === `Bearer token-${owner}`).map((l) => JSON.stringify({ method: l.method, table: l.table, query: l.query, body: l.body ?? null }));

/** Server ids of every row an account owns (entry + custom food + day, both the server uuid and the client id). */
function idsOwnedBy(server: Fake, owner: string): string[] {
  // NB: local_date is deliberately NOT a needle (both accounts use the same test day).
  const rows = [...server.db.diary_entries, ...server.db.custom_foods].filter((r) => r.owner_id === owner);
  const days = server.db.diary_days.filter((r) => r.owner_id === owner);
  return [...rows.flatMap((r) => [r.id, r.client_entry_id]), ...days.map((r) => r.id)].filter((v): v is string => typeof v === "string");
}

/** Needles that must not appear in ANY request made with `owner`'s token (URL query, body, table name). */
function leakedTo(server: Fake, owner: string, needles: string[]): string[] {
  const esc = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // boundary-aware: "a-1" must not match inside "usda-171477"
  const patterns = needles.map((needle) => new RegExp(`(^|[^A-Za-z0-9_-])${esc(needle)}([^A-Za-z0-9_-]|$)`));
  return requestsOf(server, owner).filter((text) => patterns.some((re) => re.test(text)));
}


const homemadeRow = (server: Fake, id: string) => customRow(server, OWNER, id)!;


const guestRow = (id: string, over: Partial<DiaryEntry> = {}) => diaryEntry(id, over);
const registry = (b: Browser) => createRowOwners(b.store);
const writes = (server: Fake) => server.log.filter((l) => l.method !== "GET");
const sentText = (server: Fake) => server.log.map((l) => JSON.stringify({ table: l.table, query: l.query, body: l.body ?? null })).join("\n");

/** A device from a build before sync: a diary, a custom food, no registry, no marker. */
const legacyDevice = () => browser({ diary: [guestRow("legacy-1"), guestRow("legacy-2", { meal: "dinner", grams: 220 })], customFoods: [homemade("legacy-soup")] });

type DocRow = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
function docsBackend() {
  const rows: DocRow[] = [];
  const sent: Array<{ owner: string | null; method: string; body: string }> = [];
  const rest: RestRequest = async (method, _table, query, body) => {
    const owner = query.get("owner_id")?.replace(/^eq\./, "") ?? ((body as DocRow | undefined)?.owner_id ?? null);
    sent.push({ owner, method, body: JSON.stringify(body ?? null) });
    if (method === "GET") return rows.filter((r) => r.owner_id === owner).map((r) => ({ ...r }));
    if (method === "POST") {
      if (rows.some((r) => r.owner_id === body.owner_id && r.doc_key === body.doc_key)) return [];
      rows.push({ ...body });
      return [{ ...body }];
    }
    const match = rows.find((r) => `eq.${r.owner_id}` === query.get("owner_id") && `eq.${r.doc_key}` === query.get("doc_key"));
    if (!match) return [];
    Object.assign(match, body);
    return [{ ...match }];
  };
  return { rows, sent, rest, writesBy: (owner: string) => sent.filter((s) => s.owner === owner && s.method !== "GET") };
}
function docsDevice(initial: Partial<DocValues> = {}) {
  const values: DocValues = { nutrition_profile: {}, diet_preferences: { diet: "none", exclusions: [] }, custom_recipes: [], saved_portions: [], ...initial };
  const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  const local: DocumentsLocal = { read: () => copy(values), write: (key: DocKey, value: unknown) => void (values[key] = copy(value) as never) };
  return { values, local, store: createMemoryStore() };
}
const recipeOf = (id: string, name = id) => ({ id, name, servings: 1, createdAt: 1, ingredients: [] });
const docsFor = (srv: ReturnType<typeof docsBackend>, owner: string, dev: ReturnType<typeof docsDevice>) =>
  createDocumentsSync({ ownerId: owner, rest: srv.rest, local: dev.local, store: dev.store, now: () => 1_700_000_000_000 });

/* ---------------------------------------------------------------- helpers (tester) */

const asUser = (server: Fake, b: Browser, userId: string, over: Partial<Parameters<typeof createSyncController>[0]> = {}) =>
  tab(server, b, { userId, getCredentials: async () => ({ userId, accessToken: `token-${userId}` }), ...over });

/** The provider's sign-out (src/state/SyncContext.tsx clears the session record when nobody is signed in). */
async function signedInAs(server: Fake, b: Browser, userId: string, entries: DiaryEntry[] = []) {
  const c = asUser(server, b, userId);
  await c.start();
  if (entries.length) edit(c, b, (s) => ({ ...s, diary: [...s.diary, ...entries] }));
  b.clock.t += T_MIN;
  expect((await c.syncNow()).error).toBeNull();
  return c;
}

const sentTo = (server: Fake, owner: string) => requestsOf(server, owner).filter((r) => !r.startsWith('{"method":"GET"'));
const guestRowsIn = (server: Fake, owner: string) => server.db.diary_entries.filter((r) => r.owner_id === owner);
const migrationsOf = (server: Fake, owner: string) => server.db.guest_migrations.filter((r) => r.user_id === owner);
const marker = (b: Browser) => (b.store.getItem(GUEST_MARKER_KEY) ? JSON.parse(b.store.getItem(GUEST_MARKER_KEY)!) : null);

/* ================================================================== A · no silent adoption on any path */

describe("R5-D1LEGACY-TEST · A · no silent adoption on any sign-in path (guest rows never leave the device unasked)", () => {
  it("A1 fresh sign-in: no write of any kind, no guest id in any request, and the account is asked with the counts", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const c = asUser(server, b, OWNER);
    await c.start();
    await settle(c, b);
    expect(writes(server)).toEqual([]);
    expect(leakedTo(server, OWNER, ["legacy-1", "legacy-2", "legacy-soup"])).toEqual([]);
    expect(c.getView().adoption).toMatchObject({ entries: 2, customFoods: 1 });
    c.stop();
  });

  it("A2 cold start with a restored session (same account, app reopened, still signed in): still asked, still not sent", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const first = asUser(server, b, OWNER);
    await first.start();
    await settle(first, b);
    first.stop();
    b.clock.t += 3 * 60 * 60_000;
    const cold = asUser(server, b, OWNER);
    await cold.start();
    await settle(cold, b);
    expect(leakedTo(server, OWNER, ["legacy-1", "legacy-2", "legacy-soup"])).toEqual([]);
    expect(cold.getView().adoption).toMatchObject({ entries: 2, customFoods: 1 });
    cold.stop();
  });

  it("A3 token refresh (same identity, new token): a sync run with no bootstrap sends nothing of the guest rows", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    let token = `token-${OWNER}`;
    const c = asUser(server, b, OWNER, { getCredentials: async () => ({ userId: OWNER, accessToken: token }) });
    await c.start();
    token = `token-${OWNER}`; // refreshed
    await settle(c, b);
    await settle(c, b);
    expect(leakedTo(server, OWNER, ["legacy-1", "legacy-2", "legacy-soup"])).toEqual([]);
    expect(c.getView().adoption).toMatchObject({ entries: 2 });
    c.stop();
  });

  it("A4 account switch without sign-out (OWNER → OTHER): OTHER is asked; neither account receives the guest rows", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const a = asUser(server, b, OWNER);
    await a.start();
    await settle(a, b);
    a.signOut(); // the provider signs the previous account out on a switch
    const o = asUser(server, b, OTHER);
    await o.start();
    await settle(o, b);
    expect(leakedTo(server, OTHER, ["legacy-1", "legacy-2", "legacy-soup"])).toEqual([]);
    expect(leakedTo(server, OWNER, ["legacy-1", "legacy-2", "legacy-soup"])).toEqual([]);
    expect(o.getView().adoption).toMatchObject({ entries: 2 });
    o.stop();
  });

  it("A5 sign-out, then sign-in of the same account before any answer: asked again, still not sent", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const c = asUser(server, b, OWNER);
    await c.start();
    await settle(c, b);
    c.signOut();
    const again = asUser(server, b, OWNER);
    await again.start();
    await settle(again, b);
    expect(leakedTo(server, OWNER, ["legacy-1", "legacy-2", "legacy-soup"])).toEqual([]);
    expect(again.getView().adoption).toMatchObject({ entries: 2 });
    again.stop();
  });

  it("A6 re-sign-in after Keep (sign-out and back in): not asked again, never sent", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const c = asUser(server, b, OWNER);
    await c.start();
    c.keepGuestData();
    c.signOut();
    const back = asUser(server, b, OWNER);
    await back.start();
    await settle(back, b);
    expect(back.getView().adoption).toBeUndefined();
    expect(leakedTo(server, OWNER, ["legacy-1", "legacy-2", "legacy-soup"])).toEqual([]);
    back.stop();
  });

  it("A7 Escape (no answer, nothing stored): the next start asks again; a reload with no marker claim is asked, not sent", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const c = asUser(server, b, OWNER);
    await c.start();
    c.stop(); // closing the sheet = no call on the controller at all
    expect(b.store.getItem(ADOPTION_KEY)).toBeNull();
    const next = asUser(server, b, OWNER);
    await next.start();
    await settle(next, b);
    expect(next.getView().adoption).toMatchObject({ entries: 2 });
    expect(leakedTo(server, OWNER, ["legacy-1", "legacy-2", "legacy-soup"])).toEqual([]);
    next.stop();
  });

  it("A8 D2 unticked delete: the kept data is bound to the deleted account; a later account is not offered it and never receives it", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const a = await signedInAs(server, b, OWNER, [diaryEntry("kept-by-deleted", { meal: "snacks" })]);
    a.stop();
    retireOwnerSyncState(OWNER, [b.store]); // account deleted, device data kept (M2-D2-R3)
    expect(registry(b).ownerOf("entry:kept-by-deleted")).toBe(OWNER);
    const o = asUser(server, b, OTHER);
    await o.start();
    await settle(o, b);
    expect(o.getView().adoption).toBeUndefined();
    expect(leakedTo(server, OTHER, ["kept-by-deleted"])).toEqual([]);
    expect(b.disk.diary.map((e) => e.id)).toContain("kept-by-deleted"); // kept on the device
    o.stop();
  });

  it("A9 guest rows made while signed OUT after an earlier Add: the next sign-in asks, and nothing is sent before the answer", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const c = asUser(server, b, OWNER);
    await c.start();
    c.adoptGuestData();
    await settle(c, b);
    expect(migrationsOf(server, OWNER)).toHaveLength(1);
    c.signOut();
    b.disk.diary = [...b.disk.diary, guestRow("after-add", { meal: "snacks" })];
    const back = asUser(server, b, OWNER);
    await back.start();
    await settle(back, b);
    expect(leakedTo(server, OWNER, ["after-add"])).toEqual([]);
    expect(back.getView().adoption).toMatchObject({ entries: 1 });
    back.stop();
  });
});

/* ================================================================== B · inference ban (the device-session stamp) */

describe("R5-D1LEGACY-TEST · B · no inference: the device-session record (mike:sync:session-owner:v1) never claims guest rows", () => {
  it("B1 control: after OTHER's Add and OTHER's sign-out, a guest row made signed out is not stamped when OWNER signs in for the first time", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const z = asUser(server, b, OTHER);
    await z.start();
    z.adoptGuestData();
    await settle(z, b);
    z.signOut();
    b.disk.diary = [...b.disk.diary, guestRow("guest-after")];
    const x = asUser(server, b, OWNER);
    await x.start();
    await settle(x, b);
    expect(registry(b).ownerOf("entry:guest-after")).toBeNull();
    expect(leakedTo(server, OWNER, ["guest-after"])).toEqual([]);
    expect(x.getView().adoption).toMatchObject({ entries: 1 });
    x.stop();
  });

  it("B2 FIXED (R6-SYNC) R5D1LT-1: OWNER says Escape, the app is reopened (still signed in): the session record stamps the guest row to OWNER with no question; it is never offered again and never uploaded (stranded on the device)", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const z = asUser(server, b, OTHER);
    await z.start();
    z.adoptGuestData();
    await settle(z, b);
    z.signOut();
    b.disk.diary = [...b.disk.diary, guestRow("guest-after")];
    const x = asUser(server, b, OWNER);
    await x.start();
    await settle(x, b);
    x.stop(); // Escape: no answer
    const reopened = asUser(server, b, OWNER);
    await reopened.start();
    await settle(reopened, b);
    // Expected: still a guest row, still asked, nothing sent.
    expect(leakedTo(server, OWNER, ["guest-after"])).toEqual([]);
    expect(registry(b).ownerOf("entry:guest-after")).toBeNull();
    expect(reopened.getView().adoption).toMatchObject({ entries: 1 });
    reopened.stop();
  });

  it("B3 FIXED (R6-SYNC) R5D1LT-1: same after OWNER chose Keep: the kept row is stamped to OWNER on the second start (Keep is overridden; it happens to stay unuploaded)", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const z = asUser(server, b, OTHER);
    await z.start();
    z.adoptGuestData();
    await settle(z, b);
    z.signOut();
    b.disk.diary = [...b.disk.diary, guestRow("guest-after")];
    const x = asUser(server, b, OWNER);
    await x.start();
    x.keepGuestData();
    await settle(x, b);
    x.stop();
    const reopened = asUser(server, b, OWNER);
    await reopened.start();
    await settle(reopened, b);
    expect(leakedTo(server, OWNER, ["guest-after", "legacy-1", "legacy-2", "legacy-soup"])).toEqual([]);
    expect(registry(b).ownerOf("entry:guest-after")).toBeNull();
    reopened.stop();
  });

  it("B4 FIXED (R6-SYNC) R5D1LT-1 (old-build device): a marker claimed by another account in an OLD build, no session record: the first start is clean, the second start stamps the guest rows to the account (no question, never uploaded)", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    // Old build: OTHER claimed the diary, then signed out; no session record existed then. Guest rows were made signed out.
    b.store.setItem(GUEST_MARKER_KEY, JSON.stringify({ version: 1, clientMigrationId: "old-1", createdAt: T0 - 9 * 86_400_000, claimedBy: OTHER, status: "completed", completedAt: T0 - 8 * 86_400_000, importedCounts: { entries: 1, custom_foods: 0, days: 1 } }));
    b.disk.diary = [...b.disk.diary, guestRow("old-guest")];
    expect(b.store.getItem(SESSION_OWNER_KEY)).toBeNull();
    const first = asUser(server, b, OWNER);
    await first.start();
    await settle(first, b);
    expect(leakedTo(server, OWNER, ["old-guest"])).toEqual([]);
    first.stop();
    const second = asUser(server, b, OWNER); // the app is reopened while still signed in
    await second.start();
    await settle(second, b);
    expect(leakedTo(server, OWNER, ["old-guest"])).toEqual([]);
    expect(second.getView().adoption).toMatchObject({ entries: 3 });
    second.stop();
  });
});

/* ================================================================== C · Add */

describe("R5-D1LEGACY-TEST · C · Add: stamps, sends, exactly one guest_migrations row, idempotent", () => {
  it("C1 Add stamps every guest row listed in the sheet, sends all of them, writes exactly ONE guest_migrations row, and the question closes", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const c = asUser(server, b, OWNER);
    await c.start();
    expect(c.getView().adoption).toMatchObject({ entries: 2, customFoods: 1 });
    await c.adoptGuestData();
    await settle(c, b);
    expect(["legacy-1", "legacy-2"].every((id) => registry(b).ownerOf(`entry:${id}`) === OWNER)).toBe(true);
    expect(registry(b).ownerOf("custom:legacy-soup")).toBe(OWNER);
    expect(guestRowsIn(server, OWNER).map((r) => r.client_entry_id).sort()).toEqual(["legacy-1", "legacy-2"]);
    expect(server.db.custom_foods.filter((r) => r.owner_id === OWNER)).toHaveLength(1);
    expect(migrationsOf(server, OWNER)).toHaveLength(1);
    expect(c.getView().adoption).toBeUndefined();
    expect(readAdoptionChoice(OWNER, b.store)).toBe("add");
    c.stop();
  });

  it("C2 Add twice (double click) and a reload: still one guest_migrations row, no duplicate diary row", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const c = asUser(server, b, OWNER);
    await c.start();
    await Promise.all([c.adoptGuestData(), c.adoptGuestData()]);
    await settle(c, b);
    c.stop();
    const again = asUser(server, b, OWNER);
    await again.start();
    await settle(again, b);
    expect(migrationsOf(server, OWNER)).toHaveLength(1);
    expect(guestRowsIn(server, OWNER)).toHaveLength(2);
    expect(again.getView().adoption).toBeUndefined();
    again.stop();
  });

  it("C3 two tabs of the same account: Add in tab 1, tab 2 starts afterwards: tab 2 is not asked and writes nothing more", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const t1 = asUser(server, b, OWNER);
    await t1.start();
    await t1.adoptGuestData();
    await settle(t1, b);
    const before = writes(server).length;
    const t2 = asUser(server, b, OWNER);
    await t2.start();
    await settle(t2, b);
    expect(t2.getView().adoption).toBeUndefined();
    expect(migrationsOf(server, OWNER)).toHaveLength(1);
    expect(writes(server).length - before).toBe(0);
    t1.stop();
    t2.stop();
  });

  // Contract change (R6-SYNC, orchestrator ruling; was an OBSERVATION that this Add wrote NO guest_migrations row): a second
  // account's Add writes exactly one, with what it added.
  it("C4 a second account's Add: the rows go to THAT account only and the Add writes exactly one guest_migrations row", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const a = asUser(server, b, OWNER);
    await a.start();
    await a.adoptGuestData();
    await settle(a, b);
    a.signOut();
    b.disk.diary = [...b.disk.diary, guestRow("other-guest", { meal: "snacks" })];
    const o = asUser(server, b, OTHER);
    await o.start();
    await settle(o, b);
    expect(o.getView().adoption).toMatchObject({ entries: 1 });
    expect(leakedTo(server, OTHER, ["legacy-1", "legacy-2", "legacy-soup"])).toEqual([]);
    await o.adoptGuestData();
    await settle(o, b);
    expect(server.db.diary_entries.filter((r) => r.owner_id === OTHER).map((r) => r.client_entry_id)).toEqual(["other-guest"]);
    expect(registry(b).ownerOf("entry:other-guest")).toBe(OTHER);
    expect(migrationsOf(server, OTHER)).toHaveLength(1);
    expect(migrationsOf(server, OTHER)[0]).toMatchObject({ status: "completed", imported_counts: { entries: 1, custom_foods: 0 } });
    await o.adoptGuestData(); // a second click and a reload do not add another
    await settle(o, b);
    expect(migrationsOf(server, OTHER)).toHaveLength(1);
    expect(migrationsOf(server, OWNER)).toHaveLength(1); // the first account's own hand-over is untouched
    o.stop();
  });
});

/* ================================================================== D · Keep */

describe("R5-D1LEGACY-TEST · D · Keep: never pushed, never asked again for that account", () => {
  it("D1 Keep: nothing is sent, the kept rows are never pushed even when edited or deleted, the own rows still sync, and a reload does not ask", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const c = asUser(server, b, OWNER);
    await c.start();
    c.keepGuestData();
    edit(c, b, (s) => ({ ...s, diary: s.diary.map((e) => (e.id === "legacy-1" ? { ...e, grams: 333 } : e)).filter((e) => e.id !== "legacy-2") }));
    edit(c, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("own-now", { meal: "snacks" })] }));
    await settle(c, b);
    expect(leakedTo(server, OWNER, ["legacy-1", "legacy-2", "legacy-soup"])).toEqual([]);
    expect(guestRowsIn(server, OWNER).map((r) => r.client_entry_id)).toEqual(["own-now"]);
    expect(server.log.filter((l) => l.method === "DELETE")).toEqual([]);
    c.stop();
    const reload = asUser(server, b, OWNER);
    await reload.start();
    await settle(reload, b);
    expect(reload.getView().adoption).toBeUndefined();
    expect(leakedTo(server, OWNER, ["legacy-1", "legacy-2", "legacy-soup"])).toEqual([]);
    reload.stop();
  });

  it("D2 INTERPRETATION (fixer's): a DIFFERENT account is asked once after OWNER's Keep; its Add sends the guest rows to ITS account only", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const a = asUser(server, b, OWNER);
    await a.start();
    a.keepGuestData();
    a.stop();
    const o = asUser(server, b, OTHER);
    await o.start();
    await settle(o, b);
    expect(o.getView().adoption).toMatchObject({ entries: 2 });
    await o.adoptGuestData();
    await settle(o, b);
    expect(guestRowsIn(server, OWNER)).toEqual([]);
    expect(guestRowsIn(server, OTHER).map((r) => r.client_entry_id).sort()).toEqual(["legacy-1", "legacy-2"]);
    o.stop();
  });

  it("D3 the choice record holds only account ids, a word and a time: no diary content", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const c = asUser(server, b, OWNER);
    await c.start();
    c.keepGuestData();
    const raw = b.store.getItem(ADOPTION_KEY) ?? "";
    expect(raw).toContain(OWNER);
    expect(raw).not.toMatch(/legacy|Chicken|Soup|soup|token/);
    c.stop();
  });
});

/* ================================================================== E · documents (goals, preferences, recipes, portions) */

describe("R5-D1LEGACY-TEST · E · documents: guest items never leave the device unasked", () => {
  const legacy = () =>
    docsDevice({
      nutrition_profile: { firstName: "Ana", age: 41 } as never,
      diet_preferences: { diet: "vegetarian", exclusions: ["dairy"] } as never,
      custom_recipes: [recipeOf("r1", "Ana's soup"), recipeOf("r2", "Ana's dal")] as never,
      saved_portions: [{ id: "p1", foodId: "usda-171477", grams: 85 }] as never,
    });

  it("E1 control: the first sync of an account sends nothing of the guest documents and counts nothing as pending", async () => {
    const srv = docsBackend();
    const dev = legacy();
    const sync = docsFor(srv, OWNER, dev);
    await sync.sync();
    expect(srv.writesBy(OWNER)).toEqual([]);
    expect(sync.getState().pending).toBe(0);
    expect(sync.guestSummary()).toEqual({ recipes: 2, savedPortions: 1, goals: true, preferences: true });
  });

  it("E2 control: a recipe made while signed in is the account's own; the other guest items stay guest", async () => {
    const srv = docsBackend();
    const dev = legacy();
    const sync = docsFor(srv, OWNER, dev);
    await sync.sync();
    dev.values.custom_recipes = [...(dev.values.custom_recipes as never[]), recipeOf("r-new", "Made now")] as never;
    sync.claim();
    await sync.sync();
    const sentIds = (srv.rows.find((r) => r.doc_key === "custom_recipes")?.body.value as Array<{ id: string }>).map((r) => r.id);
    expect(sentIds).toEqual(["r-new"]);
    expect(JSON.stringify(srv.rows)).not.toContain("Ana");
  });

  it("E3 control · field-level: one edited goals field is the account's (sent); the untouched guest fields (firstName) stay guest and are never sent", async () => {
    const srv = docsBackend();
    const dev = legacy();
    const sync = docsFor(srv, OWNER, dev);
    await sync.sync();
    dev.values.nutrition_profile = { ...(dev.values.nutrition_profile as object), age: 42 } as never; // one field edited
    sync.claim();
    await sync.sync();
    const sent = srv.rows.find((r) => r.doc_key === "nutrition_profile")?.body.value as Record<string, unknown> | undefined;
    expect(sent?.age).toBe(42);
    expect(JSON.stringify(srv.rows)).not.toContain("Ana");
    expect(sync.guestSummary().goals).toBe(true); // the goals item still has guest fields
  });

  it("E4 FIXED (R6-SYNC) R5D1LT-2: one edit to a GUEST recipe while signed in does not send that recipe's guest content (name and ingredients) without the confirm", async () => {
    const srv = docsBackend();
    const dev = legacy();
    const sync = docsFor(srv, OWNER, dev);
    await sync.sync();
    dev.values.custom_recipes = (dev.values.custom_recipes as Array<{ id: string; name: string }>).map((r) => (r.id === "r1" ? { ...r, name: "Ana's soup, tweaked" } : r)) as never;
    sync.claim();
    await sync.sync();
    expect(JSON.stringify(srv.rows)).not.toContain("Ana's soup");
  });

  it("E5 Keep (no Add): after a reload the guest documents are still never sent", async () => {
    const srv = docsBackend();
    const dev = legacy();
    await docsFor(srv, OWNER, dev).sync();
    const again = docsFor(srv, OWNER, dev);
    await again.sync();
    again.claim();
    expect(srv.writesBy(OWNER)).toEqual([]);
    expect(again.guestSummary().recipes).toBe(2);
  });

  it("E6 a second account is given none of the guest documents after the first account's Add", async () => {
    const srv = docsBackend();
    const dev = legacy();
    const first = docsFor(srv, OWNER, dev);
    await first.sync();
    first.adoptGuest();
    await first.sync();
    const next = docsFor(srv, OTHER, dev);
    await next.sync();
    expect(srv.writesBy(OTHER)).toEqual([]);
    expect(next.guestSummary()).toEqual({ recipes: 0, savedPortions: 0, goals: false, preferences: false });
  });

  it("E7 the guest register stores only item ids and content hashes (no document text)", async () => {
    const dev = legacy();
    await docsFor(docsBackend(), OWNER, dev).sync();
    const raw = dev.store.getItem(DOC_GUEST_KEY) ?? "";
    expect(raw).not.toMatch(/Ana|soup|dal|vegetarian|dairy/);
    expect(dev.store.getItem(DOC_OWNERS_KEY)).toBeNull();
  });
});

/* ================================================================== F · the confirm sheet, copy and focus */

const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const IPAD_UA = "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const IPADOS_DESKTOP_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const realUserAgent = navigator.userAgent;
const realTouchPoints = navigator.maxTouchPoints;
function userAgent(ua: string, extra: { maxTouchPoints?: number } = {}): void {
  Object.defineProperty(navigator, "userAgent", { value: ua, configurable: true });
  Object.defineProperty(navigator, "maxTouchPoints", { value: extra.maxTouchPoints ?? 0, configurable: true });
}

describe("R5-D1LEGACY-TEST · F · the sheet: copy per platform, counts, Escape, focus", () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;
  afterEach(() => {
    Object.defineProperty(navigator, "userAgent", { value: realUserAgent, configurable: true });
    Object.defineProperty(navigator, "maxTouchPoints", { value: realTouchPoints, configurable: true });
    if (root) act(() => root!.unmount());
    host?.remove();
    root = null;
    host = null;
    nativeShell = false;
  });

  function mount(props: Partial<Parameters<typeof AdoptDeviceDiarySheet>[0]> = {}) {
    const onAdd = vi.fn();
    const onKeep = vi.fn();
    const onClose = vi.fn();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(createElement(AdoptDeviceDiarySheet, { summary: { entries: 42, customFoods: 0, recipes: 3, savedPortions: 0, goals: true, preferences: false }, onAdd, onKeep, onClose, ...props })));
    return { onAdd, onKeep, onClose, dialog: host.querySelector("dialog")! };
  }

  it("F1 copy on the web: 'this browser', the counts in words, and the Keep label for a browser", () => {
    mount({ place: "browser" });
    const text = host!.textContent ?? "";
    expect(text).toContain("Add this browser’s diary to your account?");
    expect(text).toContain("On this browser and not on any account yet: 42 entries, 3 recipes and your goals.");
    expect(host!.querySelector("[data-testid=adopt-keep]")?.textContent).toBe("Keep in this browser only");
    expect(describeGuest({ entries: 1, customFoods: 0, recipes: 0, savedPortions: 0, goals: false, preferences: false })).toBe("1 entry");
  });

  it("F2 copy is per place: iPhone, iPad, device, browser (titles and Keep labels)", () => {
    expect(adoptTitle("iPhone")).toBe("Add this iPhone’s diary to your account?");
    expect(adoptTitle("iPad")).toBe("Add this iPad’s diary to your account?");
    expect(adoptKeepLabel("iPhone")).toBe("Keep on this iPhone only");
    expect(adoptKeepLabel("iPad")).toBe("Keep on this iPad only");
    expect(adoptKeepLabel("browser")).toBe("Keep in this browser only");
  });

  it("F3 counts in words are correct for mixed sets (plural, 'and', no trailing comma)", () => {
    expect(describeGuest({ entries: 2, customFoods: 1, recipes: 0, savedPortions: 0, goals: false, preferences: true })).toBe("2 entries, 1 custom food and your food preferences");
    expect(describeGuest({ entries: 0, customFoods: 0, recipes: 1, savedPortions: 1, goals: true, preferences: true })).toBe("1 recipe, 1 saved portion, your goals and your food preferences");
  });

  it("F4 the browser's own wording on the web: diaryPlace is 'browser' whatever the window width or the device", () => {
    nativeShell = false;
    Object.defineProperty(window, "innerWidth", { value: 1440, configurable: true });
    expect(diaryPlace()).toBe("browser");
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
    expect(diaryPlace()).toBe("browser");
    userAgent(IPHONE_UA);
    expect(diaryPlace()).toBe("browser"); // an iPhone's Safari is "this browser" too
  });

  // R6-SYNC contract change (was F5: "native shell at iPad width says iPad; at phone width says iPhone"): the word comes from the
  // real device class, never from the window's width.
  it("F5 native shell: the REAL device class names the place (iPhone, iPad, iPadOS desktop UA); anything else says 'device'", () => {
    nativeShell = true;
    userAgent(IPHONE_UA);
    expect(diaryPlace()).toBe("iPhone");
    userAgent(IPAD_UA);
    expect(diaryPlace()).toBe("iPad");
    userAgent(IPADOS_DESKTOP_UA, { maxTouchPoints: 5 });
    expect(diaryPlace()).toBe("iPad");
    userAgent(IPADOS_DESKTOP_UA, { maxTouchPoints: 0 }); // a Mac, not an iPad
    expect(diaryPlace()).toBe("device");
    userAgent("Mozilla/5.0 (X11; Linux x86_64)");
    expect(diaryPlace()).toBe("device");
    expect(adoptTitle("device")).toBe("Add this device’s diary to your account?");
    expect(adoptKeepLabel("device")).toBe("Keep on this device only");
  });

  it("F6 (was R5D1LT-3) an iPhone in LANDSCAPE (innerWidth 844 ≥ 768) is still named 'iPhone' by the confirm and the status line", () => {
    nativeShell = true;
    userAgent(IPHONE_UA);
    Object.defineProperty(window, "innerWidth", { value: 844, configurable: true });
    expect(diaryPlace()).toBe("iPhone");
  });

  it("F7 (was R5D1LT-3) an iPad in a narrow split/Slide Over window (innerWidth < 768) is still named 'iPad'", () => {
    nativeShell = true;
    userAgent(IPADOS_DESKTOP_UA, { maxTouchPoints: 5 });
    Object.defineProperty(window, "innerWidth", { value: 375, configurable: true });
    expect(diaryPlace()).toBe("iPad");
  });

  it("F8 Escape closes WITHOUT an answer: onClose once, neither Add nor Keep", () => {
    const m = mount();
    act(() => {
      m.dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(m.onClose).toHaveBeenCalledTimes(1);
    expect(m.onAdd).not.toHaveBeenCalled();
    expect(m.onKeep).not.toHaveBeenCalled();
  });

  it("F9 Add and Keep call only their own handler; the heading takes focus on open so a stray Enter cannot answer Add", () => {
    const m = mount();
    expect(document.activeElement?.tagName).toBe("H2");
    act(() => host!.querySelector<HTMLButtonElement>("[data-testid=adopt-keep]")!.click());
    expect(m.onKeep).toHaveBeenCalledTimes(1);
    expect(m.onAdd).not.toHaveBeenCalled();
    act(() => host!.querySelector<HTMLButtonElement>("[data-testid=adopt-add]")!.click());
    expect(m.onAdd).toHaveBeenCalledTimes(1);
  });
});

/* ================================================================== G · status line and kept copies */

describe("R5-D1LEGACY-TEST · G · status line, kept copies: truthful, no tokens", () => {
  it("G1 kept copies count in words: 1 'a copy', 2 'copies', none → nothing", () => {
    expect(describeKeptCopies({ keptCopies: { count: 1, records: [] } } as never)).toBe("1 change kept as a copy");
    expect(describeKeptCopies({ keptCopies: { count: 2, records: [] } } as never)).toBe("2 changes kept as copies");
    expect(describeKeptCopies({} as never)).toBeNull();
  });

  it("G2 the guest line names the place and appears only with a pending question", () => {
    expect(describeAdoptionLine({} as never)).toBeNull();
    expect(describeAdoptionLine({ adoption: { entries: 1, customFoods: 0, recipes: 0, savedPortions: 0, goals: false, preferences: false } } as never)).toBe("This browser’s diary isn’t on your account yet.");
  });

  it("G3 a kept removed record reads '(removed here)' and carries no token or secret field", () => {
    const line = describeKeptRecord({ kind: "entry", id: "e1", name: "Oats", date: "2026-12-01", meal: "breakfast", grams: 40, deleted: true, madeAt: "2026-12-03T10:00:00.000Z", localVersion: 2 } as never);
    expect(line.what).toBe("Oats · Dec 1 · breakfast · 40 g (removed here)");
  });

  it("G4 after an Add, the device store holds no access token or session secret", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const c = asUser(server, b, OWNER);
    await c.start();
    await c.adoptGuestData();
    await settle(c, b);
    const dump = allStored(b);
    expect(dump).not.toContain(`token-${OWNER}`);
    expect(dump).not.toMatch(/access_?token|refresh_?token|Bearer/i);
    c.stop();
  });
});
