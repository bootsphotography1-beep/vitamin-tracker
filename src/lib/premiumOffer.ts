import { registerSuperProperties, trackEvent } from "./analytics";
import { localDateKey } from "./dates";
import { t } from "../i18n";

export const PREMIUM_OFFER_DEADLINE = "2026-12-20T23:59:59-08:00";
export const PREMIUM_OFFER_DEADLINE_MS = Date.parse(PREMIUM_OFFER_DEADLINE);
/**
 * Free founding-member claims stop at 9:00 PM Central tonight (Fin, 2026-12-20), ahead of the
 * original deadline: people who sign up after that don't get free Premium. Everyone who claimed
 * before keeps it forever (Supabase `user_entitlements` / `founding_premium_claimed_at`).
 */
export const FOUNDING_CLAIMS_CLOSE_AT = "2026-12-20T21:00:00-06:00";
export const FOUNDING_CLAIMS_CLOSE_MS = Date.parse(FOUNDING_CLAIMS_CLOSE_AT);
/** When the free offer actually closes on this build: the earlier of the two times. */
export const OFFER_CLOSES_MS = Math.min(PREMIUM_OFFER_DEADLINE_MS, FOUNDING_CLAIMS_CLOSE_MS);
export const PREMIUM_PRICES = { monthly: "$5/mo", yearly: "$30/yr" } as const;
export const PREMIUM_PAYWALL_STORAGE_KEY = "mike:premium-paywall:v1";

export type PaywallVariant = "subscribe" | "claim";
export type LegacyPaywallVariant = "pass" | "note";
export type PaywallTrigger = "launch" | "onboarding" | "banner" | "account" | "reshow";

/** The A/B is now a single CTA-text variable; everything else is identical. */
export const PAYWALL_CTA_LABELS: Record<PaywallVariant, string> = {
  get subscribe() { return t("Subscribe forever — it's free"); },
  get claim() { return t("Claim my free Premium"); },
};
export type PaywallDismissMethod = "close" | "escape" | "swipe";

export interface PremiumBenefit {
  id: "log" | "coach" | "mcp" | "future" | "nopaywall";
  label: string;
  shortLabel?: string;
}

export const PREMIUM_BENEFITS: readonly PremiumBenefit[] = [
  // Owner, 2026-12-09: Mike logs food only for now, so the first benefit is
  // logging itself; connecting your own AI over MCP is a paid feature.
  // Chip labels are short so the four chips sit in two rows above the claim button.
  { id: "log", get label() { return t("Log by text and voice"); }, get shortLabel() { return t("Log by text & voice"); } },
  { id: "coach", get label() { return t("Personal coaching"); }, get shortLabel() { return t("Coach"); } },
  { id: "mcp", get label() { return t("Connect your AI (MCP)"); }, get shortLabel() { return t("Connect your AI (MCP)"); } },
  { id: "future", get label() { return t("Every future Premium feature"); }, get shortLabel() { return t("Future features"); } },
  { id: "nopaywall", get label() { return t("Never see a paywall again"); } },
];

export interface PremiumPaywallRecord {
  variant: PaywallVariant;
  firstShownAt: string | null;
  /** The most recent show. A skipped offer comes back once on each later day. */
  lastShownAt?: string | null;
  dismissedAt: string | null;
  claimedAt: string | null;
  pendingClaimAt?: string | null;
}

export interface CountdownParts {
  totalMs: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  paddedHours: string;
  paddedMinutes: string;
  paddedSeconds: string;
  isLastDay: boolean;
  isExpired: boolean;
  lastDayLabel: string;
  variantBLabel: string;
  bannerLabel: string;
  screenReaderLabel: string;
}

const MS_PER_DAY = 86_400_000;

function toEpochMs(now?: number | Date): number {
  if (now === undefined) return Date.now();
  return now instanceof Date ? now.getTime() : now;
}

function isPaywallVariant(value: unknown): value is PaywallVariant {
  return value === "subscribe" || value === "claim";
}

/** Round-11 values, accepted only so they can be re-assigned exactly once. */
function isLegacyPaywallVariant(value: unknown): value is LegacyPaywallVariant {
  return value === "pass" || value === "note";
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

function isNativeRuntime(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (window as Window & {
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
  }).Capacitor;
  if (typeof cap?.isNativePlatform === "function") return cap.isNativePlatform();
  const platform = cap?.getPlatform?.();
  return platform === "ios" || platform === "android";
}

function isDevRuntime(): boolean {
  return typeof import.meta !== "undefined" && Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV);
}

/** Returns true while the founding-member free-premium offer is still open. */
export function isOfferOpen(now?: number | Date): boolean {
  const nowMs = toEpochMs(now);
  return Number.isFinite(nowMs) && nowMs < OFFER_CLOSES_MS;
}

/** Formats remaining time until `PREMIUM_OFFER_DEADLINE` into UI and screen-reader parts. */
export function formatOfferCountdown(now?: number | Date): CountdownParts {
  const nowMs = toEpochMs(now);
  const rawMs = OFFER_CLOSES_MS - nowMs;

  if (!Number.isFinite(rawMs) || rawMs <= 0) {
    const ended = t("Offer ended");
    return {
      totalMs: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      paddedHours: "00",
      paddedMinutes: "00",
      paddedSeconds: "00",
      isLastDay: false,
      isExpired: true,
      lastDayLabel: ended,
      variantBLabel: ended,
      bannerLabel: ended,
      screenReaderLabel: ended,
    };
  }

  const totalSeconds = Math.floor(rawMs / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const paddedHours = String(hours).padStart(2, "0");
  const paddedMinutes = String(minutes).padStart(2, "0");
  const paddedSeconds = String(seconds).padStart(2, "0");
  const hms = `${paddedHours}:${paddedMinutes}:${paddedSeconds}`;
  const isLastDay = rawMs < MS_PER_DAY;
  const lastDayLabel = t("Last day · {hms}", { hms });

  if (isLastDay) {
    return {
      totalMs: rawMs,
      days,
      hours,
      minutes,
      seconds,
      paddedHours,
      paddedMinutes,
      paddedSeconds,
      isLastDay: true,
      isExpired: false,
      lastDayLabel,
      variantBLabel: lastDayLabel,
      bannerLabel: lastDayLabel,
      screenReaderLabel: t(
        "Last day, {hours, plural, one {# hour} other {# hours}}, {minutes, plural, one {# minute} other {# minutes}} left",
        { hours, minutes },
      ),
    };
  }

  return {
    totalMs: rawMs,
    days,
    hours,
    minutes,
    seconds,
    paddedHours,
    paddedMinutes,
    paddedSeconds,
    isLastDay: false,
    isExpired: false,
    lastDayLabel,
    variantBLabel: t("{days, plural, one {# day} other {# days}} · {hms} left", { days, hms }),
    bannerLabel: t("Claim closes in {days}d {hours}h", { days, hours }),
    screenReaderLabel: t(
      "Claim closes in {days, plural, one {# day} other {# days}}, {hours, plural, one {# hour} other {# hours}}, {minutes, plural, one {# minute} other {# minutes}}",
      { days, hours, minutes },
    ),
  };
}

/** Unbiased 50/50 draw between `"subscribe"` and `"claim"` using `crypto.getRandomValues`. */
export function pickRandomPaywallVariant(): PaywallVariant {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  return (buf[0] & 1) === 0 ? "subscribe" : "claim";
}

/** Parses `?paywall=subscribe|claim` on web or dev builds; always returns `null` on native production builds. */
export function getPaywallDevOverride(
  search?: string,
  opts?: { isDev?: boolean; isNative?: boolean },
): PaywallVariant | null {
  const isDev = opts?.isDev ?? isDevRuntime();
  const isNative = opts?.isNative ?? isNativeRuntime();
  if (isNative && !isDev) return null;

  const rawSearch = search ?? (typeof window !== "undefined" ? window.location.search : "");
  if (!rawSearch) return null;
  const param = new URLSearchParams(rawSearch).get("paywall");
  return isPaywallVariant(param) ? param : null;
}

export function readPaywallRecord(storage?: Storage): PremiumPaywallRecord | null {
  const target = resolveStorage(storage);
  if (!target) return null;
  try {
    const raw = target.getItem(PREMIUM_PAYWALL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PremiumPaywallRecord> | null;
    if (!parsed || typeof parsed !== "object") return null;

    // A round-11 variant is re-assigned ONCE to the new CTA test, preserving
    // every existing timestamp. The migrated record is written back immediately
    // so every later read (and every remount) sees the new, stable value.
    const variant = isPaywallVariant(parsed.variant)
      ? parsed.variant
      : isLegacyPaywallVariant(parsed.variant)
        ? pickRandomPaywallVariant()
        : null;
    if (!variant) return null;

    const record: PremiumPaywallRecord = {
      variant,
      firstShownAt: typeof parsed.firstShownAt === "string" ? parsed.firstShownAt : null,
      dismissedAt: typeof parsed.dismissedAt === "string" ? parsed.dismissedAt : null,
      claimedAt: typeof parsed.claimedAt === "string" ? parsed.claimedAt : null,
    };
    if (typeof parsed.pendingClaimAt === "string" || parsed.pendingClaimAt === null) {
      record.pendingClaimAt = parsed.pendingClaimAt;
    }
    if (typeof parsed.lastShownAt === "string") {
      record.lastShownAt = parsed.lastShownAt;
    }
    if (variant !== parsed.variant) {
      writePaywallRecord(record, target);
    }
    return record;
  } catch {
    return null;
  }
}

export function writePaywallRecord(record: PremiumPaywallRecord, storage?: Storage): void {
  const target = resolveStorage(storage);
  if (!target) return;
  try {
    target.setItem(PREMIUM_PAYWALL_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage write errors in restricted contexts.
  }
}

/**
 * Resolves the user's paywall variant with dev override > account metadata > local storage >
 * fresh 50/50 random assignment, persisting non-override assignments to `localStorage`.
 */
export function getOrAssignPaywallVariant(opts?: {
  accountVariant?: PaywallVariant | null;
  storage?: Storage;
  search?: string;
  isDev?: boolean;
  isNative?: boolean;
}): PaywallVariant {
  const devOverride = getPaywallDevOverride(opts?.search, {
    isDev: opts?.isDev,
    isNative: opts?.isNative,
  });
  if (devOverride) return devOverride;

  const existing = readPaywallRecord(opts?.storage);
  const accountVariant = isPaywallVariant(opts?.accountVariant) ? opts.accountVariant : null;

  if (accountVariant) {
    if (existing) {
      if (existing.variant !== accountVariant) {
        writePaywallRecord({ ...existing, variant: accountVariant }, opts?.storage);
      }
    } else {
      writePaywallRecord(
        { variant: accountVariant, firstShownAt: null, dismissedAt: null, claimedAt: null },
        opts?.storage,
      );
    }
    return accountVariant;
  }

  if (existing) return existing.variant;

  const variant = pickRandomPaywallVariant();
  writePaywallRecord(
    { variant, firstShownAt: null, dismissedAt: null, claimedAt: null },
    opts?.storage,
  );
  return variant;
}

/** Reconciles local paywall state with signed-in account metadata (variant & claimed timestamp). */
export function syncPaywallRecordWithAccount(opts: {
  accountVariant?: PaywallVariant | null;
  accountClaimedAt?: string | null;
  storage?: Storage;
}): PremiumPaywallRecord | null {
  const existing = readPaywallRecord(opts.storage);
  const accountVariant = isPaywallVariant(opts.accountVariant) ? opts.accountVariant : null;
  const accountClaimedAt =
    typeof opts.accountClaimedAt === "string" && opts.accountClaimedAt.length > 0
      ? opts.accountClaimedAt
      : null;

  if (!existing && !accountVariant && !accountClaimedAt) {
    return null;
  }

  if (!existing) {
    const record: PremiumPaywallRecord = {
      variant: accountVariant ?? pickRandomPaywallVariant(),
      firstShownAt: null,
      dismissedAt: null,
      claimedAt: accountClaimedAt,
    };
    writePaywallRecord(record, opts.storage);
    return record;
  }

  const nextVariant = accountVariant ?? existing.variant;
  const nextClaimedAt = existing.claimedAt ?? accountClaimedAt;

  if (nextVariant !== existing.variant || nextClaimedAt !== existing.claimedAt) {
    const updated: PremiumPaywallRecord = {
      ...existing,
      variant: nextVariant,
      claimedAt: nextClaimedAt,
    };
    if (nextClaimedAt && existing.pendingClaimAt !== undefined) {
      updated.pendingClaimAt = null;
    }
    writePaywallRecord(updated, opts.storage);
    return updated;
  }

  return existing;
}

export function markPaywallShown(
  variant: PaywallVariant,
  now?: Date,
  storage?: Storage,
): PremiumPaywallRecord {
  const existing = readPaywallRecord(storage);
  const iso = (now ?? new Date()).toISOString();
  const record: PremiumPaywallRecord = existing
    ? {
        ...existing,
        firstShownAt: existing.firstShownAt ?? iso,
        lastShownAt: iso,
      }
    : {
        variant,
        firstShownAt: iso,
        lastShownAt: iso,
        dismissedAt: null,
        claimedAt: null,
      };
  writePaywallRecord(record, storage);
  return record;
}

export function markPaywallDismissed(
  variant: PaywallVariant,
  now?: Date,
  storage?: Storage,
): PremiumPaywallRecord {
  const existing = readPaywallRecord(storage);
  const iso = (now ?? new Date()).toISOString();
  const record: PremiumPaywallRecord = existing
    ? {
        ...existing,
        firstShownAt: existing.firstShownAt ?? iso,
        dismissedAt: iso,
      }
    : {
        variant,
        firstShownAt: iso,
        dismissedAt: iso,
        claimedAt: null,
      };
  writePaywallRecord(record, storage);
  return record;
}

export function markPaywallClaimed(claimedAt?: string, storage?: Storage): PremiumPaywallRecord {
  const existing = readPaywallRecord(storage);
  const iso = claimedAt ?? new Date().toISOString();
  const record: PremiumPaywallRecord = existing
    ? {
        ...existing,
        claimedAt: existing.claimedAt ?? iso,
        ...(existing.pendingClaimAt !== undefined ? { pendingClaimAt: null } : {}),
      }
    : {
        variant: pickRandomPaywallVariant(),
        firstShownAt: null,
        dismissedAt: null,
        claimedAt: iso,
      };
  writePaywallRecord(record, storage);
  return record;
}

export function registerPaywallVariantSuperProperty(variant: PaywallVariant): void {
  registerSuperProperties({ paywall_variant: variant });
}

export function shouldAutoShowPaywall(params: {
  now?: number | Date;
  onboardingFinished: boolean;
  record: PremiumPaywallRecord | null;
  accountClaimedAt?: string | null;
  hasBlockingOverlay: boolean;
}): boolean {
  if (!isOfferOpen(params.now)) return false;
  if (!params.onboardingFinished) return false;
  if (params.hasBlockingOverlay) return false;
  if (params.accountClaimedAt) return false;
  if (params.record?.claimedAt || params.record?.pendingClaimAt) return false;
  const lastShown =
    params.record?.lastShownAt ?? params.record?.firstShownAt ?? params.record?.dismissedAt ?? null;
  if (!lastShown) return true;
  // Reshow (owner, 2026-12-09: "reshow the premium offer if ppl skip"):
  // someone who skips the offer sees it again, once on each later day, until
  // they claim it or the offer closes. Never twice in one day.
  return isEarlierCalendarDay(lastShown, params.now);
}

/** True when the offer has been shown before, so the next show is a reshow. */
export function isPaywallReshow(record: PremiumPaywallRecord | null): boolean {
  return Boolean(record?.lastShownAt ?? record?.firstShownAt ?? record?.dismissedAt);
}

/** Returns true if `isoTimestamp` falls on an earlier local calendar day than `now`. */
export function isEarlierCalendarDay(isoTimestamp: string, now?: number | Date): boolean {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) return false;
  const nowDate = now === undefined ? new Date() : now instanceof Date ? now : new Date(now);
  if (Number.isNaN(nowDate.getTime())) return false;
  return localDateKey(parsed, 0) < localDateKey(nowDate, 0);
}

export function shouldShowTodayPremiumBanner(params: {
  now?: number | Date;
  onboardingFinished: boolean;
  record: PremiumPaywallRecord | null;
  accountClaimedAt?: string | null;
}): boolean {
  if (!isOfferOpen(params.now)) return false;
  if (!params.onboardingFinished) return false;
  if (!params.record) return false;
  if (params.accountClaimedAt) return false;
  if (params.record.claimedAt || params.record.pendingClaimAt) return false;
  if (!params.record.dismissedAt) return false;
  return isEarlierCalendarDay(params.record.dismissedAt, params.now);
}

export function trackPremiumPaywallViewed(variant: PaywallVariant, trigger: PaywallTrigger): void {
  trackEvent("premium_paywall_viewed", { variant, trigger });
}

export function trackPremiumPaywallCtaTapped(variant: PaywallVariant, trigger?: PaywallTrigger): void {
  trackEvent("premium_paywall_cta_tapped", trigger ? { variant, trigger } : { variant });
}

export function trackPremiumPaywallDismissed(
  variant: PaywallVariant,
  method: PaywallDismissMethod,
): void {
  trackEvent("premium_paywall_dismissed", { variant, method });
}

export function trackPremiumSigninStarted(variant: PaywallVariant): void {
  trackEvent("premium_signin_started", { variant });
}

export function trackPremiumClaimed(variant: PaywallVariant, wasGuest: boolean): void {
  trackEvent("premium_claimed", { variant, was_guest: wasGuest });
}

export function trackPremiumBannerTapped(variant: PaywallVariant): void {
  trackEvent("premium_banner_tapped", { variant });
}
