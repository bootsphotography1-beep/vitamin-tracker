import { describe, expect, it } from "vitest";
import {
  createLeaseLock,
  createMemoryStore,
  createOutbox,
  createShadowStore,
  createSyncController,
  ROW_OWNERS_KEY,
  stampCreatedRows,
  type LocalSnapshot,
  type LocalStore,
  type SyncController,
} from "../src/lib/sync";
import { getFoodResolver } from "../src/lib/foods";
import type { CustomFood, DiaryEntry } from "../src/lib/storage";

/* S-02-R4-TEST · independent tester (Haiku 5.5) of the S-02-R4 fix (commit e5ea42a). Verification only: no src/ edits.
 * Covers: FC-1 regression with every captured request inspected (URL, query, body, table), FC-2 conditional PATCH
 * shape and the 300→150 interleaving, adversarial (a) three devices / two accounts, (b) a row created signed-in whose
 * tab died before the controller stamped it, (c) the custom-food signed-out-carry conflict path, (d) the row-owner
 * registry content, (f) an in-flight own push plus a new local edit.
 * Harness copied from tests/sync-wiring-final.test.tsx (not shared). In-memory PostgREST double, no network, no real
 * Supabase, no real account. The five R4 findings were fixed in S-02-R5 and flipped to `it` (assertions unchanged). */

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

/* ================================================================== FC-1 regression: every request, every byte */

describe("S-02-R4-TEST · FC-1 regression: B signed in, B's tab killed without sign-out, A signs in → no B material in any request to A", () => {
  it("B's entries AND custom foods (synced and never-pushed) never appear in any request A makes (URL, query, body, table)", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const bTab = otherTab(server, b);
    await bTab.start();
    edit(bTab, b, (s) => ({ ...s, diary: [diaryEntry("b-food", { meal: "dinner" })], customFoods: [homemade("b-custom")] }));
    b.clock.t += T_MIN;
    expect((await bTab.syncNow()).error).toBeNull();
    // B edits once more and the tab dies (no stop, no sign-out, outbox left on disk)
    edit(bTab, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("b-pending", { meal: "snacks" })] }));
    const bIds = idsOwnedBy(server, OTHER);
    expect(bIds).toContain("b-food");
    b.clock.t += 2 * 60 * 60_000;

    const a = tab(server, b);
    await a.start();
    edit(a, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("a-food", { meal: "lunch" })] }));
    b.clock.t += T_MIN;
    expect((await a.syncNow()).error).toBeNull();
    await settle(a, b);

    const needles = [OTHER, "b-food", "b-pending", "b-custom", ...bIds];
    expect(leakedTo(server, OWNER, needles)).toEqual([]);
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id)).toEqual(["a-food"]);
    expect(rowsOf(server, OTHER).map((r) => r.client_entry_id).sort()).toEqual(["b-food"]); // b-pending died in B's outbox (never synced by B)
    expect(allStored(b)).not.toContain(`token-${OTHER}`);
    a.stop();
    bTab.stop();
  });

  it("the same regression for a SIGNED-OUT B: A's requests carry no B row, and B's pending signed-out edit is never sent with A's token", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const bTab = otherTab(server, b);
    await bTab.start();
    edit(bTab, b, (s) => ({ ...s, diary: [diaryEntry("b-food", { meal: "dinner" })] }));
    b.clock.t += T_MIN;
    expect((await bTab.syncNow()).error).toBeNull();
    bTab.signOut();
    b.clock.t += T_MIN;
    const a = tab(server, b);
    await a.start();
    edit(a, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("a-food", { meal: "lunch" })] }));
    await settle(a, b);
    expect(leakedTo(server, OWNER, [OTHER, "b-food", ...idsOwnedBy(server, OTHER)])).toEqual([]);
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id)).toEqual(["a-food"]);
    a.stop();
  });
});

/* ================================================================== FC-2: one conditional write, no lost update */

describe("S-02-R4-TEST · FC-2: the push is ONE conditional PATCH; a zero-row result is a conflict, never an overwrite", () => {
  it("300 → 150 interleaving: the server keeps 300 (edit_version 2), the local copy is kept as a conflict record, and the lost edit is not re-sent", async () => {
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
        row.grams = 300;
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
    expect(entryRow(server, "e1")).toMatchObject({ grams: 300, edit_version: 2 });
    expect(entryRow(server, "e1")?.grams).not.toBe(150);
    // the conditional write itself: edit_version=eq.1, no read-then-write `or` filter
    const patches = server.calls("PATCH", "diary_entries");
    expect(patches.length).toBeGreaterThan(0);
    expect(patches.every((p) => p.query.or === undefined)).toBe(true);
    expect(patches[0].query.edit_version).toBe("eq.1");
    // the conflict is kept, not dropped
    const shadow = createShadowStore(OWNER, b.store).read();
    expect(shadow.conflicts?.length ?? 0).toBeGreaterThan(0);
    expect(shadow.conflicts?.[0]).toMatchObject({ kind: "entry", id: "e1", grams: 150 });
    expect(b.disk.diary.find((e) => e.id === "e1")?.grams).toBe(300);
    expect(again.getView().signedOutChanges).toMatchObject({ kind: "carried", conflicts: 1 });
    expect(outboxOf(b)).toEqual([]);
    again.stop();
  });

  // R6-SYNC contract change (was: "re-merges and is re-sent as the NEXT version (v3), never reusing v2 for different content"):
  // the version is never reused for different content any more because the loser is NOT re-sent at all. Both devices made v2 from
  // v1: the server's v2 stays (no clock decides), B's change is kept as a copy, and B's next edit is made on v2 and becomes v3.
  // Why: R5-TEST-1/-2 (a device clock or the pushing device's arrival stamp cannot prove which edit came last).
  it("a signed-in edit that ties another device's version loses to the server's row (kept as a copy); a later edit is made on it as v3, never reusing v2 for different content", async () => {
    const server = createFakeSupabase();
    const bA = browser();
    const cA = await signedInWith(server, bA, [diaryEntry("e1")]);
    const bB = browser({ diary: [diaryEntry("e1")] });
    const cB = tab(server, bB);
    await cB.start();
    await syncAt(cB, bB, T0 + 2 * T_MIN);
    edit(cA, bA, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 120 })] }));
    await syncAt(cA, bA, T0 + 3 * T_MIN);
    bB.clock.t = T0 + 4 * T_MIN;
    edit(cB, bB, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 140 })] }));
    await syncAt(cB, bB, T0 + 4 * T_MIN);
    expect(entryRow(server, "e1")).toMatchObject({ grams: 120, edit_version: 2 });
    expect(cB.getView().keptCopies).toMatchObject({ count: 1, records: [{ grams: 140 }] });
    edit(cB, bB, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 160 })] }));
    await syncAt(cB, bB, T0 + 5 * T_MIN);
    expect(entryRow(server, "e1")).toMatchObject({ grams: 160, edit_version: 3 });
    cA.stop();
    cB.stop();
  });

  it("soft delete is the same single conditional write (edit_version=eq.<base>), and a delete that lost to another device's edit is not applied", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    // another device edits v1 → v2 (stamped AFTER this device's delete, so the server copy is the later write)
    const remote = server.db.diary_entries.find((r) => r.client_entry_id === "e1")!;
    remote.grams = 999;
    remote.edit_version = 2;
    remote.updated_at = pgTime(new Date(b.clock.t + 30_000).toISOString());
    edit(c, b, (s) => ({ ...s, diary: [] })); // delete on v1, stamped at T0+1min
    await settle(c, b);
    const patches = server.calls("PATCH", "diary_entries");
    expect(patches.length).toBeGreaterThan(0);
    expect(patches.every((p) => p.query.or === undefined)).toBe(true); // one conditional write, no read-then-write filter
    expect(patches[0].query.edit_version).toBe("eq.1");
    expect(entryRow(server, "e1")).toMatchObject({ grams: 999, edit_version: 2 });
    expect(entryRow(server, "e1")?.deleted_at).toBeNull(); // the later server write is kept; the delete did not land
    expect(b.disk.diary.find((e) => e.id === "e1")?.grams).toBe(999);
    c.stop();
  });

  // FIXED in S-02-R5 (was: FINDING, S-02-R4-TEST, High, data loss without record): the signed-in loser's edit (here a soft delete) is dropped and
  // NOT kept as a conflict record. The engine pushes a `currentRun.conflicts` entry that no code reads (controller and UI
  // never consume it), so nothing counts it and nothing keeps the local copy. Expected per the R4 contract: local copy kept as conflict, counted.
  it("FIXED (S-02-R5) · a signed-in delete that loses to another device's later write is kept as a conflict record (not silently dropped)", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    const remote = server.db.diary_entries.find((r) => r.client_entry_id === "e1")!;
    remote.grams = 999;
    remote.edit_version = 2;
    remote.updated_at = pgTime(new Date(b.clock.t + 30_000).toISOString());
    edit(c, b, (s) => ({ ...s, diary: [] }));
    await settle(c, b);
    expect(entryRow(server, "e1")?.grams).toBe(999);
    expect(createShadowStore(OWNER, b.store).read().conflicts?.some((x) => x.kind === "entry" && x.id === "e1")).toBe(true);
    c.stop();
  });

  it("(f) an edit made while this device's own earlier push is in flight is not a foreign conflict: two in-flight edits coalesce, no conflict, server at the last value", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("e1")]);
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 110 })] }));
    let release!: () => void;
    server.control.gate = new Promise<void>((resolve) => (release = resolve));
    b.clock.t += T_MIN;
    const running = c.syncNow();
    // wait until the push is really in flight (logged, and parked at the gate)
    for (let i = 0; i < 500 && !server.log.some((l) => l.table === "diary_entries" && l.body?.grams === 110); i += 1) await new Promise((r) => setTimeout(r, 0));
    expect(server.log.some((l) => l.table === "diary_entries" && l.body?.grams === 110)).toBe(true);
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 120 })] }));
    edit(c, b, (s) => ({ ...s, diary: [diaryEntry("e1", { grams: 130 })] }));
    release();
    server.control.gate = null;
    const first = await running;
    expect(first.error).toBeNull();
    await settle(c, b);
    expect(entryRow(server, "e1")).toMatchObject({ grams: 130, edit_version: 4 }); // two local edits = two versions (v2, v3, v4)
    expect(c.getView().error).toBeNull();
    expect(c.getView().signedOutChanges?.conflicts ?? 0).toBe(0);
    expect(c.getView().blockedCount).toBe(0);
    const shadow = createShadowStore(OWNER, b.store).read();
    expect(shadow.conflicts ?? []).toEqual([]);
    // the second push was made on the version the first one wrote, not on a stale base
    const patches = server.calls("PATCH", "diary_entries").map((l) => l.query.edit_version);
    expect(patches.length).toBeGreaterThan(0);
    expect(patches.every((p) => /^eq\.\d+$/.test(p))).toBe(true); // every write is conditional on a version, never unconditional
    expect(b.disk.diary.find((e) => e.id === "e1")?.grams).toBe(130);
    c.stop();
  });
});

/* ================================================================== (a) three devices, two accounts, interleaved */

describe("S-02-R4-TEST · (a) three devices, two accounts, interleaved", () => {
  /** A on device 1, B on device 2, A again on device 3, interleaved. Returns the devices for further checks. */
  async function threeDevices(server: Fake) {
    const b1 = browser();
    const d1 = await signedInWith(server, b1, [diaryEntry("a1-food")]);
    const b2 = browser();
    const d2 = otherTab(server, b2);
    await d2.start();
    edit(d2, b2, (s) => ({ ...s, diary: [diaryEntry("b1-food", { meal: "dinner" })] }));
    await syncAt(d2, b2, T0 + 2 * T_MIN);
    const b3 = browser();
    const d3 = tab(server, b3);
    await d3.start();
    await syncAt(d3, b3, T0 + 3 * T_MIN); // pulls A's row, stamps it on device 3
    expect(b3.disk.diary.map((e) => e.id)).toEqual(["a1-food"]);
    edit(d1, b1, (s) => ({ ...s, diary: s.diary.map((e) => (e.id === "a1-food" ? { ...e, grams: 120 } : e)) }));
    await syncAt(d1, b1, T0 + 4 * T_MIN); // device 1: v1 → v2 (120), arrives first
    edit(d3, b3, (s) => ({ ...s, diary: s.diary.map((e) => (e.id === "a1-food" ? { ...e, grams: 130 } : e)) })); // device 3, stamped T0+3min, on v1
    edit(d2, b2, (s) => ({ ...s, diary: s.diary.map((e) => (e.id === "b1-food" ? { ...e, grams: 90 } : e)) }));
    await syncAt(d2, b2, T0 + 5 * T_MIN);
    await syncAt(d3, b3, T0 + 6 * T_MIN);
    await syncAt(d1, b1, T0 + 7 * T_MIN);
    return { b1, b2, b3, d1, d2, d3 };
  }

  it("A on device 1, B on device 2, A again on device 3: each account's rows stay with it, no request leaks across accounts, both accounts converge", async () => {
    const server = createFakeSupabase();
    const { b1, b2, d1, d2, d3 } = await threeDevices(server);
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id).sort()).toEqual(["a1-food"]);
    expect(rowsOf(server, OTHER).map((r) => r.client_entry_id)).toEqual(["b1-food"]);
    // A's devices converge on whatever A's account holds
    expect(b1.disk.diary.find((e) => e.id === "a1-food")?.grams).toBe(entryRow(server, "a1-food")!.grams);
    // no request made with A's token mentions B's account or B's rows, and vice versa
    expect(leakedTo(server, OWNER, [OTHER, "b1-food", ...idsOwnedBy(server, OTHER)])).toEqual([]);
    expect(leakedTo(server, OTHER, [OWNER, "a1-food", ...idsOwnedBy(server, OWNER)])).toEqual([]);
    // device 2 (B) never learned A's row
    expect(b2.disk.diary.map((e) => e.id).sort()).toEqual(["b1-food"]);
    expect(JSON.parse(b2.store.dump()[ROW_OWNERS_KEY]!).rows["entry:a1-food"]).toBeUndefined();
    d1.stop();
    d2.stop();
    d3.stop();
  });

  // FIXED in S-02-R5 (was: FINDING, S-02-R4-TEST, High, silent loss of the newest edit): device 3's edit (stamped T0+3min, the later EDIT) is
  // discarded when device 1's older-stamped edit (T0+1min) reaches the server first. The server's updated_at is the push
  // ARRIVAL time (engine `wireStamp`), so the comparison is an edit time against an arrival time. The losing edit is
  // then dropped with no conflict record and no count (the engine's conflicts list is never read).
  it("FIXED (S-02-R5) · device 3's later edit is not silently discarded when device 1's edit reached the server first (kept, or recorded as a conflict)", async () => {
    const server = createFakeSupabase();
    const { b3, d1, d2, d3 } = await threeDevices(server);
    const kept = entryRow(server, "a1-food")?.grams === 130;
    const recorded = createShadowStore(OWNER, b3.store).read().conflicts?.some((x) => x.id === "a1-food" && x.grams === 130) ?? false;
    expect(kept || recorded).toBe(true);
    d1.stop();
    d2.stop();
    d3.stop();
  });

  it("two accounts on ONE device, back and forth (A, B, A, B) with the tabs killed in between: each account's pushes carry only its own rows", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const a1 = tab(server, b);
    await a1.start();
    edit(a1, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("a-1")] }));
    b.clock.t += T_MIN;
    await a1.syncNow();
    b.clock.t += 2 * 60 * 60_000; // tab killed, no sign-out
    const b1 = otherTab(server, b);
    await b1.start();
    edit(b1, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("b-1", { meal: "dinner" })] }));
    b.clock.t += T_MIN;
    await b1.syncNow();
    b.clock.t += 2 * 60 * 60_000; // killed again
    const a2 = tab(server, b);
    await a2.start();
    edit(a2, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("a-2", { meal: "snacks" })] }));
    await settle(a2, b);
    b.clock.t += 2 * 60 * 60_000;
    const b2 = otherTab(server, b);
    await b2.start();
    edit(b2, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("b-2", { meal: "snacks" })] }));
    await settle(b2, b);

    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id).sort()).toEqual(["a-1", "a-2"]);
    expect(rowsOf(server, OTHER).map((r) => r.client_entry_id).sort()).toEqual(["b-1", "b-2"]);
    expect(leakedTo(server, OWNER, ["b-1", "b-2", OTHER, ...idsOwnedBy(server, OTHER)])).toEqual([]);
    expect(leakedTo(server, OTHER, ["a-1", "a-2", OWNER, ...idsOwnedBy(server, OWNER)])).toEqual([]);
    a2.stop();
    b2.stop();
  });
});

/* ================================================================== (b) created signed-in, tab died before the controller stamped it */

describe("S-02-R4-TEST · (b) a row created signed-in whose tab dies before the controller stamps it", () => {
  // The provider effect that calls observe() never ran: the row is on disk with no owner stamp and no shadow entry.
  it("the row is not pushed to the OTHER account that signs in next on this device (B's first sign-in leaves it unowned)", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const bTab = otherTab(server, b);
    await bTab.start();
    edit(bTab, b, (s) => ({ ...s, diary: [diaryEntry("b-food", { meal: "dinner" })] }));
    b.clock.t += T_MIN;
    expect((await bTab.syncNow()).error).toBeNull();
    // B's tab is signed in; a new row lands on disk and the tab dies before observe() runs
    b.disk.diary = [...b.disk.diary, diaryEntry("b-unstamped", { meal: "snacks" })];
    stampCreatedRows(OTHER, { entryIds: ["b-unstamped"] }, [b.store]); // R6-SYNC: the app stamps a new row to its account when it writes it
    b.clock.t += 2 * 60 * 60_000;
    const a = tab(server, b);
    await a.start();
    await settle(a, b);
    expect(leakedTo(server, OWNER, ["b-unstamped", OTHER])).toEqual([]);
    expect(rowsOf(server, OWNER).map((r) => r.client_entry_id)).not.toContain("b-unstamped");
    a.stop();
  });

  // FIXED in S-02-R5 (was: FINDING, S-02-R4-TEST, Medium, silent): a row created while signed in whose tab died before observe() is never
  // uploaded by its own account and nothing reports it: the plain flush refuses unowned rows (adopt=false), so the row
  // stays local-only forever with pendingCount 0, blockedCount 0, error null.
  // R6-SYNC: the "stamp" this test names is now written by the app AT CREATION (AppStateContext, `stampCreatedRows`), not inferred
  // from a device-session record on the next start; the helper call below is that creation-time stamp. A row with no stamp at all
  // is guest data and waits for the person's Add (tests/sync-legacy-confirm.test.tsx).
  it("FIXED (S-02-R5, R6-SYNC) · a row created signed-in whose tab died before sync saw it is uploaded to its account (its owner was stamped at creation)", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [diaryEntry("a-food")]);
    c.stop();
    // A's tab dies before observe() for a new row; the device is restarted later
    b.disk.diary = [...b.disk.diary, diaryEntry("a-unstamped", { meal: "snacks" })];
    stampCreatedRows(OWNER, { entryIds: ["a-unstamped"] }, [b.store]); // the creation-time stamp the app writes in the same step as the row
    b.clock.t += 2 * 60 * 60_000;
    const again = tab(server, b);
    await again.start();
    await settle(again, b);
    expect(rowsOf(server, OWNER).some((r) => r.client_entry_id === "a-unstamped")).toBe(true);
    again.stop();
  });
});

/* ================================================================== (c) custom food: signed-out carry conflict path */

describe("S-02-R4-TEST · (c) custom food signed-out carry conflict (no R4 test existed)", () => {
  // FIXED in S-02-R5 (was: FINDING, S-02-R4-TEST, High, silent divergence): the custom-food push treats an EQUAL edit_version as "a retried push
  // whose first reply was lost" and returns "done" without comparing content (engine.ts pushCustomFood). Here the other device
  // wrote v2 "theirs" and this device's carried edit is v2 "mine": the server keeps "theirs", this device keeps "mine",
  // no conflict record, no count. (The entry path compares grams/meal and is not affected by this.)
  it("FIXED (S-02-R5) · a signed-out custom-food edit whose row another device changes between the check and the push is not overwritten; the server copy is applied and the local copy kept as a conflict", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [], [homemade("c1")]);
    c.signOut();
    b.disk.customFoods = [homemade("c1", { name: "Chickpea salad, mine" })];
    let raced = false;
    const racing: typeof server.fetch = async (input, init) => {
      const res = await server.fetch(input, init);
      const url = String(input);
      if (!raced && (init?.method ?? "GET") === "GET" && url.includes("custom_foods") && url.includes("client_entry_id=eq.c1")) {
        raced = true;
        const row = customRow(server, OWNER, "c1")!;
        row.name = "Chickpea salad, theirs";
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
    // the server row is the other device's edit, untouched by ours
    expect(customRow(server, OWNER, "c1")).toMatchObject({ name: "Chickpea salad, theirs", edit_version: 2 });
    // the account's copy is applied on this device; our copy is kept as a conflict record
    expect(b.disk.customFoods.find((f) => f.id === "c1")?.name).toBe("Chickpea salad, theirs");
    const shadow = createShadowStore(OWNER, b.store).read();
    expect(shadow.conflicts?.some((x) => x.kind === "custom_food" && x.id === "c1")).toBe(true);
    expect(again.getView().signedOutChanges).toMatchObject({ kind: "carried", conflicts: 1 });
    expect(outboxOf(b)).toEqual([]);
    again.stop();
  });

  it("the same race, no other write: the carried custom-food edit is sent exactly once at version 2 and is not reported as a conflict", async () => {
    const server = createFakeSupabase();
    const b = browser();
    const c = await signedInWith(server, b, [], [homemade("c1")]);
    c.signOut();
    b.disk.customFoods = [homemade("c1", { name: "Chickpea salad, mine" })];
    const again = tab(server, b);
    await again.start();
    b.clock.t += T_MIN;
    expect((await again.syncNow()).error).toBeNull();
    expect(customRow(server, OWNER, "c1")).toMatchObject({ name: "Chickpea salad, mine", edit_version: 2 });
    expect(again.getView().signedOutChanges?.conflicts ?? 0).toBe(0);
    again.stop();
  });
});

/* ================================================================== (d) the registry holds only account ids and row ids */

describe("S-02-R4-TEST · (c-2) custom food, two signed-in devices, equal edit_version", () => {
  // FIXED in S-02-R5 (was: FINDING, S-02-R4-TEST, High, silent divergence): same root cause as (c) on the signed-in path. Device 1 pushes v2
  // "theirs" first; device 2, which also made v2 from v1 with "mine", gets zero rows, reads v2 with the same version, and
  // returns "done". Device 2 keeps "mine", the server keeps "theirs", nothing is recorded.
  it("FIXED (S-02-R5) · two signed-in devices edit the same custom food from v1: the second write is not silently dropped (server copy applied or conflict recorded)", async () => {
    const server = createFakeSupabase();
    const bA = browser();
    const cA = await signedInWith(server, bA, [], [homemade("c1")]);
    const bB = browser({ customFoods: [homemade("c1")] });
    const cB = tab(server, bB);
    await cB.start();
    await syncAt(cB, bB, T0 + 2 * T_MIN);
    bA.clock.t = T0 + 3 * T_MIN;
    edit(cA, bA, (s) => ({ ...s, customFoods: [homemade("c1", { name: "Chickpea salad, theirs" })] }));
    await syncAt(cA, bA, T0 + 3 * T_MIN);
    bB.clock.t = T0 + 4 * T_MIN;
    edit(cB, bB, (s) => ({ ...s, customFoods: [homemade("c1", { name: "Chickpea salad, mine" })] }));
    await syncAt(cB, bB, T0 + 4 * T_MIN);
    const serverName = customRow(server, OWNER, "c1")?.name;
    const deviceName = bB.disk.customFoods.find((f) => f.id === "c1")?.name;
    const recorded = createShadowStore(OWNER, bB.store).read().conflicts?.some((x) => x.kind === "custom_food" && x.id === "c1") ?? false;
    expect(deviceName === serverName || recorded).toBe(true);
    cA.stop();
    cB.stop();
  });
});

describe("S-02-R4-TEST · (d) the row-owner registry holds only account ids and row ids", () => {
  it("after a two-account, pulled, edited, deleted and custom-food history, the registry has only ids, indexes and no content", async () => {
    const server = createFakeSupabase();
    const b = browser({ diary: [diaryEntry("guest-1", { name: "Guest secret lunch" })] });
    const a = tab(server, b);
    await a.start();
    await a.adoptGuestData(); // R5-D1LEGACY: the guest row is the account's only after Add
    await settle(a, b);
    edit(a, b, (s) => ({ ...s, diary: s.diary.map((e) => (e.id === "guest-1" ? { ...e, grams: 333 } : e)), customFoods: [homemade("c-own", { name: "Private soup name" })] }));
    await settle(a, b);
    server.seedEntry(OWNER, server.db.diary_days[0].id, "remote-1", new Date(b.clock.t + 30_000).toISOString(), { food_name: "Remote secret" });
    await settle(a, b);
    a.stop();
    const second = otherTab(server, b);
    await second.start();
    edit(second, b, (s) => ({ ...s, diary: [...s.diary, diaryEntry("b-1", { name: "Bee sandwich" })] }));
    await settle(second, b);
    second.stop();

    const raw = b.store.dump()[ROW_OWNERS_KEY];
    expect(raw).toBeDefined();
    const doc = JSON.parse(raw!);
    expect(Object.keys(doc).sort()).toEqual(["rows", "users", "version"]);
    expect(doc.version).toBe(1);
    expect(doc.users.sort()).toEqual([OWNER, OTHER].sort());
    for (const key of Object.keys(doc.rows)) expect(key).toMatch(/^(entry|custom):[A-Za-z0-9._~:-]+$/);
    for (const value of Object.values(doc.rows)) expect(Number.isInteger(value) && (value as number) >= 0 && (value as number) < doc.users.length).toBe(true);
    for (const needle of ["token", "Bearer", "eyJ", "Guest secret", "Private soup", "Remote secret", "Bee sandwich", "Chicken", "Chickpea", "333", "grams", "food_name", "name"]) {
      expect(raw!.toLowerCase()).not.toContain(needle.toLowerCase());
    }
  });
});

/* (e) guests making zero network requests and writing no registry key is covered in the browser:
 * tests/e2e/web-sync-r4.spec.ts (a guest, a reload, a custom food, a clock pass; every request counted). */
