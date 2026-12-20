import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import { ALLOWED_ORIGINS, handleGrantsApi } from "../src/oauth/grants-api";
import { SupabaseMock } from "./support/supabase-mock";

const E = env as unknown as Env;
const REQUEST = "workout-2026-12-08-a1";
const TEXT = "Bench press 3x8 60kg";
const SUMMARY = "Upper body: Bench press 3x8 60kg; Row 3x10 45kg";

async function fixture() {
  const mock = new SupabaseMock();
  const sam = mock.addUser("sam@example.test");
  const bob = mock.addUser("bob@example.test");
  const samJwt = mock.session(sam).access_token;
  const bobJwt = mock.session(bob).access_token;
  const diary = ["diary:read", "diary:write"];
  const all = [...diary, "workout:read", "workout:write"];
  const grants = [
    { id: "grant-sam-full", clientId: "c1", userId: sam.id, scope: all, metadata: { app: "mike", clientName: "Claude", vaultId: "v-sam-full" }, createdAt: 1_790_000_000 },
    { id: "grant-sam-diary", clientId: "c2", userId: sam.id, scope: diary, metadata: { app: "mike", clientName: "ChatGPT", vaultId: "v-sam-diary" }, createdAt: 1_790_000_001 },
    { id: "grant-sam-read", clientId: "c3", userId: sam.id, scope: ["workout:read"], metadata: { app: "mike", clientName: "Cursor", vaultId: "v-sam-read" }, createdAt: 1_790_000_002 },
    { id: "grant-sam-write", clientId: "c4", userId: sam.id, scope: ["workout:write"], metadata: { app: "mike", clientName: "Other", vaultId: "v-sam-write" }, createdAt: 1_790_000_003 },
    { id: "grant-bob-full", clientId: "c5", userId: bob.id, scope: all, metadata: { app: "mike", clientName: "Bob's agent", vaultId: "v-bob-full" }, createdAt: 1_790_000_004 },
  ];
  const revoked: string[] = [];
  const provider = {
    listUserGrants: async (userId: string) => ({ items: grants.filter((g) => g.userId === userId && !revoked.includes(g.id)) }),
    revokeGrant: async (id: string, userId: string) => {
      if (!grants.some((g) => g.id === id && g.userId === userId)) throw new Error("not yours");
      revoked.push(id);
    },
  };
  const testEnv = { ...E, OAUTH_PROVIDER: provider } as unknown as Env;
  const vaults = (name: string) => E.GRANT_VAULT.get(E.GRANT_VAULT.idFromName(name));
  for (const g of grants) {
    const vaultId = (g.metadata as { vaultId: string }).vaultId;
    await vaults(vaultId).init({ vaultId, refreshToken: "r", accessToken: "a", expiresAt: 9_999_999_999, userId: g.userId, clientName: g.metadata.clientName, createdAt: g.createdAt });
  }
  const call = (path: string, init: RequestInit = {}, token: string | null = samJwt) => {
    const headers = new Headers(init.headers);
    if (token) headers.set("authorization", `Bearer ${token}`);
    return handleGrantsApi(new Request(`https://mike-mcp.test${path}`, { ...init, headers }), testEnv, { fetch: mock.fetch as typeof fetch });
  };
  const send = (path: string, method: "PUT" | "DELETE", body: unknown, token: string | null = samJwt) =>
    call(path, { method, headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }, token);
  return { mock, sam, bob, samJwt, bobJwt, grants, revoked, vaults, call, send };
}

describe("/api/grants/:id/workout auth, ownership and scopes", () => {
  it("requires a verified app token and only ever touches the caller's own grant", async () => {
    const f = await fixture();
    expect((await f.call("/api/grants/grant-sam-full/workout", {}, null)).status).toBe(401);
    expect((await f.call("/api/grants/grant-sam-full/workout", {}, "totally-made-up-token")).status).toBe(401);
    const other = await f.call("/api/grants/grant-bob-full/workout");
    expect(other.status).toBe(404);
    expect(await other.json()).toEqual({ error: "not_found" });
    const otherPut = await f.send("/api/grants/grant-bob-full/workout", "PUT", { summary: SUMMARY });
    expect(otherPut.status).toBe(404);
    expect(await f.vaults("v-bob-full").getWorkoutSummary()).toEqual({ ok: true, summary: null });
    expect((await f.call("/api/grants/grant-bob-full/workout", { method: "DELETE" }, f.samJwt)).status).toBe(404);
  });

  it("checks the grant's own scope: GET and DELETE need workout:write, PUT needs workout:read", async () => {
    const f = await fixture();
    // diary-only grant has neither workout scope
    const diaryGet = await f.call("/api/grants/grant-sam-diary/workout");
    expect(diaryGet.status).toBe(403);
    expect(await diaryGet.json()).toEqual({ error: "insufficient_scope", required_scope: "workout:write" });
    for (const [method, body] of [["PUT", { summary: SUMMARY }], ["DELETE", { request_id: REQUEST }]] as const) {
      const res = await f.send("/api/grants/grant-sam-diary/workout", method, body);
      expect(res.status, method).toBe(403);
      expect(await res.json()).toEqual({ error: "insufficient_scope", required_scope: method === "PUT" ? "workout:read" : "workout:write" });
    }
    // workout:read alone can share a summary, but not see or discard a pending workout
    expect((await f.send("/api/grants/grant-sam-read/workout", "PUT", { summary: SUMMARY })).status).toBe(204);
    expect((await f.call("/api/grants/grant-sam-read/workout")).status).toBe(403);
    expect((await f.send("/api/grants/grant-sam-read/workout", "DELETE", { request_id: REQUEST })).status).toBe(403);
    // workout:write alone can see and discard pending workouts, but not share a summary
    expect((await f.call("/api/grants/grant-sam-write/workout")).status).toBe(200);
    const deniedPut = await f.send("/api/grants/grant-sam-write/workout", "PUT", { summary: SUMMARY });
    expect(deniedPut.status).toBe(403);
    expect(await deniedPut.json()).toEqual({ error: "insufficient_scope", required_scope: "workout:read" });
    expect(await f.vaults("v-sam-write").getWorkoutSummary()).toEqual({ ok: true, summary: null });
  });

  it("returns 405 with Allow for other methods on the workout exchange", async () => {
    const f = await fixture();
    const res = await f.call("/api/grants/grant-sam-full/workout", { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toMatch(/GET, PUT, DELETE/);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("/api/grants/:id/workout contract", () => {
  it("PUT stores the explicitly shared summary; GET returns the pending workout as request_id + text", async () => {
    const f = await fixture();
    expect((await (await f.call("/api/grants/grant-sam-full/workout")).json())).toEqual({ pending: null });

    const put = await f.send("/api/grants/grant-sam-full/workout", "PUT", { summary: `  ${SUMMARY}  ` });
    expect(put.status).toBe(204);
    expect(put.headers.get("cache-control")).toBe("no-store");
    expect(await f.vaults("v-sam-full").getWorkoutSummary()).toEqual({ ok: true, summary: SUMMARY });
    expect(await f.vaults("v-sam-full").getWorkoutPending()).toEqual({ ok: true, pending: null });

    await f.vaults("v-sam-full").queueWorkout({ requestId: REQUEST, text: TEXT });
    const get = await f.call("/api/grants/grant-sam-full/workout");
    expect(get.status).toBe(200);
    expect(get.headers.get("cache-control")).toBe("no-store");
    expect(await get.json()).toEqual({ pending: { request_id: REQUEST, text: TEXT } });
  });

  it("PUT validates JSON and the 4000-char summary; an empty summary stops sharing", async () => {
    const f = await fixture();
    for (const body of [{}, { summary: 42 }, { summary: null }, [], "not json", "{"]) {
      const res = await f.send("/api/grants/grant-sam-full/workout", "PUT", body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await res.json()).toMatchObject({ error: "invalid_summary" });
    }
    expect((await f.send("/api/grants/grant-sam-full/workout", "PUT", { summary: "a".repeat(4001) })).status).toBe(400);
    expect(await f.vaults("v-sam-full").getWorkoutSummary()).toEqual({ ok: true, summary: null });
    expect((await f.send("/api/grants/grant-sam-full/workout", "PUT", { summary: "a".repeat(4000) })).status).toBe(204);
    expect((await f.vaults("v-sam-full").getWorkoutSummary())).toMatchObject({ ok: true, summary: "a".repeat(4000) });
    expect((await f.send("/api/grants/grant-sam-full/workout", "PUT", { summary: "" })).status).toBe(204);
    expect(await f.vaults("v-sam-full").getWorkoutSummary()).toEqual({ ok: true, summary: null });
  });

  it("DELETE discards only the matching pending request_id and is idempotent once nothing is pending", async () => {
    const f = await fixture();
    await f.vaults("v-sam-full").queueWorkout({ requestId: REQUEST, text: TEXT });

    const mismatch = await f.send("/api/grants/grant-sam-full/workout", "DELETE", { request_id: "workout-2026-12-08-b2" });
    expect(mismatch.status).toBe(409);
    expect(await mismatch.json()).toEqual({ error: "request_id_mismatch", pending_request_id: REQUEST });
    expect(await f.vaults("v-sam-full").getWorkoutPending()).toEqual({ ok: true, pending: { requestId: REQUEST, text: TEXT } });

    for (const body of [{}, { request_id: "short" }, { request_id: "has spaces" }, { request_id: 123 }, [REQUEST], "nope"]) {
      const res = await f.send("/api/grants/grant-sam-full/workout", "DELETE", body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await res.json()).toMatchObject({ error: "invalid_request_id" });
    }

    const ok = await f.send("/api/grants/grant-sam-full/workout", "DELETE", { request_id: REQUEST });
    expect(ok.status).toBe(204);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(await f.vaults("v-sam-full").getWorkoutPending()).toEqual({ ok: true, pending: null });
    expect((await f.send("/api/grants/grant-sam-full/workout", "DELETE", { request_id: REQUEST })).status).toBe(204);
  });

  it("revoking the grant clears the shared summary and pending workout, and the workout endpoint is then gone", async () => {
    const f = await fixture();
    await f.send("/api/grants/grant-sam-full/workout", "PUT", { summary: SUMMARY });
    await f.vaults("v-sam-full").queueWorkout({ requestId: REQUEST, text: TEXT });

    const revoke = await f.call("/api/grants/grant-sam-full", { method: "DELETE" });
    expect(revoke.status).toBe(204);
    expect(f.revoked).toEqual(["grant-sam-full"]);
    expect(await f.vaults("v-sam-full").getWorkoutSummary()).toEqual({ ok: false, code: "grant_revoked" });
    expect(await f.vaults("v-sam-full").getWorkoutPending()).toEqual({ ok: false, code: "grant_revoked" });
    expect((await f.call("/api/grants/grant-sam-full/workout")).status).toBe(404);
    expect((await f.send("/api/grants/grant-sam-full/workout", "PUT", { summary: SUMMARY })).status).toBe(404);
    expect((await f.send("/api/grants/grant-sam-full/workout", "DELETE", { request_id: REQUEST })).status).toBe(404);
  });
});

describe("/api/grants/:id/workout CORS and caching", () => {
  it("allows the app's WebView origins (including PUT) and sets no-store on every answer", async () => {
    const f = await fixture();
    for (const origin of ALLOWED_ORIGINS) {
      const pre = await f.call("/api/grants/grant-sam-full/workout", { method: "OPTIONS", headers: { origin, "access-control-request-method": "PUT", "access-control-request-headers": "authorization, content-type" } });
      expect(pre.status, origin).toBe(204);
      expect(pre.headers.get("access-control-allow-origin")).toBe(origin);
      expect(pre.headers.get("access-control-allow-methods")).toMatch(/PUT/);
      expect(pre.headers.get("access-control-allow-headers")).toMatch(/content-type/);
      // OPTIONS is preflight and does not need a token
      expect(pre.headers.get("access-control-allow-origin")).not.toBeNull();

      const res = await f.call("/api/grants/grant-sam-full/workout", { headers: { origin } });
      expect(res.status, origin).toBe(200);
      expect(res.headers.get("access-control-allow-origin")).toBe(origin);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("vary")).toMatch(/Origin/);
    }
  });

  it("refuses every other origin, even with a valid token, and still marks errors no-store", async () => {
    const f = await fixture();
    for (const origin of ["https://evil.example", "http://localhost:3000", "capacitor://evil", "null"]) {
      const res = await f.call("/api/grants/grant-sam-full/workout", { headers: { origin } });
      expect(res.status, origin).toBe(403);
      expect(res.headers.get("access-control-allow-origin"), origin).toBeNull();
      const pre = await f.call("/api/grants/grant-sam-full/workout", { method: "OPTIONS", headers: { origin, "access-control-request-method": "PUT" } });
      expect(pre.headers.get("access-control-allow-origin"), origin).toBeNull();
    }
    const unauth = await f.call("/api/grants/grant-sam-full/workout", { headers: { origin: "capacitor://localhost" } }, null);
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("access-control-allow-origin")).toBe("capacitor://localhost");
    expect(unauth.headers.get("cache-control")).toBe("no-store");
  });
});
