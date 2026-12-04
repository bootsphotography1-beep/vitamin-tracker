import { describe, expect, it } from "vitest";
import {
  createLeaseLock,
  recordSignedOutChange,
  signOutOwnerSyncState,
  createMemoryStore,
  createOutbox,
  createSyncController,
  LAST_SYNCED_KEY,
  ownerSyncKeys,
  ROW_OWNERS_KEY,
  type LocalSnapshot,
  type LocalStore,
  type SyncController,
} from "../src/lib/sync";
import { getFoodResolver } from "../src/lib/foods";
import type { CustomFood, DiaryEntry } from "../src/lib/storage";

/* S-02-FINALCHECK · independent tester (Haiku 5.5) of the S-02-R3 fix (commit b94ab48). Verification only.
 * Covers F3–F6 re-checks and adversarial cases: session ended by refresh-token revocation (no sign-out click),
 * a killed tab signed in as A then B signs in, a read-then-push race, journal across reload and two tabs, and
 * "no token in the snapshot / journal". Harness copied from tests/sync-wiring-retest.test.tsx (not shared).
 * In-memory PostgREST double, no network, no real Supabase, no real account. Open findings are `it.fails` with a
 * "FINDING" comment. */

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


/* ================================================================== S-02-FINALCHECK · adversarial re-checks of S-02-R3 */

const leaked = (server: Fake, b: Browser, owner: string, needles: string[]) =>
  server.log
    .filter((l) => l.authorization === `Bearer token-${owner}`)
    .filter((l) => {
      const text = JSON.stringify([l.body ?? null, l.query]);
      return needles.some((n) => text.includes(n));
    });
const bRequests = (server: Fake, owner: string) => server.log.filter((l) => l.authorization === `Bearer token-${owner}`);

describe("S-02-FINALCHECK · (a) session ended by refresh-token revocation, not a sign-out click", () => {
  it("the SyncProvider path (stop + retain snapshot) still records provenance, and A's rows are never pushed to B", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const a = await signedInWith(server, b, [diaryEntry("a-food")]);
    // What SyncContext does when authOwner goes A → null after the refresh token is rejected: it stops the controller
    // and retains the snapshot. It does NOT call controller.signOut().
    a.stop();
    signOutOwnerSyncState(OWNER, [b.store, null], b.clock.t);
    expect(JSON.parse(b.store.dump()[LAST]!).ownerId).toBe(OWNER);
    const second = otherTab(server, b);
    await second.start();
    edit(second, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("b-food", { meal: "dinner" })] }));
    b.clock.t += T_MIN;
    expect((await second.syncNow()).error).toBeNull();
    expect(leaked(server, b, OTHER, ["a-food", OWNER])).toEqual([]);
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id)).toEqual(["a-food"]);
    expect(rowsOf(server, OWNER)[0].deleted_at).toBeNull();
    expect(rowsOf(server, OTHER).map((r) => r.client_entry_id)).toEqual(["b-food"]);
    second.signOut();
    expect(JSON.parse(b.store.dump()[LAST]!).shadow.foreign?.["entry:a-food"]).toBe(OWNER);
  });
});

describe("S-02-FINALCHECK · (b) tab killed while signed in as A, A's session revoked, B signs in", () => {
  it("A's rows (synced and never-pushed) are never pushed to B, and B's requests never carry A's id or rows", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const a = await signedInWith(server, b, [diaryEntry("a-food")]);
    // edit that A never pushed, then the tab dies (no stop, no sign-out, outbox and A's shadow left on disk)
    edit(a, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("a-pending", { meal: "snacks" })] }));
    b.clock.t += 2 * 60 * 60_000; // reopened much later; A's lease is long gone
    const second = otherTab(server, b);
    await second.start();
    edit(second, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("b-food", { meal: "dinner" })] }));
    b.clock.t += T_MIN;
    expect((await second.syncNow()).error).toBeNull();
    expect(leaked(server, b, OTHER, ["a-food", "a-pending", OWNER])).toEqual([]);
    expect(rowsOf(server, OTHER).map((r) => r.client_entry_id)).toEqual(["b-food"]);
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id).sort()).toEqual(["a-food"]);
    second.stop();
  });

  // FINDING (S-02-FINALCHECK candidate, High, privacy — mirror of F3): B's rows added while B is signed in, B's tab
  // dies too (no sign-out, so no provenance is recorded for B), then A signs in again on the same device. A's
  // surviving shadow treats every row it does not know as new and enqueues it, so B's row reaches A's account.
  it("CLOSED (S-02-R4) · a row entered while signed in as B (tab killed, no sign-out) is not pushed to A when A signs in again", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const a = await signedInWith(server, b, [diaryEntry("a-food")]);
    b.clock.t += 2 * 60 * 60_000;
    const second = otherTab(server, b);
    await second.start();
    edit(second, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("b-food", { meal: "dinner" })] }));
    b.clock.t += T_MIN;
    expect((await second.syncNow()).error).toBeNull();
    // B's tab dies here. A signs in again on this device.
    b.clock.t += 60 * 60_000;
    const again = tab(server, b);
    await again.start();
    b.clock.t += T_MIN;
    expect((await again.syncNow()).error).toBeNull();
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id)).not.toContain("b-food");
    expect(rowsOf(server, OTHER).map((r) => r.client_entry_id)).toEqual(["b-food"]);
    expect(leaked(server, b, OWNER, ["b-food", OTHER])).toEqual([]);
    again.stop();
    void a;
  });
});

describe("S-02-FINALCHECK · (c) read-then-push race: another device writes between the version read and the push", () => {
  // FINDING (S-02-FINALCHECK candidate, High): settleCarried reads the row (GET), then the push PATCHes with
  // `edit_version.lt.N or (eq.N and updated_at.lt.<push stamp>)`. If another device writes the row (edit_version N,
  // updated_at a little before the push) AFTER the GET and BEFORE the PATCH, the stamp of our push is later, so the
  // CAS passes and the other device's newer edit is silently overwritten. S-02-R3 documents this residual race.
  it("CLOSED (S-02-R4) · a signed-out edit whose row another device changes between the check and the push is not silently overwritten", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    c.signOut();
    b.disk.diary = [diaryEntry("e1", { grams: 150 })];
    let raced = false;
    const racing: typeof server.fetch = async (input, init) => {
      const res = await server.fetch(input, init);
      const url = String(input);
      if (!raced && (init?.method ?? "GET") === "GET" && url.includes("diary_entries") && url.includes("client_entry_id=eq.e1")) {
        raced = true;
        const row = entryRow(server, "e1")!;
        row.grams = 300; // the other device's newer edit
        row.edit_version = 2;
        row.updated_at = pgTime(new Date(b.clock.t - 1_000).toISOString());
      }
      return res;
    };
    const again = tab(server, b, { fetchImpl: racing });
    await again.start();
    b.clock.t += T_MIN;
    await again.syncNow();
    expect(raced).toBe(true);
    expect(entryRow(server, "e1")?.grams).toBe(300);
    again.stop();
  });

  it("the same race on a row NOT changed by another device: the carried edit is sent exactly once, at version 2", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    c.signOut();
    b.disk.diary = [diaryEntry("e1", { grams: 150 })];
    const again = tab(server, b);
    await again.start();
    b.clock.t += T_MIN;
    expect((await again.syncNow()).error).toBeNull();
    expect(entryRow(server, "e1")).toMatchObject({ grams: 150, edit_version: 2 });
    again.stop();
  });
});

describe("S-02-FINALCHECK · (d) journal across a reload and two tabs", () => {
  it("a stale second tab cannot erase the first tab's journaled delete; the reload then sends the delete and the edit", async () => {
    const { recordSignedOutChange: record } = await import("../src/lib/sync");
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1"), diaryEntry("e2", { meal: "dinner" })]);
    c.signOut();
    const before = b.disk.snapshot(); // both tabs were opened from this state
    // tab 1: deletes e1
    b.disk.diary = [diaryEntry("e2", { meal: "dinner" })];
    record(b.store, before, { diary: [diaryEntry("e2", { meal: "dinner" })], customFoods: [] }, T0 + 4 * T_MIN);
    // tab 2 (stale: still shows e1) edits e2
    record(b.store, before, { diary: [diaryEntry("e1"), diaryEntry("e2", { meal: "dinner", grams: 150 })], customFoods: [] }, T0 + 5 * T_MIN);
    b.disk.diary = [diaryEntry("e2", { meal: "dinner", grams: 150 })];
    const journal = JSON.parse(b.store.dump()[LAST]!).journal;
    expect(journal.entries.e1).toMatchObject({ op: "delete", base: 1 });
    expect(journal.entries.e2).toMatchObject({ op: "edit", base: 1 });
    // "reload": a fresh tab reads the disk and the snapshot
    const again = tab(server, b);
    await again.start();
    b.clock.t += T_MIN;
    expect((await again.syncNow()).error).toBeNull();
    expect(entryRow(server, "e1")?.deleted_at).toBeTruthy();
    expect(entryRow(server, "e2")).toMatchObject({ grams: 150, deleted_at: null });
    expect(again.getView().signedOutChanges).toMatchObject({ kind: "carried", removed: 1, edited: 1 });
    again.stop();
  });
});

describe("S-02-FINALCHECK · (f) the snapshot and the journal hold no token", () => {
  it("after sign-out, a revoked-session retain, a journal write and a second account's sign-in, no stored value contains the access or refresh token", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = tab(server, b);
    await c.start();
    edit(c, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("a-food")] }));
    b.clock.t += T_MIN;
    expect((await c.syncNow()).error).toBeNull();
    c.signOut();
    const before = b.disk.snapshot();
    b.disk.diary = before.diary.filter((e) => e.id !== "a-food");
    recordSignedOutChange(b.store, before, b.disk.snapshot(), b.clock.t);
    const dump = allStored(b);
    expect(dump).not.toContain("SECRET");
    expect(dump).not.toContain(`token-${OWNER}`);
    expect(dump).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
    expect(dump).not.toContain("Bearer");
    expect(dump).not.toContain(`token-${OTHER}`);
    // and after the other account signs in and out, too
    const second = otherTab(server, b);
    await second.start();
    b.clock.t += T_MIN;
    await second.syncNow();
    second.signOut();
    expect(allStored(b)).not.toContain(`token-${OTHER}`);
  });
});

/* ================================================================== S-02-R4 · FC-1 (row owners) and FC-2 (one conditional write) */

describe("S-02-R4 · FC-1: a row is owned by the account it was created under, whether or not anyone signed out", () => {
  it("the owner registry is stamped at creation and on pull, holds no token, and a pushed row carries only its own account's id", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("a-food")]);
    const registry = JSON.parse(b.store.dump()[ROW_OWNERS_KEY]!);
    expect(registry.users).toEqual([OWNER]);
    expect(Object.keys(registry.rows)).toContain("entry:a-food");
    // a row another device created arrives by pull: owned by this account too
    server.seedEntry(OWNER, server.db.diary_days[0].id, "remote-1", new Date(b.clock.t + 30_000).toISOString());
    await settle(c, b);
    expect(JSON.parse(b.store.dump()[ROW_OWNERS_KEY]!).rows["entry:remote-1"]).toBe(0);
    expect(allStored(b)).not.toContain(`token-${OWNER}`);
    c.stop();
  });

  it("enqueue boundary: a row stamped with another account is refused by the engine, and a custom food too", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const bTab = otherTab(server, b);
    await bTab.start();
    edit(bTab, b, (s) => ({ ...s, diary: [diaryEntry("b-food", { meal: "dinner" })], customFoods: [homemade("b-custom")] }));
    const a = tab(server, b);
    await a.start();
    expect(a.engine.enqueueEntry({ clientEntryId: "b-food" } as never)).toEqual({ durable: true });
    expect(a.engine.enqueueCustomFood({ clientId: "b-custom" } as never)).toEqual({ durable: true });
    expect(outboxOf(b)).toEqual([]);
    a.stop();
    bTab.stop();
  });

  it("push boundary: an op for another account's row that is already queued is dropped without a request", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const bTab = otherTab(server, b);
    await bTab.start();
    edit(bTab, b, (s) => ({ ...s, diary: [diaryEntry("b-food", { meal: "dinner" })] }));
    // an op that reached A's queue some other way (older build, hand-written)
    const a = tab(server, b);
    createOutbox({ ownerId: OWNER, store: b.store }).enqueue({
      kind: "entry",
      payload: {
        clientEntryId: "b-food", date: DAY, refType: "catalogue", customFoodClientId: null, name: "Chicken breast, roasted", qualifier: null,
        source: "usda", fdcId: null, catalogueVersion: null, per100gSnapshot: { energy: 10 }, servingsSnapshot: null, grams: 100, meal: "dinner",
        addedAt: new Date(T0).toISOString(), updatedAt: new Date(T0).toISOString(), editVersion: 1, deletedAt: null,
      },
    });
    await a.start();
    b.clock.t += T_MIN;
    expect((await a.syncNow()).error).toBeNull();
    expect(leaked(server, b, OWNER, ["b-food", OTHER])).toEqual([]);
    expect(outboxOf(b)).toEqual([]);
    expect(rowsOf(server, OWNER)).toEqual([]);
    a.stop();
    bTab.stop();
  });

  it("A's own rows still sync after B was on the device (no over-blocking), and guest rows are adopted only by the Add of the account that answers it first", async () => {
    const server = createFakeSupabase();
    const b = browser({ diary: [diaryEntry("guest-1")] });
    const first = tab(server, b);
    await first.start(); // first sign-in: the guest row is only offered (R5-D1LEGACY) ...
    await first.adoptGuestData(); // ... and the person's Add takes it
    await settle(first, b);
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id)).toEqual(["guest-1"]);
    expect(JSON.parse(b.store.dump()[ROW_OWNERS_KEY]!).rows["entry:guest-1"]).toBe(0);
    first.stop();
    const second = otherTab(server, b); // B on the same device: the diary is A's, nothing of it reaches B
    await second.start();
    edit(second, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("b-1", { meal: "dinner" })] }));
    await settle(second, b);
    expect(rowsOf(server, OTHER).map((r) => r.client_entry_id)).toEqual(["b-1"]);
    second.stop();
    const back = tab(server, b);
    await back.start();
    edit(back, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("a-2", { meal: "snacks" })] }));
    await settle(back, b);
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id).sort()).toEqual(["a-2", "guest-1"]);
    expect(leaked(server, b, OWNER, ["b-1", OTHER])).toEqual([]);
    back.stop();
  });
});

describe("S-02-R4 · FC-2: the push is ONE conditional write", () => {
  it("an edit is a PATCH filtered by edit_version=eq.<the version it was made on> with return=representation; the old read-then-write filter is gone", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 140 })] }));
    await settle(c, b);
    const patches = server.calls("PATCH", "diary_entries");
    expect(patches).toHaveLength(1);
    expect(patches[0].query).toMatchObject({ edit_version: "eq.1", owner_id: `eq.${OWNER}`, client_entry_id: "eq.e1" });
    expect(patches[0].query.or).toBeUndefined();
    expect(entryRow(server, "e1")).toMatchObject({ grams: 140, edit_version: 2 });
    // a soft delete is the same single conditional write
    edit(c, b, (s) => ({ ...s, diary: [] }));
    await settle(c, b);
    const deletes = server.calls("PATCH", "diary_entries");
    expect(deletes[1].query.edit_version).toBe("eq.2");
    expect(entryRow(server, "e1")?.deleted_at).toBeTruthy();
    c.stop();
  });

  it("the 300 → 150 interleaving: another device writes between this device's read of the base and its push, and keeps its edit; the conflict is surfaced", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    c.signOut();
    b.disk.diary = [diaryEntry("e1", { grams: 150 })];
    let raced = false;
    const racing: typeof server.fetch = async (input, init) => {
      const res = await server.fetch(input, init);
      if (!raced && (init?.method ?? "GET") === "GET" && String(input).includes("diary_entries") && String(input).includes("client_entry_id=eq.e1")) {
        raced = true;
        const row = entryRow(server, "e1")!;
        row.grams = 300;
        row.edit_version = 2;
        row.updated_at = pgTime(new Date(b.clock.t - 1_000).toISOString());
      }
      return res;
    };
    const overridden: unknown[] = [];
    const again = tab(server, b, { fetchImpl: racing, onOverridden: (rows) => overridden.push(...rows) });
    await again.start();
    b.clock.t += T_MIN;
    await again.syncNow();
    expect(raced).toBe(true);
    expect(entryRow(server, "e1")).toMatchObject({ grams: 300, edit_version: 2 });
    expect(b.disk.diary.find((e) => e.id === "e1")?.grams).toBe(300); // the account's copy is applied here too
    expect(again.getView().signedOutChanges).toMatchObject({ kind: "carried", conflicts: 1 });
    expect(overridden.length).toBeGreaterThan(0);
    expect(outboxOf(b)).toEqual([]); // the lost edit is not re-sent
    // the conditional write did lose: zero rows came back, nothing was written
    expect(server.calls("PATCH", "diary_entries").some((l) => l.query.edit_version === "eq.1")).toBe(true);
    again.stop();
  });

  // R6-SYNC contract change (was: "the later edit wins the re-merge and is re-sent as the next version (v3)"): no client clock
  // decides any more. Both devices made v2 from v1, so the SERVER's v2 (device A's, pushed first) stays and device B's change is
  // kept as a copy; B's ledger follows (its next edit is made on v2 and becomes v3). Reason: R5-TEST-1/-2, a device clock (or the
  // pushing device's own arrival stamp) cannot prove which edit came last.
  it("the same interleaving between two signed-in devices: at the same version the server's row stays, B's change is kept as a copy, and B's ledger follows", async () => {
    const server = createFakeSupabase();
    const bA = browser();
    const cA = await signedInWith(server, bA, [diaryEntry("e1")]);
    const bB = browser({ diary: [diaryEntry("e1")] });
    const cB = tab(server, bB);
    await cB.start();
    await syncAt(cB, bB, T0 + 2 * T_MIN);
    bA.clock.t = T0 + 3 * T_MIN;
    edit(cA, bA, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 120 })] }));
    await syncAt(cA, bA, T0 + 3 * T_MIN);
    bB.clock.t = T0 + 4 * T_MIN;
    edit(cB, bB, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 140 })] }));
    await syncAt(cB, bB, T0 + 4 * T_MIN);
    expect(entryRow(server, "e1")).toMatchObject({ grams: 120, edit_version: 2 });
    expect(cB.getView().keptCopies).toMatchObject({ count: 1, records: [{ grams: 140, localVersion: 2, remoteVersion: 2 }] });
    // and B's ledger followed: its next edit is made on v2 (the server's row), not on a version the server never had
    edit(cB, bB, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 160 })] }));
    await syncAt(cB, bB, T0 + 5 * T_MIN);
    expect(entryRow(server, "e1")).toMatchObject({ grams: 160, edit_version: 3 });
    cA.stop();
    cB.stop();
  });

  it("an edit made while this device's earlier push is in flight is not mistaken for another device's write", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 110 })] }));
    let release!: () => void;
    server.control.gate = new Promise<void>((resolve) => (release = resolve));
    b.clock.t += T_MIN;
    const running = c.syncNow();
    await Promise.resolve();
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 120 })] })); // coalesces into the queued op while v2 is in flight
    server.control.gate = null;
    release();
    await running;
    await settle(c, b);
    expect(entryRow(server, "e1")).toMatchObject({ grams: 120, edit_version: 3 });
    expect(c.getView().error).toBeNull();
    expect(b.disk.diary.find((e) => e.id === "e1")?.grams).toBe(120);
    c.stop();
  });
});
