import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTH_SESSION_KEY, accessTokenHasAppleIdentity, deleteAccount, type AuthSession } from "../src/lib/supabaseAuth";

/* M2-D2-R2 · client: the optional Apple authorization code goes in the body (never an identity claim), the
 * server's apple_revoked answer is surfaced, and the Apple identity hint is read from the token. Mocks only. */

const URL_BASE = "https://delete-test.invalid";
const ANON = "anon-test-key";
const OWNER = "11111111-1111-4111-8111-111111111111";

function jwt(appMetadata: unknown): string {
  const part = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${part({ alg: "HS256" })}.${part({ sub: OWNER, app_metadata: appMetadata })}.sig`;
}

function store(accessToken: string): void {
  const session: AuthSession = { accessToken, refreshToken: "refresh-1", expiresAt: Date.now() + 3_600_000, user: { id: OWNER, email: "person@example.com" } };
  localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function recorder(response: Response) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  return { calls, impl: async (url: string, init: RequestInit) => (calls.push({ url, init }), response) };
}

beforeEach(() => {
  localStorage.clear();
  vi.stubEnv("VITE_SUPABASE_URL", URL_BASE);
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", ANON);
});
afterEach(() => {
  vi.unstubAllEnvs();
  localStorage.clear();
});

describe("deleteAccount · Apple authorization code", () => {
  it("sends the code as a small JSON body next to the bearer token, never a user id", async () => {
    store("access-token-1");
    const { calls, impl } = recorder(json(200, { ok: true, status: "deleted", apple_revoked: true }));
    const outcome = await deleteAccount({ fetchImpl: impl, appleAuthorizationCode: "  fresh-code  " });
    expect(outcome).toMatchObject({ ok: true, status: "deleted", appleRevoked: true });
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ apple_authorization_code: "fresh-code" });
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers.Authorization).toBe("Bearer access-token-1");
    expect(JSON.stringify(calls[0])).not.toContain(OWNER);
  });

  it("without a code the request still has no body", async () => {
    store("access-token-1");
    const { calls, impl } = recorder(json(200, { ok: true, status: "deleted" }));
    await deleteAccount({ fetchImpl: impl });
    expect(calls[0].init.body).toBeUndefined();
    expect((calls[0].init.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
  });

  it("surfaces apple_revoked: false with the short reason, and the account is still deleted", async () => {
    store("access-token-1");
    const { impl } = recorder(json(200, { ok: true, status: "deleted", apple_revoked: false, apple_reason: "not_configured", apple_message: "x" }));
    const outcome = await deleteAccount({ fetchImpl: impl, appleAuthorizationCode: "code" });
    expect(outcome).toMatchObject({ ok: true, status: "deleted", appleRevoked: false, appleReason: "not_configured" });
  });

  it("an older server that doesn't know the field leaves appleRevoked unset", async () => {
    store("access-token-1");
    const { impl } = recorder(json(200, { ok: true, status: "deleted" }));
    const outcome = await deleteAccount({ fetchImpl: impl, appleAuthorizationCode: "code" });
    expect(outcome.appleRevoked).toBeUndefined();
  });
});

describe("accessTokenHasAppleIdentity", () => {
  it("is true for provider apple, or apple among providers", () => {
    expect(accessTokenHasAppleIdentity(jwt({ provider: "apple", providers: ["apple"] }))).toBe(true);
    expect(accessTokenHasAppleIdentity(jwt({ provider: "email", providers: ["email", "apple"] }))).toBe(true);
  });
  it("is false for email, google, no metadata, garbage and on-device tokens", () => {
    expect(accessTokenHasAppleIdentity(jwt({ provider: "email", providers: ["email"] }))).toBe(false);
    expect(accessTokenHasAppleIdentity(jwt({ provider: "google" }))).toBe(false);
    expect(accessTokenHasAppleIdentity(jwt(undefined))).toBe(false);
    expect(accessTokenHasAppleIdentity("not-a-jwt")).toBe(false);
    expect(accessTokenHasAppleIdentity("local-acct-1")).toBe(false);
    expect(accessTokenHasAppleIdentity("")).toBe(false);
  });
});
