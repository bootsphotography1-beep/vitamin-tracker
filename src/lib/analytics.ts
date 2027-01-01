/**
 * Mike — PostHog product analytics (privacy-first, Capacitor iOS + Web safe).
 *
 * Design rules:
 *  - Defers the separate `posthog-js` chunk until after first paint, while
 *    early events queue in memory (bounded) and flush in order as soon as the
 *    SDK finishes initializing.
 *  - Uses `persistence: "localStorage"` so distinct IDs survive reliably inside
 *    Capacitor iOS `capacitor://localhost` WebViews where cookies don't work.
 *  - No session replay, no autocapture, no raw emails / food names / medical
 *    values — only strictly allowlisted funnel, screen, session and interaction
 *    properties (screen names, time on screen, coarse local hour/weekday).
 *  - App Store privacy: no IDFA, no cross-app tracking, no device fingerprinting.
 *    Exceptions are captured (`capture_exceptions`) only after `before_send`
 *    scrubs them on the device (privacyScrub.ts): no emails, tokens, food,
 *    nutrition or health values, no URL query strings or fragments.
 *    The `crash_reporting_enabled` flag turns every `$exception` off.
 *  - Remote feature flags (`paywall_enabled`, `revenuecat_enabled`,
 *    `crash_reporting_enabled`) are fed into featureFlags.ts when they load.
 *  - Person properties are an allowlist too: `is_premium`,
 *    `entitlement_source`, `auth_provider`, `app_version`, `platform`.
 *  - Every event, super-property and identify trait passes through an explicit
 *    per-event key allowlist before listeners or PostHog see it.
 *  - Complete no-op (zero network traffic) when `VITE_POSTHOG_KEY` is unset or
 *    still a placeholder.
 *  - Disables SDK referrer/campaign persistence and scrubs raw, initial and
 *    session URL metadata in `before_send`; only synthetic `/app/<screen>`
 *    pageview URLs survive.
 */

import { buckets, markFirst, recordOnboarding, states, type Milestone } from "./retention";
import type { CaptureResult } from "posthog-js";
import { applyRemoteFeatureFlags, isCrashReportingEnabled } from "./featureFlags";
import { fingerprintError, scrubDeep, scrubErrorName, scrubText, scrubUrl } from "./privacyScrub";

export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

const onboardingSteps = [
  "welcome", "name", "journey_starts", "about", "height", "weight", "goal", "activity", "exclusions",
  "reminders", "health", "choose_meal", "add_food", "review", "result", "targets_reveal", "account", "connect_agent",
] as const;
export type OnboardingStepName = typeof onboardingSteps[number];

// One allowlist for every event: established product metadata only. Health,
// nutrient, diary, food and goal values (including numeric weight goals) stay local.
export const SUPER_PROPERTY_ALLOWLIST = ["paywall_variant", "$app_build", "app_version"] as const;
export const IDENTIFY_TRAIT_ALLOWLIST = ["auth_provider", "is_premium", "entitlement_source", "app_version", "platform"] as const;
export type IdentifyTraitName = (typeof IDENTIFY_TRAIT_ALLOWLIST)[number];
export type EntitlementSource = "grandfathered" | "revenuecat" | "manual" | "none";
const ENTITLEMENT_SOURCES: readonly string[] = ["grandfathered", "revenuecat", "manual", "none"];

/** Properties on every purchase event: the package, never a price tied to the person. */
const PURCHASE_PROPERTIES = ["package_type", "product_id", "offering_id", "trigger"] as const;

export const EVENT_PROPERTY_ALLOWLIST = {
  first_meal_logged: [],
  first_workout_logged: [],
  first_custom_food_created: [],
  apple_watch_connected: [],
  apple_watch_synced: [],
  session_started: ["days_since_install_bucket", "active_streak_bucket"],
  entitlement_changed: ["from_state", "to_state"],
  package_selected: ["package_type", "placement"],
  trial_started: [],
  purchase_cancelled: [],
  restore_succeeded: ["restored_active"],
  restore_failed: [],
  onboarding_started: ["launch_type", "from_you", "initial_action"],
  onboarding_step_viewed: ["step", "from_you", "account_mode", "step_index", "unit_system"],
  onboarding_welcome_action: ["action", "from_you", "fast_shell"],
  onboarding_unit_system_selected: ["unit_system", "step"],
  onboarding_activity_inspected: ["selected", "surface"],
  onboarding_step_completed: [
    "step",
    "skipped",
    "has_age",
    "has_gender",
    "unit_system",
    "has_height",
    "has_weight",
    "did_save_profile",
    "food_count",
    "meal_slot",
    "has_name",
    "copied",
    "opened_steps",
  ],
  onboarding_first_meal_logged: ["meal_slot", "food_count"],
  onboarding_quick_pick_added: [],
  onboarding_add_method_tapped: ["method", "meal_slot"],
  onboarding_photo_logged: [],
  get_started_viewed: ["done"],
  get_started_tapped: ["item"],
  get_started_dismissed: ["done"],
  onboarding_account_submitted: ["mode", "status"],
  onboarding_completed: ["had_first_meal", "did_save_profile", "auth_mode", "from_you"],
  onboarding_deferred: ["step", "had_draft", "from_you"],
  onboarding_discarded: ["step", "from_you"],
  food_photo_captured: ["source", "segmentation_method", "has_cutout", "matched_count"],
  help_faq_opened: ["surface"],
  food_scale_link_clicked: ["scale_id", "surface"],
  recipe_meal_logged: ["meal_slot", "ingredient_count"],
  // Meals manager (More > Meals): counts and booleans only. Never a meal name or id.
  meals_settings_opened: [],
  meal_added: ["meal_count"],
  meal_removed: ["meal_count"],
  meal_renamed: ["is_default"],
  meals_reordered: [],
  recipe_assistant_asked: ["used_apple_intelligence", "searched_online", "suggestion_count"],
  auth_oauth_started: ["provider", "platform"],
  auth_oauth_succeeded: ["provider", "platform"],
  auth_oauth_failed: [
    "provider",
    "platform",
    "reason",
    "error_code",
    "underlying_domain",
    "underlying_code",
    "attempt",
  ],
  auth_oauth_canceled: ["provider", "platform"],
  premium_paywall_viewed: ["variant", "trigger", "placement"],
  premium_paywall_cta_tapped: ["variant", "trigger"],
  premium_paywall_dismissed: ["variant", "method"],
  premium_signin_started: ["variant"],
  founding_notice_shown: [],
  founding_notice_dismissed: [],
  premium_claimed: ["variant", "was_guest"],
  premium_banner_tapped: ["variant"],
  // RevenueCat purchases through Mike's own paywall screens (revenueCat.ts). Coarse error
  // categories only (never StoreKit message text); no receipts, no transaction ids.
  purchase_started: PURCHASE_PROPERTIES,
  purchase_completed: [...PURCHASE_PROPERTIES, "period_type"],
  purchase_failed: [...PURCHASE_PROPERTIES, "error_code", "cancelled", "pending"],
  purchase_restored: ["trigger", "status", "restored_active", "error_code"],
  customer_center_opened: ["surface", "presented", "fallback"],
  // Coarse launch timing: rounded to 100 ms and bucketed. No device model, no memory figures.
  app_startup_timed: ["ready_ms", "ready_bucket", "launch_kind"],
  $pageview: ["$current_url", "$pathname", "$screen_name", "title", "screen", "layout", "previous_screen"],
  tab_viewed: ["tab", "previous_tab", "layout"],
  screen_exited: ["screen", "layout", "seconds", "next_screen", "recovered"],
  app_opened: ["cold_start", "open_count", "days_since_first_open", "away_minutes"],
  app_foregrounded: ["cold_start", "open_count", "away_seconds"],
  app_backgrounded: ["last_screen", "layout", "foreground_seconds", "duration_seconds", "screens_viewed", "recovered"],
  food_logged: ["items", "first_meal", "from_screen", "layout"],
  mike_message_sent: ["route", "characters_bucket", "layout"],
  charts_range_changed: ["range"],
  chart_detail_opened: ["chart"],
  today_layout_changed: ["section", "action"],
} satisfies Record<string, readonly string[]>;

export type AnalyticsEventName = keyof typeof EVENT_PROPERTY_ALLOWLIST;

export interface AnalyticsRecord {
  event: AnalyticsEventName;
  properties: Record<string, unknown>;
  timestamp: number;
}

export interface PostHogConfig {
  apiKey: string;
  apiHost: string;
  configured: boolean;
}

const KEY_PLACEHOLDERS = [
  "your-posthog",
  "phc_your",
  "placeholder",
  "example",
  "changeme",
];

function readEnv(name: "VITE_POSTHOG_KEY" | "VITE_POSTHOG_HOST"): string {
  // Read `import.meta.env` literally: Vite only injects env values where that
  // exact expression appears (an aliased `import.meta` left PostHog unconfigured
  // in every dev and production build).
  const env = typeof import.meta !== "undefined" && import.meta.env ? import.meta.env : undefined;
  const value = name === "VITE_POSTHOG_KEY" ? env?.VITE_POSTHOG_KEY : env?.VITE_POSTHOG_HOST;
  return typeof value === "string" ? value.trim() : "";
}

/** Browsers driven by automation (Playwright/WebDriver e2e runs) never send
 *  analytics, so test traffic cannot pollute the real PostHog project. */
function isAutomatedBrowser(): boolean {
  return typeof navigator !== "undefined" && navigator.webdriver === true;
}

/** Read the SDK's existing consent marker without loading its code. */
function isOptedOut(apiKey: string): boolean {
  if (typeof window === "undefined") return false;
  const browserNavigator = window.navigator as Navigator & { msDoNotTrack?: string; globalPrivacyControl?: boolean };
  const browserWindow = window as Window & { doNotTrack?: string };
  if ([browserNavigator.doNotTrack, browserNavigator.msDoNotTrack, browserWindow.doNotTrack,
    browserNavigator.globalPrivacyControl].some((value) => value === true || value === "1" || value === "yes" || value === "true")) {
    return true;
  }

  const key = `__ph_opt_in_out_${apiKey}`;
  let consent: string | null = null;
  try {
    consent = window.localStorage.getItem(key);
  } catch {
    // WKWebView and restricted browser contexts can disable local storage.
  }
  if (!consent) {
    const prefix = `${key}=`;
    try {
      const cookie = document.cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(prefix));
      if (cookie) consent = decodeURIComponent(cookie.slice(prefix.length));
    } catch {
      // Cookies can be unavailable too.
    }
  }
  return consent === "0" || consent === "false" || consent === "no";
}

export function analyticsOptedOut() {
  return isOptedOut(readPostHogConfig().apiKey);
}

function canSendAnalytics(config: PostHogConfig): boolean {
  if (!config.configured || isAutomatedBrowser()) return false;
  if (!isOptedOut(config.apiKey)) return true;
  queue.length = 0;
  return false;
}

export function canPersistAnalyticsVisit(): boolean {
  return canSendAnalytics(readPostHogConfig());
}

function validHost(raw: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export function isConfiguredPostHogEnv(apiKey: string, apiHost: string): boolean {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey || trimmedKey.length < 8) return false;
  const lower = trimmedKey.toLowerCase();
  if (KEY_PLACEHOLDERS.some((p) => lower.includes(p))) return false;
  return validHost(apiHost.trim() || DEFAULT_POSTHOG_HOST);
}

export function readPostHogConfig(): PostHogConfig {
  const apiKey = readEnv("VITE_POSTHOG_KEY");
  const rawHost = readEnv("VITE_POSTHOG_HOST") || DEFAULT_POSTHOG_HOST;
  const apiHost = validHost(rawHost) ? rawHost.replace(/\/+$/, "") : DEFAULT_POSTHOG_HOST;
  return {
    apiKey,
    apiHost,
    configured: isConfiguredPostHogEnv(apiKey, apiHost),
  };
}

function detectPlatform(): "ios" | "android" | "web" {
  if (typeof window === "undefined") return "web";
  const cap = (window as Window & { Capacitor?: { getPlatform?: () => string } }).Capacitor;
  const platform = cap?.getPlatform?.();
  if (platform === "ios") return "ios";
  if (platform === "android") return "android";
  return "web";
}

interface CaptureOptions {
  timestamp: Date;
  send_instantly: true;
  transport?: "sendBeacon";
}

interface PostHogClientLike {
  init: (token: string, config?: Record<string, unknown>) => void;
  capture: (event: string, properties?: Record<string, unknown>, options?: CaptureOptions) => unknown;
  identify: (distinctId: string, properties?: Record<string, unknown>) => void;
  register?: (properties: Record<string, unknown>) => void;
  reset: () => void;
  get_distinct_id?: () => string;
  captureException?: (error: unknown, properties?: Record<string, unknown>) => unknown;
  onFeatureFlags?: (
    callback: (flags: string[], variants: Record<string, unknown>, context?: { errorsLoading?: boolean }) => void,
  ) => unknown;
}

/** The analytics platform name used in properties (Capacitor's, or web). */
export function detectAnalyticsPlatform(): "ios" | "android" | "web" {
  return detectPlatform();
}

// PostHog adds these after our wrapper's allowlist has run. Some are complete
// URLs, while others are query/referrer values extracted from those URLs.
const POSTHOG_SENSITIVE_PROPERTY_KEYS = new Set([
  "$current_url", "$host", "$pathname", "$referrer", "$referring_domain",
  "$prev_pageview_pathname", "$search_engine", "$sentry_url", "$external_click_url",
  "$fbc", "$fbp", "current_url", "host", "pathname", "referrer",
  "referring_domain", "url", "ph_keyword", "search_engine", "fbc", "fbp",
  "gad_source", "mc_cid", "gclid", "gclsrc", "dclid", "gbraid", "wbraid",
  "fbclid", "msclkid", "twclid", "li_fat_id", "igshid", "ttclid", "rdt_cid",
  "epik", "qclid", "sccid", "sscid", "oppref", "bfcid", "irclid", "_kx",
]);
const SYNTHETIC_SCREEN_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

function isSensitivePostHogProperty(key: string): boolean {
  const normalized = key.toLowerCase();
  return normalized.startsWith("$initial_") ||
    normalized.startsWith("$session_entry_") ||
    normalized.startsWith("utm_") ||
    POSTHOG_SENSITIVE_PROPERTY_KEYS.has(normalized);
}

function syntheticPageviewPath(eventName: string, properties: Record<string, unknown>): string | null {
  if (eventName !== "$pageview") return null;
  const pathname = properties.$pathname;
  const screen = properties.$screen_name ?? properties.screen;
  if (typeof pathname !== "string" || typeof screen !== "string") return null;
  if (!SYNTHETIC_SCREEN_NAME_RE.test(screen) || pathname !== `/app/${screen}`) return null;
  return pathname;
}

function isSyntheticPageviewUrl(value: unknown, pathname: string): boolean {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:" || url.protocol === "capacitor:") &&
      !url.username && !url.password && url.pathname === pathname &&
      url.href === `${url.protocol}//${url.host}${pathname}`;
  } catch {
    return false;
  }
}

function sanitizePersonAttributes(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const safe = pickAllowlisted(value as Record<string, unknown>, IDENTIFY_TRAIT_ALLOWLIST);
  return Object.keys(safe).length > 0 ? safe : undefined;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function sanitizeNestedPostHogValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeNestedPostHogValue);
  if (isPlainRecord(value)) return sanitizePostHogProperties(value, "", false);
  return value;
}

function sanitizePostHogProperties(
  properties: Record<string, unknown>,
  eventName: string,
  root: boolean,
): Record<string, unknown> {
  const syntheticPath = root ? syntheticPageviewPath(eventName, properties) : null;
  const keepCurrentUrl = syntheticPath !== null && isSyntheticPageviewUrl(properties.$current_url, syntheticPath);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(properties)) {
    if (key === "$set" || key === "$set_once") {
      const safe = sanitizePersonAttributes(value);
      if (safe) out[key] = safe;
      continue;
    }
    if (root && key === "$pathname" && syntheticPath !== null) {
      out[key] = value;
      continue;
    }
    if (root && key === "$current_url" && keepCurrentUrl) {
      out[key] = value;
      continue;
    }
    if (isSensitivePostHogProperty(key)) continue;
    out[key] = sanitizeNestedPostHogValue(value);
  }
  return out;
}

/** Final privacy gate after PostHog has added browser, session and person metadata. */
export function sanitizePostHogCaptureForSend(capture: CaptureResult): CaptureResult {
  const result = {
    ...capture,
    properties: sanitizePostHogProperties(capture.properties, capture.event, true),
  } as CaptureResult;
  const set = sanitizePersonAttributes(capture.$set);
  if (set) result.$set = set;
  else delete result.$set;
  const setOnce = sanitizePersonAttributes(capture.$set_once);
  if (setOnce) result.$set_once = setOnce;
  else delete result.$set_once;
  return result;
}

export const ANALYTICS_ANON_ID_KEY = "mike:analytics-anon-id:v1";
export const ANALYTICS_IDENTIFIED_ID_KEY = "mike:analytics-identified-id:v1";

const SAFE_DISTINCT_ID_RE = /^(?:[A-Za-z0-9._:-]{4,128}|\$device:[0-9a-f-]{36})$/i;

interface PersistedIdentifiedState {
  id: string;
  traitsKey: string;
}

type PendingCapture = {
  kind: "capture";
  event: AnalyticsEventName | "$set";
  properties: Record<string, unknown>;
  options?: CaptureOptions;
  onCaptured?: () => void;
};

type PendingOp =
  | PendingCapture
  | { kind: "exception"; error: Error; properties: Record<string, unknown> }
  | { kind: "identify"; userId: string; traits?: Record<string, unknown> }
  | { kind: "register"; properties: Record<string, unknown> }
  | { kind: "reset" };

let client: PostHogClientLike | null = null;
let loading: Promise<void> | null = null;
let cancelScheduledLoad: (() => void) | undefined;
let initialized = false;
let superProperties: Record<string, unknown> = {};
let cachedAnonId: string | null = null;
let currentIdentifiedUserId: string | null = null;
let currentIdentifiedTraitsKey: string | null = null;
let persistedIdentifiedInStorage = false;
let identityHydrated = false;
let bootSnapshot: { anonId: string; identifiedId: string | null } | null = null;
const queue: PendingOp[] = [];
const listeners = new Set<(record: AnalyticsRecord) => void>();

/** Maximum pending operations. The oldest drop first. */
export const MAX_PENDING_ANALYTICS_OPS = 100;

function isValidDistinctId(value: unknown): value is string {
  return typeof value === "string" && SAFE_DISTINCT_ID_RE.test(value.trim());
}

function generateAnonymousId(): string {
  const cryptoObj = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (typeof cryptoObj?.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }
  if (typeof cryptoObj?.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    cryptoObj.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `anon-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function readNativeInstallId(): string | null {
  if (typeof window === "undefined") return null;
  const raw = (window as Window & { __mikeAnalyticsInstallId?: unknown }).__mikeAnalyticsInstallId;
  return isValidDistinctId(raw) ? raw.trim() : null;
}

function writeNativeInstallId(id: string): void {
  if (typeof window === "undefined" || !isValidDistinctId(id)) return;
  try {
    (window as Window & { __mikeAnalyticsInstallId?: string }).__mikeAnalyticsInstallId = id;
  } catch {
    // Read-only global in restricted contexts.
  }
  try {
    const webkit = (window as Window & {
      webkit?: { messageHandlers?: { mikeAnalyticsId?: { postMessage: (v: unknown) => void } } };
    }).webkit;
    webkit?.messageHandlers?.mikeAnalyticsId?.postMessage({ id });
  } catch {
    // Non-iOS web runtime.
  }
}

function writeLocalStorage(key: string, value: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    // Restricted storage context.
    return false;
  }
}

function removeLocalStorage(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Restricted storage context.
  }
}

function readLocalStorage(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function readLegacyPostHogState(apiKey: string): {
  distinctId?: string;
  deviceId?: string;
  userState?: string;
} | null {
  if (!apiKey) return null;
  const raw = readLocalStorage(`ph_${apiKey}_posthog`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      distinctId: isValidDistinctId(parsed.distinct_id) ? parsed.distinct_id.trim() : undefined,
      deviceId: isValidDistinctId(parsed.$device_id) ? parsed.$device_id.trim() : undefined,
      userState: typeof parsed.$user_state === "string" ? parsed.$user_state : undefined,
    };
  } catch {
    return null;
  }
}

const identityListeners = new Set<() => void>();
export function onAnalyticsIdentityChange(listener: () => void) {
  identityListeners.add(listener);
  return () => { identityListeners.delete(listener); };
}

function persistAnonymousId(id: string): string {
  const clean = id.trim();
  cachedAnonId = clean;
  writeLocalStorage(ANALYTICS_ANON_ID_KEY, clean);
  writeNativeInstallId(clean);
  queueMicrotask(() => identityListeners.forEach(listener => listener()));
  return clean;
}

/** Return this device's persisted anonymous distinct ID, creating one at most
 *  once and preserving any existing iOS Keychain or PostHog localStorage ID
 *  across app launches, updates and reinstalls. */
export function getOrCreateAnonymousId(apiKey: string = readPostHogConfig().apiKey): string {
  if (cachedAnonId) return cachedAnonId;

  // 1. iOS Keychain-backed install ID survives app reinstall and WKWebView eviction.
  const nativeId = readNativeInstallId();
  if (nativeId) {
    cachedAnonId = nativeId;
    writeLocalStorage(ANALYTICS_ANON_ID_KEY, nativeId);
    return nativeId;
  }

  // 2. Persisted localStorage anonymous ID survives every launch.
  const stored = readLocalStorage(ANALYTICS_ANON_ID_KEY);
  if (isValidDistinctId(stored)) {
    return persistAnonymousId(stored);
  }

  // 3. Adopt any existing PostHog anonymous/device ID so upgrading users are not split.
  const legacy = readLegacyPostHogState(apiKey);
  const migrated = legacy
    ? (legacy.userState !== "identified" ? legacy.distinctId : undefined) ?? legacy.deviceId
    : undefined;
  if (migrated) {
    return persistAnonymousId(migrated);
  }

  return persistAnonymousId(generateAnonymousId());
}

function readPersistedIdentifiedState(apiKey: string = readPostHogConfig().apiKey): PersistedIdentifiedState | null {
  const raw = readLocalStorage(ANALYTICS_IDENTIFIED_ID_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { id?: unknown; traitsKey?: unknown };
      if (typeof parsed?.id === "string" && parsed.id.trim().length > 0) {
        return {
          id: parsed.id.trim(),
          traitsKey: typeof parsed.traitsKey === "string" ? parsed.traitsKey : "",
        };
      }
    } catch {
      if (raw.trim().length > 0) return { id: raw.trim(), traitsKey: "" };
    }
  }

  // Migrate already-identified sessions from PostHog's own storage on upgrade.
  const legacy = readLegacyPostHogState(apiKey);
  if (legacy?.userState === "identified" && legacy.distinctId) {
    const state = { id: legacy.distinctId, traitsKey: "" };
    writeLocalStorage(ANALYTICS_IDENTIFIED_ID_KEY, JSON.stringify(state));
    return state;
  }
  return null;
}

function hydrateIdentityOnce(apiKey: string = readPostHogConfig().apiKey): void {
  if (identityHydrated) return;
  identityHydrated = true;
  const anonId = getOrCreateAnonymousId(apiKey);
  const persisted = readPersistedIdentifiedState(apiKey);
  currentIdentifiedUserId = persisted?.id ?? null;
  currentIdentifiedTraitsKey = persisted?.traitsKey ?? null;
  persistedIdentifiedInStorage = persisted !== null && readLocalStorage(ANALYTICS_IDENTIFIED_ID_KEY) !== null;
  bootSnapshot ??= {
    anonId,
    identifiedId: currentIdentifiedUserId,
  };
}

function persistIdentifiedState(userId: string, traitsKey: string): void {
  currentIdentifiedUserId = userId;
  currentIdentifiedTraitsKey = traitsKey;
  persistedIdentifiedInStorage = writeLocalStorage(
    ANALYTICS_IDENTIFIED_ID_KEY,
    JSON.stringify({ id: userId, traitsKey }),
  );
}

function clearIdentifiedState(): void {
  currentIdentifiedUserId = null;
  currentIdentifiedTraitsKey = null;
  persistedIdentifiedInStorage = false;
  removeLocalStorage(ANALYTICS_IDENTIFIED_ID_KEY);
}

function stableTraitsKey(traits: Record<string, unknown> | undefined): string {
  if (!traits) return "";
  const keys = Object.keys(traits).sort();
  if (keys.length === 0) return "";
  const ordered: Record<string, unknown> = {};
  for (const key of keys) ordered[key] = traits[key];
  return JSON.stringify(ordered);
}

export function anonymousAnalyticsId() {
  hydrateIdentityOnce();
  return currentIdentifiedUserId ? null : getOrCreateAnonymousId();
}

export function getAnalyticsDistinctId(): string {
  hydrateIdentityOnce();
  return currentIdentifiedUserId ?? getOrCreateAnonymousId();
}

function enqueue(op: PendingOp): void {
  queue.push(op);
  if (queue.length > MAX_PENDING_ANALYTICS_OPS) queue.shift();
}

function captureOrQueue(op: PendingCapture) {
  if (!client || !initialized) {
    enqueue(op);
    initAnalytics();
    return;
  }
  try {
    if (!op.options) client.capture(op.event, op.properties);
    else if (client.capture(op.event, op.properties, op.options)) op.onCaptured?.();
  } catch {
    // Keep an interrupted visit on disk if the SDK could not accept it.
  }
}

function flushQueue() {
  if (!client || !initialized) return;
  while (queue.length > 0) {
    const op = queue.shift()!;
    try {
      if (op.kind === "capture") {
        captureOrQueue(op);
      } else if (op.kind === "exception") {
        client.captureException?.(op.error, op.properties);
      } else if (op.kind === "identify") {
        client.identify(op.userId, op.traits);
      } else if (op.kind === "register") {
        client.register?.(op.properties);
      } else if (op.kind === "reset") {
        client.reset();
        const postResetId = client.get_distinct_id?.();
        if (isValidDistinctId(postResetId)) {
          persistAnonymousId(postResetId);
        }
      }
    } catch {
      // Analytics must never interrupt user actions.
    }
  }
}

/** Upper bound on waiting for first paint. Armed in every case so a view that
 *  never emits first-contentful-paint (e.g. a dropped FCP entry in WKWebView)
 *  still loads PostHog and flushes the queue. */
const FIRST_PAINT_CEILING_MS = 10_000;

/** Wait for content paint when observable, then give the browser two frames
 *  and an idle slot. The 5 s timer covers older WKWebViews and hidden pages;
 *  the 10 s ceiling covers views that never report a paint. */
function afterFirstPaint(run: () => void): () => void {
  let done = false;
  let waitingForPaint = false;
  let observer: PerformanceObserver | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let ceiling: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    done = true;
    clearTimeout(deadline);
    clearTimeout(ceiling);
    observer?.disconnect();
    globalThis.document?.removeEventListener("visibilitychange", onVisibilityChange);
  };
  const once = () => {
    if (done) return;
    stop();
    run();
  };
  ceiling = setTimeout(once, FIRST_PAINT_CEILING_MS);
  const scheduleFallback = () => {
    deadline ??= setTimeout(() => {
      deadline = undefined;
      if (!waitingForPaint || document.visibilityState === "hidden") once();
    }, 5000);
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") scheduleFallback();
  };
  const scheduleAfterFrames = () => {
    if (done) return;
    waitingForPaint = false;
    scheduleFallback();
    const idle = () => {
      if (done) return;
      if (typeof requestIdleCallback === "function") requestIdleCallback(once, { timeout: 2000 });
      else setTimeout(once, 1);
    };
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => requestAnimationFrame(idle));
    } else {
      setTimeout(idle, 0);
    }
  };

  try {
    if (typeof document !== "undefined" && typeof PerformanceObserver !== "undefined" &&
      PerformanceObserver.supportedEntryTypes?.includes("paint")) {
      observer = new PerformanceObserver((list) => {
        if (list.getEntriesByName("first-contentful-paint").length === 0) return;
        observer?.disconnect();
        scheduleAfterFrames();
      });
      observer.observe({ type: "paint", buffered: true });
      waitingForPaint = true;
      document.addEventListener("visibilitychange", onVisibilityChange);
      onVisibilityChange();
      return stop;
    }
  } catch {
    observer?.disconnect();
  }
  scheduleAfterFrames();
  return stop;
}

/** Schedule PostHog to load after first paint if configured via
 *  `VITE_POSTHOG_KEY`. Safe to call multiple times; idempotent and completely
 *  silent when unconfigured, opted out, or running in browser automation. */
export function initAnalytics(): void {
  if (initialized || loading || cancelScheduledLoad) return;
  const cfg = readPostHogConfig();
  if (!canSendAnalytics(cfg)) return;
  hydrateIdentityOnce(cfg.apiKey);
  cancelScheduledLoad = afterFirstPaint(() => {
    cancelScheduledLoad = undefined;
    if (canSendAnalytics(cfg)) loadPostHog(cfg);
  });
}

function loadPostHog(cfg: PostHogConfig): void {
  if (initialized || loading) return;
  hydrateIdentityOnce(cfg.apiKey);
  const bootstrapIdentity = bootSnapshot ?? {
    anonId: getOrCreateAnonymousId(cfg.apiKey),
    identifiedId: currentIdentifiedUserId,
  };
  loading = import("posthog-js")
    .then((mod) => {
      if (!canSendAnalytics(cfg)) return;
      const ph = (mod.default ?? mod) as unknown as PostHogClientLike;
      if (!ph || typeof ph.init !== "function") return;
      ph.init(cfg.apiKey, {
        api_host: cfg.apiHost,
        persistence: "localStorage",
        bootstrap: bootstrapIdentity.identifiedId
          ? { distinctID: bootstrapIdentity.identifiedId, isIdentifiedID: true }
          : { distinctID: bootstrapIdentity.anonId, isIdentifiedID: false },
        autocapture: false,
        capture_pageview: false,
        capture_pageleave: false,
        save_referrer: false,
        save_campaign_params: false,
        disable_capture_url_hashes: true,
        disable_session_recording: true,
        // Keep Mike's privacy promise even if the PostHog project enables these
        // remotely: no web-vitals/network timing, dead clicks, heatmaps or surveys.
        capture_performance: false,
        capture_dead_clicks: false,
        capture_heatmaps: false,
        disable_surveys: true,
        person_profiles: "identified_only",
        respect_dnt: true,
        // Error tracking: unhandled errors and rejections only (never console output). Every
        // `$exception`, Mike's own or the SDK's, is scrubbed, deduped and rate-limited in before_send.
        capture_exceptions: {
          capture_unhandled_errors: true,
          capture_unhandled_rejections: true,
          capture_console_errors: false,
        },
        // One gate: Mike's scrubber (URLs, exceptions, crash flag), then the final metadata allowlist.
        before_send: beforeSendToPostHog,
      });
      client = ph;
      ph.register?.(analyticsRelease());
      initialized = true;
      subscribeRemoteFlags(ph);
      flushQueue();
    })
    .catch(() => {
      // Analytics must never interrupt startup.
    })
    .finally(() => {
      loading = null;
    });
}

function subscribeRemoteFlags(ph: PostHogClientLike): void {
  if (typeof ph.onFeatureFlags !== "function") return;
  try {
    ph.onFeatureFlags((_flags, variants, context) => {
      applyRemoteFeatureFlags(variants, { errorsLoading: context?.errorsLoading === true });
    });
  } catch {
    // Flags keep their cached or default values.
  }
}

/* ------------------------------------------------------------------ exceptions */

/** Same error (fingerprint) reaches PostHog at most once a minute… */
export const EXCEPTION_DEDUPE_MS = 60_000;
/** …at most 5 exceptions a minute overall… */
export const MAX_EXCEPTIONS_PER_MINUTE = 5;
/** …and at most 25 per app session, so an error loop can never flood PostHog. */
export const MAX_EXCEPTIONS_PER_SESSION = 25;

const recentExceptionFingerprints = new Map<string, number>();
let exceptionTimes: number[] = [];
let exceptionsThisSession = 0;

/** Context crashReporting.ts adds to SDK-captured exceptions (app version, screen…). */
export interface ExceptionContext {
  app_version?: string;
  build_number?: string;
  platform?: string;
  screen?: string | null;
  session_id?: string;
}
let exceptionContextProvider: (() => ExceptionContext) | null = null;

/** crashReporting.ts registers how to describe the running app on an `$exception`. */
export function setExceptionContextProvider(provider: (() => ExceptionContext) | null): void {
  exceptionContextProvider = provider;
}

/** Shared PostHog exception gate: dedupe by fingerprint, then per-minute and per-session caps. */
export function admitPostHogException(fingerprint: string, now: number = Date.now()): boolean {
  const last = recentExceptionFingerprints.get(fingerprint);
  if (last !== undefined && now - last < EXCEPTION_DEDUPE_MS) return false;
  if (exceptionsThisSession >= MAX_EXCEPTIONS_PER_SESSION) return false;
  exceptionTimes = exceptionTimes.filter((t) => now - t < 60_000);
  if (exceptionTimes.length >= MAX_EXCEPTIONS_PER_MINUTE) return false;
  exceptionTimes.push(now);
  exceptionsThisSession += 1;
  recentExceptionFingerprints.set(fingerprint, now);
  if (recentExceptionFingerprints.size > 200) {
    const oldest = recentExceptionFingerprints.keys().next().value;
    if (oldest !== undefined) recentExceptionFingerprints.delete(oldest);
  }
  return true;
}

const URL_PROPERTY_KEYS = ["$current_url", "$referrer", "$initial_referrer", "$initial_current_url", "$referring_domain"];

function scrubUrlProperties(target: Record<string, unknown> | undefined): void {
  if (!target || typeof target !== "object") return;
  for (const key of URL_PROPERTY_KEYS) {
    const value = target[key];
    if (typeof value === "string") target[key] = scrubUrl(value);
  }
}

interface PostHogEventLike {
  event?: string;
  properties?: Record<string, unknown>;
  $set?: Record<string, unknown>;
  $set_once?: Record<string, unknown>;
}

/**
 * PostHog `before_send`: the last stop before anything leaves the device.
 *  - Every event: URL properties lose their query string and fragment (Supabase can put tokens there).
 *  - `$exception`: dropped while `crash_reporting_enabled` is off; the exception list, message
 *    and stack are scrubbed (privacyScrub.ts) and source context is removed; exceptions the SDK
 *    autocaptured share Mike's dedupe and rate limits and get the same app metadata.
 * Returns null to drop the event. Never throws (a failure drops the exception, keeps other events).
 */
export function scrubPostHogEvent<T extends PostHogEventLike | null>(event: T): T | null {
  if (!event || typeof event !== "object") return event;
  const isException = event.event === "$exception";
  try {
    scrubUrlProperties(event.properties);
    scrubUrlProperties(event.$set);
    scrubUrlProperties(event.$set_once);
    if (!isException) return event;
    if (!isCrashReportingEnabled()) return null;
    const props = event.properties ?? {};
    for (const key of Object.keys(props)) {
      if (key === "$exception_list") {
        props[key] = scrubDeep(props[key]);
      } else if (key.startsWith("$exception_") && key !== "$exception_fingerprint" && key !== "$exception_level") {
        props[key] = typeof props[key] === "string" ? scrubText(props[key]) : scrubDeep(props[key]);
      }
    }
    if (props.mike_reporter !== true) {
      // Captured by the SDK itself (an unhandled error Mike's own handler did not see first).
      const list = Array.isArray(props.$exception_list) ? (props.$exception_list as Array<Record<string, unknown>>) : [];
      const first = list[0] ?? {};
      const name = scrubErrorName(first.type ?? props.$exception_type);
      const message = scrubText(first.value ?? props.$exception_message);
      const fingerprint = fingerprintError(name, message);
      if (!admitPostHogException(fingerprint)) return null;
      const context = exceptionContextProvider?.() ?? {};
      Object.assign(props, {
        app_name: "mike",
        app_version: context.app_version,
        build_number: context.build_number,
        platform: context.platform ?? detectPlatform(),
        screen: context.screen ?? undefined,
        severity: "error",
        fingerprint,
        $exception_fingerprint: fingerprint,
        source: "posthog_autocapture",
      });
    }
    event.properties = props;
    return event;
  } catch {
    return isException ? null : event;
  }
}

/**
 * PostHog `before_send`, as installed: `scrubPostHogEvent` first (URL query and hash, scrubbed
 * and rate-limited `$exception`, dropped while crash reporting is off), then
 * `sanitizePostHogCaptureForSend` (SDK URL, referrer, campaign and person metadata). Returns null
 * to drop the event.
 */
export function beforeSendToPostHog(capture: CaptureResult | null): CaptureResult | null {
  const scrubbed = scrubPostHogEvent(capture);
  if (!scrubbed) return null;
  const result = sanitizePostHogCaptureForSend(scrubbed);
  // Includes SDK events during init, exceptions and the first event after reset.
  if (result.properties.recovered !== true) Object.assign(result.properties, analyticsRelease());
  return result;
}

/**
 * Send one already-sanitized crash to PostHog error tracking (`$exception`), queued until the
 * SDK loads. `properties.fingerprint` drives dedupe and grouping. Returns false when nothing
 * will be sent (unconfigured, opted out, flag off, duplicate or rate-limited).
 */
export function captureAnalyticsException(error: Error, properties: Record<string, unknown> & { fingerprint: string }): boolean {
  const cfg = readPostHogConfig();
  if (!canSendAnalytics(cfg) || !isCrashReportingEnabled()) return false;
  if (!admitPostHogException(properties.fingerprint)) return false;
  const payload: Record<string, unknown> = {
    app_name: "mike",
    ...properties,
    mike_reporter: true,
    $exception_fingerprint: properties.fingerprint,
  };
  if (client && initialized) {
    try {
      client.captureException?.(error, payload);
    } catch {
      // Never break app flow.
    }
    return true;
  }
  enqueue({ kind: "exception", error, properties: payload });
  initAnalytics();
  return true;
}

/* ------------------------------------------------------------------ person properties */

let personTraits: Record<string, unknown> = {};

const SAFE_VERSION_RE = /^[\w.+-]{1,24}$/;

export function analyticsRelease() {
  const native = typeof window === "undefined" ? undefined
    : (window as Window & { __mikeRelease?: { version?: string; build?: string } }).__mikeRelease;
  const version = native?.version ?? (typeof __MIKE_VERSION__ === "string" ? __MIKE_VERSION__ : "");
  const build = native?.build ?? (detectPlatform() === "web" ? "web" : "");
  return {
    $app_build: typeof build === "string" && SAFE_VERSION_RE.test(build) ? build : "unknown",
    app_version: typeof version === "string" && SAFE_VERSION_RE.test(version) ? version : "unknown",
  };
}

/** Allowlisted person properties with value checks: nothing free-form reaches a profile. */
function sanitizeTraits(traits: Record<string, unknown> | undefined): Record<string, unknown> {
  const picked = pickAllowlisted(traits, IDENTIFY_TRAIT_ALLOWLIST);
  if ("is_premium" in picked && typeof picked.is_premium !== "boolean") delete picked.is_premium;
  if ("entitlement_source" in picked && !ENTITLEMENT_SOURCES.includes(String(picked.entitlement_source))) {
    delete picked.entitlement_source;
  }
  if ("auth_provider" in picked && (typeof picked.auth_provider !== "string" || !/^[a-z_]{1,32}$/.test(picked.auth_provider))) {
    delete picked.auth_provider;
  }
  if ("app_version" in picked && (typeof picked.app_version !== "string" || !SAFE_VERSION_RE.test(picked.app_version))) {
    delete picked.app_version;
  }
  if ("platform" in picked && !["ios", "android", "web"].includes(String(picked.platform))) delete picked.platform;
  return picked;
}

/**
 * Update the signed-in person's allowlisted properties (`is_premium`, `entitlement_source`…),
 * independent of the persisted identify marker. Queue in identity order so
 * a sign-out or account switch before first paint cannot retarget a $set.
 */
export function updateAnalyticsPersonProperties(traits: Partial<Record<IdentifyTraitName, unknown>>, userId?: string): void {
  const safe = sanitizeTraits(traits as Record<string, unknown>);
  if (Object.keys(safe).length === 0) return;
  const cfg = readPostHogConfig();
  if (!canSendAnalytics(cfg)) return;
  hydrateIdentityOnce(cfg.apiKey);
  if (!currentIdentifiedUserId || (userId && userId !== currentIdentifiedUserId)) return;
  captureOrQueue({ kind: "capture", event: "$set", properties: { ...analyticsRelease(), $set: safe } });
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** Coarse local time on every event, so usage can be read by the person's own
 *  hour and weekday (PostHog's own timestamps are in the project timezone). */
export function localTimeProperties(at: Date = new Date()): Record<string, unknown> {
  const hour = at.getHours();
  const dayPart = hour < 5 ? "night" : hour < 12 ? "morning" : hour < 17 ? "afternoon" : hour < 22 ? "evening" : "night";
  let timezone: string | undefined;
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    timezone = undefined;
  }
  return {
    local_hour: hour,
    local_weekday: WEEKDAYS[at.getDay()],
    local_day_part: dayPart,
    is_weekend: at.getDay() === 0 || at.getDay() === 6,
    ...(timezone ? { local_timezone: timezone } : {}),
  };
}

function isAllowedPrimitive(value: unknown): value is string | number | boolean | null {
  return value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function pickAllowlisted(
  source: Record<string, unknown> | undefined,
  allowedKeys: readonly string[],
): Record<string, unknown> {
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};
  const allowed = new Set(allowedKeys);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (!allowed.has(key)) continue;
    if (isAllowedPrimitive(value)) {
      out[key] = value;
    }
  }
  return out;
}

export function sanitizeAnalyticsProperties(
  event: AnalyticsEventName,
  properties: Record<string, unknown> = {},
): Record<string, unknown> {
  const eventKeys = Object.prototype.hasOwnProperty.call(EVENT_PROPERTY_ALLOWLIST, event)
    ? EVENT_PROPERTY_ALLOWLIST[event]
    : [];
  return sanitizeValues(pickAllowlisted(properties, [...eventKeys, ...SUPER_PROPERTY_ALLOWLIST]));
}

const MEAL_SLOT_VALUES: readonly string[] = ["breakfast", "lunch", "dinner", "snacks", "extra"];
const MEAL_ID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const allowedValues: Record<string, readonly string[]> = {
  step: onboardingSteps,
  from_state: states, to_state: states,
  period_type: ["trial", "intro", "normal"],
  trigger: ["launch", "onboarding", "banner", "account", "reshow", "session", "settings", "coach",
    "ask_mike", "ai_food_scan", "quick_log"].flatMap(name => [name, "upgrade_" + name, "pro_" + name]),
  days_since_install_bucket: buckets, active_streak_bucket: buckets,
  placement: ["offer", "coach", "ai_food_scan", "upgrade", "founding"],
  package_type: ["monthly", "annual", "lifetime", "weekly", "six_month", "three_month", "two_month", "custom"],
};

/** Value checks after the key allowlist. `meal_slot` is only ever a default slot or "extra": a meal id (uuid shape) is
 *  reported as "extra"; any other string (a custom meal's name) is dropped. `meal_count` is a whole number 0..10. */
function sanitizeValues(props: Record<string, unknown>): Record<string, unknown> {
  const out = { ...props };
  for (const [key, allowed] of Object.entries(allowedValues)) {
    if (key in out && (typeof out[key] !== "string" || !allowed.includes(out[key]))) delete out[key];
  }
  if (typeof out.skipped !== "boolean") delete out.skipped;
  if (typeof out.restored_active !== "boolean") delete out.restored_active;
  if ("meal_slot" in out) {
    const v = out.meal_slot;
    if (typeof v === "string" && MEAL_SLOT_VALUES.includes(v)) out.meal_slot = v;
    else if (typeof v === "string" && MEAL_ID_SHAPE.test(v)) out.meal_slot = "extra";
    else delete out.meal_slot;
  }
  if ("meal_count" in out) {
    const v = out.meal_count;
    if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 10) out.meal_count = v;
    else delete out.meal_count;
  }
  if ("is_default" in out && typeof out.is_default !== "boolean") delete out.is_default;
  return out;
}

export function trackFirst(event: Milestone) {
  if (markFirst(event)) trackEvent(event);
}

export function trackEvent(
  event: AnalyticsEventName,
  properties: Record<string, unknown> = {},
  visit?: { at: number; release: ReturnType<typeof analyticsRelease>; onCaptured?: () => void },
): void {
  // Unknown event names never reach listeners, the queue or PostHog.
  if (!Object.hasOwn(EVENT_PROPERTY_ALLOWLIST, event)) return;
  if (event === "onboarding_completed") recordOnboarding();
  const safeProperties = sanitizeAnalyticsProperties(event, properties);
  const enriched: Record<string, unknown> = {
    app_name: "mike",
    app_platform: detectPlatform(),
    ...localTimeProperties(visit ? new Date(visit.at) : undefined),
    ...superProperties,
    ...safeProperties,
    ...(visit ? { $app_build: visit.release.$app_build, app_version: visit.release.app_version } : analyticsRelease()),
  };

  if (listeners.size > 0) {
    const record: AnalyticsRecord = {
      event,
      properties: enriched,
      timestamp: visit?.at ?? Date.now(),
    };
    for (const listener of listeners) {
      try {
        listener(record);
      } catch {
        // Never break app flow from an analytics listener.
      }
    }
  }

  const cfg = readPostHogConfig();
  if (!canSendAnalytics(cfg)) return;

  captureOrQueue({
    kind: "capture", event, properties: enriched, onCaptured: visit?.onCaptured,
    options: visit && {
      timestamp: new Date(visit.at), send_instantly: true,
      ...(safeProperties.recovered ? {} : { transport: "sendBeacon" as const }),
    },
  });
}

export function trackOnboardingStep(
  step: OnboardingStepName,
  properties: Record<string, unknown> = {},
): void {
  trackEvent("onboarding_step_viewed", { ...properties, step });
}

export function identifyUser(userId: string, traits?: Record<string, unknown>): void {
  const cleanId = typeof userId === "string" ? userId.trim() : "";
  if (!cleanId) return;
  const cfg = readPostHogConfig();
  if (!canSendAnalytics(cfg)) return;
  hydrateIdentityOnce(cfg.apiKey);
  if (traits) personTraits = { ...personTraits, ...sanitizeTraits(traits) };
  const safeTraits = sanitizeTraits(personTraits);
  const payloadTraits = Object.keys(safeTraits).length > 0 ? safeTraits : undefined;
  const traitsKey = stableTraitsKey(payloadTraits);

  // If another tab cleared the persisted identified marker via sign-out,
  // forget our cached in-memory identity so a fresh sign-in re-identifies.
  if (persistedIdentifiedInStorage && readLocalStorage(ANALYTICS_IDENTIFIED_ID_KEY) === null) {
    currentIdentifiedUserId = null;
    currentIdentifiedTraitsKey = null;
    persistedIdentifiedInStorage = false;
  }

  // Deduplicate repeated identify calls for the same user (across launches,
  // StrictMode remounts and token refreshes) so PostHog never gets redundant
  // $identify events or re-aliases the same account.
  if (currentIdentifiedUserId === cleanId && currentIdentifiedTraitsKey === traitsKey) {
    return;
  }

  persistIdentifiedState(cleanId, traitsKey);
  identityListeners.forEach(listener => listener());

  if (client && initialized) {
    try {
      client.identify(cleanId, payloadTraits);
    } catch {
      // Ignore analytics errors.
    }
    return;
  }

  enqueue({ kind: "identify", userId: cleanId, traits: payloadTraits });
  initAnalytics();
}

export function registerSuperProperties(properties: Record<string, unknown>): void {
  // Build and version come only from the installed release.
  const safe = pickAllowlisted(properties, ["paywall_variant"]);
  if (Object.keys(safe).length === 0) return;
  superProperties = { ...superProperties, ...safe };
  const cfg = readPostHogConfig();
  if (!canSendAnalytics(cfg)) return;

  if (client && initialized) {
    try {
      client.register?.(safe);
    } catch {
      // Ignore analytics errors.
    }
    return;
  }

  enqueue({ kind: "register", properties: { ...safe } });
  initAnalytics();
}

export function getSuperPropertiesForTests(): Record<string, unknown> {
  return { ...superProperties };
}

export function resetAnalytics(): void {
  const cfg = readPostHogConfig();
  if (!canSendAnalytics(cfg)) return;
  hydrateIdentityOnce(cfg.apiKey);
  clearIdentifiedState();
  personTraits = {};

  if (client && initialized) {
    try {
      client.reset();
      const postResetId = client.get_distinct_id?.();
      persistAnonymousId(isValidDistinctId(postResetId) ? postResetId : generateAnonymousId());
    } catch {
      // Ignore analytics errors.
    }
    return;
  }

  // Rotate our persisted anonymous ID for subsequent launches while letting
  // `flushQueue` execute the queued `client.reset()` in exact chronological order.
  persistAnonymousId(generateAnonymousId());
  enqueue({ kind: "reset" });
}

/** Subscribe to emitted analytics events (primarily for deterministic testing). */
export function onAnalyticsEvent(listener: (record: AnalyticsRecord) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Reset ONLY in-memory module state (keeping localStorage / Keychain intact)
 *  to simulate a fresh app launch / reload in tests. */
export function resetAnalyticsRuntimeForTests(): void {
  client = null;
  loading = null;
  cancelScheduledLoad?.();
  cancelScheduledLoad = undefined;
  initialized = false;
  superProperties = {};
  cachedAnonId = null;
  currentIdentifiedUserId = null;
  currentIdentifiedTraitsKey = null;
  persistedIdentifiedInStorage = false;
  identityHydrated = false;
  bootSnapshot = null;
  queue.length = 0;
  listeners.clear();
  identityListeners.clear();
  personTraits = {};
  recentExceptionFingerprints.clear();
  exceptionTimes = [];
  exceptionsThisSession = 0;
  exceptionContextProvider = null;
}

/** Reset module internals and persisted analytics identity between unit tests. */
export function resetAnalyticsForTests(): void {
  resetAnalyticsRuntimeForTests();
  removeLocalStorage(ANALYTICS_ANON_ID_KEY);
  removeLocalStorage(ANALYTICS_IDENTIFIED_ID_KEY);
  if (typeof window !== "undefined") {
    try {
      delete (window as Window & { __mikeAnalyticsInstallId?: string }).__mikeAnalyticsInstallId;
    } catch {
      // Ignore in restricted environments.
    }
  }
}
