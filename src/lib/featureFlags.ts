/**
 * Mike — remote feature flags (PostHog project flags) with safe local defaults.
 *
 * Three boolean flags drive Build 162's money and stability switches:
 *  - `paywall_enabled`         (default OFF)  the hard paywall (premiumGate.ts). Only read once
 *                                             `PAYWALLS_LIVE` below is true: until Mike is on the
 *                                             App Store no paywall opens, whatever PostHog says.
 *  - `revenuecat_enabled`      (default ON)   offer RevenueCat purchases, restore and the
 *                                             Customer Center. Off is a kill switch for
 *                                             selling only: an active `mike_pro` entitlement
 *                                             is still honoured, so nobody who paid loses Premium.
 *  - `crash_reporting_enabled` (default ON)   send sanitized crash reports (crashReporting.ts).
 *
 * Values come from PostHog once its SDK loads (analytics.ts feeds them in) and are cached in
 * localStorage, so the next cold start uses the last known values before PostHog has loaded.
 * When analytics is unconfigured, opted out or blocked, the defaults above apply forever.
 * Reading a flag never sends anything and never throws.
 */

import { useSyncExternalStore } from "react";

export const FEATURE_FLAG_NAMES = ["paywall_enabled", "revenuecat_enabled", "crash_reporting_enabled"] as const;
export type FeatureFlagName = (typeof FEATURE_FLAG_NAMES)[number];

export const FEATURE_FLAG_DEFAULTS: Readonly<Record<FeatureFlagName, boolean>> = Object.freeze({
  paywall_enabled: false,
  revenuecat_enabled: true,
  crash_reporting_enabled: true,
});

/**
 * The App Store launch switch (Fin, 2026-12-22): no paywall is shown to anyone before Mike ships on the App Store.
 * While this is false, `paywall_enabled` always reads off, so a flag flipped in PostHog, or one cached on a device,
 * cannot open a paywall. To sell Mike Pro at launch: set it to true, ship that build, then turn `paywall_enabled` on
 * in PostHog. Test overrides still win, so the paywalls stay covered by tests meanwhile.
 */
export const PAYWALLS_LIVE: boolean = false;

export const FEATURE_FLAGS_STORAGE_KEY = "mike:feature-flags:v1";

type FlagValues = Partial<Record<FeatureFlagName, boolean>>;

let remote: FlagValues = {};
let overrides: FlagValues = {};
let hydrated = false;
let version = 0;
const listeners = new Set<() => void>();

function isFlagName(name: string): name is FeatureFlagName {
  return (FEATURE_FLAG_NAMES as readonly string[]).includes(name);
}

function readStorage(): FlagValues {
  try {
    if (typeof window === "undefined" || !window.localStorage) return {};
    const raw = window.localStorage.getItem(FEATURE_FLAGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: FlagValues = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (isFlagName(key) && typeof value === "boolean") out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function writeStorage(values: FlagValues): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(FEATURE_FLAGS_STORAGE_KEY, JSON.stringify(values));
  } catch {
    // Restricted storage: the in-memory values still apply this launch.
  }
}

function hydrateOnce(): void {
  if (hydrated) return;
  hydrated = true;
  remote = readStorage();
}

function notify(): void {
  version += 1;
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // A listener must never break flag delivery.
    }
  }
}

/** The current value of a flag: test override, then the launch switch, then the last PostHog value, then the safe default. */
export function getFeatureFlag(name: FeatureFlagName): boolean {
  if (typeof overrides[name] === "boolean") return overrides[name]!;
  if (name === "paywall_enabled" && !PAYWALLS_LIVE) return false;
  hydrateOnce();
  const value = remote[name];
  return typeof value === "boolean" ? value : FEATURE_FLAG_DEFAULTS[name];
}

export function isPaywallEnabled(): boolean {
  return getFeatureFlag("paywall_enabled");
}

export function isRevenueCatEnabled(): boolean {
  return getFeatureFlag("revenuecat_enabled");
}

export function isCrashReportingEnabled(): boolean {
  return getFeatureFlag("crash_reporting_enabled");
}

/** Every known flag's resolved value (used to bootstrap PostHog with the cached values). */
export function getFeatureFlagSnapshot(): Record<FeatureFlagName, boolean> {
  return {
    paywall_enabled: getFeatureFlag("paywall_enabled"),
    revenuecat_enabled: getFeatureFlag("revenuecat_enabled"),
    crash_reporting_enabled: getFeatureFlag("crash_reporting_enabled"),
  };
}

function coerceFlagValue(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  // A multivariate flag counts as on for any variant other than an explicit "false"/"off".
  if (typeof value === "string" && value.length > 0) return value !== "false" && value !== "off";
  return undefined;
}

/**
 * Apply the flag values PostHog just loaded. Only the three known flags are read; a known flag
 * missing from the payload falls back to its default (it was deleted or disabled remotely).
 * Call with `errorsLoading: true` to keep the cached values when PostHog could not load flags.
 */
export function applyRemoteFeatureFlags(values: Record<string, unknown> | null | undefined, options: { errorsLoading?: boolean } = {}): void {
  if (options.errorsLoading || !values || typeof values !== "object") return;
  hydrateOnce();
  const next: FlagValues = {};
  for (const name of FEATURE_FLAG_NAMES) {
    const coerced = coerceFlagValue(values[name]);
    if (coerced !== undefined) next[name] = coerced;
  }
  const changed = FEATURE_FLAG_NAMES.some((name) => next[name] !== remote[name]);
  remote = next;
  writeStorage(next);
  if (changed) notify();
}

/** Subscribe to flag changes (remote loads and test overrides). Returns an unsubscribe. */
export function subscribeFeatureFlags(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getVersion(): number {
  return version;
}

/** React hook: the live value of one flag, re-rendering when PostHog delivers a new value. */
export function useFeatureFlag(name: FeatureFlagName): boolean {
  useSyncExternalStore(subscribeFeatureFlags, getVersion, getVersion);
  return getFeatureFlag(name);
}

/** Force flag values in tests (merged over any previous overrides). */
export function setFeatureFlagOverridesForTests(values: FlagValues): void {
  overrides = { ...overrides, ...values };
  notify();
}

/** Clear overrides, cached remote values and storage between tests. */
export function resetFeatureFlagsForTests(): void {
  overrides = {};
  remote = {};
  hydrated = false;
  try {
    if (typeof window !== "undefined") window.localStorage?.removeItem(FEATURE_FLAGS_STORAGE_KEY);
  } catch {
    // Ignore restricted storage.
  }
  notify();
}
