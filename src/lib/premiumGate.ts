/**
 * Mike — feature-gating allowance engine (single source of truth).
 *
 * Free daily allowances reset with the local day (honouring the day-cutoff
 * hour). While the founding-member offer is open everything is free; after
 * the deadline, Premium (subscription or founding claim) or the remaining
 * daily allowance decides, and Superwall placements gate the excess on native
 * iOS. On the web there is no paywall surface, so exceeding the allowance
 * surfaces a plain message instead.
 *
 * Coach is the exception (SPEC §2a): it has no free allowance and no
 * founding-offer bypass — only Premium (subscription, trial, or an earned
 * reward week, all passed in as `isPremium`) unlocks it.
 */

import { getDayCutoffHour, localDateKey } from "./dates";
import { isHardPaywallActive } from "./paywallDateGate";
import { hasNativeSuperwall, registerSuperwallPlacement, type SuperwallRegisterResult } from "./superwall";

export const FREE_ASK_MIKE_DAILY_LIMIT = 5;
export const FREE_AI_FOOD_SCAN_DAILY_LIMIT = 3;
export const FREE_COACH_DAILY_LIMIT = 0;
/** PLACEHOLDER Coach product IDs (SPEC §14). These products do not exist yet in
 *  App Store Connect and are not attached to any Superwall paywall. The Coach
 *  paywall's purchase button shows "coming soon" and never starts a purchase
 *  until Fin creates the real $5/mo and $30/yr products (7-day intro trial) and
 *  these IDs are replaced. */
export const COACH_PRODUCT_IDS_PLACEHOLDER = {
  monthly: "PLACEHOLDER.mike.coach.monthly",
  yearly: "PLACEHOLDER.mike.coach.yearly",
} as const;
export const PREMIUM_USAGE_STORAGE_KEY = "mike:premium-usage:v1";
export const PREMIUM_PLACEMENTS = { ask_mike: "ask_mike", ai_food_scan: "ai_food_scan", coach: "coach" } as const;

export type PremiumFeature = "ask_mike" | "ai_food_scan" | "coach";

export const FREE_DAILY_LIMITS: Record<PremiumFeature, number> = {
  ask_mike: FREE_ASK_MIKE_DAILY_LIMIT,
  ai_food_scan: FREE_AI_FOOD_SCAN_DAILY_LIMIT,
  coach: FREE_COACH_DAILY_LIMIT,
};

export const WEB_PREMIUM_MESSAGES: Record<PremiumFeature, string> = {
  ask_mike: "Unlimited Ask Mike is part of Premium in the iOS app.",
  ai_food_scan: "Unlimited AI food scanning is part of Premium in the iOS app.",
  coach: "Coach is part of Premium in the iOS app. 7 days free, then $5/mo or $30/yr.",
};

export type FeatureGateResult =
  | { allowed: true; reason: "before_deadline" | "premium" | "within_allowance" | "unlocked" }
  | { allowed: false; reason: "paywall_declined" | "skipped" | "error" | "web_limit"; webMessage?: string };

const PREMIUM_FEATURES: readonly PremiumFeature[] = ["ask_mike", "ai_food_scan", "coach"];

/** Feature gating is the hard paywall: on from HARD_PAYWALL_START_MS (paywallDateGate.ts), right after the founding offer ends. */
export function isFeatureGatingActive(now?: number | Date): boolean {
  return isHardPaywallActive(now);
}

interface FeatureUsageOptions {
  now?: number | Date;
  storage?: Storage;
  cutoffHour?: number;
}

interface PremiumUsageRecord {
  date: string;
  counts: Partial<Record<PremiumFeature, number>>;
}

function resolveStorage(storage?: Storage): Storage | null {
  if (storage) return storage;
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
    if (typeof globalThis !== "undefined" && (globalThis as { localStorage?: Storage }).localStorage) {
      return (globalThis as { localStorage?: Storage }).localStorage ?? null;
    }
  } catch {
    return null;
  }
  return null;
}

function nowToDate(now?: number | Date): Date {
  return now === undefined ? new Date() : now instanceof Date ? now : new Date(now);
}

function todayKeyFor(opts: FeatureUsageOptions | undefined): string {
  return localDateKey(nowToDate(opts?.now), opts?.cutoffHour ?? getDayCutoffHour());
}

function readUsageRecord(target: Storage): PremiumUsageRecord | null {
  try {
    const raw = target.getItem(PREMIUM_USAGE_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const obj = parsed as { date?: unknown; counts?: unknown };
    if (typeof obj.date !== "string" || !obj.date) return null;
    const counts: Partial<Record<PremiumFeature, number>> = {};
    if (obj.counts && typeof obj.counts === "object" && !Array.isArray(obj.counts)) {
      const rawCounts = obj.counts as Record<string, unknown>;
      for (const feature of PREMIUM_FEATURES) {
        const value = rawCounts[feature];
        if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
          counts[feature] = Math.floor(value);
        }
      }
    }
    return { date: obj.date, counts };
  } catch {
    return null;
  }
}

/** Today's successful uses of `feature` (0 when the stored record is for another day). */
export function getDailyFeatureUsage(feature: PremiumFeature, opts?: FeatureUsageOptions): number {
  const target = resolveStorage(opts?.storage);
  if (!target) return 0;
  const today = todayKeyFor(opts);
  const record = readUsageRecord(target);
  if (!record || record.date !== today) return 0;
  const count = record.counts[feature];
  return typeof count === "number" && count > 0 ? count : 0;
}

/** Increment today's count for `feature` by 1 (other days' counts reset) and
 *  return the new count. */
export function recordSuccessfulFeatureUse(feature: PremiumFeature, opts?: FeatureUsageOptions): number {
  const target = resolveStorage(opts?.storage);
  if (!target) return 0;
  const today = todayKeyFor(opts);
  const existing = readUsageRecord(target);
  const counts: Partial<Record<PremiumFeature, number>> =
    existing && existing.date === today ? { ...existing.counts } : {};
  const current = typeof counts[feature] === "number" && counts[feature]! > 0 ? counts[feature]! : 0;
  const next = current + 1;
  counts[feature] = next;
  try {
    target.setItem(PREMIUM_USAGE_STORAGE_KEY, JSON.stringify({ date: today, counts }));
  } catch {
    // Ignore storage write errors in restricted contexts.
  }
  return next;
}

/** Clear the stored usage map (tests / manual reset). */
export function clearDailyFeatureUsage(storage?: Storage): void {
  const target = resolveStorage(storage);
  if (!target) return;
  try {
    target.removeItem(PREMIUM_USAGE_STORAGE_KEY);
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

export interface FeatureGateOptions {
  isPremium: boolean;
  now?: number | Date;
  storage?: Storage;
  cutoffHour?: number;
  isNative?: boolean;
  register?: (placement: string, params?: Record<string, unknown>) => Promise<SuperwallRegisterResult>;
}

/** Decide whether `feature` may run, presenting a Superwall paywall on native
 *  iOS once the free daily allowance is exhausted. */
export async function gatePremiumFeature(feature: PremiumFeature, opts: FeatureGateOptions): Promise<FeatureGateResult> {
  // Coach never inherits the founding-offer bypass (SPEC §2a): before the
  // deadline a non-Premium user still hits the paywall / web message.
  if (feature !== "coach" && !isFeatureGatingActive(opts.now)) {
    return { allowed: true, reason: "before_deadline" };
  }
  if (opts.isPremium) {
    return { allowed: true, reason: "premium" };
  }
  if (getDailyFeatureUsage(feature, opts) < FREE_DAILY_LIMITS[feature]) {
    return { allowed: true, reason: "within_allowance" };
  }
  const native = opts.isNative ?? hasNativeSuperwall();
  if (!native) {
    return { allowed: false, reason: "web_limit", webMessage: WEB_PREMIUM_MESSAGES[feature] };
  }
  const registerFn = opts.register ?? registerSuperwallPlacement;
  // The paywall reads these to say which free allowance ran out.
  const outcome = await registerFn(PREMIUM_PLACEMENTS[feature], {
    feature,
    daily_limit: FREE_DAILY_LIMITS[feature],
  });
  if (outcome.result === "unlocked") {
    return { allowed: true, reason: "unlocked" };
  }
  return { allowed: false, reason: outcome.result };
}
