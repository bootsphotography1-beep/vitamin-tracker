import { beforeEach, afterEach, describe, expect, it } from "vitest";
import {
  createLeaseLock,
  createMemoryStore,
  createOutbox,
  createSyncController,
  ROW_OWNERS_KEY,
  SESSION_OWNER_KEY,
  stampCreatedRows,
  type LocalSnapshot,
  type LocalStore,
  type SyncController,
} from "../src/lib/sync";
import { mergeDay } from "../src/lib/sync/merge";
import { getFoodResolver } from "../src/lib/foods";
import type { CustomFood, DiaryEntry } from "../src/lib/storage";
import { AUTH_SESSION_KEY } from "../src/lib/supabaseAuth";
import { initialAppState, reducer } from "../src/state/AppStateContext";
import { readFileSync } from "node:fs";

/* M2-R6-SYNC-TEST · independent verification of commit 1d10d32 (R6-SYNC). Written by the tester, not the builder.
 * In-memory doubles only (no network, no real account). The harness (fake Supabase, browser/tab/edit helpers) is copied from
 * tests/sync-r5-verify.test.tsx because that file exports nothing.
 * Convention: `it.fails` = an OPEN defect (FINDING, with severity). It flips to `it` when the defect is fixed.
 * Plain `it` = a claim of R6-SYNC that this verification confirmed. */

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


/* ================================================================== V1 · no client clock decides an entry conflict (ruling 1) */

describe("R6-V1 · a device clock never decides an entry conflict", () => {
  // Same race (two devices make v2 from the same v1), device 3's clock skewed by -1 h, 0, +10 min, +1 h: the server keeps the
  // first push (device 1, 120) and device 3's 130 survives as a kept copy in every case. No silent loss, no clock in the outcome.
  it.each([
    ["−60 min", -60 * 60_000],
    ["0", 0],
    ["+10 min", 10 * T_MIN],
    ["+60 min", 60 * 60_000],
  ])("same version, device 3 clock %s: server row stays 120 (v2), 130 is kept, nothing is lost", async (_label, skew) => {
    const { server, d1, d3 } = await concurrentPair(T0 + 6 * T_MIN + skew, T0 + 7 * T_MIN);
    expect(entryRow(server, "e1")).toMatchObject({ grams: 120, edit_version: 2 });
    expect(d3.getView().keptCopies).toMatchObject({ count: 1, records: [{ id: "e1", grams: 130, localVersion: 2, remoteVersion: 2 }] });
    expect(survivingGrams(server, d1, d3)).toEqual(expect.arrayContaining([120, 130]));
    d1.stop();
    d3.stop();
  });

  it("a higher edit_version wins with device 3's clock 60 min BEHIND, and the value it replaced (120) is kept as a copy", async () => {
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
    setClock(b3, T0 - 60 * T_MIN);
    edit(d3, b3, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 130 })] }));
    edit(d3, b3, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 140 })] }));
    await syncAt(d3, b3, T0 + 6 * T_MIN);
    expect(entryRow(server, "e1")).toMatchObject({ grams: 140, edit_version: 3 });
    expect(d3.getView().keptCopies).toMatchObject({ count: 1, records: [{ grams: 120, replaced: true }] });
    await syncAt(d1, b1, T0 + 8 * T_MIN);
    expect(b1.disk.diary.find((e) => e.id === "e1")?.grams).toBe(140);
    d1.stop();
    d3.stop();
  });

  it("the device-1 push that arrives first wins a tie even when device 1's clock is 60 min AHEAD (the arrival order, not the stamp)", async () => {
    const server = createFakeSupabase();
    const b1 = browser();
    const d1 = await signedInWith(server, b1, [diaryEntry("e1")]);
    setClock(b1, T0 + 60 * T_MIN);
    const b3 = browser();
    const d3 = tab(server, b3);
    await d3.start();
    await syncAt(d3, b3, T0 + 3 * T_MIN);
    edit(d1, b1, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 120 })] }));
    await syncAt(d1, b1, T0 + 61 * T_MIN);
    edit(d3, b3, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 130 })] }));
    await syncAt(d3, b3, T0 + 62 * T_MIN);
    expect(entryRow(server, "e1")).toMatchObject({ grams: 120, edit_version: 2 });
    d1.stop();
    d3.stop();
  });
});

/* ================================================================== V2 · diary_days (ruling 1, the stated exception) */

const DAYS = { date: "2026-12-01", timezone: "UTC" };
describe("R6-V2 · diary_days: a completion's precedence is a client clock", () => {
  // Real order: device R completes the day at 10:00 (its clock is 1 h fast: stamp 11:00); device L un-completes at 10:30 (correct
  // clock: stamp 10:30). L is the later edit. mergeDay (the rule the pull and pushDay both use) keeps R's completion anyway.
  it.fails("FINDING R6-V2-1 (Medium, clock decides, silent): the later real edit (un-complete at 10:30) loses to an earlier completion stamped 11:00 by a device 1 h fast", () => {
    const remoteCompletedFastClock = { ...DAYS, completedAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-03T11:00:00.000Z" };
    const localUncompletedRightClock = { ...DAYS, completedAt: null, updatedAt: "2026-12-03T10:30:00.000Z" };
    expect(mergeDay(localUncompletedRightClock, remoteCompletedFastClock).source).toBe("local");
  });

  it("the same clock-decided rule, shown directly: the winner flips with the stamp alone (the proof that no version decides days)", () => {
    const local = { ...DAYS, completedAt: null, updatedAt: "2026-12-03T10:30:00.000Z" };
    const remoteSameMoment = { ...DAYS, completedAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-03T10:29:00.000Z" };
    const remoteFastClock = { ...remoteSameMoment, updatedAt: "2026-12-03T11:00:00.000Z" };
    expect(mergeDay(local, remoteSameMoment).source).toBe("local");
    expect(mergeDay(local, remoteFastClock).source).toBe("remote"); // same content, different clock, different outcome
  });

  // The app wiring (read from source; the controller and adapter are the only path into the engine):
  //  • controller.ts applyWinner / applyRemote pass `days: []` to applyRemoteBatch, and adapter.ts never reads batch.days;
  //  • nothing in src/ calls engine.enqueueDay except the engine's own definition;
  //  • firstSignIn is called without localDays.
  // So a completion made in the app is never sent and a remote completion is never applied. The clock rule above is dormant.
  it.fails("FINDING R6-V2-2 (Medium, product gap, not in R6-SYNC's claims): a day completion made on a signed-in device reaches the account (the app enqueues day ops)", () => {
    const sources = ["src/lib/sync/controller.ts", "src/lib/sync/adapter.ts", "src/state/SyncContext.tsx", "src/state/AppStateContext.tsx"].map((p) => readFileSync(p, "utf8")).join("\n");
    expect(sources).toMatch(/enqueueDay\(|localDays:/);
  });
});

/* ================================================================== V3 · the creation stamp and the cases it does not cover (ruling 2) */

const signIn = (userId: string) =>
  window.localStorage.setItem(
    AUTH_SESSION_KEY,
    JSON.stringify({ accessToken: "hosted-token", refreshToken: "refresh", expiresAt: Date.now() + 3_600_000, user: { id: userId, email: "t@example.invalid" } }),
  );
const ownerOfKey = (key: string): string | null => {
  const raw = window.localStorage.getItem(ROW_OWNERS_KEY);
  const doc = raw ? (JSON.parse(raw) as { users: string[]; rows: Record<string, number> }) : null;
  const index = doc?.rows[key];
  return doc && typeof index === "number" ? doc.users[index] ?? null : null;
};
const fmEntry = (id: string): DiaryEntry => ({ id, date: DAY, foodId: CHICKEN, grams: 80, name: "Egg", meal: "breakfast", addedAt: 9 });

describe("R6-V3 · rows the creation stamp does not reach stay guest (no silent upload)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });
  afterEach(() => {
    window.localStorage.clear();
  });

  it("a first-meal commit (onboarding) while signed in: the row is NOT uploaded by the account on its own; the person is asked (adoption view)", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("a-food")]);
    c.stop();
    // the first-meal hook's durable write (firstMealSync adds the row; the hook stamps nothing, see the it.fails below)
    b.disk.diary = [...b.disk.diary, fmEntry("fm1")];
    b.clock.t += 2 * 60 * 60_000;
    const again = tab(server, b);
    await again.start();
    await settle(again, b);
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id)).toEqual(["a-food"]);
    expect(again.getView().unattributedCount).toBe(1);
    expect(ownerOfKey("entry:fm1")).toBeNull();
    again.stop();
  });

  it.fails("FINDING R6-V3-1 (Low, inconsistent, safe): a first-meal row written while signed in carries its account from creation, as every other new row does", () => {
    signIn(A);
    const next = reducer(initialAppState(), { type: "firstMealSync", firstMeal: null, addEntries: [fmEntry("fm2")] } as never);
    expect(next.diary.map((e) => e.id)).toEqual(["fm2"]);
    expect(ownerOfKey("entry:fm2")).toBe(A);
  });

  it("a Replace restore on a signed-in device removes the account's synced row on the server, so every other device loses it too (documented: the confirm copy does not say so)", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("a-food")]);
    expect(entryRow(server, "a-food")?.deleted_at ?? null).toBeNull();
    // "Replace everything on this device" writes the backup's diary (without a-food) to disk: a prev→next transition
    edit(c, b, (s) => ({ ...s, diary: [] }));
    await syncAt(c, b, b.clock.t + T_MIN);
    expect(entryRow(server, "a-food")?.deleted_at).not.toBeNull();
    c.stop();
  });

  it("a Merge restore's rows (no stamp) are guest data: they are not sent by the account", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("a-food")]);
    c.stop();
    b.disk.diary = [...b.disk.diary, diaryEntry("restored-1", { meal: "dinner" })];
    b.clock.t += 2 * 60 * 60_000;
    const again = tab(server, b);
    await again.start();
    await settle(again, b);
    expect(entryRow(server, "restored-1")).toBeUndefined();
    expect(again.getView().unattributedCount).toBe(1);
    again.stop();
  });

  it("R6-V3-2 fixed: for a syncing account the Replace confirm says the account and every signed-in device lose the missing items", () => {
    const src = readFileSync("src/components/DataExportPanel.tsx", "utf8");
    expect(src).toContain('useSyncStatus().phase !== "disabled"');
    expect(src).toContain("Replace everything in your account?");
    expect(src).toMatch(/removed from your account and from every device you’re signed in on/);
    // guests and on-device accounts keep the device-only wording
    expect(src).toContain("Replace everything on this device?");
  });
});

/* ================================================================== V4 · the retired session record and its marker (ruling 2, ruling 4) */

describe("R6-V4 · no session record assigns rows; the docs-session marker holds no token or content", () => {
  it("a row whose stamp is missing is never assigned by a leftover SESSION_OWNER_KEY copy from an older build", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("a-food")]);
    c.stop();
    b.store.setItem(SESSION_OWNER_KEY, JSON.stringify({ version: 1, ownerId: OWNER, at: T0 }));
    b.disk.diary = [...b.disk.diary, diaryEntry("ghost", { meal: "snacks" })];
    b.clock.t += 2 * 60 * 60_000;
    const again = tab(server, b);
    await again.start();
    await settle(again, b);
    expect(b.store.dump()[SESSION_OWNER_KEY]).toBeUndefined();
    expect(leakedTo(server, OWNER, ["ghost"])).toEqual([]);
    again.stop();
  });

  it("the documents-session marker (DOC_SESSION_KEY) is {v, ownerId, at}: an account id and a number, never tokens or content; only ownerId is read back (source check)", () => {
    const src = readFileSync("src/lib/sync/documents.ts", "utf8");
    expect(src).toContain("JSON.stringify({ v: 1, ownerId, at: now() })");
    const reader = src.slice(src.indexOf("const otherSession"), src.indexOf('claimLocal("absorb", otherSession)'));
    const reads = [...new Set(reader.match(/parsed\.[a-zA-Z]+/g) ?? [])];
    expect(reads).toEqual(["parsed.ownerId"]);
  });
});
