import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  ADOPTION_KEY,
  DOC_GUEST_KEY,
  DOC_OWNERS_KEY,
  GUEST_MARKER_KEY,
  createDocumentsSync,
  createLeaseLock,
  createMemoryStore,
  createRowOwners,
  createSyncController,
  readAdoptionChoice,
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
import { AdoptDeviceDiarySheet, adoptKeepLabel, adoptTitle, describeGuest } from "../src/components/AdoptDeviceDiarySheet";
import { describeAdoptionLine, describeKeptCopies, describeKeptRecord } from "../src/components/SyncStatus";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { SyncProvider } from "../src/state/SyncContext";
import { getFoodResolver } from "../src/lib/foods";
import type { CustomFood, DiaryEntry } from "../src/lib/storage";

/* R5-D1LEGACY · guest data is never adopted silently (orchestrator decision 2026-12-03):
 *   "Items on the device with no owner (from builds before sync) are treated as GUEST data. The first account to sign in after
 *   upgrade gets a one-time confirm: 'Add this iPhone's diary to your account?' (Add / Keep on this iPhone only). Never
 *   auto-adopt silently, and never assign by inference from other sync data."
 * Harness copied from sync-r5-s02.test.tsx (not shared): in-memory PostgREST double, no network, no real account. */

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

/* ================================================================== 1 · no path adopts guest data silently */

describe("R5-D1LEGACY · NO silent adoption: a sign-in never takes the guest diary", () => {
  it("first sign-in on a device with a guest diary: nothing is sent, no guest_migrations row, the diary is not claimed, and the view asks with the counts", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const c = tab(server, b);
    await c.start();
    await settle(c, b);
    expect(writes(server)).toEqual([]);
    expect(server.db.diary_entries).toEqual([]);
    expect(server.db.custom_foods).toEqual([]);
    expect(server.db.guest_migrations).toEqual([]);
    expect(JSON.parse(b.store.dump()[GUEST_MARKER_KEY] ?? "null")?.claimedBy ?? null).toBeNull();
    expect(c.getView().adoption).toMatchObject({ entries: 2, customFoods: 1, recipes: 0, goals: false });
    expect(c.getView().roundTripConfirmed).toBe(true); // the account itself syncs; the guest diary just is not part of it
    expect(c.getView().migration).toBe("none");
    expect(registry(b).ownerOf("entry:legacy-1")).toBeNull();
    c.stop();
  });

  it("reload, a second tab, a manual Sync now and the 60 s pass still send nothing of it", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const first = tab(server, b);
    const second = tab(server, b);
    await Promise.all([first.start(), second.start()]);
    await syncAt(first, b, T0 + 2 * T_MIN);
    await syncAt(second, b, T0 + 4 * T_MIN);
    first.stop();
    second.stop();
    const reload = tab(server, b);
    await reload.start();
    await syncAt(reload, b, T0 + 6 * T_MIN);
    await reload.syncNow();
    expect(writes(server)).toEqual([]);
    expect(reload.getView().adoption).toMatchObject({ entries: 2, customFoods: 1 }); // still waiting for an answer
    reload.stop();
  });

  it("no inference from another account's sync state: `mike:sync:state:v1:<A>` and A's session record on the device do not give B the rows", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    // The previous build synced the diary for A (its engine state is still here), and A's session record stands.
    b.store.setItem(`mike:sync:state:v1:${OWNER}`, "{}");
    b.store.setItem(SESSION_OWNER_KEY, JSON.stringify({ version: 1, ownerId: OWNER, at: T0 - 1000 }));
    const bTab = otherTab(server, b);
    await bTab.start();
    await settle(bTab, b);
    expect(requestsOf(server, OTHER).filter((r) => !r.startsWith('{"method":"GET"'))).toEqual([]);
    expect(leakedTo(server, OTHER, ["legacy-1", "legacy-2", "legacy-soup"])).toEqual([]);
    expect(registry(b).ownerOf("entry:legacy-1")).not.toBe(OTHER);
    expect(bTab.getView().adoption).toMatchObject({ entries: 2 });
    bTab.stop();
  });

  // R6-SYNC contract change (was: "the device session record (S-02-R5) stamps a killed tab's rows to THAT account only"): the
  // session record is gone (R5D1LT-1: it assigned unowned rows by inference). A row with no stamp is guest data for whoever
  // starts next; a row made through the app while signed in carries its owner from creation (tests/sync-r6-sync.test.tsx).
  it("a row nobody stamped is guest data for the account that starts next: no session record assigns it, nothing is sent, and the sheet asks", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const a = await signedInWith(server, b, [diaryEntry("a-food")]); // A hands over an (empty) diary: the marker is A's
    a.stop();
    b.disk.diary = [...b.disk.diary, diaryEntry("a-killed", { meal: "snacks" })]; // a row no stamp ever reached
    expect(b.store.getItem(SESSION_OWNER_KEY)).toBeNull(); // the retired record is never written
    b.clock.t += 2 * 60 * 60_000;
    const next = otherTab(server, b);
    await next.start();
    await settle(next, b);
    expect(registry(b).ownerOf("entry:a-killed")).toBeNull();
    expect(leakedTo(server, OTHER, ["a-killed", "a-food"])).toEqual([]);
    expect(next.getView().adoption).toMatchObject({ entries: 1 });
    next.stop();
    const again = tab(server, b); // and the account whose tab it was does not get it by inference either
    await again.start();
    await settle(again, b);
    expect(registry(b).ownerOf("entry:a-killed")).toBeNull();
    expect(leakedTo(server, OWNER, ["a-killed"])).toEqual([]);
    expect(again.getView().adoption).toMatchObject({ entries: 1 });
    again.stop();
  });

  it("rows made while signed in are stamped and sync with no question, while the guest rows still wait", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const c = tab(server, b);
    await c.start();
    edit(c, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("made-now", { meal: "snacks" })] }));
    await settle(c, b);
    expect(registry(b).ownerOf("entry:made-now")).toBe(OWNER);
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id)).toEqual(["made-now"]);
    expect(c.getView().adoption).toMatchObject({ entries: 2, customFoods: 1 }); // the new row is not counted as guest data
    c.stop();
  });

  it("a row an account pulled from its own account is its own, not guest data (the account's rows are never offered back)", async () => {
    const server = createFakeSupabase();
    const day = server.seedDay(OWNER, DAY);
    server.seedEntry(OWNER, day.id, "from-account", "2026-12-01T09:00:00.000Z", { food_name: "Oats" });
    const b = browser();
    const c = tab(server, b);
    await c.start();
    await settle(c, b);
    expect(b.disk.diary.map((e) => e.id)).toEqual(["from-account"]);
    expect(registry(b).ownerOf("entry:from-account")).toBe(OWNER);
    expect(c.getView().adoption).toBeUndefined();
    c.stop();
  });

  it("rows made while signed OUT (after the account signed out) are guest data again: asked, not carried", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("kept")]);
    c.signOut();
    b.disk.diary = [...b.disk.diary, diaryEntry("signed-out-add", { meal: "snacks" })];
    const again = tab(server, b);
    await again.start();
    await settle(again, b);
    expect(entryRow(server, "signed-out-add")).toBeUndefined();
    expect(again.getView().adoption).toMatchObject({ entries: 1 });
    again.stop();
  });
});

/* ================================================================== 2 · Add */

describe("R5-D1LEGACY · Add", () => {
  it("stamps every guest row to the account, sends it as the first-sign-in union with exactly ONE guest_migrations row, and closes the question", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const c = tab(server, b);
    await c.start();
    await c.adoptGuestData();
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id).sort()).toEqual(["legacy-1", "legacy-2"]);
    expect(server.db.custom_foods.map((f) => f.client_entry_id)).toEqual(["legacy-soup"]);
    expect(server.db.guest_migrations).toHaveLength(1);
    expect(server.db.guest_migrations[0]).toMatchObject({ user_id: OWNER, status: "completed", imported_counts: { entries: 2, custom_foods: 1 } });
    for (const key of ["entry:legacy-1", "entry:legacy-2", "custom:legacy-soup"]) expect(registry(b).ownerOf(key)).toBe(OWNER);
    expect(c.getView().adoption).toBeUndefined();
    expect(c.getView()).toMatchObject({ roundTripConfirmed: true, migration: "completed", pendingCount: 0 });
    expect(readAdoptionChoice(OWNER, b.store)).toBe("add");
    c.stop();
    // A reload and a second tab: nothing is asked again, nothing is duplicated.
    const reload = tab(server, b);
    const other = tab(server, b);
    await Promise.all([reload.start(), other.start()]);
    expect(reload.getView().adoption).toBeUndefined();
    expect(server.db.guest_migrations).toHaveLength(1);
    expect(rowsOf(server, OWNER)).toHaveLength(2);
    reload.stop();
    other.stop();
  });

  it("a diary row of the account that is also on the device is merged, not duplicated and not counted as the hand-over", async () => {
    const server = createFakeSupabase();
    const day = server.seedDay(OWNER, DAY);
    server.seedEntry(OWNER, day.id, "account-1", "2026-12-01T09:00:00.000Z", { food_name: "Oats" });
    const b = browser({ diary: [guestRow("legacy-1")] });
    const c = tab(server, b);
    await c.start();
    expect(c.getView().adoption).toMatchObject({ entries: 1 }); // the account's own row is not guest data
    await c.adoptGuestData();
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id).sort()).toEqual(["account-1", "legacy-1"]);
    expect(server.db.guest_migrations[0]).toMatchObject({ imported_counts: { entries: 1, custom_foods: 0 } });
    c.stop();
  });

  it("Add by one account takes the device's guest diary for good: the next account is neither offered it nor sent it", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const a = tab(server, b);
    await a.start();
    await a.adoptGuestData();
    a.signOut();
    const next = otherTab(server, b);
    await next.start();
    await settle(next, b);
    expect(next.getView().adoption).toBeUndefined();
    expect(leakedTo(server, OTHER, ["legacy-1", "legacy-2", "legacy-soup", OWNER])).toEqual([]);
    next.stop();
  });

  it("Add before the first run has finished waits for the bootstrap and still records one migration row", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const c = tab(server, b);
    const started = c.start();
    await c.adoptGuestData();
    await started;
    expect(server.db.guest_migrations).toHaveLength(1);
    expect(rowsOf(server, OWNER)).toHaveLength(2);
    c.stop();
  });
});

/* ================================================================== 3 · Keep */

describe("R5-D1LEGACY · Keep on this device only", () => {
  it("nothing is ever sent, the choice is stored per account (id + the word keep, no content), and the same account is not asked again after a reload", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const c = tab(server, b);
    await c.start();
    c.keepGuestData();
    expect(c.getView().adoption).toBeUndefined();
    await settle(c, b);
    expect(writes(server)).toEqual([]);
    const stored = JSON.parse(b.store.dump()[ADOPTION_KEY]!);
    expect(stored).toMatchObject({ v: 1, decisions: { [OWNER]: { choice: "keep" } } });
    expect(Object.keys(stored.decisions)).toEqual([OWNER]);
    expect(b.store.dump()[ADOPTION_KEY]).not.toMatch(/legacy|Chicken|Chickpea/);
    c.stop();
    const reload = tab(server, b);
    await reload.start();
    await settle(reload, b);
    expect(reload.getView().adoption).toBeUndefined();
    expect(writes(server)).toEqual([]);
    expect(registry(b).ownerOf("entry:legacy-1")).toBeNull(); // still nobody's
    expect(b.disk.diary.map((e) => e.id).sort()).toEqual(["legacy-1", "legacy-2"]); // and still on the device
    reload.stop();
  });

  it("after Keep, the account's own rows still sync, the kept rows never do (not even when edited or deleted)", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const c = tab(server, b);
    await c.start();
    c.keepGuestData();
    edit(c, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("own-1", { meal: "snacks" })] }));
    await settle(c, b);
    edit(c, b, (s) => ({ ...s, diary: s.diary.map((e) => (e.id === "legacy-1" ? { ...e, grams: 999 } : e)).filter((e) => e.id !== "legacy-2") }));
    await settle(c, b);
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id)).toEqual(["own-1"]);
    expect(leakedTo(server, OWNER, ["legacy-1", "legacy-2", "legacy-soup"])).toEqual([]);
    expect(server.db.guest_migrations).toEqual([]);
    c.stop();
  });

  it("INTERPRETATION: a DIFFERENT account that signs in later is asked once too (Keep is an answer for the account that gave it); its Add sends the guest rows to ITS account only", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const a = tab(server, b);
    await a.start();
    a.keepGuestData();
    edit(a, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("a-own", { meal: "snacks" })] }));
    await settle(a, b);
    a.signOut();
    const second = otherTab(server, b);
    await second.start();
    expect(second.getView().adoption).toMatchObject({ entries: 2, customFoods: 1 }); // A's own row is not offered to B (it is stamped to A)
    expect(readAdoptionChoice(OTHER, b.store)).toBeNull();
    await second.adoptGuestData();
    expect(server.db.diary_entries.filter((r) => r.owner_id === OTHER).map((r) => r.client_entry_id).sort()).toEqual(["legacy-1", "legacy-2"]);
    expect(leakedTo(server, OTHER, ["a-own", OWNER])).toEqual([]);
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id)).toEqual(["a-own"]); // A's account never received them
    second.stop();
  });

  it("a second account that also says Keep is not asked again either, and A's answer is untouched", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const a = tab(server, b);
    await a.start();
    a.keepGuestData();
    a.signOut();
    const second = otherTab(server, b);
    await second.start();
    second.keepGuestData();
    second.stop();
    expect(readAdoptionChoice(OWNER, b.store)).toBe("keep");
    expect(readAdoptionChoice(OTHER, b.store)).toBe("keep");
    const again = otherTab(server, b);
    await again.start();
    expect(again.getView().adoption).toBeUndefined();
    expect(writes(server)).toEqual([]);
    again.stop();
  });
});

/* ================================================================== 4 · closing the question is not an answer */

describe("R5-D1LEGACY · Escape / closing without an answer", () => {
  it("the controller stores nothing for it and asks again at the next start", async () => {
    const server = createFakeSupabase();
    const b = legacyDevice();
    const c = tab(server, b);
    await c.start();
    await settle(c, b);
    expect(c.getView().adoption).toBeDefined();
    c.stop(); // the page closes with the question open
    expect(b.store.dump()[ADOPTION_KEY]).toBeUndefined();
    const next = tab(server, b);
    await next.start();
    expect(next.getView().adoption).toMatchObject({ entries: 2, customFoods: 1 });
    expect(writes(server)).toEqual([]);
    next.stop();
  });
});

/* ================================================================== 5 · documents (goals, preferences, recipes, saved portions) */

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

describe("R5-D1LEGACY · documents: goals, preferences, recipes and saved portions with no owner are guest data", () => {
  const legacy = () =>
    docsDevice({
      nutrition_profile: { firstName: "Ana", age: 41 } as never,
      diet_preferences: { diet: "vegetarian", exclusions: ["dairy"] } as never,
      custom_recipes: [recipeOf("r1", "Ana's soup"), recipeOf("r2", "Ana's dal")] as never,
      saved_portions: [{ id: "p1", foodId: "usda-171477", grams: 85 }] as never,
    });

  it("the first sync of an account sends nothing of them (not even one field), counts nothing as pending, and the summary lists them", async () => {
    const srv = docsBackend();
    const dev = legacy();
    const sync = docsFor(srv, OWNER, dev);
    const result = await sync.sync();
    expect(result.error).toBeNull();
    expect(srv.writesBy(OWNER)).toEqual([]);
    expect(srv.rows).toEqual([]);
    expect(sync.hasLocalChange()).toBe(false);
    expect(sync.getState().pending).toBe(0);
    expect(sync.guestSummary()).toEqual({ recipes: 2, savedPortions: 1, goals: true, preferences: true });
    expect(JSON.parse(dev.store.getItem(DOC_OWNERS_KEY) ?? "null")).toBeNull(); // nobody stamped anything
    expect(dev.values.custom_recipes).toHaveLength(2); // and nothing was removed from the device
  });

  it("Add stamps them to the account and the next sync sends them; a later account is not given them", async () => {
    const srv = docsBackend();
    const dev = legacy();
    const sync = docsFor(srv, OWNER, dev);
    await sync.sync();
    expect(sync.adoptGuest()).toBeGreaterThan(0);
    expect(sync.guestSummary()).toEqual({ recipes: 0, savedPortions: 0, goals: false, preferences: false });
    await sync.sync();
    expect((srv.rows.find((r) => r.doc_key === "custom_recipes")?.body.value as Array<{ id: string }>).map((r) => r.id).sort()).toEqual(["r1", "r2"]);
    expect(srv.rows.find((r) => r.doc_key === "nutrition_profile")?.body.value).toEqual({ firstName: "Ana", age: 41 });
    const next = docsFor(srv, OTHER, dev);
    await next.sync();
    expect(srv.writesBy(OTHER)).toEqual([]);
    expect(next.guestSummary()).toEqual({ recipes: 0, savedPortions: 0, goals: false, preferences: false });
  });

  it("Keep (no Add) leaves them unowned on every later start of the same account, and they are still never sent", async () => {
    const srv = docsBackend();
    const dev = legacy();
    await docsFor(srv, OWNER, dev).sync();
    const again = docsFor(srv, OWNER, dev); // a reload
    await again.sync();
    again.claim();
    expect(srv.writesBy(OWNER)).toEqual([]);
    expect(again.guestSummary().recipes).toBe(2);
  });

  // R6-SYNC contract change (was: "an item made, or a guest item edited, while the account is signed in is the account's own (stamped,
  // sent)", asserting r2's guest content went up after one edit): R5D1LT-2, orchestrator ruling. A NEW recipe made while signed in is
  // the account's; editing a GUEST recipe is still guest content (its name and ingredients) and is not sent until the person's Add.
  it("a recipe made while signed in is the account's own (stamped, sent); a guest recipe that is edited stays guest and is not sent", async () => {
    const srv = docsBackend();
    const dev = legacy();
    const sync = docsFor(srv, OWNER, dev);
    await sync.sync();
    dev.values.custom_recipes = [...(dev.values.custom_recipes as never[]), recipeOf("r-new", "Made while signed in")] as never; // a new recipe
    dev.values.custom_recipes = (dev.values.custom_recipes as Array<{ id: string; name: string }>).map((r) => (r.id === "r2" ? { ...r, name: "Ana's dal, edited now" } : r)) as never; // an edit
    sync.claim();
    await sync.sync();
    expect((srv.rows.find((r) => r.doc_key === "custom_recipes")?.body.value as Array<{ id: string }>).map((r) => r.id)).toEqual(["r-new"]);
    expect(JSON.stringify(srv.rows)).not.toContain("Ana's"); // r1 untouched, r2 edited: both still guest
    expect(sync.guestSummary().recipes).toBe(2);
    expect(dev.values.custom_recipes).toEqual(expect.arrayContaining([expect.objectContaining({ id: "r2", name: "Ana's dal, edited now" })])); // the edit itself is kept
    sync.adoptGuest(); // Add: now the edited recipe goes up
    await sync.sync();
    expect(JSON.stringify(srv.rows)).toContain("Ana's dal, edited now");
  });

  it("the guest register holds only item ids and content hashes", async () => {
    const dev = legacy();
    await docsFor(docsBackend(), OWNER, dev).sync();
    const raw = dev.store.getItem(DOC_GUEST_KEY)!;
    expect(raw).toBeTruthy();
    expect(Object.keys(JSON.parse(raw))).toEqual(["v", "items"]);
    expect(raw).not.toMatch(/Ana|soup|dal|vegetarian/);
  });

  it("an account's own copy of a guest item's id replaces it on the device, and the guest copy is kept on the shelf (never lost, never sent)", async () => {
    const srv = docsBackend();
    srv.rows.push({ owner_id: OWNER, doc_key: "nutrition_profile", edit_version: 3, body: { v: 1, value: { age: 38 } } });
    const dev = docsDevice({ nutrition_profile: { firstName: "Ana", age: 41 } as never });
    const sync = docsFor(srv, OWNER, dev);
    await sync.sync();
    expect(dev.values.nutrition_profile).toMatchObject({ age: 38 }); // the account wins the clash (as on every first sync)
    expect(dev.store.getItem("mike:sync:doc-copies:v1")).toContain("guest|nutrition_profile:age");
    expect(srv.rows.find((r) => r.doc_key === "nutrition_profile")?.body.value).toEqual({ age: 38 }); // firstName (guest) did not go up
  });
});

/* ================================================================== 6 · guests: zero network, no sync key */

describe("R5-D1LEGACY · a guest is never asked and never touches the network", () => {
  let root: Root | null = null;
  let host: HTMLElement | null = null;
  afterEach(() => {
    if (root) act(() => root!.unmount());
    host?.remove();
    root = null;
    host = null;
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it("a signed-out person with a guest diary, goals and recipes: zero requests, no mike:sync key, no question", async () => {
    window.localStorage.clear();
    window.localStorage.setItem(
      "bloom:v1",
      JSON.stringify({ version: 1, diary: [diaryEntry("g1")], customFoods: [], customRecipes: [recipeOf("r1")], preferences: { diet: "vegan", exclusions: [] }, demo: false, savedPortions: [] }),
    );
    const fetchSpy = vi.fn(async () => {
      throw new Error("a guest must not touch the network");
    });
    vi.stubGlobal("fetch", fetchSpy);
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(SyncProvider, { config: { url: BASE_URL, anonKey: ANON }, autoSync: false, documentsWatchMs: 0 })))));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 80))));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="adopt-device-diary-sheet"]')).toBeNull();
    const keys = Object.keys(window.localStorage).filter((key) => key.startsWith("mike:sync:"));
    expect(keys).toEqual([]);
  });
});

/* ================================================================== 7 · the sheet and the status lines */

describe("R5-D1LEGACY · the confirm sheet", () => {
  const summary = { entries: 42, customFoods: 0, recipes: 3, savedPortions: 0, goals: true, preferences: false };
  let root: Root | null = null;
  let host: HTMLElement | null = null;
  afterEach(() => {
    if (root) act(() => root!.unmount());
    host?.remove();
    root = null;
    host = null;
  });
  function show(over: Partial<Parameters<typeof AdoptDeviceDiarySheet>[0]> = {}) {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const handlers = { onAdd: vi.fn(), onKeep: vi.fn(), onClose: vi.fn() };
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(createElement(AdoptDeviceDiarySheet, { summary, place: "iPhone", ...handlers, ...over })));
    return handlers;
  }

  it("copy: the question per place, the counts, Add and Keep", () => {
    expect(adoptTitle("iPhone")).toBe("Add this iPhone’s diary to your account?");
    expect(adoptTitle("iPad")).toBe("Add this iPad’s diary to your account?");
    expect(adoptTitle("browser")).toBe("Add this browser’s diary to your account?");
    expect(adoptKeepLabel("iPhone")).toBe("Keep on this iPhone only");
    expect(adoptKeepLabel("iPad")).toBe("Keep on this iPad only");
    expect(adoptKeepLabel("browser")).toBe("Keep in this browser only");
    expect(describeGuest(summary)).toBe("42 entries, 3 recipes and your goals");
    expect(describeGuest({ ...summary, entries: 1, recipes: 0, goals: false })).toBe("1 entry");
    expect(describeGuest({ entries: 2, customFoods: 1, recipes: 0, savedPortions: 1, goals: false, preferences: true })).toBe("2 entries, 1 custom food, 1 saved portion and your food preferences");
    show();
    const dialog = document.querySelector("dialog")!;
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
    expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent).toBe("Add this iPhone’s diary to your account?");
    expect(dialog.textContent).toContain("42 entries, 3 recipes and your goals");
    expect(document.querySelector('[data-testid="adopt-add"]')?.textContent).toBe("Add");
    expect(document.querySelector('[data-testid="adopt-keep"]')?.textContent).toBe("Keep on this iPhone only");
  });

  it("Add and Keep call their own handler only; Escape closes WITHOUT deciding (neither Add nor Keep)", () => {
    const h = show();
    act(() => (document.querySelector('[data-testid="adopt-add"]') as HTMLElement).click());
    expect(h.onAdd).toHaveBeenCalledTimes(1);
    expect(h.onKeep).not.toHaveBeenCalled();
    act(() => (document.querySelector('[data-testid="adopt-keep"]') as HTMLElement).click());
    expect(h.onKeep).toHaveBeenCalledTimes(1);
    act(() => void document.querySelector("dialog")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(h.onClose).toHaveBeenCalledTimes(1);
    expect(h.onAdd).toHaveBeenCalledTimes(1);
    expect(h.onKeep).toHaveBeenCalledTimes(1);
    act(() => void document.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true })));
    expect(h.onClose).toHaveBeenCalledTimes(2);
  });

  it("the heading takes focus when it opens, and focus returns to what had it when it goes away", () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
    show();
    expect(document.activeElement?.tagName).toBe("H2");
    act(() => root!.unmount());
    root = null;
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});

describe("R5-S02 · the kept-copies line and the guest-diary line in the sync status", () => {
  const base = { phase: "idle" as const, lastSyncedAt: null, moreToPull: false, pendingCount: 0, blockedCount: 0, error: null, roundTripConfirmed: true, migration: "none" as const };
  const record = (over = {}) => ({ kind: "entry" as const, id: "e1", name: "Chicken breast, roasted", date: "2026-12-01", grams: 120, meal: "lunch", madeAt: "2026-12-01T12:30:00.000Z", localVersion: 2, remoteVersion: 2, ...over });

  it("says how many changes were kept as copies, truthfully singular / plural, and nothing when there are none", () => {
    expect(describeKeptCopies(base)).toBeNull();
    expect(describeKeptCopies({ ...base, keptCopies: { count: 1, records: [record()] } })).toBe("1 change kept as a copy");
    expect(describeKeptCopies({ ...base, keptCopies: { count: 3, records: [record()] } })).toBe("3 changes kept as copies");
  });

  it("names a kept copy: what it was and that it was removed here when it was a delete", () => {
    const edited = describeKeptRecord(record(), Date.parse("2026-12-01T18:00:00.000Z"));
    const day = new Date("2026-12-01T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
    expect(edited.what).toBe(`Chicken breast, roasted · ${day} · lunch · 120 g`);
    expect(describeKeptRecord(record({ deleted: true })).what).toBe(`Chicken breast, roasted · ${day} · lunch · 120 g (removed here)`);
    expect(describeKeptRecord(record({ kind: "custom_food", name: "Chickpea salad", deleted: true })).what).toBe("Chickpea salad (removed here)");
    expect(describeKeptRecord(record({ madeAt: "not a time" })).when).toBe("earlier");
  });

  it("the guest-diary line appears only while the question is open", () => {
    expect(describeAdoptionLine(base)).toBeNull();
    expect(describeAdoptionLine({ ...base, adoption: { entries: 2, customFoods: 0, recipes: 0, savedPortions: 0, goals: false, preferences: false } })).toBe("This browser’s diary isn’t on your account yet.");
  });
});
