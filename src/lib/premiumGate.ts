/**
 * Mike — feature-gating allowance engine (single source of truth).
 *
 * Free daily allowances reset with the local day (honouring the day-cutoff
 * hour). Gating (the hard paywall) is on only when the PostHog flag
 * `paywall_enabled` is on AND the founding-member offer has ended; until then
 * everything is free. Once on, Premium (RevenueCat, a Supabase entitlement or
 * the founding claim) or the remaining daily allowance decides, and Mike's own
 * upgrade sheet (RevenueCat purchases) gates the excess in the iOS app. On the
 * web there is no store, so exceeding the allowance shows a plain message.
 *
 * Premium-only features (Fin, 2026-12-20): photo logging (`ai_food_scan`) and
 * Coach have no free allowance, so a non-Premium person gets the upgrade
 * paywall. Grandfathered founding members and anyone with an active
 * `mike_pro` keep full access (`isPremium`). Coach has no founding-offer
 * bypass (SPEC §2a) and photo logging is Premium-only whether or not the
 * `paywall_enabled` hard-paywall flag is on. Quick Log is not gated here; its
 * entry points check `isPremium` directly (AppShell, TrainOverlays).
 *
 * Quick Log (`quick_log`, Fin 2026-12-20) is Premium-only too, with the same
 * semantics as photo logging: `mike_pro` / grandfathered members get full
 * access; with `paywall_enabled` off everyone else gets the calm unavailable
 * note (never a paywall); with it on they get the Mike Pro upgrade flow.
 * Entry points call `gatePremiumFeature("quick_log")` through
 * `useQuickLogGate` (src/lib/useQuickLogGate.ts).
 */

import { getDayCutoffHour, localDateKey } from "./dates";
import { isPaywallEnabled, isRevenueCatEnabled } from "./featureFlags";
import { isHardPaywallActive } from "./paywallDateGate";
import { hasNativeRevenueCat } from "./revenueCat";
import { t } from "../i18n";

/** Ask Mike AI answers are Premium-only (Fin, 2026-12-20). */
export const FREE_ASK_MIKE_DAILY_LIMIT = 0;
/** Photo logging is Premium-only (Fin, 2026-12-20). */
export const FREE_AI_FOOD_SCAN_DAILY_LIMIT = 0;
export const FREE_COACH_DAILY_LIMIT = 0;
export const PREMIUM_USAGE_STORAGE_KEY = "mike:premium-usage:v1";

export type PremiumFeature = "ask_mike" | "ai_food_scan" | "coach" | "quick_log";
/** Quick Log is Premium-only (Fin, 2026-12-20). */
export const FREE_QUICK_LOG_DAILY_LIMIT = 0;

export const FREE_DAILY_LIMITS: Record<PremiumFeature, number> = {
  ask_mike: FREE_ASK_MIKE_DAILY_LIMIT,
  ai_food_scan: FREE_AI_FOOD_SCAN_DAILY_LIMIT,
  coach: FREE_COACH_DAILY_LIMIT,
  quick_log: FREE_QUICK_LOG_DAILY_LIMIT,
};

export const WEB_PREMIUM_MESSAGES: Record<PremiumFeature, string> = {
  get ask_mike() { return t("Unlimited Ask Mike is part of Premium in the iOS app."); },
  get ai_food_scan() { return t("Photo logging is part of Premium in the iOS app."); },
  get coach() { return t("Coach is part of Premium in the iOS app. 7 days free, then $5/mo or $30/yr."); },
  get quick_log() { return t("Quick Log is part of Premium in the iOS app."); },
};

/** In the iOS app while purchases are switched off (`revenuecat_enabled` kill switch). */
export const STORE_PAUSED_MESSAGES: Record<PremiumFeature, string> = {
  get ask_mike() { return t("Ask Mike is part of Premium. Upgrades are paused right now, so check back soon."); },
  get ai_food_scan() { return t("Photo logging is part of Premium. Upgrades are paused right now, so check back soon."); },
  get coach() { return t("Coach is part of Premium. Upgrades are paused right now, so check back soon."); },
  get quick_log() { return t("Quick Log is part of Premium. Upgrades are paused right now, so check back soon."); },
};

/** Premium-only features while upgrades are off sale (`paywall_enabled` off): a calm note, no paywall. */
export const UNAVAILABLE_MESSAGES: Record<PremiumFeature, string> = {
  get ask_mike() { return t("Ask Mike is included for founding members."); },
  get ai_food_scan() { return t("Photo logging is included for founding members. You can still add food by search or barcode."); },
  get coach() { return t("Coach is included for founding members. Free workouts, programs and records stay in Train."); },
  get quick_log() { return t("Quick Log is included for founding members. You can still add food by search or barcode."); },
};

/** What Mike's upgrade sheet reports back to the gate. */
export interface PaywallPresentationResult {
  result: "unlocked" | "paywall_declined" | "skipped" | "error";
  reason?: string;
}

export type PresentPaywall = (
  feature: PremiumFeature,
  context: { dailyLimit: number },
) => Promise<PaywallPresentationResult>;

export type FeatureGateResult =
  | { allowed: true; reason: "before_deadline" | "premium" | "within_allowance" | "unlocked" }
  | { allowed: false; reason: "paywall_declined" | "skipped" | "error" | "web_limit" | "unavailable"; webMessage?: string };

const PREMIUM_FEATURES: readonly PremiumFeature[] = ["ask_mike", "ai_food_scan", "coach", "quick_log"];

/** Features with no free allowance at all: only Premium unlocks them. */
export const PREMIUM_ONLY_FEATURES: readonly PremiumFeature[] = ["ask_mike", "ai_food_scan", "coach", "quick_log"];

/** Feature gating is the hard paywall: on when the `paywall_enabled` flag is on (Fin's switch)
 *  AND the founding offer has ended (HARD_PAYWALL_START_MS, paywallDateGate.ts). */
export function isFeatureGatingActive(now?: number | Date, paywallEnabled: boolean = isPaywallEnabled()): boolean {
  return paywallEnabled && isHardPaywallActive(now);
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
  /** The app can sell Premium here (iOS app with RevenueCat on). Defaults to the live check. */
  isNative?: boolean;
  /** Override the `paywall_enabled` flag (tests). */
  paywallEnabled?: boolean;
  /** Present Mike's upgrade sheet; PremiumContext supplies it. */
  presentPaywall?: PresentPaywall;
}

/** Whether `feature` is gated at all right now. */
export function isGatedNow(feature: PremiumFeature, opts: { now?: number | Date; paywallEnabled?: boolean } = {}): boolean {
  // Coach never inherits the founding-offer bypass (SPEC §2a).
  if (feature === "coach") return true;
  // Photo logging is Premium-only (mike_pro or grandfathered), flag or not (Fin, 2026-12-20).
  if (feature === "ai_food_scan") return true;
  // Quick Log is Premium-only (mike_pro or grandfathered), flag or not (Fin, 2026-12-20).
  if (feature === "quick_log") return true;
  // Ask Mike AI answers are Premium-only (mike_pro or grandfathered), flag or not (Fin, 2026-12-20).
  if (feature === "ask_mike") return true;
  return isFeatureGatingActive(opts.now, opts.paywallEnabled ?? isPaywallEnabled());
}

/** Decide whether `feature` may run, presenting Mike's upgrade sheet in the iOS
 *  app once the free daily allowance is exhausted. */
export async function gatePremiumFeature(feature: PremiumFeature, opts: FeatureGateOptions): Promise<FeatureGateResult> {
  if (!isGatedNow(feature, opts)) {
    return { allowed: true, reason: "before_deadline" };
  }
  if (opts.isPremium) {
    return { allowed: true, reason: "premium" };
  }
  if (getDailyFeatureUsage(feature, opts) < FREE_DAILY_LIMITS[feature]) {
    return { allowed: true, reason: "within_allowance" };
  }
  // Upgrades off sale (`paywall_enabled` off): never open a paywall, just say it's not available.
  if (!(opts.paywallEnabled ?? isPaywallEnabled())) {
    return { allowed: false, reason: "unavailable", webMessage: UNAVAILABLE_MESSAGES[feature] };
  }
  const native = opts.isNative ?? hasNativeRevenueCat();
  if (!native) {
    return { allowed: false, reason: "web_limit", webMessage: WEB_PREMIUM_MESSAGES[feature] };
  }
  if (!isRevenueCatEnabled() || !opts.presentPaywall) {
    return { allowed: false, reason: "skipped", webMessage: STORE_PAUSED_MESSAGES[feature] };
  }
  try {
    // The sheet says which free allowance ran out.
    const outcome = await opts.presentPaywall(feature, { dailyLimit: FREE_DAILY_LIMITS[feature] });
    if (outcome.result === "unlocked") return { allowed: true, reason: "unlocked" };
    return { allowed: false, reason: outcome.result };
  } catch {
    return { allowed: false, reason: "error" };
  }
}
