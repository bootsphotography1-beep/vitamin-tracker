import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ph = vi.hoisted(() => ({
  init: vi.fn(),
  capture: vi.fn(),
  identify: vi.fn(),
  register: vi.fn(),
  reset: vi.fn(),
}));

vi.mock("posthog-js", () => ({ default: ph }));

const analytics = await import("../src/lib/analytics");

type Capture = Parameters<typeof analytics.sanitizePostHogCaptureForSend>[0];
type BeforeSend = (capture: Capture) => Capture | null;

const POSTHOG_KEY = "phc_url_privacy_test_key";
const CREDENTIAL_SENTINEL = "cred-oauth-7f3a9";
const HEALTH_SENTINEL = "health-glp1-42";
const OAUTH_ROUTE = "/oauth/callback";
const HEALTH_ROUTE = "/health/glucose";
const REFERRER_HOST = "referrer.example";
const RAW_REFERRER = `https://${REFERRER_HOST}/search?q=${HEALTH_SENTINEL}#${CREDENTIAL_SENTINEL}`;
const RAW_CREDENTIAL_URL = `https://app.example${OAUTH_ROUTE}?code=${CREDENTIAL_SENTINEL}&state=state-123#access_token=${CREDENTIAL_SENTINEL}`;
const RAW_HEALTH_URL = `https://app.example${HEALTH_ROUTE}?glucose=181&plan=${HEALTH_SENTINEL}#weight=82.4&diagnosis=${HEALTH_SENTINEL}`;
const ALL_SENTINELS = [
  CREDENTIAL_SENTINEL,
  HEALTH_SENTINEL,
  OAUTH_ROUTE,
  HEALTH_ROUTE,
  REFERRER_HOST,
  "state-123",
  "person@example.com",
];

const frames: FrameRequestCallback[] = [];
const idles: Array<() => void> = [];
let originalUrl = "";
let originalReferrer: PropertyDescriptor | undefined;

function setWebdriver(value: boolean) {
  Object.defineProperty(navigator, "webdriver", { value, configurable: true });
}

function flushPostHogLoad() {
  for (let i = 0; i < 2; i += 1) {
    for (const callback of frames.splice(0)) callback(performance.now());
  }
  for (const callback of idles.splice(0)) callback();
}

function makeCapture(
  event: string,
  properties: Record<string, unknown>,
  set?: Record<string, unknown>,
  setOnce?: Record<string, unknown>,
): Capture {
  return {
    uuid: "test-uuid",
    event,
    properties,
    ...(set ? { $set: set } : {}),
    ...(setOnce ? { $set_once: setOnce } : {}),
  } as Capture;
}

/** Metadata the SDK adds after the wrapper's own event allowlist has run. */
function makeDefaultMetadataCapture(rawUrl: string, referrer = RAW_REFERRER): Capture {
  const pathname = new URL(rawUrl).pathname;
  return makeCapture(
    "app_opened",
    {
      token: POSTHOG_KEY,
      cold_start: true,
      $current_url: rawUrl,
      $host: "app.example",
      $pathname: pathname,
      $referrer: referrer,
      $referring_domain: REFERRER_HOST,
      $initial_current_url: rawUrl,
      $initial_referrer: referrer,
      $initial_pathname: pathname,
      $session_entry_url: rawUrl,
      $session_entry_referrer: referrer,
      $prev_pageview_pathname: pathname,
      utm_source: CREDENTIAL_SENTINEL,
      ph_keyword: HEALTH_SENTINEL,
      nested: { $current_url: rawUrl, safe: "keep" },
      $set: { $current_url: rawUrl, auth_provider: "supabase" },
      $set_once: { $initial_current_url: rawUrl },
    },
    {
      $current_url: rawUrl,
      $referrer: referrer,
      auth_provider: "supabase",
      email: "person@example.com",
    },
    {
      $initial_current_url: rawUrl,
      $initial_referrer: referrer,
      utm_source: HEALTH_SENTINEL,
    },
  );
}

function expectNoSensitiveUrlData(capture: unknown) {
  const serialized = JSON.stringify(capture) ?? "";
  for (const sentinel of ALL_SENTINELS) {
    expect(serialized, `payload leaked ${sentinel}`).not.toContain(sentinel);
  }
}

beforeEach(() => {
  originalUrl = window.location.href;
  originalReferrer = Object.getOwnPropertyDescriptor(document, "referrer");
  setWebdriver(false);
  localStorage.clear();
  analytics.resetAnalyticsForTests();
  ph.init.mockReset();
  ph.capture.mockReset();
  ph.identify.mockReset();
  ph.register.mockReset();
  ph.reset.mockReset();
  frames.length = 0;
  idles.length = 0;
  vi.stubEnv("VITE_POSTHOG_KEY", POSTHOG_KEY);
  vi.stubEnv("VITE_POSTHOG_HOST", "https://us.i.posthog.com");
  vi.stubGlobal("PerformanceObserver", undefined);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal("requestIdleCallback", (callback: () => void) => idles.push(callback));
});

afterEach(() => {
  setWebdriver(true);
  analytics.resetAnalyticsForTests();
  localStorage.clear();
  window.history.replaceState({}, "", originalUrl);
  if (originalReferrer) Object.defineProperty(document, "referrer", originalReferrer);
  else Reflect.deleteProperty(document, "referrer");
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("PostHog URL and referrer privacy", () => {
  it("installs the send hook when init runs before an OAuth callback is consumed", async () => {
    window.history.replaceState(
      {},
      "",
      `${OAUTH_ROUTE}?code=${CREDENTIAL_SENTINEL}#access_token=${HEALTH_SENTINEL}`,
    );
    Object.defineProperty(document, "referrer", { configurable: true, value: RAW_REFERRER });

    analytics.initAnalytics();
    expect(window.location.href).toContain(CREDENTIAL_SENTINEL);
    flushPostHogLoad();
    await vi.waitFor(() => expect(ph.init).toHaveBeenCalledTimes(1));

    const config = ph.init.mock.calls[0][1] as Record<string, unknown> & { before_send?: BeforeSend };
    expect(config).toMatchObject({
      capture_pageview: false,
      capture_pageleave: false,
      save_referrer: false,
      save_campaign_params: false,
      disable_capture_url_hashes: true,
    });
    // One installed hook: the Build 162 scrubber, then this metadata gate (see beforeSendToPostHog).
    expect(config.before_send).toBe(analytics.beforeSendToPostHog);

    const sent = config.before_send!(makeDefaultMetadataCapture(window.location.href, document.referrer));
    expectNoSensitiveUrlData(sent);
  });

  it.each([
    ["credential-like", RAW_CREDENTIAL_URL],
    ["health-like", RAW_HEALTH_URL],
  ])("never forwards %s query, hash, route, initial, session or person metadata", (_label, rawUrl) => {
    const result = analytics.sanitizePostHogCaptureForSend(makeDefaultMetadataCapture(rawUrl));

    expectNoSensitiveUrlData(result);
    expect(result.properties).toMatchObject({ token: POSTHOG_KEY, cold_start: true });
    expect(result.properties).not.toHaveProperty("$current_url");
    expect(result.properties).not.toHaveProperty("$pathname");
    expect(result.properties).not.toHaveProperty("$referrer");
    expect(result.properties).not.toHaveProperty("$initial_current_url");
    expect(result.properties).not.toHaveProperty("$session_entry_url");
    expect(result.properties.nested).toEqual({ safe: "keep" });
    expect(result.properties.$set).toEqual({ auth_provider: "supabase" });
    expect(result.properties.$set_once).toBeUndefined();
    expect(result.$set).toEqual({ auth_provider: "supabase" });
    expect(result.$set_once).toBeUndefined();
  });

  it("preserves a synthetic /app/<screen> pageview but not SDK URL attribution", () => {
    const currentUrl = "https://app.example/app/today";
    const result = analytics.sanitizePostHogCaptureForSend(makeCapture("$pageview", {
      token: POSTHOG_KEY,
      $current_url: currentUrl,
      $pathname: "/app/today",
      $screen_name: "today",
      screen: "today",
      title: "today",
      $host: "app.example",
      $referrer: RAW_HEALTH_URL,
      $initial_current_url: RAW_CREDENTIAL_URL,
      $session_entry_url: RAW_HEALTH_URL,
      $prev_pageview_pathname: HEALTH_ROUTE,
    }));

    expect(result.properties).toMatchObject({
      $current_url: currentUrl,
      $pathname: "/app/today",
      $screen_name: "today",
      screen: "today",
      title: "today",
    });
    expect(result.properties).not.toHaveProperty("$host");
    expect(result.properties).not.toHaveProperty("$referrer");
    expect(result.properties).not.toHaveProperty("$initial_current_url");
    expect(result.properties).not.toHaveProperty("$session_entry_url");
    expect(result.properties).not.toHaveProperty("$prev_pageview_pathname");
    expectNoSensitiveUrlData(result);
  });

  it("preserves synthetic pageview URLs in the Capacitor iOS WebView", () => {
    const currentUrl = "capacitor://localhost/app/today";
    const result = analytics.sanitizePostHogCaptureForSend(makeCapture("$pageview", {
      $current_url: currentUrl,
      $pathname: "/app/today",
      $screen_name: "today",
      screen: "today",
    }));

    expect(result.properties.$current_url).toBe(currentUrl);
    expect(result.properties.$pathname).toBe("/app/today");
  });

  it("drops raw query/hash and routes even when a pageview looks synthetic", () => {
    const withSensitiveQuery = analytics.sanitizePostHogCaptureForSend(makeCapture("$pageview", {
      $current_url: `https://app.example/app/today?code=${CREDENTIAL_SENTINEL}#health=${HEALTH_SENTINEL}`,
      $pathname: "/app/today",
      $screen_name: "today",
      screen: "today",
    }));
    expect(withSensitiveQuery.properties.$pathname).toBe("/app/today");
    expect(withSensitiveQuery.properties).not.toHaveProperty("$current_url");
    expectNoSensitiveUrlData(withSensitiveQuery);

    const rawRoute = analytics.sanitizePostHogCaptureForSend(makeCapture("$pageview", {
      $current_url: RAW_HEALTH_URL,
      $pathname: HEALTH_ROUTE,
      $screen_name: "glucose",
      screen: "glucose",
    }));
    expect(rawRoute.properties).not.toHaveProperty("$current_url");
    expect(rawRoute.properties).not.toHaveProperty("$pathname");
    expectNoSensitiveUrlData(rawRoute);
  });
});
