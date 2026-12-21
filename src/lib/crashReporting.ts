/**
 * Mike — fail-safe crash reporting (Build 162).
 *
 * One pipeline for every crash Mike can see: React render errors (the app-root
 * ErrorBoundary and DeferredScreen's ScreenLoadError), uncaught errors and
 * unhandled promise rejections (window handlers), and native iOS crashes from
 * the previous run (the `MikeDiagnostics` bridge).
 *
 * Each crash is:
 *  1. sanitized on the device (privacyScrub.ts): no emails, tokens, food names,
 *     typed text, nutrition, health or medication values, no URL queries;
 *  2. deduplicated and rate-limited, so an error loop can't flood anything;
 *  3. written, best effort and never blocking, to BOTH Supabase
 *     `public.crash_reports` (insert-only RLS) and PostHog error tracking
 *     (`$exception` with app_version, build_number, platform, screen,
 *     fingerprint and severity);
 *  4. mirrored to the iOS unified log (`MikeDiagnostics.logJsError`) on device.
 *
 * Governed by the PostHog flag `crash_reporting_enabled` (on until flags load).
 * Nothing here ever throws into the app or awaits on the UI path.
 */

import { readStoredSession, readSupabaseConfig } from "./supabaseAuth";
import {
  captureAnalyticsException,
  detectAnalyticsPlatform,
  setExceptionContextProvider,
} from "./analytics";
import { isCrashReportingEnabled } from "./featureFlags";
import { fingerprintError, scrubContext, scrubErrorName, scrubStack, scrubText } from "./privacyScrub";
import { getCurrentScreen } from "./screenTracking";

export type CrashSeverity = "fatal" | "error" | "warning";
export type CrashSource =
  | "window_error"
  | "unhandled_rejection"
  | "error_boundary"
  | "screen_load"
  | "native_crash"
  | "manual";

export interface CrashReportInput {
  error: unknown;
  source: CrashSource;
  severity?: CrashSeverity;
  /** Extra allowlisted context (see CRASH_CONTEXT_ALLOWLIST); anything else is dropped. */
  context?: Record<string, unknown>;
  /** React component stack (error boundaries); scrubbed and appended to the stack trace. */
  componentStack?: string | null;
}

/** Exactly the `public.crash_reports` insert shape (no id / created_at: the database sets them). */
export interface CrashReportRow {
  user_id: string | null;
  session_id: string;
  platform: string;
  app_version: string | null;
  build_number: string | null;
  screen: string | null;
  error_name: string;
  error_message: string;
  stack_trace: string | null;
  fingerprint: string;
  severity: CrashSeverity;
  context: Record<string, string | number | boolean>;
}

/** The same crash may be sent once a minute… */
export const CRASH_DEDUPE_MS = 60_000;
/** …and at most this many times per session… */
export const MAX_REPORTS_PER_FINGERPRINT = 3;
/** …with at most this many crash reports per app session in total… */
export const MAX_REPORTS_PER_SESSION = 20;
/** …and at most this many per minute. */
export const MAX_REPORTS_PER_MINUTE = 6;
const SUPABASE_TIMEOUT_MS = 8_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Browser noise that is not a Mike crash. */
const IGNORED_MESSAGES = [
  /^ResizeObserver loop/i,
  /^Script error\.?$/i,
  /^The operation was aborted/i,
  /^AbortError/i,
];

interface FingerprintState {
  lastAt: number;
  count: number;
}

const fingerprints = new Map<string, FingerprintState>();
let reportTimes: number[] = [];
let reportsThisSession = 0;
let reporting = false;
let sessionId: string | null = null;
let appInfo: { version: string; build: string } = {
  version: typeof __MIKE_VERSION__ === "string" ? __MIKE_VERSION__ : "",
  build: typeof __MIKE_BUILD__ === "string" ? __MIKE_BUILD__ : "",
};
let uninstallHandlers: (() => void) | null = null;
let fetchImpl: typeof fetch | null = null;

function randomId(): string {
  try {
    const cryptoObj = globalThis.crypto;
    if (typeof cryptoObj?.randomUUID === "function") return cryptoObj.randomUUID();
  } catch {
    // Fall through.
  }
  return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** A random id for this app launch only (never persisted): groups one session's crashes. */
export function getCrashSessionId(): string {
  sessionId ??= randomId();
  return sessionId;
}

function isAutomatedBrowser(): boolean {
  return typeof navigator !== "undefined" && navigator.webdriver === true;
}

/* ------------------------------------------------------------------ native bridge */

interface MikeDiagnosticsPlugin {
  consumePendingCrash?: () => Promise<{ crash?: NativeCrashRecord | null }>;
  getAppInfo?: () => Promise<{ version?: string; build?: string }>;
  logJsError?: (payload: Record<string, string>) => Promise<unknown> | unknown;
}

interface NativeCrashRecord {
  name?: unknown;
  reason?: unknown;
  symbols?: unknown;
  at?: unknown;
  appVersion?: unknown;
  build?: unknown;
}

function diagnosticsPlugin(): MikeDiagnosticsPlugin | null {
  if (typeof window === "undefined") return null;
  try {
    const cap = (window as unknown as {
      Capacitor?: {
        getPlatform?: () => string;
        Plugins?: Record<string, unknown>;
        registerPlugin?: <T>(name: string) => T;
      };
    }).Capacitor;
    if (!cap || cap.getPlatform?.() !== "ios") return null;
    const existing = cap.Plugins?.MikeDiagnostics;
    if (existing && typeof existing === "object") return existing as MikeDiagnosticsPlugin;
    if (typeof cap.registerPlugin === "function") return cap.registerPlugin<MikeDiagnosticsPlugin>("MikeDiagnostics");
  } catch {
    return null;
  }
  return null;
}

/* ------------------------------------------------------------------ sanitizing */

function describeError(error: unknown): { name: string; message: string; stack: string } {
  if (error instanceof Error) {
    return { name: error.name || "Error", message: error.message || "", stack: typeof error.stack === "string" ? error.stack : "" };
  }
  if (error && typeof error === "object") {
    const obj = error as { name?: unknown; message?: unknown; stack?: unknown; reason?: unknown };
    const message = typeof obj.message === "string" ? obj.message : typeof obj.reason === "string" ? obj.reason : "";
    return {
      name: typeof obj.name === "string" && obj.name ? obj.name : "NonErrorObject",
      // Never serialise an arbitrary object: it may be app state full of user data.
      message: message || "Non-Error object thrown",
      stack: typeof obj.stack === "string" ? obj.stack : "",
    };
  }
  if (typeof error === "string") return { name: "Error", message: error, stack: "" };
  return { name: "Error", message: `Non-Error value thrown (${typeof error})`, stack: "" };
}

function cleanScreen(screen: string | null | undefined): string | null {
  if (!screen) return null;
  const cleaned = scrubText(screen, 60);
  return /^[\w:./-]{1,60}$/.test(cleaned) ? cleaned : null;
}

function signedInUserId(): string | null {
  try {
    const session = readStoredSession();
    const id = session?.user?.id;
    if (!session || session.accessToken.startsWith("local-") || typeof id !== "string" || !UUID_RE.test(id)) return null;
    return id;
  } catch {
    return null;
  }
}

/** Build the scrubbed crash row for `input` (pure apart from reading the session and screen). */
export function sanitizeCrash(input: CrashReportInput): CrashReportRow {
  const raw = describeError(input.error);
  const name = scrubErrorName(raw.name);
  const message = scrubText(raw.message) || "(no message)";
  let stack = scrubStack(raw.stack);
  if (input.componentStack) {
    const component = scrubStack(input.componentStack, 15);
    if (component) stack = stack ? `${stack}\n--- component stack ---\n${component}` : component;
  }
  const severity: CrashSeverity = input.severity ?? (input.source === "error_boundary" || input.source === "native_crash" ? "fatal" : "error");
  let screen: string | null = null;
  try {
    screen = cleanScreen(getCurrentScreen());
  } catch {
    screen = null;
  }
  return {
    user_id: signedInUserId(),
    session_id: getCrashSessionId(),
    platform: detectAnalyticsPlatform(),
    app_version: appInfo.version || null,
    build_number: appInfo.build || null,
    screen,
    error_name: name,
    error_message: message,
    stack_trace: stack || null,
    fingerprint: fingerprintError(name, message),
    severity,
    context: scrubContext({
      ...input.context,
      source: input.source,
      online: typeof navigator !== "undefined" && typeof navigator.onLine === "boolean" ? navigator.onLine : undefined,
      visibility: typeof document !== "undefined" ? document.visibilityState : undefined,
    }),
  };
}

/* ------------------------------------------------------------------ rate limiting */

/** Dedupe by fingerprint, then cap per fingerprint, per minute and per session. */
function admit(fingerprint: string, now: number): boolean {
  const state = fingerprints.get(fingerprint);
  if (state && (now - state.lastAt < CRASH_DEDUPE_MS || state.count >= MAX_REPORTS_PER_FINGERPRINT)) return false;
  if (reportsThisSession >= MAX_REPORTS_PER_SESSION) return false;
  reportTimes = reportTimes.filter((t) => now - t < 60_000);
  if (reportTimes.length >= MAX_REPORTS_PER_MINUTE) return false;
  reportTimes.push(now);
  reportsThisSession += 1;
  fingerprints.set(fingerprint, { lastAt: now, count: (state?.count ?? 0) + 1 });
  return true;
}

/* ------------------------------------------------------------------ destinations */

async function postToSupabase(row: CrashReportRow): Promise<void> {
  const config = readSupabaseConfig();
  if (!config.configured) return;
  const doFetch = fetchImpl ?? (typeof fetch === "function" ? fetch : null);
  if (!doFetch) return;
  const session = row.user_id ? readStoredSession() : null;
  const send = async (withUser: boolean): Promise<number> => {
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), SUPABASE_TIMEOUT_MS) : null;
    try {
      const headers: Record<string, string> = {
        apikey: config.anonKey,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      };
      // Signed in: the user's own token, so RLS checks user_id = auth.uid(). Guest: no
      // Authorization header at all (the publishable key alone is the anon role).
      if (withUser && session?.accessToken) headers.Authorization = `Bearer ${session.accessToken}`;
      const body = JSON.stringify(withUser ? row : { ...row, user_id: null });
      const response = await doFetch(`${config.url}/rest/v1/crash_reports`, {
        method: "POST",
        headers,
        body,
        keepalive: body.length < 60_000,
        signal: controller?.signal,
      });
      return response.status;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  const withUser = Boolean(row.user_id && session?.accessToken);
  const status = await send(withUser);
  // An expired or rejected token: keep the (anonymous) crash rather than lose it.
  if (withUser && (status === 401 || status === 403)) await send(false);
}

function sendToPostHog(row: CrashReportRow): void {
  const error = new Error(row.error_message);
  error.name = row.error_name;
  error.stack = row.stack_trace ? `${row.error_name}: ${row.error_message}\n${row.stack_trace}` : undefined;
  captureAnalyticsException(error, {
    fingerprint: row.fingerprint,
    severity: row.severity,
    app_version: row.app_version,
    build_number: row.build_number,
    platform: row.platform,
    screen: row.screen,
    source: row.context.source,
    crash_session_id: row.session_id,
    $exception_level: row.severity === "warning" ? "warning" : row.severity === "fatal" ? "fatal" : "error",
  });
}

function logToNative(row: CrashReportRow): void {
  const plugin = diagnosticsPlugin();
  if (!plugin?.logJsError) return;
  try {
    void Promise.resolve(
      plugin.logJsError({
        name: row.error_name,
        message: row.error_message,
        fingerprint: row.fingerprint,
        severity: row.severity,
        screen: row.screen ?? "",
      }),
    ).catch(() => {});
  } catch {
    // The native log is a convenience only.
  }
}

/* ------------------------------------------------------------------ public API */

/** True when a crash with this message is browser noise rather than a Mike bug. */
export function isIgnoredCrash(message: string): boolean {
  return IGNORED_MESSAGES.some((re) => re.test(message.trim()));
}

/**
 * Report a crash. Fire-and-forget: returns immediately, never throws, and sends nothing when
 * the flag is off, the same crash was just sent, a limit is reached, or this is an automated
 * browser. Returns the sanitized row when it was accepted (for tests and the boundary UI).
 */
export function reportCrash(input: CrashReportInput): CrashReportRow | null {
  if (reporting) return null; // a crash inside the reporter must not recurse
  reporting = true;
  try {
    if (!isCrashReportingEnabled() || isAutomatedBrowser()) return null;
    const raw = describeError(input.error);
    if (isIgnoredCrash(raw.message) || isIgnoredCrash(raw.name)) return null;
    const row = sanitizeCrash(input);
    if (!admit(row.fingerprint, Date.now())) return null;
    void postToSupabase(row).catch(() => {});
    try {
      sendToPostHog(row);
    } catch {
      // PostHog is best effort too.
    }
    logToNative(row);
    return row;
  } catch {
    return null;
  } finally {
    reporting = false;
  }
}

/**
 * Install the window `error` / `unhandledrejection` handlers once (idempotent), register app
 * metadata for SDK-captured exceptions, and pick up a native crash from the previous run.
 * Returns an uninstaller (tests).
 */
export function installGlobalCrashHandlers(): () => void {
  if (uninstallHandlers) return uninstallHandlers;
  if (typeof window === "undefined") return () => {};

  setExceptionContextProvider(() => {
    let screen: string | null = null;
    try {
      screen = cleanScreen(getCurrentScreen());
    } catch {
      screen = null;
    }
    return {
      app_version: appInfo.version || undefined,
      build_number: appInfo.build || undefined,
      platform: detectAnalyticsPlatform(),
      screen,
      session_id: getCrashSessionId(),
    };
  });

  const onError = (event: ErrorEvent) => {
    try {
      // Resource load failures (a broken <img>) are not script errors.
      if (!event || (event.target && event.target !== window && !(event.error instanceof Error))) return;
      reportCrash({
        error: event.error ?? { name: "Error", message: event.message },
        source: "window_error",
        context: { handled: false, mechanism: "onerror" },
      });
    } catch {
      // Never throw from a global handler.
    }
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    try {
      reportCrash({
        error: event?.reason ?? { name: "UnhandledRejection", message: "Promise rejected without a reason" },
        source: "unhandled_rejection",
        context: { handled: false, mechanism: "onunhandledrejection" },
      });
    } catch {
      // Never throw from a global handler.
    }
  };
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);

  uninstallHandlers = () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    setExceptionContextProvider(null);
    uninstallHandlers = null;
  };

  void syncNativeDiagnostics();
  return uninstallHandlers;
}

/** Read the real bundle version/build and report a native crash left by the previous run. */
export async function syncNativeDiagnostics(): Promise<void> {
  const plugin = diagnosticsPlugin();
  if (!plugin) return;
  try {
    const info = await plugin.getAppInfo?.();
    if (info && typeof info.version === "string" && info.version) appInfo = { ...appInfo, version: info.version };
    if (info && typeof info.build === "string" && info.build) appInfo = { ...appInfo, build: info.build };
  } catch {
    // Keep the build-time values.
  }
  try {
    const result = await plugin.consumePendingCrash?.();
    const crash = result?.crash;
    if (!crash || typeof crash !== "object") return;
    const symbols = Array.isArray(crash.symbols) ? crash.symbols.filter((s): s is string => typeof s === "string") : [];
    reportCrash({
      error: {
        name: typeof crash.name === "string" && crash.name ? crash.name : "NativeException",
        message: typeof crash.reason === "string" && crash.reason ? crash.reason : "Uncaught native exception",
        stack: symbols.join("\n"),
      },
      source: "native_crash",
      severity: "fatal",
      context: {
        native: true,
        native_name: typeof crash.name === "string" ? crash.name : undefined,
        native_at: typeof crash.at === "number" ? Math.round(crash.at / 60_000) * 60_000 : undefined,
      },
    });
  } catch {
    // Diagnostics never block startup.
  }
}

/** Tests: swap fetch, reset limits, session id and handlers. */
export function setCrashReportingFetchForTests(impl: typeof fetch | null): void {
  fetchImpl = impl;
}

export function resetCrashReportingForTests(): void {
  uninstallHandlers?.();
  uninstallHandlers = null;
  fingerprints.clear();
  reportTimes = [];
  reportsThisSession = 0;
  reporting = false;
  sessionId = null;
  fetchImpl = null;
  appInfo = {
    version: typeof __MIKE_VERSION__ === "string" ? __MIKE_VERSION__ : "",
    build: typeof __MIKE_BUILD__ === "string" ? __MIKE_BUILD__ : "",
  };
}
