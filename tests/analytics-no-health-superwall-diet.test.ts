// @vitest-environment happy-dom
/**
 * Negative coverage: diet and all other health values must NEVER reach
 * Superwall — not through user attributes, not through placement params,
 * not through analytics event forwarding.
 *
 * This test file exists because diet was previously allowlisted and forwarded
 * by both the TS bridge (src/lib/superwall.ts) and the native Swift plugin
 * (native/ios/App/App/MikeSuperwallPlugin.swift). It has been removed from
 * both allowlists. These tests enforce that regression stays fixed.
 */
import { createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  resetSuperwallForTests,
  setSuperwallUserAttributes,
  registerSuperwallPlacement,
  subscribeSuperwallAnalyticsEvents,
} from "../src/lib/superwall";
import { resetAnalyticsForTests, onAnalyticsEvent, type AnalyticsRecord } from "../src/lib/analytics";
import { PremiumProvider } from "../src/state/PremiumContext";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// ---------------------------------------------------------------------------
// Native environment mock
// ---------------------------------------------------------------------------

type Listener = (data: unknown) => void;

interface NativeEnv {
  superwall: {
    identify: ReturnType<typeof vi.fn>;
    reset: ReturnType<typeof vi.fn>;
    register: ReturnType<typeof vi.fn>;
    getSubscriptionStatus: ReturnType<typeof vi.fn>;
    setUserAttributes: ReturnType<typeof vi.fn>;
    restorePurchases: ReturnType<typeof vi.fn>;
    addListener: ReturnType<typeof vi.fn>;
  };
  listeners: Record<string, Listener[]>;
}

function installNativeEnv(): NativeEnv {
  const listeners: Record<string, Listener[]> = {};
  const superwall = {
    identify: vi.fn(async () => {}),
    reset: vi.fn(async () => {}),
    register: vi.fn(async () => ({ result: "skipped" as const })),
    getSubscriptionStatus: vi.fn(async () => ({ active: false, entitlements: [] })),
    setUserAttributes: vi.fn(async () => {}),
    restorePurchases: vi.fn(async () => ({ status: "failed" as const, active: false, entitlements: [] })),
    addListener: vi.fn((event: string, cb: Listener) => {
      (listeners[event] ??= []).push(cb);
      return { remove: () => {} };
    }),
  };
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    getPlatform: () => "ios",
    isNativePlatform: () => true,
    Plugins: { MikeSuperwall: superwall },
  };
  resetSuperwallForTests();
  return { superwall, listeners };
}

function removeNativeWindow(): void {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
}

// ---------------------------------------------------------------------------
// Mounting helper
// ---------------------------------------------------------------------------

let roots: Array<{ root: Root; host: HTMLDivElement }> = [];

function mount(node: ReactNode): HTMLDivElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push({ root, host });
  act(() => root.render(node));
  return host;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function flush(ms = 40): Promise<void> {
  await act(async () => {
    await sleep(ms);
  });
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

beforeEach(() => {
  removeNativeWindow();
  resetSuperwallForTests();
  resetAnalyticsForTests();
  window.localStorage.clear();
});

afterEach(() => {
  for (const entry of roots) {
    act(() => entry.root.unmount());
    entry.host.remove();
  }
  roots = [];
  removeNativeWindow();
  resetSuperwallForTests();
  resetAnalyticsForTests();
  window.localStorage.clear();
  document.body.innerHTML = "";
});

// ---------------------------------------------------------------------------
// Health/diet denylist — keys that must never appear in any Superwall payload
// ---------------------------------------------------------------------------

const HEALTH_DENIED_KEYS = [
  "diet",
  "calories",
  "calorie",
  "protein",
  "carbs",
  "carbohydrates",
  "fat",
  "fiber",
  "sugar",
  "sodium",
  "weight",
  "weight_kg",
  "weight_lb",
  "goal_weight",
  "target_weight",
  "food_name",
  "food",
  "meal",
  "meal_name",
  "diary",
  "diary_entry",
  "nutrients",
  "nutrition",
  "macros",
  "micros",
  "serving",
  "serving_size",
  "grams",
  "portion",
  "ingredients",
  "allergens",
  "health",
  "health_data",
  "steps",
  "heart_rate",
  "sleep",
  "workout",
  "activity_level",
  "glucose",
  "blood_glucose",
  "water",
  "hydration",
];

const HEALTH_DENIED_VALUES = [
  "vegan",
  "vegetarian",
  "keto",
  "paleo",
  "pescatarian",
  "mediterranean",
  "low_carb",
  "low_fat",
  "gluten_free",
  "dairy_free",
  "halal",
  "kosher",
];

function assertNoHealthData(payload: unknown, context: string): void {
  const serialized = JSON.stringify(payload);
  for (const key of HEALTH_DENIED_KEYS) {
    expect(serialized, `${context}: must not contain key "${key}"`).not.toContain(`"${key}"`);
  }
  for (const value of HEALTH_DENIED_VALUES) {
    expect(serialized, `${context}: must not contain value "${value}"`).not.toContain(`"${value}"`);
  }
}

// =================================================================
// 1. setSuperwallUserAttributes — diet and health keys are stripped
// =================================================================

describe("setSuperwallUserAttributes — health data never forwarded", () => {
  it("strips diet even when explicitly passed", async () => {
    const env = installNativeEnv();
    await setSuperwallUserAttributes({
      foundingMember: true,
      signedIn: true,
      onboardingFinished: true,
      // @ts-expect-error — diet is no longer part of the interface; passing it must be a no-op
      diet: "vegan",
    });
    expect(env.superwall.setUserAttributes).toHaveBeenCalledTimes(1);
    const sent = env.superwall.setUserAttributes.mock.calls[0][0] as { attributes: Record<string, unknown> };
    expect(sent.attributes).toEqual({ foundingMember: true, signedIn: true, onboardingFinished: true });
    expect("diet" in sent.attributes).toBe(false);
    assertNoHealthData(sent, "setUserAttributes");
  });

  it("strips all health-related keys from a hostile payload", async () => {
    const env = installNativeEnv();
    const hostile = {
      foundingMember: false,
      signedIn: true,
      onboardingFinished: false,
      diet: "keto",
      calories: 2000,
      protein: 150,
      carbs: 200,
      fat: 70,
      weight_kg: 80,
      goal_weight: 75,
      food_name: "chicken breast",
      meal: "lunch",
      diary_entry: { food: "banana", calories: 105 },
      nutrients: { vitamin_c: 10 },
      allergens: ["peanuts"],
      health_data: { steps: 10000 },
      email: "user@example.com",
      name: "Alex",
    };
    await setSuperwallUserAttributes(hostile as never);
    expect(env.superwall.setUserAttributes).toHaveBeenCalledTimes(1);
    const sent = env.superwall.setUserAttributes.mock.calls[0][0] as { attributes: Record<string, unknown> };
    expect(sent.attributes).toEqual({ foundingMember: false, signedIn: true, onboardingFinished: false });
    assertNoHealthData(sent, "setUserAttributes hostile payload");
    expect(JSON.stringify(sent)).not.toContain("email");
    expect(JSON.stringify(sent)).not.toContain("Alex");
  });

  it("does not call the plugin at all when only health keys are provided", async () => {
    const env = installNativeEnv();
    await setSuperwallUserAttributes({
      // @ts-expect-error — diet is not a valid attribute
      diet: "vegan",
      // @ts-expect-error — calories is not a valid attribute
      calories: 500,
    } as never);
    expect(env.superwall.setUserAttributes).not.toHaveBeenCalled();
  });
});

// =================================================================
// 2. PremiumProvider — diet prop is accepted but never forwarded
// =================================================================

describe("PremiumProvider — diet prop never reaches Superwall", () => {
  it("accepts diet prop but sends only foundingMember, signedIn, onboardingFinished", async () => {
    const env = installNativeEnv();
    mount(
      createElement(
        PremiumProvider,
        { diet: "vegan", onboardingFinished: true },
        createElement("div", null, "child"),
      ),
    );
    await flush(120);
    const calls = env.superwall.setUserAttributes.mock.calls as Array<[{ attributes: Record<string, unknown> }]>;
    expect(calls.length).toBeGreaterThanOrEqual(1);
    for (const call of calls) {
      const attrs = call[0].attributes;
      expect("diet" in attrs).toBe(false);
      assertNoHealthData(call[0], "PremiumProvider attributes");
    }
    // The exact allowlist: only these three keys, nothing else.
    const allKeys = new Set<string>();
    for (const call of calls) {
      for (const key of Object.keys(call[0].attributes)) allKeys.add(key);
    }
    expect([...allKeys].sort()).toEqual(["foundingMember", "onboardingFinished", "signedIn"]);
  });

  it("changing the diet prop does not trigger a re-send of attributes", async () => {
    const env = installNativeEnv();

    function Probe({ diet }: { diet: string }) {
      return createElement(
        PremiumProvider,
        { diet, onboardingFinished: true },
        createElement("div", null, "child"),
      );
    }

    const host = mount(createElement(Probe, { diet: "vegan" }));
    await flush(120);
    const callsAfterFirst = env.superwall.setUserAttributes.mock.calls.length;

    // Re-render with a different diet — should NOT trigger a new attribute send
    // because diet is not part of the dedup key anymore.
    act(() => {
      roots[0].root.render(createElement(Probe, { diet: "keto" }));
    });
    await flush(120);

    expect(env.superwall.setUserAttributes.mock.calls.length).toBe(callsAfterFirst);
  });
});

// =================================================================
// 3. registerSuperwallPlacement — health params are stripped
// =================================================================

describe("registerSuperwallPlacement — health params never forwarded", () => {
  it("strips diet and health keys from placement params", async () => {
    const env = installNativeEnv();
    await registerSuperwallPlacement("ask_mike", {
      feature: "ask_mike",
      daily_limit: 5,
      diet: "vegan",
      calories: 500,
      food_name: "banana",
      weight_kg: 80,
    });
    expect(env.superwall.register).toHaveBeenCalledTimes(1);
    const sent = env.superwall.register.mock.calls[0][0] as { placement: string; params?: Record<string, unknown> };
    expect(sent.params).toEqual({ feature: "ask_mike", daily_limit: 5 });
    assertNoHealthData(sent, "register placement params");
  });
});

// =================================================================
// 4. Analytics event forwarding — health params are stripped
// =================================================================

describe("subscribeSuperwallAnalyticsEvents — health params never reach PostHog", () => {
  it("strips diet and health keys from superwallEvent params before PostHog", async () => {
    const env = installNativeEnv();
    const events: AnalyticsRecord[] = [];
    const unsub = onAnalyticsEvent((record) => events.push(record));
    const stop = subscribeSuperwallAnalyticsEvents();

    const listener = env.listeners["superwallEvent"]?.[0];
    expect(listener).toBeDefined();

    listener!({
      name: "paywall_open",
      params: {
        placement: "ask_mike",
        paywall_name: "premium",
        product_id: "p1",
        diet: "vegan",
        calories: 500,
        food_name: "banana",
        weight_kg: 80,
        email: "user@example.com",
      },
    });

    expect(events).toHaveLength(1);
    expect(events[0].event).toBe("superwall_paywall_open");
    const props = events[0].properties;
    expect("diet" in props).toBe(false);
    expect("calories" in props).toBe(false);
    expect("food_name" in props).toBe(false);
    expect("weight_kg" in props).toBe(false);
    expect("email" in props).toBe(false);
    assertNoHealthData(props, "superwallEvent forwarded params");
    expect(JSON.stringify(props)).not.toContain("vegan");

    stop();
    unsub();
  });
});

// =================================================================
// 5. Swift plugin — static check that "diet" is not in the allowlist
// =================================================================

describe("MikeSuperwallPlugin.swift — diet removed from native allowlist", () => {
  it("allowedUserAttributeKeys does not contain diet", () => {
    const swiftSource = readFileSync(
      join(__dirname, "../native/ios/App/App/MikeSuperwallPlugin.swift"),
      "utf-8",
    );

    // Extract the allowedUserAttributeKeys block.
    const match = swiftSource.match(
      /allowedUserAttributeKeys:\s*Set<String>\s*=\s*\[([^\]]+)\]/s,
    );
    expect(match, "Could not find allowedUserAttributeKeys in Swift source").not.toBeNull();
    const keysBlock = match![1];

    expect(keysBlock).toContain('"foundingMember"');
    expect(keysBlock).toContain('"signedIn"');
    expect(keysBlock).toContain('"onboardingFinished"');
    expect(keysBlock).not.toContain('"diet"');
  });

  it("allowedPlacementParamKeys does not contain diet or health keys", () => {
    const swiftSource = readFileSync(
      join(__dirname, "../native/ios/App/App/MikeSuperwallPlugin.swift"),
      "utf-8",
    );

    const match = swiftSource.match(
      /allowedPlacementParamKeys:\s*Set<String>\s*=\s*\[([^\]]+)\]/s,
    );
    expect(match, "Could not find allowedPlacementParamKeys in Swift source").not.toBeNull();
    const keysBlock = match![1];

    for (const key of HEALTH_DENIED_KEYS) {
      expect(keysBlock, `placement allowlist must not contain "${key}"`).not.toContain(`"${key}"`);
    }
  });
});
