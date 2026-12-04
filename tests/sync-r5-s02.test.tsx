import { describe, expect, it } from "vitest";
import {
  createLeaseLock,
  createMemoryStore,
  createOutbox,
  createShadowStore,
  createSyncController,
  ROW_OWNERS_KEY,
  SESSION_OWNER_KEY,
  stampCreatedRows,
  type LocalSnapshot,
  type LocalStore,
  type SyncController,
} from "../src/lib/sync";
import { getFoodResolver } from "../src/lib/foods";
import type { CustomFood, DiaryEntry } from "../src/lib/storage";

/* S-02-R5-S02 · regression tests for the findings fixed in round 5 (each was reproduced red before its fix) and for what the
 * fixes added. Harness copied from sync-wiring-r4.test.tsx (not shared): in-memory PostgREST double, no network, no real account. */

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

/* ================================================================== findings 2 + 3: a lost change is a visible kept copy */

describe("S-02-R5 · a signed-in change that loses is kept as a copy, counted in the status, and survives a reload", () => {
  async function lostDelete() {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    const remote = server.db.diary_entries.find((r) => r.client_entry_id === "e1")!;
    remote.grams = 999;
    remote.edit_version = 2;
    remote.updated_at = pgTime(new Date(b.clock.t + 30_000).toISOString());
    edit(c, b, (s) => ({ ...s, diary: [] }));
    await settle(c, b);
    return { server, b, c };
  }

  it("the lost delete is a record (marked deleted) and the view says one change was kept", async () => {
    const { server, b, c } = await lostDelete();
    expect(entryRow(server, "e1")).toMatchObject({ grams: 999, edit_version: 2, deleted_at: null });
    expect(b.disk.diary.map((e) => e.id)).toEqual(["e1"]);
    expect(c.getView().keptCopies).toMatchObject({ count: 1, records: [{ kind: "entry", id: "e1", deleted: true, localVersion: 2, remoteVersion: 2, name: "Chicken breast, roasted" }] });
    expect(c.getView().signedOutChanges).toBeUndefined(); // the signed-out counter is for sign-in carries only
    expect(outboxOf(b)).toEqual([]);
    c.stop();
  });

  it("the record survives a reload (a new controller on the same device) and dismissKeptCopies forgets it", async () => {
    const { b, c } = await lostDelete();
    c.stop();
    const again = tab(createFakeSupabase(), b);
    await again.start();
    expect(again.getView().keptCopies?.count).toBe(1);
    again.dismissKeptCopies();
    expect(again.getView().keptCopies).toBeUndefined();
    expect(createShadowStore(OWNER, b.store).read().conflicts ?? []).toEqual([]);
    again.stop();
  });

  it("a change that is the same value under another version is not a kept copy (nothing was lost)", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    const remote = server.db.diary_entries.find((r) => r.client_entry_id === "e1")!;
    remote.grams = 150;
    remote.edit_version = 2;
    remote.updated_at = pgTime(new Date(b.clock.t + 30_000).toISOString());
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 150 })] }));
    await settle(c, b);
    expect(c.getView().keptCopies).toBeUndefined();
    expect(b.disk.diary.find((e) => e.id === "e1")?.grams).toBe(150);
    c.stop();
  });

  /** Device 1 edits at T0+1 (arrives T0+4); device 3, on the same v1, edits at `editAt` and syncs at T0+6. */
  async function twoDevices(editAt: number) {
    const server = createFakeSupabase();
    const b1 = browser();
    const d1 = await signedInWith(server, b1, [diaryEntry("e1")]);
    const b3 = browser();
    const d3 = tab(server, b3);
    await d3.start();
    await syncAt(d3, b3, T0 + 3 * T_MIN);
    edit(d1, b1, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 120 })] }));
    await syncAt(d1, b1, T0 + 4 * T_MIN);
    b3.clock.t = editAt;
    edit(d3, b3, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 130 })] }));
    await syncAt(d3, b3, T0 + 6 * T_MIN);
    return { server, b1, b3, d1, d3 };
  }

  it("device 3's edit was made before the other row ARRIVED: the server's row stays and device 3's edit is a kept copy with its value", async () => {
    const { server, b3, d1, d3 } = await twoDevices(T0 + 3 * T_MIN);
    expect(entryRow(server, "e1")).toMatchObject({ grams: 120, edit_version: 2 });
    expect(b3.disk.diary.find((e) => e.id === "e1")?.grams).toBe(120);
    expect(d3.getView().keptCopies).toMatchObject({ count: 1, records: [{ id: "e1", grams: 130, localVersion: 2, remoteVersion: 2 }] });
    expect(d1.getView().keptCopies).toBeUndefined();
    d1.stop();
    d3.stop();
  });

  // R6-SYNC contract change (was: "device 3's edit was made AFTER the other row arrived (provably later): it wins as the next
  // version, nothing is kept"): "provably later" compared an edit stamp (a client clock) with an arrival stamp (another device's
  // clock), which R5-TEST-1/-2 showed can be wrong either way. At the same version the server's row stays, whenever the edit was made.
  it("device 3's edit was made AFTER the other row arrived but at the SAME version: the server's row still stays and device 3's edit is a kept copy", async () => {
    const { server, b3, d1, d3 } = await twoDevices(T0 + 5 * T_MIN);
    expect(entryRow(server, "e1")).toMatchObject({ grams: 120, edit_version: 2 });
    expect(b3.disk.diary.find((e) => e.id === "e1")?.grams).toBe(120);
    expect(d3.getView().keptCopies).toMatchObject({ count: 1, records: [{ id: "e1", grams: 130, localVersion: 2, remoteVersion: 2 }] });
    d1.stop();
    d3.stop();
  });

  it("device 3 made TWO edits on the same base (a higher edit_version): it wins as the next version AND the value it replaced is kept as a copy", async () => {
    const server = createFakeSupabase();
    const b1 = browser();
    const d1 = await signedInWith(server, b1, [diaryEntry("e1")]);
    const b3 = browser();
    const d3 = tab(server, b3);
    await d3.start();
    await syncAt(d3, b3, T0 + 3 * T_MIN);
    edit(d1, b1, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 120 })] }));
    await syncAt(d1, b1, T0 + 4 * T_MIN);
    b3.clock.t = T0 + 2 * T_MIN; // a clock that is behind changes nothing
    edit(d3, b3, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 130 })] }));
    edit(d3, b3, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 140 })] }));
    await syncAt(d3, b3, T0 + 6 * T_MIN);
    expect(entryRow(server, "e1")).toMatchObject({ grams: 140, edit_version: 3 });
    expect(d3.getView().keptCopies).toMatchObject({ count: 1, records: [{ id: "e1", grams: 120, replaced: true, remoteVersion: 2 }] });
    await syncAt(d1, b1, T0 + 8 * T_MIN);
    expect(b1.disk.diary.find((e) => e.id === "e1")?.grams).toBe(140);
    d1.stop();
    d3.stop();
  });
});

/* ================================================================== finding 1: equal edit_version is not "done" unless the content matches */

describe("S-02-R5 · custom food at an equal edit_version is compared by content", () => {
  it("a retried push whose first reply was lost (the server already holds the SAME content at that version) is not a conflict", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [], [homemade("c1")]);
    edit(c, b, (s) => ({ ...s, customFoods: [homemade("c1", { name: "Chickpea salad, mine" })] }));
    const row = homemadeRow(server, "c1"); // the first attempt reached the server, only its reply was lost
    row.name = "Chickpea salad, mine";
    row.edit_version = 2;
    await settle(c, b);
    expect(c.getView().keptCopies).toBeUndefined();
    expect(outboxOf(b)).toEqual([]);
    expect(b.disk.customFoods.find((f) => f.id === "c1")?.name).toBe("Chickpea salad, mine");
    c.stop();
  });

  it("a nutrient-only difference at the same version is a conflict too (the name and serving match, the calories do not)", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [], [homemade("c1")]);
    edit(c, b, (s) => ({ ...s, customFoods: [homemade("c1", { perServing: { energy: 500, protein: 14, carbohydrates: 40, iron: null } })] }));
    const row = homemadeRow(server, "c1"); // another device wrote v2 with other calories, and its push arrived after our edit
    row.energy = 410;
    row.edit_version = 2;
    row.updated_at = pgTime(new Date(b.clock.t + 30_000).toISOString());
    await settle(c, b);
    expect(homemadeRow(server, "c1")).toMatchObject({ energy: 410, edit_version: 2 });
    expect(b.disk.customFoods.find((f) => f.id === "c1")?.perServing.energy).toBe(410);
    expect(c.getView().keptCopies).toMatchObject({ count: 1, records: [{ kind: "custom_food", id: "c1", localVersion: 2, remoteVersion: 2 }] });
    c.stop();
  });

  it("a custom food deleted on another device while this device edited it: the deletion stands, the edit is kept as a copy", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [], [homemade("c1")]);
    edit(c, b, (s) => ({ ...s, customFoods: [homemade("c1", { name: "Chickpea salad, mine" })] }));
    const row = homemadeRow(server, "c1");
    row.deleted_at = pgTime(new Date(b.clock.t + 30_000).toISOString());
    row.edit_version = 2;
    row.updated_at = pgTime(new Date(b.clock.t + 30_000).toISOString());
    await settle(c, b);
    expect(homemadeRow(server, "c1").deleted_at).not.toBeNull();
    expect(c.getView().keptCopies).toMatchObject({ count: 1, records: [{ kind: "custom_food", id: "c1" }] });
    c.stop();
  });
});

/* ================================================================== finding 4: a row created in a session whose tab died */

// R6-SYNC contract change: the device-session record this section tested (`mike:sync:session-owner:v1`, which stamped unowned rows
// to "the account whose session was open" on the next start) is RETIRED (R5D1LT-1: assigning guest rows by inference). Its use case,
// a row whose tab died before sync saw it, is now covered at the source: the app stamps a new row to the signed-in account in the
// same step that writes it (`stampCreatedRows`, called from AppStateContext; the helper calls below are that creation stamp, and
// tests/sync-r6-sync.test.tsx drives the real provider). A row that nobody stamped is guest data.
describe("S-02-R5, R6-SYNC · rows made in a signed-in session whose tab died before sync saw them", () => {
  it("no device-session record is written (a copy left by an older build is removed at start), and no token or content is stored by the stamp", async () => {
    const server = createFakeSupabase();
    const b = browser();
    b.store.setItem(SESSION_OWNER_KEY, JSON.stringify({ version: 1, ownerId: OTHER, at: T0 }));
    const c = await signedInWith(server, b, [diaryEntry("a-food")]);
    expect(b.store.dump()[SESSION_OWNER_KEY]).toBeUndefined();
    const registry = JSON.parse(b.store.dump()[ROW_OWNERS_KEY]!);
    expect(Object.keys(registry).sort()).toEqual(["rows", "users", "version"]);
    expect(allStored(b)).not.toMatch(/token-|accessToken|refresh/i);
    c.stop();
  });

  it("a row stamped to the account at creation whose tab died is uploaded on its next start (and stays that account's)", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("a-food")]);
    c.stop();
    b.disk.diary = [...b.disk.diary, diaryEntry("a-unstamped", { meal: "snacks" })];
    stampCreatedRows(OWNER, { entryIds: ["a-unstamped"] }, [b.store]); // the app's creation-time stamp
    b.clock.t += 2 * 60 * 60_000;
    const again = tab(server, b);
    await again.start();
    await settle(again, b);
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id).sort()).toEqual(["a-food", "a-unstamped"]);
    expect(JSON.parse(b.store.dump()[ROW_OWNERS_KEY]!).rows["entry:a-unstamped"]).toBe(0);
    expect(again.getView().unattributedCount).toBeUndefined();
    again.stop();
  });

  it("a row nobody stamped is NOT uploaded by the account that was signed in when the tab died (it is guest data), and IS reported", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("a-food")]);
    c.stop();
    b.disk.diary = [...b.disk.diary, diaryEntry("a-nostamp", { meal: "snacks" })];
    b.clock.t += 2 * 60 * 60_000;
    const again = tab(server, b);
    await again.start();
    await settle(again, b);
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id)).toEqual(["a-food"]);
    expect(JSON.parse(b.store.dump()[ROW_OWNERS_KEY]!).rows["entry:a-nostamp"]).toBeUndefined();
    expect(again.getView().unattributedCount).toBe(1);
    again.stop();
  });

  it("the row of ANOTHER account stamped at creation is never adopted by the next one, not even after that one restarts", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const bTab = otherTab(server, b);
    await bTab.start();
    edit(bTab, b, (s) => ({ ...s, diary: [diaryEntry("b-food", { meal: "dinner" })] }));
    b.clock.t += T_MIN;
    await bTab.syncNow();
    b.disk.diary = [...b.disk.diary, diaryEntry("b-unstamped", { meal: "snacks" })]; // B's tab dies before observe()
    stampCreatedRows(OTHER, { entryIds: ["b-unstamped"] }, [b.store]); // but the app stamped it to B when it wrote it
    b.clock.t += 2 * 60 * 60_000;
    const a1 = tab(server, b);
    await a1.start();
    await settle(a1, b);
    a1.stop();
    b.clock.t += 2 * 60 * 60_000;
    const a2 = tab(server, b);
    await a2.start();
    edit(a2, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("a-own", { meal: "lunch" })] }));
    await settle(a2, b);
    expect(leakedTo(server, OWNER, ["b-unstamped", "b-food", OTHER])).toEqual([]);
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id)).toEqual(["a-own"]);
    const registry = JSON.parse(b.store.dump()[ROW_OWNERS_KEY]!);
    expect(registry.users[registry.rows["entry:b-unstamped"]]).toBe(OTHER);
    a2.stop();
  });

  it("a row nobody can be proven to own (made with no account signed in, the device handed over to another account) is NOT uploaded and IS reported", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const bTab = otherTab(server, b);
    await bTab.start();
    bTab.signOut(); // B signs out cleanly: no open session remains
    b.disk.diary = [diaryEntry("guest-after", { meal: "snacks" })];
    const a = tab(server, b);
    await a.start();
    await settle(a, b);
    expect(leakedTo(server, OWNER, ["guest-after"])).toEqual([]);
    expect(rowsOf(server, OWNER)).toEqual([]);
    expect(a.getView().unattributedCount).toBe(1);
    expect(a.getView().pendingCount).toBe(0);
    a.stop();
  });

  it("an account that is not the device's first keeps syncing ITS OWN rows after a reload (they are not flagged local-only)", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const bTab = otherTab(server, b);
    await bTab.start();
    bTab.signOut();
    const a1 = tab(server, b);
    await a1.start();
    edit(a1, b, (s) => ({ ...s, diary: [diaryEntry("a-own")] }));
    await settle(a1, b);
    a1.stop();
    const a2 = tab(server, b);
    await a2.start();
    edit(a2, b, (s) => ({ ...s, diary: [diaryEntry("a-own", { grams: 222 })] }));
    await settle(a2, b);
    expect(entryRow(server, "a-own")?.grams).toBe(222);
    a2.stop();
  });
});
