// @vitest-environment happy-dom
/**
 * Negative coverage: diet and every other health value must NEVER reach RevenueCat:
 * not through the app user id, not through subscriber attributes, not through purchase
 * or restore calls, and not through the purchase analytics RevenueCat's flow fires.
 *
 * It replaces the Superwall diet test (Superwall is gone). Diet was once forwarded as a
 * Superwall user attribute; RevenueCat gets only
 * allowlisted identity and coarse adoption attributes.
 */
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onAnalyticsEvent, resetAnalyticsForTests, type AnalyticsRecord } from "../src/lib/analytics";
import { resetFeatureFlagsForTests } from "../src/lib/featureFlags";
import { setEntitlementFetchForTests } from "../src/lib/entitlements";
import { resetRevenueCatForTests } from "../src/lib/revenueCat";
import { writeStoredSession } from "../src/lib/supabaseAuth";
import { AuthProvider } from "../src/state/AuthContext";
import { PremiumProvider, usePremium, type PremiumContextValue } from "../src/state/PremiumContext";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const USER_UUID = "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24";
const SUPABASE_URL = "https://rc-diet-test.supabase.co";
/** Health values a person could have on their profile; none may reach RevenueCat. */
const HEALTH_VALUES = ["vegan", "diet", "glp1", "ozempic", "semaglutide", "weight", "member@example.com"];

const ANNUAL = {
  identifier: "$rc_annual",
  packageType: "annual",
  productId: "mike_premium_yearly",
  title: "Mike Pro",
  priceString: "$39.99",
  price: 39.99,
  currencyCode: "USD",
  introPriceString: null,
  introPeriodDays: null,
  introIsFreeTrial: false,
};
const FREE_CUSTOMER = { configured: true, active: false, entitlements: [], managementAvailable: false };

function installNativeRevenueCat() {
  const plugin = {
    configure: vi.fn(async () => ({ configured: true })),
    logIn: vi.fn(async () => FREE_CUSTOMER),
    logOut: vi.fn(async () => FREE_CUSTOMER),
    setAttributes: vi.fn(async () => ({ set: ["$posthogUserId"] })),
    getCustomerInfo: vi.fn(async () => FREE_CUSTOMER),
    getOfferings: vi.fn(async () => ({ offeringId: "default", packages: [ANNUAL] })),
    purchasePackage: vi.fn(async () => ({ status: "cancelled", customer: FREE_CUSTOMER })),
    restorePurchases: vi.fn(async () => ({ status: "restored", customer: FREE_CUSTOMER })),
    presentCustomerCenter: vi.fn(async () => ({ presented: true })),
    addListener: vi.fn(() => ({ remove: () => {} })),
  };
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    getPlatform: () => "ios",
    isNativePlatform: () => true,
    Plugins: { MikeRevenueCat: plugin },
  };
  resetRevenueCatForTests();
  return plugin;
}

let roots: Array<{ root: Root; host: HTMLDivElement }> = [];

function mount(node: ReactNode): void {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push({ root, host });
  act(() => root.render(node));
}

async function flush(ms = 60): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

let premium: PremiumContextValue | null = null;
function Probe() {
  premium = usePremium();
  return null;
}

describe("RevenueCat never receives diet or any health value", () => {
  let events: AnalyticsRecord[] = [];
  let unsubscribe: (() => void) | null = null;

  beforeEach(() => {
    localStorage.clear();
    events = [];
    resetAnalyticsForTests();
    resetFeatureFlagsForTests();
    unsubscribe = onAnalyticsEvent((record) => events.push(record));
    // No real network: Supabase auth calls fail fast (the stored session stays signed in).
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response));
    vi.stubEnv("VITE_SUPABASE_URL", SUPABASE_URL);
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_rc_diet_1234567890");
    setEntitlementFetchForTests(vi.fn(async () => ({ ok: true, status: 200, json: async () => [] }) as unknown as Response) as unknown as typeof fetch);
    writeStoredSession({
      accessToken: "hosted-access-token",
      refreshToken: "hosted-refresh-token",
      expiresAt: Date.now() + 86_400_000,
      user: { id: USER_UUID, email: "member@example.com" },
    });
  });

  afterEach(() => {
    for (const { root, host } of roots) {
      act(() => root.unmount());
      host.remove();
    }
    roots = [];
    premium = null;
    unsubscribe?.();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    resetRevenueCatForTests();
    setEntitlementFetchForTests(null);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("a vegan profile signs in, buys and restores without diet reaching any RevenueCat call", async () => {
    const plugin = installNativeRevenueCat();
    mount(
      createElement(AuthProvider, null,
        createElement(PremiumProvider, { diet: "vegan", onboardingFinished: true },
          createElement(Probe))),
    );
    await flush();
    expect(plugin.logIn).toHaveBeenCalledWith({ appUserId: USER_UUID });

    const pkg = {
      identifier: "$rc_annual", packageType: "annual", kind: "annual" as const, productId: "mike_premium_yearly",
      title: "Mike Pro", priceString: "$39.99", price: 39.99, currencyCode: "USD",
      introPriceString: null, introPeriodDays: null, introIsFreeTrial: false,
    };
    await act(async () => {
      await premium!.purchasePackage(pkg, "coach");
      await premium!.restorePurchases("settings");
    });

    // Every argument any RevenueCat method received, serialized.
    const sent = JSON.stringify(
      Object.entries(plugin).map(([name, fn]) => [name, (fn as ReturnType<typeof vi.fn>).mock.calls]),
    ).toLowerCase();
    for (const value of HEALTH_VALUES) expect(sent, value).not.toContain(value);

    // Only identity and validated operational attributes cross the bridge.
    for (const [arg] of plugin.setAttributes.mock.calls as unknown as Array<[{ anonymous?: boolean; attributes: Record<string, string> }]>) {
      expect(arg.attributes).toEqual({
        $posthogUserId: arg.anonymous ? expect.stringMatching(/^[a-f0-9-]{36}$/i) : USER_UUID,
        platform: "ios", app_version: expect.stringMatching(/^[0-9.]+$/), watch_adopted: "false",
      });
    }

    // Purchase analytics carry only the package, product, offering and trigger.
    const purchaseEvents = events.filter((e) => e.event.startsWith("purchase_"));
    expect(purchaseEvents.length).toBeGreaterThan(0);
    for (const event of purchaseEvents) {
      expect(JSON.stringify(event.properties).toLowerCase()).not.toMatch(/vegan|diet|glp1/);
    }
  });

  it("the native plugin allowlists only identity and coarse adoption and the Swift source never mentions diet", () => {
    const swift = readFileSync(join(process.cwd(), "native/ios/App/App/MikeRevenueCatPlugin.swift"), "utf8");
    const allowlist = swift.match(/allowedAttributes: Set<String> = \[([^\]]*)\]/);
    expect(allowlist?.[1].trim()).toBe('"$posthogUserId", "platform", "app_version", "watch_adopted", "onboarding_month"');
    expect(swift).not.toMatch(/\bdiet\b/i);
    const bridge = readFileSync(join(process.cwd(), "src/lib/revenueCat.ts"), "utf8");
    expect(bridge).not.toMatch(/\bdiet\b/i);
  });
});
