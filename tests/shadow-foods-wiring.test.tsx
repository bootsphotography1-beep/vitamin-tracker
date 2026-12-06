import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLeaseLock, createMemoryStore } from "../src/lib/sync";
import { shadowFoodStore } from "../src/lib/shadowFoods";
import { useShadowFoods, type UseShadowFoodsResult } from "../src/state/useShadowFoods";
import { SyncProvider } from "../src/state/SyncContext";

/* S3 · the engine seam, end to end: a SyncProvider with a signed-in account pulls the suggestions when sync starts and
 * empties them when the account signs out; a guest makes no request at all. The app-state and auth shells are doubles;
 * the sync controller, the sync client and the shadow-foods module are the real ones, over the in-memory PostgREST. */

const shell = vi.hoisted(() => ({
  auth: { status: "guest", user: null } as { status: string; user: { id: string } | null },
  app: {
    state: { diary: [], customFoods: [], demo: false, preferences: { diet: "none", exclusions: [] }, customRecipes: [], savedPortions: [], diskRev: undefined },
  } as { state: Record<string, unknown> },
}));
vi.mock("../src/state/AuthContext", () => ({ useAuth: () => shell.auth, useAuthOptional: () => shell.auth }));
vi.mock("../src/state/AppStateContext", () => ({
  useAppState: () => ({ state: shell.app.state, dispatch: () => undefined }),
  toPersisted: (state: { diary: unknown; customFoods: unknown }) => ({ diary: state.diary, customFoods: state.customFoods }),
}));
vi.mock("../src/components/BottomStack", () => ({ BottomStackHost: () => null }));

const BASE = "https://shadow-test.invalid";
const ANON = "anon-test-key";
const NOW = () => new Date(2026, 11, 5, 12, 0).getTime();

let host: HTMLDivElement;
let root: Root;
let latest: UseShadowFoodsResult | null = null;

function Probe() {
  latest = useShadowFoods("2026-12-05");
  return null;
}

const wait = (ms = 60) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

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

/** The provider tree over the fake server. Re-rendering it with a new auth value is how sign-in and sign-out reach it. */
function tree(server: FakeFoodServer) {
  const store = createMemoryStore();
  let holder = 0;
  return createElement(
    SyncProvider,
    {
      config: { url: BASE, anonKey: ANON },
      fetchImpl: server.fetch,
      getCredentials: async () => ({ userId: FOOD_OWNER, accessToken: "token-1" }),
      lock: createLeaseLock(store, { now: NOW, sleep: async () => undefined, token: () => `holder-${(holder += 1)}` }),
      store,
      fallbackStore: null,
      now: NOW,
      autoSync: false,
      realtime: false,
      documentsWatchMs: 0,
      children: createElement(Probe),
    },
  );
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  latest = null;
  shell.auth = { status: "guest", user: null };
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("the sync seam · SyncProvider drives the suggestions", () => {
  it("a guest: no request of any kind, and an empty result", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" })];
    act(() => root.render(tree(server)));
    await wait();
    expect(latest).toMatchObject({ count: 0, all: [], isLoading: false });
    expect(server.requests).toHaveLength(0);
  });

  it("signing in pulls the suggestions once sync starts; signing out empties them and stops the pulls", async () => {
    const server = new FakeFoodServer();
    server.rows = [foodRow({ id: uid(1), food_name: "Oats" }), foodRow({ id: uid(2), meal: null, food_name: "Apple" })];
    shell.auth = { status: "authenticated", user: { id: FOOD_OWNER } };
    act(() => root.render(tree(server)));
    await wait();
    expect(server.count("GET")).toBeGreaterThanOrEqual(1);
    expect(latest?.all.map((f) => f.foodName)).toEqual(["Apple", "Oats"]); // same created_at: by name
    expect(latest?.unassigned.map((f) => f.foodName)).toEqual(["Apple"]);
    const window = server.requests.find((r) => r.table === "food_suggestions")!.query.get("and");
    expect(window).toBe("(for_date.gte.2026-12-04,for_date.lte.2026-12-06)");

    const pulls = server.count("GET");
    shell.auth = { status: "guest", user: null };
    act(() => root.render(tree(server)));
    await wait();
    expect(latest).toMatchObject({ count: 0, all: [] });
    expect(shadowFoodStore.getSnapshot()).toMatchObject({ ownerId: null, rows: [] });
    expect(server.count("GET")).toBe(pulls); // nothing pulled after sign-out
  });
});
