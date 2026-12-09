import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import { ALLOWED_ORIGINS, handleGrantsApi } from "../src/oauth/grants-api";
import { SupabaseMock } from "./support/supabase-mock";

const E = env as unknown as Env;

function fixture() {
  const mock = new SupabaseMock();
  const sam = mock.addUser("sam@example.test");
  const bob = mock.addUser("bob@example.test");
  const samJwt = mock.session(sam).access_token;
  const bobJwt = mock.session(bob).access_token;
  const grants = [
    { id: "grant-sam-1", clientId: "c1", userId: sam.id, scope: ["diary:read", "diary:write"], metadata: { app: "mike", clientName: "Claude", vaultId: "v-sam-1" }, createdAt: 1_790_000_000 },
    { id: "grant-bob-1", clientId: "c2", userId: bob.id, scope: ["diary:read"], metadata: { app: "mike", clientName: "ChatGPT", vaultId: "v-bob-1" }, createdAt: 1_790_000_100 },
  ];
  const revoked: string[] = [];
  const provider = {
    listUserGrants: async (userId: string) => ({ items: grants.filter((g) => g.userId === userId && !revoked.includes(g.id)) }),
    revokeGrant: async (id: string, userId: string) => {
      if (!grants.some((g) => g.id === id && g.userId === userId)) throw new Error("not yours");
      revoked.push(id);
    },
  };
  const vaults = (name: string) => E.GRANT_VAULT.get(E.GRANT_VAULT.idFromName(name));
  const testEnv = { ...E, OAUTH_PROVIDER: provider } as unknown as Env;
  const call = (path: string, init: RequestInit = {}) => handleGrantsApi(new Request(`https://mike-mcp.test${path}`, init), testEnv, { fetch: mock.fetch as typeof fetch });
  return { mock, sam, bob, samJwt, bobJwt, revoked, vaults, call };
}

describe("/api/grants auth", () => {
  it("rejects a missing, malformed or unknown bearer token", async () => {
    const f = fixture();
    expect((await f.call("/api/grants")).status).toBe(401);
    expect((await f.call("/api/grants", { headers: { authorization: "Basic abc" } })).status).toBe(401);
    expect((await f.call("/api/grants", { headers: { authorization: "Bearer totally-made-up-token" } })).status).toBe(401);
    expect((await f.call("/api/grants", { method: "DELETE" })).status).toBe(401);
    // the token is verified against Supabase /auth/v1/user, not trusted
    expect(f.mock.requests.some((r) => r.path === "/auth/v1/user")).toBe(true);
  });

  it("GET lists only the caller's own grants: client name, created, last used, scopes", async () => {
    const f = fixture();
    const vault = f.vaults("v-sam-1");
    await vault.init({ vaultId: "v-sam-1", refreshToken: "r", accessToken: "a", expiresAt: 9_999_999_999, userId: f.sam.id, clientName: "Claude", createdAt: 1 });
    await vault.touch(1_790_000_500_000);
    const res = await f.call("/api/grants", { headers: { authorization: `Bearer ${f.samJwt}` } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      grants: [{ id: "grant-sam-1", client_name: "Claude", created_at: new Date(1_790_000_000_000).toISOString(), last_used_at: new Date(1_790_000_500_000).toISOString(), scopes: ["diary:read", "diary:write"] }],
    });
    expect(await (await f.call("/api/grants", { headers: { authorization: `Bearer ${f.bobJwt}` } })).json()).toMatchObject({ grants: [{ id: "grant-bob-1", client_name: "ChatGPT", last_used_at: null }] });
  });

  it("DELETE revokes the caller's grant and wipes its vault; someone else's grant is a 404", async () => {
    const f = fixture();
    const vault = f.vaults("v-sam-1");
    await vault.init({ vaultId: "v-sam-1", refreshToken: "r", accessToken: "a", expiresAt: 9_999_999_999, userId: f.sam.id, clientName: "Claude", createdAt: 1 });

    const other = await f.call("/api/grants/grant-bob-1", { method: "DELETE", headers: { authorization: `Bearer ${f.samJwt}` } });
    expect(other.status).toBe(404);
    expect(f.revoked).toEqual([]);

    const own = await f.call("/api/grants/grant-sam-1", { method: "DELETE", headers: { authorization: `Bearer ${f.samJwt}` } });
    expect(own.status).toBe(204);
    expect(f.revoked).toEqual(["grant-sam-1"]);
    expect(await vault.info()).toBeNull(); // refresh token forgotten
    const after = await f.call("/api/grants", { headers: { authorization: `Bearer ${f.samJwt}` } });
    expect(((await after.json()) as { grants: unknown[] }).grants).toEqual([]);
  });
});

describe("/api/grants CORS", () => {
  it("allows exactly the app's WebView origins", async () => {
    expect([...ALLOWED_ORIGINS].sort()).toEqual(["capacitor://localhost", "http://localhost:5173", "https://localhost"]);
    const f = fixture();
    for (const origin of ALLOWED_ORIGINS) {
      const pre = await f.call("/api/grants", { method: "OPTIONS", headers: { origin, "access-control-request-method": "GET", "access-control-request-headers": "authorization" } });
      expect(pre.status, origin).toBe(204);
      expect(pre.headers.get("access-control-allow-origin")).toBe(origin);
      expect(pre.headers.get("access-control-allow-headers")).toMatch(/authorization/);
      expect(pre.headers.get("access-control-allow-methods")).toMatch(/DELETE/);
      const res = await f.call("/api/grants", { headers: { origin, authorization: `Bearer ${f.samJwt}` } });
      expect(res.status).toBe(200);
      expect(res.headers.get("access-control-allow-origin")).toBe(origin);
      expect(res.headers.get("vary")).toMatch(/Origin/);
    }
  });

  it("refuses every other origin, even with a valid token, and never echoes it", async () => {
    const f = fixture();
    for (const origin of ["https://evil.example", "http://localhost:3000", "http://localhost", "capacitor://evil", "null", "https://mike-mcp.test"]) {
      const res = await f.call("/api/grants", { headers: { origin, authorization: `Bearer ${f.samJwt}` } });
      expect(res.status, origin).toBe(403);
      expect(res.headers.get("access-control-allow-origin"), origin).toBeNull();
      const pre = await f.call("/api/grants", { method: "OPTIONS", headers: { origin, "access-control-request-method": "DELETE" } });
      expect(pre.headers.get("access-control-allow-origin"), origin).toBeNull();
    }
  });

  it("answers errors with CORS headers too, so the app can read a 401", async () => {
    const f = fixture();
    const res = await f.call("/api/grants", { headers: { origin: "capacitor://localhost" } });
    expect(res.status).toBe(401);
    expect(res.headers.get("access-control-allow-origin")).toBe("capacitor://localhost");
  });
});
