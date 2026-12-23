import { env, exports } from "cloudflare:workers";
import { createExecutionContext } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import worker from "../src/index";
import { SupabaseMock } from "./support/supabase-mock";
import wranglerRaw from "../wrangler.jsonc?raw";

const BASE = "https://mike-mcp.test";
const get = (path: string, init?: RequestInit) => exports.default.fetch(new Request(`${BASE}${path}`, init));

describe("OAuth discovery", () => {
  it("serves authorization-server metadata: PKCE S256, dynamic registration, our endpoints and scopes", async () => {
    const res = await get("/.well-known/oauth-authorization-server");
    expect(res.status).toBe(200);
    const meta = (await res.json()) as Record<string, any>;
    expect(meta.issuer).toBe(BASE);
    expect(meta.authorization_endpoint).toBe(`${BASE}/authorize`);
    expect(meta.token_endpoint).toBe(`${BASE}/token`);
    expect(meta.registration_endpoint).toBe(`${BASE}/register`);
    expect(meta.code_challenge_methods_supported).toContain("S256");
    expect(meta.response_types_supported).toContain("code");
    expect(meta.grant_types_supported).toEqual(expect.arrayContaining(["authorization_code", "refresh_token"]));
    expect(meta.scopes_supported).toEqual(expect.arrayContaining(["diary:read", "diary:write", "workout:read", "workout:write"]));
  });

  it("serves protected-resource metadata pointing the client at this authorization server", async () => {
    const res = await get("/.well-known/oauth-protected-resource/mcp");
    expect(res.status).toBe(200);
    const meta = (await res.json()) as Record<string, any>;
    expect(meta.resource).toBe(`${BASE}/mcp`); // the URL people give their client
    expect(meta.authorization_servers).toEqual([BASE]);
  });

  it("serves the same metadata at the root address, for clients that only look there", async () => {
    const [root, exact] = await Promise.all([get("/.well-known/oauth-protected-resource"), get("/.well-known/oauth-protected-resource/mcp")]);
    expect(root.status).toBe(200);
    expect(await root.json()).toEqual(await exact.json());
  });

  it("registers a client dynamically", async () => {
    const res = await get("/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_name: "Test Agent", redirect_uris: ["https://agent.example/callback"], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
    });
    expect(res.status).toBe(201);
    const client = (await res.json()) as Record<string, any>;
    expect(client.client_id).toBeTruthy();
    expect(client.client_name).toBe("Test Agent");
  });

  it("rejects /mcp without a token, pointing at the resource metadata", async () => {
    const res = await get("/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toMatch(/Bearer/i);
  });

  it("answers OpenAI's domain check only when a token is configured", async () => {
    expect((await get("/.well-known/openai-apps-challenge")).status).toBe(404);
    const url = `${BASE}/.well-known/openai-apps-challenge`;
    const res = await worker.fetch(new Request(url), { ...(env as unknown as Env), OPENAI_APPS_CHALLENGE: "token-123" }, createExecutionContext());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    expect(await res.text()).toBe("token-123");
  });

  it("answers a browser preflight and HEAD on /mcp with the same discovery challenge, never a 403", async () => {
    const preflight = await get("/mcp", { method: "OPTIONS", headers: { origin: "https://chatgpt.com", "access-control-request-method": "POST" } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("https://chatgpt.com");
    expect(preflight.headers.get("access-control-expose-headers")).toContain("WWW-Authenticate");
    const head = await get("/mcp", { method: "HEAD" });
    expect(head.status).toBe(401);
    expect(head.headers.get("www-authenticate")).toContain(`resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`);
  });

  it("points the retired /sse address at /mcp", async () => {
    const res = await get("/sse");
    expect(res.status).toBe(410);
    expect(await res.text()).toContain(`${BASE}/mcp`);
  });

  it("the dev-only fake user is off in the test/shipped environment", async () => {
    const { devFakeUser } = await import("../src/env");
    expect(env.ENVIRONMENT).not.toBe("dev");
    expect(devFakeUser(env, "http://localhost:8787/")).toBeNull();
  });
});

describe("the dev-only fake user cannot exist in production", () => {
  it("is refused unless ENVIRONMENT is exactly dev AND the request is to localhost", async () => {
    const { devFakeUser } = await import("../src/env");
    const base = { DEV_FAKE_USER_ID: "00000000-0000-4000-8000-000000000001" } as never as Env;
    for (const environment of ["production", "staging", "test", "", "DEV", "development"]) {
      expect(devFakeUser({ ...base, ENVIRONMENT: environment } as Env, "http://localhost:8787/authorize"), environment).toBeNull();
    }
    expect(devFakeUser({ ...base, ENVIRONMENT: "dev" } as Env, "https://mike-mcp.example.com/authorize")).toBeNull(); // dev flag on a real host
    expect(devFakeUser({ ...base, ENVIRONMENT: "dev", DEV_FAKE_USER_ID: undefined } as Env, "http://localhost:8787/")).toBeNull();
    expect(devFakeUser({ ...base, ENVIRONMENT: "dev" } as Env, "http://localhost:8787/authorize")).toMatchObject({ id: "00000000-0000-4000-8000-000000000001" });
  });

  it("the committed wrangler.jsonc is production config with no fake-user variables", () => {
    const config = JSON.parse(wranglerRaw.replace(/^\s*\/\/.*$/gm, "")) as { vars: Record<string, string> };
    expect(config.vars.ENVIRONMENT).toBe("production");
    expect(Object.keys(config.vars).filter((k) => k.startsWith("DEV_"))).toEqual([]);
    expect(wranglerRaw).not.toMatch(/DEV_FAKE/);
  });

  it("a fake session cannot be minted in a non-dev environment", async () => {
    vi.stubGlobal("fetch", new SupabaseMock().fetch);
    const stub = env.GRANT_VAULT.get(env.GRANT_VAULT.idFromName("fake-guard"));
    await stub.init({ vaultId: "fake-guard", refreshToken: "dev-fake-refresh-token", accessToken: "dev-fake-access-token", expiresAt: 1, userId: "u", clientName: "x", createdAt: 1, fake: true });
    // test env has ENVIRONMENT=test: the fake flag is ignored, so it tries a real refresh and fails closed
    const r = await stub.getSession();
    expect(r.ok).toBe(false);
    vi.unstubAllGlobals();
  });
});
