import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import {
  AUTH_SESSION_KEY,
  AuthRefreshOfflineError,
  REFRESH_LEAD_MS,
  SESSION_EXPIRED_MESSAGE,
  createSessionRefresher,
  readRefreshableSession,
  readStoredSession,
  type AuthSession,
  type RefreshLock,
} from "../src/lib/supabaseAuth";
import { createSyncClient } from "../src/lib/sync";
import { AuthProvider, useAuth } from "../src/state/AuthContext";
import { storedSessionCredentials } from "../src/state/SyncContext";

/* S-02b · client-side access-token refresh. Everything is mocked: a fake GoTrue that rotates
 * single-use refresh tokens (reusing an old one is a 400, exactly the failure two tabs racing
 * would cause), a fake PostgREST that rejects an expired JWT, fake timers. No network, no accounts. */

const URL_BASE = "https://auth-test.invalid";
const OWNER = "11111111-1111-4111-8111-111111111111";
const ANON = "anon-test-key";
const HOUR = 3_600_000;
const T0 = Date.parse("2026-12-03T10:00:00.000Z");

interface AuthServer {
  fetch: typeof fetch;
  refreshCalls: number;
  /** Bodies seen on /token, as sent (refresh tokens only ever appear here, never in assertions' text). */
  rotations: string[];
  mode: "ok" | "revoked" | "unauthorized" | "network" | "server-error";
  /** Access tokens the REST double treats as expired. */
  expiredAccess: Set<string>;
  restCalls: string[];
}

function createAuthServer(initialRefresh = "refresh-1"): AuthServer {
  let generation = 1;
  let validRefresh = initialRefresh;
  const server: AuthServer = {
    refreshCalls: 0,
    rotations: [],
    mode: "ok",
    expiredAccess: new Set(),
    restCalls: [],
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (url.includes("/auth/v1/token?grant_type=refresh_token")) {
        server.refreshCalls += 1;
        expect(init?.method).toBe("POST");
        expect(headers.apikey).toBe(ANON);
        expect(headers.Authorization).toBeUndefined();
        await Promise.resolve();
        if (server.mode === "network") throw new TypeError("Failed to fetch");
        if (server.mode === "server-error") return json(503, { message: "unavailable" });
        if (server.mode === "unauthorized") return json(401, { message: "invalid" });
        const sent = (JSON.parse(String(init?.body)) as { refresh_token?: string }).refresh_token ?? "";
        server.rotations.push(sent);
        if (server.mode === "revoked" || sent !== validRefresh) {
          return json(400, { error: "invalid_grant", error_description: "Invalid Refresh Token: Already Used" });
        }
        generation += 1;
        validRefresh = `refresh-${generation}`;
        return json(200, {
          access_token: `access-${generation}`,
          refresh_token: validRefresh,
          expires_in: 3600,
          token_type: "bearer",
          user: { id: OWNER, email: "pat@test.invalid" },
        });
      }
      if (url.includes("/auth/v1/user")) return json(200, { id: OWNER, email: "pat@test.invalid" });
      if (url.includes("/rest/v1/")) {
        const bearer = (headers.Authorization ?? "").replace("Bearer ", "");
        server.restCalls.push(bearer);
        if (server.expiredAccess.has(bearer)) return json(401, { message: "JWT expired", code: "PGRST301" });
        return json(200, []);
      }
      return json(404, {});
    }) as typeof fetch,
  };
  return server;
}

function json(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) } as Response;
}

function seedSession(over: Partial<AuthSession> = {}): AuthSession {
  const session: AuthSession = {
    accessToken: "access-1",
    refreshToken: "refresh-1",
    expiresAt: Date.now() + 30 * 60_000,
    user: { id: OWNER, email: "pat@test.invalid" },
    ...over,
  };
  localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
  return session;
}

/** An in-memory stand-in for Web Locks: one holder at a time, FIFO. */
function memoryMutex(): RefreshLock {
  let tail: Promise<unknown> = Promise.resolve();
  return (work) => {
    const run = tail.then(work, work);
    tail = run.catch(() => undefined);
    return run as Promise<never>;
  };
}

const stored = () => readRefreshableSession();

beforeEach(() => {
  localStorage.clear();
  vi.stubEnv("VITE_SUPABASE_URL", URL_BASE);
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", ANON);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("refresh request + persistence", () => {
  it("POSTs grant_type=refresh_token with the stored refresh token and the anon key, then persists the rotated session", async () => {
    const server = createAuthServer();
    const before = seedSession({ expiresAt: Date.now() + 10_000 }); // inside the 60 s lead
    const refresher = createSessionRefresher({ fetchImpl: server.fetch, lock: memoryMutex() });
    const result = await refresher.refresh();
    expect(result).toMatchObject({ status: "ok", changed: true });
    expect(server.rotations).toEqual([before.refreshToken]);
    expect(stored()).toMatchObject({ accessToken: "access-2", refreshToken: "refresh-2", user: { id: OWNER } });
    expect(stored()!.expiresAt).toBeGreaterThan(Date.now() + 3_500_000);
    // a plain readStoredSession sees it too (the same place sessions live today)
    expect(readStoredSession()?.accessToken).toBe("access-2");
  });

  it("does not hit the network for a fresh token, a guest, or an on-device account", async () => {
    const server = createAuthServer();
    const refresher = createSessionRefresher({ fetchImpl: server.fetch, lock: memoryMutex() });
    expect(await refresher.refresh()).toEqual({ status: "none" }); // guest
    seedSession();
    expect(await refresher.refresh()).toMatchObject({ status: "ok", changed: false });
    seedSession({ accessToken: "local-acct-1", refreshToken: "local-refresh-acct-1", expiresAt: Date.now() - 1000, user: { id: "acct-1", email: "a@b.co" } });
    expect(await refresher.refresh()).toEqual({ status: "none" });
    expect(await refresher.getAccessCredentials()).toBeNull(); // expired on-device session never reaches sync
    expect(server.refreshCalls).toBe(0);
  });

  it("keeps an expired hosted session on disk for refresh (readStoredSession reads null but deletes nothing)", () => {
    seedSession({ expiresAt: Date.now() - 5000 });
    expect(readStoredSession()).toBeNull();
    expect(localStorage.getItem(AUTH_SESSION_KEY)).not.toBeNull();
    expect(readRefreshableSession()?.refreshToken).toBe("refresh-1");
  });
});

describe("proactive refresh (fake timers)", () => {
  it("refreshes REFRESH_LEAD_MS before expiry, adopts the new session and schedules the next one", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const server = createAuthServer();
    seedSession({ expiresAt: T0 + 10 * 60_000 });
    const refresher = createSessionRefresher({ fetchImpl: server.fetch, lock: memoryMutex() });
    const onSession = vi.fn();
    const onSignedOut = vi.fn();
    const stop = refresher.keepSessionFresh({ onSession, onSignedOut });

    await vi.advanceTimersByTimeAsync(10 * 60_000 - REFRESH_LEAD_MS - 1000);
    expect(server.refreshCalls).toBe(0);
    await vi.advanceTimersByTimeAsync(1500);
    expect(server.refreshCalls).toBe(1);
    expect(onSession).toHaveBeenCalledTimes(1);
    expect(onSession.mock.calls[0][0]).toMatchObject({ accessToken: "access-2" });
    expect(stored()?.accessToken).toBe("access-2");

    // the next renewal is scheduled off the NEW expiry (~1 h later, minus the lead)
    await vi.advanceTimersByTimeAsync(HOUR - REFRESH_LEAD_MS - 5000);
    expect(server.refreshCalls).toBe(1);
    await vi.advanceTimersByTimeAsync(6000);
    expect(server.refreshCalls).toBe(2);
    expect(stored()?.accessToken).toBe("access-3");
    expect(onSignedOut).not.toHaveBeenCalled();
    stop();
    await vi.advanceTimersByTimeAsync(2 * HOUR);
    expect(server.refreshCalls).toBe(2); // stopped
  });

  it("refreshes straight away when the stored token is already inside the lead (e.g. after a reload / wake)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const server = createAuthServer();
    seedSession({ expiresAt: T0 - 5000 }); // already expired
    const refresher = createSessionRefresher({ fetchImpl: server.fetch, lock: memoryMutex() });
    const onSession = vi.fn();
    const stop = refresher.keepSessionFresh({ onSession, onSignedOut: vi.fn() });
    await vi.advanceTimersByTimeAsync(1);
    expect(server.refreshCalls).toBe(1);
    expect(onSession).toHaveBeenCalledTimes(1);
    stop();
  });
});

describe("single-flight and cross-tab", () => {
  it("concurrent callers in one tab share ONE network refresh", async () => {
    const server = createAuthServer();
    seedSession({ expiresAt: Date.now() - 1000 });
    const refresher = createSessionRefresher({ fetchImpl: server.fetch, lock: memoryMutex() });
    const all = await Promise.all(Array.from({ length: 6 }, () => refresher.getAccessCredentials()));
    expect(server.refreshCalls).toBe(1);
    expect(new Set(all.map((c) => c?.accessToken))).toEqual(new Set(["access-2"]));
  });

  it("two tabs (separate refreshers, one storage): one network refresh, both end on the new session", async () => {
    const server = createAuthServer();
    seedSession({ expiresAt: Date.now() + 5000 });
    const lock = memoryMutex();
    const tabA = createSessionRefresher({ fetchImpl: server.fetch, lock });
    const tabB = createSessionRefresher({ fetchImpl: server.fetch, lock });
    const [a, b] = await Promise.all([tabA.getAccessCredentials(), tabB.getAccessCredentials()]);
    expect(server.refreshCalls).toBe(1); // the loser adopted the stored session instead of re-spending the token
    expect(a?.accessToken).toBe("access-2");
    expect(b?.accessToken).toBe("access-2");
    expect(stored()?.refreshToken).toBe("refresh-2");
  });

  it("the localStorage lease (no Web Locks) gives the same result for two tabs", async () => {
    const server = createAuthServer();
    seedSession({ expiresAt: Date.now() + 5000 });
    const tabA = createSessionRefresher({ fetchImpl: server.fetch });
    const tabB = createSessionRefresher({ fetchImpl: server.fetch });
    const [a, b] = await Promise.all([tabA.getAccessCredentials(), tabB.getAccessCredentials()]);
    expect(server.refreshCalls).toBe(1);
    expect(a?.accessToken).toBe("access-2");
    expect(b?.accessToken).toBe("access-2");
    expect(localStorage.getItem("mike:auth-refresh-lease:v1")).toBeNull(); // released
  });

  it("another tab's rotation reaches this tab through the storage event; its sign-out too", async () => {
    const server = createAuthServer();
    seedSession();
    const tabB = createSessionRefresher({ fetchImpl: server.fetch, lock: memoryMutex() });
    const onSession = vi.fn();
    const onSignedOut = vi.fn();
    const stop = tabB.keepSessionFresh({ onSession, onSignedOut });
    const rotated: AuthSession = { accessToken: "access-9", refreshToken: "refresh-9", expiresAt: Date.now() + HOUR, user: { id: OWNER, email: "pat@test.invalid" } };
    localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(rotated));
    window.dispatchEvent(new StorageEvent("storage", { key: AUTH_SESSION_KEY, newValue: JSON.stringify(rotated) }));
    expect(onSession).toHaveBeenCalledWith(expect.objectContaining({ accessToken: "access-9" }));
    localStorage.removeItem(AUTH_SESSION_KEY);
    window.dispatchEvent(new StorageEvent("storage", { key: AUTH_SESSION_KEY, newValue: null }));
    expect(onSignedOut).toHaveBeenCalledWith("");
    expect(server.refreshCalls).toBe(0);
    stop();
  });
});

describe("sync credentials: 401 JWT expired → refresh → retry", () => {
  it("a fresh-looking token the server rejects is renewed once and the request succeeds", async () => {
    const server = createAuthServer();
    seedSession(); // 30 min left by the clock, but the server says it is expired
    server.expiredAccess.add("access-1");
    const refresher = createSessionRefresher({ fetchImpl: server.fetch, lock: memoryMutex() });
    const client = createSyncClient({
      baseUrl: URL_BASE,
      anonKey: ANON,
      ownerId: OWNER,
      getCredentials: refresher.getAccessCredentials,
      fetchImpl: server.fetch,
    });
    await expect(client.getDay("2026-12-01")).resolves.toBeNull();
    expect(server.restCalls).toEqual(["access-1", "access-2"]);
    expect(server.refreshCalls).toBe(1);
    expect(stored()?.accessToken).toBe("access-2");
  });

  it("if another tab already rotated, the forced renewal adopts that session without a network refresh", async () => {
    const server = createAuthServer();
    seedSession();
    server.expiredAccess.add("access-1");
    const refresher = createSessionRefresher({ fetchImpl: server.fetch, lock: memoryMutex() });
    // this tab hands out access-1 …
    expect((await refresher.getAccessCredentials())?.accessToken).toBe("access-1");
    // … then another tab rotates and stores access-7
    seedSession({ accessToken: "access-7", refreshToken: "refresh-7" });
    expect((await refresher.getAccessCredentials({ forceRefresh: true }))?.accessToken).toBe("access-7");
    expect(server.refreshCalls).toBe(0);
  });

  it("the default sync credential provider renews an expired stored session (with the app's real wiring)", async () => {
    const server = createAuthServer();
    seedSession({ expiresAt: Date.now() - 1000 });
    vi.stubGlobal("fetch", server.fetch);
    await expect(storedSessionCredentials()).resolves.toEqual({ userId: OWNER, accessToken: "access-2" });
    expect(server.refreshCalls).toBe(1);
  });
});

describe("failures", () => {
  it("refresh 400 (revoked) → signed out: session cleared, diary kept, listeners told, no token text", async () => {
    const server = createAuthServer();
    server.mode = "revoked";
    seedSession({ expiresAt: Date.now() - 1000 });
    localStorage.setItem("bloom:v1", JSON.stringify({ diary: [{ id: "e1" }] }));
    const refresher = createSessionRefresher({ fetchImpl: server.fetch, lock: memoryMutex() });
    const onSignedOut = vi.fn();
    const stop = refresher.keepSessionFresh({ onSession: vi.fn(), onSignedOut });
    const credentials = await refresher.getAccessCredentials();
    expect(credentials).toBeNull();
    expect(localStorage.getItem(AUTH_SESSION_KEY)).toBeNull();
    expect(localStorage.getItem("bloom:v1")).toContain("e1");
    expect(onSignedOut).toHaveBeenCalledWith(SESSION_EXPIRED_MESSAGE);
    expect(JSON.stringify(onSignedOut.mock.calls)).not.toMatch(/access-|refresh-/);
    stop();
  });

  it("refresh 401 → signed out too", async () => {
    const server = createAuthServer();
    server.mode = "unauthorized";
    seedSession({ expiresAt: Date.now() - 1000 });
    const refresher = createSessionRefresher({ fetchImpl: server.fetch, lock: memoryMutex() });
    expect(await refresher.refresh()).toEqual({ status: "signed-out", message: SESSION_EXPIRED_MESSAGE });
    expect(stored()).toBeNull();
  });

  it("network error or 5xx → session kept, reported offline, never a sign-out", async () => {
    const server = createAuthServer();
    seedSession({ expiresAt: Date.now() + 10_000 });
    const refresher = createSessionRefresher({ fetchImpl: server.fetch, lock: memoryMutex() });
    for (const mode of ["network", "server-error"] as const) {
      server.mode = mode;
      const result = await refresher.refresh();
      expect(result.status).toBe("offline");
      expect(JSON.stringify(result)).not.toMatch(/access-|refresh-/);
      expect(stored()?.refreshToken).toBe("refresh-1");
    }
    // the plain credential call still hands back the stored token (the request itself will report offline) …
    expect((await refresher.getAccessCredentials())?.accessToken).toBe("access-1");
    // … and the forced retry after a 401 throws, which the sync client reports as a network (offline) error
    await expect(refresher.getAccessCredentials({ forceRefresh: true })).rejects.toBeInstanceOf(AuthRefreshOfflineError);
    server.expiredAccess.add("access-1");
    const client = createSyncClient({ baseUrl: URL_BASE, anonKey: ANON, ownerId: OWNER, getCredentials: refresher.getAccessCredentials, fetchImpl: server.fetch });
    await expect(client.getDay("2026-12-01")).rejects.toMatchObject({ kind: "network" });
  });

  it("offline retries with back-off and recovers when the network returns", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const server = createAuthServer();
    server.mode = "network";
    seedSession({ expiresAt: T0 + 30_000 });
    const refresher = createSessionRefresher({ fetchImpl: server.fetch, lock: memoryMutex() });
    const onSession = vi.fn();
    const onSignedOut = vi.fn();
    const stop = refresher.keepSessionFresh({ onSession, onSignedOut });
    await vi.advanceTimersByTimeAsync(1);
    expect(server.refreshCalls).toBe(1);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(server.refreshCalls).toBe(2);
    await vi.advanceTimersByTimeAsync(30_000); // back-off doubled: 30 s
    expect(server.refreshCalls).toBe(3);
    server.mode = "ok";
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.refreshCalls).toBe(4);
    expect(onSession).toHaveBeenCalledTimes(1);
    expect(onSignedOut).not.toHaveBeenCalled();
    expect(stored()?.accessToken).toBe("access-2");
    stop();
  });
});

describe("AuthProvider wiring", () => {
  function mount() {
    const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    function Probe() {
      const auth = useAuth();
      return createElement("p", { "data-testid": "probe" }, JSON.stringify({ status: auth.status, error: auth.error }));
    }
    act(() => root.render(createElement(AuthProvider, null, createElement(Probe))));
    const read = () => JSON.parse(host.querySelector('[data-testid="probe"]')?.textContent ?? "{}") as { status: string; error: string | null };
    return { read, unmount: () => { act(() => root.unmount()); host.remove(); } };
  }
  /** The default lock is the localStorage lease (≥15 ms of real time), so wait on a condition, not ticks. */
  const settle = async (done: () => boolean) => {
    await vi.waitFor(async () => {
      await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
      expect(done()).toBe(true);
    }, { timeout: 2000 });
  };

  it("a reload with an expired access token stays signed in: it is renewed, not discarded", async () => {
    const server = createAuthServer();
    seedSession({ expiresAt: Date.now() - 5 * 60_000 });
    vi.stubGlobal("fetch", server.fetch);
    const view = mount();
    expect(view.read().status).toBe("authenticated");
    await settle(() => stored()?.accessToken === "access-2");
    expect(server.refreshCalls).toBe(1);
    expect(view.read()).toEqual({ status: "authenticated", error: null });
    expect(stored()?.accessToken).toBe("access-2");
    view.unmount();
  });

  it("a revoked refresh token signs the user out cleanly and keeps the local diary", async () => {
    const server = createAuthServer();
    server.mode = "revoked";
    seedSession({ expiresAt: Date.now() - 5 * 60_000 });
    localStorage.setItem("bloom:v1", JSON.stringify({ diary: [{ id: "e1" }] }));
    vi.stubGlobal("fetch", server.fetch);
    const view = mount();
    await settle(() => view.read().status === "guest");
    expect(view.read()).toEqual({ status: "guest", error: SESSION_EXPIRED_MESSAGE });
    expect(localStorage.getItem(AUTH_SESSION_KEY)).toBeNull();
    expect(localStorage.getItem("bloom:v1")).toContain("e1");
    view.unmount();
  });

  it("offline at renewal keeps the session signed in", async () => {
    const server = createAuthServer();
    server.mode = "network";
    seedSession({ expiresAt: Date.now() - 5 * 60_000 });
    vi.stubGlobal("fetch", server.fetch);
    const view = mount();
    await settle(() => server.refreshCalls >= 1);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(view.read().status).toBe("authenticated");
    expect(stored()?.refreshToken).toBe("refresh-1");
    view.unmount();
  });
});
