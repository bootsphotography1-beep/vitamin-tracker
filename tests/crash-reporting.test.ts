// @vitest-environment happy-dom
/**
 * Crash reporting (Build 162): on-device scrubbing, dedupe and rate limits, the Supabase
 * `crash_reports` insert shape (anon vs signed-in, 401 retry), PostHog `$exception`
 * forwarding, the crash_reporting_enabled flag and the global/native handlers.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CRASH_DEDUPE_MS,
  MAX_REPORTS_PER_FINGERPRINT,
  MAX_REPORTS_PER_MINUTE,
  getCrashSessionId,
  installGlobalCrashHandlers,
  isIgnoredCrash,
  reportCrash,
  resetCrashReportingForTests,
  sanitizeCrash,
  setCrashReportingFetchForTests,
  syncNativeDiagnostics,
} from "../src/lib/crashReporting";
import {
  CRASH_CONTEXT_ALLOWLIST,
  fingerprintError,
  scrubContext,
  scrubDeep,
  scrubErrorName,
  scrubStack,
  scrubText,
  scrubUrl,
} from "../src/lib/privacyScrub";
import { resetFeatureFlagsForTests, setFeatureFlagOverridesForTests } from "../src/lib/featureFlags";
import { resetAnalyticsForTests } from "../src/lib/analytics";
import { writeStoredSession } from "../src/lib/supabaseAuth";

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

const USER_UUID = "3f2a8c64-9b1e-4d6a-a3b2-7c9d0e5f1a24";
const SUPABASE_URL = "https://mike-crash-test.supabase.co";
const ANON_KEY = "sb_publishable_crash_test_1234567890";
const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIzZjJhIn0.c2lnbmF0dXJlX2hlcmU";

interface SentRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function installFetch(statuses: number[] = [201]) {
  const sent: SentRequest[] = [];
  let call = 0;
  const impl = vi.fn(async (url: string, init: RequestInit) => {
    sent.push({
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
    });
    const status = statuses[Math.min(call, statuses.length - 1)];
    call += 1;
    return { ok: status < 300, status } as Response;
  });
  setCrashReportingFetchForTests(impl as unknown as typeof fetch);
  return { sent, impl };
}

function configureSupabase(): void {
  vi.stubEnv("VITE_SUPABASE_URL", SUPABASE_URL);
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", ANON_KEY);
}

function configurePostHog(): void {
  vi.stubEnv("VITE_POSTHOG_KEY", "phc_crash_test_key_123456");
  vi.stubEnv("VITE_POSTHOG_HOST", "https://us.i.posthog.com");
}

const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 10));
};

beforeEach(() => {
  Object.defineProperty(navigator, "webdriver", { value: false, configurable: true });
  localStorage.clear();
  resetCrashReportingForTests();
  resetFeatureFlagsForTests();
  resetAnalyticsForTests();
  for (const fn of Object.values(phMock)) fn.mockReset();
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
});

afterEach(() => {
  resetCrashReportingForTests();
  resetFeatureFlagsForTests();
  resetAnalyticsForTests();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
});

// =================================================================
// Scrubbing
// =================================================================

describe("privacyScrub — nothing personal, health or secret leaves the device", () => {
  it("removes emails, JWTs, bearer tokens, API keys, UUIDs, phone numbers and barcodes", () => {
    const out = scrubText(
      `Login failed for jane.doe+mike@example.com with Bearer ${JWT}; token=abc123secret ` +
        `apikey: appl_AbCdEfGh12345678 phc_AbCdEfGh12345678 user ${USER_UUID} call +1 415-555-0123 barcode 0123456789012`,
    );
    expect(out).not.toContain("jane.doe");
    expect(out).not.toContain("example.com");
    expect(out).not.toContain("eyJ");
    expect(out).not.toContain("abc123secret");
    expect(out).not.toContain("appl_AbCd");
    expect(out).not.toContain("phc_AbCd");
    expect(out).not.toContain(USER_UUID);
    expect(out).not.toContain("555-0123");
    expect(out).not.toContain("0123456789012");
    expect(out).toContain("[email]");
  });

  it("removes nutrition and health values, medication names and quoted food text", () => {
    const out = scrubText(
      `Cannot log "Grilled salmon with spinach" (420 kcal, 32g protein, 12.5 mg iron): calories=420 weight 82.5 ` +
        `glucose: 140 mg/dL, Ozempic 0.5 mg dose: 1 semaglutide`,
    );
    for (const leak of ["salmon", "spinach", "420", "32g", "12.5", "82.5", "140", "Ozempic", "semaglutide", "0.5 mg"]) {
      expect(out, `leaked ${leak}`).not.toContain(leak);
    }
    expect(out).toContain("[medication]");
    expect(out).toContain('"[text]"');
  });

  it("keeps the code-level detail that makes a crash debuggable", () => {
    expect(scrubText("Cannot read properties of undefined (reading 'map')")).toBe(
      "Cannot read properties of undefined (reading 'map')",
    );
    expect(scrubErrorName("TypeError")).toBe("TypeError");
    expect(scrubErrorName("ChunkLoadError")).toBe("ChunkLoadError");
    expect(scrubErrorName("Bad <name> jane@example.com")).not.toContain("jane");
    const stack = scrubStack(
      "TypeError: x is undefined\n    at renderDiary (https://app.mike.test/assets/index-4g.js:1:123456)\n    at https://app.mike.test/?token=abc#access_token=xyz",
    );
    expect(stack).toContain("index-4g.js:1:123456");
    expect(stack).not.toContain("token=abc");
    expect(stack).not.toContain("access_token");
  });

  it("strips URL queries and fragments and masks ids in paths", () => {
    expect(scrubUrl(`https://x.supabase.co/rest/v1/foods/${USER_UUID}?q=banana#access_token=${JWT}`)).toBe(
      "https://x.supabase.co/rest/v1/foods/:id",
    );
    expect(scrubUrl("capacitor://localhost/diary?food=apple")).toBe("capacitor://localhost/diary");
  });

  it("caps message length", () => {
    expect(scrubText("x ".repeat(2000)).length).toBeLessThanOrEqual(500);
  });

  it("only keeps allowlisted, primitive context", () => {
    const ctx = scrubContext({
      boundary: "app_root",
      handled: true,
      occurrences: 2.123456,
      food_name: "banana",
      nutrients: { iron: 12 },
      email: "jane@example.com",
      phase: "label scan for jane@example.com",
    });
    expect(Object.keys(ctx).every((key) => CRASH_CONTEXT_ALLOWLIST.includes(key))).toBe(true);
    expect(ctx).toMatchObject({ boundary: "app_root", handled: true, occurrences: 2.123 });
    expect(JSON.stringify(ctx)).not.toContain("banana");
    expect(JSON.stringify(ctx)).not.toContain("jane@");
  });

  it("scrubs nested exception payloads and drops source-context lines", () => {
    const out = scrubDeep([
      { type: "Error", value: "failed for jane@example.com", stacktrace: { frames: [{ filename: "a.js", context_line: "const food = 'banana'" }] } },
    ]) as Array<{ value: string; stacktrace: { frames: Array<Record<string, unknown>> } }>;
    expect(out[0].value).toBe("failed for [email]");
    expect(out[0].stacktrace.frames[0]).toEqual({ filename: "a.js" });
  });

  it("fingerprints group the same error regardless of numbers and scrubbed values", () => {
    expect(fingerprintError("TypeError", "index 3 out of range")).toBe(fingerprintError("TypeError", "index 7 out of range"));
    expect(fingerprintError("TypeError", "a")).not.toBe(fingerprintError("RangeError", "a"));
    expect(fingerprintError("TypeError", "a")).toMatch(/^fp_[0-9a-f]{8}$/);
  });
});

// =================================================================
// reportCrash pipeline
// =================================================================

describe("reportCrash — Supabase crash_reports + PostHog $exception", () => {
  it("builds the crash_reports row and POSTs it anonymously for a guest (no Authorization header)", async () => {
    configureSupabase();
    const { sent } = installFetch([201]);
    const row = reportCrash({
      error: new TypeError("Cannot read properties of undefined (reading 'kcal') for jane@example.com"),
      source: "window_error",
      context: { handled: false, mechanism: "onerror", food: "banana" },
    });
    expect(row).not.toBeNull();
    await settle();
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe(`${SUPABASE_URL}/rest/v1/crash_reports`);
    expect(sent[0].headers.apikey).toBe(ANON_KEY);
    expect(sent[0].headers.Prefer).toBe("return=minimal");
    expect(sent[0].headers.Authorization).toBeUndefined();
    expect(Object.keys(sent[0].body).sort()).toEqual(
      [
        "app_version",
        "build_number",
        "context",
        "error_message",
        "error_name",
        "fingerprint",
        "platform",
        "screen",
        "session_id",
        "severity",
        "stack_trace",
        "user_id",
      ].sort(),
    );
    expect(sent[0].body).toMatchObject({ user_id: null, error_name: "TypeError", severity: "error", platform: "web" });
    expect(sent[0].body.session_id).toBe(getCrashSessionId());
    expect(JSON.stringify(sent[0].body)).not.toContain("jane@");
    expect(JSON.stringify(sent[0].body)).not.toContain("banana");
    expect(sent[0].body.context).toMatchObject({ source: "window_error", handled: false, mechanism: "onerror" });
  });

  it("signed in to a hosted account: sends the user's UUID with their own token, and retries anonymously on 401", async () => {
    configureSupabase();
    writeStoredSession({
      accessToken: "hosted-token",
      refreshToken: "hosted-refresh",
      expiresAt: Date.now() + 3600_000,
      user: { id: USER_UUID, email: "member@example.com" },
    });
    const { sent } = installFetch([401, 201]);
    reportCrash({ error: new Error("boom"), source: "manual" });
    await settle();
    expect(sent).toHaveLength(2);
    expect(sent[0].headers.Authorization).toBe("Bearer hosted-token");
    expect(sent[0].body.user_id).toBe(USER_UUID);
    expect(sent[1].headers.Authorization).toBeUndefined();
    expect(sent[1].body.user_id).toBeNull();
    expect(JSON.stringify(sent)).not.toContain("member@example.com");
  });

  it("a local on-device account never sends a user id", () => {
    writeStoredSession({
      accessToken: "local-device",
      refreshToken: "local-refresh",
      expiresAt: Date.now() + 3600_000,
      user: { id: USER_UUID, email: "member@example.com" },
    });
    expect(sanitizeCrash({ error: new Error("x"), source: "manual" }).user_id).toBeNull();
  });

  it("forwards a scrubbed $exception to PostHog with app metadata, fingerprint and severity", async () => {
    configurePostHog();
    const row = reportCrash({ error: new RangeError("bad index 42 for jane@example.com"), source: "error_boundary" });
    expect(row?.severity).toBe("fatal");
    await settle();
    await settle();
    expect(phMock.captureException).toHaveBeenCalledTimes(1);
    const [error, props] = phMock.captureException.mock.calls[0] as [Error, Record<string, unknown>];
    expect(error.name).toBe("RangeError");
    expect(error.message).not.toContain("jane@");
    expect(props).toMatchObject({
      fingerprint: row!.fingerprint,
      $exception_fingerprint: row!.fingerprint,
      severity: "fatal",
      $exception_level: "fatal",
      platform: "web",
      source: "error_boundary",
      mike_reporter: true,
    });
    expect("app_version" in props).toBe(true);
    expect("build_number" in props).toBe(true);
    expect("screen" in props).toBe(true);
  });

  it("dedupes the same crash for a minute and caps it per session", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
    const crash = () => reportCrash({ error: new Error("same failure"), source: "manual" });
    expect(crash()).not.toBeNull();
    expect(crash()).toBeNull(); // within the dedupe window
    let accepted = 1;
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(CRASH_DEDUPE_MS + 1);
      if (crash()) accepted += 1;
    }
    expect(accepted).toBe(MAX_REPORTS_PER_FINGERPRINT);
  });

  it("caps distinct crashes per minute", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
    const results = Array.from({ length: MAX_REPORTS_PER_MINUTE + 4 }, (_, i) =>
      reportCrash({ error: new Error(`distinct failure ${"abcdefghijklmnop"[i]}`), source: "manual" }),
    );
    expect(results.filter(Boolean)).toHaveLength(MAX_REPORTS_PER_MINUTE);
  });

  it("sends nothing when crash_reporting_enabled is off", async () => {
    configureSupabase();
    configurePostHog();
    setFeatureFlagOverridesForTests({ crash_reporting_enabled: false });
    const { sent } = installFetch();
    expect(reportCrash({ error: new Error("flag off"), source: "manual" })).toBeNull();
    await settle();
    expect(sent).toHaveLength(0);
    expect(phMock.captureException).not.toHaveBeenCalled();
  });

  it("ignores browser noise and automated browsers", () => {
    expect(isIgnoredCrash("ResizeObserver loop limit exceeded")).toBe(true);
    expect(isIgnoredCrash("Script error.")).toBe(true);
    expect(reportCrash({ error: new Error("ResizeObserver loop completed with undelivered notifications."), source: "window_error" })).toBeNull();
    Object.defineProperty(navigator, "webdriver", { value: true, configurable: true });
    expect(reportCrash({ error: new Error("real bug"), source: "manual" })).toBeNull();
  });

  it("never throws, even for odd values or a failing network", async () => {
    configureSupabase();
    setCrashReportingFetchForTests((async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch);
    expect(() => reportCrash({ error: undefined, source: "manual" })).not.toThrow();
    expect(() => reportCrash({ error: { nested: { food: "banana" } }, source: "manual" })).not.toThrow();
    const row = reportCrash({ error: "plain string 300 kcal", source: "unhandled_rejection" });
    expect(row?.error_message).not.toContain("300");
    await settle();
  });

  it("does not serialize arbitrary thrown objects (they may be app state)", () => {
    const row = sanitizeCrash({ error: { diary: [{ food: "banana", kcal: 105 }] }, source: "manual" });
    expect(row.error_name).toBe("NonErrorObject");
    expect(row.error_message).toBe("Non-Error object thrown");
    expect(JSON.stringify(row)).not.toContain("banana");
  });

  it("appends a scrubbed React component stack", () => {
    const row = sanitizeCrash({
      error: new Error("render failed"),
      source: "error_boundary",
      componentStack: "\n    at FoodRow (https://app/assets/index.js:1:2)\n    at Diary",
    });
    expect(row.stack_trace).toContain("--- component stack ---");
    expect(row.stack_trace).toContain("at FoodRow");
  });
});

// =================================================================
// Handlers
// =================================================================

describe("global and native crash handlers", () => {
  it("reports uncaught errors and unhandled rejections once installed (idempotent)", async () => {
    configureSupabase();
    const { sent } = installFetch();
    const uninstall = installGlobalCrashHandlers();
    expect(installGlobalCrashHandlers()).toBe(uninstall);
    window.dispatchEvent(new ErrorEvent("error", { error: new TypeError("uncaught thing"), message: "uncaught thing" }));
    const rejection = new Event("unhandledrejection") as Event & { reason?: unknown };
    rejection.reason = new Error("rejected thing");
    window.dispatchEvent(rejection);
    await settle();
    const sources = sent.map((s) => (s.body.context as Record<string, unknown>).source);
    expect(sources).toEqual(["window_error", "unhandled_rejection"]);
    uninstall();
  });

  it("picks up a native crash from the previous run and uses the real bundle version", async () => {
    configureSupabase();
    const { sent } = installFetch();
    const logJsError = vi.fn(async () => ({}));
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      getPlatform: () => "ios",
      Plugins: {
        MikeDiagnostics: {
          getAppInfo: vi.fn(async () => ({ version: "1.6.2", build: "162" })),
          consumePendingCrash: vi.fn(async () => ({
            crash: {
              name: "NSInvalidArgumentException",
              reason: "unrecognized selector sent to instance 0x600001234567 for jane@example.com",
              symbols: ["0 CoreFoundation 0x1", "1 App 0x2"],
              at: Date.parse("2026-12-21T09:13:27Z"),
            },
          })),
          logJsError,
        },
      },
    };
    await syncNativeDiagnostics();
    await settle();
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toMatchObject({
      error_name: "NSInvalidArgumentException",
      severity: "fatal",
      app_version: "1.6.2",
      build_number: "162",
      platform: "ios",
    });
    expect(JSON.stringify(sent[0].body)).not.toContain("jane@");
    expect((sent[0].body.context as Record<string, unknown>).native).toBe(true);
    expect(logJsError).toHaveBeenCalledTimes(1);
  });
});
