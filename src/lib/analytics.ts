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
 *    values — only structured funnel, screen, session and interaction
 *    properties (screen names, time on screen, coarse local hour/weekday).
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

export function trackEvent(
  event: AnalyticsEventName,
  properties: Record<string, unknown> = {},
): void {
  const enriched: Record<string, unknown> = {
    app_name: "mike",
    app_platform: detectPlatform(),
    ...localTimeProperties(),
    ...superProperties,
    ...properties,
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
  trackEvent("onboarding_step_viewed", { step, ...properties });
}

export function identifyUser(userId: string, traits?: Record<string, unknown>): void {
  if (!userId) return;
  const cfg = readPostHogConfig();
  if (!cfg.configured) return;

  if (client && initialized) {
    try {
      client.identify(userId, traits);
    } catch {
      // Ignore analytics errors.
    }
    return;
  }

  queue.push({ kind: "identify", userId, traits });
  initAnalytics();
}

export function registerSuperProperties(properties: Record<string, unknown>): void {
  superProperties = { ...superProperties, ...properties };
  const cfg = readPostHogConfig();
  if (!cfg.configured) return;

  if (client && initialized) {
    try {
      client.register?.(properties);
    } catch {
      // Ignore analytics errors.
    }
    return;
  }

  queue.push({ kind: "register", properties: { ...properties } });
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
