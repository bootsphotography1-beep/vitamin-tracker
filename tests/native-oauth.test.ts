import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SigninScreen } from "../src/components/SigninScreen";
import { onAnalyticsEvent, resetAnalyticsForTests, type AnalyticsRecord } from "../src/lib/analytics";
import {
  codeChallengeS256,
  createCodeVerifier,
  isNativeIOS,
  MIKE_AUTH_PLUGIN_NAME,
  nativeAuthPlugin,
  randomNonce,
  sha256Hex,
  type MikeAuthPlugin,
} from "../src/lib/nativeAuth";
import {
  AUTH_SESSION_KEY,
  exchangePkceCode,
  nativeOAuthUrl,
  parseNativeOAuthCallback,
  readStoredSession,
  signInWithAppleIdToken,
  webOAuthUrl,
} from "../src/lib/supabaseAuth";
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

/** Type into the real controlled email and password inputs, then submit the sign-in form. */
async function submitEmailForm(host: HTMLElement, email: string, password: string): Promise<void> {
  const setValue = (input: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const emailInput = host.querySelector('input[type="email"]') as HTMLInputElement;
  const passwordInput = host.querySelector('input[type="password"]') as HTMLInputElement;
  await act(async () => {
    setValue(emailInput, email);
    setValue(passwordInput, password);
  });
  const form = passwordInput.closest("form") as HTMLFormElement;
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

function buttonByText(host: HTMLElement, label: string): HTMLButtonElement {
  const button = Array.from(host.querySelectorAll("button")).find(
    (el) => (el.textContent ?? "").trim() === label,
  );
  if (!button) throw new Error(`Missing button: ${label}`);
  return button as HTMLButtonElement;
}

function installCapacitor(options: { platform?: string; plugin?: MikeAuthPlugin | null }): void {
  const w = window as unknown as { Capacitor?: unknown };
  const cap: Record<string, unknown> = {
    Plugins: options.plugin ? { [MIKE_AUTH_PLUGIN_NAME]: options.plugin } : {},
  };
  if (options.platform !== undefined) cap.getPlatform = () => options.platform;
  w.Capacitor = cap;
}

function removeCapacitor(): void {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushUi(predicate: () => boolean): Promise<void> {
  await vi.waitFor(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(predicate()).toBe(true);
  });
}

let mounted: ReturnType<typeof renderInto> | null = null;

beforeEach(() => {
  window.localStorage.clear();
  removeCapacitor();
  resetAnalyticsForTests();
  vi.stubEnv("VITE_SUPABASE_URL", SUPABASE_URL);
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", SUPABASE_KEY);
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
  removeCapacitor();
  resetAnalyticsForTests();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("nativeAuth crypto, PKCE, and Capacitor bridge", () => {
  it("matches known SHA-256 vectors", async () => {
    await expect(sha256Hex("")).resolves.toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    await expect(sha256Hex("abc")).resolves.toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("matches the RFC 7636 Appendix B PKCE S256 test vector", async () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    await expect(codeChallengeS256(verifier)).resolves.toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("generates 32-byte hex nonces and valid 43-128 unreserved PKCE verifiers", () => {
    const n1 = randomNonce();
    const n2 = randomNonce();
    expect(n1).toMatch(/^[0-9a-f]{64}$/);
    expect(n2).toMatch(/^[0-9a-f]{64}$/);
    expect(n1).not.toBe(n2);

    const v1 = createCodeVerifier();
    const v2 = createCodeVerifier();
    expect(v1).toMatch(/^[A-Za-z0-9\-._~]{43,128}$/);
    expect(v2).toMatch(/^[A-Za-z0-9\-._~]{43,128}$/);
    expect(v1).not.toBe(v2);
  });

  it("exposes MikeAuth only on native iOS via window.Capacitor", () => {
    const fakePlugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => ({ canceled: true })),
      startWebAuth: vi.fn(async () => ({ canceled: true })),
    };

    expect(isNativeIOS()).toBe(false);
    expect(nativeAuthPlugin()).toBeNull();

    installCapacitor({ platform: "web", plugin: fakePlugin });
    expect(isNativeIOS()).toBe(false);
    expect(nativeAuthPlugin()).toBeNull();

    installCapacitor({ platform: "android", plugin: fakePlugin });
    expect(isNativeIOS()).toBe(false);
    expect(nativeAuthPlugin()).toBeNull();

    installCapacitor({ platform: "ios", plugin: fakePlugin });
    expect(isNativeIOS()).toBe(true);
    expect(nativeAuthPlugin()).toBe(fakePlugin);
  });
});

describe("supabaseAuth native OAuth URLs, callback parser, and token exchanges", () => {
  it("builds webOAuthUrl with origin/auth/callback redirect, PKCE S256 params, and Google select_account prompt", () => {
    const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
    const origin = window.location.origin;

    const googleBuilt = webOAuthUrl("google", challenge);
    expect(googleBuilt).toBe(
      `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(`${origin}/auth/callback`)}&code_challenge=${challenge}&code_challenge_method=s256&prompt=select_account`,
    );

    const appleBuilt = webOAuthUrl("apple", challenge);
    expect(appleBuilt).toBe(
      `${SUPABASE_URL}/auth/v1/authorize?provider=apple&redirect_to=${encodeURIComponent(`${origin}/auth/callback`)}&code_challenge=${challenge}&code_challenge_method=s256`,
    );

    // Empty challenge returns null.
    expect(webOAuthUrl("google", "")).toBeNull();
    expect(webOAuthUrl("google", "   ")).toBeNull();

    vi.stubEnv("VITE_SUPABASE_URL", "");
    expect(webOAuthUrl("google", challenge)).toBeNull();
  });

  it("builds nativeOAuthUrl with mike://auth-callback, PKCE S256 params, and Google select_account prompt", () => {
    const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
    const built = nativeOAuthUrl("google", challenge);
    expect(built).toBe(
      `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=mike%3A%2F%2Fauth-callback&code_challenge=${challenge}&code_challenge_method=s256&prompt=select_account`,
    );

    const appleBuilt = nativeOAuthUrl("apple", challenge);
    expect(appleBuilt).toBe(
      `${SUPABASE_URL}/auth/v1/authorize?provider=apple&redirect_to=mike%3A%2F%2Fauth-callback&code_challenge=${challenge}&code_challenge_method=s256`,
    );

    vi.stubEnv("VITE_SUPABASE_URL", "");
    expect(nativeOAuthUrl("google", challenge)).toBeNull();
  });

  it("parses callback codes and handles errors in query or fragment", () => {
    expect(parseNativeOAuthCallback("mike://auth-callback?code=abc-123&state=xyz")).toEqual({
      ok: true,
      code: "abc-123",
    });

    // access_denied is a user cancellation, not a failure.
    expect(
      parseNativeOAuthCallback(
        "mike://auth-callback?error=access_denied&error_description=User+canceled+access",
      ),
    ).toEqual({
      ok: false,
      canceled: true,
      error: "access_denied",
      errorDescription: "User canceled access",
    });

    expect(
      parseNativeOAuthCallback(
        "mike://auth-callback#error=server_error&error_description=Provider%20unavailable",
      ),
    ).toEqual({
      ok: false,
      canceled: false,
      error: "server_error",
      errorDescription: "Provider unavailable",
    });

    expect(parseNativeOAuthCallback("mike://auth-callback")).toEqual({
      ok: false,
      canceled: false,
      error: "missing_code",
    });

    expect(parseNativeOAuthCallback("https://example.com/auth?code=abc")).toEqual({
      ok: false,
      canceled: false,
      error: "invalid_callback",
    });
  });

  it("rejects duplicate or mixed codes and URLs with embedded userinfo", () => {
    // Duplicate code in query.
    expect(parseNativeOAuthCallback("mike://auth-callback?code=abc&code=def")).toEqual({
      ok: false,
      canceled: false,
      error: "invalid_callback",
    });

    // Code in both query and fragment (mixed).
    expect(parseNativeOAuthCallback("mike://auth-callback?code=abc#code=def")).toEqual({
      ok: false,
      canceled: false,
      error: "invalid_callback",
    });

    // Duplicate code in fragment.
    expect(parseNativeOAuthCallback("mike://auth-callback#code=abc&code=def")).toEqual({
      ok: false,
      canceled: false,
      error: "invalid_callback",
    });

    // Embedded userinfo (user:pass@host) is rejected.
    expect(parseNativeOAuthCallback("mike://user:pass@auth-callback?code=abc")).toEqual({
      ok: false,
      canceled: false,
      error: "invalid_callback",
    });

    // A single code in the fragment alone is still valid.
    expect(parseNativeOAuthCallback("mike://auth-callback#code=fragment-code")).toEqual({
      ok: true,
      code: "fragment-code",
    });
  });

  it("rejects duplicate codes when one value is empty, matching the web consumer", () => {
    // ?code=abc&code= — a valid code beside an empty duplicate in the query.
    expect(parseNativeOAuthCallback("mike://auth-callback?code=abc&code=")).toEqual({
      ok: false,
      canceled: false,
      error: "invalid_callback",
    });

    // ?code=abc#code= — code in query, empty code in fragment.
    expect(parseNativeOAuthCallback("mike://auth-callback?code=abc#code=")).toEqual({
      ok: false,
      canceled: false,
      error: "invalid_callback",
    });

    // #code=abc&code= — duplicate in fragment, one empty.
    expect(parseNativeOAuthCallback("mike://auth-callback#code=abc&code=")).toEqual({
      ok: false,
      canceled: false,
      error: "invalid_callback",
    });

    // ?code=&code= — both empty: still a duplicate, not missing_code.
    expect(parseNativeOAuthCallback("mike://auth-callback?code=&code=")).toEqual({
      ok: false,
      canceled: false,
      error: "invalid_callback",
    });

    // A single empty ?code= keeps its existing behavior: missing_code.
    expect(parseNativeOAuthCallback("mike://auth-callback?code=")).toEqual({
      ok: false,
      canceled: false,
      error: "missing_code",
    });

    // A single whitespace-only code also stays missing_code.
    expect(parseNativeOAuthCallback("mike://auth-callback?code=%20%20")).toEqual({
      ok: false,
      canceled: false,
      error: "missing_code",
    });
  });

  it("posts the exact id_token body and stores the session", async () => {
    const calls: Array<{ url: string; method?: string; body?: string; headers?: Record<string, string> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          url: String(input),
          method: init?.method,
          body: typeof init?.body === "string" ? init.body : undefined,
          headers: init?.headers as Record<string, string>,
        });
        return new Response(
          JSON.stringify({
            access_token: "access-apple-1",
            refresh_token: "refresh-apple-1",
            expires_in: 3600,
            user: { id: "user-apple-1", email: "apple@example.test" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const outcome = await signInWithAppleIdToken("apple-id-token-jwt", "raw-nonce-hex");
    expect(outcome.ok).toBe(true);
    expect(outcome.session?.user).toEqual({ id: "user-apple-1", email: "apple@example.test" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${SUPABASE_URL}/auth/v1/token?grant_type=id_token`);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].headers?.apikey).toBe(SUPABASE_KEY);
    expect(JSON.parse(calls[0].body!)).toEqual({
      provider: "apple",
      id_token: "apple-id-token-jwt",
      nonce: "raw-nonce-hex",
    });
    expect(readStoredSession()?.accessToken).toBe("access-apple-1");
  });

  it("posts the exact pkce body and stores the session", async () => {
    const calls: Array<{ url: string; method?: string; body?: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          url: String(input),
          method: init?.method,
          body: typeof init?.body === "string" ? init.body : undefined,
        });
        return new Response(
          JSON.stringify({
            access_token: "access-google-1",
            refresh_token: "refresh-google-1",
            expires_in: 3600,
            user: { id: "user-google-1", email: "google@example.test" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const outcome = await exchangePkceCode("code-999", "verifier-abc");
    expect(outcome.ok).toBe(true);
    expect(outcome.session?.user).toEqual({ id: "user-google-1", email: "google@example.test" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${SUPABASE_URL}/auth/v1/token?grant_type=pkce`);
    expect(calls[0].method).toBe("POST");
    expect(JSON.parse(calls[0].body!)).toEqual({
      auth_code: "code-999",
      code_verifier: "verifier-abc",
    });
    expect(readStoredSession()?.accessToken).toBe("access-google-1");
  });
});

describe("SigninScreen + AuthContext OAuth integration", () => {
  it("completes native Apple Sign-In, sets busy during sheet, tracks PII-free analytics, and finishes onboarding", async () => {
    const events: AnalyticsRecord[] = [];
    const unsubscribe = onAnalyticsEvent((record) => events.push(record));

    const deferred = createDeferred<Awaited<ReturnType<MikeAuthPlugin["signInWithApple"]>>>();
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(() => deferred.promise),
      startWebAuth: vi.fn(async () => ({ canceled: true })),
    };
    installCapacitor({ platform: "ios", plugin });

    const fetchCalls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
        fetchCalls.push({ url, body });
        if (url.includes("/auth/v1/user")) {
          return new Response(JSON.stringify({ id: "apple-uid-1", email: "hidden@privaterelay.appleid.com" }), {
            status: 200,
          });
        }
        return new Response(
          JSON.stringify({
            access_token: "apple-access-jwt",
            refresh_token: "apple-refresh-1",
            expires_in: 3600,
            user: { id: "apple-uid-1", email: "hidden@privaterelay.appleid.com" },
          }),
          { status: 200 },
        );
      }),
    );

    const onSuccess = vi.fn();
    mounted = renderInto(
      withProviders(
        createElement("div", null, createElement(SigninScreen, { onboarding: true, onSuccess }), createElement(AuthProbe)),
      ),
    );

    const appleBtn = buttonByText(mounted.host, "Continue with Apple");
    const googleBtn = buttonByText(mounted.host, "Continue with Google");

    await act(async () => {
      appleBtn.click();
    });
    await flushUi(() => (plugin.signInWithApple as ReturnType<typeof vi.fn>).mock.calls.length === 1);

    expect(readAuthProbe(mounted.host).busy).toBe(true);
    expect(appleBtn.disabled).toBe(true);
    expect(googleBtn.disabled).toBe(true);
    expect(plugin.signInWithApple).toHaveBeenCalledOnce();
    const sentHashedNonce = (plugin.signInWithApple as ReturnType<typeof vi.fn>).mock.calls[0][0].nonce as string;
    expect(sentHashedNonce).toMatch(/^[0-9a-f]{64}$/);

    await act(async () => {
      deferred.resolve({
        identityToken: "apple.id.jwt",
        authorizationCode: "apple-auth-code",
        user: "001122.appleuser",
        email: "hidden@privaterelay.appleid.com",
        givenName: "Ada",
        familyName: "Lovelace",
      });
    });
    await flushUi(() => !readAuthProbe(mounted!.host).busy);

    expect(readAuthProbe(mounted.host).busy).toBe(false);
    expect(readAuthProbe(mounted.host).status).toBe("authenticated");
    expect(readAuthProbe(mounted.host).error).toBeNull();
    expect(onSuccess).toHaveBeenCalledOnce();
    expect(window.localStorage.getItem(AUTH_SESSION_KEY)).toContain("apple-access-jwt");

    const tokenCall = fetchCalls.find((c) => c.url.includes("/auth/v1/token?grant_type=id_token"));
    expect(tokenCall?.body?.provider).toBe("apple");
    expect(tokenCall?.body?.id_token).toBe("apple.id.jwt");
    const rawNonce = String(tokenCall?.body?.nonce ?? "");
    expect(rawNonce).toMatch(/^[0-9a-f]{64}$/);
    expect(rawNonce).not.toBe(sentHashedNonce);
    await expect(sha256Hex(rawNonce)).resolves.toBe(sentHashedNonce);

    const oauthEvents = events.filter((e) => e.event.startsWith("auth_oauth_"));
    expect(oauthEvents.map((e) => e.event)).toEqual(["auth_oauth_started", "auth_oauth_succeeded"]);
    for (const ev of oauthEvents) {
      expect(ev.properties.provider).toBe("apple");
      expect(ev.properties.platform).toBe("ios");
    }
    const serialized = JSON.stringify(oauthEvents);
    expect(serialized).not.toContain("privaterelay");
    expect(serialized).not.toContain("apple.id.jwt");
    expect(serialized).not.toContain("Ada");
    expect(serialized).not.toContain("Lovelace");
    unsubscribe();
  });

  it("handles native Apple cancel with no error and no session", async () => {
    const events: AnalyticsRecord[] = [];
    const unsubscribe = onAnalyticsEvent((record) => events.push(record));

    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => ({ canceled: true })),
      startWebAuth: vi.fn(async () => ({ canceled: true })),
    };
    installCapacitor({ platform: "ios", plugin });

    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const onSuccess = vi.fn();
    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen, { onSuccess }), createElement(AuthProbe))),
    );

    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    await flushUi(() => (plugin.signInWithApple as ReturnType<typeof vi.fn>).mock.calls.length === 1 && !readAuthProbe(mounted!.host).busy);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(readStoredSession()).toBeNull();
    expect(readAuthProbe(mounted.host)).toEqual({
      status: "guest",
      user: null,
      busy: false,
      error: null,
    });
    expect(mounted.host.querySelector('[role="alert"]')).toBeNull();
    expect(events.filter((e) => e.event.startsWith("auth_oauth_")).map((e) => e.event)).toEqual([
      "auth_oauth_started",
      "auth_oauth_canceled",
    ]);
    unsubscribe();
  });

  it("shows Mike's Apple failure message when native Apple sign-in rejects", async () => {
    const events: AnalyticsRecord[] = [];
    const unsubscribe = onAnalyticsEvent((record) => events.push(record));

    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => {
        throw new Error("Authorization failed");
      }),
      startWebAuth: vi.fn(async () => ({ canceled: true })),
    };
    installCapacitor({ platform: "ios", plugin });

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen), createElement(AuthProbe))),
    );

    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    await flushUi(() => mounted!.host.querySelector('[role="alert"]') !== null && !readAuthProbe(mounted!.host).busy);

    expect(readStoredSession()).toBeNull();
    expect(readAuthProbe(mounted.host).busy).toBe(false);
    expect(mounted.host.querySelector('[role="alert"]')?.textContent).toBe(
      "Couldn't sign in with Apple. Try again or use email.",
    );
    expect(events.filter((e) => e.event.startsWith("auth_oauth_")).map((e) => e.event)).toEqual([
      "auth_oauth_started",
      "auth_oauth_failed",
    ]);
    expect(events.find((e) => e.event === "auth_oauth_failed")?.properties.reason).toBe("native_error");
    unsubscribe();
  });

  it("points to Settings when iOS reports no Apple Account (APPLE_ACCOUNT_UNAVAILABLE)", async () => {
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => {
        throw Object.assign(new Error("Sign in with Apple isn't available on this device."), { code: "APPLE_ACCOUNT_UNAVAILABLE" });
      }),
      startWebAuth: vi.fn(async () => ({ canceled: true })),
    };
    installCapacitor({ platform: "ios", plugin });

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen), createElement(AuthProbe))),
    );

    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    await flushUi(() => mounted!.host.querySelector('[role="alert"]') !== null && !readAuthProbe(mounted!.host).busy);

    expect(readStoredSession()).toBeNull();
    expect(mounted.host.querySelector('[role="alert"]')?.textContent).toBe(
      "Couldn't sign in with Apple. Check you're signed in to Apple in Settings, or use email.",
    );
  });

  it("opens only one native sheet when the button is tapped twice in the same tick", async () => {
    let finish: (value: { canceled: true }) => void = () => {};
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(() => new Promise<{ canceled: true }>((resolve) => { finish = resolve; })),
      startWebAuth: vi.fn(async () => ({ canceled: true })),
    };
    installCapacitor({ platform: "ios", plugin });

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen), createElement(AuthProbe))),
    );

    await act(async () => {
      const button = buttonByText(mounted!.host, "Continue with Apple");
      button.click();
      button.click();
    });
    // The plugin is invoked only after an async SHA-256 of the nonce: wait for that call, or `finish` is still the
    // no-op above and the cancel is lost (D2-R3: the flake under load).
    await vi.waitFor(() => expect(plugin.signInWithApple).toHaveBeenCalledTimes(1), { timeout: 3000 });
    await act(async () => {
      finish({ canceled: true });
    });
    await flushUi(() => !readAuthProbe(mounted!.host).busy);

    expect(plugin.signInWithApple).toHaveBeenCalledTimes(1);
    expect(mounted.host.querySelector('[role="alert"]')).toBeNull();
    expect(readAuthProbe(mounted.host).busy).toBe(false);
  });

  it("sends the reason and the iOS error codes on auth_oauth_failed for error 1000, with no error text", async () => {
    const events: AnalyticsRecord[] = [];
    const unsubscribe = onAnalyticsEvent((record) => events.push(record));
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => {
        throw Object.assign(new Error("Sign in with Apple isn't available on this device."), {
          code: "APPLE_ACCOUNT_UNAVAILABLE",
          data: { error_code: 1000, underlying_domain: "NSCocoaErrorDomain", underlying_code: 4 },
        });
      }),
      startWebAuth: vi.fn(async () => ({ canceled: true })),
    };
    installCapacitor({ platform: "ios", plugin });

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen), createElement(AuthProbe))),
    );
    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    await flushUi(() => mounted!.host.querySelector('[role="alert"]') !== null && !readAuthProbe(mounted!.host).busy);

    const failed = events.filter((e) => e.event === "auth_oauth_failed");
    expect(failed).toHaveLength(1);
    expect(failed[0].properties).toMatchObject({
      provider: "apple",
      platform: "ios",
      reason: "apple_account_unavailable",
      error_code: 1000,
      underlying_domain: "NSCocoaErrorDomain",
      underlying_code: 4,
      attempt: 1,
    });
    expect(JSON.stringify(failed)).not.toContain("isn't available");
    unsubscribe();
  });

  it("shows the Apple Account helper and a Continue without an account button under the error in onboarding", async () => {
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => {
        throw Object.assign(new Error("unavailable"), { code: "APPLE_ACCOUNT_UNAVAILABLE" });
      }),
      startWebAuth: vi.fn(async () => ({ canceled: true })),
    };
    installCapacitor({ platform: "ios", plugin });
    const onContinueAsGuest = vi.fn();

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen, { onboarding: true, onContinueAsGuest }), createElement(AuthProbe))),
    );
    expect(mounted.host.querySelector('[data-testid="signin-continue-without-account"]')).toBeNull();

    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    await flushUi(() => mounted!.host.querySelector('[role="alert"]') !== null && !readAuthProbe(mounted!.host).busy);

    expect(mounted.host.querySelector(".signin-apple-hint")?.textContent).toContain(
      "Sign in with Apple needs an Apple Account signed in (Settings).",
    );
    expect(mounted.host.querySelector(".signin-apple-prompt")).not.toBeNull();
    expect(buttonByText(mounted.host, "Sign in another way")).toBeTruthy();
    await act(async () => {
      buttonByText(mounted!.host, "Continue without an account").click();
    });
    expect(onContinueAsGuest).toHaveBeenCalledOnce();
  });

  it("a wrong email password in onboarding shows its own error, never the Apple prompt, guest button or another-way button", async () => {
    installCapacitor({ platform: "ios", plugin: null });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ error: "invalid_grant", error_description: "Invalid login credentials" }), { status: 400 }),
      ),
    );
    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen, { onboarding: true, initialMode: "signin", onContinueAsGuest: vi.fn() }), createElement(AuthProbe))),
    );

    await act(async () => {
      buttonByText(mounted!.host, "Use email instead").click();
    });
    await submitEmailForm(mounted.host, "ada@example.com", "wrong-password-123");
    await flushUi(() => mounted!.host.querySelector('[role="alert"]') !== null && !readAuthProbe(mounted!.host).busy);

    const alert = mounted.host.querySelector('[role="alert"]')?.textContent ?? "";
    expect(alert.length).toBeGreaterThan(0);
    expect(alert).not.toContain("Apple");
    expect(alert).not.toContain("Google");
    expect(mounted.host.querySelector(".signin-apple-prompt")).toBeNull();
    expect(mounted.host.querySelector('[data-testid="signin-continue-without-account"]')).toBeNull();
    expect(mounted.host.querySelector('[data-testid="signin-another-way"]')).toBeNull();
    expect(mounted.host.querySelector(".signin-apple-hint")).toBeNull();
  });

  it("after an Apple error, a wrong email password replaces it and the Apple prompt goes away", async () => {
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => {
        throw Object.assign(new Error("unavailable"), { code: "APPLE_ACCOUNT_UNAVAILABLE" });
      }),
      startWebAuth: vi.fn(async () => ({ canceled: true })),
    };
    installCapacitor({ platform: "ios", plugin });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ error: "invalid_grant", error_description: "Invalid login credentials" }), { status: 400 }),
      ),
    );
    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen, { onboarding: true, initialMode: "signin", onContinueAsGuest: vi.fn() }), createElement(AuthProbe))),
    );

    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    await flushUi(() => mounted!.host.querySelector(".signin-apple-prompt") !== null && !readAuthProbe(mounted!.host).busy);
    expect(mounted.host.querySelector(".signin-apple-prompt")).not.toBeNull();

    await act(async () => {
      buttonByText(mounted!.host, "Use email instead").click();
    });
    await submitEmailForm(mounted.host, "ada@example.com", "wrong-password-123");
    await flushUi(() => mounted!.host.querySelector(".signin-apple-prompt") === null && !readAuthProbe(mounted!.host).busy);

    const alert = mounted.host.querySelector('[role="alert"]')?.textContent ?? "";
    expect(alert.length).toBeGreaterThan(0);
    expect(alert).not.toContain("Apple");
    expect(mounted.host.querySelector('[data-testid="signin-continue-without-account"]')).toBeNull();
    expect(mounted.host.querySelector('[data-testid="signin-another-way"]')).toBeNull();
    expect(mounted.host.querySelector(".signin-apple-hint")).toBeNull();
  });

  it("offers a non-Apple error (Google) no Apple prompt and no guest button", async () => {
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => ({ canceled: true })),
      startWebAuth: vi.fn(async () => {
        throw new Error("Google web auth broke");
      }),
    };
    installCapacitor({ platform: "ios", plugin });

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen, { onboarding: true, onContinueAsGuest: vi.fn() }), createElement(AuthProbe))),
    );
    await act(async () => {
      buttonByText(mounted!.host, "Continue with Google").click();
    });
    await flushUi(() => mounted!.host.querySelector('[role="alert"]') !== null && !readAuthProbe(mounted!.host).busy);

    expect(mounted.host.querySelector('[role="alert"]')?.textContent).toBe("Couldn't sign in with Google. Try again or use email.");
    expect(mounted.host.querySelector(".signin-apple-prompt")).toBeNull();
    expect(mounted.host.querySelector('[data-testid="signin-continue-without-account"]')).toBeNull();
    expect(mounted.host.querySelector('[data-testid="signin-another-way"]')).toBeNull();
  });

  it("Sign in another way reveals the email form and puts focus in its first field", async () => {
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => {
        throw Object.assign(new Error("unavailable"), { code: "APPLE_ACCOUNT_UNAVAILABLE" });
      }),
      startWebAuth: vi.fn(async () => ({ canceled: true })),
    };
    installCapacitor({ platform: "ios", plugin });

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen, { onboarding: true, onContinueAsGuest: vi.fn() }), createElement(AuthProbe))),
    );
    const emailSection = mounted.host.querySelector('[data-testid="signin-account-card"]') as HTMLElement;
    expect(emailSection.hidden).toBe(true);

    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    await flushUi(() => mounted!.host.querySelector('[role="alert"]') !== null && !readAuthProbe(mounted!.host).busy);

    await act(async () => {
      buttonByText(mounted!.host, "Sign in another way").click();
    });
    expect(emailSection.hidden).toBe(false);
    expect(document.activeElement).toBe(emailSection.querySelector('input[type="email"]'));
  });

  it("ignores a second Apple tap after error 1000: no iOS call and no event, and the button stays enabled", async () => {
    const events: AnalyticsRecord[] = [];
    const unsubscribe = onAnalyticsEvent((record) => events.push(record));
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => {
        throw Object.assign(new Error("unavailable"), { code: "APPLE_ACCOUNT_UNAVAILABLE" });
      }),
      startWebAuth: vi.fn(async () => ({ canceled: true })),
    };
    installCapacitor({ platform: "ios", plugin });

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen), createElement(AuthProbe))),
    );
    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    await flushUi(() => mounted!.host.querySelector('[role="alert"]') !== null && !readAuthProbe(mounted!.host).busy);
    const eventsAfterFirstTap = events.filter((e) => e.event.startsWith("auth_oauth_")).length;

    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(plugin.signInWithApple).toHaveBeenCalledOnce();
    expect(events.filter((e) => e.event.startsWith("auth_oauth_")).length).toBe(eventsAfterFirstTap);
    expect(buttonByText(mounted.host, "Continue with Apple").disabled).toBe(false);
    expect(mounted.host.querySelector('[role="alert"]')?.textContent).toBe(
      "Couldn't sign in with Apple. Check you're signed in to Apple in Settings, or use email.",
    );
    unsubscribe();
  });

  it("re-arms Apple sign-in when the app returns to the foreground, but not on a background event", async () => {
    const events: AnalyticsRecord[] = [];
    const unsubscribe = onAnalyticsEvent((record) => events.push(record));
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => {
        throw Object.assign(new Error("unavailable"), { code: "APPLE_ACCOUNT_UNAVAILABLE" });
      }),
      startWebAuth: vi.fn(async () => ({ canceled: true })),
    };
    installCapacitor({ platform: "ios", plugin });
    const visibility = vi.spyOn(document, "visibilityState", "get");

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen), createElement(AuthProbe))),
    );
    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    await flushUi(() => mounted!.host.querySelector('[role="alert"]') !== null && !readAuthProbe(mounted!.host).busy);

    // Still in the background: this must not re-arm.
    visibility.mockReturnValue("hidden");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(plugin.signInWithApple).toHaveBeenCalledOnce();

    // Back in the foreground: the next tap calls iOS again, and this is attempt 2.
    visibility.mockReturnValue("visible");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    await flushUi(() => (plugin.signInWithApple as ReturnType<typeof vi.fn>).mock.calls.length === 2 && !readAuthProbe(mounted!.host).busy);
    await flushUi(() => events.filter((e) => e.event === "auth_oauth_failed").length === 2);

    const failed = events.filter((e) => e.event === "auth_oauth_failed");
    expect(failed.map((e) => e.properties.attempt)).toEqual([1, 2]);
    unsubscribe();
  });

  it("shows Mike's Apple failure message when Supabase rejects id_token exchange", async () => {
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => ({
        identityToken: "apple.id.jwt",
        authorizationCode: "apple-code",
        user: "apple-user-1",
      })),
      startWebAuth: vi.fn(async () => ({ canceled: true })),
    };
    installCapacitor({ platform: "ios", plugin });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ msg: "Unsupported provider: provider is not enabled" }), { status: 400 }),
      ),
    );

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen), createElement(AuthProbe))),
    );

    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    await flushUi(() => mounted!.host.querySelector('[role="alert"]') !== null && !readAuthProbe(mounted!.host).busy);

    expect(readStoredSession()).toBeNull();
    expect(mounted.host.querySelector('[role="alert"]')?.textContent).toBe(
      "Couldn't sign in with Apple. Try again or use email.",
    );
  });

  it("completes native Google PKCE flow via ASWebAuthenticationSession", async () => {
    const events: AnalyticsRecord[] = [];
    const unsubscribe = onAnalyticsEvent((record) => events.push(record));

    const deferred = createDeferred<Awaited<ReturnType<MikeAuthPlugin["startWebAuth"]>>>();
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => ({ canceled: true })),
      startWebAuth: vi.fn(() => deferred.promise),
    };
    installCapacitor({ platform: "ios", plugin });

    const fetchCalls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
        fetchCalls.push({ url, body });
        if (url.includes("/auth/v1/user")) {
          return new Response(JSON.stringify({ id: "google-uid-1", email: "user@gmail.com" }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            access_token: "google-access-jwt",
            refresh_token: "google-refresh-1",
            expires_in: 3600,
            user: { id: "google-uid-1", email: "user@gmail.com" },
          }),
          { status: 200 },
        );
      }),
    );

    const onSuccess = vi.fn();
    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen, { onSuccess }), createElement(AuthProbe))),
    );

    const googleBtn = buttonByText(mounted.host, "Continue with Google");
    await act(async () => {
      googleBtn.click();
    });
    await flushUi(() => (plugin.startWebAuth as ReturnType<typeof vi.fn>).mock.calls.length === 1);

    expect(readAuthProbe(mounted.host).busy).toBe(true);
    expect(plugin.startWebAuth).toHaveBeenCalledOnce();
    const startArg = (plugin.startWebAuth as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
      url: string;
      callbackScheme: string;
    };
    expect(startArg.callbackScheme).toBe("mike");
    const authorize = new URL(startArg.url);
    expect(authorize.origin).toBe(SUPABASE_URL);
    expect(authorize.pathname).toBe("/auth/v1/authorize");
    expect(authorize.searchParams.get("provider")).toBe("google");
    expect(authorize.searchParams.get("redirect_to")).toBe("mike://auth-callback");
    expect(authorize.searchParams.get("code_challenge_method")).toBe("s256");
    const sentChallenge = authorize.searchParams.get("code_challenge") ?? "";
    expect(sentChallenge.length).toBeGreaterThan(20);

    await act(async () => {
      deferred.resolve({ callbackUrl: "mike://auth-callback?code=google-pkce-code-42" });
    });
    await flushUi(() => !readAuthProbe(mounted!.host).busy);

    expect(readAuthProbe(mounted.host).busy).toBe(false);
    expect(readAuthProbe(mounted.host).status).toBe("authenticated");
    expect(onSuccess).toHaveBeenCalledOnce();
    expect(readStoredSession()?.accessToken).toBe("google-access-jwt");

    const pkceCall = fetchCalls.find((c) => c.url.includes("/auth/v1/token?grant_type=pkce"));
    expect(pkceCall?.body?.auth_code).toBe("google-pkce-code-42");
    const verifier = String(pkceCall?.body?.code_verifier ?? "");
    expect(verifier).toMatch(/^[A-Za-z0-9\-._~]{43,128}$/);
    await expect(codeChallengeS256(verifier)).resolves.toBe(sentChallenge);

    const oauthEvents = events.filter((e) => e.event.startsWith("auth_oauth_"));
    expect(oauthEvents.map((e) => e.event)).toEqual(["auth_oauth_started", "auth_oauth_succeeded"]);
    const serialized = JSON.stringify(oauthEvents);
    expect(serialized).not.toContain("user@gmail.com");
    expect(serialized).not.toContain("google-access-jwt");
    unsubscribe();
  });

  it("handles Google callback error, access_denied cancellation, and native cancel cleanly", async () => {
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => ({ canceled: true })),
      startWebAuth: vi
        .fn()
        .mockResolvedValueOnce({
          callbackUrl: "mike://auth-callback?error=server_error&error_description=Provider+unavailable",
        })
        .mockResolvedValueOnce({
          callbackUrl: "mike://auth-callback?error=access_denied&error_description=User+denied",
        })
        .mockResolvedValueOnce({ canceled: true }),
    };
    installCapacitor({ platform: "ios", plugin });

    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen), createElement(AuthProbe))),
    );

    // 1. Provider error (server_error) shows Google error message, no token request.
    await act(async () => {
      buttonByText(mounted!.host, "Continue with Google").click();
    });
    await flushUi(() => mounted!.host.querySelector('[role="alert"]') !== null && !readAuthProbe(mounted!.host).busy);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(readStoredSession()).toBeNull();
    expect(mounted.host.querySelector('[role="alert"]')?.textContent).toBe(
      "Couldn't sign in with Google. Try again or use email.",
    );

    // 2. access_denied in the callback is a clean cancellation: no error, no session.
    await act(async () => {
      buttonByText(mounted!.host, "Continue with Google").click();
    });
    await flushUi(() => (plugin.startWebAuth as ReturnType<typeof vi.fn>).mock.calls.length === 2 && !readAuthProbe(mounted!.host).busy);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(readStoredSession()).toBeNull();
    expect(mounted.host.querySelector('[role="alert"]')).toBeNull();
    expect(readAuthProbe(mounted.host).error).toBeNull();

    // 3. Native cancel also leaves no error and no session.
    await act(async () => {
      buttonByText(mounted!.host, "Continue with Google").click();
    });
    await flushUi(() => (plugin.startWebAuth as ReturnType<typeof vi.fn>).mock.calls.length === 3 && !readAuthProbe(mounted!.host).busy);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(readStoredSession()).toBeNull();
    expect(mounted.host.querySelector('[role="alert"]')).toBeNull();
    expect(readAuthProbe(mounted.host).error).toBeNull();
  });

  it("redirects web OAuth through signInWithOAuth with S256 PKCE to /auth/callback when window.Capacitor is absent", async () => {
    removeCapacitor();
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

      const appleUrl = new URL(assignSpy.mock.calls[0][0] as string);
      expect(appleUrl.origin).toBe(SUPABASE_URL);
      expect(appleUrl.pathname).toBe("/auth/v1/authorize");
      expect(appleUrl.searchParams.get("provider")).toBe("apple");
      expect(appleUrl.searchParams.get("redirect_to")).toBe(`${originalLocation.origin}/auth/callback`);
      expect(appleUrl.searchParams.get("code_challenge_method")).toBe("s256");
      expect(appleUrl.searchParams.get("code_challenge")).toBeTruthy();

      // The verifier is stored in sessionStorage for the callback to consume.
      const stored = sessionStorage.getItem("mike:web-oauth-verifier:v1");
      expect(stored).toBeTruthy();
      const parsed = JSON.parse(stored!);
      expect(parsed.provider).toBe("apple");
      expect(parsed.verifier).toMatch(/^[A-Za-z0-9\-._~]{43,128}$/);
      // The stored verifier's S256 challenge matches what was sent.
      await expect(codeChallengeS256(parsed.verifier)).resolves.toBe(appleUrl.searchParams.get("code_challenge"));

      sessionStorage.clear();
      assignSpy.mockClear();

      await act(async () => {
        buttonByText(mounted!.host, "Continue with Google").click();
      });
      await flushUi(() => assignSpy.mock.calls.length === 1);

      const googleUrl = new URL(assignSpy.mock.calls[0][0] as string);
      expect(googleUrl.searchParams.get("provider")).toBe("google");
      expect(googleUrl.searchParams.get("redirect_to")).toBe(`${originalLocation.origin}/auth/callback`);
      expect(googleUrl.searchParams.get("code_challenge_method")).toBe("s256");
      expect(googleUrl.searchParams.get("prompt")).toBe("select_account");
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      });
      sessionStorage.clear();
    }
  });

  it("shows Mike's Google failure message when Supabase rejects the PKCE code exchange", async () => {
    const events: AnalyticsRecord[] = [];
    const unsubscribe = onAnalyticsEvent((record) => events.push(record));

    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => ({ canceled: true })),
      startWebAuth: vi.fn(async () => ({ callbackUrl: "mike://auth-callback?code=expired-pkce-code" })),
    };
    installCapacitor({ platform: "ios", plugin });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ error: "invalid_grant", error_description: "invalid flow state" }), { status: 400 }),
      ),
    );

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen), createElement(AuthProbe))),
    );

    await act(async () => {
      buttonByText(mounted!.host, "Continue with Google").click();
    });
    await flushUi(() => mounted!.host.querySelector('[role="alert"]') !== null && !readAuthProbe(mounted!.host).busy);

    expect(readStoredSession()).toBeNull();
    expect(mounted.host.querySelector('[role="alert"]')?.textContent).toBe(
      "Couldn't sign in with Google. Try again or use email.",
    );
    expect(events.find((e) => e.event === "auth_oauth_failed")?.properties).toMatchObject({
      provider: "google",
      platform: "ios",
      reason: "token_exchange_failed",
    });
    unsubscribe();
  });

  it("clears stale Apple error prompt and helper when a later Google attempt is canceled", async () => {
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => {
        throw Object.assign(new Error("unavailable"), { code: "APPLE_ACCOUNT_UNAVAILABLE" });
      }),
      startWebAuth: vi.fn(async () => ({ canceled: true })),
    };
    installCapacitor({ platform: "ios", plugin });

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen, { onboarding: true, onContinueAsGuest: vi.fn() }), createElement(AuthProbe))),
    );

    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    await flushUi(() => mounted!.host.querySelector(".signin-apple-prompt") !== null && !readAuthProbe(mounted!.host).busy);
    expect(mounted.host.querySelector(".signin-apple-hint")).not.toBeNull();

    await act(async () => {
      buttonByText(mounted!.host, "Continue with Google").click();
    });
    await flushUi(() => (plugin.startWebAuth as ReturnType<typeof vi.fn>).mock.calls.length === 1 && !readAuthProbe(mounted!.host).busy);

    expect(mounted.host.querySelector('[role="alert"]')).toBeNull();
    expect(mounted.host.querySelector(".signin-apple-prompt")).toBeNull();
    expect(mounted.host.querySelector(".signin-apple-hint")).toBeNull();
  });

  it("supports Google sign-in, sign-out, and signing back in to an existing account with select_account", async () => {
    let attempt = 0;
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => ({ canceled: true })),
      startWebAuth: vi.fn(async () => ({ callbackUrl: `mike://auth-callback?code=google-code-${++attempt}` })),
    };
    installCapacitor({ platform: "ios", plugin });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/auth/v1/logout")) {
          return new Response(null, { status: 204 });
        }
        return new Response(
          JSON.stringify({
            access_token: `google-access-${attempt}`,
            refresh_token: `google-refresh-${attempt}`,
            expires_in: 3600,
            user: {
              id: "existing-google-uid",
              email: "existing@gmail.com",
              user_metadata: { full_name: "Fin Boots", founding_premium_claimed_at: "2026-12-01T00:00:00Z" },
            },
          }),
          { status: 200 },
        );
      }),
    );

    function SignOutButton() {
      const auth = useAuth();
      return createElement("button", { type: "button", onClick: () => void auth.signOut() }, "Sign out now");
    }

    const onSuccess = vi.fn();
    mounted = renderInto(
      withProviders(
        createElement("div", null, createElement(SigninScreen, { onSuccess }), createElement(SignOutButton), createElement(AuthProbe)),
      ),
    );

    // 1. First Google sign-in
    await act(async () => {
      buttonByText(mounted!.host, "Continue with Google").click();
    });
    await flushUi(() => readAuthProbe(mounted!.host).status === "authenticated" && !readAuthProbe(mounted!.host).busy);
    expect(readAuthProbe(mounted.host).user).toMatchObject({ id: "existing-google-uid", email: "existing@gmail.com", firstName: "Fin" });
    expect(onSuccess).toHaveBeenCalledTimes(1);

    // 2. Sign out
    await act(async () => {
      buttonByText(mounted!.host, "Sign out now").click();
    });
    await flushUi(() => readAuthProbe(mounted!.host).status === "guest" && !readAuthProbe(mounted!.host).busy);
    expect(readStoredSession()).toBeNull();

    // 3. Sign back in with Google: prompts account chooser and uses a fresh PKCE challenge
    await act(async () => {
      buttonByText(mounted!.host, "Continue with Google").click();
    });
    await flushUi(() => readAuthProbe(mounted!.host).status === "authenticated" && !readAuthProbe(mounted!.host).busy);
    expect(onSuccess).toHaveBeenCalledTimes(2);
    expect(readStoredSession()?.accessToken).toBe("google-access-2");

    const calls = (plugin.startWebAuth as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls).toHaveLength(2);
    const firstUrl = new URL(calls[0][0].url);
    const secondUrl = new URL(calls[1][0].url);
    expect(firstUrl.searchParams.get("prompt")).toBe("select_account");
    expect(secondUrl.searchParams.get("prompt")).toBe("select_account");
    expect(firstUrl.searchParams.get("code_challenge")).not.toBe(secondUrl.searchParams.get("code_challenge"));
  });

  it("a delayed native token exchange cannot set a session after sign-out (generation guard)", async () => {
    // Simulate: native Apple sign-in sheet returns, token exchange starts,
    // but the user signs out before the exchange response lands.
    const deferred = createDeferred<Awaited<ReturnType<MikeAuthPlugin["signInWithApple"]>>>();
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(() => deferred.promise),
      startWebAuth: vi.fn(async () => ({ canceled: true })),
    };
    installCapacitor({ platform: "ios", plugin });

    let resolveExchange: (response: Response) => void = () => {};
    const exchangePromise = new Promise<Response>((resolve) => { resolveExchange = resolve; });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("grant_type=id_token")) {
          return exchangePromise; // delayed response
        }
        if (url.includes("/auth/v1/user")) {
          return new Response(JSON.stringify({ id: "late-uid", email: "late@example.com" }), { status: 200 });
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

    // Start native Apple sign-in.
    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    await flushUi(() => (plugin.signInWithApple as ReturnType<typeof vi.fn>).mock.calls.length === 1);

    // The sheet returns with an identity token; the exchange starts (busy).
    await act(async () => {
      deferred.resolve({
        identityToken: "apple.id.jwt",
        authorizationCode: "apple-auth-code",
        user: "001122.appleuser",
      });
    });
    await flushUi(() => readAuthProbe(mounted!.host).busy === true);

    // Sign out while the exchange is in flight. First establish a session so
    // sign-out has something to clear — but the exchange hasn't landed yet, so
    // there is no session. Sign-out still bumps the generation.
    await act(async () => {
      buttonByText(mounted!.host, "Sign out now").click();
    });
    await flushUi(() => !readAuthProbe(mounted!.host).busy);

    // Now the delayed exchange response arrives.
    await act(async () => {
      resolveExchange(
        new Response(
          JSON.stringify({
            access_token: "late-native-access",
            refresh_token: "late-native-refresh",
            expires_in: 3600,
            user: { id: "late-uid", email: "late@example.com" },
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

  it("supports Apple sign-in, sign-out, and re-signing in to an existing Apple account (omitted email/name) and re-arms Apple on sign-out", async () => {
    let appleCalls = 0;
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => {
        appleCalls += 1;
        if (appleCalls === 1) {
          throw Object.assign(new Error("unavailable"), { code: "APPLE_ACCOUNT_UNAVAILABLE" });
        }
        // Returning Apple user: native credential omits email and fullName.
        return {
          identityToken: `apple.existing.jwt.${appleCalls}`,
          authorizationCode: `apple-code-${appleCalls}`,
          user: "001122.existingapple",
        };
      }),
      startWebAuth: vi.fn(async () => ({ callbackUrl: "mike://auth-callback?code=google-fallback" })),
    };
    installCapacitor({ platform: "ios", plugin });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/auth/v1/logout")) {
          return new Response(null, { status: 204 });
        }
        if (url.includes("grant_type=pkce")) {
          return new Response(
            JSON.stringify({
              access_token: "google-access-temp",
              refresh_token: "google-refresh-temp",
              expires_in: 3600,
              user: { id: "google-uid-temp", email: "temp@gmail.com" },
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            access_token: `apple-access-${appleCalls}`,
            refresh_token: `apple-refresh-${appleCalls}`,
            expires_in: 3600,
            user: { id: "existing-apple-uid", email: "returning@privaterelay.appleid.com" },
          }),
          { status: 200 },
        );
      }),
    );

    function SignOutButton() {
      const auth = useAuth();
      return createElement("button", { type: "button", onClick: () => void auth.signOut() }, "Sign out now");
    }

    const onSuccess = vi.fn();
    mounted = renderInto(
      withProviders(
        createElement("div", null, createElement(SigninScreen, { onSuccess }), createElement(SignOutButton), createElement(AuthProbe)),
      ),
    );

    // 1. Apple error 1000 suppresses Apple until foreground or sign-out
    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    await flushUi(() => mounted!.host.querySelector('[role="alert"]') !== null && !readAuthProbe(mounted!.host).busy);

    // 2. User signs in with Google, then signs out -> Apple suppression resets
    await act(async () => {
      buttonByText(mounted!.host, "Continue with Google").click();
    });
    await flushUi(() => readAuthProbe(mounted!.host).status === "authenticated" && !readAuthProbe(mounted!.host).busy);

    await act(async () => {
      buttonByText(mounted!.host, "Sign out now").click();
    });
    await flushUi(() => readAuthProbe(mounted!.host).status === "guest" && !readAuthProbe(mounted!.host).busy);

    // 3. Sign in with Apple (existing account without email/name in native credential)
    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    await flushUi(() => readAuthProbe(mounted!.host).status === "authenticated" && !readAuthProbe(mounted!.host).busy);
    expect(readAuthProbe(mounted.host).user).toEqual({
      id: "existing-apple-uid",
      email: "returning@privaterelay.appleid.com",
    });

    // 4. Sign out and sign back in with Apple with a fresh nonce
    await act(async () => {
      buttonByText(mounted!.host, "Sign out now").click();
    });
    await flushUi(() => readAuthProbe(mounted!.host).status === "guest" && !readAuthProbe(mounted!.host).busy);

    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    await flushUi(() => readAuthProbe(mounted!.host).status === "authenticated" && !readAuthProbe(mounted!.host).busy);
    expect(readStoredSession()?.accessToken).toBe("apple-access-3");
    const nonces = (plugin.signInWithApple as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0].nonce);
    expect(nonces).toHaveLength(3);
    expect(nonces[1]).not.toBe(nonces[2]);
  });
});

describe("Sign-in layout outside onboarding (feedback 150)", () => {
  it("puts Continue with Apple and Google above the email form, so a sheet never hides them below the fold", async () => {
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => ({ canceled: true as const })),
      startWebAuth: vi.fn(async () => ({ canceled: true as const })),
    };
    installCapacitor({ platform: "ios", plugin });
    mounted = renderInto(withProviders(createElement(SigninScreen, { heading: "Create your free account to lock it in" })));
    const providers = mounted.host.querySelector(".signin-providers");
    const form = mounted.host.querySelector('[data-testid="signin-account-card"]');
    expect(providers).not.toBeNull();
    expect(form).not.toBeNull();
    // Node.DOCUMENT_POSITION_FOLLOWING: the email card comes after the providers.
    expect(providers!.compareDocumentPosition(form!) & 4).toBe(4);
    expect(providers!.textContent).toContain("Continue with Apple");
    expect(providers!.textContent).toContain("Continue with Google");
  });
});

/* ------------------------------------------------------------------ *
 * Account identity label helpers (app_metadata provider/providers)
 * ------------------------------------------------------------------ */

function jwtWithAppMetadata(appMetadata: Record<string, unknown>): string {
  const header = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = btoa(JSON.stringify({ sub: "user-1", email: "u@example.test", exp: Math.floor(Date.now() / 1000) + 3600, app_metadata: appMetadata }));
  return `${header}.${payload}.sig`;
}

describe("accessTokenHasProviderIdentity / Apple / Google label helpers", () => {
  it("detects apple via singular provider claim", async () => {
    const { accessTokenHasAppleIdentity, accessTokenHasGoogleIdentity } = await import("../src/lib/supabaseAuth");
    const token = jwtWithAppMetadata({ provider: "apple", providers: ["apple"] });
    expect(accessTokenHasAppleIdentity(token)).toBe(true);
    expect(accessTokenHasGoogleIdentity(token)).toBe(false);
  });

  it("detects google via singular provider claim", async () => {
    const { accessTokenHasAppleIdentity, accessTokenHasGoogleIdentity } = await import("../src/lib/supabaseAuth");
    const token = jwtWithAppMetadata({ provider: "google", providers: ["google"] });
    expect(accessTokenHasAppleIdentity(token)).toBe(false);
    expect(accessTokenHasGoogleIdentity(token)).toBe(true);
  });

  it("detects both providers when providers array lists both", async () => {
    const { accessTokenHasAppleIdentity, accessTokenHasGoogleIdentity } = await import("../src/lib/supabaseAuth");
    const token = jwtWithAppMetadata({ provider: "email", providers: ["email", "apple", "google"] });
    expect(accessTokenHasAppleIdentity(token)).toBe(true);
    expect(accessTokenHasGoogleIdentity(token)).toBe(true);
  });

  it("returns false for email-only accounts", async () => {
    const { accessTokenHasAppleIdentity, accessTokenHasGoogleIdentity } = await import("../src/lib/supabaseAuth");
    const token = jwtWithAppMetadata({ provider: "email", providers: ["email"] });
    expect(accessTokenHasAppleIdentity(token)).toBe(false);
    expect(accessTokenHasGoogleIdentity(token)).toBe(false);
  });

  it("returns false for local tokens, empty tokens, and tokens with no app_metadata", async () => {
    const { accessTokenHasAppleIdentity, accessTokenHasGoogleIdentity } = await import("../src/lib/supabaseAuth");
    expect(accessTokenHasAppleIdentity("local-acct-123")).toBe(false);
    expect(accessTokenHasGoogleIdentity("local-acct-123")).toBe(false);
    expect(accessTokenHasAppleIdentity("")).toBe(false);
    expect(accessTokenHasGoogleIdentity("")).toBe(false);
    const noMeta = `${btoa(JSON.stringify({ alg: "HS256" }))}.${btoa(JSON.stringify({ sub: "u1" }))}.sig`;
    expect(accessTokenHasAppleIdentity(noMeta)).toBe(false);
    expect(accessTokenHasGoogleIdentity(noMeta)).toBe(false);
  });

  it("hasGoogleIdentity is exposed on the AuthContext value and tracks the session token", async () => {
    const googleToken = jwtWithAppMetadata({ provider: "google", providers: ["google"] });
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => ({ canceled: true })),
      startWebAuth: vi.fn(async () => ({ callbackUrl: "mike://auth-callback?code=google-code-1" })),
    };
    installCapacitor({ platform: "ios", plugin });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("grant_type=pkce")) {
          return new Response(
            JSON.stringify({
              access_token: googleToken,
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

    function IdentityProbe() {
      const auth = useAuth();
      return createElement(
        "p",
        { "data-testid": "identity-probe" },
        JSON.stringify({ hasAppleIdentity: auth.hasAppleIdentity, hasGoogleIdentity: auth.hasGoogleIdentity }),
      );
    }

    mounted = renderInto(
      withProviders(createElement("div", null, createElement(SigninScreen), createElement(AuthProbe), createElement(IdentityProbe))),
    );

    // Guest: both false.
    const readIdentity = () => JSON.parse(mounted!.host.querySelector('[data-testid="identity-probe"]')?.textContent ?? "{}");
    expect(readIdentity()).toEqual({ hasAppleIdentity: false, hasGoogleIdentity: false });

    await act(async () => {
      buttonByText(mounted!.host, "Continue with Google").click();
    });
    await flushUi(() => readAuthProbe(mounted!.host).status === "authenticated" && !readAuthProbe(mounted!.host).busy);

    expect(readIdentity()).toEqual({ hasAppleIdentity: false, hasGoogleIdentity: true });
  });
});

/* ------------------------------------------------------------------ *
 * Deferred native plugin: sign-out while the sheet is still open
 * ------------------------------------------------------------------ */

describe("deferred native plugin: sign-out during the sheet invalidates the attempt", () => {
  it("Apple: sign-out while signInWithApple is pending means no exchange and no session when the sheet resolves", async () => {
    const deferred = createDeferred<Awaited<ReturnType<MikeAuthPlugin["signInWithApple"]>>>();
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(() => deferred.promise),
      startWebAuth: vi.fn(async () => ({ canceled: true })),
    };
    installCapacitor({ platform: "ios", plugin });

    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/auth/v1/logout")) return new Response(null, { status: 204 });
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchSpy);

    function SignOutButton() {
      const auth = useAuth();
      return createElement("button", { type: "button", onClick: () => void auth.signOut() }, "Sign out now");
    }

    mounted = renderInto(
      withProviders(
        createElement("div", null, createElement(SigninScreen), createElement(SignOutButton), createElement(AuthProbe)),
      ),
    );

    // Start Apple sign-in; the sheet is now open (deferred).
    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    await flushUi(() => (plugin.signInWithApple as ReturnType<typeof vi.fn>).mock.calls.length === 1);
    expect(readAuthProbe(mounted!.host).busy).toBe(true);

    // Sign out while the sheet is still open.
    await act(async () => {
      buttonByText(mounted!.host, "Sign out now").click();
    });
    await flushUi(() => !readAuthProbe(mounted!.host).busy);

    // Now the sheet returns with a valid identity token.
    await act(async () => {
      deferred.resolve({
        identityToken: "apple.id.jwt",
        authorizationCode: "apple-auth-code",
        user: "001122.appleuser",
      });
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    // No token exchange was attempted (the generation check fired before exchange).
    const tokenCalls = fetchSpy.mock.calls.filter(([input]) => String(input).includes("grant_type=id_token"));
    expect(tokenCalls).toHaveLength(0);
    // No session was persisted and the UI stays signed out with no stale error.
    expect(readStoredSession()).toBeNull();
    expect(readAuthProbe(mounted!.host).status).toBe("guest");
    expect(readAuthProbe(mounted!.host).error).toBeNull();
    expect(readAuthProbe(mounted!.host).busy).toBe(false);
  });

  it("Google: sign-out while startWebAuth is pending means no exchange and no session when the sheet resolves", async () => {
    const deferred = createDeferred<Awaited<ReturnType<MikeAuthPlugin["startWebAuth"]>>>();
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => ({ canceled: true })),
      startWebAuth: vi.fn(() => deferred.promise),
    };
    installCapacitor({ platform: "ios", plugin });

    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/auth/v1/logout")) return new Response(null, { status: 204 });
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchSpy);

    function SignOutButton() {
      const auth = useAuth();
      return createElement("button", { type: "button", onClick: () => void auth.signOut() }, "Sign out now");
    }

    mounted = renderInto(
      withProviders(
        createElement("div", null, createElement(SigninScreen), createElement(SignOutButton), createElement(AuthProbe)),
      ),
    );

    await act(async () => {
      buttonByText(mounted!.host, "Continue with Google").click();
    });
    await flushUi(() => (plugin.startWebAuth as ReturnType<typeof vi.fn>).mock.calls.length === 1);
    expect(readAuthProbe(mounted!.host).busy).toBe(true);

    // Sign out while the web auth session is still open.
    await act(async () => {
      buttonByText(mounted!.host, "Sign out now").click();
    });
    await flushUi(() => !readAuthProbe(mounted!.host).busy);

    // The web auth session returns with a valid callback code.
    await act(async () => {
      deferred.resolve({ callbackUrl: "mike://auth-callback?code=google-pkce-code-99" });
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    // No PKCE exchange was attempted.
    const tokenCalls = fetchSpy.mock.calls.filter(([input]) => String(input).includes("grant_type=pkce"));
    expect(tokenCalls).toHaveLength(0);
    expect(readStoredSession()).toBeNull();
    expect(readAuthProbe(mounted!.host).status).toBe("guest");
    expect(readAuthProbe(mounted!.host).error).toBeNull();
    expect(readAuthProbe(mounted!.host).busy).toBe(false);
  });

  it("Apple: sign-out during the token exchange itself still refuses to persist (defense in depth)", async () => {
    // The sheet returns immediately, but the exchange response is delayed.
    // Sign-out lands mid-exchange; the lib must refuse to write the session.
    const plugin: MikeAuthPlugin = {
      signInWithApple: vi.fn(async () => ({
        identityToken: "apple.id.jwt",
        authorizationCode: "apple-auth-code",
        user: "001122.appleuser",
      })),
      startWebAuth: vi.fn(async () => ({ canceled: true })),
    };
    installCapacitor({ platform: "ios", plugin });

    let resolveExchange: (response: Response) => void = () => {};
    const exchangePromise = new Promise<Response>((resolve) => { resolveExchange = resolve; });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("grant_type=id_token")) return exchangePromise;
        if (url.includes("/auth/v1/logout")) return new Response(null, { status: 204 });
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

    await act(async () => {
      buttonByText(mounted!.host, "Continue with Apple").click();
    });
    // Wait until the exchange is in flight.
    await flushUi(() => readAuthProbe(mounted!.host).busy === true);

    // Sign out mid-exchange.
    await act(async () => {
      buttonByText(mounted!.host, "Sign out now").click();
    });
    await flushUi(() => !readAuthProbe(mounted!.host).busy);

    // The delayed exchange response arrives.
    await act(async () => {
      resolveExchange(
        new Response(
          JSON.stringify({
            access_token: "late-access",
            refresh_token: "late-refresh",
            expires_in: 3600,
            user: { id: "late-uid", email: "late@example.com" },
          }),
          { status: 200 },
        ),
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(readStoredSession()).toBeNull();
    expect(readAuthProbe(mounted!.host).status).toBe("guest");
    expect(readAuthProbe(mounted!.host).error).toBeNull();
  });
});
