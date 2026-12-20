import { env, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GrantVault } from "../src/vault";
import { SupabaseMock } from "./support/supabase-mock";

let mock: SupabaseMock;
beforeEach(() => {
  mock = new SupabaseMock();
  vi.stubGlobal("fetch", mock.fetch);
});
afterEach(() => vi.unstubAllGlobals());

const REQUEST = "workout-2026-12-08-a1";
const TEXT = "Bench press 3x8 60kg";
const SUMMARY = "Upper body: Bench press 3x8 60kg; Row 3x10 45kg";

async function newVault(name: string) {
  const user = mock.addUser(`${name}@example.test`);
  const s = mock.session(user);
  const stub = env.GRANT_VAULT.get(env.GRANT_VAULT.idFromName(name));
  await stub.init({ vaultId: name, refreshToken: s.refresh_token, accessToken: s.access_token, expiresAt: Math.floor(Date.now() / 1000) + 3600, userId: user.id, clientName: "Claude", createdAt: 1 });
  return { stub, user };
}

describe("GrantVault workout exchange: encrypted, bounded and grant-scoped", () => {
  it.each(["workoutPending", "reviewedRequests"])("preserves unreadable %s without replacing a pending request", async key => {
    const { stub } = await newVault("bad-" + key);
    const args = { requestId: REQUEST, text: TEXT };
    await stub.queueWorkout(args);
    await runInDurableObject(stub, (_i: GrantVault, state) => state.storage.put(key, "unreadable"));
    expect(await stub.discardWorkout(REQUEST)).toEqual({ ok: false, code: "storage_error" });
    expect(await runInDurableObject(stub, (_i: GrantVault, state) => state.storage.get(key))).toBe("unreadable");
    if (key === "workoutPending") expect(await stub.queueWorkout(args)).toEqual({ ok: false, code: "storage_error" });
  });

  it("charges the write budget only for the first queue", async () => {
    const { stub } = await newVault("replay-budget");
    const args = { requestId: REQUEST, text: TEXT };
    await stub.queueWorkout(args);
    await stub.queueWorkout(args);
    await stub.queueWorkout({ ...args, text: "different" });
    expect((await stub.consumeWrite({ limit: 2 })).ok).toBe(true);
  });

  it("stores the shared summary encrypted and returns it, or null when nothing is shared", async () => {
    const { stub } = await newVault("workout-summary");
    expect(await stub.getWorkoutSummary()).toEqual({ ok: true, summary: null });
    expect(await stub.setWorkoutSummary(SUMMARY)).toEqual({ ok: true });
    expect(await stub.getWorkoutSummary()).toEqual({ ok: true, summary: SUMMARY });

    const stored = await runInDurableObject(stub, async (_i: GrantVault, state) => JSON.stringify([...(await state.storage.list()).entries()]));
    expect(stored).not.toContain(SUMMARY);
    expect(stored).toContain("workoutSummary");
    expect(stored).toMatch(/v1\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+/);
  });

  it("clears the summary when asked to stop sharing, and refuses one over 4000 chars without overwriting", async () => {
    const { stub } = await newVault("workout-summary-clear");
    await stub.setWorkoutSummary(SUMMARY);
    expect(await stub.setWorkoutSummary("a".repeat(4001))).toEqual({ ok: false, code: "invalid_summary" });
    expect(await stub.getWorkoutSummary()).toEqual({ ok: true, summary: SUMMARY });
    expect(await stub.setWorkoutSummary("a".repeat(4000))).toEqual({ ok: true });
    expect(await stub.setWorkoutSummary("")).toEqual({ ok: true });
    expect(await stub.getWorkoutSummary()).toEqual({ ok: true, summary: null });
    await stub.setWorkoutSummary(SUMMARY);
    expect(await stub.setWorkoutSummary(null)).toEqual({ ok: true });
    expect(await stub.getWorkoutSummary()).toEqual({ ok: true, summary: null });
  });

  it("queues one pending workout encrypted, replays the same request id, and never overwrites", async () => {
    const { stub } = await newVault("workout-pending");
    expect(await stub.getWorkoutPending()).toEqual({ ok: true, pending: null });
    expect(await stub.queueWorkout({ requestId: REQUEST, text: `  ${TEXT}  ` })).toEqual({ ok: true, state: "queued", pending: { requestId: REQUEST, text: TEXT } });
    expect(await stub.getWorkoutPending()).toEqual({ ok: true, pending: { requestId: REQUEST, text: TEXT } });

    const stored = await runInDurableObject(stub, async (_i: GrantVault, state) => JSON.stringify([...(await state.storage.list()).entries()]));
    expect(stored).not.toContain(TEXT);
    expect(stored).not.toContain(REQUEST);

    // idempotent replay: same request_id and text
    expect(await stub.queueWorkout({ requestId: REQUEST, text: TEXT })).toEqual({ ok: true, state: "already_queued", pending: { requestId: REQUEST, text: TEXT } });
    // same request_id, different workout: refused
    expect(await stub.queueWorkout({ requestId: REQUEST, text: "Deadlift 3x5 100kg" })).toEqual({ ok: false, code: "request_id_reused", pending: { requestId: REQUEST, text: TEXT } });
    // different request_id while one is waiting: refused, no overwrite
    expect(await stub.queueWorkout({ requestId: "workout-2026-12-08-b2", text: "Deadlift 3x5 100kg" })).toEqual({ ok: false, code: "pending_exists", pending: { requestId: REQUEST, text: TEXT } });
    expect(await stub.getWorkoutPending()).toEqual({ ok: true, pending: { requestId: REQUEST, text: TEXT } });
  });

  it("validates the pending workout text (1 to 500) and safe request_id at the vault too", async () => {
    const { stub } = await newVault("workout-validate");
    expect(await stub.queueWorkout({ requestId: "short", text: TEXT })).toEqual({ ok: false, code: "invalid_request" });
    expect(await stub.queueWorkout({ requestId: "bad id with spaces", text: TEXT })).toEqual({ ok: false, code: "invalid_request" });
    expect(await stub.queueWorkout({ requestId: "x".repeat(65), text: TEXT })).toEqual({ ok: false, code: "invalid_request" });
    expect(await stub.queueWorkout({ requestId: REQUEST, text: "   " })).toEqual({ ok: false, code: "invalid_request" });
    expect(await stub.queueWorkout({ requestId: REQUEST, text: "a".repeat(501) })).toEqual({ ok: false, code: "invalid_request" });
    expect(await stub.getWorkoutPending()).toEqual({ ok: true, pending: null });
    expect(await stub.queueWorkout({ requestId: REQUEST, text: "a".repeat(500) })).toMatchObject({ ok: true, state: "queued" });
  });

  it("discards only the matching pending request_id and is idempotent when nothing is waiting", async () => {
    const { stub } = await newVault("workout-discard");
    expect(await stub.discardWorkout(REQUEST)).toEqual({ ok: true, discarded: false });
    await stub.queueWorkout({ requestId: REQUEST, text: TEXT });
    expect(await stub.discardWorkout("workout-2026-12-08-b2")).toEqual({ ok: false, code: "request_id_mismatch", pending: { requestId: REQUEST, text: TEXT } });
    expect(await stub.discardWorkout(REQUEST)).toEqual({ ok: true, discarded: true });
    expect(await stub.getWorkoutPending()).toEqual({ ok: true, pending: null });
    expect(await stub.discardWorkout(REQUEST)).toEqual({ ok: true, discarded: false });
    expect(await stub.discardWorkout("short")).toEqual({ ok: false, code: "invalid_request" });
  });

  it("serializes simultaneous suggestions and blocks replays after dismissal", async () => {
    const { stub } = await newVault("concurrent");
    const results = await Promise.all([REQUEST, "second-request"].map(requestId => stub.queueWorkout({ requestId, text: TEXT })));
    expect(results.filter(r => r.ok)).toHaveLength(1);
    expect(results.filter(r => !r.ok && r.code === "pending_exists")).toHaveLength(1);
    const winner = results.find(r => r.ok)!;
    await stub.discardWorkout(winner.pending.requestId);
    expect(await stub.queueWorkout(winner.pending)).toEqual({ ok: false, code: "already_reviewed" });
    expect(await stub.getWorkoutPending()).toEqual({ ok: true, pending: null });
  });

  it("revoking the grant clears the summary and any pending workout for good", async () => {
    const { stub } = await newVault("workout-revoke");
    await stub.setWorkoutSummary(SUMMARY);
    await stub.queueWorkout({ requestId: REQUEST, text: TEXT });
    await stub.destroy();
    expect(await stub.getWorkoutSummary()).toEqual({ ok: false, code: "grant_revoked" });
    expect(await stub.getWorkoutPending()).toEqual({ ok: false, code: "grant_revoked" });
    expect(await stub.setWorkoutSummary(SUMMARY)).toEqual({ ok: false, code: "grant_revoked" });
    expect(await stub.queueWorkout({ requestId: REQUEST, text: TEXT })).toEqual({ ok: false, code: "grant_revoked" });
    expect(await stub.discardWorkout(REQUEST)).toEqual({ ok: false, code: "grant_revoked" });
    const stored = await runInDurableObject(stub, async (_i: GrantVault, state) => JSON.stringify([...(await state.storage.list()).entries()]));
    expect(stored).not.toContain("workoutSummary");
    expect(stored).not.toContain("workoutPending");
  });
});
