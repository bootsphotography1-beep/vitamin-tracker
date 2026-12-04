import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider, useAuth } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { SyncProvider } from "../src/state/SyncContext";
import { AUTH_SESSION_KEY } from "../src/lib/supabaseAuth";
import { LAST_SYNCED_KEY, ROW_OWNERS_KEY, ownerSyncKeys, shadowStorageKey } from "../src/lib/sync";

/* M2-D2-R2 · `signOut({ eraseLocal: true })` goes AuthContext → SyncContext: the sign-out that follows an account
 * deletion NEVER writes the inert last-synced snapshot (no timer, no race), and drops the row-owner registry and
 * every per-account baseline. A plain sign-out still keeps the snapshot (sync's signed-out journal depends on it). */

const OWNER = "11111111-1111-4111-8111-111111111111";
const BASE_URL = "https://sync-test.invalid";
const ANON = "anon-public-key-for-tests";

let latestAuth: ReturnType<typeof useAuth>;
function Probe() {
  latestAuth = useAuth();
  return null;
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function seedAccount(): void {
  window.localStorage.setItem(
    AUTH_SESSION_KEY,
    JSON.stringify({ accessToken: "access-test", refreshToken: "refresh-test", expiresAt: Date.now() + 3_600_000, user: { id: OWNER, email: "test@example.invalid" } }),
  );
  seedShadow();
}

function seedShadow(): void {  // The account's synced rows as sync last knew them, plus every per-account baseline key and the row-owner registry.
  window.localStorage.setItem(
    shadowStorageKey(OWNER),
    JSON.stringify({
      version: 1,
      entries: {
        e1: {
          localId: "e1", clientEntryId: "e1", foodId: "oats", date: "2026-12-03", refType: "catalogue", customFoodClientId: null,
          name: "Oats", qualifier: null, source: "usda", fdcId: null, grams: 60, meal: "breakfast",
          addedAt: "2026-12-03T08:00:00.000Z", updatedAt: "2026-12-03T08:00:00.000Z", editVersion: 1, deletedAt: null,
        },
      },
      customs: {}, byLocalId: {}, localOnly: {},
    }),
  );
  window.localStorage.setItem(`mike:sync:docs:v1:${OWNER}`, JSON.stringify({ version: 1, baselines: {} }));
  window.localStorage.setItem(ROW_OWNERS_KEY, JSON.stringify({ "entry:e1": OWNER }));
}

async function mountSignedIn(): Promise<void> {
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
            { config: { url: BASE_URL, anonKey: ANON }, autoSync: false, fetchImpl: async () => new Response("{}", { status: 503 }) },
            createElement(Probe),
          ),
        ),
      ),
    );
  });
  expect(latestAuth.status).toBe("authenticated");
  // Let the controller's start-up (bootstrap against the offline double) finish so the shadow is settled.
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 60))));
  seedShadow();
}

const syncKeys = () => {
  const keys: string[] = [];
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const key = window.localStorage.key(i);
    if (key?.startsWith("mike:sync:")) keys.push(key);
  }
  return keys;
};

beforeEach(() => {
  vi.stubEnv("VITE_SUPABASE_URL", BASE_URL);
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", ANON);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
  window.localStorage.clear();
  seedAccount();
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("sign-out with eraseLocal", () => {
  it("control: a plain sign-out keeps the inert last-synced snapshot and the row-owner registry", async () => {
    await mountSignedIn();
    await act(async () => {
      await latestAuth.signOut();
    });
    expect(latestAuth.status).toBe("guest");
    expect(window.localStorage.getItem(LAST_SYNCED_KEY)).not.toBeNull();
    expect(ownerSyncKeys(OWNER).some((key) => window.localStorage.getItem(key) !== null)).toBe(false);
  });

  it("signOut({ eraseLocal: true }) never writes the snapshot and leaves no sync state of the account", async () => {
    await mountSignedIn();
    const writes: string[] = [];
    const setItem = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      writes.push(key);
      return setItem.call(this, key, value);
    });
    await act(async () => {
      await latestAuth.signOut({ eraseLocal: true });
    });
    spy.mockRestore();
    expect(latestAuth.status).toBe("guest");
    expect(writes).not.toContain(LAST_SYNCED_KEY);
    expect(window.localStorage.getItem(LAST_SYNCED_KEY)).toBeNull();
    expect(window.localStorage.getItem(ROW_OWNERS_KEY)).toBeNull();
    expect(ownerSyncKeys(OWNER).filter((key) => window.localStorage.getItem(key) !== null)).toEqual([]);
    // Only the coordination lease (a short mutex, no data) and the guest marker may remain.
    expect(syncKeys().filter((key) => !key.includes(":lease:") && key !== "mike:sync:guest-marker:v1")).toEqual([]);
  });

  it("the erase request is used once: the next account's plain sign-out is retained as usual", async () => {
    await mountSignedIn();
    await act(async () => {
      await latestAuth.signOut({ eraseLocal: true });
    });
    expect(window.localStorage.getItem(LAST_SYNCED_KEY)).toBeNull();
    seedAccount();
    // A new session for the same owner (e.g. a later sign-in), then a plain sign-out.
    await act(async () => root!.unmount());
    host!.remove();
    root = null;
    await mountSignedIn();
    await act(async () => {
      await latestAuth.signOut();
    });
    expect(window.localStorage.getItem(LAST_SYNCED_KEY)).not.toBeNull();
  });
});
