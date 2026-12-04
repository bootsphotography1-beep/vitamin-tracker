import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DOC_OWNERS_KEY, SESSION_OWNER_KEY } from "../src/lib/sync";
import { hashValue } from "../src/lib/hash";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { SyncProvider, useSyncStatus, type SyncStatusApi } from "../src/state/SyncContext";
import { AUTH_SESSION_KEY } from "../src/lib/supabaseAuth";
import { saveProfile } from "../src/lib/nutrientReference";
import { useNutritionProfile } from "../src/components/reference/useNutritionProfile";

// A killed tab never runs its cleanup, and `controller.stop()` is where a graceful unmount would still claim the edit. The tests
// that model "the page is reloaded before the watcher" set `tabKilled` so that claim is skipped, exactly as in a dead tab.
const tabKilled = vi.hoisted(() => ({ on: false }));
vi.mock("../src/lib/sync/documents", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/lib/sync/documents")>();
  return {
    ...original,
    createDocumentsSync: (options: Parameters<typeof original.createDocumentsSync>[0]) => {
      const real = original.createDocumentsSync(options);
      return { ...real, claim: () => (tabKilled.on ? undefined : real.claim()) };
    },
  };
});

/* S-02-R5-S02 · finding 5 (D1-FINALCHECK 2a/2b): a goals edit made while an account is signed in is that account's AT THE
 * MOMENT OF THE WRITE, not at the next 2.5 s watcher tick. The writer (`useNutritionProfile`) announces it and the sync
 * provider claims it in the same tick. In-memory doubles, no network. The watcher is OFF here (documentsWatchMs 0), as it is
 * in the window the finding describes. Harness copied from sync-profile.test.tsx. */

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const BASE_URL = "https://sync-test.invalid";
const ANON = "anon-test-key";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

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
let latestProfile: ReturnType<typeof useNutritionProfile>;
function Probe() {
  latestSync = useSyncStatus();
  latestApp = useAppState();
  latestProfile = useNutritionProfile();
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


const docRow = (server: ReturnType<typeof createDocsServer>, owner: string, key: string) => server.rows.find((row) => row.owner_id === owner && row.doc_key === key);
const registry = () => JSON.parse(window.localStorage.getItem(DOC_OWNERS_KEY) ?? "{}") as { items?: Record<string, { o: string; h: string }> };

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** The tab dies: its React cleanup runs, but nothing it does on the way out (the stop-time claim) counts. */
function killTab(view: { unmount: () => void }): void {
  tabKilled.on = true;
  try {
    view.unmount();
  } finally {
    tabKilled.on = false;
  }
}

async function signedInSession(server: ReturnType<typeof createDocsServer>, userId: string) {
  seedSession(userId, `token-${userId}`);
  const view = mount(tree({ fetchImpl: server.fetchImpl, enqueueDelayMs: 20, autoSync: false, documentsWatchMs: 0 }));
  await waitFor(() => expect(latestSync.roundTripConfirmed).toBe(true));
  // R5-D1LEGACY: goals that were on the device before the account signed in are guest data until the person says Add.
  if (latestSync.adoption) {
    await act(async () => {
      await latestSync.adoptGuestData();
    });
  }
  return view;
}

describe("S-02-R5 · a goals edit is claimed for the signed-in account the moment it is written", () => {
  it("the registry says the edit is this account's right after update(), with no watcher tick", async () => {
    const server = createDocsServer();
    expect(saveProfile({ age: 41, sex: "female" })).toBeNull();
    const view = await signedInSession(server, A);
    expect(registry().items?.["nutrition_profile:age"]).toMatchObject({ o: A, h: hashValue(41) });
    act(() => void latestProfile.update({ age: 50, sex: "female" }));
    expect(registry().items?.["nutrition_profile:age"]).toMatchObject({ o: A, h: hashValue(50) }); // synchronous
    view.unmount();
  });

  it("B edits A's age and the page reloads before any watcher tick: A's account keeps its own age", async () => {
    const server = createDocsServer();
    expect(saveProfile({ firstName: "Ana", age: 41 })).toBeNull();
    const first = await signedInSession(server, A);
    expect(docRow(server, A, "nutrition_profile")?.body.value).toMatchObject({ firstName: "Ana", age: 41 });
    first.unmount(); // A's tab goes away signed in; B signs in on this device
    window.localStorage.removeItem(AUTH_SESSION_KEY);
    const second = await signedInSession(server, B);
    act(() => void latestProfile.update({ firstName: "Ana", age: 50 })); // B edits A's age …
    killTab(second); // … and the tab is reloaded at once, before the watcher could have claimed it
    const reloaded = await signedInSession(server, B);
    reloaded.unmount();
    window.localStorage.removeItem(AUTH_SESSION_KEY);
    const back = await signedInSession(server, A);
    expect(docRow(server, A, "nutrition_profile")?.body.value).toMatchObject({ firstName: "Ana", age: 41 });
    expect(docRow(server, B, "nutrition_profile")?.body.value).toMatchObject({ age: 50 }); // the edit went to B's own account only
    expect(docRow(server, B, "nutrition_profile")?.body.value).not.toHaveProperty("firstName");
    back.unmount();
  });

  it("B clears A's age and the page reloads at once: A's age is not removed from A's account", async () => {
    const server = createDocsServer();
    expect(saveProfile({ firstName: "Ana", age: 41 })).toBeNull();
    const first = await signedInSession(server, A);
    first.unmount();
    window.localStorage.removeItem(AUTH_SESSION_KEY);
    const second = await signedInSession(server, B);
    act(() => void latestProfile.update({ firstName: "Ana" }));
    killTab(second);
    const reloaded = await signedInSession(server, B);
    reloaded.unmount();
    window.localStorage.removeItem(AUTH_SESSION_KEY);
    const back = await signedInSession(server, A);
    expect(docRow(server, A, "nutrition_profile")?.body.value).toMatchObject({ firstName: "Ana", age: 41 });
    back.unmount();
  });

  it("reset() (clearing the whole profile) is announced the same way", async () => {
    const server = createDocsServer();
    expect(saveProfile({ age: 41 })).toBeNull();
    const view = await signedInSession(server, A);
    act(() => void latestProfile.reset());
    expect(registry().items?.["nutrition_profile:age"]).toBeUndefined();
    view.unmount();
  });

  it("a guest's goals edit makes no request and no sync key (the announcement reaches nobody)", async () => {
    const fetchSpy = vi.fn(async () => {
      throw new Error("a guest must not touch the network");
    });
    vi.stubGlobal("fetch", fetchSpy);
    const view = mount(tree({ autoSync: false, documentsWatchMs: 0 }));
    expect(latestSync.phase).toBe("disabled");
    act(() => void latestProfile.update({ age: 33 }));
    expect(fetchSpy).not.toHaveBeenCalled();
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key?.startsWith("mike:sync:")) keys.push(key);
    }
    expect(keys).toEqual([]);
    view.unmount();
  });

  // R6-SYNC contract change (was: "the device-session record is removed when the app is seen signed out, and never created for a
  // guest", asserting the record WAS written for a signed-in account): the record is retired; it is never written, and a copy an
  // older build left behind is removed.
  it("the retired device-session record is never written, and a copy an older build left behind is removed", async () => {
    window.localStorage.setItem(SESSION_OWNER_KEY, JSON.stringify({ version: 1, ownerId: B, at: Date.now() }));
    const server = createDocsServer();
    const view = await signedInSession(server, A);
    expect(window.localStorage.getItem(SESSION_OWNER_KEY)).toBeNull();
    view.unmount();
    window.localStorage.removeItem(AUTH_SESSION_KEY);
    const guest = mount(tree({ autoSync: false, documentsWatchMs: 0 }));
    expect(window.localStorage.getItem(SESSION_OWNER_KEY)).toBeNull();
    guest.unmount();
  });

});
