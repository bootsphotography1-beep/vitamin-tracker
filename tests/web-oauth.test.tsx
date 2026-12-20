import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, StrictMode, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SigninScreen } from "../src/components/SigninScreen";
import { onAnalyticsEvent, resetAnalyticsForTests, type AnalyticsRecord } from "../src/lib/analytics";
import {
  codeChallengeS256,
  createCodeVerifier,
} from "../src/lib/nativeAuth";
import {
  AUTH_SESSION_KEY,
  accessTokenHasAppleIdentity,
  accessTokenHasGoogleIdentity,
  consumeAuthCallbackFromUrl,
  readStoredSession,
} from "../src/lib/supabaseAuth";
import {
  clearWebOAuthVerifier,
  consumeWebOAuthCallback,
  readWebOAuthVerifier,
  scrubAuthParamsFromUrl,
  storeWebOAuthVerifier,
  WEB_OAUTH_CALLBACK_PATH,
  WEB_OAUTH_TTL_MS,
  WEB_OAUTH_VERIFIER_KEY,
} from "../src/lib/webOAuth";
import { AppStateProvider } from "../src/state/AppStateContext";
import { AuthProvider, useAuth } from "../src/state/AuthContext";

const SUPABASE_URL = "https://lunogrxfxqgvblyarchc.supabase.co";
const SUPABASE_KEY = "sb_publishable_testkey123456";

function renderInto(node: ReactNode): { host: HTMLElement; root: Root; unmount: () => void } {
  const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = environment.IS_REACT_ACT_ENVIRONMENT;
  environment.IS_REACT_ACT_ENVIRONMENT = true;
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
      environment.IS_REACT_ACT_ENVIRONMENT = previous;
    },
  };
}

function withProviders(node: ReactNode): ReactNode {
  return createElement(AuthProvider, null, createElement(AppStateProvider, null, node));
}

function AuthProbe() {
  const auth = useAuth();
  return createElement(
    "p",
    { "data-testid": "auth-probe" },
    JSON.stringify({
      status: auth.status,
      user: auth.user,
      busy: auth.busy,
      error: auth.error,
    }),
  );
}

function readAuthProbe(host: HTMLElement): {
  status: string;
  user: { id: string; email: string } | null;
  busy: boolean;
  error: string | null;
} {
  const raw = host.querySelector('[data-testid="auth-probe"]')?.textContent ?? "{}";
  return JSON.parse(raw);
}

function buttonByText(host: HTMLElement, label: string): HTMLButtonElement {
  const button = Array.from(host.querySelectorAll("button")).find(
    (el) => (el.textContent ?? "").trim() === label,
  );
  if (!button) throw new Error(`Missing button: ${label}`);
  return button as HTMLButtonElement;
}

async function flushUi(predicate: () => boolean): Promise<void> {
  await vi.waitFor(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(predicate()).toBe(true);
  });
}

function setUrl(url: string): void {
  window.history.replaceState(null, "", url);
}

let mounted: ReturnType<typeof renderInto> | null = null;

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  resetAnalyticsForTests();
  vi.stubEnv("VITE_SUPABASE_URL", SUPABASE_URL);
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", SUPABASE_KEY);
  setUrl("/");
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
  resetAnalyticsForTests();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
  setUrl("/");
});

describe("webOAuth verifier storage", () => {
  it("stores and reads a verifier from sessionStorage with provider and timestamp", () => {
    storeWebOAuthVerifier("test-verifier-abc", "apple");
    const stored = readWebOAuthVerifier();
    expect(stored).not.toBeNull();
    expect(stored!.verifier).toBe("test-verifier-abc");
    expect(stored!.provider).toBe("apple");
    expect(stored!.createdAt).toBeLessThanOrEqual(Date.now());
  });

  it("returns null when no verifier is stored", () => {
    expect(readWebOAuthVerifier()).toBeNull();
  });

  it("returns null when the verifier is past its TTL", () => {
    const expiredRecord = {
      verifier: "old-verifier",
      provider: "google",
      createdAt: Date.now() - WEB_OAUTH_TTL_MS - 1000,
    };
    sessionStorage.setItem(WEB_OAUTH_VERIFIER_KEY, JSON.stringify(expiredRecord));
    expect(readWebOAuthVerifier()).toBeNull();
  });

  it("returns null when the stored record is malformed", () => {
    sessionStorage.setItem(WEB_OAUTH_VERIFIER_KEY, "not-json");
    expect(readWebOAuthVerifier()).toBeNull();

    sessionStorage.setItem(WEB_OAUTH_VERIFIER_KEY, JSON.stringify({ verifier: 123 }));
    expect(readWebOAuthVerifier()).toBeNull();

    sessionStorage.setItem(WEB_OAUTH_VERIFIER_KEY, JSON.stringify({ verifier: "v", provider: "tiktok", createdAt: Date.now() }));
    expect(readWebOAuthVerifier()).toBeNull();
  });

  it("clears the verifier", () => {
    storeWebOAuthVerifier("test-verifier", "google");
    expect(readWebOAuthVerifier()).not.toBeNull();
    clearWebOAuthVerifier();
    expect(readWebOAuthVerifier()).toBeNull();
  });
});

describe("webOAuth URL scrubbing", () => {
  it("removes sensitive query params while preserving unrelated ones", () => {
    setUrl("/auth/callback?code=secret-code&state=xyz&tab=diary&error=access_denied&error_description=User+canceled&foo=bar");
    scrubAuthParamsFromUrl();
    expect(window.location.pathname).toBe("/auth/callback");
    expect(window.location.search).toBe("?tab=diary&foo=bar");
  });

  it("removes sensitive hash params while preserving unrelated ones", () => {
    setUrl("/some/path?tab=diary#access_token=secret&refresh_token=refresh&expires_in=3600&type=signup&foo=bar");
    scrubAuthParamsFromUrl();
    expect(window.location.pathname).toBe("/some/path");
    expect(window.location.search).toBe("?tab=diary");
    expect(window.location.hash).toBe("#foo=bar");
  });

  it("removes both query and hash sensitive params together", () => {
    setUrl("/auth/callback?code=abc&error=server_error#access_token=tok&refresh_token=ref&keep=me");
    scrubAuthParamsFromUrl();
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("#keep=me");
  });

  it("is a no-op when no sensitive params are present", () => {
    setUrl("/you/signin?tab=diary#section=account");
    scrubAuthParamsFromUrl();
    expect(window.location.pathname).toBe("/you/signin");
    expect(window.location.search).toBe("?tab=diary");
    expect(window.location.hash).toBe("#section=account");
  });

  it("cleans the URL entirely when only sensitive params are present", () => {
    setUrl("/auth/callback?code=abc&state=def");
    scrubAuthParamsFromUrl();
    expect(window.location.pathname).toBe("/auth/callback");
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("");
  });
});

describe("webOAuth callback consumption", () => {
  it("returns null when no OAuth callback params are present", () => {
    setUrl("/you/signin");
    expect(consumeWebOAuthCallback()).toBeNull();
  });

  it("returns null on non-callback paths even when ?code= is present (scoped to /auth/callback)", () => {
    storeWebOAuthVerifier("my-verifier", "apple");
    setUrl("/you/signin?code=should-not-be-consumed");
    expect(consumeWebOAuthCallback()).toBeNull();
    // URL is untouched: not our callback to scrub.
    expect(window.location.search).toBe("?code=should-not-be-consumed");
    // Verifier is NOT cleared: a non-callback path must not invalidate the attempt.
    expect(readWebOAuthVerifier()).not.toBeNull();
  });

  it("rejects duplicate code params as invalid_callback", () => {
    storeWebOAuthVerifier("my-verifier", "apple");
    setUrl("/auth/callback?code=abc&code=def");
    const result = consumeWebOAuthCallback();
    expect(result).toEqual({ kind: "error", reason: "invalid_callback", provider: "apple" });
    expect(window.location.search).toBe("");
    expect(readWebOAuthVerifier()).toBeNull();
  });

  it("rejects mixed code (query + fragment) as invalid_callback", () => {
    storeWebOAuthVerifier("my-verifier", "google");
    setUrl("/auth/callback?code=abc#code=def");
    const result = consumeWebOAuthCallback();
    expect(result).toEqual({ kind: "error", reason: "invalid_callback", provider: "google" });
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("");
  });

  it("rejects a malformed callback (empty code + other sensitive params): scrubs the URL and clears the verifier", () => {
    storeWebOAuthVerifier("my-verifier", "apple");
    setUrl("/auth/callback?code=&state=xyz&access_token=tok&foo=bar");

    const result = consumeWebOAuthCallback();
    expect(result).toEqual({ kind: "error", reason: "invalid_callback", provider: "apple" });
    // Sensitive params are scrubbed immediately; unrelated keys survive.
    expect(window.location.search).toBe("?foo=bar");
    // The verifier does not linger after a malformed callback.
    expect(readWebOAuthVerifier()).toBeNull();
  });

  it("rejects a bare error_code callback: scrubs the URL and clears the verifier", () => {
    storeWebOAuthVerifier("my-verifier", "google");
    setUrl("/auth/callback?error_code=unexpected_error");

    const result = consumeWebOAuthCallback();
    expect(result).toEqual({ kind: "error", reason: "invalid_callback", provider: "google" });
    expect(window.location.search).toBe("");
    expect(readWebOAuthVerifier()).toBeNull();
  });

  it("rejects sensitive hash params with no usable code or error on the callback path", () => {
    storeWebOAuthVerifier("my-verifier", "apple");
    setUrl("/auth/callback#state=xyz&access_token=tok&keep=me");

    const result = consumeWebOAuthCallback();
    expect(result).toEqual({ kind: "error", reason: "invalid_callback", provider: "apple" });
    expect(window.location.hash).toBe("#keep=me");
    expect(readWebOAuthVerifier()).toBeNull();
  });

  it("rejects a duplicate code when one value is empty (?code=abc&code=)", () => {
    storeWebOAuthVerifier("my-verifier", "apple");
    setUrl("/auth/callback?code=abc&code=");

    const result = consumeWebOAuthCallback();
    expect(result).toEqual({ kind: "error", reason: "invalid_callback", provider: "apple" });
    expect(window.location.search).toBe("");
    expect(readWebOAuthVerifier()).toBeNull();
  });

  it("rejects duplicate empty codes (?code=&code=) instead of silently ignoring them", () => {
    storeWebOAuthVerifier("my-verifier", "apple");
    setUrl("/auth/callback?code=&code=");

    const result = consumeWebOAuthCallback();
    expect(result).toEqual({ kind: "error", reason: "invalid_callback", provider: "apple" });
    expect(window.location.search).toBe("");
    expect(readWebOAuthVerifier()).toBeNull();
  });

  it("leaves an empty code alone when it carries no other sensitive params", () => {
    storeWebOAuthVerifier("my-verifier", "apple");
    setUrl("/auth/callback?code=");

    expect(consumeWebOAuthCallback()).toBeNull();
    // Nothing sensitive to scrub, and the in-flight attempt is not invalidated.
    expect(readWebOAuthVerifier()).not.toBeNull();
  });

  it("leaves unrelated query and hash keys on the callback path untouched", () => {
    storeWebOAuthVerifier("my-verifier", "apple");
    setUrl("/auth/callback?tab=diary#section=account");

    expect(consumeWebOAuthCallback()).toBeNull();
    expect(window.location.search).toBe("?tab=diary");
    expect(window.location.hash).toBe("#section=account");
    expect(readWebOAuthVerifier()).not.toBeNull();
  });

  it("handles provider error in the URL fragment", () => {
    storeWebOAuthVerifier("my-verifier", "apple");
    setUrl("/auth/callback#error=access_denied&error_description=User+canceled");
    const result = consumeWebOAuthCallback();
    expect(result).toEqual({ kind: "canceled", provider: "apple" });
    expect(window.location.hash).toBe("");
    expect(readWebOAuthVerifier()).toBeNull();
  });

  it("handles non-access_denied provider error in the URL fragment", () => {
    storeWebOAuthVerifier("my-verifier", "google");
    setUrl("/auth/callback#error=server_error&error_description=Provider+unavailable");
    const result = consumeWebOAuthCallback();
    expect(result).toEqual({ kind: "error", reason: "provider_error", provider: "google" });
    expect(window.location.hash).toBe("");
  });

  it("scubs provider_token and provider_refresh_token from query and fragment", () => {
    storeWebOAuthVerifier("my-verifier", "apple");
    setUrl("/auth/callback?code=abc&provider_token=pt&provider_refresh_token=prt#provider_token=pt2&keep=me");
    const result = consumeWebOAuthCallback();
    expect(result?.kind).toBe("success");
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("#keep=me");
  });

  it("consumes a success callback: returns code + verifier, scrubs URL, clears verifier", () => {
    storeWebOAuthVerifier("my-verifier", "apple");
    setUrl("/auth/callback?code=auth-code-123&unrelated=keep");

    const result = consumeWebOAuthCallback();
    expect(result).toEqual({
      kind: "success",
      code: "auth-code-123",
      verifier: "my-verifier",
      provider: "apple",
    });
    // URL is scrubbed.
    expect(window.location.search).toBe("?unrelated=keep");
    // Verifier is single-use: cleared after consumption.
    expect(readWebOAuthVerifier()).toBeNull();
  });

  it("treats access_denied as a clean cancellation", () => {
    storeWebOAuthVerifier("my-verifier", "google");
    setUrl("/auth/callback?error=access_denied&error_description=User+canceled");

    const result = consumeWebOAuthCallback();
    expect(result).toEqual({ kind: "canceled", provider: "google" });
    expect(window.location.search).toBe("");
    expect(readWebOAuthVerifier()).toBeNull();
  });

  it("treats other provider errors as errors", () => {
    storeWebOAuthVerifier("my-verifier", "apple");
    setUrl("/auth/callback?error=server_error&error_description=Provider+unavailable");

    const result = consumeWebOAuthCallback();
    expect(result).toEqual({ kind: "error", reason: "provider_error", provider: "apple" });
    expect(window.location.search).toBe("");
    expect(readWebOAuthVerifier()).toBeNull();
  });

  it("rejects a code callback when no verifier is stored (missing_verifier)", () => {
    setUrl("/auth/callback?code=orphaned-code");

    const result = consumeWebOAuthCallback();
    expect(result).toEqual({ kind: "error", reason: "missing_verifier", provider: null });
    expect(window.location.search).toBe("");
  });

  it("rejects a code callback when the verifier is expired", () => {
    const expiredRecord = {
      verifier: "old-verifier",
      provider: "google",
      createdAt: Date.now() - WEB_OAUTH_TTL_MS - 1000,
    };
    sessionStorage.setItem(WEB_OAUTH_VERIFIER_KEY, JSON.stringify(expiredRecord));
    setUrl("/auth/callback?code=stale-code");

    const result = consumeWebOAuthCallback();
    expect(result).toEqual({ kind: "error", reason: "expired_verifier", provider: "google" });
    expect(readWebOAuthVerifier()).toBeNull();
  });

  it("treats error_description without an error code as a provider error", () => {
    storeWebOAuthVerifier("my-verifier", "apple");
    setUrl("/auth/callback?error_description=Something+went+wrong");

    const result = consumeWebOAuthCallback();
    expect(result).toEqual({ kind: "error", reason: "provider_error", provider: "apple" });
  });

  it("a replayed callback after consumption finds no verifier", () => {
    storeWebOAuthVerifier("my-verifier", "apple");
    setUrl("/auth/callback?code=auth-code-123");

    const first = consumeWebOAuthCallback();
    expect(first?.kind).toBe("success");

    // Simulate a replay: same URL again.
    setUrl("/auth/callback?code=auth-code-123");
    const second = consumeWebOAuthCallback();
    expect(second).toEqual({ kind: "error", reason: "missing_verifier", provider: null });
  });
});

describe("web OAuth integration: SigninScreen + AuthContext", () => {
  it("starts a web PKCE flow: stores verifier, redirects to /auth/callback with S256 challenge", async () => {
    const assignSpy = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        ...originalLocation,
        origin: originalLocation.origin,
        pathname: originalLocation.pathname,
        protocol: originalLocation.protocol,
        assign: assignSpy,
      },
    });

    try {
      mounted = renderInto(withProviders(createElement(SigninScreen)));

      await act(async () => {
        buttonByText(mounted!.host, "Continue with Apple").click();
      });
      await flushUi(() => assignSpy.mock.calls.length === 1);

      const redirectUrl = new URL(assignSpy.mock.calls[0][0] as string);
      expect(redirectUrl.origin).toBe(SUPABASE_URL);
      expect(redirectUrl.pathname).toBe("/auth/v1/authorize");
      expect(redirectUrl.searchParams.get("provider")).toBe("apple");
      expect(redirectUrl.searchParams.get("redirect_to")).toBe(
        `${originalLocation.origin}${WEB_OAUTH_CALLBACK_PATH}`,
      );
      expect(redirectUrl.searchParams.get("code_challenge_method")).toBe("s256");

      const sentChallenge = redirectUrl.searchParams.get("code_challenge")!;
      const stored = readWebOAuthVerifier();
      expect(stored).not.toBeNull();
      expect(stored!.provider).toBe("apple");
      await expect(codeChallengeS256(stored!.verifier)).resolves.toBe(sentChallenge);
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      });
    }
  });

  it("completes a web Google PKCE sign-in end-to-end: callback → code exchange → session", async () => {
    const events: AnalyticsRecord[] = [];
    const unsubscribe = onAnalyticsEvent((record) => events.push(record));

    // Step 1: simulate the verifier being stored (as if the user clicked the button).
    const verifier = createCodeVerifier();
    storeWebOAuthVerifier(verifier, "google");

    // Step 2: simulate the provider redirecting back with a code.
    setUrl("/auth/callback?code=google-auth-code-42");

    const fetchCalls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
        fetchCalls.push({ url, body });
        if (url.includes("/auth/v1/token?grant_type=pkce")) {
          return new Response(
            JSON.stringify({
              access_token: "google-access-jwt",
              refresh_token: "google-refresh-1",
              expires_in: 3600,
              user: { id: "google-uid-1", email: "user@gmail.com" },
            }),
            { status: 200 },
          );
        }
        if (url.includes("/auth/v1/user")) {
          return new Response(JSON.stringify({ id: "google-uid-1", email: "user@gmail.com" }), { status: 200 });
        }
        return new Response(null, { status: 404 });
      }),
    );

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen), createElement(AuthProbe))),
    );

    await flushUi(() => readAuthProbe(mounted!.host).status === "authenticated" && !readAuthProbe(mounted!.host).busy);

    expect(readAuthProbe(mounted.host).user).toMatchObject({ id: "google-uid-1", email: "user@gmail.com" });
    expect(readStoredSession()?.accessToken).toBe("google-access-jwt");

    // The PKCE exchange was made with the stored verifier.
    const pkceCall = fetchCalls.find((c) => c.url.includes("grant_type=pkce"));
    expect(pkceCall?.body?.auth_code).toBe("google-auth-code-42");
    expect(pkceCall?.body?.code_verifier).toBe(verifier);

    // URL was scrubbed of the code.
    expect(window.location.search).toBe("");

    // Verifier was consumed.
    expect(readWebOAuthVerifier()).toBeNull();

    // Analytics: succeeded event with no sensitive values.
    const oauthEvents = events.filter((e) => e.event.startsWith("auth_oauth_"));
    expect(oauthEvents.map((e) => e.event)).toContain("auth_oauth_succeeded");
    const serialized = JSON.stringify(oauthEvents);
    expect(serialized).not.toContain("google-auth-code-42");
    expect(serialized).not.toContain(verifier);
    expect(serialized).not.toContain("google-access-jwt");
    expect(serialized).not.toContain("user@gmail.com");
    unsubscribe();
  });

  it("handles access_denied cancellation on callback: no error, no session, canceled event", async () => {
    const events: AnalyticsRecord[] = [];
    const unsubscribe = onAnalyticsEvent((record) => events.push(record));

    storeWebOAuthVerifier("my-verifier", "apple");
    setUrl("/auth/callback?error=access_denied&error_description=User+canceled");

    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen), createElement(AuthProbe))),
    );

    await flushUi(() => !readAuthProbe(mounted!.host).busy);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(readStoredSession()).toBeNull();
    expect(readAuthProbe(mounted.host).status).toBe("guest");
    expect(readAuthProbe(mounted.host).error).toBeNull();
    expect(window.location.search).toBe("");

    const canceled = events.filter((e) => e.event === "auth_oauth_canceled");
    expect(canceled).toHaveLength(1);
    expect(canceled[0].properties).toMatchObject({ provider: "apple", platform: "web" });
    unsubscribe();
  });

  it("shows an error when the callback has a missing verifier (e.g. different tab)", async () => {
    setUrl("/auth/callback?code=orphaned-code");

    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen), createElement(AuthProbe))),
    );

    await flushUi(() => readAuthProbe(mounted!.host).error !== null && !readAuthProbe(mounted!.host).busy);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(readStoredSession()).toBeNull();
    expect(readAuthProbe(mounted.host).error).toBe("Your sign-in session expired. Please try again.");
    expect(window.location.search).toBe("");
  });

  it("shows an error when the verifier has expired", async () => {
    const expiredRecord = {
      verifier: "old-verifier",
      provider: "google",
      createdAt: Date.now() - WEB_OAUTH_TTL_MS - 1000,
    };
    sessionStorage.setItem(WEB_OAUTH_VERIFIER_KEY, JSON.stringify(expiredRecord));
    setUrl("/auth/callback?code=stale-code");

    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen), createElement(AuthProbe))),
    );

    await flushUi(() => readAuthProbe(mounted!.host).error !== null && !readAuthProbe(mounted!.host).busy);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(readStoredSession()).toBeNull();
    expect(readAuthProbe(mounted.host).error).toBe("Your sign-in session expired. Please try again.");
  });

  it("shows the provider's failure message when the code exchange is rejected", async () => {
    storeWebOAuthVerifier("my-verifier", "apple");
    setUrl("/auth/callback?code=rejected-code");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ error: "invalid_grant", error_description: "invalid flow state" }), { status: 400 }),
      ),
    );

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen), createElement(AuthProbe))),
    );

    await flushUi(() => readAuthProbe(mounted!.host).error !== null && !readAuthProbe(mounted!.host).busy);

    expect(readStoredSession()).toBeNull();
    expect(readAuthProbe(mounted.host).error).toBe("Couldn't sign in with Apple. Try again or use email.");
  });

  it("a stale completion cannot resurrect a session after sign-out invalidates the verifier", async () => {
    // Simulate: user starts web OAuth, then signs out (or deletes account) before the callback arrives.
    storeWebOAuthVerifier("stale-verifier", "google");
    clearWebOAuthVerifier(); // sign-out invalidates the in-flight attempt

    // The provider eventually redirects back with a code.
    setUrl("/auth/callback?code=stale-code");

    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen), createElement(AuthProbe))),
    );

    await flushUi(() => readAuthProbe(mounted!.host).error !== null && !readAuthProbe(mounted!.host).busy);

    // No token exchange was attempted: the verifier is gone.
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(readStoredSession()).toBeNull();
    expect(readAuthProbe(mounted.host).status).toBe("guest");
  });

  it("consumes the callback only once under StrictMode double-mount", async () => {
    const verifier = createCodeVerifier();
    storeWebOAuthVerifier(verifier, "apple");
    setUrl("/auth/callback?code=strict-mode-code");

    let pkceCallCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("grant_type=pkce")) {
          pkceCallCount++;
          return new Response(
            JSON.stringify({
              access_token: "apple-access-jwt",
              refresh_token: "apple-refresh-1",
              expires_in: 3600,
              user: { id: "apple-uid-1", email: "apple@example.com" },
            }),
            { status: 200 },
          );
        }
        if (url.includes("/auth/v1/user")) {
          return new Response(JSON.stringify({ id: "apple-uid-1", email: "apple@example.com" }), { status: 200 });
        }
        return new Response(null, { status: 404 });
      }),
    );

    // Wrap in StrictMode to simulate double-mounting.
    mounted = renderInto(
      createElement(
        StrictMode,
        null,
        withProviders(createElement("div", null, createElement(SigninScreen), createElement(AuthProbe))),
      ),
    );

    await flushUi(() => readAuthProbe(mounted!.host).status === "authenticated" && !readAuthProbe(mounted!.host).busy);

    // The PKCE exchange happened exactly once despite StrictMode.
    expect(pkceCallCount).toBe(1);
    expect(readAuthProbe(mounted.host).status).toBe("authenticated");
  });

  it("preserves the legacy email hash callback alongside web OAuth scrubbing", async () => {
    // Legacy implicit-flow email verification link.
    const header = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const payload = btoa(
      JSON.stringify({
        sub: "user-99",
        email: "legacy@example.com",
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
    );
    const jwt = `${header}.${payload}.sig`;

    setUrl(`/?tab=diary#access_token=${jwt}&refresh_token=r1&type=signup&foo=bar`);

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/auth/v1/user")) {
          return new Response(JSON.stringify({ id: "user-99", email: "legacy@example.com" }), { status: 200 });
        }
        return new Response(null, { status: 404 });
      }),
    );

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen), createElement(AuthProbe))),
    );

    await flushUi(() => readAuthProbe(mounted!.host).status === "authenticated" && !readAuthProbe(mounted!.host).busy);

    expect(readAuthProbe(mounted.host).user).toMatchObject({ id: "user-99", email: "legacy@example.com" });
    // Unrelated query params and hash fragments are preserved.
    expect(window.location.search).toBe("?tab=diary");
    expect(window.location.hash).toBe("#foo=bar");
  });

  it("sign-out clears the session and invalidates any in-flight web OAuth verifier", async () => {
    // First, establish a session.
    const verifier = createCodeVerifier();
    storeWebOAuthVerifier(verifier, "google");
    setUrl("/auth/callback?code=initial-code");

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("grant_type=pkce")) {
          return new Response(
            JSON.stringify({
              access_token: "google-access-1",
              refresh_token: "google-refresh-1",
              expires_in: 3600,
              user: { id: "google-uid-1", email: "user@gmail.com" },
            }),
            { status: 200 },
          );
        }
        if (url.includes("/auth/v1/user")) {
          return new Response(JSON.stringify({ id: "google-uid-1", email: "user@gmail.com" }), { status: 200 });
        }
        if (url.includes("/auth/v1/logout")) {
          return new Response(null, { status: 204 });
        }
        return new Response(null, { status: 404 });
      }),
    );

    function SignOutButton() {
      const auth = useAuth();
      return createElement("button", { type: "button", onClick: () => void auth.signOut() }, "Sign out now");
    }

    mounted = renderInto(
      withProviders(
        createElement("div", null, createElement(SigninScreen), createElement(SignOutButton), createElement(AuthProbe)),
      ),
    );

    await flushUi(() => readAuthProbe(mounted!.host).status === "authenticated" && !readAuthProbe(mounted!.host).busy);
    expect(readStoredSession()).not.toBeNull();

    // Start a new web OAuth attempt (stores a fresh verifier).
    storeWebOAuthVerifier("pending-verifier", "apple");
    expect(readWebOAuthVerifier()).not.toBeNull();

    // Sign out.
    await act(async () => {
      buttonByText(mounted!.host, "Sign out now").click();
    });
    await flushUi(() => readAuthProbe(mounted!.host).status === "guest" && !readAuthProbe(mounted!.host).busy);

    expect(readStoredSession()).toBeNull();
    // The in-flight verifier was invalidated by sign-out.
    expect(readWebOAuthVerifier()).toBeNull();
  });

  it("session persists across reload (stored in localStorage)", async () => {
    const verifier = createCodeVerifier();
    storeWebOAuthVerifier(verifier, "google");
    setUrl("/auth/callback?code=persist-code");

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("grant_type=pkce")) {
          return new Response(
            JSON.stringify({
              access_token: "persisted-access",
              refresh_token: "persisted-refresh",
              expires_in: 3600,
              user: { id: "persist-uid", email: "persist@example.com" },
            }),
            { status: 200 },
          );
        }
        if (url.includes("/auth/v1/user")) {
          return new Response(JSON.stringify({ id: "persist-uid", email: "persist@example.com" }), { status: 200 });
        }
        return new Response(null, { status: 404 });
      }),
    );

    // First mount: sign in via callback.
    mounted = renderInto(
      withProviders(createElement("div", null, createElement(AuthProbe))),
    );
    await flushUi(() => readAuthProbe(mounted!.host).status === "authenticated");
    expect(readStoredSession()?.accessToken).toBe("persisted-access");
    mounted.unmount();
    mounted = null;

    // Simulate reload: clear the URL (already scrubbed), keep localStorage.
    setUrl("/");

    // Second mount: session is restored from localStorage.
    mounted = renderInto(
      withProviders(createElement("div", null, createElement(AuthProbe))),
    );
    await flushUi(() => readAuthProbe(mounted!.host).status === "authenticated" && !readAuthProbe(mounted!.host).busy);
    expect(readAuthProbe(mounted.host).user).toMatchObject({ id: "persist-uid", email: "persist@example.com" });
  });

  it("a delayed token exchange cannot resurrect a session after sign-out (generation guard)", async () => {
    // Simulate: callback arrives, code exchange starts, but the user signs out
    // before the exchange response lands. The late response must NOT persist
    // a session or set auth state.
    const verifier = createCodeVerifier();
    storeWebOAuthVerifier(verifier, "google");
    setUrl("/auth/callback?code=delayed-code");

    let resolveExchange: (response: Response) => void = () => {};
    const exchangePromise = new Promise<Response>((resolve) => { resolveExchange = resolve; });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("grant_type=pkce")) {
          return exchangePromise; // delayed response
        }
        if (url.includes("/auth/v1/user")) {
          return new Response(JSON.stringify({ id: "delayed-uid", email: "delayed@example.com" }), { status: 200 });
        }
        if (url.includes("/auth/v1/logout")) {
          return new Response(null, { status: 204 });
        }
        return new Response(null, { status: 404 });
      }),
    );

    function SignOutButton() {
      const auth = useAuth();
      return createElement("button", { type: "button", onClick: () => void auth.signOut() }, "Sign out now");
    }

    mounted = renderInto(
      withProviders(
        createElement("div", null, createElement(SigninScreen), createElement(SignOutButton), createElement(AuthProbe)),
      ),
    );

    // Wait for the exchange to be in flight (busy = true).
    await flushUi(() => readAuthProbe(mounted!.host).busy === true);

    // Sign out while the exchange is still pending.
    await act(async () => {
      buttonByText(mounted!.host, "Sign out now").click();
    });
    await flushUi(() => readAuthProbe(mounted!.host).status === "guest" && !readAuthProbe(mounted!.host).busy);
    expect(readStoredSession()).toBeNull();

    // Now the delayed exchange response arrives.
    await act(async () => {
      resolveExchange(
        new Response(
          JSON.stringify({
            access_token: "late-access-token",
            refresh_token: "late-refresh-token",
            expires_in: 3600,
            user: { id: "delayed-uid", email: "delayed@example.com" },
          }),
          { status: 200 },
        ),
      );
    });

    // Let the promise chain settle.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    // The late response must NOT have persisted a session or set auth state.
    expect(readStoredSession()).toBeNull();
    expect(readAuthProbe(mounted!.host).status).toBe("guest");
    expect(readAuthProbe(mounted!.host).user).toBeNull();
  });

  it("does not redirect when sessionStorage is unavailable (storage failure before redirect)", async () => {
    const assignSpy = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        ...originalLocation,
        origin: originalLocation.origin,
        pathname: originalLocation.pathname,
        protocol: originalLocation.protocol,
        assign: assignSpy,
      },
    });

    // Replace the global sessionStorage with one whose setItem always throws.
    const throwingStorage = {
      getItem: () => null,
      setItem: () => { throw new Error("QuotaExceededError"); },
      removeItem: () => {},
      clear: () => {},
      key: () => null,
      length: 0,
    };
    vi.stubGlobal("sessionStorage", throwingStorage);

    try {
      mounted = renderInto(
        withProviders(createElement("div", null, createElement(SigninScreen), createElement(AuthProbe))),
      );

      await act(async () => {
        buttonByText(mounted!.host, "Continue with Apple").click();
      });

      // Let the async code challenge + storage attempt settle.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });

      // No redirect happened.
      expect(assignSpy).not.toHaveBeenCalled();
      // An error is shown.
      expect(readAuthProbe(mounted!.host).error).toContain("storage");
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      });
    }
  });

  it("guards against a double web OAuth start (two taps in the same tick)", async () => {
    const assignSpy = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        ...originalLocation,
        origin: originalLocation.origin,
        pathname: originalLocation.pathname,
        protocol: originalLocation.protocol,
        assign: assignSpy,
      },
    });

    try {
      mounted = renderInto(withProviders(createElement(SigninScreen)));

      await act(async () => {
        const button = buttonByText(mounted!.host, "Continue with Apple");
        button.click();
        button.click();
      });

      // Let the async code challenge computation settle.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });

      // Only one redirect happened despite two clicks.
      expect(assignSpy.mock.calls.length).toBe(1);
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      });
    }
  });
});

/* ------------------------------------------------------------------ *
 * Callback ambiguity: /auth/callback must fail closed on mixed credentials
 * ------------------------------------------------------------------ */

function legacyEmailJwt(sub = "user-99", email = "legacy@example.com"): string {
  const header = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = btoa(JSON.stringify({ sub, email, exp: Math.floor(Date.now() / 1000) + 3600 }));
  return `${header}.${payload}.sig`;
}

describe("callback ambiguity: mixed credentials on /auth/callback fail closed", () => {
  it("consumeAuthCallbackFromUrl refuses a legacy email hash on /auth/callback and scrubs it", () => {
    const jwt = legacyEmailJwt();
    setUrl(`/auth/callback#access_token=${jwt}&refresh_token=r1&type=signup&foo=bar`);

    const result = consumeAuthCallbackFromUrl();
    expect(result).toBeNull();
    // Hash tokens are scrubbed; unrelated fragment params survive.
    expect(window.location.hash).toBe("#foo=bar");
    expect(window.location.pathname).toBe("/auth/callback");
  });

  it("consumeAuthCallbackFromUrl still admits a genuine legacy email hash on a non-callback path", () => {
    const jwt = legacyEmailJwt();
    setUrl(`/?tab=diary#access_token=${jwt}&refresh_token=r1&type=signup&foo=bar`);

    const result = consumeAuthCallbackFromUrl();
    expect(result).not.toBeNull();
    expect(result!.user.id).toBe("user-99");
    expect(result!.user.email).toBe("legacy@example.com");
    // Consumed tokens are scrubbed; unrelated params survive.
    expect(window.location.search).toBe("?tab=diary");
    expect(window.location.hash).toBe("#foo=bar");
  });

  it("a mixed URL (OAuth code in query + email tokens in hash) on /auth/callback admits neither", () => {
    const jwt = legacyEmailJwt();
    storeWebOAuthVerifier("my-verifier", "apple");
    setUrl(`/auth/callback?code=oauth-code-1#access_token=${jwt}&refresh_token=r1&type=signup`);

    // The legacy email consumer runs first and must refuse + scrub the hash.
    const legacy = consumeAuthCallbackFromUrl();
    expect(legacy).toBeNull();
    expect(window.location.hash).toBe("");

    // The web OAuth consumer then sees only the code (hash tokens already scrubbed).
    // It can proceed with the PKCE flow — but the email tokens are gone.
    const web = consumeWebOAuthCallback();
    expect(web?.kind).toBe("success");
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("");
  });

  it("scrubAuthParamsFromUrl removes access_token/refresh_token from the query string", () => {
    setUrl("/auth/callback?code=abc&access_token=query-token&refresh_token=query-refresh&tab=diary");
    scrubAuthParamsFromUrl();
    expect(window.location.search).toBe("?tab=diary");
  });

  it("consumeWebOAuthCallback scrubs query access/refresh tokens on a mixed callback", () => {
    storeWebOAuthVerifier("my-verifier", "google");
    setUrl("/auth/callback?code=abc&access_token=evil&refresh_token=evil2&foo=bar");
    const result = consumeWebOAuthCallback();
    expect(result?.kind).toBe("success");
    expect(window.location.search).toBe("?foo=bar");
  });

  it("a legacy email hash alone on /auth/callback (no OAuth params) is scrubbed and not admitted", () => {
    const jwt = legacyEmailJwt();
    setUrl(`/auth/callback#access_token=${jwt}&refresh_token=r1&expires_in=3600&token_type=bearer&type=signup`);

    // Legacy consumer refuses (wrong path) and scrubs.
    expect(consumeAuthCallbackFromUrl()).toBeNull();
    expect(window.location.hash).toBe("");

    // Web OAuth consumer sees no code and no error: nothing to consume.
    expect(consumeWebOAuthCallback()).toBeNull();
    expect(readStoredSession()).toBeNull();
  });
});

/* ------------------------------------------------------------------ *
 * Account identity label helpers (web context)
 * ------------------------------------------------------------------ */

function jwtWithAppMetadata(appMetadata: Record<string, unknown>): string {
  const header = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = btoa(JSON.stringify({ sub: "user-1", email: "u@example.test", exp: Math.floor(Date.now() / 1000) + 3600, app_metadata: appMetadata }));
  return `${header}.${payload}.sig`;
}

describe("accessTokenHasAppleIdentity / accessTokenHasGoogleIdentity (web)", () => {
  it("apple-only token", () => {
    const token = jwtWithAppMetadata({ provider: "apple", providers: ["apple"] });
    expect(accessTokenHasAppleIdentity(token)).toBe(true);
    expect(accessTokenHasGoogleIdentity(token)).toBe(false);
  });

  it("google-only token", () => {
    const token = jwtWithAppMetadata({ provider: "google", providers: ["google"] });
    expect(accessTokenHasAppleIdentity(token)).toBe(false);
    expect(accessTokenHasGoogleIdentity(token)).toBe(true);
  });

  it("both providers linked", () => {
    const token = jwtWithAppMetadata({ provider: "email", providers: ["email", "apple", "google"] });
    expect(accessTokenHasAppleIdentity(token)).toBe(true);
    expect(accessTokenHasGoogleIdentity(token)).toBe(true);
  });

  it("email-only account has neither", () => {
    const token = jwtWithAppMetadata({ provider: "email", providers: ["email"] });
    expect(accessTokenHasAppleIdentity(token)).toBe(false);
    expect(accessTokenHasGoogleIdentity(token)).toBe(false);
  });

  it("local tokens, empty strings, and missing app_metadata all return false", () => {
    expect(accessTokenHasAppleIdentity("local-acct-1")).toBe(false);
    expect(accessTokenHasGoogleIdentity("local-acct-1")).toBe(false);
    expect(accessTokenHasAppleIdentity("")).toBe(false);
    expect(accessTokenHasGoogleIdentity("")).toBe(false);
    const noMeta = `${btoa(JSON.stringify({ alg: "HS256" }))}.${btoa(JSON.stringify({ sub: "u1" }))}.sig`;
    expect(accessTokenHasAppleIdentity(noMeta)).toBe(false);
    expect(accessTokenHasGoogleIdentity(noMeta)).toBe(false);
  });

  it("providers as a non-array (e.g. a string) does not match", () => {
    const token = jwtWithAppMetadata({ provider: "email", providers: "apple" });
    expect(accessTokenHasAppleIdentity(token)).toBe(false);
    expect(accessTokenHasGoogleIdentity(token)).toBe(false);
  });
});
