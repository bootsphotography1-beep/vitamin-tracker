import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  createLeaseLock,
  createMemoryStore,
  createOutbox,
  createShadowStore,
  createSyncController,
  DOC_OWNERS_KEY,
  ROW_OWNERS_KEY,
  SESSION_OWNER_KEY,
  stampCreatedRows,
  type LocalSnapshot,
  type LocalStore,
  type SyncController,
} from "../src/lib/sync";
import { hashValue } from "../src/lib/hash";
import { getFoodResolver } from "../src/lib/foods";
import type { CustomFood, DiaryEntry } from "../src/lib/storage";
import { saveProfile } from "../src/lib/nutrientReference";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { SyncProvider, useSyncStatus, type SyncStatusApi } from "../src/state/SyncContext";
import { AUTH_SESSION_KEY } from "../src/lib/supabaseAuth";
import { useNutritionProfile } from "../src/components/reference/useNutritionProfile";

// Same device-kill model as tests/sync-r5-s02-goals.test.tsx: a dead tab never runs the stop-time claim.
const tabKilled = vi.hoisted(() => ({ on: false }));
vi.mock("../src/lib/sync/documents", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/lib/sync/documents")>();
  return {
    ...original,
    createDocumentsSync: (options: Parameters<typeof original.createDocumentsSync>[0]) => {
      const real = original.createDocumentsSync(options);
      return { ...real, claim: () => (tabKilled.on ? undefined : real.claim()) };
    },
  };
});

/* M2-R5-S02-TEST · independent adversarial check of commit 233fd48 (S-02-R5). In-memory doubles only: no network, no real
 * account, no Supabase. Harness copied from tests/sync-r5-s02.test.tsx (the fixer's file, not shared).
 * Each `it.fails` is an OPEN defect (FINDING) that the test proves; it flips to `it` when fixed. */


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



const setClock = (b: Browser, at: number) => {
  b.clock.t = at;
};

/* ================================================================== 1 · two devices of one account, interleaved (no silent loss) */

describe("R5-TEST · two devices of one account: interleaved edit, delete, custom-food edit (no silent loss)", () => {
  it("each losing change is a kept copy with its value, the server holds the winner, and nothing leaks to the other account", async () => {
    const server = createFakeSupabase();
    const b1 = browser();
    const d1 = await signedInWith(server, b1, [diaryEntry("e1")], [homemade("c1")]);
    const b2 = browser();
    const d2 = tab(server, b2);
    await d2.start();
    await syncAt(d2, b2, T0 + 3 * T_MIN);
    expect(b2.disk.diary.map((e) => e.id)).toEqual(["e1"]);

    // Device 1 edits e1 and c1 at T0+1 and its push arrives at T0+2 (v2 on the server).
    setClock(b1, T0 + T_MIN);
    edit(d1, b1, (s) => ({
      ...s,
      diary: [diaryEntry("e1", { grams: 110 })],
      customFoods: [homemade("c1", { perServing: { ...homemade("c1").perServing, energy: 330 } })],
    }));
    await syncAt(d1, b1, T0 + 2 * T_MIN);

    // Device 2, still on v1, deletes e1 and renames c1 at T0+1.2 (before device 1's push arrived), syncs at T0+3.
    setClock(b2, T0 + 72_000);
    edit(d2, b2, (s) => ({ ...s, diary: [], customFoods: [homemade("c1", { name: "Chickpea salad 2" })] }));
    await syncAt(d2, b2, T0 + 3 * T_MIN);

    expect(entryRow(server, "e1")).toMatchObject({ grams: 110, edit_version: 2, deleted_at: null });
    expect(customRow(server, OWNER, "c1")).toMatchObject({ name: "Chickpea salad", edit_version: 2, energy: 330 });
    expect(d2.getView().keptCopies?.records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "entry", id: "e1", deleted: true, grams: 100 }),
        expect.objectContaining({ kind: "custom_food", id: "c1", name: "Chickpea salad 2" }),
      ]),
    );
    expect(b2.disk.diary.find((e) => e.id === "e1")?.grams).toBe(110); // the winner is applied to the device that lost
    expect(d1.getView().keptCopies).toBeUndefined();

    // Account B on its own two devices reuses the same ids and values: none of it reaches account A, nor A's kept copies reach B.
    const b3 = browser();
    const d3 = otherTab(server, b3);
    await d3.start();
    edit(d3, b3, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 500 })], customFoods: [homemade("c1", { name: "Other food" })] }));
    await syncAt(d3, b3, T0 + 5 * T_MIN);
    expect(leakedTo(server, OWNER, ["Other food", "500"])).toEqual([]);
    expect(leakedTo(server, OTHER, ["Chickpea salad", "Chickpea salad 2"])).toEqual([]);
    expect(allStored(b2)).not.toMatch(/token-|accessToken|refresh/i);
    d1.stop();
    d2.stop();
    d3.stop();
  });
});

/* ================================================================== 2 · three devices, later-edit: the proof-only time rule */

/** Device 1 edits 120 at T0+1, pushes at T0+4 (arrival = its own push stamp). Device 3 (on v1) edits 130 with its device clock
 *  set to `editClock`, and syncs at `syncClock`. */
async function concurrentPair(editClock: number, syncClock: number) {
  const server = createFakeSupabase();
  const b1 = browser();
  const d1 = await signedInWith(server, b1, [diaryEntry("e1")]);
  const b3 = browser();
  const d3 = tab(server, b3);
  await d3.start();
  await syncAt(d3, b3, T0 + 3 * T_MIN);
  setClock(b1, T0 + T_MIN);
  edit(d1, b1, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 120 })] }));
  await syncAt(d1, b1, T0 + 4 * T_MIN);
  setClock(b3, editClock);
  edit(d3, b3, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 130 })] }));
  await syncAt(d3, b3, syncClock);
  return { server, b1, b3, d1, d3 };
}

/** Every grams value that survives on the server or as a kept copy on either device. */
function survivingGrams(server: Fake, d1: SyncController, d3: SyncController): number[] {
  const kept = [...(d1.getView().keptCopies?.records ?? []), ...(d3.getView().keptCopies?.records ?? [])];
  return [entryRow(server, "e1")?.grams, ...kept.map((r) => r.grams)].filter((v): v is number => typeof v === "number");
}

describe("R5-TEST · later-edit cases the proof-only rule must keep (or record)", () => {
  it("a slow device clock (edit made before the other row arrived, stamped earlier): device 3 is a kept copy, nothing is lost", async () => {
    const { server, d1, d3 } = await concurrentPair(T0 + 90_000, T0 + 6 * T_MIN); // real edit T0+3, device clock reads T0+1.5
    expect(entryRow(server, "e1")).toMatchObject({ grams: 120, edit_version: 2 });
    expect(d3.getView().keptCopies).toMatchObject({ count: 1, records: [{ grams: 130, localVersion: 2, remoteVersion: 2 }] });
    d1.stop();
    d3.stop();
  });

  // FIXED in R6-SYNC (R5-TEST-1, was High, silent loss): the old proof rule compared device 3's EDIT stamp with the server's
  // ARRIVAL stamp (device 1's clock), so a device clock 3 min fast made an edit made BEFORE the other row arrived look provably
  // later and overwrote device 1's 120. No clock decides any more (edit_version does; the server's row wins a tie). Assertion
  // unchanged.
  it("R5-TEST-1 · a device clock 3 min fast does not make an edit made BEFORE the other row arrived win: no value is silently discarded", async () => {
    const { server, d1, d3 } = await concurrentPair(T0 + 6 * T_MIN, T0 + 7 * T_MIN);
    expect(survivingGrams(server, d1, d3)).toContain(120);
    expect(entryRow(server, "e1")).toMatchObject({ grams: 120, edit_version: 2 });
    d1.stop();
    d3.stop();
  });

  // FIXED in R6-SYNC (R5-TEST-2, was Medium). The old test built a concurrent edit that was "later by the proof rule" at the SAME
  // version and expected it to win (server 130 v3) with 120 kept. That is the time-based win the orchestrator removed: at the same
  // version the server's row (120) now stays and device 3's 130 is the kept copy (asserted below). The invariant of the finding,
  // "a winning concurrent edit keeps the value it replaced", is asserted on the case where a concurrent edit DOES win: more edits
  // on the same base (a higher edit_version). Both values survive in each case.
  it("R5-TEST-2 · same version, edit made after the arrival: the server's row stays and the other edit is kept", async () => {
    const { server, d1, d3 } = await concurrentPair(T0 + 5 * T_MIN, T0 + 6 * T_MIN);
    expect(entryRow(server, "e1")).toMatchObject({ grams: 120, edit_version: 2 });
    expect(d3.getView().keptCopies).toMatchObject({ count: 1, records: [{ grams: 130 }] });
    expect(survivingGrams(server, d1, d3)).toEqual(expect.arrayContaining([120, 130]));
    d1.stop();
    d3.stop();
  });

  it("R5-TEST-2 · a concurrent edit that wins (a higher edit_version) is applied AND the replaced value is kept (no silent overwrite)", async () => {
    const server = createFakeSupabase();
    const b1 = browser();
    const d1 = await signedInWith(server, b1, [diaryEntry("e1")]);
    const b3 = browser();
    const d3 = tab(server, b3);
    await d3.start();
    await syncAt(d3, b3, T0 + 3 * T_MIN);
    setClock(b1, T0 + T_MIN);
    edit(d1, b1, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 120 })] }));
    await syncAt(d1, b1, T0 + 4 * T_MIN);
    setClock(b3, T0 + 5 * T_MIN);
    edit(d3, b3, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 130 })] }));
    edit(d3, b3, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 140 })] }));
    await syncAt(d3, b3, T0 + 6 * T_MIN);
    expect(entryRow(server, "e1")).toMatchObject({ grams: 140, edit_version: 3 });
    expect(survivingGrams(server, d1, d3)).toContain(120);
    d1.stop();
    d3.stop();
  });
});

/* ================================================================== 3 · a row whose tab died: stamped at creation, never by a session record */

// R6-SYNC contract change: the device-session record is retired (R5D1LT-1). A dead tab's row is protected by the stamp the app
// writes when it creates the row; a row nobody stamped is guest data that no account takes without the person's Add.
describe("R5-TEST · a dead tab's row can never be adopted by the account that signs in next on this device", () => {
  it("account A's tab dies with a row A's app stamped at creation; account B signs in: B never sends it, A uploads it on its next start", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const a = tab(server, b);
    await a.start();
    b.disk.diary = [diaryEntry("ghost")]; // the tab dies before observe(): the shadow never learns the row
    stampCreatedRows(OWNER, { entryIds: ["ghost"] }, [b.store]); // the app stamped it to A in the step that wrote it
    expect(b.store.getItem(SESSION_OWNER_KEY)).toBeNull();

    setClock(b, T0 + 30 * T_MIN);
    const bNext = otherTab(server, b);
    await bNext.start();
    await syncAt(bNext, b, T0 + 31 * T_MIN);
    expect(leakedTo(server, OTHER, ["ghost"])).toEqual([]);
    expect(rowsOf(server, OTHER)).toEqual([]);
    bNext.stop();

    const again = tab(server, b);
    await again.start();
    await syncAt(again, b, T0 + 32 * T_MIN);
    expect(entryRow(server, "ghost")).toMatchObject({ owner_id: OWNER });
    expect(rowsOf(server, OTHER)).toEqual([]);
    again.stop();
  });

  it("the same dead tab's row with NO stamp is guest data: neither B nor A sends it", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const a = tab(server, b);
    await a.start();
    b.disk.diary = [diaryEntry("ghost")];
    setClock(b, T0 + 30 * T_MIN);
    const bNext = otherTab(server, b);
    await bNext.start();
    await syncAt(bNext, b, T0 + 31 * T_MIN);
    bNext.stop();
    const again = tab(server, b);
    await again.start();
    await syncAt(again, b, T0 + 32 * T_MIN);
    expect(leakedTo(server, OWNER, ["ghost"])).toEqual([]);
    expect(leakedTo(server, OTHER, ["ghost"])).toEqual([]);
    expect(entryRow(server, "ghost")).toBeUndefined();
    again.stop();
  });

  it("no device-session record is written for a signed-in account (the stamp holds an account id and a row id only)", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = tab(server, b);
    await c.start();
    stampCreatedRows(OWNER, { entryIds: ["e9"] }, [b.store]);
    expect(b.store.getItem(SESSION_OWNER_KEY)).toBeNull();
    const raw = b.store.getItem(ROW_OWNERS_KEY) ?? "";
    expect(raw).not.toMatch(/token|refresh|Chicken|Chickpea/i);
    expect(JSON.parse(raw)).toEqual({ version: 1, users: [OWNER], rows: { "entry:e9": 0 } });
    c.signOut();
    expect(b.store.getItem(SESSION_OWNER_KEY)).toBeNull();
  });
});

/* ================================================================== 4 · goals profile: a crash between write and announce; a guest */

const tabKilledRef = tabKilled;
type DocRow = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function createDocsServer() {
  const rows: DocRow[] = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const table = url.pathname.split("/").pop() ?? "";
    const method = init?.method ?? "GET";
    const query = Object.fromEntries(url.searchParams.entries());
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (table !== "account_documents") return method === "GET" ? json(200, []) : json(201, body === undefined ? [] : [body]);
    if (method === "GET") return json(200, rows.filter((row) => `eq.${row.owner_id}` === query.owner_id));
    if (method === "POST") {
      if (rows.some((row) => row.owner_id === body.owner_id && row.doc_key === body.doc_key)) return json(201, []);
      rows.push({ ...body });
      return json(201, [{ ...body }]);
    }
    const match = rows.find((row) => `eq.${row.owner_id}` === query.owner_id && `eq.${row.doc_key}` === query.doc_key && `eq.${row.edit_version}` === query.edit_version);
    if (!match) return json(200, []);
    Object.assign(match, body);
    return json(200, [{ ...match }]);
  };
  return { rows, fetchImpl };
}

const mounted: Array<{ unmount: () => void }> = [];
function mountTree(node: ReactNode): { unmount: () => void } {
  const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  environment.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => root.render(node));
  const view = { unmount: () => { act(() => root.unmount()); host.remove(); } };
  mounted.push(view);
  return view;
}

let latestSync: SyncStatusApi;
let latestProfile: ReturnType<typeof useNutritionProfile>;
function Probe() {
  latestSync = useSyncStatus();
  useAppState();
  latestProfile = useNutritionProfile();
  return null;
}

function providerTree(server: ReturnType<typeof createDocsServer> | null, extra: Partial<Parameters<typeof SyncProvider>[0]> = {}) {
  return createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(SyncProvider, { config: { url: BASE_URL, anonKey: ANON }, fetchImpl: server?.fetchImpl, enqueueDelayMs: 20, autoSync: false, documentsWatchMs: 0, ...extra }, createElement(Probe))));
}

function seedAuth(userId: string): void {
  window.localStorage.setItem(
    AUTH_SESSION_KEY,
    JSON.stringify({ accessToken: `token-${userId}`, refreshToken: "refresh-test", expiresAt: Date.now() + 3_600_000, user: { id: userId, email: "test@example.invalid" } }),
  );
}

async function waitUntil(check: () => void): Promise<void> {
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

async function signedInAs(server: ReturnType<typeof createDocsServer>, userId: string) {
  seedAuth(userId);
  const view = mountTree(providerTree(server));
  await waitUntil(() => expect(latestSync.roundTripConfirmed).toBe(true));
  return view;
}

const docValue = (server: ReturnType<typeof createDocsServer>, owner: string) =>
  server.rows.find((row) => row.owner_id === owner && row.doc_key === "nutrition_profile")?.body?.value;

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});
afterEach(() => {
  // A failing (or it.fails) test can leave a signed-in provider mounted: unmount everything so it cannot write into the next test.
  for (const view of mounted.splice(0)) {
    try {
      view.unmount();
    } catch {
      // already unmounted
    }
  }
  vi.unstubAllGlobals();
});

function killTab(view: { unmount: () => void }): void {
  tabKilledRef.on = true;
  try {
    view.unmount();
  } finally {
    tabKilledRef.on = false;
  }
}

describe("R5-TEST · goals: a crash between the goals write and its announcement", () => {
  // FIXED in R6-SYNC (R5-TEST-3, was Medium, cross-account write): the announcement is the only thing that claims a goals edit at
  // write time. If the tab dies between the localStorage write (saveProfile) and the announce, the edit is unclaimed; B's next
  // documents sync used to keep the OWNER of the field (A) in its absorb step and push B's value to A's account. Now an item whose
  // content drifted from its stamp, found when a session starts, is never pushed under the stamp's owner: the owner's copy is shelved
  // and the item is released to guest. Setup change (not the assertion): the goals are first written while A is signed in (the
  // hook announces), because a goals profile saved as a guest is no longer uploaded by sign-in alone (R5-D1LEGACY). Assertion unchanged:
  // A's account still holds age 41.
  it("R5-TEST-3 · B's goals edit whose tab died before the announce is not written into A's account", async () => {
    const server = createDocsServer();
    const first = await signedInAs(server, OWNER);
    act(() => void latestProfile.update({ firstName: "Ana", age: 41 }));
    await waitUntil(() => expect(docValue(server, OWNER)).toMatchObject({ age: 41 }));
    first.unmount();
    window.localStorage.removeItem(AUTH_SESSION_KEY);
    const second = await signedInAs(server, OTHER);
    expect(saveProfile({ firstName: "Ana", age: 50 })).toBeNull(); // the write, with NO announce (tab dies here)
    killTab(second);
    const reloaded = await signedInAs(server, OTHER);
    await waitUntil(() => expect(latestSync.roundTripConfirmed).toBe(true));
    reloaded.unmount();
    window.localStorage.removeItem(AUTH_SESSION_KEY);
    const back = await signedInAs(server, OWNER);
    expect(docValue(server, OWNER)).toMatchObject({ age: 41 });
    expect(docValue(server, OTHER)).toBeUndefined(); // and B did not take the guest-like value into its own account either
    back.unmount();
  });

  it("R5-TEST-3 · the same dead tab, but A signs back in BEFORE B's tab is reloaded: B's value still never reaches A's account", async () => {
    const server = createDocsServer();
    const first = await signedInAs(server, OWNER);
    act(() => void latestProfile.update({ firstName: "Ana", age: 41 }));
    await waitUntil(() => expect(docValue(server, OWNER)).toMatchObject({ age: 41 }));
    first.unmount();
    window.localStorage.removeItem(AUTH_SESSION_KEY);
    const second = await signedInAs(server, OTHER);
    expect(saveProfile({ firstName: "Ana", age: 50 })).toBeNull();
    killTab(second);
    window.localStorage.removeItem(AUTH_SESSION_KEY); // B's session ends with the tab; no B tab ever restarts
    const back = await signedInAs(server, OWNER);
    expect(docValue(server, OWNER)).toMatchObject({ age: 41 });
    back.unmount();
  });

  it("a guest's goals edit makes no request and writes no sync key, and the session record is never created", async () => {
    const fetchSpy = vi.fn(async () => {
      throw new Error("a guest must not touch the network");
    });
    vi.stubGlobal("fetch", fetchSpy);
    const view = mountTree(providerTree(null));
    expect(latestSync.phase).toBe("disabled");
    act(() => void latestProfile.update({ age: 33 }));
    expect(fetchSpy).not.toHaveBeenCalled();
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key?.startsWith("mike:sync:")) keys.push(key);
    }
    expect(keys).toEqual([]);
    expect(window.localStorage.getItem(SESSION_OWNER_KEY)).toBeNull();
    view.unmount();
  });
});

/* Keep the imports used even when a test is it.fails: they are part of the harness contract. */
void [createOutbox, createShadowStore, ROW_OWNERS_KEY, DOC_OWNERS_KEY, hashValue, createLeaseLock, getFoodResolver];
