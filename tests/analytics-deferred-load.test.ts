import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resetScreenTrackingForTests, setBaseScreen, startScreenTracking } from "../src/lib/screenTracking";

/* posthog-js is a separate chunk that must only be requested after first paint.
 * Events captured before it loads queue in memory (bounded) and flush in order.
 * It is never requested when PostHog is unconfigured. */

const postHogKey = "phc_local_test_key";
const consentKey = `__ph_opt_in_out_${postHogKey}`;

const ph = vi.hoisted(() => ({
  calls: [] as Array<[string, ...unknown[]]>,
}));

vi.mock("posthog-js", () => {
  return {
    default: {
      init: (...args: unknown[]) => ph.calls.push(["init", ...args]),
      capture: (...args: unknown[]) => ph.calls.push(["capture", ...args]),
      identify: (...args: unknown[]) => ph.calls.push(["identify", ...args]),
      register: (...args: unknown[]) => ph.calls.push(["register", ...args]),
      reset: () => ph.calls.push(["reset"]),
    },
  };
});

const analytics = await import("../src/lib/analytics");

const frames: FrameRequestCallback[] = [];
const idles: Array<() => void> = [];

function paintTwoFrames() {
  for (let i = 0; i < 2; i += 1) {
    const batch = frames.splice(0);
    for (const cb of batch) cb(performance.now());
  }
}

function runIdle() {
  for (const cb of idles.splice(0)) cb();
}

function setWebdriver(value: boolean) {
  Object.defineProperty(navigator, "webdriver", { value, configurable: true });
}

beforeEach(() => {
  // happy-dom reports webdriver=true, which makes analytics a no-op by design.
  setWebdriver(false);
  analytics.resetAnalyticsForTests();
  ph.calls.length = 0;
  frames.length = 0;
  idles.length = 0;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal("requestIdleCallback", (cb: () => void) => idles.push(cb));
});

afterEach(() => {
  resetScreenTrackingForTests();
  localStorage.removeItem("mike:pending-visits:v1");
  setWebdriver(true);
  localStorage.removeItem(consentKey);
  document.cookie = `${consentKey}=; Max-Age=0`;
  analytics.resetAnalyticsForTests();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function configure() {
  vi.stubEnv("VITE_POSTHOG_KEY", postHogKey);
  vi.stubEnv("VITE_POSTHOG_HOST", "");
}

/** posthog-js is considered loaded once its (mocked) init has run. */
function inits() {
  return ph.calls.filter((c) => c[0] === "init").length;
}

function captured() {
  return ph.calls.filter((c) => c[0] === "capture").map((c) => c[1]);
}

describe("deferred PostHog load", () => {
  it("sets traits after a persisted identify, including a downgrade, without aliasing again", async () => {
    configure();
    const auth = { auth_provider: "supabase" };
    analytics.identifyUser("user-1", auth);
    analytics.resetAnalyticsRuntimeForTests();
    analytics.identifyUser("user-1", auth);
    analytics.updateAnalyticsPersonProperties({ is_premium: true }, "user-1");
    analytics.updateAnalyticsPersonProperties({ is_premium: false }, "user-2");
    analytics.updateAnalyticsPersonProperties({ is_premium: false }, "user-1");
    analytics.resetAnalytics();
    analytics.updateAnalyticsPersonProperties({ is_premium: true });
    paintTwoFrames();
    runIdle();
    await vi.dynamicImportSettled();
    expect(ph.calls.map(c => c[0])).toEqual(["init", "register", "capture", "capture", "reset"]);
    expect(captured()).toEqual(["$set", "$set"]);
    expect(ph.calls.slice(2, 4).map(c => (c[2] as Record<string, unknown>).$set))
      .toEqual([{ is_premium: true }, { is_premium: false }]);
  });

  it("recovers a killed iOS visit once with the original screen, build, day and foreground time", async () => {
    configure();
    vi.useFakeTimers();
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios" });
    vi.stubGlobal("__mikeRelease", { build: "216", version: "1.0" });
    const start = Date.now();
    startScreenTracking();
    paintTwoFrames();
    runIdle();
    await vi.dynamicImportSettled();
    setBaseScreen("today");
    vi.advanceTimersByTime(3_000);
    setBaseScreen("charts");
    vi.advanceTimersByTime(4_000);
    resetScreenTrackingForTests();
    analytics.resetAnalyticsRuntimeForTests();
    ph.calls.length = 0;
    vi.setSystemTime(start + 86_400_000);
    vi.stubGlobal("__mikeRelease", { build: "217", version: "1.1" });
    startScreenTracking();
    paintTwoFrames();
    runIdle();
    await vi.dynamicImportSettled();
    expect(ph.calls[1]).toEqual(["register", { $app_build: "217", app_version: "1.1" }]);
    expect(ph.calls.find(c => c[1] === "screen_exited")?.[2]).toMatchObject({ screen: "charts", seconds: 2, recovered: true });
    const recovered = ph.calls.filter(c => c[1] === "app_backgrounded");
    expect(recovered).toHaveLength(1);
    expect(recovered[0][2]).toMatchObject({
      $app_build: "216", app_version: "1.0", recovered: true, foreground_seconds: 5, screens_viewed: 2,
    });
    expect(recovered[0][3]).toMatchObject({ timestamp: new Date(start + 5_000) });
    expect(ph.calls.find(c => c[1] === "app_foregrounded")?.[2]).toMatchObject({ $app_build: "217" });
    const lifecycle: string[] = [];
    expect(inits()).toBe(1);
    analytics.onAnalyticsEvent(record => lifecycle.push(record.event));
    window.dispatchEvent(new CustomEvent("mike:app-lifecycle", { detail: { state: "background" } }));
    expect(lifecycle).toEqual(["app_backgrounded"]);
    window.dispatchEvent(new Event("pagehide"));
    expect(ph.calls.filter(c => c[1] === "app_backgrounded")).toHaveLength(2);
    expect(localStorage.getItem("mike:pending-visits:v1")).toBeNull();
    const swift = readFileSync("native/ios/App/App/SceneDelegate.swift", "utf8");
    expect(swift).toMatch(/func sceneDidEnterBackground[^}]*publishAppLifecycle\(state: "background"\)/);
    expect(swift).toMatch(/func sceneWillEnterForeground[^}]*publishAppLifecycle\(state: "foreground"\)/);
    expect(swift).toContain("window.dispatchEvent(new CustomEvent('mike:app-lifecycle'");
  });

  it("keeps an early background until PostHog accepts it and never counts the wait", async () => {
    configure();
    vi.useFakeTimers();
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios" });
    startScreenTracking();
    vi.advanceTimersByTime(1200);
    window.dispatchEvent(new Event("pagehide"));
    expect(localStorage.getItem("mike:pending-visits:v1")).toBeTruthy();
    resetScreenTrackingForTests();
    analytics.resetAnalyticsRuntimeForTests();
    vi.setSystemTime(Date.now() + 90_000);
    startScreenTracking();
    paintTwoFrames();
    runIdle();
    await vi.dynamicImportSettled();
    expect(ph.calls.find(c => c[1] === "app_backgrounded")?.[2]).toMatchObject({
      recovered: true, foreground_seconds: 1.2,
    });
    window.dispatchEvent(new Event("pagehide"));
    expect(localStorage.getItem("mike:pending-visits:v1")).toBeNull();
  });

  it.each(["opt-out", "account switch"])("discards interrupted visits after %s", (reason) => {
    configure();
    vi.useFakeTimers();
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios" });
    analytics.identifyUser("user-1");
    startScreenTracking();
    vi.advanceTimersByTime(6_000);
    resetScreenTrackingForTests();
    analytics.resetAnalyticsRuntimeForTests();
    if (reason === "opt-out") localStorage.setItem(consentKey, "0");
    else analytics.identifyUser("user-2");
    const seen: string[] = [];
    analytics.onAnalyticsEvent(r => seen.push(r.event));
    startScreenTracking();
    expect(seen).not.toContain("app_backgrounded");
    if (reason === "opt-out") expect(localStorage.getItem("mike:pending-visits:v1")).toBeNull();
  });

  it("does not request posthog-js before first paint, then loads and flushes in order", async () => {
    configure();
    analytics.initAnalytics();
    analytics.trackEvent("app_opened");
    analytics.trackEvent("help_faq_opened");
    analytics.identifyUser("user-1");
    analytics.trackEvent("onboarding_started");

    // Nothing has painted yet: no import, nothing sent, everything queued.
    expect(inits()).toBe(0);
    expect(ph.calls).toEqual([]);

    paintTwoFrames();
    expect(inits()).toBe(0); // still waiting for the idle slot
    runIdle();

    await vi.waitFor(() => expect(captured()).toHaveLength(3));
    expect(inits()).toBe(1);
    expect(ph.calls.map((c) => c[0])).toEqual(["init", "register", "capture", "capture", "identify", "capture"]);
    expect(captured()).toEqual(["app_opened", "help_faq_opened", "onboarding_started"]);
    expect(ph.calls[4]).toEqual(["identify", "user-1", undefined]);
  });

  it("captures synchronously once loaded", async () => {
    configure();
    analytics.initAnalytics();
    paintTwoFrames();
    runIdle();
    await vi.waitFor(() => expect(ph.calls.some((c) => c[0] === "init")).toBe(true));
    await Promise.resolve();
    analytics.trackEvent("app_backgrounded");
    expect(captured()).toEqual(["app_backgrounded"]);
  });

  it("schedules the load only once however many calls arrive", async () => {
    configure();
    analytics.initAnalytics();
    analytics.initAnalytics();
    analytics.trackEvent("app_opened");
    analytics.trackEvent("app_opened");
    expect(frames).toHaveLength(1);
    paintTwoFrames();
    runIdle();
    await vi.waitFor(() => expect(captured()).toHaveLength(2));
    expect(inits()).toBe(1);
    expect(ph.calls.filter((c) => c[0] === "init")).toHaveLength(1);
  });

  it("falls back to a timer when requestIdleCallback is missing", async () => {
    configure();
    vi.useFakeTimers();
    vi.stubGlobal("requestIdleCallback", undefined);
    analytics.initAnalytics();
    analytics.trackEvent("app_opened");
    paintTwoFrames();
    await vi.advanceTimersByTimeAsync(5);
    vi.useRealTimers();
    await vi.waitFor(() => expect(captured()).toEqual(["app_opened"]));
  });

  it("loads even if animation frames never fire (hidden webview)", async () => {
    configure();
    vi.useFakeTimers();
    analytics.initAnalytics();
    analytics.trackEvent("app_opened");
    await vi.advanceTimersByTimeAsync(5000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(captured()).toEqual(["app_opened"]));
  });

  it("bounds the pre-load queue and drops the oldest operations", async () => {
    configure();
    const total = analytics.MAX_PENDING_ANALYTICS_OPS + 25;
    for (let i = 0; i < total; i += 1) analytics.trackEvent("app_opened", { open_count: i });
    paintTwoFrames();
    runIdle();
    await vi.waitFor(() => expect(captured().length).toBeGreaterThan(0));
    const sent = ph.calls.filter((c) => c[0] === "capture");
    expect(sent).toHaveLength(analytics.MAX_PENDING_ANALYTICS_OPS);
    const seqs = sent.map((c) => (c[2] as { open_count: number }).open_count);
    expect(seqs[0]).toBe(25);
    expect(seqs[seqs.length - 1]).toBe(total - 1);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });

  it("bounds identify operations too", async () => {
    configure();
    for (let i = 0; i < analytics.MAX_PENDING_ANALYTICS_OPS + 10; i += 1) analytics.identifyUser(`u${i}`);
    paintTwoFrames();
    runIdle();
    await vi.waitFor(() => expect(ph.calls.some((c) => c[0] === "identify")).toBe(true));
    expect(ph.calls.filter((c) => c[0] === "identify")).toHaveLength(analytics.MAX_PENDING_ANALYTICS_OPS);
  });

  it("queues register and reset in order with captures", async () => {
    configure();
    analytics.registerSuperProperties({ paywall_variant: "claim" });
    analytics.trackEvent("app_opened");
    analytics.resetAnalytics();
    paintTwoFrames();
    runIdle();
    await vi.waitFor(() => expect(ph.calls.some((c) => c[0] === "reset")).toBe(true));
    expect(ph.calls.map((c) => c[0])).toEqual(["init", "register", "register", "capture", "reset"]);
  });

  it("never loads or schedules posthog-js with no key", async () => {
    vi.stubEnv("VITE_POSTHOG_KEY", "");
    analytics.initAnalytics();
    analytics.trackEvent("app_opened");
    analytics.identifyUser("user-1");
    paintTwoFrames();
    runIdle();
    await new Promise((r) => setTimeout(r, 10));
    expect(frames).toHaveLength(0);
    expect(inits()).toBe(0);
    expect(ph.calls).toEqual([]);
  });

  it("never loads posthog-js with a placeholder key", async () => {
    vi.stubEnv("VITE_POSTHOG_KEY", "phc_your_posthog_key");
    analytics.initAnalytics();
    analytics.trackEvent("app_opened");
    paintTwoFrames();
    runIdle();
    await new Promise((r) => setTimeout(r, 10));
    expect(inits()).toBe(0);
    expect(ph.calls).toEqual([]);
  });

  it("never loads posthog-js in an automated browser", async () => {
    configure();
    setWebdriver(true);
    analytics.initAnalytics();
    paintTwoFrames();
    runIdle();
    await new Promise((r) => setTimeout(r, 10));
    expect(frames).toHaveLength(0);
    expect(inits()).toBe(0);
  });

  it.each(["localStorage", "cookie"])("never schedules the SDK with an existing %s opt-out", (storage) => {
    configure();
    if (storage === "localStorage") localStorage.setItem(consentKey, "0");
    else document.cookie = `${consentKey}=0`;

    analytics.initAnalytics();
    analytics.trackEvent("app_opened");
    analytics.identifyUser("user-1");
    analytics.resetAnalytics();
    expect(frames).toHaveLength(0);
    expect(ph.calls).toEqual([]);
  });

  it("checks consent again before the deferred import and discards earlier events", async () => {
    configure();
    analytics.trackEvent("app_opened");
    localStorage.setItem(consentKey, "0");
    paintTwoFrames();
    runIdle();
    await vi.dynamicImportSettled();
    expect(ph.calls).toEqual([]);

    localStorage.setItem(consentKey, "1");
    analytics.trackEvent("help_faq_opened");
    paintTwoFrames();
    runIdle();
    await vi.dynamicImportSettled();
    expect(captured()).toEqual(["help_faq_opened"]);
  });

  it("drops unknown events and filters event, identify and register properties before queueing", async () => {
    configure();
    const seen: Array<Record<string, unknown>> = [];
    analytics.onAnalyticsEvent(({ properties }) => seen.push(properties));
    analytics.registerSuperProperties({ paywall_variant: "claim", sleep: 543 });
    analytics.identifyUser("user-1", { auth_provider: "supabase", glp1_dose: 123 });
    analytics.trackEvent("app_opened", { open_count: 2, weight_kg: 50, away_minutes: { dose: 123 } });
    for (let i = 0; i < analytics.MAX_PENDING_ANALYTICS_OPS; i += 1) {
      analytics.trackEvent("glp1_dose_logged" as never, { dose: 123 });
    }
    expect(seen).toHaveLength(1);

    paintTwoFrames();
    runIdle();
    await vi.dynamicImportSettled();
    expect(ph.calls.slice(1)).toEqual([
      ["register", analytics.analyticsRelease()],
      ["register", { paywall_variant: "claim" }],
      ["identify", "user-1", { auth_provider: "supabase" }],
      ["capture", "app_opened", expect.objectContaining({ open_count: 2, paywall_variant: "claim" })],
    ]);
    const sent = ph.calls[4][2];
    expect(sent).not.toHaveProperty("weight_kg");
    expect(sent).not.toHaveProperty("away_minutes");
    expect(sent).not.toHaveProperty("sleep");
  });

  it("still delivers events to in-app listeners immediately, before the load", () => {
    configure();
    const seen: string[] = [];
    const off = analytics.onAnalyticsEvent((r) => seen.push(r.event));
    analytics.trackEvent("app_opened");
    expect(seen).toEqual(["app_opened"]);
    expect(inits()).toBe(0);
    off();
  });
});

describe("first-contentful-paint gate", () => {
  it("waits for first-contentful-paint in a visible page past five seconds, up to the ten-second ceiling", async () => {
    configure();
    vi.useFakeTimers();
    const observers: Array<(list: { getEntriesByName: (n: string) => unknown[] }) => void> = [];
    class FakeObserver {
      static supportedEntryTypes = ["paint"];
      constructor(cb: (list: { getEntriesByName: (n: string) => unknown[] }) => void) {
        observers.push(cb);
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("PerformanceObserver", FakeObserver);
    analytics.initAnalytics();
    analytics.trackEvent("app_opened");
    expect(frames).toHaveLength(0); // no content painted yet: nothing scheduled
    observers[0]({ getEntriesByName: () => [] }); // e.g. first-paint only
    expect(frames).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(ph.calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(4000); // 9 s: still before the ceiling
    expect(ph.calls).toEqual([]);
    observers[0]({ getEntriesByName: () => [{}] }); // first-contentful-paint
    expect(frames).toHaveLength(1);
    paintTwoFrames();
    runIdle();
    vi.useRealTimers();
    await vi.waitFor(() => expect(captured()).toEqual(["app_opened"]));
    expect(inits()).toBe(1);
  });

  it("loads on a visible page that never paints once the ten-second ceiling passes", async () => {
    configure();
    vi.useFakeTimers();
    const observers: Array<(list: { getEntriesByName: (n: string) => unknown[] }) => void> = [];
    class FakeObserver {
      static supportedEntryTypes = ["paint"];
      constructor(cb: (list: { getEntriesByName: (n: string) => unknown[] }) => void) {
        observers.push(cb);
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("PerformanceObserver", FakeObserver);
    analytics.initAnalytics();
    analytics.trackEvent("app_opened");
    analytics.identifyUser("user-1");
    await vi.advanceTimersByTimeAsync(9999);
    expect(ph.calls).toEqual([]); // not yet at 9.999 s
    await vi.advanceTimersByTimeAsync(1); // ceiling at 10 s
    vi.useRealTimers();
    await vi.waitFor(() => expect(captured()).toEqual(["app_opened"]));
    expect(inits()).toBe(1);
    expect(ph.calls.map((c) => c[0])).toEqual(["init", "register", "capture", "identify"]);

    // A late first-contentful-paint must not schedule a second load.
    observers[0]({ getEntriesByName: () => [{}] });
    paintTwoFrames();
    runIdle();
    await vi.dynamicImportSettled();
    expect(inits()).toBe(1);
    expect(captured()).toEqual(["app_opened"]);
  });

  it("cancels the ceiling timer when first paint wins, so PostHog loads exactly once", async () => {
    configure();
    vi.useFakeTimers();
    const observers: Array<(list: { getEntriesByName: (n: string) => unknown[] }) => void> = [];
    class FakeObserver {
      static supportedEntryTypes = ["paint"];
      constructor(cb: (list: { getEntriesByName: (n: string) => unknown[] }) => void) {
        observers.push(cb);
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("PerformanceObserver", FakeObserver);
    analytics.initAnalytics();
    analytics.trackEvent("app_opened");
    await vi.advanceTimersByTimeAsync(2000);
    observers[0]({ getEntriesByName: () => [{}] }); // first-contentful-paint at 2 s
    paintTwoFrames();
    runIdle();
    expect(vi.getTimerCount()).toBe(0); // ceiling and fallback timers are both cleared
    await vi.advanceTimersByTimeAsync(10000); // well past the ceiling
    vi.useRealTimers();
    await vi.waitFor(() => expect(captured()).toEqual(["app_opened"]));
    await vi.dynamicImportSettled();
    expect(ph.calls.filter((c) => c[0] === "init")).toHaveLength(1);
    expect(captured()).toEqual(["app_opened"]);
  });

  it("falls back to a timer if the page becomes hidden while waiting for paint", async () => {
    configure();
    vi.useFakeTimers();
    class NeverPaints {
      static supportedEntryTypes = ["paint"];
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("PerformanceObserver", NeverPaints);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    analytics.initAnalytics();
    analytics.trackEvent("app_opened");
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(5000);
    visibility.mockRestore();
    vi.useRealTimers();
    await vi.waitFor(() => expect(captured()).toEqual(["app_opened"]));
  });
});
