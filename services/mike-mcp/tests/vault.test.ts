import { env, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GrantVault, READ_LIMIT_PER_DAY, WRITE_LIMIT_PER_HOUR } from "../src/vault";
import { SupabaseMock } from "./support/supabase-mock";

let mock: SupabaseMock;
beforeEach(() => {
  mock = new SupabaseMock();
  vi.stubGlobal("fetch", mock.fetch);
});
afterEach(() => vi.unstubAllGlobals());

async function newVault(name: string, expiresInSec = 3600) {
  const user = mock.addUser(`${name}@example.test`);
  const s = mock.session(user);
  const stub = env.GRANT_VAULT.get(env.GRANT_VAULT.idFromName(name));
  await stub.init({ vaultId: name, refreshToken: s.refresh_token, accessToken: s.access_token, expiresAt: Math.floor(Date.now() / 1000) + expiresInSec, userId: user.id, clientName: "Claude", createdAt: 1 });
  return { stub, user, s };
}

describe("GrantVault: the refresh token, encrypted, rotated and persisted", () => {
  it("stores the refresh token AES-GCM encrypted, never in the clear", async () => {
    const { stub, s } = await newVault("enc");
    const stored = await runInDurableObject(stub, async (_i: GrantVault, state) => JSON.stringify([...(await state.storage.list()).entries()]));
    expect(stored).not.toContain(s.refresh_token);
    expect(stored).not.toContain(s.access_token);
    expect(stored).toMatch(/v1\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+/);
  });

  it("serves the cached access token without calling Supabase while it is valid", async () => {
    const { stub, s } = await newVault("cache");
    const got = await stub.getSession();
    expect(got).toMatchObject({ ok: true, accessToken: s.access_token });
    expect(mock.requests.filter((r) => r.path.includes("/auth/"))).toHaveLength(0);
  });

  it("refreshes when expired, persists the ROTATED refresh token, and keeps working across refreshes", async () => {
    const { stub, user, s } = await newVault("rotate", 10); // expires inside the 60 s skew
    const first = await stub.getSession();
    if (!first.ok) throw new Error("refresh failed");
    expect(first.accessToken).not.toBe(s.access_token);
    expect(first.userId).toBe(user.id);
    expect(mock.refreshTokens.has(s.refresh_token)).toBe(false); // old one is dead (rotation)
    const second = await stub.getSession({ force: true }); // would fail if the rotated token were not persisted
    expect(second).toMatchObject({ ok: true });
    if (second.ok) expect(second.accessToken).not.toBe(first.accessToken);
    expect(mock.requests.filter((r) => r.path === "/auth/v1/token")).toHaveLength(2);
  });

  it("single-flights concurrent refreshes so a rotated token is never raced", async () => {
    const { stub } = await newVault("flight", 10);
    const results = await Promise.all([stub.getSession(), stub.getSession(), stub.getSession()]);
    expect(new Set(results.map((r) => (r.ok ? r.accessToken : "fail"))).size).toBe(1);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(mock.requests.filter((r) => r.path === "/auth/v1/token")).toHaveLength(1);
  });

  it("a dead refresh token revokes the grant for good", async () => {
    const { stub, s } = await newVault("dead", 10);
    mock.refreshTokens.delete(s.refresh_token); // revoked at Supabase
    expect(await stub.getSession()).toMatchObject({ ok: false, terminal: true, code: "refresh_token_not_found" });
    mock.refreshTokens.set(s.refresh_token, "x"); // even if it came back, the vault stays revoked
    expect(await stub.getSession()).toMatchObject({ ok: false, terminal: true, code: "grant_revoked" });
  });

  it("destroy forgets everything", async () => {
    const { stub } = await newVault("gone");
    await stub.destroy();
    expect(await stub.getSession()).toMatchObject({ ok: false, code: "grant_revoked" });
    expect(await stub.info()).toBeNull();
  });

  it("records the bound grant id and last-used time for the app's connected-agents list", async () => {
    const { stub } = await newVault("info");
    await stub.bindGrant("grant-xyz");
    await stub.touch(1_700_000_000_000);
    expect(await stub.info()).toEqual({ clientName: "Claude", grantId: "grant-xyz", createdAt: 1, lastUsedAt: 1_700_000_000_000 });
  });
});

describe("read cap: 300 per UTC day per grant", () => {
  it("allows exactly the daily limit, refuses until 00:00 UTC with the wait, then resets", async () => {
    expect(READ_LIMIT_PER_DAY).toBe(300);
    const { stub } = await newVault("reads");
    const t0 = Date.parse("2026-12-09T12:00:00Z");
    for (let i = 0; i < 300; i++) expect((await stub.consumeRead({ now: t0 + i })).ok, `read ${i + 1}`).toBe(true);
    const denied = await stub.consumeRead({ now: t0 + 400 });
    expect(denied).toMatchObject({ ok: false, remaining: 0 });
    expect(denied.retryAfterSec).toBe(Math.ceil((Date.parse("2026-12-10T00:00:00Z") - (t0 + 400)) / 1000));
    expect((await stub.consumeRead({ now: Date.parse("2026-12-10T00:00:00Z") })).ok).toBe(true); // a new day, a new allowance
  });

  it("is separate from the write limit, and a read stamps last-used", async () => {
    const { stub } = await newVault("reads-sep");
    const t0 = Date.parse("2026-12-09T12:00:00Z");
    for (let i = 0; i < 60; i++) await stub.consumeWrite({ now: t0 + i });
    expect((await stub.consumeWrite({ now: t0 + 100 })).ok).toBe(false);
    expect((await stub.consumeRead({ now: t0 + 200 })).ok).toBe(true);
    expect((await stub.info())?.lastUsedAt).toBe(t0 + 200);
  });
});

describe("write rate limit: 60 per hour per grant", () => {
  it("allows exactly 60, then refuses with a retry time, then slides", async () => {
    expect(WRITE_LIMIT_PER_HOUR).toBe(60);
    const { stub } = await newVault("rate");
    const t0 = 1_800_000_000_000;
    for (let i = 0; i < 60; i++) expect((await stub.consumeWrite({ now: t0 + i * 1000 })).ok, `write ${i + 1}`).toBe(true);
    const denied = await stub.consumeWrite({ now: t0 + 61_000 });
    expect(denied).toMatchObject({ ok: false, remaining: 0 });
    expect(denied.retryAfterSec).toBe(3600 - 61); // until the first write ages out
    expect((await stub.consumeWrite({ now: t0 + 3_600_000 + 1 })).ok).toBe(true); // first slot freed
    expect((await stub.consumeWrite({ now: t0 + 3_600_000 + 2 })).ok).toBe(false); // but only one
  });

  it("limits each grant separately", async () => {
    const a = await newVault("rate-a");
    const b = await newVault("rate-b");
    for (let i = 0; i < 60; i++) await a.stub.consumeWrite();
    expect((await a.stub.consumeWrite()).ok).toBe(false);
    expect((await b.stub.consumeWrite()).ok).toBe(true);
  });
});
