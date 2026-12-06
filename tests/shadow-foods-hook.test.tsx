import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachShadowFoods, detachShadowFoods, getShadowFoodService, shadowFoodStore } from "../src/lib/shadowFoods";
import { useShadowFoods, type UseShadowFoodsResult } from "../src/state/useShadowFoods";

/* S3 · the hook: what a signed-in account sees, what a guest sees (nothing, and no request), writes with rollback, and
 * sign-out. The auth state is a test double; the rows come from the in-memory PostgREST double (fetch injected). */

const auth = vi.hoisted(() => ({
  value: { status: "guest", user: null } as { status: string; user: { id: string } | null },
}));
vi.mock("../src/state/AuthContext", () => ({ useAuthOptional: () => auth.value }));

const DAY = "2026-12-05";
const OTHER_OWNER = "22222222-2222-4222-8222-222222222222";
const BASE = "https://shadow-test.invalid";
const ANON = "anon-test-key";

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

let host: HTMLDivElement;
let root: Root;
let latest: UseShadowFoodsResult | null = null;

function Probe({ dayKey }: { dayKey: string }) {
  latest = useShadowFoods(dayKey);
  return null;
}

function mount(dayKey = DAY) {
  act(() => root.render(createElement(Probe, { dayKey })));
  return latest!;
}

async function flush() {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
}

function attachFor(server: FakeFoodServer, ownerId = FOOD_OWNER) {
  return attachShadowFoods({
    baseUrl: BASE,
    anonKey: ANON,
    ownerId,
    getCredentials: async () => ({ userId: ownerId, accessToken: "token-1" }),
    fetchImpl: server.fetch,
    now: () => new Date(2026, 11, 5, 12, 0),
    cutoffHour: () => 0,
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  latest = null;
  auth.value = { status: "guest", user: null };
  detachShadowFoods();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  detachShadowFoods();
});

describe("useShadowFoods · a guest", () => {
  it("gets an empty result and makes no request, even when it calls the writes", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    const result = mount();
    expect(result).toMatchObject({ count: 0, all: [], unassigned: [], isLoading: false });
    expect(Object.values(result.byMeal).flat()).toEqual([]);
    await result.markAdded(uid(1));
    await result.dismiss(uid(1));
    await flush();
    expect(server.requests).toHaveLength(0);
  });

  it("sees nothing of an account's rows left in the store", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    const service = attachFor(server);
    await service!.refresh();
    expect(shadowFoodStore.getSnapshot().rows).toHaveLength(1);
    auth.value = { status: "guest", user: null };
    expect(mount()).toMatchObject({ count: 0, all: [] });
  });

  it("sees nothing of another account's rows, and its writes do nothing", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    const service = attachFor(server);
    await service!.refresh();
    auth.value = { status: "authenticated", user: { id: OTHER_OWNER } };
    const result = mount();
    expect(result.count).toBe(0);
    await result.markAdded(uid(1));
    expect(server.count("PATCH")).toBe(0);
  });
});

describe("useShadowFoods · a signed-in account", () => {
  beforeEach(() => {
    auth.value = { status: "authenticated", user: { id: FOOD_OWNER } };
  });

  it("shows the day's pending suggestions grouped by meal, unassigned separately", async () => {
    const server = new FakeFoodServer();
    server.rows = [
      foodRow({ id: uid(1), meal: "breakfast", food_name: "Oats", created_at: "2026-12-05T07:00:00.000Z" }),
      foodRow({ id: uid(2), meal: "lunch", food_name: "Lentil soup" }),
      foodRow({ id: uid(3), meal: null, food_name: "Apple" }),
      foodRow({ id: uid(4), meal: "dinner", food_name: "Salmon", for_date: "2026-12-04" }), // another day
      foodRow({ id: uid(5), meal: "snacks", food_name: "Done", status: "dismissed" }), // not pending
    ];
    await attachFor(server)!.refresh();
    const result = mount();
    expect(result.count).toBe(3);
    expect(result.all.map((f) => f.foodName)).toEqual(["Oats", "Apple", "Lentil soup"]); // 07:00 first, then by name
    expect(result.byMeal.breakfast.map((f) => f.foodName)).toEqual(["Oats"]);
    expect(result.byMeal.lunch.map((f) => f.foodName)).toEqual(["Lentil soup"]);
    expect(result.byMeal.dinner).toEqual([]);
    expect(result.byMeal.snacks).toEqual([]);
    expect(result.unassigned.map((f) => f.foodName)).toEqual(["Apple"]);
    expect(result.isLoading).toBe(false);
    const other = mount("2026-12-04");
    expect(other.byMeal.dinner.map((f) => f.foodName)).toEqual(["Salmon"]);
    expect(other.count).toBe(1);
  });

  it("is loading while the pull is in flight", async () => {
    const server = new FakeFoodServer();
    const service = attachFor(server);
    const pending = service!.refresh();
    expect(mount().isLoading).toBe(true);
    await act(async () => {
      await pending;
    });
    expect(mount().isLoading).toBe(false);
  });

  it("markAdded removes the row at once and the write reaches the server", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" }), foodRow({ id: uid(2), food_name: "Rice" })];
    await attachFor(server)!.refresh();
    const result = mount();
    await act(async () => {
      await result.markAdded(uid(1));
    });
    expect(mount().all.map((f) => f.foodName)).toEqual(["Rice"]);
    expect(server.rows[0].status).toBe("added");
  });

  it("dismiss that fails: the row comes back and the call rejects", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    await attachFor(server)!.refresh();
    server.failNext = 500;
    const result = mount();
    let rejected: unknown = null;
    await act(async () => {
      await result.dismiss(uid(1)).catch((error) => (rejected = error));
    });
    expect(rejected).toMatchObject({ kind: "server" });
    expect(mount().all.map((f) => f.foodName)).toEqual(["Oats"]);
    expect(server.rows[0].status).toBe("pending");
  });

  it("sign-out (detach) empties the result at once", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    await attachFor(server)!.refresh();
    expect(mount().count).toBe(1);
    act(() => detachShadowFoods());
    expect(mount()).toMatchObject({ count: 0, all: [], isLoading: false });
    expect(getShadowFoodService()).toBeNull();
  });
});
