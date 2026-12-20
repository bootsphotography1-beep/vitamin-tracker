import { act, createElement, StrictMode, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppStateProvider, initialAppState, type AppState } from "../src/state/AppStateContext";
import { AuthProvider, useAuth } from "../src/state/AuthContext";
import { AUTH_SESSION_KEY, writeStoredSession } from "../src/lib/supabaseAuth";
import { setBuddyPrefs } from "../src/state/buddyStore";
import { V7Intro } from "../src/components/v7/V7Intro";
import { FirstMealFlow } from "../src/components/firstmeal/FirstMealFlow";
import { NutritionSetup } from "../src/components/nutrition-setup/NutritionSetup";
import { GetStartedCard } from "../src/components/GetStartedCard";
import { HelpFaqScreen } from "../src/components/HelpFaqScreen";
import {
  resetScreenTrackingForTests,
  setBaseScreen,
  startScreenTracking,
} from "../src/lib/screenTracking";
import { screenNameFor, tabNameFor, useOverlayScreen, useScreenAnalytics } from "../src/lib/useScreenAnalytics";
import { logInRevenueCat, logOutRevenueCat, resetRevenueCatForTests } from "../src/lib/revenueCat";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const POSTHOG_KEY = "phc_identity_test_key_1234";

const ph = vi.hoisted(() => {
  let distinctId = "";
  let resetCounter = 0;
  const calls: Array<[string, ...unknown[]]> = [];
  return {
    calls,
    resetCounter: () => {
      resetCounter = 0;
      distinctId = "";
    },
    mock: {
      init: (token: string, config?: Record<string, unknown>) => {
        calls.push(["init", token, config]);
        const bootstrap = config?.bootstrap as { distinctID?: string } | undefined;
        if (bootstrap?.distinctID) distinctId = bootstrap.distinctID;
      },
      capture: (event: string, properties?: Record<string, unknown>) => {
        calls.push(["capture", event, properties, distinctId]);
      },
      identify: (userId: string, traits?: Record<string, unknown>) => {
        calls.push(["identify", userId, traits, distinctId]);
        distinctId = userId;
      },
      register: (props: Record<string, unknown>) => {
        calls.push(["register", props]);
      },
      reset: () => {
        resetCounter += 1;
        distinctId = `post-reset-anon-${resetCounter}`;
        calls.push(["reset", distinctId]);
      },
      get_distinct_id: () => distinctId,
    },
  };
});

vi.mock("posthog-js", () => ({
  default: ph.mock,
}));

const analytics = await import("../src/lib/analytics");

const frames: FrameRequestCallback[] = [];
const idles: Array<() => void> = [];

function flushPostHogLoad() {
  for (let i = 0; i < 2; i += 1) {
    for (const cb of frames.splice(0)) cb(performance.now());
  }
  for (const cb of idles.splice(0)) cb();
}

function setWebdriver(value: boolean) {
  Object.defineProperty(navigator, "webdriver", { value, configurable: true });
}

function setVisibility(state: "hidden" | "visible") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

function mount(node: ReactNode): { host: HTMLElement; root: Root; unmount: () => void } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  return {
    host,
    root,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

function configurePostHog() {
  vi.stubEnv("VITE_POSTHOG_KEY", POSTHOG_KEY);
  vi.stubEnv("VITE_POSTHOG_HOST", "https://us.i.posthog.com");
}

beforeEach(() => {
  setWebdriver(false);
  localStorage.clear();
  analytics.resetAnalyticsForTests();
  resetRevenueCatForTests();
  resetScreenTrackingForTests();
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  ph.calls.length = 0;
  ph.resetCounter();
  frames.length = 0;
  idles.length = 0;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal("requestIdleCallback", (cb: () => void) => idles.push(cb));
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
});

afterEach(() => {
  setWebdriver(true);
  analytics.resetAnalyticsForTests();
  resetRevenueCatForTests();
  resetScreenTrackingForTests();
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  localStorage.clear();
  document.body.innerHTML = "";
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("PostHog identity and distinct_id persistence", () => {
  it("persists one anonymous distinct_id across launches and never creates a new one on restart", async () => {
    configurePostHog();

    // Launch 1
    analytics.initAnalytics();
    analytics.trackEvent("app_opened", { cold_start: true, open_count: 1 });
    flushPostHogLoad();
    await vi.waitFor(() => expect(ph.calls.some((c) => c[0] === "capture")).toBe(true));

    const firstInit = ph.calls.find((c) => c[0] === "init")!;
    const firstConfig = firstInit[2] as { bootstrap?: { distinctID?: string; isIdentifiedID?: boolean } };
    const anonId = firstConfig.bootstrap?.distinctID;
    expect(anonId).toBeTruthy();
    expect(firstConfig.bootstrap?.isIdentifiedID).toBe(false);
    expect(localStorage.getItem(analytics.ANALYTICS_ANON_ID_KEY)).toBe(anonId);

    // Simulate Launch 2 (fresh in-memory runtime, localStorage intact)
    ph.calls.length = 0;
    analytics.resetAnalyticsRuntimeForTests();
    analytics.initAnalytics();
    analytics.trackEvent("app_opened", { cold_start: true, open_count: 2 });
    flushPostHogLoad();
    await vi.waitFor(() => expect(ph.calls.some((c) => c[0] === "capture")).toBe(true));

    const secondInit = ph.calls.find((c) => c[0] === "init")!;
    const secondConfig = secondInit[2] as { bootstrap?: { distinctID?: string; isIdentifiedID?: boolean } };
    expect(secondConfig.bootstrap?.distinctID).toBe(anonId);
    expect(secondConfig.bootstrap?.isIdentifiedID).toBe(false);
    expect(analytics.getAnalyticsDistinctId()).toBe(anonId);
  });

  it("adopts an existing PostHog localStorage distinct_id on upgrade without splitting the user", async () => {
    configurePostHog();
    localStorage.setItem(
      `ph_${POSTHOG_KEY}_posthog`,
      JSON.stringify({ distinct_id: "legacy-anon-abc123", $device_id: "legacy-anon-abc123", $user_state: "anonymous" }),
    );

    analytics.initAnalytics();
    flushPostHogLoad();
    await vi.waitFor(() => expect(ph.calls.some((c) => c[0] === "init")).toBe(true));

    const initConfig = ph.calls[0][2] as { bootstrap?: { distinctID?: string; isIdentifiedID?: boolean } };
    expect(initConfig.bootstrap).toEqual({ distinctID: "legacy-anon-abc123", isIdentifiedID: false });
    expect(localStorage.getItem(analytics.ANALYTICS_ANON_ID_KEY)).toBe("legacy-anon-abc123");
  });

  it("persists anonymous ID to iOS Keychain bridge and restores it after a reinstall (cleared localStorage)", async () => {
    configurePostHog();
    const keychainWrites: string[] = [];
    vi.stubGlobal("webkit", {
      messageHandlers: {
        mikeAnalyticsId: {
          postMessage: (msg: { id?: string }) => {
            if (typeof msg?.id === "string") keychainWrites.push(msg.id);
          },
        },
      },
    });

    // Install 1
    analytics.initAnalytics();
    flushPostHogLoad();
    await vi.waitFor(() => expect(ph.calls.some((c) => c[0] === "init")).toBe(true));
    expect(keychainWrites).toHaveLength(1);
    const installId = keychainWrites[0];

    // Simulate iOS reinstall: localStorage wiped, SceneDelegate injects Keychain ID
    localStorage.clear();
    analytics.resetAnalyticsRuntimeForTests();
    ph.calls.length = 0;
    (window as Window & { __mikeAnalyticsInstallId?: string }).__mikeAnalyticsInstallId = installId;

    analytics.initAnalytics();
    flushPostHogLoad();
    await vi.waitFor(() => expect(ph.calls.some((c) => c[0] === "init")).toBe(true));

    const reinstallConfig = ph.calls[0][2] as { bootstrap?: { distinctID?: string; isIdentifiedID?: boolean } };
    expect(reinstallConfig.bootstrap).toEqual({ distinctID: installId, isIdentifiedID: false });
    expect(localStorage.getItem(analytics.ANALYTICS_ANON_ID_KEY)).toBe(installId);
  });

  it("identifies once on sign-in, deduplicates repeat calls and relaunches, and resets only on explicit reset", async () => {
    configurePostHog();

    // Launch 1: anonymous browsing -> sign in
    analytics.initAnalytics();
    analytics.trackEvent("onboarding_started");
    flushPostHogLoad();
    await vi.waitFor(() => expect(ph.calls.some((c) => c[0] === "capture")).toBe(true));

    const anonId = (ph.calls[0][2] as { bootstrap?: { distinctID?: string } }).bootstrap!.distinctID!;
    analytics.identifyUser("user-42", { auth_provider: "supabase" });
    // Duplicate calls (e.g. token refresh / re-render) must be ignored.
    analytics.identifyUser("user-42", { auth_provider: "supabase" });
    analytics.identifyUser("user-42", { auth_provider: "supabase" });
    analytics.trackEvent("onboarding_completed");

    const identifyCalls = ph.calls.filter((c) => c[0] === "identify");
    expect(identifyCalls).toHaveLength(1);
    expect(identifyCalls[0]).toEqual(["identify", "user-42", { auth_provider: "supabase" }, anonId]);
    expect(analytics.getAnalyticsDistinctId()).toBe("user-42");

    // Launch 2: already signed in -> bootstraps directly as user-42, zero extra $identify
    ph.calls.length = 0;
    analytics.resetAnalyticsRuntimeForTests();
    analytics.initAnalytics();
    analytics.trackEvent("app_opened", { cold_start: true, open_count: 2 });
    analytics.identifyUser("user-42", { auth_provider: "supabase" });
    flushPostHogLoad();
    await vi.waitFor(() => expect(ph.calls.some((c) => c[0] === "capture")).toBe(true));

    const initConfig = ph.calls[0][2] as { bootstrap?: { distinctID?: string; isIdentifiedID?: boolean } };
    expect(initConfig.bootstrap).toEqual({ distinctID: "user-42", isIdentifiedID: true });
    expect(ph.calls.filter((c) => c[0] === "identify")).toHaveLength(0);
    expect(ph.calls.find((c) => c[0] === "capture")![3]).toBe("user-42");

    // Real sign-out -> resets PostHog and persists the fresh anonymous ID
    analytics.resetAnalytics();
    expect(ph.calls.filter((c) => c[0] === "reset")).toHaveLength(1);
    expect(localStorage.getItem(analytics.ANALYTICS_IDENTIFIED_ID_KEY)).toBeNull();
    expect(analytics.getAnalyticsDistinctId()).toBe("post-reset-anon-1");
    expect(localStorage.getItem(analytics.ANALYTICS_ANON_ID_KEY)).toBe("post-reset-anon-1");
  });

  it("AuthProvider identifies once in StrictMode, keeps identity on session expiry, and resets only on real sign-out", async () => {
    configurePostHog();
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "anon-test-key");

    writeStoredSession({
      accessToken: "local-acct-1",
      refreshToken: "local-refresh-acct-1",
      expiresAt: Date.now() + 3600_000,
      user: { id: "acct-1", email: "user@example.com" },
    });

    let authRef: ReturnType<typeof useAuth> | null = null;
    function Probe() {
      authRef = useAuth();
      return null;
    }

    const mounted = mount(createElement(StrictMode, null, createElement(AuthProvider, null, createElement(Probe))));
    try {
      flushPostHogLoad();
      await vi.waitFor(() => expect(ph.calls.some((c) => c[0] === "identify")).toBe(true));
      // StrictMode double-mount must still only identify once.
      expect(ph.calls.filter((c) => c[0] === "identify")).toHaveLength(1);
      expect(ph.calls.filter((c) => c[0] === "reset")).toHaveLength(0);

      // Real sign-out resets PostHog once.
      await act(async () => {
        await authRef!.signOut();
      });
      expect(ph.calls.filter((c) => c[0] === "reset")).toHaveLength(1);
      expect(localStorage.getItem(AUTH_SESSION_KEY)).toBeNull();

      // Calling signOut again as guest must NOT call reset a second time.
      await act(async () => {
        await authRef!.signOut();
      });
      expect(ph.calls.filter((c) => c[0] === "reset")).toHaveLength(1);
    } finally {
      mounted.unmount();
    }
  });

  it("AuthProvider does NOT call PostHog reset when a hosted session expires (401 refresh rejection)", async () => {
    configurePostHog();
    vi.stubEnv("VITE_SUPABASE_URL", "https://mike-unit-test.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_unit_test_1234567890");

    // Near-expiry hosted session triggers keepSessionFresh refresh -> 401 -> onSignedOut(SESSION_EXPIRED_MESSAGE)
    writeStoredSession({
      accessToken: "hosted-expired-jwt",
      refreshToken: "hosted-refresh-token",
      expiresAt: Date.now() + 1_000,
      user: { id: "user-hosted-99", email: "user@example.com" },
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: "invalid_grant" }),
    } as Response);

    let authRef: ReturnType<typeof useAuth> | null = null;
    function Probe() {
      authRef = useAuth();
      return null;
    }

    const mounted = mount(createElement(AuthProvider, null, createElement(Probe)));
    try {
      flushPostHogLoad();
      await vi.waitFor(() => expect(authRef?.status).toBe("guest"));
      expect(ph.calls.filter((c) => c[0] === "identify")).toHaveLength(1);
      // Session expiry must NEVER reset PostHog and mint a duplicate anonymous user.
      expect(ph.calls.filter((c) => c[0] === "reset")).toHaveLength(0);
    } finally {
      mounted.unmount();
    }
  });
});

describe("Foreground-only session time, tabs, and deduplicated screens", () => {
  it("emits app_foregrounded and app_backgrounded with duration excluding backgrounded time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 16, 10, 0, 0));

    const events: analytics.AnalyticsRecord[] = [];
    const off = analytics.onAnalyticsEvent((r) => events.push(r));
    try {
      startScreenTracking();
      // Calling startScreenTracking a second time is a no-op.
      startScreenTracking();
      setBaseScreen("today", { layout: "phone" });

      expect(events.filter((e) => e.event === "app_foregrounded")).toHaveLength(1);
      expect(events.filter((e) => e.event === "app_foregrounded")[0].properties).toMatchObject({
        cold_start: true,
        open_count: 1,
      });

      // Spend 40 seconds in foreground
      vi.advanceTimersByTime(40_000);

      // Both visibilitychange, pagehide, and native lifecycle firing together must only emit ONCE.
      setVisibility("hidden");
      window.dispatchEvent(new Event("pagehide"));
      window.dispatchEvent(new CustomEvent("mike:app-lifecycle", { detail: { state: "background" } }));

      const firstBg = events.filter((e) => e.event === "app_backgrounded");
      expect(firstBg).toHaveLength(1);
      expect(firstBg[0].properties).toMatchObject({
        last_screen: "today",
        layout: "phone",
        foreground_seconds: 40,
        duration_seconds: 40,
        screens_viewed: 1,
      });

      // Spend 15 minutes in background (must NOT count toward active duration)
      vi.advanceTimersByTime(15 * 60_000);

      // Native foreground + visibilitychange + pageshow must only emit ONCE.
      window.dispatchEvent(new CustomEvent("mike:app-lifecycle", { detail: { state: "foreground" } }));
      setVisibility("visible");
      window.dispatchEvent(new Event("pageshow"));

      const fgEvents = events.filter((e) => e.event === "app_foregrounded");
      expect(fgEvents).toHaveLength(2);
      expect(fgEvents[1].properties).toMatchObject({
        cold_start: false,
        open_count: 2,
        away_seconds: 900,
      });

      // Spend 25 seconds active in foreground, then background again
      vi.advanceTimersByTime(25_000);
      setVisibility("hidden");

      const bgEvents = events.filter((e) => e.event === "app_backgrounded");
      expect(bgEvents).toHaveLength(2);
      expect(bgEvents[1].properties).toMatchObject({
        foreground_seconds: 25,
        duration_seconds: 25,
      });
    } finally {
      off();
    }
  });

  it("does not accrue foreground time if launched while hidden", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 16, 10, 0, 0));
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });

    const events: analytics.AnalyticsRecord[] = [];
    const off = analytics.onAnalyticsEvent((r) => events.push(r));
    try {
      startScreenTracking();
      expect(events.filter((e) => e.event === "app_foregrounded")).toHaveLength(0);

      // Hidden for 5 minutes
      vi.advanceTimersByTime(5 * 60_000);
      setVisibility("visible");
      expect(events.filter((e) => e.event === "app_foregrounded")).toHaveLength(1);
      expect(events.filter((e) => e.event === "app_foregrounded")[0].properties).toMatchObject({
        cold_start: false,
        away_seconds: 300,
      });

      // Active for 12 seconds
      vi.advanceTimersByTime(12_000);
      setVisibility("hidden");
      expect(events.filter((e) => e.event === "app_backgrounded")[0].properties).toMatchObject({
        foreground_seconds: 12,
        duration_seconds: 12,
      });
    } finally {
      off();
    }
  });

  it("tracks stable tab_viewed events without duplicating on modal opens or StrictMode", () => {
    const events: analytics.AnalyticsRecord[] = [];
    const off = analytics.onAnalyticsEvent((r) => events.push(r));

    function ScreenProbe({
      appState,
      desktop = false,
      onboarding = false,
      intro = false,
    }: {
      appState: AppState;
      desktop?: boolean;
      onboarding?: boolean;
      intro?: boolean;
    }) {
      useScreenAnalytics(appState, { onboarding, intro, desktop });
      return null;
    }

    const base = initialAppState();
    const mounted = mount(createElement(StrictMode, null, createElement(ScreenProbe, { appState: base })));
    try {
      expect(tabNameFor("diary", false)).toBe("today");
      expect(tabNameFor("nutrients", false)).toBe("trends");
      expect(tabNameFor("recommendations", false)).toBe("train");
      expect(tabNameFor("recommendations", true)).toBe("mike");
      expect(tabNameFor("preferences", true)).toBe("settings");
      expect(screenNameFor(base, { onboarding: false, intro: true, desktop: false })).toBe("onboarding_intro");

      // StrictMode must only emit one tab_viewed and one $pageview for Today.
      expect(events.filter((e) => e.event === "tab_viewed")).toHaveLength(1);
      expect(events.filter((e) => e.event === "tab_viewed")[0].properties).toMatchObject({
        tab: "today",
        previous_tab: null,
        layout: "phone",
      });
      expect(events.filter((e) => e.event === "$pageview")).toHaveLength(1);

      // Opening food search on Today must NOT emit another tab_viewed.
      act(() => {
        mounted.root.render(
          createElement(StrictMode, null, createElement(ScreenProbe, { appState: { ...base, search: { ...base.search, open: true } } })),
        );
      });
      expect(events.filter((e) => e.event === "tab_viewed")).toHaveLength(1);

      // Switching to Trends then Train emits stable tab names.
      act(() => {
        mounted.root.render(createElement(StrictMode, null, createElement(ScreenProbe, { appState: { ...base, view: "nutrients" } })));
      });
      act(() => {
        mounted.root.render(createElement(StrictMode, null, createElement(ScreenProbe, { appState: { ...base, view: "recommendations" } })));
      });
      expect(events.filter((e) => e.event === "tab_viewed").map((e) => e.properties.tab)).toEqual(["today", "trends", "train"]);
      expect(events.filter((e) => e.event === "tab_viewed")[2].properties.previous_tab).toBe("trends");
    } finally {
      off();
      mounted.unmount();
    }
  });

  it("useOverlayScreen does not triple-fire $pageview under React StrictMode", async () => {
    const events: analytics.AnalyticsRecord[] = [];
    const off = analytics.onAnalyticsEvent((r) => events.push(r));
    setBaseScreen("charts", { layout: "phone" });
    events.length = 0;

    function OverlayProbe({ name }: { name: string | null }) {
      useOverlayScreen(name);
      return null;
    }

    const mounted = mount(createElement(StrictMode, null, createElement(OverlayProbe, { name: "charts_macros" })));
    try {
      await act(async () => {
        await Promise.resolve();
      });
      expect(events.filter((e) => e.event === "$pageview").map((e) => e.properties.screen)).toEqual(["charts_macros"]);

      // Closing overlay returns to base screen once.
      await act(async () => {
        mounted.root.render(createElement(StrictMode, null, createElement(OverlayProbe, { name: null })));
        await Promise.resolve();
      });
      expect(events.filter((e) => e.event === "$pageview").map((e) => e.properties.screen)).toEqual(["charts_macros", "charts"]);
    } finally {
      off();
      mounted.unmount();
    }
  });
});

describe("StrictMode deduplication and onboarding step events", () => {
  it("V7Intro emits buddy and intro_reminders step events once under StrictMode without leaking GLP-1 values", () => {
    act(() => setBuddyPrefs({ buddy: null, glp1: null, glp1Schedule: null, introDone: false }));
    const events: analytics.AnalyticsRecord[] = [];
    const off = analytics.onAnalyticsEvent((r) => events.push(r));

    const mounted = mount(createElement(StrictMode, null, createElement(V7Intro)));
    try {
      const viewed1 = events.filter((e) => e.event === "onboarding_step_viewed");
      expect(viewed1).toHaveLength(1);
      expect(viewed1[0].properties).toMatchObject({ step: "buddy", step_index: 1 });

      // Select Cap and tap Continue -> moves to second intro step
      const capBtn = Array.from(mounted.host.querySelectorAll('[role="radio"]')).find((el) =>
        el.textContent?.includes("Cap"),
      ) as HTMLElement;
      act(() => capBtn.click());
      const continueBtn = mounted.host.querySelector<HTMLButtonElement>("button.v7-primary")!;
      act(() => continueBtn.click());

      // Select Yes + Weekly on GLP-1 question, then finish
      const yesRadio = mounted.host.querySelectorAll<HTMLElement>('.v7-choice-list[aria-label="GLP-1 medications"] [role="radio"]')[0];
      act(() => yesRadio.click());
      const weeklyRadio = mounted.host.querySelectorAll<HTMLElement>('.v7-followup [role="radio"]')[0];
      act(() => weeklyRadio.click());
      act(() => mounted.host.querySelector<HTMLButtonElement>("button.v7-primary")!.click());

      expect(events.filter((e) => e.event === "onboarding_step_viewed").map((e) => e.properties.step)).toEqual([
        "buddy",
        "intro_reminders",
      ]);
      expect(events.filter((e) => e.event === "onboarding_step_completed").map((e) => e.properties.step)).toEqual([
        "buddy",
        "intro_reminders",
      ]);

      // Hard privacy guarantee: no GLP-1 mentions, answer values or buddy names anywhere in properties.
      for (const record of events) {
        expect(record.properties).not.toHaveProperty("glp1");
        expect(record.properties).not.toHaveProperty("glp1Schedule");
        expect(record.properties).not.toHaveProperty("buddy");
        const serialized = JSON.stringify(record.properties);
        expect(serialized).not.toMatch(/glp-?1/i);
        expect(serialized).not.toContain("weekly");
        expect(serialized).not.toContain("cap");
      }
    } finally {
      off();
      mounted.unmount();
    }
  });

  it("FirstMealFlow, NutritionSetup, GetStartedCard and HelpFaqScreen fire mount events once under StrictMode", () => {
    const events: analytics.AnalyticsRecord[] = [];
    const off = analytics.onAnalyticsEvent((r) => events.push(r));

    // 1. FirstMealFlow under StrictMode
    const flowMount = mount(
      createElement(
        StrictMode,
        null,
        createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(FirstMealFlow))),
      ),
    );
    expect(events.filter((e) => e.event === "onboarding_started")).toHaveLength(1);
    expect(events.filter((e) => e.event === "onboarding_step_viewed")).toHaveLength(1);
    expect(events.filter((e) => e.event === "onboarding_step_viewed")[0].properties.step).toBe("welcome");
    flowMount.unmount();

    // 2. NutritionSetup under StrictMode
    events.length = 0;
    const setupMount = mount(
      createElement(
        StrictMode,
        null,
        createElement(AppStateProvider, null, createElement(NutritionSetup, { onFinish: () => {} })),
      ),
    );
    expect(events.filter((e) => e.event === "onboarding_step_viewed")).toHaveLength(1);
    expect(events.filter((e) => e.event === "onboarding_step_viewed")[0].properties.step).toBe("about");
    setupMount.unmount();

    // 3. GetStartedCard under StrictMode
    events.length = 0;
    const gsMount = mount(
      createElement(StrictMode, null, createElement(AppStateProvider, null, createElement(GetStartedCard))),
    );
    expect(events.filter((e) => e.event === "get_started_viewed")).toHaveLength(1);
    gsMount.unmount();

    // 4. HelpFaqScreen under StrictMode
    events.length = 0;
    const helpMount = mount(
      createElement(StrictMode, null, createElement(AppStateProvider, null, createElement(HelpFaqScreen))),
    );
    expect(events.filter((e) => e.event === "help_faq_opened")).toHaveLength(1);
    helpMount.unmount();

    // 5. FirstMealFlow with initialWelcomeAction="get-started" skips transient "welcome" step view
    events.length = 0;
    const fastStartMount = mount(
      createElement(
        StrictMode,
        null,
        createElement(
          AuthProvider,
          null,
          createElement(AppStateProvider, null, createElement(FirstMealFlow, { initialWelcomeAction: "get-started" })),
        ),
      ),
    );
    const fastSteps = events
      .filter((e) => e.event === "onboarding_step_viewed")
      .map((e) => e.properties.step);
    expect(fastSteps).toEqual(["add_food"]);
    fastStartMount.unmount();

    off();
  });
});

describe("RevenueCat identity consistency with PostHog", () => {
  const SHARED_USER_UUID = "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24";

  function installNativeRevenueCat() {
    const customer = { configured: true, active: false, entitlements: [], managementAvailable: false };
    const plugin = {
      configure: vi.fn(async () => ({ configured: true })),
      logIn: vi.fn(async () => customer),
      logOut: vi.fn(async () => customer),
      getCustomerInfo: vi.fn(async () => customer),
      getOfferings: vi.fn(async () => ({ offeringId: "default", packages: [] })),
      purchasePackage: vi.fn(async () => ({ status: "cancelled" })),
      restorePurchases: vi.fn(async () => ({ status: "failed" })),
      presentCustomerCenter: vi.fn(async () => ({ presented: true })),
    };
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      getPlatform: () => "ios",
      isNativePlatform: () => true,
      Plugins: { MikeRevenueCat: plugin },
    };
    return plugin;
  }

  it("logs RevenueCat in once per user UUID, dedupes concurrent and repeat calls, never accepts an email or local id, and logs out cleanly", async () => {
    const rc = installNativeRevenueCat();

    // Concurrent calls for the same UUID (e.g. StrictMode) only invoke native logIn once.
    const [c1, c2] = await Promise.all([logInRevenueCat(SHARED_USER_UUID), logInRevenueCat(SHARED_USER_UUID)]);
    expect(c1?.configured).toBe(true);
    expect(c2?.configured).toBe(true);
    expect(rc.logIn).toHaveBeenCalledTimes(1);
    expect(rc.logIn).toHaveBeenCalledWith({ appUserId: SHARED_USER_UUID });

    // A repeat call for the same user reads the customer instead of re-identifying.
    await logInRevenueCat(SHARED_USER_UUID);
    expect(rc.logIn).toHaveBeenCalledTimes(1);

    // Emails and local account ids never reach RevenueCat.
    await expect(logInRevenueCat("member@example.com")).resolves.toBeNull();
    await expect(logInRevenueCat("acct-local-123")).resolves.toBeNull();
    expect(rc.logIn).toHaveBeenCalledTimes(1);
    for (const call of rc.logIn.mock.calls as unknown as Array<[{ appUserId: string }]>) {
      expect(call[0].appUserId).not.toContain("@");
    }

    // Log out returns to anonymous, so a later sign-in identifies again.
    await logOutRevenueCat();
    expect(rc.logOut).toHaveBeenCalledTimes(1);
    await logInRevenueCat(SHARED_USER_UUID);
    expect(rc.logIn).toHaveBeenCalledTimes(2);
  });

  it("AuthProvider sends the exact same user UUID to PostHog and RevenueCat once in StrictMode, and logs both out only on real sign-out", async () => {
    configurePostHog();
    const rc = installNativeRevenueCat();
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "anon-test-key");

    writeStoredSession({
      accessToken: "local-shared-session",
      refreshToken: "local-shared-refresh",
      expiresAt: Date.now() + 3600_000,
      user: { id: SHARED_USER_UUID, email: "member@example.com" },
    });

    let authRef: ReturnType<typeof useAuth> | null = null;
    function Probe() {
      authRef = useAuth();
      return null;
    }

    const mounted = mount(createElement(StrictMode, null, createElement(AuthProvider, null, createElement(Probe))));
    try {
      flushPostHogLoad();
      await vi.waitFor(() => expect(ph.calls.some((c) => c[0] === "identify")).toBe(true));
      await vi.waitFor(() => expect(rc.logIn).toHaveBeenCalled());

      // Exact same UUID sent once to both PostHog and RevenueCat under StrictMode.
      expect(ph.calls.filter((c) => c[0] === "identify")).toHaveLength(1);
      expect(ph.calls.find((c) => c[0] === "identify")![1]).toBe(SHARED_USER_UUID);
      expect(rc.logIn).toHaveBeenCalledTimes(1);
      expect(rc.logIn).toHaveBeenCalledWith({ appUserId: SHARED_USER_UUID });
      expect(analytics.getAnalyticsDistinctId()).toBe(SHARED_USER_UUID);
      // The email never reaches either SDK.
      expect(JSON.stringify(ph.calls)).not.toContain("member@example.com");
      expect(JSON.stringify(rc.logIn.mock.calls)).not.toContain("member@example.com");

      // Real sign-out logs both out once.
      await act(async () => {
        await authRef!.signOut();
      });
      expect(ph.calls.filter((c) => c[0] === "reset")).toHaveLength(1);
      expect(rc.logOut).toHaveBeenCalledTimes(1);

      // Guest sign-out does not log either SDK out again.
      await act(async () => {
        await authRef!.signOut();
      });
      expect(ph.calls.filter((c) => c[0] === "reset")).toHaveLength(1);
      expect(rc.logOut).toHaveBeenCalledTimes(1);
    } finally {
      mounted.unmount();
    }
  });

  it("AuthProvider does NOT log RevenueCat out when a hosted session expires (401 refresh rejection)", async () => {
    configurePostHog();
    const rc = installNativeRevenueCat();
    vi.stubEnv("VITE_SUPABASE_URL", "https://mike-unit-test.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_unit_test_1234567890");

    writeStoredSession({
      accessToken: "hosted-expired-jwt",
      refreshToken: "hosted-refresh-token",
      expiresAt: Date.now() + 1_000,
      user: { id: SHARED_USER_UUID, email: "member@example.com" },
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: "invalid_grant" }),
    } as Response);

    let authRef: ReturnType<typeof useAuth> | null = null;
    function Probe() {
      authRef = useAuth();
      return null;
    }

    const mounted = mount(createElement(AuthProvider, null, createElement(Probe)));
    try {
      flushPostHogLoad();
      await vi.waitFor(() => expect(authRef?.status).toBe("guest"));
      expect(rc.logIn.mock.calls.length).toBeLessThanOrEqual(1);
      expect(rc.logOut).not.toHaveBeenCalled();
      expect(ph.calls.filter((c) => c[0] === "reset")).toHaveLength(0);
    } finally {
      mounted.unmount();
    }
  });
});
