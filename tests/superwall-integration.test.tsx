// @vitest-environment happy-dom
/**
 * T5 — Superwall integration: comprehensive unit & component tests.
 *
 * Covers the premium feature-gating engine (per-local-day allowances),
 * deadline / premium / paywall-outcome semantics, web fallback messaging,
 * auth identity sync (UUID-only), the strict Superwall attribute allowlist,
 * native superwallEvent -> PostHog forwarding, and the UI wiring of
 * MikeChatPage, FoodPhotoEstimator and PreferencesScreen.
 *
 * Determinism rules used throughout:
 *  - Fixed instants around PREMIUM_OFFER_DEADLINE (Dec 20 2026, -08:00):
 *    BEFORE_DEADLINE = 2026-12-10T12:00:00Z, AFTER_DEADLINE = 2026-12-22T12:00:00Z.
 *  - Local-day arithmetic uses Date(y, m, d, h) local constructors so the
 *    assertions hold in any test-machine timezone.
 *  - beforeEach/afterEach clean localStorage, window.Capacitor,
 *    resetSuperwallForTests() and resetAnalyticsForTests().
 */
import { act, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onAnalyticsEvent, resetAnalyticsForTests, type AnalyticsRecord } from "../src/lib/analytics";
import {
  identifySuperwallUser,
  resetSuperwallForTests,
  setSuperwallUserAttributes,
  subscribeSuperwallAnalyticsEvents,
  type SuperwallRegisterResult,
  type SuperwallSubscriptionStatus,
  type SuperwallUserAttributes,
} from "../src/lib/superwall";
import {
  clearDailyFeatureUsage,
  FREE_AI_FOOD_SCAN_DAILY_LIMIT,
  FREE_ASK_MIKE_DAILY_LIMIT,
  gatePremiumFeature,
  getDailyFeatureUsage,
  recordSuccessfulFeatureUse,
  type PremiumFeature,
} from "../src/lib/premiumGate";
import { AuthProvider, useAuth } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { PremiumProvider, usePremium } from "../src/state/PremiumContext";
import { MikeChatPage } from "../src/components/MikeChatPage";
import { FoodPhotoEstimator } from "../src/components/FoodPhotoEstimator";
import { PreferencesScreen } from "../src/components/PreferencesScreen";
import { writeStoredSession } from "../src/lib/supabaseAuth";
import { defaultState, loadState, STORAGE_KEY } from "../src/lib/storage";

import { afterEach as __logOnlyAfterEach, beforeEach as __logOnlyBeforeEach } from "vitest";
import { setMikeAnswersEnabled as __setMikeAnswers, setMikeRecipesEnabled as __setMikeRecipes } from "../src/lib/mikeFeatures";

// Mike's AI answers and recipe ideas are switched off in the app (logging only,
// owner 2026-12-09). This suite covers that dormant capability, so it turns
// both on for its own tests and back off afterwards.
__logOnlyBeforeEach(() => { __setMikeAnswers(true); __setMikeRecipes(true); });
__logOnlyAfterEach(() => { __setMikeAnswers(false); __setMikeRecipes(false); });


const askMikeMock = vi.fn();
vi.mock("../src/lib/mikeChat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/mikeChat")>();
  return { ...actual, askMike: (...args: unknown[]) => askMikeMock(...args) };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BEFORE_DEADLINE = new Date("2026-12-10T12:00:00Z");
const AFTER_DEADLINE = new Date("2026-12-22T12:00:00Z");
const USER_UUID = "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24";

// Local-constructor dates (timezone-independent assertions).
const DAY1_NOON = new Date(2026, 11, 21, 12, 0, 0); // Dec 21 2026, local noon
const DAY2_NOON = new Date(2026, 11, 22, 12, 0, 0); // Dec 22 2026, local noon
const DAY2_2AM = new Date(2026, 11, 22, 2, 0, 0); // Dec 22 2026, 2:00 AM local
const DAY2_10AM = new Date(2026, 11, 22, 10, 0, 0); // Dec 22 2026, 10:00 AM local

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
  vision: {
    captureAndEstimate: ReturnType<typeof vi.fn>;
  };
  listeners: Record<string, Listener[]>;
}

/** Install a native iOS `window.Capacitor` with mocked MikeSuperwall (and
 * optionally MikeFoodVision) plugins. Returned `listeners` lets a test fire
 * native events captured through `addListener`. */
function installNativeEnv(opts?: {
  subscriptionStatus?: SuperwallSubscriptionStatus;
  registerResult?: SuperwallRegisterResult;
  restoreResult?: { status: "restored" | "failed"; active: boolean; entitlements: string[]; message?: string };
  withVision?: boolean;
  captureResult?: unknown;
}): NativeEnv {
  const listeners: Record<string, Listener[]> = {};
  const superwall = {
    identify: vi.fn(async () => {}),
    reset: vi.fn(async () => {}),
    register: vi.fn(async (): SuperwallRegisterResult => opts?.registerResult ?? { result: "paywall_declined" }),
    getSubscriptionStatus: vi.fn(async (): SuperwallSubscriptionStatus =>
      opts?.subscriptionStatus ?? { active: false, entitlements: [] },
    ),
    setUserAttributes: vi.fn(async () => {}),
    restorePurchases: vi.fn(async () =>
      opts?.restoreResult ?? { status: "failed" as const, active: false, entitlements: [] },
    ),
    addListener: vi.fn((event: string, cb: Listener) => {
      (listeners[event] ??= []).push(cb);
      return { remove: () => {} };
    }),
  };
  const plugins: Record<string, unknown> = { MikeSuperwall: superwall };
  const vision = {
    captureAndEstimate: vi.fn(async () => opts?.captureResult ?? { status: "cancelled" as const }),
    analyzeImage: vi.fn(async () => ({ status: "cancelled" as const })),
    openAppSettings: vi.fn(async () => ({ opened: true })),
    checkPermissions: vi.fn(async () => ({})),
    requestCameraPermission: vi.fn(async () => ({})),
  };
  if (opts?.withVision) plugins.MikeFoodVision = vision;
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    getPlatform: () => "ios",
    isNativePlatform: () => true,
    Plugins: plugins,
  };
  resetSuperwallForTests();
  return { superwall, vision, listeners };
}

function removeNativeWindow(): void {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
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

// ------------------------------------------------------------------ probes

function PremiumStateProbe() {
  const premium = usePremium();
  const [gate, setGate] = useState("");
  return (
    <div>
      <span data-testid="pp-is-premium">{String(premium.isPremium)}</span>
      <span data-testid="pp-is-founding">{String(premium.isFoundingMember)}</span>
      <span data-testid="pp-has-sub">{String(premium.hasActiveSubscription)}</span>
      <span data-testid="gate-result">{gate}</span>
      <button
        type="button"
        data-testid="gate-ask"
        onClick={() => {
          void premium.checkFeatureAccess("ask_mike").then((r) => setGate(`${r.allowed}:${r.reason}`));
        }}
      />
    </div>
  );
}

function ToastProbe() {
  const { state } = useAppState();
  return <div data-testid="toast-probe">{state.toast?.message ?? ""}</div>;
}

function AuthProbe() {
  const auth = useAuth();
  return (
    <div>
      <span data-testid="auth-status">{auth.status}</span>
      <button type="button" data-testid="sign-out" onClick={() => void auth.signOut()}>
        Sign out
      </button>
    </div>
  );
}

// ------------------------------------------------------------- chat helpers

function chatProviders(children: ReactNode): ReactNode {
  return (
    <AuthProvider>
      <AppStateProvider>
        <PremiumProvider nowOverride={AFTER_DEADLINE}>{children}</PremiumProvider>
      </AppStateProvider>
    </AuthProvider>
  );
}

function chatInput(host: HTMLElement): HTMLTextAreaElement {
  return host.querySelector<HTMLTextAreaElement>('[data-testid="mc-input"]')!;
}

function setTextareaValue(el: HTMLTextAreaElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function pressEnter(el: HTMLElement): void {
  act(() => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
}

async function send(host: HTMLElement, text: string, wait = 120): Promise<void> {
  setTextareaValue(chatInput(host), text);
  pressEnter(chatInput(host));
  await flush(wait);
}

const reply = (text: string) => ({
  reply: text,
  suggestions: [],
  searchedOnline: false,
  usedAppleIntelligence: false,
  usedCloudAi: true,
  thoughts: [],
  thinkingMs: 5,
});

// ------------------------------------------------------------ test lifecycle

function seedUses(feature: PremiumFeature, count: number, now: Date): void {
  for (let i = 0; i < count; i++) recordSuccessfulFeatureUse(feature, { now });
}

beforeEach(() => {
  removeNativeWindow();
  resetSuperwallForTests();
  resetAnalyticsForTests();
  window.localStorage.clear();
  clearDailyFeatureUsage();
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(defaultState()));
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  askMikeMock.mockReset();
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

// =================================================================
// 1. Allowance counting per local day (src/lib/premiumGate.ts)
// =================================================================

describe("Allowance engine — per-local-day counting", () => {
  it("exposes the free daily limits (5 ask_mike, 3 ai_food_scan)", () => {
    expect(FREE_ASK_MIKE_DAILY_LIMIT).toBe(5);
    expect(FREE_AI_FOOD_SCAN_DAILY_LIMIT).toBe(3);
  });

  it("increments ask_mike and ai_food_scan independently on the same local day", () => {
    seedUses("ask_mike", 2, DAY1_NOON);
    seedUses("ai_food_scan", 1, DAY1_NOON);
    expect(getDailyFeatureUsage("ask_mike", { now: DAY1_NOON })).toBe(2);
    expect(getDailyFeatureUsage("ai_food_scan", { now: DAY1_NOON })).toBe(1);
  });

  it("resets both counts to 0 on the next local calendar day", () => {
    seedUses("ask_mike", 5, DAY1_NOON);
    seedUses("ai_food_scan", 3, DAY1_NOON);
    expect(getDailyFeatureUsage("ask_mike", { now: DAY2_NOON })).toBe(0);
    expect(getDailyFeatureUsage("ai_food_scan", { now: DAY2_NOON })).toBe(0);
    // The previous day's counts are still readable at the previous day's instant.
    expect(getDailyFeatureUsage("ask_mike", { now: DAY1_NOON })).toBe(5);
  });

  it("respects the local day cutoff hour: 2 AM with cutoffHour=4 belongs to the previous local day", () => {
    // A use at 2 AM (with a 4 AM cutoff) is attributed to Dec 21, not Dec 22.
    recordSuccessfulFeatureUse("ask_mike", { now: DAY2_2AM, cutoffHour: 4 });
    // Later the same calendar day (10 AM), the logical day has moved on: fresh allowance.
    expect(getDailyFeatureUsage("ask_mike", { now: DAY2_10AM, cutoffHour: 4 })).toBe(0);
    // The 2 AM use is still counted on the previous logical day.
    expect(getDailyFeatureUsage("ask_mike", { now: DAY2_2AM, cutoffHour: 4 })).toBe(1);
    // With no cutoff, 2 AM is already "today" — a different bucket.
    expect(getDailyFeatureUsage("ask_mike", { now: DAY2_2AM, cutoffHour: 0 })).toBe(0);
  });
});

// =================================================================
// 2–6. Feature gate semantics (deadline, premium, paywall, web)
// =================================================================

describe("Feature gate — deadline, premium, paywall outcomes, web fallback", () => {
  it("never gates before the deadline, even past allowance, on native iOS and web", async () => {
    const registerSpy = vi.fn(async (): SuperwallRegisterResult => ({ result: "unlocked" }));
    seedUses("ask_mike", 5, BEFORE_DEADLINE);
    seedUses("ai_food_scan", 3, BEFORE_DEADLINE);

    // Native iOS path.
    const nativeAsk = await gatePremiumFeature("ask_mike", {
      isPremium: false,
      now: BEFORE_DEADLINE,
      isNative: true,
      register: registerSpy,
    });
    expect(nativeAsk).toEqual({ allowed: true, reason: "before_deadline" });
    // Web path.
    const webScan = await gatePremiumFeature("ai_food_scan", {
      isPremium: false,
      now: BEFORE_DEADLINE,
      isNative: false,
      register: registerSpy,
    });
    expect(webScan).toEqual({ allowed: true, reason: "before_deadline" });
    expect(registerSpy).not.toHaveBeenCalled();
  });

  it("post-deadline: first 5 ask_mike requests stay within allowance, the 6th registers \"ask_mike\"", async () => {
    const registerSpy = vi.fn(async (): SuperwallRegisterResult => ({ result: "paywall_declined" }));
    for (let i = 0; i < 5; i++) {
      const gate = await gatePremiumFeature("ask_mike", {
        isPremium: false,
        now: AFTER_DEADLINE,
        isNative: true,
        register: registerSpy,
      });
      expect(gate).toEqual({ allowed: true, reason: "within_allowance" });
      expect(registerSpy).not.toHaveBeenCalled();
      recordSuccessfulFeatureUse("ask_mike", { now: AFTER_DEADLINE });
    }
    const sixth = await gatePremiumFeature("ask_mike", {
      isPremium: false,
      now: AFTER_DEADLINE,
      isNative: true,
      register: registerSpy,
    });
    expect(registerSpy).toHaveBeenCalledTimes(1);
    expect(registerSpy).toHaveBeenCalledWith("ask_mike", { feature: "ask_mike", daily_limit: 5 });
    expect(sixth).toEqual({ allowed: false, reason: "paywall_declined" });
  });

  it("post-deadline: first 3 ai_food_scan requests stay within allowance, the 4th registers \"ai_food_scan\"", async () => {
    const registerSpy = vi.fn(async (): SuperwallRegisterResult => ({ result: "skipped" }));
    for (let i = 0; i < 3; i++) {
      const gate = await gatePremiumFeature("ai_food_scan", {
        isPremium: false,
        now: AFTER_DEADLINE,
        isNative: true,
        register: registerSpy,
      });
      expect(gate).toEqual({ allowed: true, reason: "within_allowance" });
      recordSuccessfulFeatureUse("ai_food_scan", { now: AFTER_DEADLINE });
    }
    const fourth = await gatePremiumFeature("ai_food_scan", {
      isPremium: false,
      now: AFTER_DEADLINE,
      isNative: true,
      register: registerSpy,
    });
    expect(registerSpy).toHaveBeenCalledTimes(1);
    expect(registerSpy).toHaveBeenCalledWith("ai_food_scan", { feature: "ai_food_scan", daily_limit: 3 });
    expect(fourth).toEqual({ allowed: false, reason: "skipped" });
  });

  it("premium users never hit the paywall, even after the deadline and past allowance", async () => {
    const registerSpy = vi.fn(async (): SuperwallRegisterResult => ({ result: "unlocked" }));
    seedUses("ask_mike", 5, AFTER_DEADLINE);
    const gate = await gatePremiumFeature("ask_mike", {
      isPremium: true,
      now: AFTER_DEADLINE,
      isNative: true,
      register: registerSpy,
    });
    expect(gate).toEqual({ allowed: true, reason: "premium" });
    expect(registerSpy).not.toHaveBeenCalled();
  });

  it("maps register outcomes exactly: unlocked proceeds, everything else blocks", async () => {
    seedUses("ask_mike", 5, AFTER_DEADLINE);
    const gateWith = async (result: SuperwallRegisterResult) =>
      gatePremiumFeature("ask_mike", {
        isPremium: false,
        now: AFTER_DEADLINE,
        isNative: true,
        register: async () => result,
      });

    expect(await gateWith({ result: "unlocked" })).toEqual({ allowed: true, reason: "unlocked" });
    expect(await gateWith({ result: "paywall_declined" })).toEqual({ allowed: false, reason: "paywall_declined" });
    expect(await gateWith({ result: "skipped" })).toEqual({ allowed: false, reason: "skipped" });
    expect(await gateWith({ result: "error", message: "net" })).toEqual({ allowed: false, reason: "error" });
  });

  it("on web past allowance returns the exact web fallback messages and never calls native register", async () => {
    removeNativeWindow(); // no Capacitor => web
    const registerSpy = vi.fn(async (): SuperwallRegisterResult => ({ result: "unlocked" }));
    seedUses("ask_mike", 5, AFTER_DEADLINE);
    seedUses("ai_food_scan", 3, AFTER_DEADLINE);

    const ask = await gatePremiumFeature("ask_mike", {
      isPremium: false,
      now: AFTER_DEADLINE,
      register: registerSpy,
    });
    expect(ask).toEqual({
      allowed: false,
      reason: "web_limit",
      webMessage: "Unlimited Ask Mike is part of Premium in the iOS app.",
    });

    const scan = await gatePremiumFeature("ai_food_scan", {
      isPremium: false,
      now: AFTER_DEADLINE,
      register: registerSpy,
    });
    expect(scan).toEqual({
      allowed: false,
      reason: "web_limit",
      webMessage: "Unlimited AI food scanning is part of Premium in the iOS app.",
    });
    expect(registerSpy).not.toHaveBeenCalled();
  });
});

// =================================================================
// 7. Auth identity sync (AuthContext.tsx + superwall.ts)
// =================================================================

describe("Superwall identity sync", () => {
  it("rejects non-UUID ids (emails, local acct- ids) without ever calling native identify", async () => {
    const env = installNativeEnv();
    await expect(identifySuperwallUser("member@example.com")).resolves.toBe(false);
    await expect(identifySuperwallUser("acct-12345")).resolves.toBe(false);
    await expect(identifySuperwallUser("not-a-uuid")).resolves.toBe(false);
    expect(env.superwall.identify).not.toHaveBeenCalled();
  });

  it("session restore identifies the Supabase UUID with MikeSuperwall.identify({ userId }) — never email", async () => {
    const env = installNativeEnv();
    writeStoredSession({
      accessToken: "local-test-session",
      refreshToken: "local-test-refresh",
      expiresAt: Date.now() + 86_400_000,
      user: { id: USER_UUID, email: "member@example.com", firstName: "Alex" },
    });
    mount(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    );
    await flush(120);
    expect(env.superwall.identify).toHaveBeenCalledTimes(1);
    expect(env.superwall.identify).toHaveBeenCalledWith({ userId: USER_UUID });
    const sent = env.superwall.identify.mock.calls[0][0] as Record<string, unknown>;
    expect(Object.keys(sent)).toEqual(["userId"]);
    expect(JSON.stringify(sent)).not.toContain("email");
  });

  it("sign-out resets Superwall to the anonymous profile via MikeSuperwall.reset()", async () => {
    const env = installNativeEnv();
    writeStoredSession({
      accessToken: "local-test-session",
      refreshToken: "local-test-refresh",
      expiresAt: Date.now() + 86_400_000,
      user: { id: USER_UUID, email: "member@example.com" },
    });
    const host = mount(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    );
    await flush(80);
    expect(host.querySelector('[data-testid="auth-status"]')?.textContent).toBe("authenticated");
    click(host.querySelector('[data-testid="sign-out"]'));
    await flush(120);
    expect(env.superwall.reset).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="auth-status"]')?.textContent).toBe("guest");
  });
});

// =================================================================
// 8. User attributes & analytics forwarding (PremiumContext + superwall)
// =================================================================

describe("Superwall user attributes & analytics forwarding", () => {
  it("PremiumProvider syncs ONLY the four allowlisted attributes (never email or name)", async () => {
    const env = installNativeEnv();
    mount(
      <PremiumProvider diet="vegan" onboardingFinished={true}>
        <PremiumStateProbe />
      </PremiumProvider>,
    );
    await flush(120);
    const calls = env.superwall.setUserAttributes.mock.calls as Array<[{ attributes: Record<string, unknown> }]>;
    expect(calls.length).toBe(1); // deduped: repeated renders never re-send
    const attrs = calls[0][0].attributes;
    expect(Object.keys(attrs).sort()).toEqual(["diet", "foundingMember", "onboardingFinished", "signedIn"]);
    expect(attrs).toEqual({ foundingMember: false, signedIn: false, diet: "vegan", onboardingFinished: true });
    expect(JSON.stringify(calls)).not.toContain("email");
    expect(JSON.stringify(calls)).not.toContain("name");
  });

  it("setSuperwallUserAttributes strips any extra keys defensively", async () => {
    const env = installNativeEnv();
    const overflowing = {
      foundingMember: true,
      signedIn: true,
      diet: "vegan",
      onboardingFinished: false,
      email: "member@example.com",
      name: "Alex",
      calories: 500,
    } as Partial<SuperwallUserAttributes> & Record<string, unknown>;
    await setSuperwallUserAttributes(overflowing);
    expect(env.superwall.setUserAttributes).toHaveBeenCalledTimes(1);
    expect(env.superwall.setUserAttributes).toHaveBeenCalledWith({
      attributes: { foundingMember: true, signedIn: true, diet: "vegan", onboardingFinished: false },
    });
  });

  it("an active Superwall subscription (getSubscriptionStatus) means premium: never registers, even past allowance after deadline", async () => {
    const env = installNativeEnv({ subscriptionStatus: { active: true, entitlements: ["premium"] } });
    const host = mount(
      <PremiumProvider nowOverride={AFTER_DEADLINE}>
        <PremiumStateProbe />
      </PremiumProvider>,
    );
    await flush(120);
    expect(host.querySelector('[data-testid="pp-has-sub"]')?.textContent).toBe("true");
    expect(host.querySelector('[data-testid="pp-is-premium"]')?.textContent).toBe("true");
    seedUses("ask_mike", 5, AFTER_DEADLINE);
    click(host.querySelector('[data-testid="gate-ask"]'));
    await flush(120);
    expect(host.querySelector('[data-testid="gate-result"]')?.textContent).toBe("true:premium");
    expect(env.superwall.register).not.toHaveBeenCalled();
  });

  it("a live subscriptionStatusChange event flips the gate to premium without registering", async () => {
    const env = installNativeEnv();
    const host = mount(
      <PremiumProvider nowOverride={AFTER_DEADLINE}>
        <PremiumStateProbe />
      </PremiumProvider>,
    );
    await flush(120);
    expect(host.querySelector('[data-testid="pp-is-premium"]')?.textContent).toBe("false");
    act(() => {
      for (const listener of env.listeners["subscriptionStatusChange"] ?? []) {
        listener({ active: true, entitlements: ["premium"] });
      }
    });
    await flush(120);
    expect(host.querySelector('[data-testid="pp-is-premium"]')?.textContent).toBe("true");
    seedUses("ask_mike", 5, AFTER_DEADLINE);
    click(host.querySelector('[data-testid="gate-ask"]'));
    await flush(120);
    expect(host.querySelector('[data-testid="gate-result"]')?.textContent).toBe("true:premium");
    expect(env.superwall.register).not.toHaveBeenCalled();
  });

  it("a signed-in founding member (foundingPremiumClaimedAt) is premium: never registers after deadline", async () => {
    writeStoredSession({
      accessToken: "local-founding",
      refreshToken: "local-refresh",
      expiresAt: Date.now() + 86_400_000,
      user: { id: USER_UUID, email: "founder@example.com", foundingPremiumClaimedAt: "2026-12-01T10:00:00.000Z" },
    });
    const env = installNativeEnv();
    const host = mount(
      <AuthProvider>
        <PremiumProvider nowOverride={AFTER_DEADLINE}>
          <PremiumStateProbe />
        </PremiumProvider>
      </AuthProvider>,
    );
    await flush(150);
    expect(host.querySelector('[data-testid="pp-is-founding"]')?.textContent).toBe("true");
    expect(host.querySelector('[data-testid="pp-is-premium"]')?.textContent).toBe("true");
    seedUses("ask_mike", 5, AFTER_DEADLINE);
    click(host.querySelector('[data-testid="gate-ask"]'));
    await flush(120);
    expect(host.querySelector('[data-testid="gate-result"]')?.textContent).toBe("true:premium");
    expect(env.superwall.register).not.toHaveBeenCalled();
  });

  it("forwards whitelisted native superwallEvents to PostHog with the superwall_ prefix, stripped of disallowed properties", async () => {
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
        product_id: "p1",
        calories: 500,
        email: "member@example.com",
        food_name: "banana",
      },
    });
    listener!({ name: "transaction_complete", params: { product_id: "p1" } });
    listener!({ name: "free_trial_start", params: { is_free_trial: true } });
    listener!({ name: "restore_complete", params: { restore_status: "restored" } });
    // Not on the whitelist -> ignored entirely.
    listener!({ name: "user_churned", params: { placement: "ask_mike" } });

    expect(events.map((e) => e.event)).toEqual([
      "superwall_paywall_open",
      "superwall_transaction_complete",
      "superwall_free_trial_start",
      "superwall_restore_complete",
    ]);
    const openProps = events[0].properties;
    expect(openProps.placement).toBe("ask_mike");
    expect(openProps.product_id).toBe("p1");
    expect("calories" in openProps).toBe(false);
    expect("email" in openProps).toBe(false);
    expect("food_name" in openProps).toBe(false);
    stop();
    unsub();
  });
});

// =================================================================
// 9a. MikeChatPage UI integration
// =================================================================

describe("MikeChatPage — ask_mike gating", () => {
  it("web, after deadline, 5 used replies: asking a question never calls askMike and shows the web fallback message", async () => {
    seedUses("ask_mike", 5, AFTER_DEADLINE);
    const host = mount(chatProviders(<MikeChatPage />));
    await flush();
    await send(host, "What should I eat for dinner?", 450);
    expect(askMikeMock).not.toHaveBeenCalled();
    const mike = host.querySelector('[data-testid="mc-mike-message"]');
    expect(mike).not.toBeNull();
    expect(mike!.textContent).toContain("Unlimited Ask Mike is part of Premium in the iOS app.");
    expect(loadState().state.diary).toHaveLength(0);
  });

  it("logging a food by text (\"100g banana\") stays free and unlimited past the allowance", async () => {
    seedUses("ask_mike", 5, AFTER_DEADLINE);
    const host = mount(chatProviders(<MikeChatPage />));
    await flush();
    await send(host, "I had 100g banana for breakfast", 350);
    expect(askMikeMock).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="mc-receipt"]')).not.toBeNull();
    expect(loadState().state.diary.length).toBeGreaterThanOrEqual(1);
    // Food logging never touches the ask_mike allowance.
    expect(getDailyFeatureUsage("ask_mike", { now: AFTER_DEADLINE })).toBe(5);
  });

  it("native, register(\"ask_mike\") -> paywall_declined: askMike is NOT called", async () => {
    const env = installNativeEnv({ registerResult: { result: "paywall_declined" } });
    seedUses("ask_mike", 5, AFTER_DEADLINE);
    const host = mount(chatProviders(<MikeChatPage />));
    await flush();
    await send(host, "What should I eat for dinner?", 350);
    expect(askMikeMock).not.toHaveBeenCalled();
    expect(env.superwall.register).toHaveBeenCalledTimes(1);
    expect(env.superwall.register).toHaveBeenCalledWith({ placement: "ask_mike", params: { feature: "ask_mike", daily_limit: 5 } });
    // Declined: no reply content at all, and the allowance is untouched.
    expect(host.querySelector('[data-testid="mc-mike-message"]')).toBeNull();
    expect(getDailyFeatureUsage("ask_mike", { now: AFTER_DEADLINE })).toBe(5);
  });

  it("native, register(\"ask_mike\") -> unlocked: askMike IS called and usage increments only on success", async () => {
    const env = installNativeEnv({ registerResult: { result: "unlocked" } });
    askMikeMock.mockResolvedValue(reply("Try Greek yogurt with berries."));
    seedUses("ask_mike", 5, AFTER_DEADLINE);
    const host = mount(chatProviders(<MikeChatPage />));
    await flush();
    await send(host, "What should I eat for dinner?", 650);
    expect(env.superwall.register).toHaveBeenCalledWith({ placement: "ask_mike", params: { feature: "ask_mike", daily_limit: 5 } });
    expect(askMikeMock).toHaveBeenCalledTimes(1);
    const mike = host.querySelector('[data-testid="mc-mike-message"]');
    expect(mike!.textContent).toContain("Try Greek yogurt with berries.");
    expect(getDailyFeatureUsage("ask_mike", { now: AFTER_DEADLINE })).toBe(6);
  });

  it("when askMike throws after an unlock, usage does NOT increment", async () => {
    installNativeEnv({ registerResult: { result: "unlocked" } });
    askMikeMock.mockRejectedValue(new Error("boom"));
    seedUses("ask_mike", 5, AFTER_DEADLINE);
    const host = mount(chatProviders(<MikeChatPage />));
    await flush();
    await send(host, "What should I eat for dinner?", 400);
    expect(askMikeMock).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="mc-mike-message"]')?.textContent).toContain(
      "I couldn't finish that reply. Try again.",
    );
    expect(getDailyFeatureUsage("ask_mike", { now: AFTER_DEADLINE })).toBe(5);
  });
});

// =================================================================
// 9b. FoodPhotoEstimator UI integration
// =================================================================

describe("FoodPhotoEstimator — ai_food_scan gating", () => {
  function mountEstimator(onClose = vi.fn()): HTMLDivElement {
    return mount(
      <PremiumProvider nowOverride={AFTER_DEADLINE}>
        <FoodPhotoEstimator
          open={true}
          startWith="camera"
          mealLabel="Breakfast"
          foods={[]}
          onClose={onClose}
          onApplyEstimate={() => {}}
        />
      </PremiumProvider>,
    );
  }

  it("native, after deadline, 3 used scans: opening the camera registers the ai_food_scan placement; declined means no capture", async () => {
    const env = installNativeEnv({
      withVision: true,
      registerResult: { result: "paywall_declined" },
    });
    seedUses("ai_food_scan", 3, AFTER_DEADLINE);
    mountEstimator();
    await flush();
    await flush(150);
    expect(env.superwall.register).toHaveBeenCalledTimes(1);
    expect(env.superwall.register).toHaveBeenCalledWith({ placement: "ai_food_scan", params: { feature: "ai_food_scan", daily_limit: 3 } });
    expect(env.vision.captureAndEstimate).not.toHaveBeenCalled();
  });

  it("unlocked scan runs captureAndEstimate and counts ONLY on status \"analyzed\"", async () => {
    const env = installNativeEnv({
      withVision: true,
      registerResult: { result: "unlocked" },
      captureResult: {
        status: "analyzed",
        source: "camera",
        model: "test-vision",
        labels: [],
        subjectAreaRatio: 0.3,
        suggestedAnchorId: "cupped-hand",
        suggestedFineTunePercent: 0,
        segmentationMethod: "default_frame",
      },
    });
    seedUses("ai_food_scan", 3, AFTER_DEADLINE);
    mountEstimator();
    await flush();
    await flush(250);
    expect(env.superwall.register).toHaveBeenCalledWith({ placement: "ai_food_scan", params: { feature: "ai_food_scan", daily_limit: 3 } });
    expect(env.vision.captureAndEstimate).toHaveBeenCalledWith({ source: "camera" });
    expect(getDailyFeatureUsage("ai_food_scan", { now: AFTER_DEADLINE })).toBe(4);
  });

  it("unlocked scans on \"error\" or \"cancelled\" capture results never count", async () => {
    for (const badStatus of ["error", "cancelled"] as const) {
      window.localStorage.clear();
      clearDailyFeatureUsage();
      installNativeEnv({
        withVision: true,
        registerResult: { result: "unlocked" },
        captureResult: badStatus === "error" ? { status: "error", message: "unreadable" } : { status: "cancelled" },
      });
      seedUses("ai_food_scan", 3, AFTER_DEADLINE);
      mountEstimator();
      await flush();
      await flush(250);
      expect(getDailyFeatureUsage("ai_food_scan", { now: AFTER_DEADLINE })).toBe(3);
    }
  });

  it("web past allowance shows the exact web fallback message", async () => {
    removeNativeWindow();
    seedUses("ai_food_scan", 3, AFTER_DEADLINE);
    const openFile = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    const host = mountEstimator();
    expect(openFile).toHaveBeenCalledOnce();
    openFile.mockRestore();
    const input = host.querySelector<HTMLInputElement>('[data-testid="estimator-photo-input"]')!;
    expect(input.getAttribute("capture")).toBe("environment");
    expect(document.querySelector('[data-testid="food-photo-estimator"]')).toBeNull();
    Object.defineProperty(input, "files", { value: [new File(["photo"], "meal.png", { type: "image/png" })] });
    act(() => input.dispatchEvent(new Event("change", { bubbles: true })));
    await flush(150);
    const notice = document.body.querySelector('[data-testid="estimator-status-notice"]');
    expect(notice).not.toBeNull();
    expect(notice!.textContent).toContain("Unlimited AI food scanning is part of Premium in the iOS app.");
  });

  it("lets the person pick food manually after a capture error without opening a paywall", async () => {
    const env = installNativeEnv({
      withVision: true,
      captureResult: { status: "error", message: "unreadable" },
    });
    mountEstimator();
    await flush();
    seedUses("ai_food_scan", 3, AFTER_DEADLINE);
    click(document.body.querySelector('[data-testid="estimator-manual-toggle"]'));
    await flush();
    expect(document.body.querySelector('[data-testid="estimator-food-search"]')).not.toBeNull();
    expect(env.superwall.register).not.toHaveBeenCalled();
  });

  it("closes on native camera cancellation without opening a sheet", async () => {
    const env = installNativeEnv({
      withVision: true,
      captureResult: { status: "cancelled" },
    });
    const onClose = vi.fn();
    mountEstimator(onClose);
    await flush();
    expect(env.vision.captureAndEstimate).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-testid="food-photo-estimator"]')).toBeNull();
  });

  it("closes when the browser file chooser is cancelled", () => {
    removeNativeWindow();
    const onClose = vi.fn();
    const host = mountEstimator(onClose);
    const input = host.querySelector('[data-testid="estimator-photo-input"]')!;
    act(() => input.dispatchEvent(new Event("cancel", { bubbles: true })));
    expect(onClose).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-testid="food-photo-estimator"]')).toBeNull();
  });
});

// =================================================================
// 9c. PreferencesScreen UI integration
// =================================================================

describe("PreferencesScreen — restore purchases", () => {
  function mountPreferences(): HTMLDivElement {
    return mount(
      <AuthProvider>
        <AppStateProvider>
          <PremiumProvider nowOverride={AFTER_DEADLINE}>
            <PreferencesScreen />
            <ToastProbe />
            <PremiumStateProbe />
          </PremiumProvider>
        </AppStateProvider>
      </AuthProvider>,
    );
  }

  it("renders the Restore purchases row", () => {
    const host = mountPreferences();
    const row = host.querySelector('[data-testid="restore-purchases-row"]');
    expect(row).not.toBeNull();
    expect(row!.textContent).toContain("Restore purchases");
  });

  it("native with an active subscription: tapping restore calls restorePurchases, toasts \"Purchases restored\" and updates subscription state", async () => {
    const env = installNativeEnv({
      restoreResult: { status: "restored", active: true, entitlements: ["premium"] },
    });
    const host = mountPreferences();
    await flush(120);
    expect(host.querySelector('[data-testid="pp-has-sub"]')?.textContent).toBe("false");
    click(host.querySelector('[data-testid="restore-purchases-row"]'));
    await flush(150);
    expect(env.superwall.restorePurchases).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="toast-probe"]')?.textContent).toBe("Purchases restored");
    expect(host.querySelector('[data-testid="pp-has-sub"]')?.textContent).toBe("true");
    expect(host.querySelector('[data-testid="pp-is-premium"]')?.textContent).toBe("true");
  });

  it("native with no active purchases: restore toasts \"No active purchases found\"", async () => {
    installNativeEnv({ restoreResult: { status: "restored", active: false, entitlements: [] } });
    const host = mountPreferences();
    await flush(120);
    click(host.querySelector('[data-testid="restore-purchases-row"]'));
    await flush(150);
    expect(host.querySelector('[data-testid="toast-probe"]')?.textContent).toBe("No active purchases found");
    expect(host.querySelector('[data-testid="pp-is-premium"]')?.textContent).toBe("false");
  });

  it("web: restore shows the iOS-only message", async () => {
    removeNativeWindow();
    const host = mountPreferences();
    await flush(120);
    click(host.querySelector('[data-testid="restore-purchases-row"]'));
    await flush(150);
    expect(host.querySelector('[data-testid="toast-probe"]')?.textContent).toBe(
      "Restore purchases is available in the iOS app",
    );
  });
});
