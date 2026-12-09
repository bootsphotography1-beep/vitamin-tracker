/**
 * GrantVault: one Durable Object per OAuth grant. It is the only place a person's Supabase refresh token lives.
 *
 *  - The refresh token (and the cached access token) are stored AES-GCM encrypted with TOKEN_ENC_KEY, bound to the vault id.
 *  - Supabase rotates the refresh token on every use, so refreshing happens HERE, single-flight, and the rotated token is
 *    persisted before anything is returned. (The OAuth provider's encrypted props cannot be rewritten after the grant is
 *    issued, which is why props alone are not enough.)
 *  - It also holds the per-grant write rate limit and the "last used" time shown in the app's connected-agents list.
 */
import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import { devFakeUser } from "./env";
import { decryptString, encryptString } from "./util/crypto";
import { refreshSession, SupabaseAuthError, type SupabaseSession } from "./supabase/auth";

export const WRITE_LIMIT_PER_HOUR = 60;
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

export interface WriteBudget {
  ok: boolean;
  remaining: number;
  retryAfterSec: number;
}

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

  /** Sliding-window write limit: at most `limit` writes in any rolling hour. */
  async consumeWrite(opts: { limit?: number; now?: number } = {}): Promise<WriteBudget> {
    const limit = opts.limit ?? WRITE_LIMIT_PER_HOUR;
    const now = opts.now ?? Date.now();
    const stamps = ((await this.ctx.storage.get<number[]>("writes")) ?? []).filter((t) => now - t < HOUR_MS);
    if (stamps.length >= limit) {
      return { ok: false, remaining: 0, retryAfterSec: Math.max(1, Math.ceil((stamps[0] + HOUR_MS - now) / 1000)) };
    }
    stamps.push(now);
    await this.ctx.storage.put("writes", stamps);
    return { ok: true, remaining: limit - stamps.length, retryAfterSec: 0 };
  }

  /** Revoke: forget the tokens for good. */
  async destroy(): Promise<void> {
    await this.ctx.storage.deleteAll();
    await this.ctx.storage.put("revoked", true);
  }
}
