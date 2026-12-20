import { describe, expect, it } from "vitest";
import { harness } from "./support/harness";

const REQUEST = "workout-2026-12-08-a1";
const TEXT = "Bench press 3x8 60kg; Squat 3x5 80kg";

describe("workout tools: scopes and budgets", () => {
  it("a diary-only grant cannot read or queue workouts, and spends no budget", async () => {
    const h = await harness({ scopes: ["diary:read", "diary:write"] });
    const read = await h.call("get_workout");
    expect(read.isError).toBe(true);
    expect(read.data).toMatchObject({ error: "insufficient_scope", required_scope: "workout:read" });
    const write = await h.call("log_workout", { request_id: REQUEST, text: TEXT });
    expect(write.isError).toBe(true);
    expect(write.data).toMatchObject({ error: "insufficient_scope", required_scope: "workout:write" });
    expect(h.budget.calls).toBe(0);
    expect(h.reads.calls).toBe(0);
    expect(h.workout).toEqual({ summary: null, pending: null, revoked: false });
  });

  it("workout:read can read the shared summary but cannot queue a workout", async () => {
    const h = await harness({ scopes: ["workout:read"] });
    h.workout.summary = "Upper body: Bench press 3x8 60kg";
    const read = await h.call("get_workout");
    expect(read.isError).toBe(false);
    expect(read.data).toEqual({ summary: "Upper body: Bench press 3x8 60kg" });
    const write = await h.call("log_workout", { request_id: REQUEST, text: TEXT });
    expect(write.data).toMatchObject({ error: "insufficient_scope", required_scope: "workout:write" });
    expect(h.workout.pending).toBeNull();
  });

  it("workout:write can queue but cannot read the shared summary", async () => {
    const h = await harness({ scopes: ["workout:write"] });
    h.workout.summary = "Upper body: Bench press 3x8 60kg";
    const read = await h.call("get_workout");
    expect(read.data).toMatchObject({ error: "insufficient_scope", required_scope: "workout:read" });
    const write = await h.call("log_workout", { request_id: REQUEST, text: TEXT });
    expect(write.isError).toBe(false);
    expect(h.workout.pending).toEqual({ requestId: REQUEST, text: TEXT });
  });

  it("workout reads spend the daily read budget and workout writes spend the hourly write budget", async () => {
    const reads = await harness({ scopes: ["workout:read"], readLimit: 0, readRetryAfterSec: 77 });
    const r = await reads.call("get_workout");
    expect(r.isError).toBe(true);
    expect(r.data).toMatchObject({ error: "rate_limited", scope: "reads", retry_after: 77 });

    const writes = await harness({ scopes: ["workout:write"], limit: 0 });
    const w = await writes.call("log_workout", { request_id: REQUEST, text: TEXT });
    expect(w.isError).toBe(true);
    expect(w.data).toMatchObject({ error: "rate_limited", scope: "writes", retry_after: 90 });
    expect(writes.workout.pending).toBeNull();
  });

  it("a revoked grant is told to reconnect for both tools", async () => {
    const h = await harness({ scopes: ["workout:read", "workout:write"] });
    h.workout.revoked = true;
    for (const [name, args] of [["get_workout", {}], ["log_workout", { request_id: REQUEST, text: TEXT }]] as const) {
      const r = await h.call(name, args as never);
      expect(r.isError, name).toBe(true);
      expect(r.data, name).toMatchObject({ error: "reconnect_required" });
    }
  });
});

describe("get_workout reads one explicit summary only", () => {
  it("returns null with a plain note when nothing has been shared, even when a workout is pending", async () => {
    const h = await harness({ scopes: ["workout:read", "workout:write"] });
    await h.call("log_workout", { request_id: REQUEST, text: TEXT });
    const r = await h.call("get_workout");
    expect(r.isError).toBe(false);
    expect(r.data).toMatchObject({ summary: null, note: expect.stringContaining("not shared") });
    expect(JSON.stringify(r.data)).not.toContain(TEXT);
  });

  it("returns exactly the shared summary, with no diary read", async () => {
    const h = await harness({ scopes: ["workout:read"] });
    h.workout.summary = "Upper body\nBench press 3x8 60kg\nRow 3x10 45kg";
    const r = await h.call("get_workout");
    expect(r.data).toEqual({ summary: "Upper body\nBench press 3x8 60kg\nRow 3x10 45kg" });
    expect(h.mock.requests).toHaveLength(0);
    expect(h.reads.calls).toBe(1);
  });
});

describe("log_workout queues one workout for review, idempotently and without overwrite", () => {
  it("queues today's workout and reports that nothing is saved until the person approves it", async () => {
    const h = await harness({ scopes: ["workout:write"] });
    const r = await h.call("log_workout", { request_id: REQUEST, text: `  ${TEXT}  ` });
    expect(r.isError).toBe(false);
    expect(r.data).toMatchObject({ queued: true, already_queued: false, request_id: REQUEST, message: expect.stringMatching(/approve/i) });
    expect(h.workout.pending).toEqual({ requestId: REQUEST, text: TEXT }); // trimmed
    expect(h.mock.requests).toHaveLength(0); // device-local vault only: no database
  });

  it("a retry with the same request_id and text is an idempotent replay and adds nothing twice", async () => {
    const h = await harness({ scopes: ["workout:write"] });
    await h.call("log_workout", { request_id: REQUEST, text: TEXT });
    const again = await h.call("log_workout", { request_id: REQUEST, text: TEXT });
    expect(again.isError).toBe(false);
    expect(again.data).toMatchObject({ queued: true, already_queued: true, request_id: REQUEST });
    expect(h.workout.pending).toEqual({ requestId: REQUEST, text: TEXT });
  });

  it("never overwrites a pending workout with a different request_id", async () => {
    const h = await harness({ scopes: ["workout:write"] });
    await h.call("log_workout", { request_id: REQUEST, text: TEXT });
    const second = await h.call("log_workout", { request_id: "workout-2026-12-08-b2", text: "Deadlift 3x5 100kg" });
    expect(second.isError).toBe(true);
    expect(second.data).toMatchObject({ error: "pending_exists", pending_request_id: REQUEST });
    expect(h.workout.pending).toEqual({ requestId: REQUEST, text: TEXT });
  });

  it("refuses the same request_id for different text and leaves the pending workout alone", async () => {
    const h = await harness({ scopes: ["workout:write"] });
    await h.call("log_workout", { request_id: REQUEST, text: TEXT });
    const reused = await h.call("log_workout", { request_id: REQUEST, text: "Deadlift 3x5 100kg" });
    expect(reused.isError).toBe(true);
    expect(reused.data).toMatchObject({ error: "request_id_reused", pending_request_id: REQUEST });
    expect(h.workout.pending).toEqual({ requestId: REQUEST, text: TEXT });
  });

  it("validates text (1 to 500 chars) and request_id (8 to 64 safe characters)", async () => {
    const h = await harness({ scopes: ["workout:write"] });
    const ok500 = "a".repeat(500);
    expect((await h.call("log_workout", { request_id: REQUEST, text: ok500 })).isError).toBe(false);
    expect(h.workout.pending?.text.length).toBe(500);

    for (const [request_id, text] of [
      ["short", "Bench press 3x8 60kg"],
      ["has spaces in it", "Bench press 3x8 60kg"],
      ["x".repeat(65), "Bench press 3x8 60kg"],
      ["workout-valid-id", ""],
      ["workout-valid-id", "   "],
      ["workout-valid-id", "a".repeat(501)],
    ] as const) {
      const r = await h.call("log_workout", { request_id, text });
      expect(r.isError, `${request_id} / ${text.length}`).toBe(true);
    }
    expect(h.workout.pending).toEqual({ requestId: REQUEST, text: ok500 });
  });
});
