import { generateKeyPairSync, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleRequest, DEFAULT_ALLOWED_ORIGINS } from "../supabase/functions/delete-account/index";
import { APPLE_REVOKE_URL, APPLE_TOKEN_URL, buildAppleClientSecret, readAppleConfig } from "../supabase/functions/delete-account/apple";

/* M2-D2-R2 · Sign in with Apple revocation in the delete-account function. Apple is a recorded fake: no network,
 * no real key (a throwaway P-256 key is generated for the run), no real account. */

const SUPABASE = "https://project.example.supabase.co";
const USER = "11111111-1111-4111-8111-111111111111";
const TOKEN = "header.payload.signature";
const APPLE_SUB = "001234.abcdef0123456789.0901";
const CODE = "c-single-use-apple-authorization-code";
const REFRESH = "r-apple-refresh-token-value";
const ACCESS = "a-apple-access-token-value";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const PUBLIC = publicKey;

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

function setup(options: {
  identities?: unknown[] | undefined;
  apple?: { token?: Response | Error; revoke?: Response | Error };
  userGone?: boolean;
} = {}) {
  const calls: Recorded[] = [];
  let deleted = false;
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
      if (options.userGone || deleted) return new Response(JSON.stringify({ error_code: "user_not_found" }), { status: 403 });
      return new Response(
        JSON.stringify({
          id: USER,
          email: "person@example.com",
          identities: options.identities ?? [{ provider: "apple", id: APPLE_SUB, identity_data: { sub: APPLE_SUB } }],
        }),
        { status: 200 },
      );
    }
    if (path.startsWith("/auth/v1/admin/users/")) {
      deleted = true;
      return new Response(null, { status: 200 });
    }
    if (path === "/rest/v1/account_deletion_jobs" && (init?.method ?? "GET") === "GET") return new Response("[]", { status: 200 });
    return new Response(null, { status: 200 });
  };
  return { calls, fetchImpl };
}

function post(body?: unknown): Request {
  return new Request(`${SUPABASE}/functions/v1/delete-account`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function run(request: Request, env: Record<string, string>, fake: ReturnType<typeof setup>, logs: unknown[] = []) {
  const res = await handleRequest(request, {
    env,
    fetch: fake.fetchImpl,
    log: (message, fields) => logs.push({ message, fields }),
  });
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) as Record<string, unknown> };
}

const appleCalls = (fake: ReturnType<typeof setup>) => fake.calls.filter((c) => c.url.startsWith("https://appleid.apple.com"));

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("delete-account · Sign in with Apple revocation (secrets set)", () => {
  it("exchanges the code at Apple, then revokes the refresh token, and reports apple_revoked: true", async () => {
    const fake = setup();
    const { status, body } = await run(post({ apple_authorization_code: CODE }), { ...BASE_ENV, ...APPLE_ENV }, fake);
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, status: "deleted", apple_revoked: true });
    expect(body).not.toHaveProperty("apple_reason");
    const [exchange, revoke] = appleCalls(fake);
    expect(exchange.url).toBe("https://appleid.apple.com/auth/token");
    expect(revoke.url).toBe("https://appleid.apple.com/auth/revoke");
    const ex = new URLSearchParams(exchange.body);
    expect(ex.get("grant_type")).toBe("authorization_code");
    expect(ex.get("code")).toBe(CODE);
    expect(ex.get("client_id")).toBe("com.example.mike");
    const rv = new URLSearchParams(revoke.body);
    expect(rv.get("token")).toBe(REFRESH);
    expect(rv.get("token_type_hint")).toBe("refresh_token");
    expect(rv.get("client_id")).toBe("com.example.mike");
  });

  it("the account is deleted BEFORE Apple is called (Apple trouble can never undo or block the deletion)", async () => {
    const fake = setup();
    await run(post({ apple_authorization_code: CODE }), { ...BASE_ENV, ...APPLE_ENV }, fake);
    const order = fake.calls.map((c) => (c.url.startsWith("https://appleid") ? new URL(c.url).pathname : c.method === "DELETE" && c.url.includes("/auth/v1/admin/users/") ? "delete-user" : null)).filter(Boolean);
    expect(order).toEqual(["delete-user", "/auth/token", "/auth/revoke"]);
  });

  it("the client secret is an ES256 JWT with Apple's claims, signed by the team's key", async () => {
    const fake = setup();
    await run(post({ apple_authorization_code: CODE }), { ...BASE_ENV, ...APPLE_ENV }, fake);
    const secret = new URLSearchParams(appleCalls(fake)[0].body).get("client_secret")!;
    const [h, p, s] = secret.split(".");
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEY1234567", typ: "JWT" });
    const claims = JSON.parse(Buffer.from(p, "base64url").toString()) as Record<string, unknown>;
    expect(claims).toMatchObject({ iss: "TEAM123456", aud: "https://appleid.apple.com", sub: "com.example.mike" });
    expect((claims.exp as number) - (claims.iat as number)).toBeLessThanOrEqual(15_777_000);
    expect(verify("sha256", Buffer.from(`${h}.${p}`), { key: PUBLIC, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"))).toBe(true);
  });

  it("accepts the private key with literal \\n escapes (how it often arrives from an env file)", async () => {
    const config = readAppleConfig({ ...APPLE_ENV, APPLE_PRIVATE_KEY: PEM.replace(/\n/g, "\\n") })!;
    const jwt = await buildAppleClientSecret(config, 1_800_000_000_000);
    const [h, p, s] = jwt.split(".");
    expect(verify("sha256", Buffer.from(`${h}.${p}`), { key: PUBLIC, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"))).toBe(true);
  });

  it("the code is NOT an identity claim: the user is still the token's user", async () => {
    const fake = setup();
    const { body } = await run(post({ apple_authorization_code: CODE, user_id: "99999999-9999-4999-8999-999999999999" }), { ...BASE_ENV, ...APPLE_ENV }, fake);
    expect(body.ok).toBe(true);
    const deletes = fake.calls.filter((c) => c.method === "DELETE").map((c) => c.url);
    expect(deletes.every((u) => u.includes(USER) || !u.includes("99999999"))).toBe(true);
    expect(deletes.some((u) => u.includes("99999999"))).toBe(false);
  });

  it("a code issued for a different Apple Account is not revoked (identity_mismatch) and the deletion still completes", async () => {
    const fake = setup({ apple: { token: new Response(JSON.stringify({ refresh_token: REFRESH, id_token: idToken("someone-else") }), { status: 200 }) } });
    const { status, body } = await run(post({ apple_authorization_code: CODE }), { ...BASE_ENV, ...APPLE_ENV }, fake);
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, apple_revoked: false, apple_reason: "identity_mismatch" });
    expect(appleCalls(fake).map((c) => c.url)).toEqual([APPLE_TOKEN_URL]);
  });

  it("falls back to the access token when Apple returns no refresh token", async () => {
    const fake = setup({ apple: { token: new Response(JSON.stringify({ access_token: ACCESS, id_token: idToken(APPLE_SUB) }), { status: 200 }) } });
    const { body } = await run(post({ apple_authorization_code: CODE }), { ...BASE_ENV, ...APPLE_ENV }, fake);
    expect(body.apple_revoked).toBe(true);
    const rv = new URLSearchParams(appleCalls(fake)[1].body);
    expect(rv.get("token")).toBe(ACCESS);
    expect(rv.get("token_type_hint")).toBe("access_token");
  });
});

describe("delete-account · Apple unavailable never blocks the deletion", () => {
  const cases: Array<[string, ReturnType<typeof setup>, Record<string, string>, unknown, string]> = [
    ["no secrets set", setup(), BASE_ENV, { apple_authorization_code: CODE }, "not_configured"],
    ["one secret missing", setup(), { ...BASE_ENV, ...APPLE_ENV, APPLE_KEY_ID: "" }, { apple_authorization_code: CODE }, "not_configured"],
    ["no code sent (web)", setup(), { ...BASE_ENV, ...APPLE_ENV }, undefined, "no_code"],
    ["an unreadable key", setup(), { ...BASE_ENV, ...APPLE_ENV, APPLE_PRIVATE_KEY: "not a key" }, { apple_authorization_code: CODE }, "bad_key"],
    ["Apple rejects the code", setup({ apple: { token: new Response("{}", { status: 400 }) } }), { ...BASE_ENV, ...APPLE_ENV }, { apple_authorization_code: CODE }, "exchange_rejected"],
    ["Apple is unreachable", setup({ apple: { token: new Error("offline") } }), { ...BASE_ENV, ...APPLE_ENV }, { apple_authorization_code: CODE }, "network"],
    ["Apple rejects the revoke", setup({ apple: { revoke: new Response("{}", { status: 400 }) } }), { ...BASE_ENV, ...APPLE_ENV }, { apple_authorization_code: CODE }, "revoke_rejected"],
  ];
  for (const [name, fake, env, body, reason] of cases) {
    it(`${name}: 200, deleted, apple_revoked false, reason ${reason}`, async () => {
      const { status, body: out } = await run(post(body), env, fake);
      expect(status).toBe(200);
      expect(out).toMatchObject({ ok: true, status: "deleted", apple_revoked: false, apple_reason: reason });
      expect(typeof out.apple_message).toBe("string");
      expect(fake.calls.some((c) => c.method === "DELETE" && c.url.includes("/auth/v1/admin/users/"))).toBe(true);
      if (reason === "not_configured" || reason === "no_code") expect(appleCalls(fake)).toEqual([]);
    });
  }

  it("malformed, oversized and non-JSON bodies are ignored (the deletion still runs)", async () => {
    for (const body of ["not json", JSON.stringify({ apple_authorization_code: "x".repeat(10_000) }), JSON.stringify([1, 2]), JSON.stringify({ apple_authorization_code: 42 })]) {
      const fake = setup();
      const { status, body: out } = await run(post(body), { ...BASE_ENV, ...APPLE_ENV }, fake);
      expect(status).toBe(200);
      expect(out.apple_revoked).toBe(false);
      expect(appleCalls(fake)).toEqual([]);
    }
  });

  it("a failed deletion (502) never calls Apple, so the code is not spent", async () => {
    const fake = setup();
    const failing = { ...fake, fetchImpl: async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes("/rest/v1/reminder_outbox_attempts")) return new Response("{}", { status: 500 });
      return fake.fetchImpl(input, init);
    } };
    const { status, body } = await run(post({ apple_authorization_code: CODE }), { ...BASE_ENV, ...APPLE_ENV }, failing);
    expect(status).toBe(502);
    expect(body).not.toHaveProperty("apple_revoked");
    expect(appleCalls(fake)).toEqual([]);
  });
});

describe("delete-account · the Apple code and tokens never leak", () => {
  it("are absent from logs, console output and the response, on success and on every failure", async () => {
    const secrets = [CODE, REFRESH, ACCESS, PEM.split("\n")[1], "service-role-secret-value"];
    const scenarios = [
      setup(),
      setup({ apple: { token: new Response(JSON.stringify({ error: CODE }), { status: 400 }) } }),
      setup({ apple: { revoke: new Response(JSON.stringify({ error: REFRESH }), { status: 400 }) } }),
    ];
    for (const fake of scenarios) {
      const logs: unknown[] = [];
      const { text } = await run(post({ apple_authorization_code: CODE }), { ...BASE_ENV, ...APPLE_ENV }, fake, logs);
      const consoleOut = [...(console.log as ReturnType<typeof vi.fn>).mock.calls, ...(console.error as ReturnType<typeof vi.fn>).mock.calls].flat().map(String).join("\n");
      const everything = `${text}\n${JSON.stringify(logs)}\n${consoleOut}`;
      for (const secret of secrets) expect(everything).not.toContain(secret);
    }
  });

  it("no console or log call in the function source mentions the code, a token, the key or the client secret", () => {
    const dir = resolve(__dirname, "../supabase/functions/delete-account");
    for (const file of ["apple.ts", "index.ts"]) {
      const lines = readFileSync(resolve(dir, file), "utf8").split("\n").filter((l) => /console\.\w+\(|\blog\(/.test(l));
      for (const line of lines) expect(line).not.toMatch(/appleCode|authorizationCode|authorization_code|refresh|access|clientSecret|privateKey|PRIVATE_KEY|id_token/);
    }
  });
});

describe("delete-account · CORS defaults and the allowlist secret", () => {
  const cors = (origin?: string) => {
    const headers = new Map<string, string>();
    if (origin) headers.set("origin", origin);
    return { method: "OPTIONS", url: SUPABASE, headers: { get: (n: string) => headers.get(n.toLowerCase()) ?? null } } as unknown as Request;
  };
  const allow = async (origin: string | undefined, env: Record<string, string> = BASE_ENV) =>
    (await handleRequest(cors(origin), { env, fetch: setup().fetchImpl })).headers.get("access-control-allow-origin");

  it("the app's own origins are the default allowlist", () => {
    expect([...DEFAULT_ALLOWED_ORIGINS]).toEqual(["capacitor://localhost", "ionic://localhost", "http://localhost:5173", "http://127.0.0.1:5173"]);
  });

  it("each default origin is echoed; a stranger's origin gets NO Access-Control-Allow-Origin header", async () => {
    for (const origin of DEFAULT_ALLOWED_ORIGINS) expect(await allow(origin)).toBe(origin);
    for (const origin of ["https://evil.example", "https://app.example", "null", "http://localhost:5174"]) expect(await allow(origin)).toBeNull();
  });

  it("a request with no Origin (not a browser) still gets the wildcard", async () => {
    expect(await allow(undefined)).toBe("*");
  });

  it("DELETE_ACCOUNT_ALLOWED_ORIGINS adds the production web origin (and replaces the defaults)", async () => {
    const env = { ...BASE_ENV, DELETE_ACCOUNT_ALLOWED_ORIGINS: "https://mike.example, capacitor://localhost" };
    expect(await allow("https://mike.example", env)).toBe("https://mike.example");
    expect(await allow("capacitor://localhost", env)).toBe("capacitor://localhost");
    expect(await allow("http://localhost:5173", env)).toBe("https://mike.example"); // not listed: the browser blocks it
  });
});
