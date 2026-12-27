import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  DOC_KEYS,
  SyncError,
  createMemoryStore,
  documentHash,
  isEmptyDocument,
  mergeDocument,
  type DocKey,
  type DocValues,
  type DocumentsLocal,
  type RestRequest,
} from "../src/lib/sync";
import { createAdoptingDocumentsSync as createDocumentsSync } from "./helpers/adoptingDocs";
import { AuthProvider, useAuth } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { SyncProvider, useSyncStatus, type SyncStatusApi } from "../src/state/SyncContext";
import { AUTH_SESSION_KEY } from "../src/lib/supabaseAuth";
import { PROFILE_STORAGE_KEY, loadProfile, saveProfile } from "../src/lib/nutrientReference";
import { describeSyncCompact } from "../src/components/SyncStatus";
import { DISABLED_VIEW, type SyncViewState } from "../src/lib/sync";

/* M2-D1 · sign-in = always backed up. The account documents (goals profile, diet preferences, recipes, saved
 * portions) ride the diary sync with NO toggle. Everything here uses in-memory doubles: no real network. */

const OWNER = "11111111-1111-4111-8111-111111111111";
const BASE_URL = "https://sync-test.invalid";
const ANON = "anon-test-key";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const recipe = (id: string, name = "Oat bowl", createdAt = 1) => ({
  id,
  name,
  servings: 2,
  createdAt,
  ingredients: [{ foodId: "usda-oats", grams: 80, name: "Oats" }],
});

/* ------------------------------------------------------------------ documents, in isolation */

function memoryLocal(initial: Partial<DocValues> = {}) {
  const values: DocValues = {
    nutrition_profile: {},
    diet_preferences: { diet: "none", exclusions: [] },
    custom_recipes: [],
    saved_portions: [],
    ...initial,
  };
  const writes: DocKey[] = [];
  const local: DocumentsLocal = {
    read: () => JSON.parse(JSON.stringify(values)) as DocValues,
    write(key, value) {
      writes.push(key);
      values[key] = JSON.parse(JSON.stringify(value));
    },
  };
  return { values, writes, local };
}

function fakeRest() {
  const rows: Row[] = [];
  const log: Array<{ method: string; query: Record<string, string>; body: any }> = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  const control = { error: null as SyncError | null };
  const rest: RestRequest = async (method, table, query, body) => {
    expect(table).toBe("account_documents");
    const q = Object.fromEntries(query.entries());
    log.push({ method, query: q, body });
    if (control.error) throw control.error;
    if (method === "GET") return rows.filter((row) => row.owner_id === q.owner_id.slice(3)).map((row) => ({ ...row }));
    if (method === "POST") {
      if (rows.some((row) => row.owner_id === body.owner_id && row.doc_key === body.doc_key)) return [];
      rows.push({ ...body });
      return [{ ...body }];
    }
    const match = rows.find(
      (row) => `eq.${row.owner_id}` === q.owner_id && `eq.${row.doc_key}` === q.doc_key && `eq.${row.edit_version}` === q.edit_version,
    );
    if (!match) return [];
    Object.assign(match, body);
    return [{ ...match }];
  };
  return { rows, log, control, rest };
}

function docs(over: Partial<{ now: () => number }> = {}) {
  const server = fakeRest();
  const device = memoryLocal();
  const store = createMemoryStore();
  const sync = createDocumentsSync({ ownerId: OWNER, rest: server.rest, local: device.local, store, ...over });
  return { server, device, store, sync };
}

describe("account documents · the sync", () => {
  it("first sync pushes what the device has (and only that); the next sync sends nothing", async () => {
    const t = docs();
    t.device.values.nutrition_profile = { sex: "female", age: 34, heightCm: 168, weightKg: 62, goal: "maintain" };
    t.device.values.custom_recipes = [recipe("r1")];

    const first = await t.sync.sync();
    expect(first).toMatchObject({ unavailable: false, error: null });
    expect([...first.pushed].sort()).toEqual(["custom_recipes", "nutrition_profile"]);
    expect(t.server.rows.map((r) => r.doc_key).sort()).toEqual(["custom_recipes", "nutrition_profile"]);
    expect(t.server.rows.find((r) => r.doc_key === "nutrition_profile")?.body).toEqual({
      v: 1,
      value: { sex: "female", age: 34, heightCm: 168, weightKg: 62, goal: "maintain" },
    });
    expect(t.sync.getState()).toMatchObject({ pending: 0, unavailable: false, error: null });
    expect(t.sync.hasLocalChange()).toBe(false);

    t.server.log.length = 0;
    const second = await t.sync.sync();
    expect(second.pushed).toEqual([]);
    expect(second.pulled).toEqual([]);
    expect(t.server.log.map((l) => l.method)).toEqual(["GET"]); // one read, no writes
  });

  it("a local edit goes out as ONE conditional write on the version the device saw", async () => {
    const t = docs();
    t.device.values.nutrition_profile = { age: 30 };
    await t.sync.sync();
    t.device.values.nutrition_profile = { age: 31 };
    expect(t.sync.hasLocalChange()).toBe(true);
    expect(t.sync.getState().pending).toBe(1);

    t.server.log.length = 0;
    const run = await t.sync.sync();
    expect(run.pushed).toEqual(["nutrition_profile"]);
    const patch = t.server.log.find((l) => l.method === "PATCH")!;
    expect(patch.query).toMatchObject({ owner_id: `eq.${OWNER}`, doc_key: "eq.nutrition_profile", edit_version: "eq.1" });
    expect(t.server.rows[0]).toMatchObject({ edit_version: 2, body: { v: 1, value: { age: 31 } } });
    expect(t.sync.getState().pending).toBe(0);
  });

  it("a change made on another device is pulled when this device did not touch the document", async () => {
    const t = docs();
    t.device.values.custom_recipes = [recipe("r1")];
    await t.sync.sync();
    // The account moves on (another device added a recipe).
    t.server.rows[0].body = { v: 1, value: [recipe("r1"), recipe("r2", "Lentil soup")] };
    t.server.rows[0].edit_version = 2;

    const run = await t.sync.sync();
    expect(run.pulled).toEqual(["custom_recipes"]);
    expect((t.device.values.custom_recipes as Array<{ id: string }>).map((r) => r.id)).toEqual(["r1", "r2"]);
    expect(t.sync.getState().pending).toBe(0);
    // …and a later local edit goes on top of the NEW version.
    t.device.values.custom_recipes = [recipe("r1")];
    t.server.log.length = 0;
    await t.sync.sync();
    expect(t.server.log.find((l) => l.method === "PATCH")?.query.edit_version).toBe("eq.2");
  });

  it("first sync of a device with an existing account: profile merges field by field (account wins), recipes union by id", async () => {
    const t = docs();
    t.server.rows.push(
      { owner_id: OWNER, doc_key: "nutrition_profile", edit_version: 3, body: { v: 1, value: { age: 40, sex: "male" } } },
      { owner_id: OWNER, doc_key: "custom_recipes", edit_version: 1, body: { v: 1, value: [recipe("acct", "Account recipe")] } },
    );
    t.device.values.nutrition_profile = { age: 25, weightKg: 70 };
    t.device.values.custom_recipes = [recipe("guest", "Guest recipe")];

    await t.sync.sync();
    expect(t.device.values.nutrition_profile).toEqual({ age: 40, sex: "male", weightKg: 70 });
    expect((t.device.values.custom_recipes as Array<{ id: string }>).map((r) => r.id).sort()).toEqual(["acct", "guest"]);
    // The merge is on the account too.
    const profileRow = t.server.rows.find((r) => r.doc_key === "nutrition_profile")!;
    expect(profileRow).toMatchObject({ edit_version: 4, body: { value: { age: 40, sex: "male", weightKg: 70 } } });
    expect(t.sync.getState().pending).toBe(0);
  });

  it("both sides changed since the last sync: this device's newer edit wins a clash, nothing else is lost", () => {
    const merged = mergeDocument("nutrition_profile", { age: 31, goal: "cut" }, { age: 30, sex: "female" }, "both");
    expect(merged).toEqual({ age: 31, goal: "cut", sex: "female" });
    const list = mergeDocument("custom_recipes", [recipe("a", "Mine")], [recipe("a", "Theirs"), recipe("b")], "both") as Array<{ id: string; name: string }>;
    expect(list.map((r) => `${r.id}:${r.name}`).sort()).toEqual(["a:Mine", "b:Oat bowl"]);
  });

  it("an empty document is never pushed over the account's copy and never wipes the device", async () => {
    const t = docs();
    t.server.rows.push({ owner_id: OWNER, doc_key: "diet_preferences", edit_version: 1, body: { v: 1, value: { diet: "vegan", exclusions: ["dairy"] } } });
    await t.sync.sync();
    expect(t.device.values.diet_preferences).toEqual({ diet: "vegan", exclusions: ["dairy"] });
    expect(isEmptyDocument("diet_preferences", { diet: "none", exclusions: [] })).toBe(true);
    expect(isEmptyDocument("nutrition_profile", { age: 1 })).toBe(false);
    expect(documentHash("saved_portions", [{ id: "b" }, { id: "a" }])).toBe(documentHash("saved_portions", [{ id: "a" }, { id: "b" }]));
  });

  it("clearing the goals on this device clears them on the account (an empty value, version + 1)", async () => {
    const t = docs();
    t.device.values.nutrition_profile = { age: 30 };
    await t.sync.sync();
    t.device.values.nutrition_profile = {};
    await t.sync.sync();
    expect(t.server.rows[0]).toMatchObject({ edit_version: 2, body: { v: 1, value: {} } });
  });

  it("the table is not there yet (migration held): kept local, not an error, retried later", async () => {
    let clock = 1_000_000;
    const t = docs({ now: () => clock });
    t.server.control.error = new SyncError("client", "A sync table is missing on the server — its migration may not be applied (PGRST205).", 404, "PGRST205");
    t.device.values.nutrition_profile = { age: 30 };

    const run = await t.sync.sync();
    expect(run).toMatchObject({ unavailable: true, error: null, pushed: [], pulled: [] });
    expect(t.sync.getState()).toMatchObject({ unavailable: true, pending: 0, error: null });
    expect(t.device.values.nutrition_profile).toEqual({ age: 30 }); // untouched

    t.server.log.length = 0;
    await t.sync.sync(); // inside the retry window: no request at all
    expect(t.server.log).toHaveLength(0);

    clock += 11 * 60_000;
    t.server.control.error = null;
    const later = await t.sync.sync();
    expect(later.pushed).toEqual(["nutrition_profile"]);
    expect(t.sync.getState().unavailable).toBe(false);
  });

  it("offline / refused: reported as an error, the change stays pending and goes out when the service answers", async () => {
    const t = docs();
    t.device.values.nutrition_profile = { age: 30 };
    t.server.control.error = new SyncError("network", "Couldn’t reach the sync service.");
    const failed = await t.sync.sync();
    expect(failed.error?.kind).toBe("network");
    expect(t.sync.getState()).toMatchObject({ pending: 1, error: { kind: "network" } });
    t.server.control.error = null;
    await t.sync.sync();
    expect(t.sync.getState()).toMatchObject({ pending: 0, error: null });
    expect(t.server.rows).toHaveLength(1);
  });

  it("covers every document the ticket names", () => {
    expect([...DOC_KEYS].sort()).toEqual(["custom_recipes", "diary_food_order", "diary_meals", "diet_preferences", "nutrition_profile", "saved_portions"]);
  });
});

/* ------------------------------------------------------------------ the provider, signed in / guest */

function createDocsServer() {
  const rows: Row[] = [];
  const log: Array<{ method: string; table: string; query: Record<string, string>; body: any }> = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  const control = { missing: false };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const table = url.pathname.split("/").pop() ?? "";
    const method = init?.method ?? "GET";
    const query = Object.fromEntries(url.searchParams.entries());
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    log.push({ method, table, query, body });
    if (table !== "account_documents") return method === "GET" ? json(200, []) : json(201, body === undefined ? [] : [body]);
    if (control.missing) return json(404, { code: "PGRST205", message: "Could not find the table 'public.account_documents'" });
    if (method === "GET") return json(200, rows.filter((row) => `eq.${row.owner_id}` === query.owner_id));
    if (method === "POST") {
      if (rows.some((row) => row.owner_id === body.owner_id && row.doc_key === body.doc_key)) return json(201, []);
      rows.push({ ...body });
      return json(201, [{ ...body }]);
    }
    const match = rows.find((row) => `eq.${row.owner_id}` === query.owner_id && `eq.${row.doc_key}` === query.doc_key && `eq.${row.edit_version}` === query.edit_version);
    if (!match) return json(200, []);
    Object.assign(match, body);
    return json(200, [{ ...match }]);
  };
  const documentCalls = () => log.filter((l) => l.table === "account_documents");
  return { rows, log, control, fetchImpl, documentCalls };
}

function mount(node: ReactNode): { root: Root; host: HTMLElement; unmount: () => void } {
  const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  environment.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  return { root, host, unmount: () => { act(() => root.unmount()); host.remove(); } };
}

let latestSync: SyncStatusApi;
let latestApp: ReturnType<typeof useAppState>;
let latestAuth: ReturnType<typeof useAuth>;
function Probe() {
  latestSync = useSyncStatus();
  latestApp = useAppState();
  latestAuth = useAuth();
  return null;
}

function tree(props: Partial<Parameters<typeof SyncProvider>[0]> = {}) {
  return createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(SyncProvider, { config: { url: BASE_URL, anonKey: ANON }, ...props }, createElement(Probe))));
}

function seedSession(userId: string, token: string): void {
  window.localStorage.setItem(
    AUTH_SESSION_KEY,
    JSON.stringify({ accessToken: token, refreshToken: "refresh-test", expiresAt: Date.now() + 3_600_000, user: { id: userId, email: "test@example.invalid" } }),
  );
}

async function waitFor(check: () => void): Promise<void> {
  const end = Date.now() + 5000;
  for (;;) {
    try {
      check();
      return;
    } catch (error) {
      if (Date.now() > end) throw error;
      await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 25))));
    }
  }
}

const PROFILE = { age: 34, sex: "female", heightCm: 168, weightKg: 62, activity: "moderate", goal: "cut", goalDeltaKg: -4.5 } as const;
const docRow = (server: ReturnType<typeof createDocsServer>, key: string) => server.rows.find((row) => row.doc_key === key);

describe("M2-D1 · signed in: sync starts by itself and backs the documents up", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  });

  for (const platform of ["web", "native iOS (Capacitor)"] as const) {
    it(`${platform}: a stored session on COLD START syncs with no toggle, no click and pushes goals + recipes`, async () => {
      if (platform !== "web") (window as unknown as { Capacitor?: unknown }).Capacitor = { getPlatform: () => "ios", Plugins: {} };
      const server = createDocsServer();
      seedSession(OWNER, `token-${OWNER}`);
      expect(saveProfile(PROFILE)).toBeNull();
      window.localStorage.setItem(
        "bloom:v1",
        JSON.stringify({ version: 1, diary: [], customFoods: [], customRecipes: [recipe("r1")], preferences: { diet: "vegetarian", exclusions: ["dairy"] }, demo: false, savedPortions: [] }),
      );
      const view = mount(tree({ fetchImpl: server.fetchImpl, enqueueDelayMs: 20, autoSync: false, documentsWatchMs: 0 }));
      expect(latestAuth.status).toBe("authenticated");
      await waitFor(() => expect(latestSync.roundTripConfirmed).toBe(true));

      // R5-D1LEGACY: goals, recipes and preferences nobody owns are GUEST data. The cold start sends none of them and asks.
      expect(latestSync.phase).toBe("idle");
      expect(docRow(server, "nutrition_profile")).toBeUndefined();
      expect(docRow(server, "custom_recipes")).toBeUndefined();
      expect(docRow(server, "diet_preferences")).toBeUndefined();
      expect(latestSync.adoption).toMatchObject({ recipes: 1, goals: true, preferences: true });
      // The person says Add: now they go up, with no toggle.
      await act(async () => {
        await latestSync.adoptGuestData();
      });
      await waitFor(() => expect(latestSync.adoption).toBeUndefined());
      expect(latestSync.pendingCount).toBe(0);
      expect(latestSync.documents).toBeUndefined(); // nothing needs attention
      expect(docRow(server, "nutrition_profile")?.body.value).toMatchObject({ age: 34, heightCm: 168, weightKg: 62, goal: "cut" });
      expect(docRow(server, "custom_recipes")?.body.value.map((r: { id: string }) => r.id)).toEqual(["r1"]);
      expect(docRow(server, "diet_preferences")?.body.value).toEqual({ diet: "vegetarian", exclusions: ["dairy"] });
      view.unmount();
    });
  }

  it("a fresh install signing in to an existing account gets its goals, recipes and preferences back", async () => {
    const server = createDocsServer();
    server.rows.push(
      { owner_id: OWNER, doc_key: "nutrition_profile", edit_version: 2, body: { v: 1, value: { age: 41, sex: "male", heightCm: 180, weightKg: 80, goal: "gain" } } },
      { owner_id: OWNER, doc_key: "custom_recipes", edit_version: 1, body: { v: 1, value: [recipe("from-account", "Account recipe")] } },
      { owner_id: OWNER, doc_key: "diet_preferences", edit_version: 1, body: { v: 1, value: { diet: "vegan", exclusions: ["eggs"] } } },
    );
    seedSession(OWNER, `token-${OWNER}`);
    const view = mount(tree({ fetchImpl: server.fetchImpl, enqueueDelayMs: 20, autoSync: false, documentsWatchMs: 0 }));
    await waitFor(() => expect(latestApp.state.customRecipes.map((r) => r.id)).toEqual(["from-account"]));
    expect(latestApp.state.preferences).toEqual({ diet: "vegan", exclusions: ["eggs"] });
    expect(loadProfile().profile).toMatchObject({ age: 41, sex: "male", heightCm: 180, weightKg: 80, goal: "gain" });
    // Nothing was pushed back: the account is the source here.
    expect(server.documentCalls().filter((l) => l.method !== "GET")).toHaveLength(0);
    view.unmount();
  });

  it("publishes a food reorder through the provider and restores it on a fresh device", async () => {
    const server = createDocsServer();
    const date = "2026-12-27";
    const ids = ["rice", "beef"];
    const diary = ids.map((id, i) => ({
      id, date, meal: "snacks", foodId: "usda-169704", name: id, grams: 100, addedAt: i + 1,
    }));
    function openDevice() {
      seedSession(OWNER, `token-${OWNER}`);
      window.localStorage.setItem("bloom:v1", JSON.stringify({ version: 1, diary }));
      return mount(tree({ fetchImpl: server.fetchImpl, enqueueDelayMs: 20, documentsWatchMs: 0 }));
    }
    const phone = openDevice();
    await waitFor(() => expect(latestSync.roundTripConfirmed).toBe(true));
    act(() => latestApp.dispatch({ type: "reorderFood", entryId: ids[0], date, meal: "snacks", ids, slot: 1 }));
    const orders = latestApp.state.foodOrders;
    expect(orders).toHaveLength(1);
    await waitFor(() => expect(docRow(server, "diary_food_order")?.body.value).toEqual(orders));
    phone.unmount();
    window.localStorage.clear();
    const laptop = openDevice();
    await waitFor(() => expect(latestApp.state.foodOrders).toEqual(orders));
    expect(JSON.parse(window.localStorage.getItem("bloom:v1")!).foodOrders).toEqual(orders);
    laptop.unmount();
  });

  it("recipes and the goals profile edited later are pushed on their own (no button)", async () => {
    const server = createDocsServer();
    seedSession(OWNER, `token-${OWNER}`);
    // autoSync on (as in the app): the goals profile has no change event, so the controller's watcher finds the edit.
    const view = mount(tree({ fetchImpl: server.fetchImpl, enqueueDelayMs: 20, documentsWatchMs: 30 }));
    await waitFor(() => expect(latestSync.roundTripConfirmed).toBe(true));
    expect(docRow(server, "custom_recipes")).toBeUndefined();

    act(() => latestApp.dispatch({ type: "saveCustomRecipe", recipe: recipe("new-1", "Fresh recipe") }));
    await waitFor(() => expect(docRow(server, "custom_recipes")?.body.value.map((r: { id: string }) => r.id)).toEqual(["new-1"]));

    act(() => {
      saveProfile({ ...PROFILE });
    });
    await waitFor(() => expect(docRow(server, "nutrition_profile")?.body.value).toMatchObject({ age: 34, goal: "cut" }));
    await waitFor(() => expect(latestSync.pendingCount).toBe(0));
    view.unmount();
  });

  it("the documents table not being applied yet never turns the diary sync into an error", async () => {
    const server = createDocsServer();
    server.control.missing = true;
    seedSession(OWNER, `token-${OWNER}`);
    expect(saveProfile(PROFILE)).toBeNull();
    const view = mount(tree({ fetchImpl: server.fetchImpl, enqueueDelayMs: 20, autoSync: false, documentsWatchMs: 0 }));
    await waitFor(() => expect(latestSync.roundTripConfirmed).toBe(true));
    expect(latestSync.phase).toBe("idle");
    expect(latestSync.error).toBeNull();
    expect(latestSync.pendingCount).toBe(0);
    expect(latestSync.documents).toEqual({ state: "unavailable", pending: 0 });
    expect(loadProfile().profile).toMatchObject({ age: 34 }); // still on the device
    view.unmount();
  });

  it("signing out removes the documents' sync baseline but keeps the goals on the device", async () => {
    const server = createDocsServer();
    seedSession(OWNER, `token-${OWNER}`);
    expect(saveProfile(PROFILE)).toBeNull();
    const view = mount(tree({ fetchImpl: server.fetchImpl, enqueueDelayMs: 20, autoSync: false, documentsWatchMs: 0 }));
    await waitFor(() => expect(latestSync.roundTripConfirmed).toBe(true));
    expect(window.localStorage.getItem(`mike:sync:docs:v1:${OWNER}`)).not.toBeNull();
    window.localStorage.removeItem(AUTH_SESSION_KEY);
    view.unmount();
    const guest = mount(tree({ fetchImpl: server.fetchImpl, autoSync: false }));
    expect(latestSync.phase).toBe("disabled");
    expect(loadProfile().profile).toMatchObject({ age: 34 });
    guest.unmount();
  });
});

describe("M2-D1 · guests: ZERO network", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchSpy = vi.fn(async () => {
      throw new Error("a guest must not touch the network");
    });
    vi.stubGlobal("fetch", fetchSpy);
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("goals, recipes and preferences saved as a guest make no request and write no sync key", async () => {
    const view = mount(tree({ documentsWatchMs: 20 }));
    expect(latestSync.phase).toBe("disabled");
    act(() => {
      saveProfile({ ...PROFILE });
      latestApp.dispatch({ type: "saveCustomRecipe", recipe: recipe("g1") });
      latestApp.dispatch({ type: "setPreferences", preferences: { diet: "vegan", exclusions: [] } });
    });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(130_000);
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key?.startsWith("mike:sync:")) keys.push(key);
    }
    expect(keys).toEqual([]);
    expect(window.localStorage.getItem(PROFILE_STORAGE_KEY)).not.toBeNull();
    view.unmount();
  });
});

/* ------------------------------------------------------------------ no opt-in anywhere */

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

describe("M2-D1 · there is no way to leave a signed-in account un-synced", () => {
  it("no sync toggle, flag or opt-in exists in src/", () => {
    const pattern = /syncEnabled|cloudSync|syncToggle|sync[-_ ]?enabled|SYNC_ENABLED|enableSync|setSyncEnabled|disableSync|VITE_SYNC|autoSyncEnabled/i;
    const offenders = sourceFiles(join(process.cwd(), "src")).filter((file) => pattern.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("the provider's props offer no on/off switch for a signed-in account", () => {
    const source = readFileSync(join(process.cwd(), "src/state/SyncContext.tsx"), "utf8");
    const props = /export interface SyncProviderProps \{([\s\S]*?)\n\}/.exec(source)?.[1] ?? "";
    expect(props).not.toMatch(/\b(enabled|disabled|optOut|optIn|paused)\b\??:/);
  });
});

/* ------------------------------------------------------------------ the account row's words */

describe("M2-D1 · the account row says only what is true", () => {
  const signedIn = (over: Partial<SyncViewState> = {}): SyncViewState => ({ ...DISABLED_VIEW, phase: "idle", roundTripConfirmed: true, lastSyncedAt: new Date(2026, 11, 3, 14, 41).getTime(), ...over });
  const now = new Date(2026, 11, 3, 15, 0).getTime();

  it("maps each state to a short, truthful phrase", () => {
    expect(describeSyncCompact(DISABLED_VIEW, now)).toBe("Not backed up");
    expect(describeSyncCompact(signedIn({ roundTripConfirmed: false, lastSyncedAt: null }), now)).toBe("First sync pending");
    expect(describeSyncCompact(signedIn(), now)).toMatch(/^Synced · 2:41\s?PM$/);
    expect(describeSyncCompact(signedIn({ phase: "syncing" }), now)).toBe("Syncing…");
    expect(describeSyncCompact(signedIn({ phase: "offline", pendingCount: 2 }), now)).toBe("Offline · changes saved here");
    expect(describeSyncCompact(signedIn({ phase: "error", error: { kind: "server", message: "x" } }), now)).toBe("Couldn't sync · trying again");
    expect(describeSyncCompact(signedIn({ phase: "error", retrying: { attempt: 2, of: 5 } }), now)).toBe("Couldn't sync · trying again (2 of 5)");
    expect(describeSyncCompact(signedIn({ phase: "error", stalled: true }), now)).toBe("Sync stopped. Reload the page to try again.");
    expect(describeSyncCompact(signedIn({ phase: "idle", blockedCount: 1 }), now)).not.toMatch(/Retry/);
    expect(describeSyncCompact(signedIn({ phase: "error", error: { kind: "signed-out", message: "x" } }), now)).toBe("Sign in again to sync");
  });

  it("never claims a backup before a round trip is confirmed", () => {
    expect(describeSyncCompact(signedIn({ roundTripConfirmed: false }), now)).not.toMatch(/^Synced/);
  });
});
