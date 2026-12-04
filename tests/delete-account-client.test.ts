import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUTH_SESSION_KEY,
  DELETE_ACCOUNT_MESSAGES,
  deleteAccount,
  type AuthSession,
} from "../src/lib/supabaseAuth";

/* M2-D2 · client side of in-app account deletion. Every network call is a mock: no Supabase, no account. */

const URL_BASE = "https://delete-test.invalid";
const ANON = "anon-test-key";
const OWNER = "11111111-1111-4111-8111-111111111111";

function session(overrides: Partial<AuthSession> = {}): AuthSession {
  return {
    accessToken: "access-token-1",
    refreshToken: "refresh-token-1",
    expiresAt: Date.now() + 3_600_000,
    user: { id: OWNER, email: "person@example.com" },
    ...overrides,
  };
}

function store(next: AuthSession): void {
  localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(next));
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

interface Call {
  url: string;
  init: RequestInit;
}

function recorder(responses: Array<Response | Error>) {
  const calls: Call[] = [];
  const impl = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error("unexpected extra call");
    if (next instanceof Error) throw next;
    return next;
  };
  return { calls, impl };
}

beforeEach(() => {
  localStorage.clear();
  vi.stubEnv("VITE_SUPABASE_URL", URL_BASE);
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", ANON);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("deleteAccount (client)", () => {
  it("POSTs to the delete-account function with the bearer token, no body, no user id", async () => {
    store(session());
    const { calls, impl } = recorder([json(200, { ok: true, status: "deleted" })]);
    const outcome = await deleteAccount({ fetchImpl: impl });
    expect(outcome).toEqual({ ok: true, status: "deleted", message: DELETE_ACCOUNT_MESSAGES.deleted });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${URL_BASE}/functions/v1/delete-account`);
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.body).toBeUndefined();
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer access-token-1");
    expect(headers.apikey).toBe(ANON);
    expect(JSON.stringify(calls[0])).not.toContain(OWNER);
  });

  it("a second call for an already-deleted account is a success, reported as such", async () => {
    store(session());
    const { impl } = recorder([json(200, { ok: true, status: "already_deleted" })]);
    const outcome = await deleteAccount({ fetchImpl: impl });
    expect(outcome.ok).toBe(true);
    expect(outcome.status).toBe("already_deleted");
    expect(outcome.message).toBe(DELETE_ACCOUNT_MESSAGES.already_deleted);
  });

  it("a network error says deletion is NOT confirmed and keeps the session for a retry", async () => {
    store(session());
    const { impl } = recorder([new TypeError("Failed to fetch")]);
    const outcome = await deleteAccount({ fetchImpl: impl });
    expect(outcome.ok).toBe(false);
    expect(outcome.status).toBe("network");
    expect(outcome.message).toMatch(/can’t confirm anything was deleted/);
    expect(outcome.message).toMatch(/Retrying is safe/);
    expect(localStorage.getItem(AUTH_SESSION_KEY)).not.toBeNull();
  });

  it("a 401 renews the token once and retries; a second 401 reports an expired sign-in", async () => {
    store(session());
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(200, { access_token: "access-token-2", refresh_token: "refresh-token-2", expires_in: 3600, user: { id: OWNER, email: "person@example.com" } })),
    );
    const { calls, impl } = recorder([json(401, { error: "unauthorized" }), json(200, { ok: true, status: "deleted" })]);
    const outcome = await deleteAccount({ fetchImpl: impl });
    expect(outcome.status).toBe("deleted");
    expect(calls).toHaveLength(2);
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer access-token-1");
    expect((calls[1].init.headers as Record<string, string>).Authorization).toBe("Bearer access-token-2");

    store(session());
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(200, { access_token: "access-token-3", refresh_token: "refresh-token-3", expires_in: 3600, user: { id: OWNER, email: "person@example.com" } })),
    );
    const again = recorder([json(401, {}), json(401, {})]);
    const denied = await deleteAccount({ fetchImpl: again.impl });
    expect(denied.ok).toBe(false);
    expect(denied.status).toBe("unauthorized");
    expect(denied.message).toMatch(/Nothing was deleted/);
  });

  it("a 5xx is reported as retryable without claiming anything was or wasn't deleted", async () => {
    store(session());
    const { impl } = recorder([json(500, { error: "server_error" })]);
    const outcome = await deleteAccount({ fetchImpl: impl });
    expect(outcome.ok).toBe(false);
    expect(outcome.status).toBe("server");
    expect(outcome.message).toMatch(/may already be removed/);
  });

  it("a 502 with partial data deleted says so; a 502 with nothing deleted says nothing was", async () => {
    store(session());
    const partial = await deleteAccount({ fetchImpl: recorder([json(502, { ok: false, partial: true })]).impl });
    expect(partial.status).toBe("partial");
    expect(partial.message).toMatch(/Part of your data was deleted/);
    const none = await deleteAccount({ fetchImpl: recorder([json(502, { ok: false, partial: false })]).impl });
    expect(none.status).toBe("unavailable");
    expect(none.message).toMatch(/Nothing was deleted/);
  });

  it("a missing function (404) or an unavailable auth service (503) means nothing was deleted", async () => {
    store(session());
    expect((await deleteAccount({ fetchImpl: recorder([json(404, {})]).impl })).status).toBe("unavailable");
    expect((await deleteAccount({ fetchImpl: recorder([json(503, {})]).impl })).status).toBe("unavailable");
  });

  it("with no session there is nothing to delete and no request is made", async () => {
    const { calls, impl } = recorder([]);
    const outcome = await deleteAccount({ fetchImpl: impl });
    expect(outcome.status).toBe("unauthorized");
    expect(calls).toHaveLength(0);
  });

  it("an on-device account is removed from this device with no network call", async () => {
    localStorage.setItem(
      "mike:local-accounts:v1",
      JSON.stringify([
        { id: "acct-1", email: "a@example.com", salt: "s", passwordHash: "h", createdAt: 1 },
        { id: "acct-2", email: "b@example.com", salt: "s", passwordHash: "h", createdAt: 2 },
      ]),
    );
    store({ accessToken: "local-acct-1", refreshToken: "local-refresh-acct-1", expiresAt: Date.now() + 1e9, user: { id: "acct-1", email: "a@example.com" } });
    const { calls, impl } = recorder([]);
    const outcome = await deleteAccount({ fetchImpl: impl });
    expect(outcome.status).toBe("deleted");
    expect(calls).toHaveLength(0);
    const left = JSON.parse(localStorage.getItem("mike:local-accounts:v1") ?? "[]") as Array<{ id: string }>;
    expect(left.map((a) => a.id)).toEqual(["acct-2"]);
  });
});
