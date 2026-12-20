import { createElement, act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { todayKey } from "../src/lib/dates";
import { isWebOAuthCallbackPath, urlCarriesWebOAuthCallback } from "../src/lib/webRoutes";
import { readStoredSession } from "../src/lib/supabaseAuth";
import { consumeWebOAuthCallback, readWebOAuthVerifier, storeWebOAuthVerifier } from "../src/lib/webOAuth";

/* Routing of the web OAuth callback (/auth/callback).
 *
 * AuthProvider is the parent of AppStateProvider, and a child's passive
 * effects run before its parent's: left alone, the child's useWebRouteSync
 * canonicalizes /auth/callback to / in its mount effect, before AuthContext's
 * boot effect calls consumeWebOAuthCallback() — which requires the exact
 * path — so the callback is never consumed and a cancel or failure returns to
 * Today with no retry and no error. These tests pin the fixed behavior:
 * routing stays out of the URL while the auth layer owns the callback, a
 * cancel or failure renders Sign-in (with the error when there is one), and
 * an authenticated success lands on the normal diary. Desktop (wide) and
 * mobile web (phone width) are both covered, and first-run, native and normal
 * routing are pinned as unchanged. */

const SUPABASE_URL = "https://lunogrxfxqgvblyarchc.supabase.co";
const SUPABASE_KEY = "sb_publishable_testkey123456";

/** A legacy implicit-flow email verification JWT (access token in the hash). */
function legacyEmailJwt(sub = "user-99", email = "legacy@example.com"): string {
  const header = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = btoa(JSON.stringify({ sub, email, exp: Math.floor(Date.now() / 1000) + 3600 }));
  return `${header}.${payload}.sig`;
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface ProbeState {
  view: string;
  signinMode: string;
  status: string;
  error: string | null;
  busy: boolean;
}

let latest: ProbeState | null = null;
let root: Root | null = null;
let host: HTMLElement | null = null;

const realMatchMedia = window.matchMedia;

function stubWidth(wide: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: wide && /min-width/.test(query),
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

/** A returning user: onboarding finished and one logged row, so first-run
 *  onboarding neither pauses the URL nor owns the screen. */
function seedReturningUser() {
  window.localStorage.setItem(
    "bloom:v1",
    JSON.stringify({
      version: 1,
      diary: [{ id: "e1", date: todayKey(), foodId: "usda-171477", grams: 85, name: "Chicken", meal: "lunch", addedAt: 1 }],
      customFoods: [],
      preferences: { diet: "none", exclusions: [] },
      demo: false,
      savedPortions: [],
      firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    }),
  );
}

interface LoadOptions {
  wide?: boolean;
  native?: boolean;
  strict?: boolean;
  seed?: boolean;
  auth?: boolean;
}

/** A fresh module graph = a fresh "document load" (the URL is read once per
 *  load), with AuthProvider as the parent of AppStateProvider, as in the app. */
async function load(url: string, options: LoadOptions = {}) {
  const { wide = true, native = false, strict = false, seed = true, auth = true } = options;
  window.history.replaceState(null, "", url);
  stubWidth(wide);
  if (native) {
    (window as unknown as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true, getPlatform: () => "ios" };
  } else {
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  }
  window.localStorage.clear();
  if (seed) seedReturningUser();
  vi.resetModules();
  const appMod = await import("../src/state/AppStateContext");
  const authMod = auth ? await import("../src/state/AuthContext") : null;
  const Probe = authMod
    ? function Probe() {
        const { state } = appMod.useAppState();
        const a = authMod.useAuth();
        latest = { view: state.view, signinMode: state.signinMode, status: a.status, error: a.error, busy: a.busy };
        return null;
      }
    : function Probe() {
        const { state } = appMod.useAppState();
        latest = { view: state.view, signinMode: state.signinMode, status: "none", error: null, busy: false };
        return null;
      };
  const tree = authMod
    ? createElement(authMod.AuthProvider, null, createElement(appMod.AppStateProvider, null, createElement(Probe)))
    : createElement(appMod.AppStateProvider, null, createElement(Probe));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(strict ? createElement(StrictMode, null, tree) : tree);
  });
}

async function flushUi(predicate: () => boolean): Promise<void> {
  await vi.waitFor(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(predicate()).toBe(true);
  });
}

interface FetchCall {
  url: string;
  body?: Record<string, unknown>;
}

function mockFetch(handler: (url: string) => Response): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
      calls.push({ url, body });
      return handler(url);
    }),
  );
  return calls;
}

function pkceCalls(calls: FetchCall[]): FetchCall[] {
  return calls.filter((c) => c.url.includes("/auth/v1/token") && c.url.includes("grant_type=pkce"));
}

function tokenSuccess(url: string): Response {
  if (url.includes("grant_type=pkce")) {
    return new Response(
      JSON.stringify({
        access_token: "test-access-token",
        refresh_token: "test-refresh-token",
        expires_in: 3600,
        user: { id: "user-1", email: "user@example.com" },
      }),
      { status: 200 },
    );
  }
  if (url.includes("/auth/v1/user")) {
    return new Response(JSON.stringify({ id: "user-1", email: "user@example.com" }), { status: 200 });
  }
  return new Response(null, { status: 404 });
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubEnv("VITE_SUPABASE_URL", SUPABASE_URL);
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", SUPABASE_KEY);
  latest = null;
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
  window.matchMedia = realMatchMedia;
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("callback URL helpers", () => {
  it("scopes the callback path exactly like the consumer", () => {
    expect(isWebOAuthCallbackPath("/auth/callback")).toBe(true);
    expect(isWebOAuthCallbackPath("/auth/callback/")).toBe(false);
    expect(isWebOAuthCallbackPath("/Auth/Callback")).toBe(false);
    expect(isWebOAuthCallbackPath("/auth/callback/extra")).toBe(false);
    expect(isWebOAuthCallbackPath("/")).toBe(false);
  });

  it("detects unconsumed callback params exactly when the consumer would act", () => {
    const cases: Array<[string, boolean]> = [
      ["/auth/callback", false],
      ["/auth/callback?keep=visible", false],
      ["/auth/callback?code=abc", true],
      ["/auth/callback?code=%20%20", false], // whitespace-only: the consumer returns null without scrubbing
      ["/auth/callback?code=", false], // an empty code on its own carries no auth material
      ["/auth/callback?code=&code=", true], // duplicate codes, both empty: ambiguous, the consumer rejects
      ["/auth/callback?code=abc&code=", true], // mixed empty duplicate
      ["/auth/callback#code=abc", true],
      ["/auth/callback#code=&code=", true],
      ["/auth/callback?error=access_denied", true],
      ["/auth/callback?error=", false], // an empty error on its own: the consumer returns null
      ["/auth/callback#error=server_error", true],
      ["/auth/callback?error_description=Nope", true],
      ["/auth/callback?error_code=invalid_grant", true], // malformed: sensitive param, no usable code or error
      ["/auth/callback?state=foo&code=&access_token=secret", true], // malformed: tokens beside an empty code
      ["/auth/callback?access_token=secret", true],
      ["/auth/callback#access_token=secret", true],
      ["/auth/callback?state=foo", true],
      ["/auth/callback?refresh_token=secret#expires_in=3600", true],
      ["/other?code=abc", false],
      ["/other?state=foo&access_token=secret", false], // sensitive keys outside the dedicated path never count
      ["/auth/callback/?code=abc", false],
    ];
    for (const [url, expected] of cases) {
      window.history.replaceState(null, "", url);
      expect(urlCarriesWebOAuthCallback(), url).toBe(expected);
    }
  });

  it("agrees with consumeWebOAuthCallback on every URL shape, malformed ones included", () => {
    const urls = [
      "/auth/callback",
      "/auth/callback?keep=visible",
      "/auth/callback?keep=visible#keep_hash=visible",
      "/auth/callback?code=abc",
      "/auth/callback?code=",
      "/auth/callback?code=%20%20",
      "/auth/callback?code=&code=",
      "/auth/callback?code=abc&code=",
      "/auth/callback?code=abc#code=",
      "/auth/callback#code=abc",
      "/auth/callback#code=&code=",
      "/auth/callback?error=access_denied",
      "/auth/callback?error=",
      "/auth/callback#error=server_error",
      "/auth/callback?error_description=Nope",
      "/auth/callback?error_description=",
      "/auth/callback?error_code=invalid_grant",
      "/auth/callback?state=foo",
      "/auth/callback?state=foo&code=&access_token=secret",
      "/auth/callback?access_token=secret",
      "/auth/callback#access_token=secret",
      "/auth/callback?refresh_token=secret#expires_in=3600",
      "/auth/callback?provider_token=secret",
      "/auth/callback?type=magiclink",
      "/other?code=abc",
      "/other?state=foo&access_token=secret",
      "/auth/callback/?code=abc",
    ];
    for (const url of urls) {
      window.history.replaceState(null, "", url);
      const detected = urlCarriesWebOAuthCallback();
      // Re-set the URL (a consuming call scrubs it) and clear any verifier,
      // then ask the consumer itself whether it would act on this URL.
      window.history.replaceState(null, "", url);
      window.sessionStorage.clear();
      const consumed = consumeWebOAuthCallback() !== null;
      expect(detected, url).toBe(consumed);
    }
  });
});

describe("desktop web OAuth callback routing", () => {
  it("lets the auth layer consume the callback before routing rewrites it, then lands on the diary", async () => {
    storeWebOAuthVerifier("test-verifier", "google");
    const calls = mockFetch(tokenSuccess);
    await load("/auth/callback?code=auth-code-123&state=state-secret&keep=visible#expires_in=3600&keep_hash=visible");

    // The PKCE exchange only happens if consumeWebOAuthCallback still saw the
    // exact /auth/callback path: routing did not rewrite it out from under
    // the auth layer, and the code was exchanged exactly once.
    await flushUi(() => latest!.status === "authenticated" && !latest!.busy && latest!.view === "diary");
    expect(pkceCalls(calls)).toHaveLength(1);
    expect(pkceCalls(calls)[0].body?.auth_code).toBe("auth-code-123");
    expect(pkceCalls(calls)[0].body?.code_verifier).toBe("test-verifier");

    expect(latest!.view).toBe("diary");
    expect(readStoredSession()?.accessToken).toBe("test-access-token");
    expect(readWebOAuthVerifier()).toBeNull();

    // One canonicalizing rewrite off the callback path, keeping the params
    // the auth layer chose to leave and dropping everything sensitive.
    await flushUi(() => window.location.pathname === "/");
    expect(window.location.search).toBe("?keep=visible");
    expect(window.location.hash).toBe("#keep_hash=visible");
    expect(window.location.href).not.toContain("auth-code-123");
    expect(window.location.href).not.toContain("state-secret");
  });

  it("renders Sign-in with retry and no error when the provider cancel comes back", async () => {
    storeWebOAuthVerifier("test-verifier", "apple");
    const calls = mockFetch(tokenSuccess);
    await load(
      "/auth/callback?error=access_denied&error_description=User+canceled&keep=visible#refresh_token=hash-secret&keep_hash=visible",
    );

    await flushUi(() => window.location.pathname === "/you/signin");
    expect(latest!.view).toBe("signin");
    expect(latest!.signinMode).toBe("signin");
    expect(latest!.status).toBe("guest");
    expect(latest!.error).toBeNull();
    expect(calls).toHaveLength(0); // never exchanged
    expect(readStoredSession()).toBeNull();
    expect(readWebOAuthVerifier()).toBeNull();
    expect(window.location.search).toBe("?keep=visible");
    expect(window.location.hash).toBe("#keep_hash=visible");
    expect(window.location.href).not.toContain("access_denied");
    expect(window.location.href).not.toContain("hash-secret");
  });

  it("renders Sign-in with the provider error when the callback carries one", async () => {
    storeWebOAuthVerifier("test-verifier", "google");
    const calls = mockFetch(tokenSuccess);
    await load("/auth/callback?error=server_error&error_description=Down&keep=visible#keep_hash=visible");

    await flushUi(() => latest!.error !== null && window.location.pathname === "/you/signin");
    expect(latest!.view).toBe("signin");
    expect(latest!.error).toBe("Couldn't sign in with Google. Try again or use email.");
    expect(calls).toHaveLength(0);
    expect(readStoredSession()).toBeNull();
    expect(window.location.search).toBe("?keep=visible");
    expect(window.location.hash).toBe("#keep_hash=visible");
  });

  it("fails closed on Sign-in when the code arrives without its verifier", async () => {
    const calls = mockFetch(tokenSuccess);
    await load("/auth/callback?code=orphaned-code&state=state-secret&keep=visible#expires_in=3600&keep_hash=visible");

    await flushUi(() => latest!.error !== null && window.location.pathname === "/you/signin");
    expect(latest!.view).toBe("signin");
    expect(latest!.error).toBe("Your sign-in session expired. Please try again.");
    expect(calls).toHaveLength(0);
    expect(readStoredSession()).toBeNull();
    expect(window.location.href).not.toContain("orphaned-code");
    expect(window.location.href).not.toContain("state-secret");
  });

  it("stays on Sign-in with the provider message when the exchange is rejected", async () => {
    storeWebOAuthVerifier("test-verifier", "apple");
    const calls = mockFetch((url) =>
      url.includes("grant_type=pkce")
        ? new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 })
        : tokenSuccess(url),
    );
    await load("/auth/callback?code=rejected-code&keep=visible#keep_hash=visible");

    await flushUi(() => latest!.error !== null && !latest!.busy);
    expect(pkceCalls(calls)).toHaveLength(1);
    expect(latest!.view).toBe("signin");
    expect(latest!.error).toBe("Couldn't sign in with Apple. Try again or use email.");
    expect(readStoredSession()).toBeNull();
    await flushUi(() => window.location.pathname === "/you/signin");
  });

  it("consumes the callback exactly once under StrictMode and lands on the diary", async () => {
    storeWebOAuthVerifier("test-verifier", "apple");
    const calls = mockFetch(tokenSuccess);
    await load("/auth/callback?code=strict-code&keep=visible#keep_hash=visible", { strict: true });

    await flushUi(() => latest!.status === "authenticated" && !latest!.busy && latest!.view === "diary");
    expect(pkceCalls(calls)).toHaveLength(1);
    await flushUi(() => window.location.pathname === "/");
    expect(window.location.search).toBe("?keep=visible");
    expect(window.location.hash).toBe("#keep_hash=visible");
  });

  it("scrubs a malformed callback (tokens beside an empty code) before routing can canonicalize it", async () => {
    storeWebOAuthVerifier("test-verifier", "google");
    const calls = mockFetch(tokenSuccess);
    await load("/auth/callback?state=foo&code=&access_token=secret&keep=visible#expires_in=3600&keep_hash=visible");

    // The auth layer rejects the malformed response: no code exchange, ever.
    await flushUi(() => latest!.error !== null && window.location.pathname === "/you/signin");
    expect(latest!.view).toBe("signin");
    expect(latest!.status).toBe("guest");
    expect(latest!.error).toBe("Couldn't sign in with Google. Try again or use email.");
    expect(calls).toHaveLength(0);
    expect(readStoredSession()).toBeNull();
    expect(readWebOAuthVerifier()).toBeNull();

    // Every sensitive param is scrubbed and no secret leaked into the address
    // bar on the way; only the unrelated params survive the canonicalizing
    // rewrite off the callback path.
    expect(window.location.search).toBe("?keep=visible");
    expect(window.location.hash).toBe("#keep_hash=visible");
    expect(window.location.href).not.toContain("secret");
    expect(window.location.href).not.toContain("state=foo");
    expect(window.location.href).not.toContain("access_token");
    expect(window.location.href).not.toContain("code=");
  });

  it("rejects a bare error_code callback as malformed, with no token request", async () => {
    storeWebOAuthVerifier("test-verifier", "apple");
    const calls = mockFetch(tokenSuccess);
    await load("/auth/callback?error_code=invalid_grant&keep=visible#keep_hash=visible");

    await flushUi(() => latest!.error !== null && window.location.pathname === "/you/signin");
    expect(latest!.view).toBe("signin");
    expect(latest!.error).toBe("Couldn't sign in with Apple. Try again or use email.");
    expect(calls).toHaveLength(0);
    expect(readStoredSession()).toBeNull();
    expect(readWebOAuthVerifier()).toBeNull();
    expect(window.location.search).toBe("?keep=visible");
    expect(window.location.hash).toBe("#keep_hash=visible");
    expect(window.location.href).not.toContain("error_code");
    expect(window.location.href).not.toContain("invalid_grant");
  });

  it("rejects duplicate empty codes as malformed instead of canonicalizing them away", async () => {
    storeWebOAuthVerifier("test-verifier", "google");
    const calls = mockFetch(tokenSuccess);
    await load("/auth/callback?code=&code=&keep=visible");

    await flushUi(() => latest!.error !== null && window.location.pathname === "/you/signin");
    expect(latest!.view).toBe("signin");
    expect(latest!.error).toBe("Couldn't sign in with Google. Try again or use email.");
    expect(calls).toHaveLength(0);
    expect(readStoredSession()).toBeNull();
    expect(readWebOAuthVerifier()).toBeNull();
    expect(window.location.search).toBe("?keep=visible");
    expect(window.location.href).not.toContain("code=");
  });

  it("rejects a mixed empty duplicate code without exchanging either value", async () => {
    storeWebOAuthVerifier("test-verifier", "apple");
    const calls = mockFetch(tokenSuccess);
    await load("/auth/callback?code=abc&code=&keep=visible#keep_hash=visible");

    await flushUi(() => latest!.error !== null && window.location.pathname === "/you/signin");
    expect(latest!.view).toBe("signin");
    expect(latest!.error).toBe("Couldn't sign in with Apple. Try again or use email.");
    expect(pkceCalls(calls)).toHaveLength(0);
    expect(calls).toHaveLength(0);
    expect(readStoredSession()).toBeNull();
    expect(readWebOAuthVerifier()).toBeNull();
    expect(window.location.search).toBe("?keep=visible");
    expect(window.location.hash).toBe("#keep_hash=visible");
    expect(window.location.href).not.toContain("code=");
  });

  it("shows the generic failure and leaks no state when a malformed callback has no verifier", async () => {
    const calls = mockFetch(tokenSuccess);
    await load("/auth/callback?state=stolen-state&access_token=leaked-token&keep=visible");

    await flushUi(() => latest!.error !== null && window.location.pathname === "/you/signin");
    expect(latest!.view).toBe("signin");
    expect(latest!.status).toBe("guest");
    expect(latest!.error).toBe("Couldn’t complete sign-in. Please try again.");
    expect(calls).toHaveLength(0);
    expect(readStoredSession()).toBeNull();
    expect(window.location.search).toBe("?keep=visible");
    expect(window.location.href).not.toContain("stolen-state");
    expect(window.location.href).not.toContain("leaked-token");
    expect(window.location.href).not.toContain("access_token");
  });

  it("lets the web OAuth consumer own a hash-only implicit credential callback (apple): scrubbed, rejected, verifier cleared", async () => {
    const jwt = legacyEmailJwt();
    storeWebOAuthVerifier("test-verifier", "apple");
    const calls = mockFetch(tokenSuccess);
    await load(`/auth/callback#access_token=${jwt}&refresh_token=hash-refresh&expires_in=3600&token_type=bearer&type=signup&keep_hash=visible`);

    // The legacy email consumer is skipped on /auth/callback, so the web OAuth
    // consumer sees the hash credentials, rejects them as a malformed callback,
    // and clears the verifier. No legacy admission, no network call.
    await flushUi(() => latest!.error !== null && window.location.pathname === "/you/signin");
    expect(latest!.view).toBe("signin");
    expect(latest!.status).toBe("guest");
    expect(latest!.error).toBe("Couldn't sign in with Apple. Try again or use email.");
    expect(calls).toHaveLength(0);
    expect(readStoredSession()).toBeNull();
    expect(readWebOAuthVerifier()).toBeNull();

    // Hash credentials are scrubbed; unrelated fragment params survive.
    expect(window.location.hash).toBe("#keep_hash=visible");
    expect(window.location.href).not.toContain("access_token");
    expect(window.location.href).not.toContain("hash-refresh");
    expect(window.location.href).not.toContain(jwt);
  });

  it("lets the web OAuth consumer own a hash-only implicit credential callback (google): scrubbed, rejected, verifier cleared", async () => {
    const jwt = legacyEmailJwt();
    storeWebOAuthVerifier("test-verifier", "google");
    const calls = mockFetch(tokenSuccess);
    await load(`/auth/callback#access_token=${jwt}&refresh_token=hash-refresh&expires_in=3600&token_type=bearer&type=signup&keep_hash=visible`);

    await flushUi(() => latest!.error !== null && window.location.pathname === "/you/signin");
    expect(latest!.view).toBe("signin");
    expect(latest!.status).toBe("guest");
    expect(latest!.error).toBe("Couldn't sign in with Google. Try again or use email.");
    expect(calls).toHaveLength(0);
    expect(readStoredSession()).toBeNull();
    expect(readWebOAuthVerifier()).toBeNull();

    expect(window.location.hash).toBe("#keep_hash=visible");
    expect(window.location.href).not.toContain("access_token");
    expect(window.location.href).not.toContain("hash-refresh");
    expect(window.location.href).not.toContain(jwt);
  });

  it("shows the generic failure for a hash-only implicit credential callback with no verifier", async () => {
    const jwt = legacyEmailJwt();
    const calls = mockFetch(tokenSuccess);
    await load(`/auth/callback#access_token=${jwt}&refresh_token=hash-refresh&keep_hash=visible`);

    await flushUi(() => latest!.error !== null && window.location.pathname === "/you/signin");
    expect(latest!.view).toBe("signin");
    expect(latest!.status).toBe("guest");
    expect(latest!.error).toBe("Couldn’t complete sign-in. Please try again.");
    expect(calls).toHaveLength(0);
    expect(readStoredSession()).toBeNull();
    expect(window.location.hash).toBe("#keep_hash=visible");
    expect(window.location.href).not.toContain("access_token");
    expect(window.location.href).not.toContain(jwt);
  });

  it("keeps the mixed valid code+hash contract: the code is exchanged and hash tokens scrubbed", async () => {
    const jwt = legacyEmailJwt();
    storeWebOAuthVerifier("test-verifier", "google");
    const calls = mockFetch(tokenSuccess);
    await load(`/auth/callback?code=mixed-code-1&keep=visible#access_token=${jwt}&refresh_token=hash-refresh&keep_hash=visible`);

    // The web OAuth consumer owns the route: it sees the code in the query and
    // the hash tokens, scrubs everything sensitive, and exchanges the code.
    await flushUi(() => latest!.status === "authenticated" && !latest!.busy && latest!.view === "diary");
    expect(pkceCalls(calls)).toHaveLength(1);
    expect(pkceCalls(calls)[0].body?.auth_code).toBe("mixed-code-1");
    expect(pkceCalls(calls)[0].body?.code_verifier).toBe("test-verifier");
    expect(readStoredSession()?.accessToken).toBe("test-access-token");
    expect(readWebOAuthVerifier()).toBeNull();

    await flushUi(() => window.location.pathname === "/");
    expect(window.location.search).toBe("?keep=visible");
    expect(window.location.hash).toBe("#keep_hash=visible");
    expect(window.location.href).not.toContain("mixed-code-1");
    expect(window.location.href).not.toContain("access_token");
    expect(window.location.href).not.toContain(jwt);
  });

  it("keeps the real email link contract on a non-callback path: legacy consumer still admits it", async () => {
    const jwt = legacyEmailJwt();
    const calls = mockFetch((url) => {
      if (url.includes("/auth/v1/user")) {
        return new Response(JSON.stringify({ id: "user-99", email: "legacy@example.com" }), { status: 200 });
      }
      return new Response(null, { status: 404 });
    });
    await load(`/?tab=diary#access_token=${jwt}&refresh_token=r1&type=signup&foo=bar`);

    // The legacy email consumer still runs on non-callback paths.
    await flushUi(() => latest!.status === "authenticated" && !latest!.busy);
    expect(readStoredSession()?.accessToken).toBe(jwt);
    expect(calls.some((c) => c.url.includes("/auth/v1/user"))).toBe(true);
    expect(window.location.search).toBe("?tab=diary");
    expect(window.location.hash).toBe("#foo=bar");
  });
});

describe("mobile web OAuth callback routing", () => {
  it("renders Sign-in on a cancel and never writes the URL at phone width", async () => {
    storeWebOAuthVerifier("test-verifier", "apple");
    const calls = mockFetch(tokenSuccess);
    await load("/auth/callback?error=access_denied&keep=visible#keep_hash=visible", { wide: false });

    await flushUi(() => latest!.view === "signin" && window.location.search === "?keep=visible");
    expect(latest!.signinMode).toBe("signin");
    expect(latest!.error).toBeNull();
    expect(latest!.status).toBe("guest");
    expect(calls).toHaveLength(0);
    // Phone width keeps its own navigation: the URL is only scrubbed by the
    // auth layer, never rewritten by routing.
    expect(window.location.pathname).toBe("/auth/callback");
    expect(window.location.hash).toBe("#keep_hash=visible");
  });

  it("lands on the normal diary on an authenticated success", async () => {
    storeWebOAuthVerifier("test-verifier", "google");
    const calls = mockFetch(tokenSuccess);
    await load("/auth/callback?code=mobile-code&keep=visible", { wide: false });

    await flushUi(() => latest!.status === "authenticated" && !latest!.busy && latest!.view === "diary");
    expect(pkceCalls(calls)).toHaveLength(1);
    expect(latest!.view).toBe("diary");
    expect(readStoredSession()?.accessToken).toBe("test-access-token");
    expect(window.location.pathname).toBe("/auth/callback");
    expect(window.location.search).toBe("?keep=visible");
  });

  it("renders Sign-in with the error on a malformed callback at phone width, the URL only scrubbed", async () => {
    storeWebOAuthVerifier("test-verifier", "google");
    const calls = mockFetch(tokenSuccess);
    await load("/auth/callback?state=foo&code=&access_token=secret&keep=visible#keep_hash=visible", { wide: false });

    await flushUi(() => latest!.error !== null && window.location.search === "?keep=visible");
    expect(latest!.view).toBe("signin");
    expect(latest!.signinMode).toBe("signin");
    expect(latest!.status).toBe("guest");
    expect(latest!.error).toBe("Couldn't sign in with Google. Try again or use email.");
    expect(calls).toHaveLength(0);
    expect(readStoredSession()).toBeNull();
    expect(readWebOAuthVerifier()).toBeNull();
    // Phone width keeps its own navigation: the auth layer scrubbed the
    // params, routing never rewrote the path.
    expect(window.location.pathname).toBe("/auth/callback");
    expect(window.location.hash).toBe("#keep_hash=visible");
    expect(window.location.href).not.toContain("secret");
    expect(window.location.href).not.toContain("state=foo");
  });
});

describe("preserved behavior", () => {
  it("first-run onboarding still owns the screen on a callback URL", async () => {
    const calls = mockFetch(tokenSuccess);
    await load("/auth/callback?error=access_denied&keep=visible", { seed: false });

    await flushUi(() => window.location.search === "?keep=visible");
    expect(latest!.view).toBe("diary"); // not hijacked to Sign-in
    expect(latest!.status).toBe("guest");
    expect(calls).toHaveLength(0);
    // First-run pauses routing: the auth layer scrubbed the params, routing
    // never rewrote the path.
    expect(window.location.pathname).toBe("/auth/callback");
  });

  it("the native shell keeps its own navigation and screens", async () => {
    const calls = mockFetch(tokenSuccess);
    await load("/auth/callback?error=access_denied&keep=visible", { native: true });

    await flushUi(() => window.location.search === "?keep=visible");
    expect(latest!.view).toBe("diary");
    expect(calls).toHaveLength(0);
    expect(window.location.pathname).toBe("/auth/callback");
  });

  it("normal deep-link routing is unchanged", async () => {
    await load("/trends/iron");
    expect(latest!.view).toBe("nutrients");
    expect(window.location.pathname).toBe("/trends/iron");
  });

  it("without an AuthProvider above, a callback URL routes exactly as before", async () => {
    await load("/auth/callback?code=orphaned&keep=visible", { auth: false });
    await flushUi(() => window.location.pathname === "/");
    expect(latest!.view).toBe("diary");
    // No auth layer means no consumer: the old canonicalization applies and
    // the query string is kept, as it always was.
    expect(window.location.search).toBe("?code=orphaned&keep=visible");
  });

  it("without an AuthProvider above, a malformed callback URL routes exactly as before", async () => {
    await load("/auth/callback?state=foo&code=&access_token=secret&keep=visible", { auth: false });
    await flushUi(() => window.location.pathname === "/");
    expect(latest!.view).toBe("diary");
    // No auth layer means no consumer: routing canonicalizes and keeps the
    // query string untouched, as it always was — detection never scrubs.
    expect(window.location.search).toBe("?state=foo&code=&access_token=secret&keep=visible");
  });
});
