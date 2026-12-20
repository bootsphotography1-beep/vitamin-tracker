/**
 * GrantVault: one Durable Object per OAuth grant. It is the only place a person's Supabase refresh token lives.
 *
 *  - The refresh token (and the cached access token) are stored AES-GCM encrypted with TOKEN_ENC_KEY, bound to the vault id.
 *  - Supabase rotates the refresh token on every use, so refreshing happens HERE, single-flight, and the rotated token is
 *    persisted before anything is returned. (The OAuth provider's encrypted props cannot be rewritten after the grant is
 *    issued, which is why props alone are not enough.)
 *  - It also holds the per-grant budgets (60 writes an hour, 300 reads a day) and the "last used" time shown in the app's
 *    connected-agents list. Every budget check stamps "last used", so a tool call makes one budget call, not two.
 *  - The workout exchange lives here too: one summary the person explicitly shared, and one workout an agent queued for them
 *    to review. Both are encrypted with TOKEN_ENC_KEY and bound to this vault, and both vanish when the grant is revoked.
 */
import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import { devFakeUser } from "./env";
import { decryptString, encryptString } from "./util/crypto";
import { refreshSession, SupabaseAuthError, type SupabaseSession } from "./supabase/auth";
import { READ_LIMIT_PER_DAY, WRITE_LIMIT_PER_HOUR, type Budget } from "./limits";
import {
  isWorkoutRequestId,
  WORKOUT_SUMMARY_MAX,
  WORKOUT_TEXT_MAX,
  type WorkoutDiscardResult,
  type WorkoutPending,
  type WorkoutPendingRead,
  type WorkoutQueueResult,
  type WorkoutSummaryRead,
  type WorkoutSummaryWrite,
} from "./workout";

export { READ_LIMIT_PER_DAY, WRITE_LIMIT_PER_HOUR, type Budget } from "./limits";

const HOUR_MS = 3_600_000;
const SKEW_SECONDS = 60;

export interface VaultInit {
  vaultId: string;
  refreshToken: string;
  accessToken: string;
  /** Unix seconds. */
  expiresAt: number;
  userId: string;
  clientName: string;
  createdAt: number;
  /** Dev-only fake session (see devFakeUser): never refreshed, never talks to Supabase Auth. */
  fake?: boolean;
}

export interface VaultInfo {
  clientName: string;
  grantId: string | null;
  createdAt: number;
  lastUsedAt: number | null;
}

/** Returned (not thrown): an exception thrown across a Durable Object RPC call loses its class. */
export type SessionResult =
  | { ok: true; accessToken: string; userId: string }
  | { ok: false; status: number; code: string; terminal: boolean };


export class GrantVault extends DurableObject<Env> {
  private refreshing: Promise<SessionResult> | null = null;

  /** Called once, at consent approval, with the session the person just signed in with. */
  async init(args: VaultInit): Promise<void> {
    const s = this.ctx.storage;
    await s.deleteAll();
    await s.put({
      vaultId: args.vaultId,
      rt: await encryptString(this.env.TOKEN_ENC_KEY, args.refreshToken, args.vaultId),
      at: await encryptString(this.env.TOKEN_ENC_KEY, args.accessToken, args.vaultId),
      exp: args.expiresAt,
      userId: args.userId,
      clientName: args.clientName,
      createdAt: args.createdAt,
      fake: args.fake === true,
    });
  }

  async bindGrant(grantId: string): Promise<void> {
    await this.ctx.storage.put("grantId", grantId);
  }

  async info(): Promise<VaultInfo | null> {
    const g = await this.ctx.storage.get(["clientName", "grantId", "createdAt", "lastUsedAt"]);
    if (!g.get("clientName")) return null;
    return {
      clientName: String(g.get("clientName")),
      grantId: (g.get("grantId") as string | undefined) ?? null,
      createdAt: Number(g.get("createdAt") ?? 0),
      lastUsedAt: (g.get("lastUsedAt") as number | undefined) ?? null,
    };
  }

  async touch(now = Date.now()): Promise<void> {
    await this.ctx.storage.put("lastUsedAt", now);
  }

  /** A valid access token for the person, refreshing (and persisting the rotated refresh token) when needed. */
  async getSession(opts: { force?: boolean; now?: number } = {}): Promise<SessionResult> {
    const nowSec = Math.floor((opts.now ?? Date.now()) / 1000);
    const g = await this.ctx.storage.get(["vaultId", "rt", "at", "exp", "userId", "revoked", "fake"]);
    const vaultId = g.get("vaultId") as string | undefined;
    const userId = g.get("userId") as string | undefined;
    if (!vaultId || !userId || g.get("revoked")) return { ok: false, status: 401, code: "grant_revoked", terminal: true };

    if (g.get("fake") === true && devFakeUser(this.env)) return { ok: true, accessToken: "dev-fake-access-token", userId };

    const exp = Number(g.get("exp") ?? 0);
    if (!opts.force && exp - SKEW_SECONDS > nowSec) {
      return { ok: true, accessToken: await decryptString(this.env.TOKEN_ENC_KEY, g.get("at") as string, vaultId), userId };
    }
    // Single flight: concurrent tool calls share one refresh, so the rotated token is never raced.
    this.refreshing ??= this.refresh(vaultId, userId, g.get("rt") as string, nowSec).finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async refresh(vaultId: string, userId: string, encryptedRefresh: string, nowSec: number): Promise<SessionResult> {
    const refreshToken = await decryptString(this.env.TOKEN_ENC_KEY, encryptedRefresh, vaultId);
    let session: SupabaseSession;
    try {
      session = await refreshSession({ url: this.env.SUPABASE_URL, anonKey: this.env.SUPABASE_ANON_KEY }, refreshToken, fetch, nowSec);
    } catch (error) {
      if (error instanceof SupabaseAuthError) {
        if (error.terminal) await this.ctx.storage.put("revoked", true);
        return { ok: false, status: error.status, code: error.code, terminal: error.terminal };
      }
      return { ok: false, status: 502, code: "auth_unreachable", terminal: false };
    }
    if (session.userId !== userId) {
      await this.ctx.storage.put("revoked", true);
      return { ok: false, status: 401, code: "user_mismatch", terminal: true };
    }
    // Persist the ROTATED refresh token before handing anything back.
    await this.ctx.storage.put({
      rt: await encryptString(this.env.TOKEN_ENC_KEY, session.refreshToken, vaultId),
      at: await encryptString(this.env.TOKEN_ENC_KEY, session.accessToken, vaultId),
      exp: session.expiresAt,
    });
    return { ok: true, accessToken: session.accessToken, userId };
  }

  /**
   * Sliding-window write limit: at most `limit` writes in any rolling hour. Every call also stamps "last used", so the tools
   * need no separate touch call (one Durable Object request fewer per tool call).
   */
  async consumeWrite(opts: { limit?: number; now?: number } = {}): Promise<Budget> {
    const limit = opts.limit ?? WRITE_LIMIT_PER_HOUR;
    const now = opts.now ?? Date.now();
    const stamps = ((await this.ctx.storage.get<number[]>("writes")) ?? []).filter((t) => now - t < HOUR_MS);
    if (stamps.length >= limit) {
      await this.ctx.storage.put("lastUsedAt", now);
      return { ok: false, remaining: 0, retryAfterSec: Math.max(1, Math.ceil((stamps[0] + HOUR_MS - now) / 1000)) };
    }
    stamps.push(now);
    await this.ctx.storage.put({ writes: stamps, lastUsedAt: now });
    return { ok: true, remaining: limit - stamps.length, retryAfterSec: 0 };
  }

  /**
   * Daily read cap: at most `limit` reads per UTC day. When it is spent, `retryAfterSec` is the time until the day resets.
   * Stamps "last used" too.
   */
  async consumeRead(opts: { limit?: number; now?: number } = {}): Promise<Budget> {
    const limit = opts.limit ?? READ_LIMIT_PER_DAY;
    const now = opts.now ?? Date.now();
    const day = new Date(now).toISOString().slice(0, 10);
    const stored = await this.ctx.storage.get<{ day: string; count: number }>("reads");
    const used = stored?.day === day ? stored.count : 0;
    if (used >= limit) {
      await this.ctx.storage.put("lastUsedAt", now);
      const nextDay = Date.parse(`${day}T00:00:00.000Z`) + 86_400_000;
      return { ok: false, remaining: 0, retryAfterSec: Math.max(1, Math.ceil((nextDay - now) / 1000)) };
    }
    await this.ctx.storage.put({ reads: { day, count: used + 1 }, lastUsedAt: now });
    return { ok: true, remaining: limit - used - 1, retryAfterSec: 0 };
  }

  /* ---------------------------------------------------------------- workout exchange */

  /** The vault id, or null once the grant has been revoked or was never set up. */
  private async activeVaultId(): Promise<string | null> {
    const g = await this.ctx.storage.get(["vaultId", "userId", "revoked"]);
    const vaultId = g.get("vaultId");
    if (!vaultId || !g.get("userId") || g.get("revoked")) return null;
    return String(vaultId);
  }

  /** Fail closed and preserve encrypted state if the key or stored data is unavailable. */
  private async readWorkoutPending(vaultId: string): Promise<WorkoutPendingRead> {
    const sealed = await this.ctx.storage.get<string>("workoutPending");
    if (!sealed) return { ok: true, pending: null };
    try {
      const parsed = JSON.parse(await decryptString(this.env.TOKEN_ENC_KEY, sealed, vaultId)) as { requestId?: unknown; text?: unknown };
      if (!isWorkoutRequestId(parsed?.requestId) || typeof parsed.text !== "string" || parsed.text.length === 0 || parsed.text.length > WORKOUT_TEXT_MAX) {
        return { ok: false, code: "storage_error" };
      }
      return { ok: true, pending: { requestId: parsed.requestId, text: parsed.text } };
    } catch {
      return { ok: false, code: "storage_error" };
    }
  }

  /** The workout summary the person explicitly shared with this connection, or null when they have not shared one. */
  async getWorkoutSummary(): Promise<WorkoutSummaryRead> {
    const vaultId = await this.activeVaultId();
    if (!vaultId) return { ok: false, code: "grant_revoked" };
    const sealed = await this.ctx.storage.get<string>("workoutSummary");
    if (!sealed) return { ok: true, summary: null };
    try {
      return { ok: true, summary: await decryptString(this.env.TOKEN_ENC_KEY, sealed, vaultId) };
    } catch {
      return { ok: false, code: "storage_error" };
    }
  }

  /** Stores the one shared summary. An empty summary clears it; the app can stop sharing at any time. */
  async setWorkoutSummary(summary: string | null): Promise<WorkoutSummaryWrite> {
    return this.ctx.blockConcurrencyWhile(async (): Promise<WorkoutSummaryWrite> => {
      const vaultId = await this.activeVaultId();
      if (!vaultId) return { ok: false, code: "grant_revoked" };
      if (summary === null || summary === "") {
        await this.ctx.storage.delete("workoutSummary");
        return { ok: true };
      }
      if (summary.length > WORKOUT_SUMMARY_MAX) return { ok: false, code: "invalid_summary" };
      await this.ctx.storage.put("workoutSummary", await encryptString(this.env.TOKEN_ENC_KEY, summary, vaultId));
      return { ok: true };
    });
  }

  /** The one workout waiting for the person to review in the app, or null. */
  async getWorkoutPending(): Promise<WorkoutPendingRead> {
    return this.ctx.blockConcurrencyWhile(async (): Promise<WorkoutPendingRead> => {
      const vaultId = await this.activeVaultId();
      if (!vaultId) return { ok: false, code: "grant_revoked" };
      return this.readWorkoutPending(vaultId);
    });
  }

  /**
   * Queues one workout for review. It never replaces a pending workout: the same request_id and text is an idempotent
   * replay, the same request_id with different text is refused, and a different request_id is refused while one is waiting.
   */
  async queueWorkout(args: { requestId: string; text: string }): Promise<WorkoutQueueResult> {
    return this.ctx.blockConcurrencyWhile(async (): Promise<WorkoutQueueResult> => {
      const vaultId = await this.activeVaultId();
      if (!vaultId) return { ok: false, code: "grant_revoked" };
      const text = args.text.trim();
      if (!isWorkoutRequestId(args.requestId) || text.length === 0 || text.length > WORKOUT_TEXT_MAX) return { ok: false, code: "invalid_request" };
      const result = await this.readWorkoutPending(vaultId);
      if (!result.ok) return { ok: false, code: "storage_error" };
      const { pending } = result;
      if (pending) {
        if (pending.requestId !== args.requestId) return { ok: false, code: "pending_exists", pending };
        if (pending.text !== text) return { ok: false, code: "request_id_reused", pending };
        return { ok: true, state: "already_queued", pending };
      }
      const history = await this.reviewedRequests(vaultId);
      if (!history) return { ok: false, code: "storage_error" };
      if (history.includes(args.requestId)) return { ok: false, code: "already_reviewed" };
      const budget = await this.consumeWrite();
      if (!budget.ok) return { ok: false, code: "rate_limited", budget };
      const queued: WorkoutPending = { requestId: args.requestId, text };
      await this.ctx.storage.put("workoutPending", await encryptString(this.env.TOKEN_ENC_KEY, JSON.stringify(queued), vaultId));
      return { ok: true, state: "queued", pending: queued };
    });
  }

  // Keep only the last 64 reviewed request IDs, never their workout text.
  private async reviewedRequests(vaultId: string): Promise<string[] | null> {
    const sealed = await this.ctx.storage.get<string>("reviewedRequests");
    if (!sealed) return [];
    try {
      const ids: unknown = JSON.parse(await decryptString(this.env.TOKEN_ENC_KEY, sealed, vaultId));
      return Array.isArray(ids) && ids.length <= 64 && ids.every(isWorkoutRequestId) ? ids : null;
    } catch {
      return null;
    }
  }

  /** Discards the pending workout only when its request_id matches. No pending is already discarded. */
  async discardWorkout(requestId: string): Promise<WorkoutDiscardResult> {
    return this.ctx.blockConcurrencyWhile(async (): Promise<WorkoutDiscardResult> => {
      const vaultId = await this.activeVaultId();
      if (!vaultId) return { ok: false, code: "grant_revoked" };
      if (!isWorkoutRequestId(requestId)) return { ok: false, code: "invalid_request" };
      const result = await this.readWorkoutPending(vaultId);
      if (!result.ok) return { ok: false, code: "storage_error" };
      const { pending } = result;
      if (!pending) return { ok: true, discarded: false };
      if (pending.requestId !== requestId) return { ok: false, code: "request_id_mismatch", pending };
      const history = await this.reviewedRequests(vaultId);
      if (!history) return { ok: false, code: "storage_error" };
      const sealed = await encryptString(this.env.TOKEN_ENC_KEY, JSON.stringify([...history.slice(-63), requestId]), vaultId);
      await this.ctx.storage.transaction(async txn => {
        await txn.put("reviewedRequests", sealed);
        await txn.delete("workoutPending");
      });
      return { ok: true, discarded: true };
    });
  }

  /** Revoke: forget the tokens for good, and with them the workout summary and any pending workout. */
  async destroy(): Promise<void> {
    await this.ctx.storage.deleteAll();
    await this.ctx.storage.put("revoked", true);
  }
}
