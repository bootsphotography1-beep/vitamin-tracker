import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleRequest, DEFAULT_ALLOWED_ORIGINS } from "../supabase/functions/delete-account/index";
import { APPLE_REVOKE_URL, APPLE_TOKEN_URL } from "../supabase/functions/delete-account/apple";

/* M2-D2-RETEST · independent checks of the Sign in with Apple path and the CORS defaults in the delete-account function
 * (D2-R2, commit 8b6bbd8). Apple and GoTrue are recorded fakes: no network, no real key (a throwaway P-256 key is
 * generated for the run), no real account, no deploy. Assertions are written from the ticket, not from the author's
 * suite (tests/delete-account-apple.test.ts). */

const SUPABASE = "https://project.example.supabase.co";
const USER = "11111111-1111-4111-8111-111111111111";
const FORGED = "99999999-9999-4999-8999-999999999999";
const TOKEN = "header.payload.signature";
const APPLE_SUB = "001234.abcdef0123456789.0901";
const CODE = "retest-single-use-apple-code-VALUE";
const REFRESH = "retest-apple-refresh-token-VALUE";
const ACCESS = "retest-apple-access-token-VALUE";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const PEM_BODY = PEM.split("\n").filter((line) => line && !line.startsWith("-----")).join("");

const BASE_ENV = {
  SUPABASE_URL: SUPABASE,
  SUPABASE_ANON_KEY: "anon-public-key",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-secret-value",
};
const APPLE_ENV = {
  APPLE_TEAM_ID: "TEAM123456",
  APPLE_KEY_ID: "KEY1234567",
  APPLE_CLIENT_ID: "com.example.mike",
  APPLE_PRIVATE_KEY: PEM,
};

interface Recorded {
  url: string;
  method: string;
  body: string;
  headers: Headers;
}

function idToken(sub: string): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none" })}.${part({ sub })}.`;
}

/** A fake project. `verifiedUser` is what GoTrue says the bearer token belongs to. */
function fakeProject(options: {
  apple?: { token?: Response | Error; revoke?: Response | Error };
  identities?: unknown[];
} = {}) {
  const calls: Recorded[] = [];
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    calls.push({ url, method: (init?.method ?? "GET").toUpperCase(), body: String(init?.body ?? ""), headers: new Headers(init?.headers) });
    if (url === APPLE_TOKEN_URL) {
      const t = options.apple?.token;
      if (t instanceof Error) throw t;
      return t ?? new Response(JSON.stringify({ access_token: ACCESS, refresh_token: REFRESH, id_token: idToken(APPLE_SUB) }), { status: 200 });
    }
    if (url === APPLE_REVOKE_URL) {
      const r = options.apple?.revoke;
      if (r instanceof Error) throw r;
      return r ?? new Response("", { status: 200 });
    }
    const path = new URL(url).pathname;
    if (path === "/auth/v1/user") {
      return new Response(
        JSON.stringify({
          id: USER,
          email: "person@example.com",
          identities: options.identities ?? [{ provider: "apple", id: APPLE_SUB, identity_data: { sub: APPLE_SUB } }],
        }),
        { status: 200 },
      );
    }
    if (path === "/rest/v1/account_deletion_jobs" && (init?.method ?? "GET") === "GET") return new Response("[]", { status: 200 });
    return new Response(null, { status: 200 });
  };
  return { calls, fetchImpl };
}

function post(body: unknown, extra: Record<string, string> = {}, url = `${SUPABASE}/functions/v1/delete-account`): Request {
  return new Request(url, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", ...extra },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function run(request: Request, env: Record<string, string>, fake: ReturnType<typeof fakeProject>, logs: unknown[] = []) {
  const res = await handleRequest(request, { env, fetch: fake.fetchImpl, log: (message, fields) => logs.push({ message, fields }) });
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) as Record<string, unknown>, headers: res.headers };
}

const appleCalls = (fake: ReturnType<typeof fakeProject>) => fake.calls.filter((c) => c.url.startsWith("https://appleid.apple.com"));

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("RETEST · identity comes only from the verified token", () => {
  it("a forged user id in the body, the query string and a header is ignored: only the token's user is deleted", async () => {
    const fake = fakeProject();
    const forged = post(
      { apple_authorization_code: CODE, user_id: FORGED, sub: FORGED },
      { "x-user-id": FORGED },
      `${SUPABASE}/functions/v1/delete-account?user_id=${FORGED}`,
    );
    const { status, body } = await run(forged, { ...BASE_ENV, ...APPLE_ENV }, fake);
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, status: "deleted" });
    const touched = fake.calls.filter((c) => c.url.includes(FORGED) || c.body.includes(FORGED));
    expect(touched).toEqual([]);
    const deletes = fake.calls.filter((c) => c.method === "DELETE" && c.url.includes("/auth/v1/admin/users/"));
    expect(deletes.map((c) => new URL(c.url).pathname)).toEqual([`/auth/v1/admin/users/${USER}`]);
  });

  it("the authorization code is never used as an identity: the code-only request deletes the token's user", async () => {
    const fake = fakeProject();
    await run(post({ apple_authorization_code: USER }), { ...BASE_ENV, ...APPLE_ENV }, fake);
    const deletes = fake.calls.filter((c) => c.method === "DELETE" && c.url.includes("/auth/v1/admin/users/"));
    expect(deletes.map((c) => new URL(c.url).pathname)).toEqual([`/auth/v1/admin/users/${USER}`]);
  });
});

describe("RETEST · the Apple authorization code and tokens never leave the function", () => {
  it("the client secret, the key body and the code are absent from the response and logs on success", async () => {
    const fake = fakeProject();
    const logs: unknown[] = [];
    const { text } = await run(post({ apple_authorization_code: CODE }), { ...BASE_ENV, ...APPLE_ENV }, fake, logs);
    const clientSecret = new URLSearchParams(appleCalls(fake)[0].body).get("client_secret");
    expect(clientSecret).toBeTruthy();
    const haystack = `${text}\n${JSON.stringify(logs)}`;
    for (const secret of [CODE, REFRESH, ACCESS, PEM_BODY, clientSecret!, "service-role-secret-value"]) {
      expect(haystack).not.toContain(secret);
    }
  });

  it("Apple's own error text (which may echo the code) is never returned to the app", async () => {
    const echo = JSON.stringify({ error: "invalid_grant", error_description: `code ${CODE} already used` });
    const fake = fakeProject({ apple: { token: new Response(echo, { status: 400 }) } });
    const logs: unknown[] = [];
    const { text, body } = await run(post({ apple_authorization_code: CODE }), { ...BASE_ENV, ...APPLE_ENV }, fake, logs);
    expect(body).toMatchObject({ ok: true, status: "deleted", apple_revoked: false });
    expect(text).not.toContain(CODE);
    expect(JSON.stringify(logs)).not.toContain(CODE);
  });

  it("the revoke failure body (which may echo the refresh token) is never returned", async () => {
    const fake = fakeProject({ apple: { revoke: new Response(JSON.stringify({ error: REFRESH }), { status: 400 }) } });
    const logs: unknown[] = [];
    const { text, body } = await run(post({ apple_authorization_code: CODE }), { ...BASE_ENV, ...APPLE_ENV }, fake, logs);
    expect(body).toMatchObject({ apple_revoked: false, apple_reason: "revoke_rejected" });
    expect(text).not.toContain(REFRESH);
    expect(JSON.stringify(logs)).not.toContain(REFRESH);
  });
});

describe("RETEST · Apple secrets absent or Apple unreachable never blocks deletion", () => {
  it("no APPLE_* secrets: deletion completes, apple_revoked is false, and Apple is never contacted", async () => {
    const fake = fakeProject();
    const { status, body } = await run(post({ apple_authorization_code: CODE }), BASE_ENV, fake);
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, status: "deleted", apple_revoked: false, apple_reason: "not_configured" });
    expect(appleCalls(fake)).toEqual([]);
  });

  it("only some APPLE_* secrets set (key id missing): same as not configured, no Apple call", async () => {
    const fake = fakeProject();
    const partial = { ...APPLE_ENV, APPLE_KEY_ID: "" };
    const { body } = await run(post({ apple_authorization_code: CODE }), { ...BASE_ENV, ...partial }, fake);
    expect(body).toMatchObject({ ok: true, status: "deleted", apple_revoked: false, apple_reason: "not_configured" });
    expect(appleCalls(fake)).toEqual([]);
  });

  it("Apple token endpoint unreachable: 200 deleted, apple_revoked false, reason network, and the message does not claim a revoke", async () => {
    const fake = fakeProject({ apple: { token: new Error("socket hang up") } });
    const { status, body } = await run(post({ apple_authorization_code: CODE }), { ...BASE_ENV, ...APPLE_ENV }, fake);
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, status: "deleted", apple_revoked: false, apple_reason: "network" });
    expect(String(body.apple_message ?? "")).not.toMatch(/revoked|disconnected/i);
  });

  it("Apple revoke endpoint unreachable after a good exchange: still deleted, honest apple_revoked false", async () => {
    const fake = fakeProject({ apple: { revoke: new Error("reset by peer") } });
    const { status, body } = await run(post({ apple_authorization_code: CODE }), { ...BASE_ENV, ...APPLE_ENV }, fake);
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, status: "deleted", apple_revoked: false, apple_reason: "network" });
    const deletes = fake.calls.filter((c) => c.method === "DELETE" && c.url.includes("/auth/v1/admin/users/"));
    expect(deletes).toHaveLength(1);
  });

  it("a request with no code at all: deleted, apple_revoked false, reason no_code, Apple never contacted", async () => {
    const fake = fakeProject();
    const { body } = await run(post({}), { ...BASE_ENV, ...APPLE_ENV }, fake);
    expect(body).toMatchObject({ ok: true, status: "deleted", apple_revoked: false, apple_reason: "no_code" });
    expect(appleCalls(fake)).toEqual([]);
  });
});

describe("RETEST · the Apple account being revoked must be the signed-in user's own", () => {
  // FINDING (low) · RETEST: the identity check is skipped when GoTrue lists no Apple identity for the verified user
  // (`expectedSubjects` empty = "unknown", apple.ts `revokeAppleTokens`). The code is then exchanged and the refresh
  // token of WHICHEVER Apple Account the code belongs to is revoked, even though the verified user has no Apple link.
  // Expected: nothing is revoked for an Apple Account that is not linked to the verified user (apple_revoked false,
  // no /auth/revoke call). Actual: /auth/revoke is called. Low: the caller must already hold the user's JWT and a code
  // from another Apple Account; the fix is to fail closed when the user has no Apple identity.
  it("FINDING (low, fixed in D2-R3) · a code from an Apple Account the verified user does not own is not revoked", async () => {
    const fake = fakeProject({ identities: [] });
    const { body } = await run(post({ apple_authorization_code: CODE }), { ...BASE_ENV, ...APPLE_ENV }, fake);
    expect(body).toMatchObject({ ok: true, status: "deleted", apple_revoked: false });
    expect(appleCalls(fake).map((c) => c.url)).not.toContain(APPLE_REVOKE_URL);
  });
});

describe("RETEST · client-secret JWT (ES256) claims as Apple documents them", () => {
  it("header: alg ES256 with kid = the key id; payload: iss = team, sub = client id, aud = https://appleid.apple.com, exp ≤ 6 months", async () => {
    const fake = fakeProject();
    await run(post({ apple_authorization_code: CODE }), { ...BASE_ENV, ...APPLE_ENV }, fake);
    const secret = new URLSearchParams(appleCalls(fake)[0].body).get("client_secret")!;
    const [h, p, s] = secret.split(".");
    expect(s).toBeTruthy();
    const header = JSON.parse(Buffer.from(h, "base64url").toString()) as Record<string, unknown>;
    const claims = JSON.parse(Buffer.from(p, "base64url").toString()) as Record<string, unknown>;
    expect(header).toMatchObject({ alg: "ES256", kid: "KEY1234567" });
    expect(claims).toMatchObject({ iss: "TEAM123456", sub: "com.example.mike", aud: "https://appleid.apple.com" });
    const lifetime = (claims.exp as number) - (claims.iat as number);
    expect(lifetime).toBeGreaterThan(0);
    expect(lifetime).toBeLessThanOrEqual(15_777_000); // six months, Apple's maximum
    expect(Math.abs((claims.iat as number) - Math.floor(Date.now() / 1000))).toBeLessThan(120);
  });

  it("the exchange and revoke bodies carry the client id and the refresh token hint, and nothing else of the key", async () => {
    const fake = fakeProject();
    await run(post({ apple_authorization_code: CODE }), { ...BASE_ENV, ...APPLE_ENV }, fake);
    const [exchange, revoke] = appleCalls(fake);
    expect(exchange.headers.get("content-type")).toMatch(/x-www-form-urlencoded/);
    expect(revoke.headers.get("content-type")).toMatch(/x-www-form-urlencoded/);
    expect(new URLSearchParams(exchange.body).get("client_id")).toBe("com.example.mike");
    expect(new URLSearchParams(revoke.body).get("token_type_hint")).toBe("refresh_token");
    expect(exchange.body).not.toContain(PEM_BODY);
    expect(revoke.body).not.toContain(PEM_BODY);
  });
});

describe("RETEST · CORS default allowlist", () => {
  // happy-dom's Request drops the `origin` header, so the preflight is a minimal stand-in (as in the author's suite).
  const preflight = (origin: string) =>
    ({ method: "OPTIONS", url: SUPABASE, headers: { get: (name: string) => (name.toLowerCase() === "origin" ? origin : null) } }) as unknown as Request;

  it("the default allowlist is exactly the four app origins, in that order", () => {
    expect([...DEFAULT_ALLOWED_ORIGINS]).toEqual([
      "capacitor://localhost",
      "ionic://localhost",
      "http://localhost:5173",
      "http://127.0.0.1:5173",
    ]);
  });

  it("each of the four is reflected exactly, with no wildcard", async () => {
    for (const origin of ["capacitor://localhost", "ionic://localhost", "http://localhost:5173", "http://127.0.0.1:5173"]) {
      const res = await handleRequest(preflight(origin), { env: BASE_ENV, fetch: fakeProject().fetchImpl });
      expect(res.headers.get("access-control-allow-origin")).toBe(origin);
    }
  });

  it("other origins (including the production web app, which must be added by secret) get no allow-origin header", async () => {
    for (const origin of ["https://evil.example", "https://mike.example", "http://localhost:5174", "null"]) {
      const res = await handleRequest(preflight(origin), { env: BASE_ENV, fetch: fakeProject().fetchImpl });
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
    }
  });
});
