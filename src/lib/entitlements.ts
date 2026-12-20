/**
 * Mike — Premium entitlement resolution (Build 162).
 *
 * Premium (`mike_pro`) is true when ANY of these holds:
 *  1. RevenueCat reports `mike_pro` active (an App Store purchase on this Apple ID);
 *  2. Supabase `public.user_entitlements` has an `active` `mike_pro` row for the signed-in user
 *     whose `expires_at` is empty or in the future (source grandfathered | revenuecat | manual),
 *     cached on the device so it still works offline;
 *  3. the offline fallback: the account's founding-member claim (`founding_premium_claimed_at`),
 *     or a founding claim saved on this device and still waiting to sync.
 *
 * `resolvePremium` is pure so every combination is unit-tested; the fetch and cache helpers
 * never throw.
 */

import type { EntitlementSource } from "./analytics";
import { readStoredSession, readSupabaseConfig } from "./supabaseAuth";
import { isUuid } from "./sync/types";

export const ENTITLEMENT_ID = "mike_pro";
export const ENTITLEMENT_CACHE_KEY = "mike:entitlements:v1";
const FETCH_TIMEOUT_MS = 8_000;
const SERVER_SOURCES = ["grandfathered", "revenuecat", "manual"] as const;
export type ServerEntitlementSource = (typeof SERVER_SOURCES)[number];

export interface EntitlementRow {
  entitlement_id: string;
  status: string;
  source: string;
  expires_at: string | null;
}

export interface PremiumResolutionInput {
  /** RevenueCat's `mike_pro` is active. */
  revenueCatActive: boolean;
  /** The signed-in user's `user_entitlements` rows (fresh or cached). */
  serverRows: readonly EntitlementRow[];
  /** Hosted account's founding-member claim time, if any. */
  foundingClaimedAt?: string | null;
  /** A founding claim saved offline, still waiting to reach Supabase. */
  pendingFoundingClaim?: boolean;
  now?: number;
}

export interface PremiumResolution {
  isPremium: boolean;
  /** Where Premium comes from, for analytics (`entitlement_source`). */
  source: EntitlementSource;
  /** A paid (or manually granted) subscription, as opposed to a grandfathered grant. */
  hasSubscription: boolean;
  /** The best active server row, if any. */
  serverSource: ServerEntitlementSource | null;
  isFoundingMember: boolean;
}

function isServerSource(value: unknown): value is ServerEntitlementSource {
  return typeof value === "string" && (SERVER_SOURCES as readonly string[]).includes(value);
}

/** An `active` `mike_pro` row from a known source that has not expired. */
export function isActiveEntitlementRow(row: EntitlementRow, now: number = Date.now()): boolean {
  if (!row || row.entitlement_id !== ENTITLEMENT_ID || row.status !== "active" || !isServerSource(row.source)) {
    return false;
  }
  if (row.expires_at === null || row.expires_at === undefined || row.expires_at === "") return true;
  const expires = Date.parse(row.expires_at);
  return Number.isFinite(expires) && expires > now;
}

/** Resolve Premium from every source (pure). RevenueCat wins the `source` label when active. */
export function resolvePremium(input: PremiumResolutionInput): PremiumResolution {
  const now = input.now ?? Date.now();
  const active = input.serverRows.filter((row) => isActiveEntitlementRow(row, now));
  // Prefer the strongest server grant for labelling: a paid subscription, then manual, then grandfathered.
  const serverSource =
    (["revenuecat", "manual", "grandfathered"] as const).find((source) => active.some((row) => row.source === source)) ?? null;
  const isFoundingMember = Boolean(input.foundingClaimedAt) || Boolean(input.pendingFoundingClaim);
  const hasSubscription = input.revenueCatActive || serverSource === "revenuecat" || serverSource === "manual";
  const source: EntitlementSource = input.revenueCatActive
    ? "revenuecat"
    : serverSource ?? (isFoundingMember ? "grandfathered" : "none");
  return {
    isPremium: source !== "none",
    source,
    hasSubscription,
    serverSource,
    isFoundingMember: isFoundingMember || serverSource === "grandfathered",
  };
}

function sanitizeRows(value: unknown): EntitlementRow[] {
  if (!Array.isArray(value)) return [];
  const rows: EntitlementRow[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    if (typeof obj.entitlement_id !== "string" || typeof obj.status !== "string" || typeof obj.source !== "string") continue;
    rows.push({
      entitlement_id: obj.entitlement_id,
      status: obj.status,
      source: obj.source,
      expires_at: typeof obj.expires_at === "string" ? obj.expires_at : null,
    });
  }
  return rows;
}

/* ------------------------------------------------------------------ device cache */

interface CachedEntitlements {
  userId: string;
  rows: EntitlementRow[];
  fetchedAt: number;
}

/** The last server answer for this user (offline fallback). Another user's cache is ignored. */
export function readCachedEntitlements(userId: string): EntitlementRow[] {
  if (!isUuid(userId)) return [];
  try {
    const raw = localStorage.getItem(ENTITLEMENT_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Partial<CachedEntitlements>;
    if (!parsed || parsed.userId !== userId) return [];
    return sanitizeRows(parsed.rows);
  } catch {
    return [];
  }
}

function writeCachedEntitlements(userId: string, rows: EntitlementRow[]): void {
  try {
    const payload: CachedEntitlements = { userId, rows, fetchedAt: Date.now() };
    localStorage.setItem(ENTITLEMENT_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Storage may be blocked: the next launch simply fetches again.
  }
}

/** Forget cached entitlements (sign-out, account deletion). */
export function clearCachedEntitlements(): void {
  try {
    localStorage.removeItem(ENTITLEMENT_CACHE_KEY);
  } catch {
    // Nothing to clear.
  }
}

/* ------------------------------------------------------------------ fetch */

export interface EntitlementFetchResult {
  /** True when Supabase answered; false means offline, unconfigured or not signed in. */
  ok: boolean;
  rows: EntitlementRow[];
}

let fetchImpl: typeof fetch | null = null;

/**
 * Read the signed-in user's `mike_pro` rows (RLS: own rows only). On success the cache is
 * replaced (an empty answer clears a revoked grant); on failure the cached rows are returned.
 */
export async function fetchServerEntitlements(userId: string): Promise<EntitlementFetchResult> {
  const cached = readCachedEntitlements(userId);
  if (!isUuid(userId)) return { ok: false, rows: [] };
  const config = readSupabaseConfig();
  const session = readStoredSession();
  if (!config.configured || !session || session.accessToken.startsWith("local-") || session.user.id !== userId) {
    return { ok: false, rows: cached };
  }
  const doFetch = fetchImpl ?? (typeof fetch === "function" ? fetch : null);
  if (!doFetch) return { ok: false, rows: cached };
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS) : null;
  try {
    const url =
      `${config.url}/rest/v1/user_entitlements` +
      `?select=entitlement_id,status,source,expires_at&entitlement_id=eq.${ENTITLEMENT_ID}`;
    const response = await doFetch(url, {
      method: "GET",
      headers: {
        apikey: config.anonKey,
        Authorization: `Bearer ${session.accessToken}`,
        Accept: "application/json",
      },
      signal: controller?.signal,
    });
    if (!response.ok) return { ok: false, rows: cached };
    const rows = sanitizeRows(await response.json());
    writeCachedEntitlements(userId, rows);
    return { ok: true, rows };
  } catch {
    return { ok: false, rows: cached };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Tests: swap fetch. */
export function setEntitlementFetchForTests(impl: typeof fetch | null): void {
  fetchImpl = impl;
}
