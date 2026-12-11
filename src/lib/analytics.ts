/**
 * Mike — PostHog product analytics (privacy-first, Capacitor iOS + Web safe).
 *
 * Design rules:
 *  - Zero impact on cold-start bundle size: `posthog-js` is loaded dynamically
 *    in the background once configured, while early onboarding events queue in
 *    memory and flush in order as soon as the SDK finishes initializing.
 *  - Uses `persistence: "localStorage"` so distinct IDs survive reliably inside
 *    Capacitor iOS `capacitor://localhost` WebViews where cookies don't work.
 *  - No session replay, no autocapture, no raw emails / food names / medical
 *    values — only strictly allowlisted funnel, screen, session and interaction
 *    properties (screen names, time on screen, coarse local hour/weekday).
 *  - Every event, super-property and identify trait passes through an explicit
 *    per-event key allowlist before listeners or PostHog see it.
 *  - Complete no-op (zero network traffic) when `VITE_POSTHOG_KEY` is unset or
 *    still a placeholder.
 */

export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

export type OnboardingStepName =
  | "welcome"
  | "name"
  | "journey_starts"
  | "about"
  | "height"
  | "weight"
  | "goal"
  | "activity"
  | "exclusions"
  | "reminders"
  | "health"
  | "choose_meal"
  | "add_food"
  | "review"
  | "result"
  | "targets_reveal"
  | "account"
  | "connect_agent";

export type AnalyticsEventName =
  | "onboarding_started"
  | "onboarding_step_viewed"
  | "onboarding_welcome_action"
  | "onboarding_unit_system_selected"
  | "onboarding_activity_inspected"
  | "onboarding_step_completed"
  | "onboarding_first_meal_logged"
  | "onboarding_quick_pick_added"
  | "onboarding_add_method_tapped"
  | "onboarding_photo_logged"
  | "get_started_viewed"
  | "get_started_tapped"
  | "get_started_dismissed"
  | "onboarding_account_submitted"
  | "onboarding_completed"
  | "onboarding_deferred"
  | "onboarding_discarded"
  | "food_photo_captured"
  | "help_faq_opened"
  | "food_scale_link_clicked"
  | "recipe_meal_logged"
  | "recipe_assistant_asked"
  | "auth_oauth_started"
  | "auth_oauth_succeeded"
  | "auth_oauth_failed"
  | "auth_oauth_canceled"
  | "premium_paywall_viewed"
  | "premium_paywall_cta_tapped"
  | "premium_paywall_dismissed"
  | "premium_signin_started"
  | "premium_claimed"
  | "premium_banner_tapped"
  | "mascot_hidden"
  | "mascot_shown"
  | "mascot_item_equipped"
  | "mascot_cap_tab_opened"
  | "mascot_reward_earned"
  | "superwall_paywall_open"
  | "superwall_paywall_close"
  | "superwall_transaction_start"
  | "superwall_transaction_complete"
  | "superwall_transaction_abandon"
  | "superwall_subscription_start"
  | "superwall_free_trial_start"
  | "superwall_restore_complete"
  // Screens, sessions and engagement (see screenTracking.ts).
  | "$pageview"
  | "screen_exited"
  | "app_opened"
  | "app_backgrounded"
  | "food_logged"
  | "mike_message_sent"
  | "charts_range_changed"
  | "chart_detail_opened"
  // The configurable Today page (which section, which action; no values).
  | "today_layout_changed";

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

interface PostHogClientLike {
  init: (token: string, config?: Record<string, unknown>) => void;
  capture: (event: string, properties?: Record<string, unknown>) => void;
  identify: (distinctId: string, properties?: Record<string, unknown>) => void;
  register?: (properties: Record<string, unknown>) => void;
  reset: () => void;
}

type PendingOp =
  | { kind: "capture"; event: AnalyticsEventName; properties: Record<string, unknown> }
  | { kind: "identify"; userId: string; traits?: Record<string, unknown> }
  | { kind: "register"; properties: Record<string, unknown> }
  | { kind: "reset" };

let client: PostHogClientLike | null = null;
let loading: Promise<void> | null = null;
let initialized = false;
let superProperties: Record<string, unknown> = {};
const queue: PendingOp[] = [];
const listeners = new Set<(record: AnalyticsRecord) => void>();

function flushQueue() {
  if (!client || !initialized) return;
  while (queue.length > 0) {
    const op = queue.shift()!;
    try {
      if (op.kind === "capture") {
        client.capture(op.event, op.properties);
      } else if (op.kind === "identify") {
        client.identify(op.userId, op.traits);
      } else if (op.kind === "register") {
        client.register?.(op.properties);
      } else if (op.kind === "reset") {
        client.reset();
      }
    } catch {
      // Analytics must never interrupt user actions.
    }
  }
}

/** Start PostHog asynchronously if configured via `VITE_POSTHOG_KEY`. Safe to
 *  call multiple times; idempotent and completely silent when unconfigured. */
export function initAnalytics(): void {
  if (initialized || loading) return;
  if (isAutomatedBrowser()) return;
  const cfg = readPostHogConfig();
  if (!cfg.configured) return;

  loading = import("posthog-js")
    .then((mod) => {
      const ph = (mod.default ?? mod) as unknown as PostHogClientLike;
      if (!ph || typeof ph.init !== "function") return;
      ph.init(cfg.apiKey, {
        api_host: cfg.apiHost,
        persistence: "localStorage",
        autocapture: false,
        capture_pageview: false,
        capture_pageleave: false,
        disable_session_recording: true,
        // Keep Mike's privacy promise even if the PostHog project enables these
        // remotely: no web-vitals/network timing, dead clicks, heatmaps or surveys.
        capture_performance: false,
        capture_dead_clicks: false,
        capture_heatmaps: false,
        disable_surveys: true,
        person_profiles: "identified_only",
        respect_dnt: true,
      });
      client = ph;
      initialized = true;
      flushQueue();
    })
    .catch(() => {
      loading = null;
    });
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

export const SUPER_PROPERTY_ALLOWLIST = ["paywall_variant"] as const;
export const IDENTIFY_TRAIT_ALLOWLIST = ["auth_provider"] as const;

export const EVENT_PROPERTY_ALLOWLIST: Record<AnalyticsEventName, readonly string[]> = {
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
  premium_paywall_viewed: ["variant", "trigger"],
  premium_paywall_cta_tapped: ["variant", "trigger"],
  premium_paywall_dismissed: ["variant", "method"],
  premium_signin_started: ["variant"],
  premium_claimed: ["variant", "was_guest"],
  premium_banner_tapped: ["variant"],
  mascot_hidden: ["via"],
  mascot_shown: ["via"],
  mascot_item_equipped: ["slot", "item_id"],
  mascot_cap_tab_opened: [],
  mascot_reward_earned: ["reward_kind", "reward_id"],
  superwall_paywall_open: [
    "placement",
    "paywall_name",
    "paywall_id",
    "product_id",
    "experiment_id",
    "variant_id",
    "close_reason",
    "is_free_trial",
    "restore_status",
  ],
  superwall_paywall_close: [
    "placement",
    "paywall_name",
    "paywall_id",
    "product_id",
    "experiment_id",
    "variant_id",
    "close_reason",
    "is_free_trial",
    "restore_status",
  ],
  superwall_transaction_start: [
    "placement",
    "paywall_name",
    "paywall_id",
    "product_id",
    "experiment_id",
    "variant_id",
    "close_reason",
    "is_free_trial",
    "restore_status",
  ],
  superwall_transaction_complete: [
    "placement",
    "paywall_name",
    "paywall_id",
    "product_id",
    "experiment_id",
    "variant_id",
    "close_reason",
    "is_free_trial",
    "restore_status",
  ],
  superwall_transaction_abandon: [
    "placement",
    "paywall_name",
    "paywall_id",
    "product_id",
    "experiment_id",
    "variant_id",
    "close_reason",
    "is_free_trial",
    "restore_status",
  ],
  superwall_subscription_start: [
    "placement",
    "paywall_name",
    "paywall_id",
    "product_id",
    "experiment_id",
    "variant_id",
    "close_reason",
    "is_free_trial",
    "restore_status",
  ],
  superwall_free_trial_start: [
    "placement",
    "paywall_name",
    "paywall_id",
    "product_id",
    "experiment_id",
    "variant_id",
    "close_reason",
    "is_free_trial",
    "restore_status",
  ],
  superwall_restore_complete: [
    "placement",
    "paywall_name",
    "paywall_id",
    "product_id",
    "experiment_id",
    "variant_id",
    "close_reason",
    "is_free_trial",
    "restore_status",
  ],
  $pageview: ["$current_url", "$pathname", "$screen_name", "title", "screen", "layout", "previous_screen"],
  screen_exited: ["screen", "layout", "seconds", "next_screen"],
  app_opened: ["cold_start", "open_count", "days_since_first_open", "away_minutes"],
  app_backgrounded: ["last_screen", "layout", "foreground_seconds", "screens_viewed"],
  food_logged: ["items", "first_meal", "from_screen", "layout"],
  mike_message_sent: ["route", "characters_bucket", "layout"],
  charts_range_changed: ["range"],
  chart_detail_opened: ["chart"],
  today_layout_changed: ["section", "action"],
};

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
  return pickAllowlisted(properties, [...eventKeys, ...SUPER_PROPERTY_ALLOWLIST]);
}

export function trackEvent(
  event: AnalyticsEventName,
  properties: Record<string, unknown> = {},
): void {
  const safeProperties = sanitizeAnalyticsProperties(event, properties);
  const enriched: Record<string, unknown> = {
    app_name: "mike",
    app_platform: detectPlatform(),
    ...localTimeProperties(),
    ...superProperties,
    ...safeProperties,
  };
  const record: AnalyticsRecord = {
    event,
    properties: enriched,
    timestamp: Date.now(),
  };

  for (const listener of listeners) {
    try {
      listener(record);
    } catch {
      // Never break app flow from an analytics listener.
    }
  }

  const cfg = readPostHogConfig();
  if (!cfg.configured) return;

  if (client && initialized) {
    try {
      client.capture(event, enriched);
    } catch {
      // Never break app flow.
    }
    return;
  }

  queue.push({ kind: "capture", event, properties: enriched });
  if (queue.length > 100) queue.shift();
  initAnalytics();
}

export function trackOnboardingStep(
  step: OnboardingStepName,
  properties: Record<string, unknown> = {},
): void {
  trackEvent("onboarding_step_viewed", { ...properties, step });
}

export function identifyUser(userId: string, traits?: Record<string, unknown>): void {
  if (!userId) return;
  const cfg = readPostHogConfig();
  if (!cfg.configured) return;
  const safeTraits = traits ? pickAllowlisted(traits, IDENTIFY_TRAIT_ALLOWLIST) : undefined;
  const payloadTraits = safeTraits && Object.keys(safeTraits).length > 0 ? safeTraits : undefined;

  if (client && initialized) {
    try {
      client.identify(userId, payloadTraits);
    } catch {
      // Ignore analytics errors.
    }
    return;
  }

  queue.push({ kind: "identify", userId, traits: payloadTraits });
  initAnalytics();
}

export function registerSuperProperties(properties: Record<string, unknown>): void {
  const safe = pickAllowlisted(properties, SUPER_PROPERTY_ALLOWLIST);
  if (Object.keys(safe).length === 0) return;
  superProperties = { ...superProperties, ...safe };
  const cfg = readPostHogConfig();
  if (!cfg.configured) return;

  if (client && initialized) {
    try {
      client.register?.(safe);
    } catch {
      // Ignore analytics errors.
    }
    return;
  }

  queue.push({ kind: "register", properties: { ...safe } });
  if (queue.length > 100) queue.shift();
  initAnalytics();
}

export function getSuperPropertiesForTests(): Record<string, unknown> {
  return { ...superProperties };
}

export function resetAnalytics(): void {
  const cfg = readPostHogConfig();
  if (!cfg.configured) return;

  if (client && initialized) {
    try {
      client.reset();
    } catch {
      // Ignore analytics errors.
    }
    return;
  }
  queue.push({ kind: "reset" });
}

/** Subscribe to emitted analytics events (primarily for deterministic testing). */
export function onAnalyticsEvent(listener: (record: AnalyticsRecord) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Reset module internals between unit tests. */
export function resetAnalyticsForTests(): void {
  client = null;
  loading = null;
  initialized = false;
  superProperties = {};
  queue.length = 0;
  listeners.clear();
}
