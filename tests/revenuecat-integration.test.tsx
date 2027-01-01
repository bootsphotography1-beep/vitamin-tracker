// @vitest-environment happy-dom
/**
 * RevenueCat integration (Build 162): the store bridge, Premium resolution in PremiumProvider,
 * Mike's own upgrade sheet, photo logging / Coach / Ask Mike gating, Settings restore and
 * Customer Center, and the 5th-session paywall rule.
 *
 * Fixed instants around PREMIUM_OFFER_DEADLINE (Dec 20 2026, -08:00):
 *   BEFORE_DEADLINE = 2026-12-10T12:00:00Z, AFTER_DEADLINE = 2026-12-22T12:00:00Z.
 */

import { act, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as analytics from "../src/lib/analytics";
import { getAnalyticsDistinctId, resetAnalytics, trackFirst, onAnalyticsEvent, resetAnalyticsForTests, type AnalyticsRecord } from "../src/lib/analytics";
import {
  APP_STORE_SUBSCRIPTIONS_URL,
  followSubscriber,
  recordEntitlement,
  normalizeCustomer,
  purchaseRevenueCatPackage,
  findPackage,
  getRevenueCatOffering,
  logInRevenueCat,
  presentCustomerCenter,
  readRevenueCatApiKey,
  resetRevenueCatForTests,
  restoreRevenueCatPurchases,
  isPlausibleRevenueCatKey,
} from "../src/lib/revenueCat";
import { resetFeatureFlagsForTests, setFeatureFlagOverridesForTests } from "../src/lib/featureFlags";
import { setEntitlementFetchForTests, type EntitlementRow } from "../src/lib/entitlements";
import {
  clearDailyFeatureUsage,
  recordSuccessfulFeatureUse,
  STORE_PAUSED_MESSAGES,
  UNAVAILABLE_MESSAGES,
  WEB_PREMIUM_MESSAGES,
  type PremiumFeature,
} from "../src/lib/premiumGate";
import {
  AUTH_SESSIONS_KEY,
  readAuthSessionRecord,
  resetSessionPaywallForTests,
  SESSION_PAYWALL_THRESHOLD,
} from "../src/lib/sessionPaywall";
import { writeStoredSession } from "../src/lib/supabaseAuth";
import { startScreenTracking, resetScreenTrackingForTests } from "../src/lib/screenTracking";
import { defaultState, STORAGE_KEY } from "../src/lib/storage";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { PremiumProvider, usePremium } from "../src/state/PremiumContext";
import { PremiumPaywallProvider } from "../src/components/premium/PremiumPaywallController";
import { PreferencesScreen } from "../src/components/PreferencesScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BEFORE_DEADLINE = new Date("2026-12-10T12:00:00Z");
const AFTER_DEADLINE = new Date("2026-12-22T12:00:00Z");
const USER_UUID = "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24";
const SUPABASE_URL = "https://mike-rc-test.supabase.co";

type Listener = (data: unknown) => void;

const ANNUAL = {
  identifier: "$rc_annual",
  packageType: "annual",
  productId: "mike_premium_yearly",
  title: "Mike Premium",
  priceString: "$39.99",
  price: 39.99,
  currencyCode: "USD",
  introPriceString: "$0.00",
  introPeriodDays: 7,
  introIsFreeTrial: true,
};
const MONTHLY = {
  identifier: "$rc_monthly",
  packageType: "monthly",
  productId: "mike_premium_monthly",
  title: "Mike Premium",
  priceString: "$5.99",
  price: 5.99,
  currencyCode: "USD",
  introPriceString: null,
  introPeriodDays: null,
  introIsFreeTrial: false,
};

const FREE_CUSTOMER = { configured: true, active: false, entitlements: [], managementAvailable: false };
const PRO_CUSTOMER = {
  configured: true,
  active: true,
  entitlements: ["mike_pro"],
  managementAvailable: true,
  productId: "mike_premium_yearly",
  periodType: "normal",
};

interface NativeOptions {
  customer?: unknown;
  purchase?: unknown;
  restore?: unknown;
  customerCenter?: unknown;
}

function installNativeRevenueCat(opts: NativeOptions = {}) {
  const listeners: Record<string, Listener[]> = {};
  const customer = opts.customer ?? FREE_CUSTOMER;
  const plugin = {
    configure: vi.fn(async () => ({ configured: true })),
    logIn: vi.fn(async () => customer),
    setAttributes: vi.fn(async () => ({ set: ["$posthogUserId"] })),
    logOut: vi.fn(async () => FREE_CUSTOMER),
    getCustomerInfo: vi.fn(async () => customer),
    getOfferings: vi.fn(async () => ({ offeringId: "default", packages: [MONTHLY, ANNUAL] })),
    purchasePackage: vi.fn(async () => opts.purchase ?? { status: "purchased", customer: PRO_CUSTOMER }),
    restorePurchases: vi.fn(async () => opts.restore ?? { status: "restored", customer: FREE_CUSTOMER }),
    presentCustomerCenter: vi.fn(async () => opts.customerCenter ?? { presented: true }),
    addListener: vi.fn((event: string, cb: Listener) => {
      (listeners[event] ??= []).push(cb);
      return { remove: () => {} };
    }),
  };
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    getPlatform: () => "ios",
    isNativePlatform: () => true,
    Plugins: { MikeRevenueCat: plugin },
  };
  resetRevenueCatForTests();
  return { plugin, listeners };
}

function removeNative(): void {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  resetRevenueCatForTests();
}

/** A hosted (non-local) Supabase session, so entitlements are fetched from the server. */
function seedHostedSession(user: Record<string, unknown> = {}): void {
  vi.stubEnv("VITE_SUPABASE_URL", SUPABASE_URL);
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_rc_test_1234567890");
  writeStoredSession({
    accessToken: "hosted-access-token",
    refreshToken: "hosted-refresh-token",
    expiresAt: Date.now() + 86_400_000,
    user: { id: USER_UUID, email: "member@example.com", ...user },
  });
}

function serveEntitlements(rows: EntitlementRow[]) {
  const spy = vi.fn(async () => ({ ok: true, status: 200, json: async () => rows }) as unknown as Response);
  setEntitlementFetchForTests(spy as unknown as typeof fetch);
  return spy;
}

// ---------------------------------------------------------------- mounting

let roots: Array<{ root: Root; host: HTMLDivElement }> = [];

function mount(node: ReactNode): HTMLDivElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push({ root, host });
  act(() => root.render(node));
  return host;
}

function unmountAll(): void {
  for (const entry of roots) {
    act(() => entry.root.unmount());
    entry.host.remove();
  }
  roots = [];
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function flush(ms = 40): Promise<void> {
  await act(async () => {
    await sleep(ms);
  });
}

function click(el: Element | null): void {
  expect(el).not.toBeNull();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

const text = (host: ParentNode, id: string) => host.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;
const upgradeSheet = () => document.querySelector(".pw-upgrade");
/** The redesigned Mike Pro paywall (MikeProPaywall) that the session offer opens. */
const sessionPaywall = () => document.querySelector('dialog.mike-pro[data-placement="offer"]');

function PremiumProbe() {
  const premium = usePremium();
  const [gate, setGate] = useState("");
  const check = (feature: PremiumFeature) => {
    void premium.checkFeatureAccess(feature).then((r) =>
      setGate(`${r.allowed}:${r.reason}${"webMessage" in r && r.webMessage ? `:${r.webMessage}` : ""}`),
    );
  };
  return (
    <div>
      <span data-testid="pp-is-premium">{String(premium.isPremium)}</span>
      <span data-testid="pp-source">{premium.entitlementSource}</span>
      <span data-testid="pp-founding">{String(premium.isFoundingMember)}</span>
      <span data-testid="pp-has-sub">{String(premium.hasActiveSubscription)}</span>
      <span data-testid="pp-resolved">{String(premium.premiumResolved)}</span>
      <span data-testid="pp-can-purchase">{String(premium.canPurchase)}</span>
      <span data-testid="gate-result">{gate}</span>
      <button type="button" data-testid="gate-photo" onClick={() => check("ai_food_scan")} />
      <button type="button" data-testid="gate-coach" onClick={() => check("coach")} />
      <button type="button" data-testid="gate-ask" onClick={() => check("ask_mike")} />
    </div>
  );
}

function ToastProbe() {
  const { state } = useAppState();
  return <div data-testid="toast-probe">{state.toast?.message ?? ""}</div>;
}

function mountPremium(now: Date = AFTER_DEADLINE, withAuth = false): HTMLDivElement {
  const tree = (
    <PremiumProvider nowOverride={now}>
      <PremiumProbe />
    </PremiumProvider>
  );
  return mount(withAuth ? <AuthProvider>{tree}</AuthProvider> : tree);
}

// ------------------------------------------------------------ test lifecycle

let events: AnalyticsRecord[] = [];
let unsubscribeEvents: (() => void) | null = null;

beforeEach(() => {
  removeNative();
  resetAnalyticsForTests();
  resetFeatureFlagsForTests();
  resetSessionPaywallForTests();
  setEntitlementFetchForTests(null);
  window.localStorage.clear();
  clearDailyFeatureUsage();
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(defaultState()));
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  // AuthProvider's /auth/v1/user recheck: a soft failure that keeps the session.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}), text: async () => "" }) as unknown as Response),
  );
  events = [];
  unsubscribeEvents = onAnalyticsEvent((record) => events.push(record));
});

afterEach(() => {
  unsubscribeEvents?.();
  unsubscribeEvents = null;
  unmountAll();
  removeNative();
  resetAnalyticsForTests();
  resetFeatureFlagsForTests();
  resetSessionPaywallForTests();
  setEntitlementFetchForTests(null);
  window.localStorage.clear();
  document.body.innerHTML = "";
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// =================================================================
// 1. Bridge basics
// =================================================================

describe("RevenueCat bridge", () => {
  it("refreshes anonymous identity on reset and syncs Watch adoption without action data", async () => {
    const original = navigator.webdriver;
    Object.defineProperty(navigator, "webdriver", { configurable: true, value: false });
    vi.stubGlobal("requestAnimationFrame", () => 0);
    vi.stubEnv("VITE_POSTHOG_KEY", "phc_test_abc12345678901234567890");
    const { plugin } = installNativeRevenueCat();
    const stop = followSubscriber();
    try {
      await flush(20);
      const first = getAnalyticsDistinctId();
      expect(plugin.setAttributes).toHaveBeenCalledWith({
        anonymous: true, attributes: expect.objectContaining({ $posthogUserId: first, watch_adopted: "false" }),
      });
      resetAnalytics();
      trackFirst("apple_watch_connected");
      await flush(20);
      expect(getAnalyticsDistinctId()).not.toBe(first);
      expect(plugin.setAttributes).toHaveBeenLastCalledWith({
        anonymous: true, attributes: expect.objectContaining({ $posthogUserId: getAnalyticsDistinctId(), watch_adopted: "true" }),
      });
    } finally {
      stop();
      Object.defineProperty(navigator, "webdriver", { configurable: true, value: original });
    }
  });

  it("suppresses attribution on opt-out without sending any adoption data", async () => {
    vi.stubEnv("VITE_POSTHOG_KEY", "phc_test_optout");
    localStorage.setItem("__ph_opt_in_out_phc_test_optout", "0");
    const { plugin } = installNativeRevenueCat();
    await logInRevenueCat(USER_UUID);
    expect(plugin.setAttributes).toHaveBeenCalledWith({
      optOut: true, anonymous: false, attributes: { $posthogUserId: USER_UUID },
    });
  });

  it("emits only changes from valid customer snapshots", () => {
    for (const raw of [FREE_CUSTOMER, { ...PRO_CUSTOMER, periodType: "trial" }, PRO_CUSTOMER,
      PRO_CUSTOMER, null, { ...PRO_CUSTOMER, billingIssue: true }, { ...FREE_CUSTOMER, expired: true }]) {
      recordEntitlement(normalizeCustomer(raw));
    }
    expect(events.filter(e => e.event === "entitlement_changed").map(e => e.properties.to_state))
      .toEqual(["trial", "pro", "billing_issue", "expired"]);
  });

  it("tracks actual trial purchases and failed restores", async () => {
    installNativeRevenueCat({ purchase: { status: "purchased", customer: { ...PRO_CUSTOMER, periodType: "trial" } },
      restore: { status: "failed", errorCode: "salmon" } });
    setFeatureFlagOverridesForTests({ revenuecat_enabled: true });
    const pkg = findPackage(await getRevenueCatOffering(), "annual")!;
    await purchaseRevenueCatPackage(pkg, { trigger: "settings" });
    await restoreRevenueCatPurchases("settings");
    expect(events.map(e => e.event)).toEqual(expect.arrayContaining(["trial_started", "purchase_completed", "restore_failed"]));
    expect(JSON.stringify(events)).not.toContain("salmon");
  });

  it("is a safe no-op on the web: no plugin, empty offering, restore unavailable, Customer Center falls back to App Store subscriptions", async () => {
    const open = vi.fn(() => ({}) as Window);
    vi.stubGlobal("open", open);
    expect(await logInRevenueCat(USER_UUID)).toBeNull();
    expect(await getRevenueCatOffering()).toEqual({ offeringId: null, packages: [] });
    expect((await restoreRevenueCatPurchases("settings")).status).toBe("unavailable");
    const center = await presentCustomerCenter("settings");
    expect(center).toEqual({ presented: false, fallback: "app_store" });
    expect(open).toHaveBeenCalledWith(APP_STORE_SUBSCRIPTIONS_URL, "_blank", "noopener,noreferrer");
    const opened = events.find((e) => e.event === "customer_center_opened");
    expect(opened?.properties).toMatchObject({ surface: "settings", presented: false, fallback: "app_store" });
  });

  it("reads the default offering's $rc_monthly / $rc_annual packages with App Store prices", async () => {
    const { plugin } = installNativeRevenueCat();
    const offering = await getRevenueCatOffering();
    expect(plugin.getOfferings).toHaveBeenCalledWith({ offeringId: "default" });
    expect(findPackage(offering, "annual")).toMatchObject({ productId: "mike_premium_yearly", priceString: "$39.99", introPeriodDays: 7 });
    expect(findPackage(offering, "monthly")).toMatchObject({ productId: "mike_premium_monthly", priceString: "$5.99" });
    expect(findPackage(offering, "lifetime")).toBeNull();
  });

  it("only accepts public appl_/test_ SDK keys, and no key is baked into the test build", () => {
    expect(isPlausibleRevenueCatKey("appl_AbCdEf123456")).toBe(true);
    expect(isPlausibleRevenueCatKey("test_AbCdEf123456")).toBe(true);
    expect(isPlausibleRevenueCatKey("sk_secret_123456789")).toBe(false);
    expect(isPlausibleRevenueCatKey("")).toBe(false);
    expect(readRevenueCatApiKey()).toBeNull();
  });
});

// =================================================================
// 2. PremiumProvider: where Premium comes from
// =================================================================

describe("PremiumProvider — entitlement resolution", () => {
  it("tags fresh server grants and revocations even when RevenueCat cannot configure", async () => {
    seedHostedSession();
    const rows: EntitlementRow[] = [
      { entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null },
    ];
    serveEntitlements(rows);
    const { plugin } = installNativeRevenueCat();
    plugin.configure.mockResolvedValue({ configured: false });
    const update = vi.spyOn(analytics, "updateAnalyticsPersonProperties");
    startScreenTracking();
    try {
      mountPremium(AFTER_DEADLINE, true);
      await flush(100);
      expect(update).toHaveBeenCalledWith(expect.objectContaining({
        is_premium: true, entitlement_source: "grandfathered",
      }), USER_UUID);
      rows.length = 0;
      for (const state of ["background", "foreground"]) {
        window.dispatchEvent(new CustomEvent("mike:app-lifecycle", { detail: { state } }));
      }
      await flush(60);
      expect(update).toHaveBeenLastCalledWith(expect.objectContaining({
        is_premium: false, entitlement_source: "none",
      }), USER_UUID);
    } finally {
      update.mockRestore();
      resetScreenTrackingForTests();
    }
  });

  it("refreshes the same subscriber once on native resume even with selling disabled", async () => {
    seedHostedSession();
    serveEntitlements([]);
    const { plugin } = installNativeRevenueCat();
    setFeatureFlagOverridesForTests({ revenuecat_enabled: false });
    startScreenTracking();
    try {
      mountPremium(AFTER_DEADLINE, true);
      await flush(100);
      expect(plugin.configure).toHaveBeenCalledTimes(1);
      expect(plugin.logIn).toHaveBeenCalledWith({ appUserId: USER_UUID });
      plugin.getCustomerInfo.mockClear();
      for (const state of ["background", "foreground", "foreground"]) {
        window.dispatchEvent(new CustomEvent("mike:app-lifecycle", { detail: { state } }));
      }
      await flush(60);
      expect(plugin.getCustomerInfo).toHaveBeenCalledTimes(1);
      expect(plugin.logIn).toHaveBeenCalledTimes(1);
    } finally {
      resetScreenTrackingForTests();
    }
  });

  it("an active RevenueCat mike_pro is Premium: photo logging, Coach and Ask Mike never open the paywall", async () => {
    const { plugin } = installNativeRevenueCat({ customer: PRO_CUSTOMER });
    const host = mountPremium();
    await flush(80);
    expect(text(host, "pp-is-premium")).toBe("true");
    expect(text(host, "pp-source")).toBe("revenuecat");
    expect(text(host, "pp-has-sub")).toBe("true");
    act(() => setFeatureFlagOverridesForTests({ paywall_enabled: true }));
    for (const id of ["gate-photo", "gate-coach", "gate-ask"]) {
      click(host.querySelector(`[data-testid="${id}"]`));
      await flush(40);
      expect(text(host, "gate-result")).toBe("true:premium");
    }
    expect(upgradeSheet()).toBeNull();
    expect(plugin.getOfferings).not.toHaveBeenCalled();
  });

  it("a live customerInfoUpdate flips the account to Premium", async () => {
    const { listeners } = installNativeRevenueCat();
    const host = mountPremium();
    await flush(80);
    expect(text(host, "pp-is-premium")).toBe("false");
    act(() => {
      for (const listener of listeners.customerInfoUpdate ?? []) listener(PRO_CUSTOMER);
    });
    await flush(20);
    expect(text(host, "pp-is-premium")).toBe("true");
  });

  it("a grandfathered Supabase entitlement row is Premium (no store purchase needed) and logs RevenueCat in with the UUID", async () => {
    seedHostedSession();
    const fetchSpy = serveEntitlements([
      { entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null },
    ]);
    const { plugin } = installNativeRevenueCat();
    const host = mountPremium(AFTER_DEADLINE, true);
    await flush(120);
    expect(text(host, "pp-is-premium")).toBe("true");
    expect(text(host, "pp-source")).toBe("grandfathered");
    expect(text(host, "pp-founding")).toBe("true");
    expect(text(host, "pp-resolved")).toBe("true");
    expect(plugin.logIn).toHaveBeenCalledWith({ appUserId: USER_UUID });
    // RevenueCat ↔ PostHog identity: the same Supabase UUID, never an email.
    expect(plugin.setAttributes).toHaveBeenCalledWith({ attributes: expect.objectContaining({ $posthogUserId: USER_UUID, platform: "ios", watch_adopted: "false" }) });
    expect(JSON.stringify(plugin.setAttributes.mock.calls)).not.toContain("@");
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      `${SUPABASE_URL}/rest/v1/user_entitlements?select=entitlement_id,status,source,expires_at&entitlement_id=eq.mike_pro`,
    );
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer hosted-access-token");
    click(host.querySelector('[data-testid="gate-coach"]'));
    await flush(40);
    expect(text(host, "gate-result")).toBe("true:premium");
    click(host.querySelector('[data-testid="gate-photo"]'));
    await flush(40);
    expect(text(host, "gate-result")).toBe("true:premium");
  });

  it("an expired or revoked server row is not Premium", async () => {
    seedHostedSession();
    serveEntitlements([
      { entitlement_id: "mike_pro", status: "active", source: "manual", expires_at: "2026-01-01T00:00:00Z" },
      { entitlement_id: "mike_pro", status: "revoked", source: "grandfathered", expires_at: null },
    ]);
    installNativeRevenueCat();
    const host = mountPremium(AFTER_DEADLINE, true);
    await flush(120);
    expect(text(host, "pp-is-premium")).toBe("false");
    expect(text(host, "pp-source")).toBe("none");
  });

  it("a signed-in account whose only founding mark is foundingPremiumClaimedAt metadata is NOT Premium (metadata is user-writable; the Supabase mike_pro row decides)", async () => {
    writeStoredSession({
      accessToken: "local-founding",
      refreshToken: "local-refresh",
      expiresAt: Date.now() + 86_400_000,
      user: { id: USER_UUID, email: "founder@example.com", foundingPremiumClaimedAt: "2026-12-01T10:00:00.000Z" },
    });
    installNativeRevenueCat();
    const host = mountPremium(AFTER_DEADLINE, true);
    await flush(120);
    expect(text(host, "pp-is-premium")).toBe("false");
    expect(text(host, "pp-source")).toBe("none");
    click(host.querySelector('[data-testid="gate-coach"]'));
    await flush(40);
    expect(text(host, "gate-result")).toBe(`false:unavailable:${UNAVAILABLE_MESSAGES.coach}`);
  });
});

// =================================================================
// 3. Gating + Mike's upgrade sheet
// =================================================================

describe("Tonight's ship — paywall_enabled off: Premium features are unavailable to free users, never a paywall", () => {
  it("photo logging and Coach return a calm unavailable message on iOS and the web, and no sheet opens", async () => {
    for (const native of [true, false]) {
      unmountAll();
      if (native) installNativeRevenueCat();
      else removeNative();
      const host = mountPremium(BEFORE_DEADLINE);
      await flush(80);
      click(host.querySelector('[data-testid="gate-photo"]'));
      await flush(60);
      expect(text(host, "gate-result")).toBe(`false:unavailable:${UNAVAILABLE_MESSAGES.ai_food_scan}`);
      click(host.querySelector('[data-testid="gate-coach"]'));
      await flush(60);
      expect(text(host, "gate-result")).toBe(`false:unavailable:${UNAVAILABLE_MESSAGES.coach}`);
      expect(upgradeSheet()).toBeNull();
    }
    expect(events.some((e) => e.event === "premium_paywall_viewed")).toBe(false);
  });

  it("an active mike_pro (grandfathered or paying) still gets photo logging and Coach", async () => {
    installNativeRevenueCat({ customer: PRO_CUSTOMER });
    const host = mountPremium();
    await flush(80);
    click(host.querySelector('[data-testid="gate-photo"]'));
    await flush(40);
    expect(text(host, "gate-result")).toBe("true:premium");
    click(host.querySelector('[data-testid="gate-coach"]'));
    await flush(40);
    expect(text(host, "gate-result")).toBe("true:premium");
  });
});

describe("Gating with paywall_enabled on (a later build) — photo logging and Coach are Premium, Ask Mike follows paywall_enabled", () => {
  beforeEach(() => {
    setFeatureFlagOverridesForTests({ paywall_enabled: true });
  });

  it("photo logging (free limit 0) opens the upgrade sheet with store prices; buying the annual plan unlocks it", async () => {
    const { plugin } = installNativeRevenueCat();
    const host = mountPremium();
    await flush(80);
    click(host.querySelector('[data-testid="gate-photo"]'));
    await flush(80);
    const sheet = upgradeSheet();
    expect(sheet).not.toBeNull();
    expect(sheet!.textContent).toContain("Photo logging is part of Premium.");
    expect(sheet!.textContent).toContain("$39.99");
    expect(sheet!.textContent).toContain("$5.99");
    expect(document.querySelector('[data-testid="upgrade-purchase"]')?.textContent).toBe("Start 7-day free trial");

    click(document.querySelector('[data-testid="upgrade-purchase"]'));
    await flush(80);
    expect(plugin.purchasePackage).toHaveBeenCalledWith({ packageId: "$rc_annual", offeringId: "default" });
    expect(text(host, "gate-result")).toBe("true:unlocked");
    expect(text(host, "pp-is-premium")).toBe("true");
    expect(upgradeSheet()).toBeNull();
    const names = events.map((e) => e.event);
    expect(names).toContain("premium_paywall_viewed");
    expect(names).toContain("purchase_started");
    expect(names).toContain("purchase_completed");
  });

  it("Coach opens the sheet for free users; closing it keeps Coach locked", async () => {
    const { plugin } = installNativeRevenueCat();
    const host = mountPremium(BEFORE_DEADLINE);
    await flush(80);
    click(host.querySelector('[data-testid="gate-coach"]'));
    await flush(80);
    expect(upgradeSheet()?.textContent).toContain("Coach is part of Premium.");
    click(document.querySelector('.pw-upgrade [aria-label="Close"]'));
    await flush(40);
    expect(text(host, "gate-result")).toBe("false:paywall_declined");
    expect(plugin.purchasePackage).not.toHaveBeenCalled();
    expect(events.some((e) => e.event === "premium_paywall_dismissed")).toBe(true);
  });

  it("a cancelled purchase leaves the sheet open without an error message", async () => {
    installNativeRevenueCat({ purchase: { status: "cancelled" } });
    const host = mountPremium();
    await flush(80);
    click(host.querySelector('[data-testid="gate-photo"]'));
    await flush(80);
    click(document.querySelector('[data-testid="upgrade-purchase"]'));
    await flush(80);
    expect(upgradeSheet()).not.toBeNull();
    expect(upgradeSheet()!.querySelector('[role="status"].pw-status')).toBeNull();
    expect(text(host, "gate-result")).toBe("");
    expect(events.some(e => e.event === "purchase_cancelled")).toBe(true);
    expect(events.find((e) => e.event === "purchase_failed")?.properties).toMatchObject({ cancelled: true });
  });

  it("restoring from the sheet unlocks when the Apple Account already owns Premium", async () => {
    const { plugin } = installNativeRevenueCat({ restore: { status: "restored", customer: PRO_CUSTOMER } });
    const host = mountPremium();
    await flush(80);
    click(host.querySelector('[data-testid="gate-photo"]'));
    await flush(80);
    click(document.querySelector('[data-testid="upgrade-restore"]'));
    await flush(80);
    expect(plugin.restorePurchases).toHaveBeenCalledTimes(1);
    expect(text(host, "gate-result")).toBe("true:unlocked");
  });

  it("revenuecat_enabled off is a selling kill switch: no sheet, the paused message instead", async () => {
    setFeatureFlagOverridesForTests({ revenuecat_enabled: false });
    const { plugin } = installNativeRevenueCat();
    const host = mountPremium();
    await flush(80);
    expect(text(host, "pp-can-purchase")).toBe("false");
    click(host.querySelector('[data-testid="gate-photo"]'));
    await flush(80);
    expect(upgradeSheet()).toBeNull();
    expect(text(host, "gate-result")).toBe(`false:skipped:${STORE_PAUSED_MESSAGES.ai_food_scan}`);
    expect(plugin.getOfferings).not.toHaveBeenCalled();
  });

  it("revenuecat_enabled off never takes Premium away from a paying member", async () => {
    setFeatureFlagOverridesForTests({ revenuecat_enabled: false });
    installNativeRevenueCat({ customer: PRO_CUSTOMER });
    const host = mountPremium();
    await flush(80);
    expect(text(host, "pp-is-premium")).toBe("true");
    click(host.querySelector('[data-testid="gate-photo"]'));
    await flush(40);
    expect(text(host, "gate-result")).toBe("true:premium");
  });

  it("on the web, photo logging shows the iOS-app message", async () => {
    const host = mountPremium();
    await flush(40);
    click(host.querySelector('[data-testid="gate-photo"]'));
    await flush(40);
    expect(text(host, "gate-result")).toBe(`false:web_limit:${WEB_PREMIUM_MESSAGES.ai_food_scan}`);
  });

  it("Ask Mike is Premium-only: a free account gets the calm founding note while paywall_enabled is off, and the sheet when on", async () => {
    setFeatureFlagOverridesForTests({ paywall_enabled: false });
    installNativeRevenueCat();
    const host = mountPremium();
    await flush(80);
    click(host.querySelector('[data-testid="gate-ask"]'));
    await flush(40);
    expect(text(host, "gate-result")).toBe("false:unavailable:" + UNAVAILABLE_MESSAGES.ask_mike);
    expect(upgradeSheet()).toBeNull();

    act(() => setFeatureFlagOverridesForTests({ paywall_enabled: true }));
    await flush(20);
    click(host.querySelector('[data-testid="gate-ask"]'));
    await flush(80);
    expect(upgradeSheet()?.textContent).toContain("Ask Mike is part of Premium.");
  });
});

// =================================================================
// 4. Settings: restore purchases + manage subscription
// =================================================================

describe("PreferencesScreen — restore purchases and Manage subscription", () => {
  function mountPreferences(): HTMLDivElement {
    return mount(
      <AuthProvider>
        <AppStateProvider>
          <PremiumProvider nowOverride={AFTER_DEADLINE}>
            <PreferencesScreen />
            <ToastProbe />
            <PremiumProbe />
          </PremiumProvider>
        </AppStateProvider>
      </AuthProvider>,
    );
  }

  it("native with an active purchase: restore toasts \"Purchases restored\" and unlocks Premium", async () => {
    const { plugin } = installNativeRevenueCat({ restore: { status: "restored", customer: PRO_CUSTOMER } });
    const host = mountPreferences();
    await flush(120);
    expect(text(host, "pp-is-premium")).toBe("false");
    click(host.querySelector('[data-testid="restore-purchases-row"]'));
    await flush(150);
    expect(plugin.restorePurchases).toHaveBeenCalledTimes(1);
    expect(text(host, "toast-probe")).toBe("Purchases restored");
    expect(text(host, "pp-is-premium")).toBe("true");
    expect(events.some(e => e.event === "restore_succeeded")).toBe(true);
    expect(events.find((e) => e.event === "purchase_restored")?.properties).toMatchObject({
      trigger: "settings",
      status: "restored",
      restored_active: true,
    });
  });

  it("native with nothing to restore: toasts \"No active purchases found\"", async () => {
    installNativeRevenueCat();
    const host = mountPreferences();
    await flush(120);
    click(host.querySelector('[data-testid="restore-purchases-row"]'));
    await flush(150);
    expect(text(host, "toast-probe")).toBe("No active purchases found");
    expect(text(host, "pp-is-premium")).toBe("false");
  });

  it("web: restore shows the iOS-only message and there is no Manage subscription row", async () => {
    const host = mountPreferences();
    await flush(120);
    expect(host.querySelector('[data-testid="manage-subscription-row"]')).toBeNull();
    click(host.querySelector('[data-testid="restore-purchases-row"]'));
    await flush(150);
    expect(text(host, "toast-probe")).toBe("Restore purchases is available in the iOS app");
  });

  it("Manage subscription opens RevenueCat's Customer Center", async () => {
    const { plugin } = installNativeRevenueCat({ customer: PRO_CUSTOMER });
    const host = mountPreferences();
    await flush(120);
    const row = host.querySelector('[data-testid="manage-subscription-row"]');
    expect(row?.textContent).toContain("Manage subscription");
    click(row);
    await flush(80);
    expect(plugin.presentCustomerCenter).toHaveBeenCalledTimes(1);
    expect(events.find((e) => e.event === "customer_center_opened")?.properties).toMatchObject({
      surface: "settings",
      presented: true,
    });
  });

  it("when the Customer Center can't be shown, Manage subscription opens App Store subscriptions", async () => {
    const open = vi.fn(() => ({}) as Window);
    vi.stubGlobal("open", open);
    installNativeRevenueCat({ customer: PRO_CUSTOMER, customerCenter: { presented: false, reason: "unavailable" } });
    const host = mountPreferences();
    await flush(120);
    click(host.querySelector('[data-testid="manage-subscription-row"]'));
    await flush(80);
    expect(open).toHaveBeenCalledWith(APP_STORE_SUBSCRIPTIONS_URL, "_blank", "noopener,noreferrer");
  });
});

// =================================================================
// 5. Fin's rule: no paywall at sign-in, the offer paywall on the 5th session
// =================================================================

describe("Session paywall — never at sign-in, once on the 5th signed-in session", () => {
  function mountApp(): HTMLDivElement {
    return mount(
      <AuthProvider>
        <AppStateProvider>
          <PremiumProvider nowOverride={AFTER_DEADLINE}>
            <PremiumPaywallProvider nowOverride={AFTER_DEADLINE} onboardingFinished showsOnboardingFlow={false}>
              <PremiumProbe />
            </PremiumPaywallProvider>
          </PremiumProvider>
        </AppStateProvider>
      </AuthProvider>,
    );
  }

  /** One app run: launch signed in, let everything settle, and report whether the sheet opened. */
  async function runSession(): Promise<boolean> {
    resetSessionPaywallForTests(); // a new app run
    resetRevenueCatForTests();
    mountApp();
    await flush(150);
    const opened = sessionPaywall() !== null || upgradeSheet() !== null;
    unmountAll();
    return opened;
  }

  it("tonight's ship (paywall_enabled off): no session ever opens the paywall, the 5th included", async () => {
    seedHostedSession();
    serveEntitlements([]);
    const { plugin } = installNativeRevenueCat();
    for (let session = 1; session <= SESSION_PAYWALL_THRESHOLD + 1; session++) {
      expect(await runSession(), `session #${session} must not open the paywall`).toBe(false);
    }
    expect(plugin.getOfferings).not.toHaveBeenCalled();
    expect(events.some((e) => e.event === "premium_paywall_viewed")).toBe(false);
  });

  it("(a) sign-in / sessions #1–#4 do NOT auto-open the paywall; (b) session #5 opens the offer paywall for a free user, once", async () => {
    setFeatureFlagOverridesForTests({ paywall_enabled: true });
    seedHostedSession();
    serveEntitlements([]);
    const { plugin } = installNativeRevenueCat();

    for (let session = 1; session < SESSION_PAYWALL_THRESHOLD; session++) {
      expect(await runSession(), `session #${session} must not open the paywall`).toBe(false);
      expect(readAuthSessionRecord(USER_UUID).count).toBe(session);
    }
    expect(plugin.getOfferings).not.toHaveBeenCalled();

    // 5th session: the Mike Pro paywall opens with the offer (trial + store prices).
    resetSessionPaywallForTests();
    mountApp();
    await flush(150);
    const sheet = sessionPaywall();
    expect(sheet, "session #5 must open the paywall").not.toBeNull();
    expect(upgradeSheet()).toBeNull();
    expect(sheet!.textContent).toContain("$39.99");
    expect(sheet!.querySelector(".pro-cta")?.textContent).toBe("Start 7-day free trial");
    expect(sheet!.querySelector(".pro-terms")?.textContent).toContain("Free for 7 days, then $39.99 billed yearly.");
    expect(readAuthSessionRecord(USER_UUID).count).toBe(SESSION_PAYWALL_THRESHOLD);
    expect(readAuthSessionRecord(USER_UUID).promptedAt).not.toBeNull();
    const viewed = events.filter((e) => e.event === "premium_paywall_viewed");
    expect(viewed).toHaveLength(1);
    expect(viewed[0].properties).toMatchObject({ variant: "purchase", trigger: "session" });
    unmountAll();

    // It is shown once: session #6 stays quiet.
    expect(await runSession()).toBe(false);
  });

  it("(c) a grandfathered member never sees it, even on session #5 and beyond", async () => {
    setFeatureFlagOverridesForTests({ paywall_enabled: true }); // even with the paywall on
    seedHostedSession();
    serveEntitlements([{ entitlement_id: "mike_pro", status: "active", source: "grandfathered", expires_at: null }]);
    installNativeRevenueCat();
    for (let session = 1; session <= SESSION_PAYWALL_THRESHOLD + 1; session++) {
      expect(await runSession(), `grandfathered session #${session}`).toBe(false);
    }
    expect(readAuthSessionRecord(USER_UUID).count).toBe(SESSION_PAYWALL_THRESHOLD + 1);
    expect(events.some((e) => e.event === "premium_paywall_viewed")).toBe(false);
  });

  it("(c) an active mike_pro subscriber never sees it, even on session #5 and beyond", async () => {
    setFeatureFlagOverridesForTests({ paywall_enabled: true }); // even with the paywall on
    seedHostedSession();
    serveEntitlements([]);
    installNativeRevenueCat({ customer: PRO_CUSTOMER });
    for (let session = 1; session <= SESSION_PAYWALL_THRESHOLD + 1; session++) {
      expect(await runSession(), `mike_pro session #${session}`).toBe(false);
    }
    expect(events.some((e) => e.event === "premium_paywall_viewed")).toBe(false);
  });

  it("(c) a founding claim on the account never sees it", async () => {
    setFeatureFlagOverridesForTests({ paywall_enabled: true }); // even with the paywall on
    seedHostedSession({ foundingPremiumClaimedAt: "2026-12-01T10:00:00.000Z" });
    serveEntitlements([]);
    installNativeRevenueCat();
    for (let session = 1; session <= SESSION_PAYWALL_THRESHOLD; session++) {
      expect(await runSession(), `founding session #${session}`).toBe(false);
    }
  });

  it("a StrictMode double mount or token refresh in one run counts one session, and sessions are per account", async () => {
    seedHostedSession();
    serveEntitlements([]);
    installNativeRevenueCat();
    mountApp();
    mountApp(); // a second provider tree in the same run (like StrictMode)
    await flush(120);
    expect(readAuthSessionRecord(USER_UUID).count).toBe(1);
    expect(readAuthSessionRecord("11111111-2222-4333-8444-555555555555").count).toBe(0);
    expect(window.localStorage.getItem(AUTH_SESSIONS_KEY)).not.toContain("member@example.com");
  });
});
