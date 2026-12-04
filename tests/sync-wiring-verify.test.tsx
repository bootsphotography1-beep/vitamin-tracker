import { createSessionRefresher, REFRESH_LEAD_MS, SESSION_EXPIRED_MESSAGE, AuthRefreshOfflineError, readRefreshableSession, type AuthSession } from "../src/lib/supabaseAuth";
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


/* ================================================================== S-02-TEST · new checks */

const ACCESS = "at-secret-7f3e9c";
const REFRESH = "rt-secret-41b0d2";

function seedHosted(over: { accessToken?: string; refreshToken?: string; expiresIn?: number } = {}): void {
  window.localStorage.setItem(
    AUTH_SESSION_KEY,
    JSON.stringify({
      accessToken: over.accessToken ?? ACCESS,
      refreshToken: over.refreshToken ?? REFRESH,
      expiresAt: Date.now() + (over.expiresIn ?? 3_600_000),
      user: { id: OWNER, email: "tester@example.invalid" },
    }),
  );
}

/** A GoTrue double: refresh tokens are single-use (a reused one is 400), like the real service. */
function fakeGoTrue() {
  const issued = new Set<string>([REFRESH]);
  let n = 0;
  const ctl = { revoked: false, down: false, status: null as number | null, calls: 0 };
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    ctl.calls += 1;
    if (!String(input).includes("/auth/v1/token?grant_type=refresh_token")) throw new Error(`unexpected auth call ${String(input)}`);
    if (ctl.down) throw new TypeError("Failed to fetch");
    if (ctl.status) return new Response(JSON.stringify({ error: "server" }), { status: ctl.status });
    const body = JSON.parse(String(init?.body));
    if (ctl.revoked || !issued.has(body.refresh_token)) {
      return new Response(JSON.stringify({ error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" }), { status: 400 });
    }
    issued.delete(body.refresh_token);
    n += 1;
    const rt = `${REFRESH}-r${n}`;
    issued.add(rt);
    return new Response(JSON.stringify({ access_token: `${ACCESS}-a${n}`, refresh_token: rt, expires_in: 3600, user: { id: OWNER, email: "tester@example.invalid" } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  return { fetch: fetchImpl as unknown as typeof fetch, ctl, fetchImpl };
}

function stubHostedEnv(): void {
  vi.stubEnv("VITE_SUPABASE_URL", BASE_URL);
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", ANON);
}

/* ------------------------------------------------------------------ 1 · guests: zero Supabase traffic */

describe("S-02-TEST 1 · guest flows, provider level (fetch spy)", () => {
  let spy: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    spy = vi.fn(async () => {
      throw new Error("a guest must not touch the network");
    });
    vi.stubGlobal("fetch", spy);
    vi.useFakeTimers();
    window.localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("first load, add/edit/delete food, custom food create, focus/visibility, >60 s, reload → 0 fetch calls", async () => {
    let view = mount(tree());
    expect(latestAuth.status).toBe("guest");
    act(() => latestApp.dispatch({ type: "saveEntry", entry: sampleEntry("g1") }));
    act(() => latestApp.dispatch({ type: "saveEntry", entry: sampleEntry("g1", { grams: 180, meal: "dinner" }) })); // edit
    act(() => latestApp.dispatch({ type: "saveCustomFood", food: homemade("cf-g1") }));
    act(() => latestApp.dispatch({ type: "saveEntry", entry: sampleEntry("g2", { foodId: "cf-g1", name: "Chickpea salad" }) }));
    act(() => latestApp.dispatch({ type: "removeEntry", entryId: "g1" }));
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(65_000);
    });
    view.unmount(); // "reload"
    view = mount(tree());
    await act(async () => void (await vi.advanceTimersByTimeAsync(130_000)));
    expect(spy).not.toHaveBeenCalled();
    expect(sentinelKeys()).toEqual([]);
    expect(latestSync.phase).toBe("disabled");
    expect(latestApp.state.diary.map((e) => e.id)).toEqual(["g2"]);
    expect(latestApp.state.customFoods.map((f) => f.id)).toEqual(["cf-g1"]);
    view.unmount();
  });
});

/* ------------------------------------------------------------------ 2 · signed-in outbox ops */

describe("S-02-TEST 2 · signed-in local writes → outbox ops", () => {
  it("two edits before a push coalesce into ONE op keyed by client_entry_id; the pushed row carries the final version", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = tab(server, b);
    await c.start();
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1")] }));
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 120 })] }));
    const ops = outboxOf(b);
    expect(ops.filter((op) => op.kind === "entry")).toHaveLength(1);
    expect(ops[0]?.key).toBe("entry:e1");
    await settle(c, b);
    expect(entryRow(server, "e1")).toMatchObject({ grams: 120, edit_version: 2 }); // add (v1) + edit (v2) coalesced into one op
    expect(entryRows(server)).toHaveLength(1);
    c.stop();
  });

  it("a custom food and an entry that uses it: both arrive, the entry points at the server id of the food", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = tab(server, b);
    await c.start();
    edit(c, b, (s) => ({ customFoods: [homemade("cf9")], diary: [diaryEntry("e9", { foodId: "cf9", name: "Chickpea salad" })] }));
    await settle(c, b);
    const food = server.db.custom_foods.find((f) => f.client_entry_id === "cf9");
    expect(food).toBeDefined();
    expect(entryRow(server, "e9")).toMatchObject({ food_ref_type: "custom", food_ref_id: food?.id });
    c.stop();
  });
});

/* ------------------------------------------------------------------ 3 · pulled remote changes */

describe("S-02-TEST 3 · remote changes applied locally", () => {
  it("a remote edit with a higher edit_version wins, and it is NOT echoed back as a new local write", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = tab(server, b);
    await c.start();
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1")] }));
    await settle(c, b);
    const row = entryRow(server, "e1")!;
    // Another device edits it twice on the server.
    Object.assign(row, { grams: 260, meal: "dinner", edit_version: 3, updated_at: pgTime(new Date(T0 + 120_000).toISOString()) });
    b.clock.t += 60_000;
    await c.syncNow();
    expect(b.disk.diary).toHaveLength(1);
    expect(b.disk.diary[0]).toMatchObject({ id: "e1", grams: 260, meal: "dinner" });
    expect(outboxOf(b)).toHaveLength(0);
    await settle(c, b);
    expect(entryRow(server, "e1")).toMatchObject({ edit_version: 3, grams: 260 }); // no echo bump to 4
    c.stop();
  });

  it("a remote soft delete removes the local entry and it does not come back on the next run", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = tab(server, b);
    await c.start();
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1"), diaryEntry("e2", { meal: "dinner" })] }));
    await settle(c, b);
    const row = entryRow(server, "e1")!;
    Object.assign(row, { deleted_at: pgTime(new Date(T0 + 120_000).toISOString()), edit_version: 2, updated_at: pgTime(new Date(T0 + 120_000).toISOString()) });
    await settle(c, b);
    await settle(c, b);
    expect(b.disk.diary.map((e) => e.id)).toEqual(["e2"]);
    expect(entryRow(server, "e1")?.deleted_at).toBeTruthy();
    c.stop();
  });

  it("food is never dropped silently: an unsynced local edit that loses to a remote edit is REPORTED (onOverridden), not vanished", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const overridden: unknown[] = [];
    const c = tab(server, b, { onOverridden: (rows) => overridden.push(...rows) });
    await c.start();
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1")] }));
    await settle(c, b);
    // Local edit, not yet pushed (no run) …
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 150 })] }));
    // … while another device has edited the same row to a higher version.
    const row = entryRow(server, "e1")!;
    Object.assign(row, { grams: 200, edit_version: 4, updated_at: pgTime(new Date(T0 + 180_000).toISOString()) });
    b.clock.t += 60_000;
    await c.syncNow();
    const surviving = b.disk.diary.find((e) => e.id === "e1");
    expect(surviving).toBeDefined();
    // Either the local value survives somewhere, or the override was reported to the UI.
    const reported = overridden.length > 0;
    const localEditKept = (surviving?.grams === 150) || JSON.stringify(outboxOf(b)).includes('"grams":150');
    expect(reported || localEditKept).toBe(true);
    c.stop();
  });
});

/* ------------------------------------------------------------------ 4 · first sign-in: union, one migration row */

describe("S-02-TEST 4 · first sign-in with a local diary", () => {
  it("union: local-only + remote-only + shared rows, no duplicates, no loss; exactly one guest_migrations row across reload and two tabs", async () => {
    const server = createFakeSupabase();
    const day = server.seedDay(OWNER, DAY);
    server.seedEntry(OWNER, day.id, "remote-only", "2026-12-02T09:00:00.000Z", { grams: 30 });
    server.seedEntry(OWNER, day.id, "shared", "2026-12-02T09:00:00.000Z", { grams: 45 });
    const b = browser({ diary: [diaryEntry("local-only"), diaryEntry("shared", { grams: 45 })] });
    const t1 = tab(server, b);
    const t2 = tab(server, b);
    await Promise.all([t1.start(), t2.start()]);
    await Promise.all([t1.adoptGuestData(), t2.adoptGuestData()]); // R5-D1LEGACY: the union runs on the person's Add (both tabs show the question)
    b.clock.t += 60_000;
    await t1.syncNow();
    const t3 = tab(server, b); // reload
    await t3.start();
    b.clock.t += 60_000;
    await t3.syncNow();

    expect(server.db.guest_migrations).toHaveLength(1);
    const ids = entryRows(server).map((r) => r.client_entry_id).sort();
    expect(ids).toEqual(["local-only", "remote-only", "shared"]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(b.disk.diary.map((e) => e.id).sort()).toEqual(["local-only", "remote-only", "shared"]);
    t1.stop();
    t2.stop();
    t3.stop();
  });
});

/* ------------------------------------------------------------------ 5 · two tabs: one engine, leader handoff */

describe("S-02-TEST 5 · two tabs share one writer", () => {
  it("a run held by tab 1 makes tab 2 skip ('locked'); after tab 1 closes, tab 2 takes over and pushes its own edit", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const t1 = tab(server, b);
    const t2 = tab(server, b);
    await t1.start();
    await t2.start();
    edit(t1, b, (s) => ({ ...s, diary: [diaryEntry("from-t1")] }));

    let release!: () => void;
    server.control.gate = new Promise<void>((resolve) => (release = resolve));
    const inFlight = t1.syncNow();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const blocked = await t2.syncNow();
    expect(blocked.skipped).toBe("locked");

    t1.stop(); // tab 1 closes mid-run
    release();
    server.control.gate = null;
    await inFlight;

    edit(t2, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("from-t2", { meal: "dinner" })] }));
    b.clock.t += 60_000;
    const taken = await t2.syncNow();
    expect(taken.skipped).toBeNull();
    expect(taken.error).toBeNull();
    expect(entryRows(server).map((r) => r.client_entry_id).sort()).toEqual(["from-t1", "from-t2"]);
    t2.stop();
  });
});

/* ------------------------------------------------------------------ 6 · sign-out and re-sign-in */

describe("S-02-TEST 6 · sign-out, and what comes back on re-sign-in", () => {
  it("sign-out clears outbox, cursor, shadow and status but keeps the local diary", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = tab(server, b);
    await c.start();
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1")] })); // queued, not yet pushed
    c.signOut();
    expect(syncKeys(b)).toEqual([]);
    expect(outboxOf(b)).toEqual([]);
    expect(b.disk.diary.map((e) => e.id)).toEqual(["e1"]);
  });

  // FIXED in S-02-R2 (was S-02-TEST-F1): the inert last-synced snapshot kept at sign-out lets the same account's re-sign-in see the edit.
  it("a guest edit made while signed out reaches the account on re-sign-in, it is not lost", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = tab(server, b);
    await c.start();
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1")] }));
    await settle(c, b);
    c.signOut();
    // Signed out: this device edits e1 (no sync tab is running).
    b.disk.diary = [diaryEntry("e1", { grams: 150 })];
    const again = tab(server, b);
    await again.start();
    b.clock.t += 60_000;
    await again.syncNow();
    expect(b.disk.diary.find((e) => e.id === "e1")?.grams).toBe(150);
    expect(entryRow(server, "e1")?.grams).toBe(150);
    again.stop();
  });

  // FIXED in S-02-R2 (was S-02-TEST-F2): the removal becomes a soft delete on re-sign-in.
  it("a diary row deleted while signed out is not resurrected by re-sign-in (S-02 caveat)", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = tab(server, b);
    await c.start();
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1"), diaryEntry("e2", { meal: "dinner" })] }));
    await settle(c, b);
    c.signOut();
    b.disk.diary = [diaryEntry("e2", { meal: "dinner" })]; // deleted e1 on this device while signed out
    const again = tab(server, b);
    await again.start();
    b.clock.t += 60_000;
    await again.syncNow();
    expect(b.disk.diary.map((e) => e.id)).toEqual(["e2"]);
    again.stop();
  });
});

/* ------------------------------------------------------------------ 7 · status truthfulness (controller/hook) */

describe("S-02-TEST 7 · roundTripConfirmed and status", () => {
  it("a failed PULL (push fine) leaves roundTripConfirmed false; a later full success sets it", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const real = server.fetch;
    let failPull = true;
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = String(init?.method ?? "GET");
      if (failPull && method === "GET" && String(input).includes("/rest/v1/diary_entries")) return new Response("{}", { status: 500 });
      return real(input, init);
    }) as unknown as typeof fetch;
    const c = tab(server, b, { fetchImpl });
    await c.start();
    expect(c.getView().roundTripConfirmed).toBe(false);
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1")] }));
    b.clock.t += 60_000;
    const r1 = await c.syncNow();
    expect(r1.error).not.toBeNull();
    expect(entryRow(server, "e1")).toBeDefined(); // the push did land
    expect(c.getView().roundTripConfirmed).toBe(false);
    expect(c.getView().lastSyncedAt).toBeNull();
    failPull = false;
    b.clock.t += 60_000;
    await c.syncNow();
    expect(c.getView().roundTripConfirmed).toBe(true);
    expect(c.getView().lastSyncedAt).not.toBeNull();
    c.stop();
  });
});

/* ------------------------------------------------------------------ 8 · token refresh (auth lib) */

describe("S-02-TEST 8 · access-token refresh", () => {
  beforeEach(() => {
    stubHostedEnv();
    window.localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("proactive: a token inside the 60 s lead is renewed BEFORE it expires; one with 10 min left is not touched", async () => {
    const g = fakeGoTrue();
    const refresher = createSessionRefresher({ fetchImpl: g.fetch, lock: async (work) => work() });
    seedHosted({ expiresIn: 10 * 60_000 });
    await expect(refresher.getAccessCredentials()).resolves.toMatchObject({ accessToken: ACCESS });
    expect(g.ctl.calls).toBe(0);
    seedHosted({ expiresIn: 45_000 });
    const creds = await refresher.getAccessCredentials();
    expect(g.ctl.calls).toBe(1);
    expect(creds?.accessToken).toBe(`${ACCESS}-a1`);
    expect(readRefreshableSession()?.expiresAt).toBeGreaterThan(Date.now() + REFRESH_LEAD_MS);
  });

  it("proactive timer: keepSessionFresh refreshes REFRESH_LEAD_MS before expiry, not at expiry", async () => {
    vi.useFakeTimers({ now: Date.now() });
    const g = fakeGoTrue();
    const refresher = createSessionRefresher({ fetchImpl: g.fetch, lock: async (work) => work() });
    seedHosted({ expiresIn: 300_000 });
    const onSession = vi.fn();
    const off = refresher.keepSessionFresh({ onSession, onSignedOut: vi.fn() });
    await vi.advanceTimersByTimeAsync(300_000 - REFRESH_LEAD_MS - 1_000);
    expect(g.ctl.calls).toBe(0);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(g.ctl.calls).toBe(1);
    off();
  });

  it("single-flight: five concurrent forced renewals make ONE rotation and all get the same new token", async () => {
    const g = fakeGoTrue();
    const refresher = createSessionRefresher({ fetchImpl: g.fetch });
    seedHosted();
    const results = await Promise.all(Array.from({ length: 5 }, () => refresher.getAccessCredentials({ forceRefresh: true })));
    expect(g.ctl.calls).toBe(1);
    expect(new Set(results.map((r) => r?.accessToken)).size).toBe(1);
  });

  it("cross-tab: two tabs refreshing the same stale session at once spend the single-use refresh token ONCE", async () => {
    const g = fakeGoTrue();
    seedHosted({ expiresIn: 1_000 });
    const tabA = createSessionRefresher({ fetchImpl: g.fetch });
    const tabB = createSessionRefresher({ fetchImpl: g.fetch });
    const [a, b2] = await Promise.all([tabA.refresh(), tabB.refresh()]);
    expect(g.ctl.calls).toBe(1);
    expect(a.status).toBe("ok");
    expect(b2.status).toBe("ok");
    expect(readRefreshableSession()?.refreshToken).toBe(`${REFRESH}-r1`);
  });

  it("revoked: 400 → signed out, session removed, diary (bloom:v1) untouched, message has no token text", async () => {
    const g = fakeGoTrue();
    g.ctl.revoked = true;
    const diaryJson = JSON.stringify({ version: 1, diary: [{ id: "keep-me" }] });
    window.localStorage.setItem("bloom:v1", diaryJson);
    seedHosted({ expiresIn: 1_000 });
    const refresher = createSessionRefresher({ fetchImpl: g.fetch, lock: async (work) => work() });
    const signedOut = vi.fn();
    const off = refresher.keepSessionFresh({ onSession: vi.fn(), onSignedOut: signedOut });
    const result = await refresher.refresh();
    off();
    expect(result).toEqual({ status: "signed-out", message: SESSION_EXPIRED_MESSAGE });
    expect(window.localStorage.getItem(AUTH_SESSION_KEY)).toBeNull();
    expect(window.localStorage.getItem("bloom:v1")).toBe(diaryJson);
    expect(JSON.stringify(result)).not.toContain(ACCESS);
    expect(JSON.stringify(result)).not.toContain(REFRESH);
  });

  it("network error and 5xx: session KEPT, status offline (not signed out), stale token still served to a plain request", async () => {
    for (const mode of ["down", "500"] as const) {
      window.localStorage.clear();
      const g = fakeGoTrue();
      if (mode === "down") g.ctl.down = true;
      else g.ctl.status = 503;
      seedHosted({ expiresIn: 1_000 });
      const refresher = createSessionRefresher({ fetchImpl: g.fetch, lock: async (work) => work() });
      const result = await refresher.refresh();
      expect(result.status).toBe("offline");
      expect(window.localStorage.getItem(AUTH_SESSION_KEY)).not.toBeNull();
      const plain = await refresher.getAccessCredentials();
      expect(plain?.accessToken).toBe(ACCESS);
      await expect(refresher.getAccessCredentials({ forceRefresh: true })).rejects.toBeInstanceOf(AuthRefreshOfflineError);
    }
  });

  it("no token text in any console call or returned message on the failure paths", async () => {
    const spies = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error"), vi.spyOn(console, "info"), vi.spyOn(console, "debug")];
    const g = fakeGoTrue();
    g.ctl.down = true;
    seedHosted({ expiresIn: 1_000 });
    const refresher = createSessionRefresher({ fetchImpl: g.fetch, lock: async (work) => work() });
    const outcomes: unknown[] = [];
    outcomes.push(await refresher.refresh());
    outcomes.push(await refresher.getAccessCredentials({ forceRefresh: true }).catch((e) => e));
    g.ctl.down = false;
    g.ctl.revoked = true;
    outcomes.push(await refresher.refresh());
    const blob = JSON.stringify(outcomes) + spies.flatMap((s) => s.mock.calls.map((args) => JSON.stringify(args))).join("\n");
    expect(blob).not.toContain(ACCESS);
    expect(blob).not.toContain(REFRESH);
  });

  it("a rejected token (401 from PostgREST) is renewed once and the write retried; the user is not signed out", async () => {
    const g = fakeGoTrue();
    const server = createFakeSupabase();
    const b = browser();
    const real = server.fetch;
    // Access token the server considers stale: PostgREST answers 401 for it, and only a renewed token passes.
    const STALE = `token-${OWNER}-stale`;
    seedHosted({ accessToken: STALE, expiresIn: 3_600_000 });
    const refresher = createSessionRefresher({ fetchImpl: g.fetch, lock: async (work) => work() });
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if ((headers.Authorization ?? "") === `Bearer ${STALE}`) return new Response(JSON.stringify({ code: "PGRST301", message: "JWT expired" }), { status: 401 });
      if (String(input).includes("/auth/v1/")) return g.fetch(input, init);
      return real(input, { ...init, headers: { ...headers, Authorization: `Bearer token-${OWNER}` } });
    }) as unknown as typeof fetch;
    const c = tab(server, b, { fetchImpl, getCredentials: (opts) => refresher.getAccessCredentials(opts) });
    await c.start();
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1")] }));
    b.clock.t += 60_000;
    const result = await c.syncNow();
    expect(result.error).toBeNull();
    expect(entryRow(server, "e1")).toBeDefined();
    expect(window.localStorage.getItem(AUTH_SESSION_KEY)).not.toBeNull();
    c.stop();
  });
});
