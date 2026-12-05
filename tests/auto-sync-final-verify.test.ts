import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createLeaseLock,
  createMemoryStore,
  createOutbox,
  createSyncController,
  RESYNC_DELAYS_MS,
  type LocalSnapshot,
  type LocalStore,
  type SyncController,
  type SyncReason,
} from "../src/lib/sync";
import { getFoodResolver } from "../src/lib/foods";
import type { CustomFood, DiaryEntry } from "../src/lib/storage";

/* AUTO-SYNC-FINAL-VERIFY · independent tester (not the builder). REAL engine + REAL controller + a stateful PostgREST double
 * (harness copied from tests/sync-r6-verify.test.tsx), vitest fake timers (Date + timers), happy-dom window events.
 * Every number below is measured on the controller's own clock, not asserted from a stub. */

const OWNER = "11111111-1111-4111-8111-111111111111";
const BASE_URL = "https://sync-test.invalid";
const ANON = "anon-test-key";
const T0 = Date.parse("2026-12-04T10:00:00.000Z");
const CHICKEN = "usda-171477";
const DAY = "2026-12-04";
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


/* ------------------------------------------------------------------ my rig */

type Mode = "up" | "down503" | "unreachable" | "refuse-entries";
const NET = { mode: "up" as Mode };

function wrapped(server: Fake): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = String(init?.method ?? "GET");
    const url = String(input);
    if (NET.mode === "unreachable") throw new TypeError("Failed to fetch");
    if (NET.mode === "down503") {
      server.log.push({ method, table: new URL(url).pathname.replace("/rest/v1/", ""), query: {}, body: undefined, authorization: null, apikey: null });
      return new Response(JSON.stringify({ message: "unavailable" }), { status: 503, headers: { "content-type": "application/json" } });
    }
    if (NET.mode === "refuse-entries" && method !== "GET" && url.includes("/diary_entries")) {
      server.log.push({ method, table: "diary_entries", query: {}, body: undefined, authorization: null, apikey: null });
      return new Response(JSON.stringify({ code: "42501", message: "refused" }), { status: 403, headers: { "content-type": "application/json" } });
    }
    return server.fetch(input, init);
  }) as typeof fetch;
}

interface Live {
  c: SyncController;
  b: Browser;
  calls: Array<{ reason: SyncReason | undefined; at: number }>;
  server: Fake;
  retryBlockedCalls: number[];
}

function live(server: Fake, b: Browser = browser(), over: Partial<Parameters<typeof createSyncController>[0]> = {}): Live {
  const c = createSyncController({
    userId: OWNER,
    baseUrl: BASE_URL,
    anonKey: ANON,
    getCredentials: async () => ({ userId: OWNER, accessToken: `token-${OWNER}` }),
    local: b.disk,
    store: b.store,
    lookupFor: (customFoods) => getFoodResolver(customFoods),
    fetchImpl: wrapped(server),
    lock: createLeaseLock(b.store, { now: () => Date.now(), sleep: async () => undefined, token: () => `holder-${(holder += 1)}` }),
    newId: () => "guest-marker-1",
    timezone: () => "UTC",
    autoSync: true,
    ...over, // intentionally NO enqueueDelayMs / minIntervalMs / intervalMs: the shipped defaults are under test
  });
  const calls: Live["calls"] = [];
  const retryBlockedCalls: number[] = [];
  const original = c.engine.syncNow.bind(c.engine);
  c.engine.syncNow = ((reason?: SyncReason, options?: never) => {
    calls.push({ reason, at: Date.now() });
    return original(reason, options);
  }) as typeof c.engine.syncNow;
  const rb = c.engine.retryBlocked.bind(c.engine);
  c.engine.retryBlocked = (() => {
    retryBlockedCalls.push(Date.now());
    return rb();
  }) as typeof c.engine.retryBlocked;
  return { c, b, calls, server, retryBlockedCalls };
}

function setOnline(value: boolean): void {
  Object.defineProperty(navigator, "onLine", { configurable: true, value });
  window.dispatchEvent(new Event(value ? "online" : "offline"));
}
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const reasons = (l: Live) => l.calls.map((x) => x.reason);
const count = (l: Live, r: SyncReason) => l.calls.filter((x) => x.reason === r).length;

let open: Live[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  NET.mode = "up";
  open = [];
  setOnline(true);
});
afterEach(() => {
  for (const l of open) l.c.stop();
  vi.useRealTimers();
  setOnline(true);
});
const start = async (l: Live) => {
  open.push(l);
  await l.c.start();
  await advance(0);
};

const addEntry = (l: Live, id: string, grams = 100) =>
  edit(l.c, l.b, (s) => ({ ...s, diary: [...s.diary, diaryEntry(id, { grams, addedAt: Date.now() })] }));

/* ------------------------------------------------------------------ 1 · timings */

describe("1 · every timing, real engine", () => {
  it("1a schedule: after a failed run the attempts run at +5, +15, +35, +75, +155 s (5/10/20/40/80 apart), then stop", async () => {
    NET.mode = "down503";
    const l = live(tabServer());
    await start(l);
    const failedAt = l.calls[0].at; // the sign-in run, which failed
    expect(l.calls[0].reason).toBe("signin");
    expect(l.c.getView().retrying).toEqual({ attempt: 1, of: 5 });
    await advance(200_000);
    const retries = l.calls.filter((x) => x.reason === "retry").map((x) => x.at - failedAt);
    console.log("RETRY OFFSETS (ms after first failure):", JSON.stringify(retries));
    expect(retries).toEqual([5_000, 15_000, 35_000, 75_000, 155_000]);
    expect(RESYNC_DELAYS_MS).toEqual([5_000, 10_000, 20_000, 40_000, 80_000]);
    const v = l.c.getView();
    expect(v.stalled).toBe(true);
    expect(v.retrying).toBeUndefined();
    // and view counter n of 5 on the way (sampled below in 1b)
  });

  it("1b the status counts (1 of 5) … (5 of 5) while waiting/running, then stalled", async () => {
    NET.mode = "down503";
    const l = live(tabServer());
    await start(l);
    const seen: string[] = [];
    l.c.subscribe((v) => seen.push(v.stalled ? "stalled" : v.retrying ? `${v.retrying.attempt}/${v.retrying.of}` : "-"));
    await advance(200_000);
    const dedup = seen.filter((s, i) => s !== seen[i - 1]);
    console.log("VIEW SEQUENCE:", dedup.join(" > "));
    expect(dedup).toEqual(expect.arrayContaining(["2/5", "3/5", "4/5", "5/5", "stalled"]));
    expect(dedup[dedup.length - 1]).toBe("stalled");
  });

  it("1c stalled: nothing runs and no fetch for 30 min, whatever fires (poll, focus, visibility, online, local change)", async () => {
    NET.mode = "down503";
    const l = live(tabServer());
    await start(l);
    await advance(200_000);
    expect(l.c.getView().stalled).toBe(true);
    const calls = l.calls.length;
    const fetches = l.server.log.length;
    for (let i = 0; i < 30; i++) {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
      addEntry(l, `during-stall-${i}`);
      await advance(60_000);
    }
    expect(l.calls.length).toBe(calls);
    expect(l.server.log.length).toBe(fetches);
    expect(l.c.getView().stalled).toBe(true);
    expect(l.c.getView().pendingCount).toBeGreaterThanOrEqual(30); // kept
  });

  it("1d success mid-sequence resets the count, resumes the 8 s poll, and a later failure starts at 5 s again", async () => {
    NET.mode = "down503";
    const l = live(tabServer());
    await start(l);
    await advance(5_000 + 10_000); // attempts 1 and 2 failed (+5, +15)
    expect(count(l, "retry")).toBe(2);
    NET.mode = "up";
    await advance(20_000); // attempt 3 at +35 succeeds
    expect(count(l, "retry")).toBe(3);
    expect(l.c.getView().retrying).toBeUndefined();
    expect(l.c.getView().stalled).toBeUndefined();
    const t3 = l.calls.filter((x) => x.reason === "retry")[2].at;
    const before = count(l, "interval");
    await advance(80_000);
    const ticks = l.calls.filter((x) => x.reason === "interval" && x.at > t3).map((x) => x.at);
    console.log("POLL AFTER RECOVERY gaps:", JSON.stringify(ticks.slice(1).map((t, i) => t - ticks[i])), "n=", ticks.length, "(before", before, ")");
    expect(ticks.length).toBeGreaterThanOrEqual(9);
    for (let i = 1; i < ticks.length; i++) expect(ticks[i] - ticks[i - 1]).toBe(8_000);
    // second outage: schedule restarts at 5 s, attempt counter at 1
    NET.mode = "down503";
    await advance(8_000);
    const failAt = l.calls[l.calls.length - 1].at;
    expect(l.c.getView().retrying).toEqual({ attempt: 1, of: 5 });
    const prior = count(l, "retry");
    await advance(5_000);
    const next = l.calls.filter((x) => x.reason === "retry").slice(prior);
    expect(next.map((x) => x.at - failAt)).toEqual([5_000]);
  });

  it("1e while the sequence runs: poll/focus/visibility/enqueue add NO runs; only retry attempts reach the engine", async () => {
    NET.mode = "down503";
    const l = live(tabServer());
    await start(l);
    for (let s = 0; s < 150; s++) {
      if (s % 3 === 0) window.dispatchEvent(new Event("focus"));
      if (s % 4 === 0) document.dispatchEvent(new Event("visibilitychange"));
      if (s % 20 === 0) addEntry(l, `e-${s}`);
      await advance(1_000);
    }
    const kinds = new Set(reasons(l));
    console.log("ENGINE RUN REASONS DURING SEQUENCE:", JSON.stringify(reasons(l)));
    expect([...kinds].sort()).toEqual(["retry", "signin"]);
    expect(count(l, "retry")).toBeLessThanOrEqual(5);
  });

  it("1f online during the sequence runs the next attempt at once and it counts; timer is not double-fired", async () => {
    NET.mode = "down503";
    const l = live(tabServer());
    await start(l);
    await advance(2_000);
    expect(count(l, "retry")).toBe(0);
    window.dispatchEvent(new Event("online")); // t=+2 s, attempt 1 due at +5
    await advance(0);
    expect(count(l, "retry")).toBe(1);
    expect(l.c.getView().retrying).toEqual({ attempt: 2, of: 5 });
    await advance(3_500); // the old +5 timer must not fire a second attempt
    expect(count(l, "retry")).toBe(1);
    await advance(10_000); // next attempt = 10 s after the failed online-attempt (at +2): +12
    const rt = l.calls.filter((x) => x.reason === "retry").map((x) => x.at - l.calls[0].at);
    console.log("ONLINE-DRIVEN OFFSETS:", JSON.stringify(rt));
    expect(rt).toEqual([2_000, 12_000]);
  });

  it("1g offline is not a failure: no attempt, no poll, no fetch; status offline; `online` syncs at once", async () => {
    const l = live(tabServer());
    await start(l);
    expect(l.c.getView().phase).toBe("idle");
    NET.mode = "unreachable";
    setOnline(false);
    addEntry(l, "while-offline");
    await advance(120_000);
    window.dispatchEvent(new Event("focus"));
    await advance(2_000);
    const v = l.c.getView();
    expect(v.phase).toBe("offline");
    expect(v.retrying).toBeUndefined();
    expect(v.stalled).toBeUndefined();
    expect(count(l, "retry")).toBe(0);
    const before = l.calls.length;
    const fetchedBefore = l.server.log.length;
    await advance(300_000);
    expect(l.calls.length).toBe(before);
    expect(l.server.log.length).toBe(fetchedBefore);
    NET.mode = "up";
    setOnline(true);
    await advance(0);
    await advance(100);
    expect(l.calls[l.calls.length - 1].reason).toBe("online");
    expect(l.server.db.diary_entries.map((r) => r.client_entry_id)).toContain("while-offline");
    expect(l.c.getView().pendingCount).toBe(0);
    expect(l.c.getView().phase).toBe("idle");
  });

  it("1h going offline mid-sequence: attempts pause (not consumed, not stalled even after 10 min); online continues the count", async () => {
    NET.mode = "down503";
    const l = live(tabServer());
    await start(l);
    await advance(5_000 + 10_000 + 1); // attempts 1,2 done
    expect(count(l, "retry")).toBe(2);
    NET.mode = "unreachable";
    setOnline(false);
    await advance(600_000);
    expect(count(l, "retry")).toBe(2);
    expect(l.c.getView().stalled).toBeUndefined();
    expect(l.c.getView().phase).toBe("offline");
    NET.mode = "down503";
    setOnline(true); // back, server still down: attempt 3 runs at once
    await advance(0);
    expect(count(l, "retry")).toBe(3);
    expect(l.c.getView().retrying).toEqual({ attempt: 4, of: 5 });
  });

  it("1i push ≈0.5 s after a local change; a typing burst never delays past 1 s from the first change", async () => {
    const l = live(tabServer());
    await start(l);
    await advance(10_000);
    const base = l.server.log.length;
    // single change
    const t0 = Date.now();
    addEntry(l, "single");
    await advance(400);
    expect(l.server.log.length).toBe(base);
    await advance(150);
    const firstPush = l.server.log.slice(base).find((x) => x.method === "POST" && x.table === "diary_entries");
    console.log("SINGLE: push issued by", Date.now() - t0, "ms; posted entries:", l.server.calls("POST", "diary_entries").length);
    expect(firstPush).toBeTruthy();
    // burst: a change every 100 ms for 5 s → the first push must start ≤ 1 000 ms after the first change of the burst
    await advance(20_000);
    const posts0 = l.server.calls("POST", "diary_entries").length;
    const tb = Date.now();
    let pushedAt = -1;
    for (let i = 0; i < 500 && pushedAt < 0; i++) {
      if (i % 10 === 0 && i < 400) addEntry(l, `burst-${i}`);
      await advance(10);
      if (l.server.calls("POST", "diary_entries").length > posts0) pushedAt = Date.now() - tb;
    }
    console.log("BURST (edit every 100 ms): first push", pushedAt, "ms after the first change");
    expect(pushedAt).toBeGreaterThan(0);
    expect(pushedAt).toBeLessThanOrEqual(1_000);
  });

  it("1j focus/visibility pulls: skipped within 2 s of the last run, run after 2 s", async () => {
    const l = live(tabServer());
    await start(l);
    await advance(3_000);
    // a quiet moment inside a poll gap (poll ticks at 8, 16 …)
    const polls = count(l, "interval");
    const base = l.server.log.length;
    window.dispatchEvent(new Event("focus")); // last run was the signin at 0; now 3 s => runs
    await advance(10);
    const afterFirst = l.server.log.length;
    expect(afterFirst).toBeGreaterThan(base);
    const t = Date.now();
    await advance(1_000);
    window.dispatchEvent(new Event("focus")); // 1 s after the last finished run => skipped
    document.dispatchEvent(new Event("visibilitychange"));
    await advance(10);
    expect(l.server.log.length).toBe(afterFirst);
    await advance(1_100); // now > 2 s after
    window.dispatchEvent(new Event("focus"));
    await advance(10);
    expect(l.server.log.length).toBeGreaterThan(afterFirst);
    void t; void polls;
  });

  it("1k the poll is every 8 s while visible and silent while hidden", async () => {
    const l = live(tabServer());
    await start(l);
    await advance(60_000);
    const ticks = l.calls.filter((x) => x.reason === "interval").map((x) => x.at);
    console.log("POLL gaps:", JSON.stringify(ticks.slice(1).map((t, i) => t - ticks[i])), "count in 60 s:", ticks.length);
    expect(ticks.length).toBe(7);
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    const n = count(l, "interval");
    await advance(60_000);
    expect(count(l, "interval")).toBe(n);
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  });

  it("1l no WebSocket is constructed by the controller (Realtime default off)", async () => {
    const original = (globalThis as { WebSocket?: unknown }).WebSocket;
    let built = 0;
    (globalThis as { WebSocket?: unknown }).WebSocket = function () { built += 1; throw new Error("no sockets expected"); } as unknown;
    try {
      const l = live(tabServer());
      await start(l);
      await advance(60_000);
      expect(built).toBe(0);
    } finally {
      (globalThis as { WebSocket?: unknown }).WebSocket = original;
    }
  });

  it("1m refused changes are reopened at every attempt (a 403 on entries, then the server accepts)", async () => {
    const l = live(tabServer());
    await start(l);
    NET.mode = "refuse-entries";
    addEntry(l, "refused-one");
    await advance(2_000);
    const v1 = l.c.getView();
    console.log("AFTER REFUSAL: blocked", v1.blockedCount, "pending", v1.pendingCount, "retrying", JSON.stringify(v1.retrying), "phase", v1.phase);
    expect(v1.blockedCount + v1.pendingCount).toBeGreaterThan(0);
    const posts = () => l.server.log.filter((x) => x.method === "POST" && x.table === "diary_entries").length;
    const p0 = posts();
    await advance(5_000);
    const p1 = posts();
    await advance(10_000);
    const p2 = posts();
    console.log("POSTs to diary_entries per attempt:", p0, p1, p2, "retryBlocked() calls:", l.retryBlockedCalls.length);
    expect(p1).toBeGreaterThan(p0);
    expect(p2).toBeGreaterThan(p1);
    expect(l.retryBlockedCalls.length).toBeGreaterThanOrEqual(2);
    NET.mode = "up";
    await advance(20_000);
    expect(l.server.db.diary_entries.filter((r) => r.client_entry_id === "refused-one")).toHaveLength(1);
    expect(l.c.getView().blockedCount).toBe(0);
    expect(l.c.getView().retrying).toBeUndefined();
  });

  it("1n refused changes forever: exactly 5 attempts, then the change is set aside (r3): no stall, the 8 s poll is back", async () => {
    // Rewritten for r3: the original test (written before r3 landed) asserted `stalled === true` here. r3 (tests/sync-set-aside.test.tsx)
    // sets a change aside when refused changes are the only problem on the 5th attempt, so nothing stalls.
    const l = live(tabServer());
    await start(l);
    NET.mode = "refuse-entries";
    addEntry(l, "never-accepted");
    await advance(300_000);
    expect(count(l, "retry")).toBe(5);
    const view = l.c.getView();
    expect(view.stalled).toBeUndefined();
    expect(view.retrying).toBeUndefined();
    expect(view.blockedCount).toBe(0);
    expect(view.setAsideCount).toBe(1);
  });
});

/* ------------------------------------------------------------------ 6 · data safety */

describe("6 · data safety", () => {
  it("6a changes made while retrying go out after recovery: once each, no duplicates", async () => {
    NET.mode = "down503";
    const server = tabServer();
    const l = live(server);
    await start(l);
    addEntry(l, "while-retrying-1");
    await advance(6_000);
    addEntry(l, "while-retrying-2");
    await advance(1_000);
    NET.mode = "up";
    await advance(60_000);
    const ids = server.db.diary_entries.map((r) => r.client_entry_id).sort();
    expect(ids).toEqual(["while-retrying-1", "while-retrying-2"]);
    expect(l.c.getView().pendingCount).toBe(0);
    expect(l.c.getView().retrying).toBeUndefined();
  });

  it("6b changes made while STALLED are kept and go out exactly once after a reload (new controller, same storage)", async () => {
    NET.mode = "down503";
    const server = tabServer();
    const b = browser();
    const l = live(server, b);
    await start(l);
    addEntry(l, "pre-stall");
    await advance(200_000);
    expect(l.c.getView().stalled).toBe(true);
    addEntry(l, "during-stall-a");
    edit(l.c, b, (s) => ({ ...s, diary: s.diary.map((e) => (e.id === "pre-stall" ? { ...e, grams: 222 } : e)) }));
    await advance(10_000);
    expect(l.server.db.diary_entries).toHaveLength(0);
    expect(outboxOf(b).length).toBeGreaterThan(0);
    // reload while the server is healthy again
    l.c.stop();
    NET.mode = "up";
    const reloaded = live(server, b);
    await start(reloaded);
    await advance(20_000);
    const rows = server.db.diary_entries;
    console.log("SERVER ROWS after reload:", JSON.stringify(rows.map((r) => [r.client_entry_id, r.grams, r.deleted_at])));
    expect(rows.map((r) => r.client_entry_id).sort()).toEqual(["during-stall-a", "pre-stall"]);
    expect(rows.find((r) => r.client_entry_id === "pre-stall")!.grams).toBe(222);
    expect(reloaded.c.getView().pendingCount).toBe(0);
    expect(reloaded.c.getView().stalled).toBeUndefined();
    expect(outboxOf(b)).toHaveLength(0);
  });

  it("6c a reload while the server is STILL down starts a fresh sequence (not stalled at once)", async () => {
    NET.mode = "down503";
    const server = tabServer();
    const b = browser();
    const l = live(server, b);
    await start(l);
    await advance(200_000);
    expect(l.c.getView().stalled).toBe(true);
    l.c.stop();
    const reloaded = live(server, b);
    await start(reloaded);
    expect(reloaded.c.getView().stalled).toBeUndefined();
    expect(reloaded.c.getView().retrying).toEqual({ attempt: 1, of: 5 });
  });

  it("6d a soft delete made while stalled propagates after reload", async () => {
    const server = tabServer();
    const b = browser();
    const l = live(server, b);
    await start(l);
    addEntry(l, "to-delete");
    await advance(2_000);
    expect(server.db.diary_entries).toHaveLength(1);
    NET.mode = "down503";
    await advance(20_000 + 8_000);
    await advance(200_000);
    expect(l.c.getView().stalled).toBe(true);
    edit(l.c, b, (s) => ({ ...s, diary: s.diary.filter((e) => e.id !== "to-delete") }));
    l.c.stop();
    NET.mode = "up";
    const reloaded = live(server, b);
    await start(reloaded);
    await advance(20_000);
    expect(server.db.diary_entries).toHaveLength(1);
    expect(server.db.diary_entries[0].deleted_at).not.toBeNull();
  });
});

describe("expired sign-in", () => {
  it("1o no session (credentials gone) is 'Sign in again', not a failure: no attempts, never stalled", async () => {
    const l = live(tabServer(), browser(), { getCredentials: async () => null });
    await start(l);
    await advance(400_000);
    const v = l.c.getView();
    console.log("NO SESSION:", JSON.stringify({ error: v.error, retrying: v.retrying, stalled: v.stalled, phase: v.phase, retryRuns: count(l, "retry") }));
    expect(v.error?.kind).toBe("signed-out");
    expect(count(l, "retry")).toBe(0);
    expect(v.retrying).toBeUndefined();
    expect(v.stalled).toBeUndefined();
  });

  it("1p OBSERVATION: a server 401 on a token the client still believes valid is an ordinary failure (5 attempts, then 'reload'), not 'Sign in again'", async () => {
    const l = live(tabServer(), browser(), { getCredentials: async () => ({ userId: OWNER, accessToken: "rejected-token" }) });
    await start(l);
    await advance(400_000);
    const v = l.c.getView();
    console.log("SERVER 401:", JSON.stringify({ error: v.error, stalled: v.stalled, retryRuns: count(l, "retry") }));
    expect(v.error?.kind).toBe("auth");
    expect(count(l, "retry")).toBe(5);
    expect(v.stalled).toBe(true);
  });
});

const outboxOf = (b: Browser) => createOutbox({ ownerId: OWNER, store: b.store }).list();

function tabServer(): Fake {
  return createFakeSupabase();
}
