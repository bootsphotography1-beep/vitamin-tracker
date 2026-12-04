import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "../src/state/AuthContext";
import { AUTH_SESSION_KEY } from "../src/lib/supabaseAuth";
import type { MikeAuthPlugin } from "../src/lib/nativeAuth";

/* M2-D2-R2 · AuthContext.reauthenticateWithApple: the existing native plugin, a fresh nonce, the authorization code
 * back, and no sign-in/sign-out side effects. Everything is a mock. */

const URL_BASE = "https://reauth-test.invalid";
const OWNER = "11111111-1111-4111-8111-111111111111";

function jwt(appMetadata: unknown): string {
  const part = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${part({ alg: "HS256" })}.${part({ sub: OWNER, app_metadata: appMetadata })}.sig`;
}

let auth: ReturnType<typeof useAuth>;
function Probe() {
  auth = useAuth();
  return null;
}

let root: Root;
let host: HTMLDivElement;
const fetchMock = vi.fn();

function installCapacitor(plugin: Partial<MikeAuthPlugin> | null, platform = "ios") {
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    getPlatform: () => platform,
    Plugins: plugin ? { MikeAuth: plugin } : {},
  };
}

async function mount(accessToken = jwt({ provider: "apple", providers: ["apple"] })) {
  localStorage.setItem(
    AUTH_SESSION_KEY,
    JSON.stringify({ accessToken, refreshToken: "refresh-1", expiresAt: Date.now() + 3_600_000, user: { id: OWNER, email: "p@example.com" } }),
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(createElement(AuthProvider, null, createElement(Probe)));
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  vi.stubEnv("VITE_SUPABASE_URL", URL_BASE);
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "anon-test-key");
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ id: OWNER, email: "p@example.com" }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("AuthContext · Apple identity and re-authentication", () => {
  it("reads the Apple identity from the token and says in-place re-auth is possible on native iOS", async () => {
    installCapacitor({ signInWithApple: vi.fn() });
    await mount();
    expect(auth.hasAppleIdentity).toBe(true);
    expect(auth.canReauthWithApple).toBe(true);
  });

  it("an email account has no Apple identity", async () => {
    installCapacitor({ signInWithApple: vi.fn() });
    await mount(jwt({ provider: "email", providers: ["email"] }));
    expect(auth.hasAppleIdentity).toBe(false);
  });

  it("returns the fresh authorization code, asks Apple with a hashed nonce, and changes nothing about the session", async () => {
    const signInWithApple = vi.fn(async () => ({ identityToken: "id.jwt", authorizationCode: "apple-code-1", user: "u1" }));
    installCapacitor({ signInWithApple });
    await mount();
    const calls = fetchMock.mock.calls.length;
    let result: Awaited<ReturnType<typeof auth.reauthenticateWithApple>> | undefined;
    await act(async () => {
      result = await auth.reauthenticateWithApple();
    });
    expect(result).toEqual({ ok: true, authorizationCode: "apple-code-1" });
    expect(signInWithApple).toHaveBeenCalledTimes(1);
    expect((signInWithApple.mock.calls[0] as unknown as [{ nonce: string }])[0].nonce).toMatch(/^[0-9a-f]{64}$/);
    expect(auth.status).toBe("authenticated");
    expect(fetchMock.mock.calls.length).toBe(calls); // no id-token exchange, no sign-out
  });

  it("a cancel is reported as a cancel", async () => {
    installCapacitor({ signInWithApple: vi.fn(async () => ({ canceled: true as const })) });
    await mount();
    let result: unknown;
    await act(async () => {
      result = await auth.reauthenticateWithApple();
    });
    expect(result).toEqual({ ok: false, canceled: true });
  });

  it("a missing code, a plugin error and the no-Apple-account error are failures, not consent", async () => {
    for (const impl of [
      async () => ({ identityToken: "id.jwt", authorizationCode: "", user: "u1" }),
      async () => {
        throw new Error("boom");
      },
      async () => {
        throw Object.assign(new Error("x"), { code: "APPLE_ACCOUNT_UNAVAILABLE" });
      },
    ]) {
      installCapacitor({ signInWithApple: vi.fn(impl) });
      await mount();
      let result: Awaited<ReturnType<typeof auth.reauthenticateWithApple>> | undefined;
      await act(async () => {
        result = await auth.reauthenticateWithApple();
      });
      expect(result).toMatchObject({ ok: false, canceled: false, unavailable: false });
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it("on the web it is unavailable, so the sheet falls back to the honest Settings copy", async () => {
    installCapacitor(null, "web");
    await mount();
    expect(auth.canReauthWithApple).toBe(false);
    let result: unknown;
    await act(async () => {
      result = await auth.reauthenticateWithApple();
    });
    expect(result).toMatchObject({ ok: false, canceled: false, unavailable: true });
  });
});
