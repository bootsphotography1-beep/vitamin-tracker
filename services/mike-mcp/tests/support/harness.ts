import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { GrantProps } from "../../src/env";
import { createMikeServer } from "../../src/server";
import { createDiaryDb } from "../../src/supabase/rest";
import { registerMikeTools, type ToolContext } from "../../src/tools";
import type { Budget } from "../../src/vault";
import type { WorkoutPending, WorkoutQueueResult, WorkoutSummaryRead } from "../../src/workout";
import { SupabaseMock, type MockUser } from "./supabase-mock";

let uuidCounter = 0; // shared across harnesses so two connections never mint the same id

export interface Harness {
  mock: SupabaseMock;
  user: MockUser;
  client: Client;
  ctx: ToolContext;
  props: GrantProps;
  budget: { calls: number; limit: number };
  reads: { calls: number; limit: number; retryAfterSec: number };
  workout: { summary: string | null; pending: WorkoutPending | null; revoked: boolean };
  setNow(iso: string): void;
  call(name: string, args?: Record<string, unknown>): Promise<{ isError: boolean; data: any; text: string }>;
}

/** The real MCP server + tools + REST layer wired to the Supabase mock, talking over an in-memory MCP transport. */
export async function harness(opts: { scopes?: GrantProps["scopes"]; grantId?: string; now?: string; user?: MockUser; mock?: SupabaseMock; limit?: number; readLimit?: number; readRetryAfterSec?: number } = {}): Promise<Harness> {
  const mock = opts.mock ?? new SupabaseMock();
  const user = opts.user ?? mock.addUser("sam@example.test");
  const session = mock.session(user);
  let now = new Date(opts.now ?? "2026-12-08T12:30:00Z");
  const budget = { calls: 0, limit: opts.limit ?? 60 };
  const reads = { calls: 0, limit: opts.readLimit ?? 100_000, retryAfterSec: opts.readRetryAfterSec ?? 3600 };
  const workout: Harness["workout"] = { summary: null, pending: null, revoked: false };
  const props: GrantProps = {
    userId: user.id,
    email: user.email,
    clientName: "Claude",
    scopes: opts.scopes ?? ["diary:read", "diary:write"],
    vaultId: "vault-test",
    grantId: opts.grantId ?? "grant-A",
  };
  const ctx: ToolContext = {
    props,
    db: createDiaryDb({ url: "https://supabase.test", anonKey: "anon" }, user.id, async () => ({ accessToken: session.access_token }), mock.fetch as typeof fetch),
    vault: {
      async consumeWrite(): Promise<Budget> {
        budget.calls += 1;
        return budget.calls > budget.limit ? { ok: false, remaining: 0, retryAfterSec: 90 } : { ok: true, remaining: budget.limit - budget.calls, retryAfterSec: 0 };
      },
      async consumeRead(): Promise<Budget> {
        reads.calls += 1;
        return reads.calls > reads.limit ? { ok: false, remaining: 0, retryAfterSec: reads.retryAfterSec } : { ok: true, remaining: reads.limit - reads.calls, retryAfterSec: 0 };
      },
      async getWorkoutSummary(): Promise<WorkoutSummaryRead> {
        return workout.revoked ? { ok: false, code: "grant_revoked" } : { ok: true, summary: workout.summary };
      },
      async queueWorkout(args: { requestId: string; text: string }): Promise<WorkoutQueueResult> {
        if (workout.revoked) return { ok: false, code: "grant_revoked" };
        const text = args.text.trim();
        if (!/^[A-Za-z0-9_-]{8,64}$/.test(args.requestId) || text.length === 0 || text.length > 500) return { ok: false, code: "invalid_request" };
        if (workout.pending) {
          if (workout.pending.requestId !== args.requestId) return { ok: false, code: "pending_exists", pending: workout.pending };
          if (workout.pending.text !== text) return { ok: false, code: "request_id_reused", pending: workout.pending };
          return { ok: true, state: "already_queued", pending: workout.pending };
        }
        const budget = await this.consumeWrite();
        if (!budget.ok) return { ok: false, code: "rate_limited", budget };
        workout.pending = { requestId: args.requestId, text };
        return { ok: true, state: "queued", pending: workout.pending };
      },
    },
    now: () => now,
    uuid: () => `00000000-0000-4000-8000-${String(++uuidCounter).padStart(12, "0")}`,
  };
  const server = createMikeServer();
  registerMikeTools(server, ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return {
    mock,
    user,
    client,
    ctx,
    props,
    budget,
    reads,
    workout,
    setNow: (iso) => {
      now = new Date(iso);
    },
    async call(name, args = {}) {
      try {
        const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; structuredContent?: unknown; content: { type: string; text: string }[] };
        return { isError: !!res.isError, data: res.structuredContent, text: res.content[0]?.text ?? "" };
      } catch (error) {
        // the SDK may reject schema-invalid input as a protocol error instead of an isError result
        return { isError: true, data: { error: "invalid_input" }, text: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}
