import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  REALTIME_TABLES,
  createLeaseLock,
  createMemoryStore,
  createSyncClient,
  createSyncController,
  type LocalSnapshot,
  type LocalStore,
  type RealtimeSocket,
  type SyncReason,
} from "../src/lib/sync";
import { getFoodResolver } from "../src/lib/foods";
import {
  SHADOW_FOOD_REALTIME_TABLES,
  createShadowFoodService,
  createShadowFoodStore,
  type ShadowFoodService,
} from "../src/lib/shadowFoods";

/* S3 · shadow foods, the live trigger. A mock WebSocket stands in for Supabase Realtime and the PostgREST double answers
 * every request: no network, no project, no credentials. Covers the join (the food table added, owner-filtered, INSERT and
 * UPDATE only), a Realtime nudge that re-pulls the suggestions, and sign-out. */

const NOW = new Date(2026, 11, 5, 12, 0);
const UID = "11111111-1111-4111-8111-111111111111";
const BASE = "https://shadow-test.invalid";
const ANON = "anon-test-key";
const T0 = Date.parse("2026-12-05T10:00:00.000Z");
/* PostgREST double for `food_suggestions`, at the fetch seam (the same seam tests/sync-*.test.ts use): no network. It
 * evaluates the subset of PostgREST syntax the module sends (`col=eq.x`, `and=(col.gte.a,col.lte.b)`), applies PATCH
 * bodies with return=representation, and can answer ONE request with an HTTP error. Fake ids and keys only. */

const FOOD_OWNER = "11111111-1111-4111-8111-111111111111";

type FoodRow = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function foodRow(overrides: Partial<FoodRow> & { id: string }): FoodRow {
  return {
    owner_id: FOOD_OWNER,
    source: "blood-buddy",
    for_date: "2026-12-05",
    meal: "lunch",
    food_name: "Lentil soup",
    search_term: "lentil soup",
    fdc_id: null,
    replaces_food_name: null,
    reason: null,
    status: "pending",
    created_at: "2026-12-05T08:00:00.000Z",
    updated_at: "2026-12-05T08:00:00.000Z",
    ...overrides,
  };
}

function matches(row: FoodRow, params: URLSearchParams): boolean {
  for (const [key, value] of params) {
    if (key === "order" || key === "limit") continue;
    if (key === "and") {
      for (const part of value.replace(/^\(|\)$/g, "").split(",")) {
        const m = /^(\w+)\.(gte|lte|eq)\.(.+)$/.exec(part);
        if (!m) return false;
        const cell = String(row[m[1]]);
        if (m[2] === "gte" ? !(cell >= m[3]) : m[2] === "lte" ? !(cell <= m[3]) : cell !== m[3]) return false;
      }
      continue;
    }
    const m = /^eq\.(.*)$/.exec(value);
    if (!m || String(row[key]) !== m[1]) return false;
  }
  return true;
}

class FakeFoodServer {
  rows: FoodRow[] = [];
  requests: Array<{ method: string; table: string; query: URLSearchParams; body: any; headers: Headers }> = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Answer the NEXT request with this HTTP status (no change to the rows). */
  failNext: number | null = null;
  readonly fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const table = url.pathname.split("/").pop() ?? "";
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    this.requests.push({ method, table, query: url.searchParams, body, headers: new Headers(init?.headers) });
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
    if (this.failNext !== null) {
      const status = this.failNext;
      this.failNext = null;
      return json({ code: "XX000" }, status);
    }
    if (table !== "food_suggestions") return json([]);
    const matched = this.rows.filter((row) => matches(row, url.searchParams));
    if (method === "PATCH") {
      for (const row of matched) Object.assign(row, body);
      return json(matched.map((row) => ({ ...row })));
    }
    return json(matched.map((row) => ({ ...row })));
  }) as typeof fetch;
  /** Requests that touched the table, of one method. */
  count(method: string): number {
    return this.requests.filter((r) => r.table === "food_suggestions" && r.method === method).length;
  }
}

class MockSocket implements RealtimeSocket {
  static all: MockSocket[] = [];
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  sent: Array<{ topic: string; event: string; payload: any; ref?: string; join_ref?: string }> = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  closed = false;
  constructor(public url: string) {
    MockSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.closed = true;
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(message: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  joinReply() {
    const join = this.sent.find((m) => m.event === "phx_join");
    this.receive({ topic: `realtime:mike-sync:${UID}`, event: "phx_reply", ref: join?.ref, payload: { status: "ok", response: {} } });
  }
  change(table: string) {
    this.receive({ topic: `realtime:mike-sync:${UID}`, event: "postgres_changes", payload: { ids: [1], data: { schema: "public", table, type: "INSERT" } } });
  }
}
const lastSocket = () => MockSocket.all[MockSocket.all.length - 1]!;
const settle = async () => {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
  await vi.advanceTimersByTimeAsync(10);
};

class Disk implements LocalStore {
  diary: LocalSnapshot["diary"] = [];
  read(): LocalSnapshot {
    return { diary: [...this.diary], customFoods: [] };
  }
  write(next: LocalSnapshot) {
    this.diary = [...next.diary];
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  MockSocket.all = [];
});
afterEach(() => {
  vi.useRealTimers();
});

/** A controller over the fake PostgREST (empty diary) with the live trigger on, plus the S3 refresh wired the way
 *  SyncProvider wires it: every settled run except the 8 s poll pulls the suggestions. */
async function openController(
  server: FakeFoodServer,
  extra: { tables?: boolean; onRunSettled?: (reason: SyncReason) => void; heldLeases?: string[] } = {},
) {
  const store = createMemoryStore();
  // A lease another tab holds (the lock layer's own key format), so this tab's run is refused: `{ acquired: false }`.
  for (const name of extra.heldLeases ?? []) store.setItem(`mike:sync:lease:v1:${name}`, JSON.stringify({ holder: "other-tab", expiresAt: T0 + 3_600_000 }));
  const clock = { t: T0 };
  const now = () => clock.t;
  let holder = 0;
  const getCredentials = async () => ({ userId: UID, accessToken: "token-1" });
  const shadowStore = createShadowFoodStore();
  shadowStore.bind(UID);
  const service: ShadowFoodService = createShadowFoodService({
    client: { rest: createSyncClient({ baseUrl: BASE, anonKey: ANON, ownerId: UID, getCredentials, fetchImpl: server.fetch }).rest, ownerId: UID },
    store: shadowStore,
    now: () => NOW,
    cutoffHour: () => 0,
  });
  const reasons: SyncReason[] = [];
  const controller = createSyncController({
    userId: UID,
    baseUrl: BASE,
    anonKey: ANON,
    getCredentials,
    local: new Disk(),
    store,
    lookupFor: (customFoods) => getFoodResolver(customFoods),
    fetchImpl: server.fetch,
    lock: createLeaseLock(store, { now, sleep: async () => undefined, token: () => `holder-${(holder += 1)}` }),
    now,
    newId: () => "guest-marker-1",
    timezone: () => "UTC",
    autoSync: true,
    documentsWatchMs: 0,
    onRunSettled: (reason) => {
      reasons.push(reason);
      extra.onRunSettled?.(reason);
      if (reason !== "interval") void service.refresh().catch(() => undefined);
    },
    ...(extra.tables === false ? {} : { extraRealtimeTables: SHADOW_FOOD_REALTIME_TABLES }),
    realtime: {
      WebSocketImpl: MockSocket,
      coalesceMs: 100,
      doc: { visibilityState: "visible", addEventListener: () => undefined, removeEventListener: () => undefined },
      win: { addEventListener: () => undefined, removeEventListener: () => undefined },
    },
  });
  await controller.start();
  await settle();
  return { controller, clock, shadowStore, reasons };
}

/** The socket the controller opened, joined. */
async function joinLive() {
  await settle();
  const socket = lastSocket();
  socket.open();
  socket.joinReply();
  return socket;
}

describe("the live trigger · what joins", () => {
  it("joins the synced tables and the food table, INSERT and UPDATE only, owner-filtered", async () => {
    const server = new FakeFoodServer();
    const { controller } = await openController(server);
    const socket = await joinLive();
    const join = socket.sent.find((m) => m.event === "phx_join")!;
    const entries = join.payload.config.postgres_changes as Array<{ event: string; table: string; filter: string }>;
    for (const table of [...REALTIME_TABLES, ...SHADOW_FOOD_REALTIME_TABLES]) {
      for (const event of ["INSERT", "UPDATE"]) {
        expect(entries).toContainEqual({ event, schema: "public", table, filter: `owner_id=eq.${UID}` });
      }
    }
    expect(entries.some((entry) => entry.event === "DELETE" || entry.event === "*")).toBe(false);
    expect(entries.filter((entry) => entry.table === "food_suggestions")).toHaveLength(2);
    controller.stop();
  });

  it("without the extra table the join is unchanged (no food_suggestions entry)", async () => {
    const server = new FakeFoodServer();
    const { controller } = await openController(server, { tables: false });
    const socket = await joinLive();
    const entries = socket.sent.find((m) => m.event === "phx_join")!.payload.config.postgres_changes as Array<{ table: string }>;
    expect(entries.some((entry) => entry.table === "food_suggestions")).toBe(false);
    controller.stop();
  });
});

describe("the live trigger · a nudge re-pulls the suggestions", () => {
  it("sign-in is reported once, and the first pull fills the store", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    const { controller, reasons, shadowStore } = await openController(server);
    expect(reasons.filter((reason) => reason === "signin")).toHaveLength(1);
    expect(shadowStore.getSnapshot().rows.map((r) => r.foodName)).toEqual(["Oats"]);
    controller.stop();
  });

  it("an INSERT, an UPDATE to added and a DELETE are each reflected after the nudge (one pull per burst)", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    const { controller, clock, shadowStore, reasons } = await openController(server);
    const socket = await joinLive();
    const before = reasons.length;

    // INSERT: Blood Buddy adds a suggestion, the nudge arrives, the pull shows it.
    server.rows.push(foodRow({ id: uid(2), food_name: "Lentil soup" }));
    clock.t += 60_000;
    socket.change("food_suggestions");
    socket.change("food_suggestions");
    await vi.advanceTimersByTimeAsync(500);
    await settle();
    expect(reasons.slice(before)).toEqual(["realtime"]); // one run for the whole burst
    expect(shadowStore.getSnapshot().rows.map((r) => r.foodName).sort()).toEqual(["Lentil soup", "Oats"]);

    // UPDATE status -> added: the row leaves the pending list.
    server.rows.find((r) => r.id === uid(1))!.status = "added";
    clock.t += 60_000;
    socket.change("food_suggestions");
    await vi.advanceTimersByTimeAsync(500);
    await settle();
    expect(shadowStore.getSnapshot().rows.map((r) => r.foodName)).toEqual(["Lentil soup"]);

    // DELETE: the row is gone on the server; the next nudge's pull no longer returns it.
    server.rows = server.rows.filter((r) => r.id !== uid(2));
    clock.t += 60_000;
    socket.change("food_suggestions");
    await vi.advanceTimersByTimeAsync(500);
    await settle();
    expect(shadowStore.getSnapshot().rows).toEqual([]);
    controller.stop();
  });

  it("after sign-out the socket closes and nothing is pulled any more", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    const { controller, clock, reasons } = await openController(server);
    const socket = await joinLive();
    controller.signOut();
    expect(socket.closed).toBe(true);
    const after = reasons.length;
    clock.t += 60_000;
    socket.change("food_suggestions");
    await vi.advanceTimersByTimeAsync(120_000);
    expect(reasons.length).toBe(after);
    expect(MockSocket.all).toHaveLength(1);
  });
});

describe("the live trigger · a sign-in that did not finish does not pull (D5)", () => {
  // Another tab is bootstrapping the account, so this tab's sign-in is a plain run (`run("signin")`), not the bootstrap.
  // That run settles only when it was neither skipped nor errored; before D5 the settle was unconditional.
  it("control: a sign-in run that completes settles and pulls the suggestions", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    const { controller, reasons, shadowStore } = await openController(server, { heldLeases: [`bootstrap:${UID}`] });
    expect(reasons).toContain("signin");
    expect(server.count("GET")).toBeGreaterThanOrEqual(1);
    expect(shadowStore.getSnapshot().rows.map((r) => r.foodName)).toEqual(["Oats"]);
    controller.stop();
  });

  it("a sign-in run that is SKIPPED (the outbox is held by another tab) does not settle and pulls nothing", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    const { controller, reasons, shadowStore } = await openController(server, { heldLeases: [`bootstrap:${UID}`, `outbox:${UID}`] });
    expect(reasons).not.toContain("signin");
    expect(server.count("GET")).toBe(0);
    expect(shadowStore.getSnapshot().rows).toEqual([]);
    controller.stop();
  });

  it("a sign-in run that ERRORS (the service answers 500 to its first request) does not settle and pulls nothing", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    server.failNext = 500;
    const { controller, reasons, shadowStore } = await openController(server, { heldLeases: [`bootstrap:${UID}`] });
    expect(reasons).not.toContain("signin");
    expect(server.count("GET")).toBe(0);
    expect(shadowStore.getSnapshot().rows).toEqual([]);
    controller.stop();
  });
});
