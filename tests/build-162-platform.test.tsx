// @vitest-environment happy-dom
/**
 * Build 162 platform pieces: PostHog feature flags and `before_send` scrubbing, person
 * properties, Premium resolution (pure + cache), the 5th-session rule (pure), launch timing,
 * the app-root and screen error boundaries, the photo-logging gate in Quick Log, and a repo
 * scan proving Superwall is gone.
 */

import { act, createElement, lazy, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FEATURE_FLAG_DEFAULTS,
  FEATURE_FLAGS_STORAGE_KEY,
  PAYWALLS_LIVE,
  applyRemoteFeatureFlags,
  getFeatureFlag,
  getFeatureFlagSnapshot,
  isCrashReportingEnabled,
  isPaywallEnabled,
  isRevenueCatEnabled,
  resetFeatureFlagsForTests,
  setFeatureFlagOverridesForTests,
} from "../src/lib/featureFlags";
import {
  identifyUser,
  onAnalyticsEvent,
  resetAnalyticsForTests,
  scrubPostHogEvent,
  beforeSendToPostHog,
  setExceptionContextProvider,
  updateAnalyticsPersonProperties,
  type AnalyticsRecord,
} from "../src/lib/analytics";
import {
  ENTITLEMENT_CACHE_KEY,
  clearCachedEntitlements,
  fetchServerEntitlements,
  isActiveEntitlementRow,
  readCachedEntitlements,
  resolvePremium,
  setEntitlementFetchForTests,
  type EntitlementRow,
} from "../src/lib/entitlements";
import {
  SESSION_GAP_MS,
  SESSION_PAYWALL_THRESHOLD,
  markSessionPaywallShown,
  noteAppResumed,
  noteSignedInSession,
  noteSignedOut,
  readAuthSessionRecord,
  recordAuthenticatedSession,
  resetSessionPaywallForTests,
  shouldShowSessionPaywall,
  type SessionPaywallInput,
} from "../src/lib/sessionPaywall";
import { coarseStartupMs, reportAppReady, resetPerfTimingForTests, startupBucket } from "../src/lib/perfTiming";
import { resetCrashReportingForTests, setCrashReportingFetchForTests } from "../src/lib/crashReporting";
import { writeStoredSession } from "../src/lib/supabaseAuth";
import { resetRevenueCatForTests } from "../src/lib/revenueCat";
import { setQuickLogEnabled, QUICK_LOG_ENABLED, setMealPhotosEnabled, MEAL_PHOTOS_ENABLED } from "../src/lib/mikeFeatures";
import { AppErrorBoundary } from "../src/components/AppErrorBoundary";
import { DeferredScreen } from "../src/components/DeferredScreen";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { TrainingProvider } from "../src/components/train/TrainingContext";
import { BottomNav } from "../src/components/AppShell";
import { LocalLog } from "../src/components/train/LocalLog";
import { AuthProvider } from "../src/state/AuthContext";
import { UNAVAILABLE_MESSAGES, isFeatureGatingActive } from "../src/lib/premiumGate";

const phMock = vi.hoisted(() => ({
  init: vi.fn(),
  capture: vi.fn(),
  captureException: vi.fn(),
  identify: vi.fn(),
  register: vi.fn(),
  reset: vi.fn(),
  onFeatureFlags: vi.fn(),
}));

vi.mock("posthog-js", () => ({ default: phMock }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const USER_UUID = "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24";
const OTHER_UUID = "9b1e4d6a-3f2a-4c64-a3b2-7c9d0e5f1a24";
const AFTER_DEADLINE = new Date("2026-12-22T12:00:00Z");
const NOW = Date.parse("2026-12-22T12:00:00Z");

const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 10));
};

let roots: Array<{ root: Root; host: HTMLDivElement }> = [];
function mount(node: ReactNode): HTMLDivElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push({ root, host });
  act(() => root.render(node));
  return host;
}

beforeEach(() => {
  Object.defineProperty(navigator, "webdriver", { value: false, configurable: true });
  localStorage.clear();
  resetFeatureFlagsForTests();
  resetAnalyticsForTests();
  resetCrashReportingForTests();
  resetSessionPaywallForTests();
  resetPerfTimingForTests();
  resetRevenueCatForTests();
  setEntitlementFetchForTests(null);
  for (const fn of Object.values(phMock)) fn.mockReset();
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
});

afterEach(() => {
  for (const entry of roots) {
    act(() => entry.root.unmount());
    entry.host.remove();
  }
  roots = [];
  resetFeatureFlagsForTests();
  resetAnalyticsForTests();
  resetCrashReportingForTests();
  setEntitlementFetchForTests(null);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  document.body.innerHTML = "";
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
});

// =================================================================
// Feature flags
// =================================================================

describe("PostHog feature flags", () => {
  it("default safely until PostHog answers: paywall off, RevenueCat on, crash reporting on", () => {
    expect(FEATURE_FLAG_DEFAULTS).toEqual({ paywall_enabled: false, revenuecat_enabled: true, crash_reporting_enabled: true });
    expect(isPaywallEnabled()).toBe(false);
    expect(isRevenueCatEnabled()).toBe(true);
    expect(isCrashReportingEnabled()).toBe(true);
  });

  it("apply remote values, cache them for the next launch, and ignore unknown flags", () => {
    applyRemoteFeatureFlags({ paywall_enabled: true, revenuecat_enabled: false, crash_reporting_enabled: "control", other: true });
    expect(isRevenueCatEnabled()).toBe(false);
    expect(isCrashReportingEnabled()).toBe(true); // a variant counts as on
    const cached = JSON.parse(localStorage.getItem(FEATURE_FLAGS_STORAGE_KEY) ?? "{}");
    expect(cached).toEqual({ paywall_enabled: true, revenuecat_enabled: false, crash_reporting_enabled: true });
    expect("other" in cached).toBe(false);
  });

  it("keep cached values when PostHog fails to load flags, and fall back to defaults for a deleted flag", () => {
    applyRemoteFeatureFlags({ revenuecat_enabled: false });
    applyRemoteFeatureFlags({}, { errorsLoading: true });
    expect(isRevenueCatEnabled()).toBe(false);
    applyRemoteFeatureFlags({ paywall_enabled: true });
    expect(isRevenueCatEnabled()).toBe(true);
  });

  it("keep every paywall off before the App Store launch, whatever PostHog or this device's cache says", () => {
    expect(PAYWALLS_LIVE).toBe(false);
    applyRemoteFeatureFlags({ paywall_enabled: true });
    expect(isPaywallEnabled()).toBe(false);
    expect(getFeatureFlagSnapshot().paywall_enabled).toBe(false);
    // The next cold start reads the cached "on": still off.
    localStorage.setItem(FEATURE_FLAGS_STORAGE_KEY, JSON.stringify({ paywall_enabled: true }));
    expect(isPaywallEnabled()).toBe(false);
    expect(isFeatureGatingActive(Date.parse("2027-01-15T12:00:00Z"))).toBe(false);
  });

  it("test overrides win", () => {
    setFeatureFlagOverridesForTests({ crash_reporting_enabled: false });
    expect(getFeatureFlag("crash_reporting_enabled")).toBe(false);
  });

  it("PostHog is initialised with exception capture behind before_send, and no autocapture, replay or surveys", async () => {
    vi.stubEnv("VITE_POSTHOG_KEY", "phc_flags_test_key_123456");
    vi.stubEnv("VITE_POSTHOG_HOST", "https://us.i.posthog.com");
    const { trackEvent } = await import("../src/lib/analytics");
    trackEvent("$pageview", { screen: "today" });
    await settle();
    expect(phMock.init).toHaveBeenCalledTimes(1);
    const [, options] = phMock.init.mock.calls[0] as [string, Record<string, unknown>];
    expect(options).toMatchObject({
      autocapture: false,
      disable_session_recording: true,
      disable_surveys: true,
      person_profiles: "identified_only",
      capture_exceptions: { capture_unhandled_errors: true, capture_unhandled_rejections: true, capture_console_errors: false },
    });
    expect(options.before_send).toBe(beforeSendToPostHog);
    // Flags from PostHog reach Mike's flag store.
    expect(phMock.onFeatureFlags).toHaveBeenCalledTimes(1);
    const onFlags = phMock.onFeatureFlags.mock.calls[0][0] as (f: string[], v: Record<string, unknown>, c?: unknown) => void;
    onFlags(["revenuecat_enabled"], { revenuecat_enabled: false }, { errorsLoading: false });
    expect(isRevenueCatEnabled()).toBe(false);
  });
});

// =================================================================
// before_send + person properties
// =================================================================

describe("PostHog before_send and person properties", () => {
  it("scrubs SDK-captured exceptions and URL properties, and tags them with Mike's metadata", () => {
    setExceptionContextProvider(() => ({ app_version: "1.6.2", build_number: "162", platform: "ios", screen: "today" }));
    const event = scrubPostHogEvent({
      event: "$exception",
      properties: {
        $current_url: "capacitor://localhost/diary?food=banana#access_token=abc",
        $exception_list: [{ type: "TypeError", value: "failed for jane@example.com eating 420 kcal" }],
        $exception_message: "failed for jane@example.com",
      },
    });
    expect(event).not.toBeNull();
    const props = event!.properties as Record<string, unknown>;
    expect(props.$current_url).toBe("capacitor://localhost/diary");
    expect(JSON.stringify(props)).not.toContain("jane@");
    expect(JSON.stringify(props)).not.toContain("420 kcal");
    expect(props).toMatchObject({ app_version: "1.6.2", build_number: "162", platform: "ios", screen: "today", source: "posthog_autocapture" });
    expect(props.$exception_fingerprint).toMatch(/^fp_/);
    setExceptionContextProvider(null);
  });

  it("drops SDK exceptions when crash reporting is off, and duplicates within the dedupe window", () => {
    const make = () => ({ event: "$exception", properties: { $exception_list: [{ type: "Error", value: "same" }] } });
    expect(scrubPostHogEvent(make())).not.toBeNull();
    expect(scrubPostHogEvent(make())).toBeNull();
    setFeatureFlagOverridesForTests({ crash_reporting_enabled: false });
    expect(scrubPostHogEvent({ event: "$exception", properties: { $exception_list: [{ type: "Error", value: "other" }] } })).toBeNull();
    // Ordinary events still pass.
    expect(scrubPostHogEvent({ event: "screen_viewed", properties: {} })).not.toBeNull();
  });

  it("the installed before_send runs the exception scrubber and the URL metadata gate together", () => {
    setFeatureFlagOverridesForTests({ crash_reporting_enabled: false });
    // Exceptions are still dropped while crash reporting is off...
    expect(beforeSendToPostHog({ event: "$exception", properties: { $exception_list: [{ type: "Error", value: "x" }] } } as never)).toBeNull();
    // ...and ordinary events lose SDK URL, referrer and campaign metadata.
    const sent = beforeSendToPostHog({
      uuid: "1",
      event: "screen_viewed",
      properties: {
        screen: "today",
        $current_url: "capacitor://localhost/diary?food=banana#access_token=abc",
        $referrer: "https://accounts.example/?code=secret",
        utm_source: "ad",
      },
    } as never);
    expect(sent).not.toBeNull();
    const props = (sent as { properties: Record<string, unknown> }).properties;
    expect(props.screen).toBe("today");
    expect(props).not.toHaveProperty("$current_url");
    expect(props).not.toHaveProperty("$referrer");
    expect(props).not.toHaveProperty("utm_source");
    expect(JSON.stringify(sent)).not.toContain("access_token");
    expect(JSON.stringify(sent)).not.toContain("banana");
  });

  it("person properties are allowlisted and value-checked", async () => {
    vi.stubEnv("VITE_POSTHOG_KEY", "phc_person_test_key_123456");
    vi.stubEnv("VITE_POSTHOG_HOST", "https://us.i.posthog.com");
    identifyUser(USER_UUID, { auth_provider: "apple" });
    updateAnalyticsPersonProperties({
      is_premium: true,
      entitlement_source: "grandfathered",
      platform: "ios",
      app_version: "1.6.2",
      ...({ email: "jane@example.com", weight: 82 } as Record<string, unknown>),
    });
    updateAnalyticsPersonProperties({ entitlement_source: "superwall" as never, is_premium: "yes" as never });
    await settle();
    const identifies = phMock.identify.mock.calls as Array<[string, Record<string, unknown>?]>;
    expect(identifies.length).toBeGreaterThan(0);
    const last = identifies[identifies.length - 1];
    expect(last[0]).toBe(USER_UUID);
    expect(last[1]).toMatchObject({ is_premium: true, entitlement_source: "grandfathered", platform: "ios", app_version: "1.6.2", auth_provider: "apple" });
    expect(JSON.stringify(identifies)).not.toContain("jane@");
    expect(JSON.stringify(identifies)).not.toContain("weight");
    expect(JSON.stringify(identifies)).not.toContain("superwall");
  });
});

// =================================================================
// Premium resolution
// =================================================================

describe("resolvePremium — RevenueCat OR Supabase entitlement OR founding claim", () => {
  const row = (over: Partial<EntitlementRow>): EntitlementRow => ({
    entitlement_id: "mike_pro",
    status: "active",
    source: "grandfathered",
    expires_at: null,
    ...over,
  });

  it("nothing active: not Premium", () => {
    expect(resolvePremium({ revenueCatActive: false, serverRows: [], now: NOW })).toMatchObject({
      isPremium: false,
      source: "none",
      hasSubscription: false,
      isFoundingMember: false,
    });
  });

  it("RevenueCat mike_pro active wins the source label", () => {
    expect(resolvePremium({ revenueCatActive: true, serverRows: [row({})], now: NOW })).toMatchObject({
      isPremium: true,
      source: "revenuecat",
      hasSubscription: true,
    });
  });

  it("a grandfathered row (no expiry) is Premium and marks a founding member", () => {
    expect(resolvePremium({ revenueCatActive: false, serverRows: [row({})], now: NOW })).toMatchObject({
      isPremium: true,
      source: "grandfathered",
      hasSubscription: false,
      isFoundingMember: true,
    });
  });

  it("a manual grant or a webhook-written revenuecat row is Premium; future expiry is fine", () => {
    expect(resolvePremium({ revenueCatActive: false, serverRows: [row({ source: "manual", expires_at: "2027-06-01T00:00:00Z" })], now: NOW }))
      .toMatchObject({ isPremium: true, source: "manual", hasSubscription: true });
    expect(resolvePremium({ revenueCatActive: false, serverRows: [row({ source: "revenuecat" })], now: NOW }).source).toBe("revenuecat");
  });

  it("expired, revoked, other-entitlement and unknown-source rows are not Premium", () => {
    expect(isActiveEntitlementRow(row({ expires_at: "2026-12-01T00:00:00Z" }), NOW)).toBe(false);
    expect(isActiveEntitlementRow(row({ status: "revoked" }), NOW)).toBe(false);
    expect(isActiveEntitlementRow(row({ status: "expired" }), NOW)).toBe(false);
    expect(isActiveEntitlementRow(row({ entitlement_id: "premium" }), NOW)).toBe(false);
    expect(isActiveEntitlementRow(row({ source: "superwall" }), NOW)).toBe(false);
    expect(isActiveEntitlementRow(row({ expires_at: "not a date" }), NOW)).toBe(false);
    expect(
      resolvePremium({
        revenueCatActive: false,
        serverRows: [row({ expires_at: "2026-12-01T00:00:00Z" }), row({ status: "revoked" })],
        now: NOW,
      }).isPremium,
    ).toBe(false);
  });

  it("the founding claim (synced or still pending on the device) is grandfathered Premium", () => {
    expect(resolvePremium({ revenueCatActive: false, serverRows: [], foundingClaimedAt: "2026-12-01T10:00:00Z", now: NOW }))
      .toMatchObject({ isPremium: true, source: "grandfathered", isFoundingMember: true });
    expect(resolvePremium({ revenueCatActive: false, serverRows: [], pendingFoundingClaim: true, now: NOW }))
      .toMatchObject({ isPremium: true, source: "grandfathered", isFoundingMember: true });
  });

  it("fetches the signed-in user's rows, caches them per user, and falls back to the cache offline", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://mike-ent-test.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_ent_test_1234567890");
    writeStoredSession({
      accessToken: "hosted-token",
      refreshToken: "hosted-refresh",
      expiresAt: Date.now() + 3600_000,
      user: { id: USER_UUID, email: "member@example.com" },
    });
    const rows = [row({}), { bogus: true }];
    setEntitlementFetchForTests((async () => ({ ok: true, status: 200, json: async () => rows })) as unknown as typeof fetch);
    const fresh = await fetchServerEntitlements(USER_UUID);
    expect(fresh).toEqual({ ok: true, rows: [row({})] });
    expect(readCachedEntitlements(USER_UUID)).toEqual([row({})]);
    expect(readCachedEntitlements(OTHER_UUID)).toEqual([]);
    expect(localStorage.getItem(ENTITLEMENT_CACHE_KEY)).not.toContain("member@example.com");

    setEntitlementFetchForTests((async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch);
    expect(await fetchServerEntitlements(USER_UUID)).toEqual({ ok: false, rows: [row({})] });

    // A server answer with no rows clears a revoked grant.
    setEntitlementFetchForTests((async () => ({ ok: true, status: 200, json: async () => [] })) as unknown as typeof fetch);
    expect(await fetchServerEntitlements(USER_UUID)).toEqual({ ok: true, rows: [] });
    expect(readCachedEntitlements(USER_UUID)).toEqual([]);

    clearCachedEntitlements();
    expect(localStorage.getItem(ENTITLEMENT_CACHE_KEY)).toBeNull();
  });

  it("never fetches for a local on-device account or another user's id", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://mike-ent-test.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_ent_test_1234567890");
    const spy = vi.fn();
    setEntitlementFetchForTests(spy as unknown as typeof fetch);
    writeStoredSession({
      accessToken: "local-device",
      refreshToken: "local-refresh",
      expiresAt: Date.now() + 3600_000,
      user: { id: USER_UUID, email: "member@example.com" },
    });
    expect((await fetchServerEntitlements(USER_UUID)).ok).toBe(false);
    expect((await fetchServerEntitlements("member@example.com")).ok).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });
});

// =================================================================
// The 5th-session rule (pure)
// =================================================================

describe("session paywall rule", () => {
  const due = (over: Partial<SessionPaywallInput>): boolean =>
    shouldShowSessionPaywall({
      record: { count: SESSION_PAYWALL_THRESHOLD, lastAt: NOW, promptedAt: null },
      isPremium: false,
      isFoundingMember: false,
      premiumResolved: true,
      offerOpen: false,
      canPurchase: true,
      blocked: false,
      paywallEnabled: true,
      ...over,
    });

  it("(a) sessions 1–4 never show it; (b) the 5th does for a free user", () => {
    for (let count = 0; count < SESSION_PAYWALL_THRESHOLD; count++) {
      expect(due({ record: { count, lastAt: NOW, promptedAt: null } }), `session ${count}`).toBe(false);
    }
    expect(SESSION_PAYWALL_THRESHOLD).toBe(5);
    expect(due({})).toBe(true);
    expect(due({ record: { count: 9, lastAt: NOW, promptedAt: null } })).toBe(true);
  });

  it("never shows while paywall_enabled is off (tonight's ship), the 5th session included", () => {
    expect(due({ paywallEnabled: false })).toBe(false);
    expect(due({ paywallEnabled: false, record: { count: 9, lastAt: NOW, promptedAt: null } })).toBe(false);
  });

  it("(c) Premium (mike_pro) and grandfathered members never see it", () => {
    expect(due({ isPremium: true })).toBe(false);
    expect(due({ isFoundingMember: true })).toBe(false);
  });

  it("waits until Premium is known, the founding offer is over, the store is reachable and nothing else is open; shows once", () => {
    expect(due({ premiumResolved: false })).toBe(false);
    expect(due({ offerOpen: true })).toBe(false);
    expect(due({ canPurchase: false })).toBe(false);
    expect(due({ blocked: true })).toBe(false);
    expect(due({ record: { count: 5, lastAt: NOW, promptedAt: "2026-12-22T12:00:00Z" } })).toBe(false);
    expect(due({ record: null })).toBe(false);
  });

  it("counts a sign-in once per app run, a sign-out + sign-in again, and a return after 30 minutes", () => {
    expect(noteSignedInSession(USER_UUID, NOW).count).toBe(1);
    expect(noteSignedInSession(USER_UUID, NOW + 1).count).toBe(1); // same run
    expect(noteAppResumed(USER_UUID, 5 * 60_000, NOW + 2)).toBeNull(); // a quick app switch
    expect(noteAppResumed(USER_UUID, SESSION_GAP_MS, NOW + 3)?.count).toBe(2);
    noteSignedOut();
    expect(noteSignedInSession(USER_UUID, NOW + 4).count).toBe(3);
    expect(readAuthSessionRecord(OTHER_UUID).count).toBe(0);
    expect(recordAuthenticatedSession("member@example.com", NOW).count).toBe(0); // never keyed by an email
    expect(markSessionPaywallShown(USER_UUID, NOW).promptedAt).toBe(new Date(NOW).toISOString());
    expect(readAuthSessionRecord(USER_UUID).count).toBe(3);
  });
});

// =================================================================
// Launch timing
// =================================================================

describe("app_startup_timed", () => {
  it("is coarse (100 ms, capped, bucketed) and sent once per launch", () => {
    expect(coarseStartupMs(1234)).toBe(1200);
    expect(coarseStartupMs(999_999)).toBe(60_000);
    expect(coarseStartupMs(-5)).toBe(0);
    expect(startupBucket(800)).toBe("under_1s");
    expect(startupBucket(3_000)).toBe("2_4s");
    expect(startupBucket(9_000)).toBe("8s_plus");
    const events: AnalyticsRecord[] = [];
    const off = onAnalyticsEvent((record) => events.push(record));
    vi.spyOn(performance, "now").mockReturnValue(2_345.6);
    reportAppReady("splash");
    reportAppReady("direct");
    off();
    const timed = events.filter((e) => e.event === "app_startup_timed");
    expect(timed).toHaveLength(1);
    expect(timed[0].properties).toMatchObject({ ready_ms: 2300, ready_bucket: "2_4s", launch_kind: "splash" });
  });
});

// =================================================================
// Error boundaries
// =================================================================

describe("error boundaries report scrubbed crashes", () => {
  function captureCrashPosts() {
    vi.stubEnv("VITE_SUPABASE_URL", "https://mike-boundary-test.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_boundary_test_123456");
    const bodies: Array<Record<string, unknown>> = [];
    setCrashReportingFetchForTests((async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return { ok: true, status: 201 } as Response;
    }) as unknown as typeof fetch);
    return bodies;
  }

  function Boom({ message }: { message: string }): ReactNode {
    throw new Error(message);
  }

  it("the app-root boundary reports a fatal crash and shows a reload screen", async () => {
    const bodies = captureCrashPosts();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const host = mount(createElement(AppErrorBoundary, null, createElement(Boom, { message: "render failed for jane@example.com" })));
    await settle();
    expect(host.querySelector('[data-testid="app-error-boundary"]')?.textContent).toContain("Reload Mike");
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ severity: "fatal", error_name: "Error" });
    expect(bodies[0].context).toMatchObject({ source: "error_boundary", boundary: "app_root", handled: true });
    expect(String(bodies[0].stack_trace)).toContain("--- component stack ---");
    expect(JSON.stringify(bodies[0])).not.toContain("jane@");
  });

  it("DeferredScreen reports a failed lazy chunk as screen_load", async () => {
    const bodies = captureCrashPosts();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const Broken = lazy(() => Promise.reject(new TypeError("Failed to fetch dynamically imported module: https://app/assets/Charts-abc.js")));
    const onError = vi.fn();
    const host = mount(
      <DeferredScreen onError={onError}>
        <Broken />
      </DeferredScreen>,
    );
    await settle();
    await settle();
    expect(host.textContent).toContain("This screen couldn’t open.");
    expect(onError).toHaveBeenCalledTimes(1);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ severity: "error", error_name: "TypeError" });
    expect(bodies[0].context).toMatchObject({ source: "screen_load", boundary: "deferred_screen", chunk: true });
  });
});

// =================================================================
// Quick Log and photo logging are Premium (tonight's ship: paywall_enabled off)
// =================================================================

describe("Quick Log is Premium (tonight's ship: paywall_enabled off)", () => {
  beforeEach(() => {
    setQuickLogEnabled(true);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response));
  });
  afterEach(() => {
    setQuickLogEnabled(QUICK_LOG_ENABLED);
    setMealPhotosEnabled(MEAL_PHOTOS_ENABLED);
    resetFeatureFlagsForTests();
  });

  function withProviders(node: ReactNode): ReactNode {
    return (
      <AuthProvider>
        <PremiumProvider nowOverride={AFTER_DEADLINE}>
          <AppStateProvider>
            <TrainingProvider suspended={false}>{node}</TrainingProvider>
          </AppStateProvider>
        </PremiumProvider>
      </AuthProvider>
    );
  }

  it("a free account sees Quick Log in the + menu, but tapping it while upgrades are off sale opens no paywall", async () => {
    const host = mount(withProviders(<BottomNav />));
    await settle();
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="ms-add-button"]')!.click());
    await settle();
    const entry = document.querySelector<HTMLButtonElement>('[data-testid="log-menu-quick-log"]');
    expect(entry).not.toBeNull();
    act(() => entry!.click());
    await settle();
    expect(document.querySelector(".pw-upgrade")).toBeNull();
    expect(document.querySelector(".mike-pro")).toBeNull();
    expect(document.body.querySelector(".local-log")).toBeNull();
  });

  it("ships with camera and library hidden while dictation and typing stay available", async () => {
    mount(withProviders(<LocalLog workout={false} />));
    await settle();
    expect(document.querySelector('.note-tools [aria-label="Take photo"], .note-tools [aria-label="Library"]')).toBeNull();
    expect(document.querySelector('.note-tools [aria-label="Dictate"]')).not.toBeNull();
    expect(document.querySelector('.local-log textarea')).not.toBeNull();
  });

  it("photo logging for a free account says it is for founding members while upgrades are off sale; typing stays", async () => {
    setMealPhotosEnabled(true);
    mount(withProviders(<LocalLog workout={false} />));
    await settle();
    act(() => document.querySelector<HTMLButtonElement>('.local-log button[aria-label="Take photo"]')!.click());
    await settle();
    expect(document.querySelector(".local-log .local-feedback")?.textContent).toBe(UNAVAILABLE_MESSAGES.ai_food_scan);
    expect(document.querySelector(".mike-pro")).toBeNull();
    expect(document.querySelector(".pw-upgrade")).toBeNull();
    expect(document.querySelector<HTMLTextAreaElement>(".local-log textarea")!.disabled).toBe(false);
  });

  it("with upgrades on sale, photo logging offers Mike Pro to a free account", async () => {
    setMealPhotosEnabled(true);
    setFeatureFlagOverridesForTests({ paywall_enabled: true });
    mount(withProviders(<LocalLog workout={false} />));
    await settle();
    act(() => document.querySelector<HTMLButtonElement>('.local-log button[aria-label="Take photo"]')!.click());
    await settle();
    expect(document.querySelector('dialog.mike-pro[data-placement="ai_food_scan"]')).not.toBeNull();
  });
});

// =================================================================
// Superwall is gone
// =================================================================

describe("Superwall removal", () => {
  const ROOT = process.cwd();
  const SCANNED = ["src", "native/ios/App/App", "native/ios/App/ci_scripts", "supabase", "landing", "qa", "scripts", "README.md", ".env.example", "package.json", "index.html"];
  const SKIP_DIRS = new Set(["node_modules", "dist", "build", "Pods", ".build", "DerivedData"]);
  const TEXT_EXT = new Set([".ts", ".tsx", ".js", ".cjs", ".mjs", ".json", ".swift", ".plist", ".xcprivacy", ".sh", ".html", ".md", ".css", ".sql", ".pbxproj", ".resolved", ".example", ""]);

  function files(path: string): string[] {
    const full = join(ROOT, path);
    if (!existsSync(full)) return [];
    if (!statSync(full).isDirectory()) return [full];
    const out: string[] = [];
    for (const name of readdirSync(full)) {
      if (SKIP_DIRS.has(name)) continue;
      const child = join(full, name);
      if (statSync(child).isDirectory()) out.push(...files(relative(ROOT, child)));
      else if (TEXT_EXT.has(extname(name))) out.push(child);
    }
    return out;
  }

  it("no Superwall code, SDK, keys or files remain in the app, native project, backend or docs that ship", () => {
    const offenders: string[] = [];
    for (const area of SCANNED) {
      for (const file of files(area)) {
        if (/superwall/i.test(readFileSync(file, "utf8")) || /superwall/i.test(relative(ROOT, file))) {
          offenders.push(relative(ROOT, file));
        }
      }
    }
    for (const project of ["native/ios/App/App.xcodeproj/project.pbxproj", "native/ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved"]) {
      const full = join(ROOT, project);
      if (existsSync(full) && /superwall/i.test(readFileSync(full, "utf8"))) offenders.push(project);
    }
    expect(offenders).toEqual([]);
    expect(existsSync(join(ROOT, "src/lib/superwall.ts"))).toBe(false);
    expect(existsSync(join(ROOT, "native/ios/App/App/MikeSuperwallPlugin.swift"))).toBe(false);
    expect(existsSync(join(ROOT, "superwall"))).toBe(false);
  });

  it("RevenueCat is wired natively: SPM package, plugin and a CI-injected key (never committed)", () => {
    const pbxproj = readFileSync(join(ROOT, "native/ios/App/App.xcodeproj/project.pbxproj"), "utf8");
    expect(pbxproj).toContain("purchases-ios-spm");
    expect(pbxproj).toContain("MikeRevenueCatPlugin.swift");
    const plist = readFileSync(join(ROOT, "native/ios/App/App/Info.plist"), "utf8");
    expect(plist).toMatch(/<key>RevenueCatAPIKey<\/key>\s*<string>\$\(REVENUECAT_IOS_API_KEY\)<\/string>/);
    const ci = readFileSync(join(ROOT, "native/ios/App/ci_scripts/ci_post_clone.sh"), "utf8");
    expect(ci).toContain("${VITE_REVENUECAT_IOS_API_KEY:-");
    // No real RevenueCat key anywhere in the tracked sources.
    const keyRe = /\b(?:appl|goog|amzn)_[A-Za-z0-9]{20,}\b/;
    for (const area of ["src", "native/ios/App/App", "native/ios/App/ci_scripts", ".env.example", "README.md"]) {
      for (const file of files(area)) {
        expect(keyRe.test(readFileSync(file, "utf8")), `${relative(ROOT, file)} contains a RevenueCat key`).toBe(false);
      }
    }
  });
});
