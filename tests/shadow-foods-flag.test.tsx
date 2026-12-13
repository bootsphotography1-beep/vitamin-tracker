import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLeaseLock, createMemoryStore } from "../src/lib/sync";
import {
  attachShadowFoods,
  detachShadowFoods,
  getShadowFoodService,
  readBloodBuddySuggestionsEnabled,
  setBloodBuddySuggestionsEnabledForTests,
  shadowFoodFromRow,
  shadowFoodStore,
} from "../src/lib/shadowFoods";
import { useShadowFoods, type UseShadowFoodsResult } from "../src/state/useShadowFoods";
import { SyncProvider } from "../src/state/SyncContext";

/* Build 152: the Blood Buddy suggestions are behind VITE_BLOOD_BUDDY_SUGGESTIONS (default off) because the food_suggestions
 * table is not on production yet. Off: nothing attaches, no request touches the table (pull, Add, Dismiss, realtime), no row
 * reaches the UI. On: the pull happens as before (the full behaviour is covered by the other shadow-foods suites). */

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

const BASE = "https://shadow-flag.invalid";
const OWNER = "11111111-1111-4111-8111-111111111111";
const NOW = () => new Date(2026, 11, 5, 12, 0).getTime();
const ROW = {
  id: "00000000-0000-4000-8000-000000000001",
  owner_id: OWNER,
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
};

function recordingFetch() {
  const calls: Array<{ method: string; table: string }> = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const table = url.pathname.split("/").pop() ?? "";
    calls.push({ method: init?.method ?? "GET", table });
    const body = table === "food_suggestions" ? [ROW] : [];
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { impl, suggestionCalls: () => calls.filter((c) => c.table === "food_suggestions"), all: calls };
}

let host: HTMLDivElement;
let root: Root;
let latest: UseShadowFoodsResult | null = null;

function Probe() {
  latest = useShadowFoods("2026-12-05");
  return null;
}
const wait = (ms = 60) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

function tree(fetchImpl: typeof fetch) {
  const store = createMemoryStore();
  let holder = 0;
  return createElement(SyncProvider, {
    config: { url: BASE, anonKey: "anon-test-key" },
    fetchImpl,
    getCredentials: async () => ({ userId: OWNER, accessToken: "token-1" }),
    lock: createLeaseLock(store, { now: NOW, sleep: async () => undefined, token: () => `holder-${(holder += 1)}` }),
    store,
    fallbackStore: null,
    now: NOW,
    autoSync: false,
    realtime: false,
    documentsWatchMs: 0,
    children: createElement(Probe),
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  latest = null;
  shell.auth = { status: "guest", user: null };
  detachShadowFoods();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  detachShadowFoods();
  setBloodBuddySuggestionsEnabledForTests(true); // the suite default (tests/setup.ts)
});

describe("VITE_BLOOD_BUDDY_SUGGESTIONS", () => {
  it("is off by default in code, and only the word true turns it on", () => {
    setBloodBuddySuggestionsEnabledForTests(null);
    expect(readBloodBuddySuggestionsEnabled()).toBe(false); // the test env does not set it
    expect(readBloodBuddySuggestionsEnabled("")).toBe(false);
    expect(readBloodBuddySuggestionsEnabled("1")).toBe(false);
    expect(readBloodBuddySuggestionsEnabled("false")).toBe(false);
    expect(readBloodBuddySuggestionsEnabled("true")).toBe(true);
    expect(readBloodBuddySuggestionsEnabled(" TRUE ")).toBe(true);
  });
});

describe("flag off · no query, no error, nothing rendered", () => {
  beforeEach(() => setBloodBuddySuggestionsEnabledForTests(false));

  it("attachShadowFoods attaches nothing and never calls fetch", async () => {
    const server = recordingFetch();
    const service = attachShadowFoods({
      baseUrl: BASE,
      anonKey: "anon-test-key",
      ownerId: OWNER,
      getCredentials: async () => ({ userId: OWNER, accessToken: "token-1" }),
      fetchImpl: server.impl,
    });
    expect(service).toBeNull();
    expect(getShadowFoodService()).toBeNull();
    expect(shadowFoodStore.getSnapshot()).toMatchObject({ ownerId: null, rows: [] });
    expect(server.all).toHaveLength(0);
  });

  it("a signed-in account's sync makes no request to food_suggestions and the hook returns nothing", async () => {
    const server = recordingFetch();
    shell.auth = { status: "authenticated", user: { id: OWNER } };
    act(() => root.render(tree(server.impl)));
    await wait();
    expect(server.suggestionCalls()).toHaveLength(0);
    expect(latest).toMatchObject({ count: 0, all: [], unassigned: [], byMeal: {}, isLoading: false });
    expect(getShadowFoodService()).toBeNull();
  });

  it("even a row already in the store does not reach the hook, and Add / Dismiss do nothing", async () => {
    const server = recordingFetch();
    shadowFoodStore.bind(OWNER);
    shadowFoodStore.setRows([shadowFoodFromRow(ROW)!]);
    shell.auth = { status: "authenticated", user: { id: OWNER } };
    act(() => root.render(createElement(Probe)));
    expect(latest).toMatchObject({ count: 0, all: [] });
    await act(async () => {
      await latest!.markAdded(ROW.id);
      await latest!.dismiss(ROW.id);
    });
    expect(server.all).toHaveLength(0);
  });
});

describe("flag on · the pull happens", () => {
  it("a signed-in account pulls food_suggestions and the row reaches the hook", async () => {
    setBloodBuddySuggestionsEnabledForTests(true);
    const server = recordingFetch();
    shell.auth = { status: "authenticated", user: { id: OWNER } };
    act(() => root.render(tree(server.impl)));
    await wait();
    expect(server.suggestionCalls().length).toBeGreaterThanOrEqual(1);
    expect(latest?.all.map((f) => f.foodName)).toEqual(["Lentil soup"]);
  });
});
