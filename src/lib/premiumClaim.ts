import { isOfferOpen, pickRandomPaywallVariant, OFFER_CLOSES_MS } from "./premiumOffer";
import { claimFoundingPremium, type AuthUser } from "./supabaseAuth";
import { msg, t } from "../i18n";

export const PREMIUM_PAYWALL_STORAGE_KEY = "mike:premium-paywall:v1";

export const OFFLINE_CLAIM_SAVED_MESSAGE =
  msg("Saved — we'll finish locking it in when you're online.");

export const FOUNDING_OFFER_CLOSED_MESSAGE = msg("The free founding member offer has ended.");

export interface LocalPaywallRecord {
  variant?: "subscribe" | "claim";
  firstShownAt?: string | null;
  dismissedAt?: string | null;
  claimedAt?: string | null;
  pendingClaimAt?: string | null;
}

export interface ClaimExecutionResult {
  /** `closed`: the free offer ended before this claim was made, so nothing was claimed. */
  status: "claimed" | "pending" | "already_claimed" | "closed";
  claimedAt: string;
  message?: string;
  user?: AuthUser;
}

function readLocalPaywallRecord(): LocalPaywallRecord {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(PREMIUM_PAYWALL_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const obj = parsed as Record<string, unknown>;
    // One-time legacy migration, preserving every timestamp and any pending claim.
    if (obj.variant === "pass" || obj.variant === "note") {
      const migrated = { ...obj, variant: pickRandomPaywallVariant() } as LocalPaywallRecord;
      localStorage.setItem(PREMIUM_PAYWALL_STORAGE_KEY, JSON.stringify(migrated));
      return migrated;
    }
    return obj as LocalPaywallRecord;
  } catch {
    return {};
  }
}

function writeLocalPaywallRecord(patch: Partial<LocalPaywallRecord>): LocalPaywallRecord {
  const existing = readLocalPaywallRecord();
  const next: LocalPaywallRecord = { ...existing, ...patch };
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(PREMIUM_PAYWALL_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Storage may be unavailable; caller still gets the in-memory result.
  }
  return next;
}

/** True when a prior claim could not reach the server and still needs retry. */
export function hasPendingFoundingClaim(): boolean {
  const record = readLocalPaywallRecord();
  return typeof record.pendingClaimAt === "string" && record.pendingClaimAt.trim().length > 0;
}

/** True when an offline founding claim made before the 9:00 PM CT close is still waiting to sync. */
export function hasPendingFoundingClaimBeforeClose(): boolean {
  const record = readLocalPaywallRecord();
  const pendingAt = typeof record.pendingClaimAt === "string" ? record.pendingClaimAt.trim() : "";
  if (!pendingAt) return false;
  const ms = Date.parse(pendingAt);
  return Number.isFinite(ms) && ms < OFFER_CLOSES_MS;
}

/** Hydrate local paywall state from the signed-in user's account metadata. */
export function hydrateLocalPaywallFromAccount(user: AuthUser | null | undefined): void {
  if (!user) return;
  const patch: Partial<LocalPaywallRecord> = {};
  let hasChanges = false;

  if (user.paywallVariant === "subscribe" || user.paywallVariant === "claim") {
    patch.variant = user.paywallVariant;
    hasChanges = true;
  }

  if (typeof user.foundingPremiumClaimedAt === "string" && user.foundingPremiumClaimedAt.trim().length > 0) {
    const existing = readLocalPaywallRecord();
    patch.claimedAt = existing.claimedAt ?? user.foundingPremiumClaimedAt;
    patch.pendingClaimAt = null;
    hasChanges = true;
  }

  if (hasChanges) {
    writeLocalPaywallRecord(patch);
  }
}

/** Execute a founding-member claim, persisting locally first so a claim is never lost. */
export async function executeFoundingClaim(options?: {
  accessToken?: string;
  variant?: "subscribe" | "claim" | null;
  existingAccountClaimedAt?: string | null;
  now?: () => Date;
}): Promise<ClaimExecutionResult> {
  const existing = readLocalPaywallRecord();
  const accountClaimedAt =
    typeof options?.existingAccountClaimedAt === "string" && options.existingAccountClaimedAt.trim().length > 0
      ? options.existingAccountClaimedAt
      : null;

  if (accountClaimedAt) {
    const resolvedClaimedAt = existing.claimedAt ?? accountClaimedAt;
    writeLocalPaywallRecord({
      claimedAt: resolvedClaimedAt,
      pendingClaimAt: null,
    });
    return {
      status: "already_claimed",
      claimedAt: resolvedClaimedAt,
    };
  }

  // A claim saved on the device before the offer closed still syncs; a new one can't start.
  const pendingAt = typeof existing.pendingClaimAt === "string" ? existing.pendingClaimAt.trim() : "";
  const nowDate = options?.now ? options.now() : new Date();
  if (!pendingAt && !isOfferOpen(nowDate)) {
    return { status: "closed", claimedAt: "", message: t(FOUNDING_OFFER_CLOSED_MESSAGE) };
  }
  const claimedAt = pendingAt || nowDate.toISOString();
  const variant =
    options?.variant === "subscribe" || options?.variant === "claim"
      ? options.variant
      : existing.variant;

  // Persist locally before attempting the network call so offline/crashes never lose a claim.
  writeLocalPaywallRecord({
    claimedAt,
    pendingClaimAt: claimedAt,
    ...(variant ? { variant } : {}),
  });

  const response = await claimFoundingPremium({
    accessToken: options?.accessToken,
    claimedAt,
    variant: variant ?? null,
  });

  if (response.ok) {
    writeLocalPaywallRecord({
      claimedAt: response.claimedAt,
      pendingClaimAt: null,
      ...(variant ? { variant } : {}),
    });
    return {
      status: "claimed",
      claimedAt: response.claimedAt,
      ...(response.user ? { user: response.user } : {}),
    };
  }

  return {
    status: "pending",
    claimedAt,
    message: t(OFFLINE_CLAIM_SAVED_MESSAGE),
  };
}

/** Retry a locally pending founding-member claim when signed in. */
export async function retryPendingFoundingClaim(options?: {
  accessToken?: string;
}): Promise<ClaimExecutionResult | null> {
  if (!hasPendingFoundingClaim()) return null;

  const record = readLocalPaywallRecord();
  const pendingAt = record.pendingClaimAt!.trim();
  const variant =
    record.variant === "subscribe" || record.variant === "claim" ? record.variant : null;

  const response = await claimFoundingPremium({
    accessToken: options?.accessToken,
    claimedAt: pendingAt,
    variant,
  });

  if (response.ok) {
    writeLocalPaywallRecord({
      claimedAt: response.claimedAt,
      pendingClaimAt: null,
    });
    return {
      status: "claimed",
      claimedAt: response.claimedAt,
      ...(response.user ? { user: response.user } : {}),
    };
  }

  return {
    status: "pending",
    claimedAt: pendingAt,
    message: t(OFFLINE_CLAIM_SAVED_MESSAGE),
  };
}
