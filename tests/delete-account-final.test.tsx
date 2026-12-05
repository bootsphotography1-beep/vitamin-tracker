import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeleteAccountSheet, DELETE_CONFIRM_WORD } from "../src/components/DeleteAccountSheet";
import { AuthProvider, useAuth } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { SyncProvider, useSyncStatus, type SyncStatusApi } from "../src/state/SyncContext";
import { AUTH_SESSION_KEY } from "../src/lib/supabaseAuth";
import { STORAGE_KEY } from "../src/lib/storage";
import { GUEST_MARKER_KEY } from "../src/lib/sync/outbox";
import {
  DOC_COPIES_KEY,
  DOC_OWNERS_KEY,
  DOC_RETAINED_KEY,
  LAST_SYNCED_KEY,
  ROW_OWNERS_KEY,
  createMemoryStore,
  createRowOwners,
  docsStorageKey,
  ownerSyncKeys,
  retireOwnerSyncState,
  shadowStorageKey,
  type DocKey,
  type DocValues,
  type DocumentsLocal,
  type RestRequest,
} from "../src/lib/sync";
import { createAdoptingDocumentsSync as createDocumentsSync } from "./helpers/adoptingDocs";
import { handleRequest } from "../supabase/functions/delete-account/index";

/* M2-D2-FINALCHECK · independent tester (Claude Haiku 5.5) of D2 round 3 (commit 6ee7d11). Verification only: no fix here.
 * The delete sheet, AuthProvider and SyncProvider run for real; only the network is faked (every request is recorded with
 * its URL and body). Accounts are throwaway UUIDs. Open defects are `it.fails` with a FINDING comment.
 * Scenarios: (1) an unticked delete, then a second account signs in on the same device; (2) a ticked delete; (3) a
 * re-registered account with the same email and a NEW id; (4) the documents (recipes / goals) side at the core level;
 * (5) Apple revoke for an account with no Apple identity, at the edge-function handler. */

const A = "11111111-1111-4111-8111-111111111111"; // the account that is deleted
const B = "22222222-2222-4222-8222-222222222222"; // a second account on the same device
const C = "33333333-3333-4333-8333-333333333333"; // the same person, re-registered with the same email: a NEW id
const BASE_URL = "https://sync-test.invalid";
const ANON = "anon-public-key-for-tests";
const EMAIL = "person@example.invalid";
const T0 = Date.parse("2026-12-03T08:00:00.000Z");
const OATS = { id: "e1", date: "2026-12-03", foodId: "usda-173904", grams: 60, name: "Oats", meal: "breakfast", addedAt: T0 };
const LENTILS = { id: "e2", date: "2026-12-03", foodId: "usda-172421", grams: 90, name: "Lentils", meal: "lunch", addedAt: T0 + 1 };
/** Anything that identifies the deleted account's kept diary row, or the deleted account itself. */
const SOUP = { id: "r1", name: "A soup", servings: 1, createdAt: 1, ingredients: [{ foodId: "usda-173904", grams: 100, name: "Rolled oats, dry" }] };
const LEAK = new RegExp(`Oats|"e1"|${A}`);

interface Sent {
  method: string;
  url: string;
  body: string;
}

/* ------------------------------------------------------------------ the faked network (recorded) */

let sent: Sent[] = [];
let deleteCalls = 0;

type Stored = Record<string, unknown>;
/** The account server's tables: what the sync wrote is what it reads back (a minimal PostgREST double). */
let tables: Record<string, Stored[]> = {};
const JSON_HEADERS = { "content-type": "application/json" };

function restFake(url: URL, method: string, body: unknown): Response {
  const table = url.pathname.split("/").pop() ?? "";
  const list = (tables[table] ??= []);
  const filters = [...url.searchParams.entries()].filter(([, v]) => v.startsWith("eq.")).map(([k, v]) => [k, v.slice(3)] as const);
  const matches = (row: Stored) => filters.every(([k, v]) => String(row[k]) === v);
  if (method === "GET") return new Response(JSON.stringify(list.filter(matches).map((r) => ({ ...r }))), { status: 200, headers: JSON_HEADERS });
  if (method === "POST") {
    const onConflict = (url.searchParams.get("on_conflict") ?? "").split(",").filter(Boolean);
    const rows = (Array.isArray(body) ? body : [body]) as Stored[];
    const out: Stored[] = [];
    for (const row of rows) {
      const twin = onConflict.length ? list.find((r) => onConflict.every((k) => r[k] === row[k])) : undefined;
      if (twin) continue; // an upsert on an existing key is a no-op here
      const stored = { id: `id-${list.length + 1}-${table}`, ...row };
      list.push(stored);
      out.push({ ...stored });
    }
    return new Response(JSON.stringify(out), { status: 201, headers: JSON_HEADERS });
  }
  // PATCH
  for (const row of list.filter(matches)) Object.assign(row, body as Stored);
  return new Response("[]", { status: 200, headers: JSON_HEADERS });
}

async function fakeNetwork(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const method = (init?.method ?? "GET").toUpperCase();
  const body = typeof init?.body === "string" ? init.body : "";
  sent.push({ method, url, body });
  if (url.includes("/functions/v1/delete-account")) {
    deleteCalls += 1;
    return new Response(JSON.stringify({ ok: true, status: "deleted" }), { status: 200, headers: JSON_HEADERS });
  }
  if (url.includes("/rest/v1/")) return restFake(new URL(url), method, body ? JSON.parse(body) : undefined);
  return new Response("{}", { status: 503 });
}

/** Every request whose URL or body mentions the deleted account or its kept diary row. */
const leaks = () => sent.filter((r) => LEAK.test(r.url) || LEAK.test(r.body));
/** Requests made on behalf of `owner` (the owner_id they carry, or in the query). */
const requestsFor = (owner: string) => sent.filter((r) => r.method !== "GET" && (r.url.includes(owner) || r.body.includes(owner)));

/* ------------------------------------------------------------------ the real stack */

let host: HTMLDivElement | null = null;
let root: Root | null = null;
let latestAuth: ReturnType<typeof useAuth> | null = null;
let latestSync: SyncStatusApi | null = null;
const onClose = vi.fn();
const reload = vi.fn();

function Probe() {
  latestAuth = useAuth();
  latestSync = useSyncStatus();
  return null;
}

const flush = (ms = 60) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));

async function mountStack(child?: ReactNode): Promise<void> {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      createElement(
        AuthProvider,
        null,
        createElement(
          AppStateProvider,
          null,
          createElement(
            SyncProvider,
            { config: { url: BASE_URL, anonKey: ANON }, realtime: false, autoSyncOptions: TRIGGERS.options, now: () => Date.now() + skew, fetchImpl: fakeNetwork as typeof fetch },
            createElement(Probe),
            child,
          ),
        ),
      ),
    );
  });
  await flush();
}

async function unmountStack(): Promise<void> {
  if (root) await act(async () => root!.unmount());
  root = null;
  host?.remove();
  host = null;
}

/** The sheet inside the real stack, then the choices a person makes on it. */
const q = <T extends HTMLElement>(testId: string) => host!.querySelector<T>(`[data-testid="${testId}"]`);
async function click(testId: string) {
  await act(async () => {
    q(testId)?.click();
  });
}
async function type(value: string) {
  const input = q<HTMLInputElement>("delete-confirm-input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function deleteAccountWith(eraseDevice: boolean): Promise<void> {
  await flush();
  expect(q("delete-account-sheet")?.getAttribute("data-step")).toBe("confirm");
  if (!eraseDevice) await click("delete-erase-device"); // the box starts ticked
  await click("delete-continue");
  await type(DELETE_CONFIRM_WORD);
  await click("delete-submit");
  await flush();
  expect(q("delete-account-sheet")?.getAttribute("data-step")).toBe("done");
}

/* ------------------------------------------------------------------ device state */

function seedSession(userId: string): void {
  window.localStorage.setItem(
    AUTH_SESSION_KEY,
    JSON.stringify({ accessToken: "access-test", refreshToken: "refresh-test", expiresAt: Date.now() + 3_600_000, user: { id: userId, email: EMAIL } }),
  );
}

/** Account A as a signed-in device holds it: its diary row (stamped to A in the row-owner registry), its shadow, its
 *  documents registry, copies and the rest of its per-account sync state. */
function seedAccountA(): void {
  seedSession(A);
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, diary: [OATS], customFoods: [], customRecipes: [SOUP], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [] }));
  window.localStorage.setItem("mike:notes:v1", "[]");
  window.localStorage.setItem("unrelated:key", "keep");
  window.localStorage.setItem(
    shadowStorageKey(A),
    JSON.stringify({ version: 1, entries: { e1: { localId: "e1", clientEntryId: "e1", foodId: "oats", editVersion: 1, deletedAt: null } }, customs: {}, byLocalId: {}, localOnly: {} }),
  );
  for (const key of ownerSyncKeys(A)) if (!key.startsWith("mike:sync:outbox")) window.localStorage.setItem(key, "{}");
  window.localStorage.setItem(ROW_OWNERS_KEY, JSON.stringify({ version: 1, users: [A], rows: { "entry:e1": 0 } }));
  window.localStorage.setItem(DOC_OWNERS_KEY, JSON.stringify({ v: 1, items: { "custom_recipes:r1": { o: A, h: "abc" } } }));
  window.localStorage.setItem(DOC_COPIES_KEY, JSON.stringify({ v: 1, copies: { "custom_recipes:r1": { o: A, v: { id: "r1", name: "A soup" } } }, shelf: {} }));
  window.localStorage.setItem(DOC_RETAINED_KEY, JSON.stringify({ v: 1, ownerId: A, savedAt: T0, baselines: { "custom_recipes:r1": "abc" } }));
  window.localStorage.setItem(docsStorageKey(A), JSON.stringify({ v: 1, baselines: {} }));
  window.localStorage.setItem(LAST_SYNCED_KEY, JSON.stringify({ version: 1, ownerId: A, savedAt: T0, shadow: { version: 1, entries: {}, customs: {}, byLocalId: {}, localOnly: {} }, pending: { entries: [], customs: [] } }));
}

const mikeSyncKeys = (): string[] => {
  const keys: string[] = [];
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const key = window.localStorage.key(i);
    if (key?.startsWith("mike:sync:")) keys.push(key);
  }
  return keys;
};
const diaryText = () => window.localStorage.getItem(STORAGE_KEY) ?? "";

/** Second account (or a re-registration) signs in on the same device, and the device's sync runs once, as a real session would. */
async function signInAndSync(userId: string, guestRows = [LENTILS], { unclaimDiary = false } = {}): Promise<void> {
  if (unclaimDiary) window.localStorage.removeItem(GUEST_MARKER_KEY); // the first-sign-in union is open again (control only)
  // The diary as it stands on the device, plus whatever the new person added as a guest (unstamped rows).
  const current = JSON.parse(diaryText() || "{}") as { diary?: unknown[] };
  const diary = [...(current.diary ?? []), ...guestRows.filter((row) => !(current.diary ?? []).some((d) => (d as { id: string }).id === row.id))];
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...current, version: 1, diary, customFoods: [], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [] }));
  seedSession(userId);
  await mountStack();
  // Two runs: the first writes the day and the migration, the second the entries that wait behind them.
  await runSync();
  await runSync();
}

/** The sync runs by itself (there is no "Sync now"); a connectivity event is the trigger a test can fire without waiting for a timer. */
/** The sync starts itself (there is no "Sync now"); a test fires the same connectivity trigger through its own event target, so no
 *  real focus, visibility or timer can start a run behind the test's back. */
const TRIGGERS = (() => {
  const handlers = new Map<string, Set<() => void>>();
  const target = {
    addEventListener: (name: string, handler: () => void) => void (handlers.get(name) ?? handlers.set(name, new Set()).get(name)!).add(handler),
    removeEventListener: (name: string, handler: () => void) => void handlers.get(name)?.delete(handler),
  };
  return {
    options: {
      win: target as never,
      doc: { ...target, visibilityState: "visible" } as never,
      setIntervalFn: () => 0,
      clearIntervalFn: () => undefined,
    },
    fire: (name: string) => [...(handlers.get(name) ?? [])].forEach((handler) => handler()),
    reset: () => handlers.clear(),
  };
})();
let skew = 0; // the sync clock runs ahead of the real one, so a change waiting out its retry delay is due again at once
async function runSync(): Promise<void> {
  skew += 60_000;
  await act(async () => {
    TRIGGERS.fire("online");
  });
  await flush(120);
}

/** The person answers Add to "Add this iPhone's diary to your account?" (R5-D1LEGACY). Nothing of the guest data is sent before this. */
async function answerAdd(): Promise<void> {
  await act(async () => void (await latestSync!.adoptGuestData()));
  await flush(120);
  await runSync();
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(fakeNetwork));
  vi.stubEnv("VITE_SUPABASE_URL", BASE_URL);
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", ANON);
  window.localStorage.clear();
  TRIGGERS.reset();
  window.sessionStorage.clear(); // the outbox's fallback copy: a change that was not yet sent must not reach the next test
  sent = [];
  tables = {};
  deleteCalls = 0;
  onClose.mockReset();
  reload.mockReset();
  latestAuth = null;
  latestSync = null;
});

afterEach(async () => {
  await unmountStack();
  document.querySelectorAll("button").forEach((b) => b.remove());
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

/* ------------------------------------------------------------------ 1 · unticked delete, then a second account */

describe("FINALCHECK · an unticked delete keeps the diary, and the next account never sees it", () => {
  it("the kept diary row is still on the device and stamped to the deleted account (not a guest row)", async () => {
    seedAccountA();
    await mountStack(createElement(DeleteAccountSheet, { onClose, onExport: () => {}, reload }));
    await deleteAccountWith(false);
    await unmountStack();
    expect(deleteCalls).toBe(1);
    expect(diaryText()).toContain("Oats");
    expect(window.localStorage.getItem(AUTH_SESSION_KEY)).toBeNull();
    // Stamped to A, never null: a row with no owner would be a guest row, adopted by the next account's sign-in.
    expect(createRowOwners(window.localStorage).ownerOf("entry:e1")).toBe(A);
    // A's engine state is gone; only the ownership registries and the device-level data remain.
    for (const key of [LAST_SYNCED_KEY, DOC_RETAINED_KEY, ...ownerSyncKeys(A)]) expect(window.localStorage.getItem(key), key).toBeNull();
    expect(window.localStorage.getItem(DOC_OWNERS_KEY)).toContain(A);
    expect(window.localStorage.getItem(DOC_COPIES_KEY)).toContain("A soup");
  });

  it("a second account signs in: zero requests carry the kept row, its id or the deleted account id; its own guest row waits for its Add", async () => {
    seedAccountA();
    await mountStack(createElement(DeleteAccountSheet, { onClose, onExport: () => {}, reload }));
    await deleteAccountWith(false);
    await unmountStack();
    sent = [];

    await signInAndSync(B);

    expect(leaks(), JSON.stringify(leaks(), null, 2)).toEqual([]);
    // The sync really ran for B (not a no-op): it read B's account.
    expect(sent.some((r) => r.url.includes(B)), JSON.stringify(sent.map((r) => [r.method, r.url]))).toBe(true);
    // Kept data is still visible on the device after B's sync.
    expect(diaryText()).toContain("Oats");
    expect(createRowOwners(window.localStorage).ownerOf("entry:e1")).toBe(A);
  });

  it("CONTROL: with the device's guest claim re-opened, B's own unowned row is GUEST data: not pushed until B adds it, then it IS pushed and A's kept row still is not (the per-row stamp alone protects it)", async () => {
    seedAccountA();
    await mountStack(createElement(DeleteAccountSheet, { onClose, onExport: () => {}, reload }));
    await deleteAccountWith(false);
    await unmountStack();
    sent = [];

    await signInAndSync(B, [LENTILS], { unclaimDiary: true });

    // No Add yet: B's unowned row is asked about, not sent. A's kept row is not even offered (it is stamped to A).
    expect(leaks(), JSON.stringify(leaks(), null, 2)).toEqual([]);
    expect(requestsFor(B).some((r) => r.method !== "GET" && r.body.includes("Lentils"))).toBe(false);
    expect(latestSync!.adoption).toMatchObject({ entries: 1 });
    await answerAdd();
    expect(leaks(), JSON.stringify(leaks(), null, 2)).toEqual([]);
    expect(requestsFor(B).some((r) => r.method !== "GET" && r.body.includes("Lentils")), JSON.stringify(sent.map((r) => [r.method, r.url]))).toBe(true);
  });

  it("the deleted account's rows are never pushed by a sync that is run twice, nor pulled back as B's", async () => {
    seedAccountA();
    await mountStack(createElement(DeleteAccountSheet, { onClose, onExport: () => {}, reload }));
    await deleteAccountWith(false);
    await unmountStack();
    sent = [];

    await signInAndSync(B);
    await signInAndSync(B, []);

    expect(leaks(), JSON.stringify(leaks(), null, 2)).toEqual([]);
    expect(requestsFor(A)).toEqual([]);
    expect(diaryText()).toContain("Oats");
  });
});

/* ------------------------------------------------------------------ 2 · ticked delete: nothing of the account remains */

describe("FINALCHECK · the leak check can fail (negative control)", () => {
  it("if the row-owner registry were dropped (the pre-R3 behaviour), A's kept row DOES reach the next account: the check above would catch it", async () => {
    seedAccountA();
    await mountStack(createElement(DeleteAccountSheet, { onClose, onExport: () => {}, reload }));
    await deleteAccountWith(false);
    await unmountStack();
    sent = [];
    window.localStorage.removeItem(ROW_OWNERS_KEY); // simulate the old behaviour: the stamp is gone, the row is unowned
    await signInAndSync(B, [], { unclaimDiary: true });
    expect(leaks()).toEqual([]); // unowned = guest: not sent without an Add, even with the stamp gone
    await answerAdd(); // ... but B saying Add DOES take it: the check above can fail
    expect(leaks().length).toBeGreaterThan(0);
  });
});

describe("FINALCHECK · a ticked delete leaves no sync key and no diary or document data", () => {
  it("no mike:sync:* key, no diary row, no recipe, no registry of the deleted account remain", async () => {
    seedAccountA();
    await mountStack(createElement(DeleteAccountSheet, { onClose, onExport: () => {}, reload }));
    await deleteAccountWith(true);
    await unmountStack();
    expect(mikeSyncKeys()).toEqual([]);
    expect(diaryText()).not.toContain("Oats");
    expect(window.localStorage.getItem("mike:notes:v1")).toBeNull();
    const everything = JSON.stringify(Object.fromEntries(Object.keys(window.localStorage).map((k) => [k, window.localStorage.getItem(k)])));
    expect(everything).not.toMatch(/A soup|Oats|11111111-1111-4111-8111-111111111111/);
    expect(window.localStorage.getItem("unrelated:key")).toBe("keep");
  });

  it("the ticked delete is followed by a reload, and a second account starts from an empty device", async () => {
    seedAccountA();
    await mountStack(createElement(DeleteAccountSheet, { onClose, onExport: () => {}, reload }));
    await deleteAccountWith(true);
    await click("delete-finish");
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
    await unmountStack();
    sent = [];
    await signInAndSync(B, []);
    expect(leaks()).toEqual([]);
    expect(diaryText()).not.toContain("Oats");
  });
});

/* ------------------------------------------------------------------ 3 · the same person, re-registered with a NEW id */

describe("FINALCHECK · a re-registered account (same email, new id) does not adopt the kept items", () => {
  it("the new id's sign-in sends none of A's kept rows and does not take over A's stamp", async () => {
    seedAccountA();
    await mountStack(createElement(DeleteAccountSheet, { onClose, onExport: () => {}, reload }));
    await deleteAccountWith(false);
    await unmountStack();
    sent = [];

    await signInAndSync(C, [LENTILS], { unclaimDiary: true });
    await answerAdd();

    expect(leaks(), JSON.stringify(leaks(), null, 2)).toEqual([]);
    expect(requestsFor(C).some((r) => r.method !== "GET" && r.body.includes("Lentils"))).toBe(true);
    expect(createRowOwners(window.localStorage).ownerOf("entry:e1")).toBe(A);
    expect(window.localStorage.getItem(DOC_OWNERS_KEY)).toContain(A);
    expect(requestsFor(A)).toEqual([]);
  });
});

/* ------------------------------------------------------------------ 4 · documents (recipes / goals), core level */

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function docsBackend() {
  const rows: Row[] = [];
  const calls: Array<{ owner: string | null; method: string; body: string }> = [];
  const rest: RestRequest = async (method, _table, query, body) => {
    const owner = query.get("owner_id")?.replace(/^eq\./, "") ?? ((body as Row | undefined)?.owner_id ?? null);
    calls.push({ owner, method, body: JSON.stringify(body ?? null) });
    if (method === "GET") return rows.filter((r) => r.owner_id === owner).map((r) => ({ ...r }));
    if (method === "POST") {
      if (rows.some((r) => r.owner_id === body.owner_id && r.doc_key === body.doc_key)) return [];
      rows.push({ ...body });
      return [{ ...body }];
    }
    const match = rows.find((r) => `eq.${r.owner_id}` === query.get("owner_id") && `eq.${r.doc_key}` === query.get("doc_key"));
    if (!match) return [];
    Object.assign(match, body);
    return [{ ...match }];
  };
  const accountText = (owner: string) => JSON.stringify(rows.filter((r) => r.owner_id === owner).map((r) => r.body));
  return { rows, calls, rest, accountText };
}

function device(initial: Partial<DocValues> = {}) {
  const values: DocValues = { nutrition_profile: {}, diet_preferences: { diet: "none", exclusions: [] }, custom_recipes: [], saved_portions: [], ...initial };
  const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  const local: DocumentsLocal = { read: () => copy(values), write: (key: DocKey, value: unknown) => void (values[key] = copy(value) as never) };
  return { values, local, store: createMemoryStore() };
}

const recipe = (id: string, name: string) => ({ id, name, servings: 1, createdAt: 1, ingredients: [] });

describe("FINALCHECK · kept recipes after an unticked delete are never pushed by the next account", () => {
  it("A's recipe stays on the device stamped to A; B's sync sends none of it and pushes only B's own recipe", async () => {
    const srv = docsBackend();
    const dev = device({ custom_recipes: [recipe("r1", "A soup")] as never });
    const syncFor = (owner: string) => createDocumentsSync({ ownerId: owner, rest: srv.rest, local: dev.local, store: dev.store, now: () => T0 });
    await syncFor(A).sync();
    expect(srv.accountText(A)).toContain("A soup");
    srv.calls.length = 0; // only what the next account does is examined below

    // A deletes its account on the server; this device keeps its data (unticked): the sheet retires A's sync state.
    srv.rows.splice(0, srv.rows.length, ...srv.rows.filter((r) => r.owner_id !== A));
    retireOwnerSyncState(A, [dev.store]);
    expect(dev.store.getItem(DOC_OWNERS_KEY)).toContain(A);
    expect(dev.store.getItem(DOC_COPIES_KEY)).toContain("A soup");

    // B signs in on the same device and adds its own recipe.
    dev.values.custom_recipes = [recipe("r1", "A soup"), recipe("r2", "B dal")] as never;
    const b = syncFor(B);
    b.hasLocalChange();
    await b.sync();

    expect(JSON.stringify(srv.calls)).not.toMatch(/A soup|"r1"/);
    expect(srv.calls.filter((c) => c.owner === A && c.method !== "GET")).toEqual([]);
    expect(srv.accountText(B)).toContain("B dal");
    expect(srv.accountText(B)).not.toMatch(/A soup/);
    expect((dev.values.custom_recipes as Array<{ name: string }>).map((r) => r.name)).toContain("A soup");
  });
});

/* ------------------------------------------------------------------ 5 · Apple revoke, no Apple identity (edge function) */

const SUPABASE = "https://project.example.supabase.co";
const USER = "44444444-4444-4444-8444-444444444444";
const TOKEN = "header.payload.signature";
const APPLE_CODE = "final-single-use-apple-code-VALUE";

/** GoTrue for a live user with NO identities (an email account), or a token whose user is already gone. */
function edgeFetch(options: { identities?: unknown[]; gone?: boolean }) {
  const calls: Array<{ url: string; method: string }> = [];
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ url, method });
    if (url.startsWith("https://appleid.apple.com")) return new Response("{}", { status: 200 });
    const path = new URL(url).pathname;
    if (path === "/auth/v1/user") {
      if (options.gone) return new Response(JSON.stringify({ error_code: "user_not_found", msg: "User not found" }), { status: 403 });
      return new Response(JSON.stringify({ id: USER, email: EMAIL, identities: options.identities ?? [] }), { status: 200 });
    }
    if (path === "/rest/v1/account_deletion_jobs" && method === "GET") return new Response("[]", { status: 200 });
    return new Response(null, { status: 200 });
  };
  return { calls, fetchImpl };
}

async function deleteRequest(fetchImpl: typeof fetch, body: unknown = { apple_authorization_code: APPLE_CODE }) {
  const request = new Request(`${SUPABASE}/functions/v1/delete-account`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const res = await handleRequest(request, {
    env: { SUPABASE_URL: SUPABASE, SUPABASE_ANON_KEY: "anon-public-key", SUPABASE_SERVICE_ROLE_KEY: "service-role-secret-value" },
    fetch: fetchImpl,
    log: () => {},
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe("FINALCHECK · Apple revoke with no Apple identity fails closed", () => {
  it("a live account with no identities: deleted, apple_reason no_apple_identity, and Apple is never called with the code", async () => {
    const edge = edgeFetch({ identities: [] });
    const { status, body } = await deleteRequest(edge.fetchImpl);
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, status: "deleted", apple_revoked: false, apple_reason: "no_apple_identity" });
    expect(edge.calls.filter((c) => c.url.startsWith("https://appleid.apple.com"))).toEqual([]);
    expect(JSON.stringify(body)).not.toContain(APPLE_CODE);
  });

  it("a live account WITH an Apple identity and no code: Apple is not called (no_code), the deletion still succeeds", async () => {
    const edge = edgeFetch({ identities: [{ provider: "apple", id: "001234.abc.0901", identity_data: { sub: "001234.abc.0901" } }] });
    const { body } = await deleteRequest(edge.fetchImpl, {});
    expect(body).toMatchObject({ ok: true, status: "deleted", apple_revoked: false, apple_reason: "no_code" });
    expect(edge.calls.filter((c) => c.url.startsWith("https://appleid.apple.com"))).toEqual([]);
  });

  // FINDING (low) · a retry after the account was already deleted (GoTrue answers 403 user_not_found) reads no identities, so
  // `appleSubjects` stays empty and a fresh Apple code is ignored with reason `no_apple_identity`. That tells the person
  // "this account isn't linked to Apple" for an account whose identities could not be read at all. Expected: the reason
  // does not claim there is no identity (it is unknown here), and the code is not silently discarded for that reason.
  // Actual: `no_apple_identity`, Apple never called, so an Apple grant from the first attempt is not revoked by a retry.
  it("FINDING (low) · a retry after the account is already deleted does not misreport 'no Apple identity' for an unreadable account", async () => {
    const edge = edgeFetch({ gone: true });
    const { status, body } = await deleteRequest(edge.fetchImpl);
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, status: "already_deleted" });
    expect(body.apple_reason).not.toBe("no_apple_identity");
  });
});
