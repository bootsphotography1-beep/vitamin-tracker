import { describe, expect, expectTypeOf, it } from "vitest";
import { createSyncClient } from "../src/lib/sync";
import {
  createShadowFoodService,
  createShadowFoodStore,
  pullPendingSuggestions,
  suggestionWindow,
  type ShadowFood,
} from "../src/lib/shadowFoods";

const OTHER_OWNER = "22222222-2222-4222-8222-222222222222";
const BASE_URL = "https://shadow-test.invalid";
const ANON_KEY = "anon-test-key";

/* S3 · shadow foods, service layer: the window, the pull, the status writes, rollback and races.
 * Every request goes to an in-memory PostgREST double (fetch is injected): no network, no project, no credentials. */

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
    fdc_id: 173904, // an int column: PostgREST sends a JSON number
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
  /** While set, a PATCH is on the wire: the server applies it only after this resolves. */
  holdPatch: Promise<void> | null = null;
  /** While set, a GET reads the rows now and delivers its answer only after this resolves (a slow response). */
  holdGet: Promise<void> | null = null;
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
    if (method === "PATCH") {
      if (this.holdPatch) await this.holdPatch;
      const matched = this.rows.filter((row) => matches(row, url.searchParams));
      for (const row of matched) Object.assign(row, body);
      return json(matched.map((row) => ({ ...row })));
    }
    const answer = this.rows.filter((row) => matches(row, url.searchParams)).map((row) => ({ ...row }));
    if (this.holdGet) await this.holdGet;
    return json(answer);
  }) as typeof fetch;
  /** Requests that touched the table, of one method. */
  count(method: string): number {
    return this.requests.filter((r) => r.table === "food_suggestions" && r.method === method).length;
  }
}

const NOW_NOON = new Date(2026, 11, 5, 12, 0); // local noon, 5 Dec 2026

/** Resolves once the fake has received `n` food_suggestions GETs. A refresh reaches the fake a few microtasks after it starts,
 *  so a race test waits here before it changes the rows: the pull must have read the server first. */
async function untilGets(server: FakeFoodServer, n: number): Promise<void> {
  while (server.count("GET") < n) await new Promise((resolve) => setTimeout(resolve, 0));
}

function wireClient(server: FakeFoodServer, ownerId = FOOD_OWNER) {
  const client = createSyncClient({
    baseUrl: BASE_URL,
    anonKey: ANON_KEY,
    ownerId,
    getCredentials: async () => ({ userId: ownerId, accessToken: "token-1" }),
    fetchImpl: server.fetch,
  });
  return { rest: client.rest, ownerId };
}

function serviceWith(server: FakeFoodServer, opts: { now?: Date; cutoffHour?: number; ownerId?: string } = {}) {
  const store = createShadowFoodStore();
  const service = createShadowFoodService({
    client: wireClient(server, opts.ownerId ?? FOOD_OWNER),
    store,
    now: () => opts.now ?? NOW_NOON,
    cutoffHour: () => opts.cutoffHour ?? 0,
  });
  return { store, service };
}

describe("suggestionWindow · today −1 … today +1 in local days", () => {
  it("covers yesterday, today and tomorrow at local noon", () => {
    expect(suggestionWindow(NOW_NOON, 0)).toEqual({ fromDay: "2026-12-04", toDay: "2026-12-06" });
  });

  it("a late-evening instant stays on its local day (no UTC slicing) and the window moves at local midnight", () => {
    expect(suggestionWindow(new Date(2026, 11, 5, 23, 59, 30), 0)).toEqual({ fromDay: "2026-12-04", toDay: "2026-12-06" });
    expect(suggestionWindow(new Date(2026, 11, 6, 0, 0, 30), 0)).toEqual({ fromDay: "2026-12-05", toDay: "2026-12-07" });
  });

  it("honours Mike's day-cutoff hour: before the cutoff the logical day is still the previous one", () => {
    expect(suggestionWindow(new Date(2026, 11, 5, 2, 0), 4)).toEqual({ fromDay: "2026-12-03", toDay: "2026-12-05" });
    expect(suggestionWindow(new Date(2026, 11, 5, 4, 30), 4)).toEqual({ fromDay: "2026-12-04", toDay: "2026-12-06" });
  });

  it("crosses month and year boundaries", () => {
    expect(suggestionWindow(new Date(2026, 11, 31, 22, 0), 0)).toEqual({ fromDay: "2026-12-30", toDay: "2027-01-01" });
  });
});

describe("pullPendingSuggestions · what is asked for and what comes back", () => {
  it("asks for the owner's pending blood-buddy rows in the window, oldest first, and nothing else", async () => {
    const server = new FakeFoodServer();
    const { rest, ownerId } = wireClient(server);
    await pullPendingSuggestions({ rest, ownerId }, { fromDay: "2026-12-04", toDay: "2026-12-06" });
    const [request] = server.requests;
    expect(request.method).toBe("GET");
    expect(request.table).toBe("food_suggestions");
    expect(request.query.get("owner_id")).toBe(`eq.${FOOD_OWNER}`);
    expect(request.query.get("source")).toBe("eq.blood-buddy");
    expect(request.query.get("status")).toBe("eq.pending");
    expect(request.query.get("and")).toBe("(for_date.gte.2026-12-04,for_date.lte.2026-12-06)");
    expect(request.query.get("order")).toBe("created_at.asc,food_name.asc");
    expect(request.headers.get("apikey")).toBe(ANON_KEY);
    expect(request.headers.get("authorization")).toBe("Bearer token-1");
  });

  it("returns only rows in the window, from blood-buddy, still pending; drops malformed rows", async () => {
    const server = new FakeFoodServer();
    server.rows = [
      foodRow({ id: uid(1), for_date: "2026-12-04", food_name: "Oats" }),
      foodRow({ id: uid(2), for_date: "2026-12-06", food_name: "Eggs" }),
      foodRow({ id: uid(3), for_date: "2026-12-03", food_name: "Too early" }), // outside the window: never returned
      foodRow({ id: uid(4), for_date: "2026-12-07", food_name: "Too late" }),
      foodRow({ id: uid(5), source: "someone-else", food_name: "Wrong producer" }),
      foodRow({ id: uid(6), status: "added", food_name: "Already added" }),
      foodRow({ id: uid(7), food_name: "   " }), // no usable name
    ];
    const { rest, ownerId } = wireClient(server);
    const foods = await pullPendingSuggestions({ rest, ownerId }, { fromDay: "2026-12-04", toDay: "2026-12-06" });
    expect(foods.map((f) => f.foodName)).toEqual(["Oats", "Eggs"]);
  });

  it("never returns another account's rows (owner filter)", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Mine" }), foodRow({ id: uid(2), owner_id: OTHER_OWNER, food_name: "Theirs" })];
    const { rest, ownerId } = wireClient(server);
    const foods = await pullPendingSuggestions({ rest, ownerId }, { fromDay: "2026-12-04", toDay: "2026-12-06" });
    expect(foods.map((f) => f.foodName)).toEqual(["Mine"]);
  });
});

describe("markAdded / dismiss · status writes with an optimistic update and rollback", () => {
  it("refresh loads the window into the store", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats", created_at: "2026-12-05T07:00:00.000Z" }), foodRow({ id: uid(2), food_name: "Rice" })];
    const { store, service } = serviceWith(server);
    await service.refresh();
    expect(store.getSnapshot().rows.map((r) => r.foodName)).toEqual(["Oats", "Rice"]);
    expect(store.getSnapshot().loading).toBe(false);
  });

  it("markAdded: PATCHes status=added for that id only, and the row leaves the store", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" }), foodRow({ id: uid(2), food_name: "Rice" })];
    const { store, service } = serviceWith(server);
    await service.refresh();
    await service.markAdded(uid(1));
    const patch = server.requests.find((r) => r.method === "PATCH")!;
    expect(patch.query.get("id")).toBe(`eq.${uid(1)}`);
    expect(patch.query.get("owner_id")).toBe(`eq.${FOOD_OWNER}`);
    expect(patch.body).toEqual({ status: "added" });
    expect(server.rows.find((r) => r.id === uid(1))!.status).toBe("added");
    expect(store.getSnapshot().rows.map((r) => r.id)).toEqual([uid(2)]);
  });

  it("dismiss: PATCHes status=dismissed and removes the row", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    const { store, service } = serviceWith(server);
    await service.refresh();
    await service.dismiss(uid(1));
    expect(server.rows[0].status).toBe("dismissed");
    expect(store.getSnapshot().rows).toEqual([]);
  });

  it("rolls back when the server answers an error: the row comes back and the call rejects", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    const { store, service } = serviceWith(server);
    await service.refresh();
    server.failNext = 500;
    await expect(service.markAdded(uid(1))).rejects.toMatchObject({ kind: "server" });
    expect(store.getSnapshot().rows.map((r) => r.id)).toEqual([uid(1)]);
    expect(server.rows[0].status).toBe("pending");
  });

  it("a write that touches no row (gone, or not this account's) resolves and the row stays removed, never rolled back", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    const { store, service } = serviceWith(server);
    await service.refresh();
    server.rows = []; // the row vanished on the server between the pull and the write
    await expect(service.dismiss(uid(1))).resolves.toBeUndefined();
    expect(store.getSnapshot().rows).toEqual([]);
    // and a later pull does not bring it back: the server no longer has it
    await service.refresh();
    expect(store.getSnapshot().rows).toEqual([]);
  });

  it("a dead suggestion does not reappear after a zero-row write, even if a stale pull resolves late", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    const { store, service } = serviceWith(server);
    await service.refresh();
    let releaseGet!: () => void;
    server.holdGet = new Promise<void>((resolve) => (releaseGet = resolve));
    const stale = service.refresh(); // answer read while the row still existed
    await untilGets(server, 2);
    server.rows = [];
    await service.dismiss(uid(1));
    releaseGet();
    await stale;
    expect(store.getSnapshot().rows).toEqual([]);
  });

  it("refuses a malformed id before any request is made", async () => {
    const server = new FakeFoodServer();
    const { service } = serviceWith(server);
    await expect(service.markAdded("not-a-uuid")).rejects.toMatchObject({ kind: "client" });
    expect(server.requests).toHaveLength(0);
  });

  it("a failed pull keeps the rows already shown and rejects", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    const { store, service } = serviceWith(server);
    await service.refresh();
    server.failNext = 503;
    await expect(service.refresh()).rejects.toMatchObject({ kind: "server" });
    expect(store.getSnapshot().rows.map((r) => r.id)).toEqual([uid(1)]);
    expect(store.getSnapshot().loading).toBe(false);
  });

  it("a refresh that began before a local write does not bring the written row back", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    const { store, service } = serviceWith(server);
    await service.refresh();
    const slow = service.refresh(); // the pull is in flight: it has read "pending"
    const write = service.markAdded(uid(1));
    await Promise.all([slow, write]);
    expect(store.getSnapshot().rows).toEqual([]);
  });

  it("a refresh that starts while the PATCH is in flight does not re-add the row as pending (the write lands later)", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    const { store, service } = serviceWith(server);
    await service.refresh();
    let releasePatch!: () => void;
    server.holdPatch = new Promise<void>((resolve) => (releasePatch = resolve));
    const write = service.markAdded(uid(1)); // the server has not applied it yet
    await service.refresh(); // reads "pending" and resolves before the write lands
    expect(store.getSnapshot().rows).toEqual([]);
    releasePatch();
    await write;
    expect(server.rows[0].status).toBe("added");
    expect(store.getSnapshot().rows).toEqual([]);
    await service.refresh(); // a refresh that starts after the write sees the server's state
    expect(store.getSnapshot().rows).toEqual([]);
  });

  it("a pull that began before the write, and answered after it completed, does not bring the row back", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    const { store, service } = serviceWith(server);
    await service.refresh();
    let releaseGet!: () => void;
    server.holdGet = new Promise<void>((resolve) => (releaseGet = resolve));
    const slow = service.refresh(); // answer read while the row was still "pending"
    await untilGets(server, 2);
    await service.markAdded(uid(1)); // the write completes first
    releaseGet();
    await slow;
    expect(store.getSnapshot().rows).toEqual([]);
    expect(server.rows[0].status).toBe("added");
  });

  it("after dispose nothing is written: late results are dropped and calls do nothing", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    const { store, service } = serviceWith(server);
    await service.refresh();
    const pending = service.refresh();
    service.dispose();
    await pending;
    store.clear();
    await service.refresh();
    await service.markAdded(uid(1));
    expect(store.getSnapshot().rows).toEqual([]);
    expect(server.count("PATCH")).toBe(0);
  });
});

describe("fdc_id · the integer column maps to the domain's decimal string", () => {
  async function mapOne(fdc: unknown) {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats", fdc_id: fdc })];
    const { rest, ownerId } = wireClient(server);
    const [food] = await pullPendingSuggestions({ rest, ownerId }, { fromDay: "2026-12-04", toDay: "2026-12-06" });
    return food.fdcId;
  }

  it("a JSON number (what PostgREST sends for an int column) becomes the string id", async () => {
    expect(await mapOne(173904)).toBe("173904");
  });

  it("a legacy digit string is still accepted", async () => {
    expect(await mapOne("173904")).toBe("173904");
  });

  it("null, zero, negatives, fractions and non-numeric text are dropped to null", async () => {
    expect(await mapOne(null)).toBeNull();
    expect(await mapOne(0)).toBeNull();
    expect(await mapOne(-3)).toBeNull();
    expect(await mapOne(1.5)).toBeNull();
    expect(await mapOne("abc")).toBeNull();
    expect(await mapOne("")).toBeNull();
  });
});

describe("the domain shape carries no serving, gram, portion or quantity", () => {
  it("no key of ShadowFood (type level)", () => {
    type Forbidden = Extract<keyof ShadowFood, `${string}${"serving" | "gram" | "portion" | "quantity"}${string}`>;
    expectTypeOf<Forbidden>().toEqualTypeOf<never>();
  });

  it("no key of a mapped suggestion at runtime", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats", reason: "Instead of white rice", fdc_id: 173904 })];
    const { rest, ownerId } = wireClient(server);
    const [food] = await pullPendingSuggestions({ rest, ownerId }, { fromDay: "2026-12-04", toDay: "2026-12-06" });
    expect(Object.keys(food).filter((key) => /serving|gram|portion|quantity/i.test(key))).toEqual([]);
    expect(food).toEqual({
      id: uid(1),
      forDate: "2026-12-05",
      meal: "lunch",
      foodName: "Oats",
      searchTerm: "lentil soup",
      fdcId: "173904",
      replacesFoodName: null,
      reason: "Instead of white rice",
      status: "pending",
      createdAt: "2026-12-05T08:00:00.000Z",
      updatedAt: "2026-12-05T08:00:00.000Z",
    });
  });
});
