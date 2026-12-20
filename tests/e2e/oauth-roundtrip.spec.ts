import { createHash } from "node:crypto";
import { expect as baseExpect, test, type Page, type Request, type Route } from "@playwright/test";

/* Real browser OAuth integration with a fully local Supabase double.
 *
 * Web cases click the actual sign-in UI, follow a real redirect through
 * https://sync-test.invalid/auth/v1/authorize back to /auth/callback, and
 * verify the PKCE exchange, URL scrub, persistence, and sign-out. Native cases
 * inject only the Capacitor MikeAuth bridge; token HTTP is mocked as well.
 * Every non-local request except the explicit Supabase double is aborted.
 *
 * The double answers with realistic GoTrue shapes and no real credentials: the
 * access token is a JWT whose payload carries sub, email, exp and
 * app_metadata.provider/providers (the app decodes the payload for its
 * Apple-identity hint; the signature is a dummy). The Account screen
 * intentionally masks the email (accountEmailLabel), so the identity row is
 * asserted against the masked label and against the absence of the full
 * address, while storage is asserted to hold the exact id and email. */

const expect = baseExpect.configure({ timeout: 15_000 });
test.setTimeout(120_000);
test.use({
  viewport: { width: 1280, height: 900 },
  reducedMotion: "reduce",
  serviceWorkers: "block",
});

const SUPABASE_ORIGIN = "https://sync-test.invalid";
const AUTH_SESSION_KEY = "mike:auth-session:v1";
const VERIFIER_KEY = "mike:web-oauth-verifier:v1";
const ANON_KEY = "anon-test-key";

const PROVIDERS = {
  apple: {
    label: "Apple",
    userId: "11111111-1111-4111-8111-111111111111",
    // An Apple private-relay address: the shape Supabase actually stores for Sign in with Apple.
    email: "x7k2abcd@privaterelay.appleid.com",
    // accountEmailLabel: a local part longer than 6 chars keeps its first four, then four bullets.
    maskedEmail: "x7k2••••@privaterelay.appleid.com",
    refreshToken: "apple-refresh-token",
  },
  google: {
    label: "Google",
    userId: "22222222-2222-4222-8222-222222222222",
    email: "mik@gmail.com",
    // accountEmailLabel: a short local part (6 chars or fewer) keeps only its first character.
    maskedEmail: "m••••@gmail.com",
    refreshToken: "google-refresh-token",
  },
} as const;

type Provider = keyof typeof PROVIDERS;
type CallbackBehavior = "success" | "canceled" | "provider-error";

interface StoredSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  user: { id: string; email: string; firstName?: string | null };
}

interface RecordedCall {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

interface MockNetwork {
  calls: RecordedCall[];
  blocked: string[];
  authorizeUrl: string | null;
  callbackUrl: string | null;
  /** The mock JWT access token this double issues for the provider. */
  accessToken: string;
}

interface MockOptions {
  behavior?: CallbackBehavior;
  exchangeStatus?: number;
}

interface NativeBridgeResults {
  apple: { canceled: true } | {
    identityToken: string;
    authorizationCode: string;
    user: string;
    email?: string;
  };
  google: { canceled: true } | { callbackUrl: string };
}

interface NativeCallLog {
  apple: Array<{ nonce: string }>;
  google: Array<{ url: string; callbackScheme: string }>;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
};

function base64urlEncode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

/** A mock Supabase access token shaped like a real GoTrue JWT. The signature is a
 *  dummy: the app only decodes the payload (the provider verifies the token with
 *  GoTrue before accepting the identity), so no real key material is involved. */
function mockSupabaseJwt(provider: Provider, issuedAt: number): string {
  const fixture = PROVIDERS[provider];
  const header = { alg: "RS256", typ: "JWT", kid: "mock-signing-key" };
  const payload = {
    iss: `${SUPABASE_ORIGIN}/auth/v1`,
    sub: fixture.userId,
    aud: "authenticated",
    role: "authenticated",
    aal: "aal1",
    amr: [{ method: "oauth", provider, timestamp: issuedAt }],
    session_id: `mock-session-${provider}`,
    email: fixture.email,
    email_confirmed_at: new Date(issuedAt * 1000).toISOString(),
    phone: "",
    app_metadata: { provider, providers: [provider] },
    user_metadata: { full_name: "OAuth Test" },
    iat: issuedAt,
    exp: issuedAt + 3600,
  };
  return `${base64urlEncode(JSON.stringify(header))}.${base64urlEncode(JSON.stringify(payload))}.${base64urlEncode("mock-signature")}`;
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const part = token.split(".")[1] ?? "";
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
}

/** A realistic GoTrue user object, as embedded in token responses and returned by /auth/v1/user. */
function userPayload(provider: Provider) {
  const fixture = PROVIDERS[provider];
  return {
    id: fixture.userId,
    aud: "authenticated",
    role: "authenticated",
    email: fixture.email,
    email_confirmed_at: "2026-01-01T00:00:00.000Z",
    phone: "",
    app_metadata: { provider, providers: [provider] },
    user_metadata: { full_name: "OAuth Test" },
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };
}

function sessionPayload(provider: Provider, accessToken: string) {
  const fixture = PROVIDERS[provider];
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: accessToken,
    refresh_token: fixture.refreshToken,
    expires_in: 3600,
    expires_at: now + 3600,
    token_type: "bearer",
    user: userPayload(provider),
  };
}

function requestBody(request: Request): unknown {
  const raw = request.postData();
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

async function fulfillJson(route: Route, status: number, body: unknown): Promise<void> {
  await route.fulfill({
    status,
    contentType: "application/json",
    headers: CORS,
    body: JSON.stringify(body),
  });
}

function isLocalRequest(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return url.hostname === "localhost" || url.hostname === "127.0.0.1" ||
      url.protocol === "data:" || url.protocol === "blob:" || url.protocol === "about:";
  } catch {
    return false;
  }
}

async function installMockNetwork(page: Page, provider: Provider, options: MockOptions = {}): Promise<MockNetwork> {
  const issuedAt = Math.floor(Date.now() / 1000);
  const mock: MockNetwork = {
    calls: [],
    blocked: [],
    authorizeUrl: null,
    callbackUrl: null,
    accessToken: mockSupabaseJwt(provider, issuedAt),
  };
  const behavior = options.behavior ?? "success";

  await page.route(`${SUPABASE_ORIGIN}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: CORS, body: "" });
      return;
    }

    mock.calls.push({
      method: request.method(),
      url: request.url(),
      headers: request.headers(),
      body: requestBody(request),
    });

    if (url.pathname === "/auth/v1/authorize") {
      mock.authorizeUrl = request.url();
      const redirectTo = url.searchParams.get("redirect_to");
      if (!redirectTo) {
        await fulfillJson(route, 400, { error: "missing_redirect_to" });
        return;
      }
      const callback = new URL(redirectTo);
      callback.searchParams.set("state", "state-secret-123");
      callback.searchParams.set("keep", "visible");
      if (behavior === "canceled") {
        callback.searchParams.set("error", "access_denied");
        callback.searchParams.set("error_description", "User canceled the mock sign-in");
        callback.searchParams.set("error_code", "access_denied");
        callback.hash = "refresh_token=hash-secret&keep_hash=visible";
      } else if (behavior === "provider-error") {
        callback.searchParams.set("error", "server_error");
        callback.searchParams.set("error_description", "Mock provider unavailable");
        callback.searchParams.set("error_code", "server_error");
        callback.hash = "expires_at=1&keep_hash=visible";
      } else {
        callback.searchParams.set("code", `${provider}-auth-code-123`);
        callback.hash = "expires_in=3600&token_type=bearer&keep_hash=visible";
      }
      mock.callbackUrl = callback.toString();
      await route.fulfill({
        status: 302,
        headers: { ...CORS, location: mock.callbackUrl },
        body: "",
      });
      return;
    }

    if (url.pathname === "/auth/v1/token") {
      const grant = url.searchParams.get("grant_type");
      if (grant === "pkce" || grant === "id_token" || grant === "refresh_token") {
        const status = options.exchangeStatus ?? 200;
        if (status !== 200) {
          await fulfillJson(route, status, {
            error: "invalid_grant",
            error_description: "Mock token exchange rejected",
          });
          return;
        }
        await fulfillJson(route, 200, sessionPayload(provider, mock.accessToken));
        return;
      }
    }

    if (url.pathname === "/auth/v1/user") {
      await fulfillJson(route, 200, userPayload(provider));
      return;
    }

    if (url.pathname === "/auth/v1/logout") {
      await route.fulfill({ status: 204, headers: CORS, body: "" });
      return;
    }

    if (url.pathname.startsWith("/rest/v1/")) {
      const body = requestBody(request);
      const responseBody = request.method() === "GET"
        ? []
        : Array.isArray(body) ? body : body ? [body] : [];
      await fulfillJson(route, request.method() === "POST" ? 201 : 200, responseBody);
      return;
    }

    mock.blocked.push(`UNMOCKED ${request.method()} ${request.url()}`);
    await route.abort("blockedbyclient");
  });

  await page.context().route("**/*", async (route) => {
    const request = route.request();
    if (isLocalRequest(request.url())) {
      await route.continue();
      return;
    }
    mock.blocked.push(`${request.method()} ${request.url()}`);
    await route.abort("blockedbyclient");
  });

  page.on("websocket", (socket) => {
    if (!isLocalRequest(socket.url())) mock.blocked.push(`WEBSOCKET ${socket.url()}`);
  });

  return mock;
}

async function seedReturningUser(page: Page): Promise<void> {
  await page.addInitScript(({ appleId, googleId }) => {
    if (window.localStorage.getItem("bloom:v1") === null) {
      window.localStorage.setItem("bloom:v1", JSON.stringify({
        version: 1,
        diary: [],
        customFoods: [],
        customRecipes: [],
        preferences: { diet: "none", exclusions: [] },
        demo: false,
        savedPortions: [],
        firstMeal: {
          onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
          draft: null,
          receipt: null,
        },
      }));
    }
    // Guest-data adoption is a separate flow; keep its dialog out of this OAuth spec.
    if (window.localStorage.getItem("mike:sync:adoption:v1") === null) {
      window.localStorage.setItem("mike:sync:adoption:v1", JSON.stringify({
        v: 1,
        decisions: {
          [appleId]: { choice: "keep", at: 1 },
          [googleId]: { choice: "keep", at: 1 },
        },
      }));
    }
    // The unrelated founding-member offer auto-opens on You; mark it shown today.
    if (window.localStorage.getItem("mike:premium-paywall:v1") === null) {
      const now = new Date().toISOString();
      window.localStorage.setItem("mike:premium-paywall:v1", JSON.stringify({
        variant: "claim",
        firstShownAt: now,
        lastShownAt: now,
        dismissedAt: now,
        claimedAt: null,
      }));
    }
  }, { appleId: PROVIDERS.apple.userId, googleId: PROVIDERS.google.userId });
}

test.beforeEach(async ({ page }) => {
  await seedReturningUser(page);
});

function accountCard(page: Page) {
  return page.locator(".desktop-you-card").filter({
    has: page.getByRole("heading", { name: "Account", exact: true }),
  });
}

async function openSignIn(page: Page): Promise<void> {
  await page.goto("/");
  await page.locator(".desktop-rail").getByRole("button", { name: "You", exact: true }).click();
  await accountCard(page).getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator(".signin-providers")).toBeVisible();
}

async function openAccount(page: Page): Promise<void> {
  await page.locator(".desktop-rail").getByRole("button", { name: "You", exact: true }).click();
  await accountCard(page).getByRole("button", { name: "Manage account", exact: true }).click();
  await expect(page.getByTestId("account-screen")).toBeVisible();
}

async function readSession(page: Page): Promise<StoredSession | null> {
  return page.evaluate((key) => {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) as StoredSession : null;
  }, AUTH_SESSION_KEY);
}

async function readVerifier(page: Page): Promise<string | null> {
  return page.evaluate((key) => window.sessionStorage.getItem(key), VERIFIER_KEY);
}

async function waitForSession(page: Page, accessToken: string): Promise<void> {
  await expect.poll(async () => (await readSession(page))?.accessToken).toBe(accessToken);
}

function tokenCalls(mock: MockNetwork, grantType: "pkce" | "id_token"): RecordedCall[] {
  return mock.calls.filter((call) => {
    if (call.method !== "POST") return false;
    const url = new URL(call.url);
    return url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === grantType;
  });
}

function s256(verifier: string): string {
  return createHash("sha256").update(verifier, "utf8").digest("base64url");
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function expectS256(authorize: URL, verifier: string): void {
  expect(verifier).toMatch(/^[A-Za-z0-9._~-]{43,128}$/);
  expect(authorize.searchParams.get("code_challenge_method")).toBe("s256");
  expect(authorize.searchParams.get("code_challenge")).toBe(s256(verifier));
}

function expectWebPkce(mock: MockNetwork, provider: Provider, appOrigin: string): void {
  expect(mock.authorizeUrl).toBeTruthy();
  expect(mock.callbackUrl).toBeTruthy();
  const authorize = new URL(mock.authorizeUrl!);
  const callback = new URL(mock.callbackUrl!);
  expect(authorize.origin).toBe(SUPABASE_ORIGIN);
  expect(authorize.pathname).toBe("/auth/v1/authorize");
  expect(authorize.searchParams.get("provider")).toBe(provider);
  expect(authorize.searchParams.get("redirect_to")).toBe(`${appOrigin}/auth/callback`);
  expect(authorize.searchParams.get("prompt")).toBe(provider === "google" ? "select_account" : null);
  expect(callback.origin).toBe(appOrigin);
  expect(callback.pathname).toBe("/auth/callback");
  expect(callback.searchParams.get("code")).toBe(`${provider}-auth-code-123`);

  const exchanges = tokenCalls(mock, "pkce");
  expect(exchanges).toHaveLength(1);
  const exchange = exchanges[0];
  expect(exchange.headers.apikey).toBe(ANON_KEY);
  const body = exchange.body as Record<string, unknown>;
  expect(body.auth_code).toBe(`${provider}-auth-code-123`);
  expectS256(authorize, String(body.code_verifier));
}

async function sensitiveAuthParams(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const query = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const queryKeys = ["code", "state", "error", "error_description", "error_code"];
    const hashKeys = ["access_token", "refresh_token", "expires_in", "expires_at", "token_type", "type"];
    return [
      ...queryKeys.filter((key) => query.has(key)).map((key) => `query:${key}`),
      ...hashKeys.filter((key) => hash.has(key)).map((key) => `hash:${key}`),
    ];
  });
}

async function waitForScrubbedCallback(page: Page, appOrigin: string): Promise<void> {
  await expect.poll(() => new URL(page.url()).origin).toBe(appOrigin);
  await expect.poll(() => sensitiveAuthParams(page)).toEqual([]);
  const url = new URL(page.url());
  expect(url.searchParams.get("keep")).toBe("visible");
  const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
  expect(hash.get("keep_hash")).toBe("visible");
  expect(page.url()).not.toContain("auth-code");
  expect(page.url()).not.toContain("orphaned-code");
  expect(page.url()).not.toContain("state-secret");
  expect(page.url()).not.toContain("hash-secret");
  expect(page.url()).not.toContain("access_denied");
  expect(page.url()).not.toContain("server_error");
}

function expectNoOutbound(mock: MockNetwork): void {
  expect(mock.blocked).toEqual([]);
}

async function installNativeBridge(page: Page, results: NativeBridgeResults): Promise<void> {
  await page.addInitScript((bridgeResults) => {
    const calls: NativeCallLog = { apple: [], google: [] };
    const w = window as unknown as { Capacitor?: unknown; __oauthNativeCalls?: NativeCallLog };
    w.__oauthNativeCalls = calls;
    w.Capacitor = {
      getPlatform: () => "ios",
      Plugins: {
        MikeAuth: {
          signInWithApple: async (options: { nonce: string }) => {
            calls.apple.push(options);
            return bridgeResults.apple;
          },
          startWebAuth: async (options: { url: string; callbackScheme: string }) => {
            calls.google.push(options);
            return bridgeResults.google;
          },
        },
      },
    };
  }, results);
}

async function readNativeCalls(page: Page): Promise<NativeCallLog> {
  return page.evaluate(() => {
    const w = window as unknown as { __oauthNativeCalls?: NativeCallLog };
    return w.__oauthNativeCalls ?? { apple: [], google: [] };
  });
}

for (const provider of ["apple", "google"] as const) {
  const fixture = PROVIDERS[provider];
  test(`${provider} web OAuth completes S256 PKCE, persists across reload, and signs out`, async ({ page, baseURL }) => {
    const appOrigin = new URL(baseURL!).origin;
    const mock = await installMockNetwork(page, provider);
    await openSignIn(page);

    await page.getByRole("button", { name: `Continue with ${fixture.label}`, exact: true }).click();
    await waitForSession(page, mock.accessToken);

    expectWebPkce(mock, provider, appOrigin);
    await waitForScrubbedCallback(page, appOrigin);
    expect(await readVerifier(page)).toBeNull();

    // Storage holds the exact, unmasked identity, and the access token is a realistic
    // Supabase JWT whose claims agree with it.
    const stored = await readSession(page);
    expect(stored).toMatchObject({
      accessToken: mock.accessToken,
      refreshToken: fixture.refreshToken,
      user: { id: fixture.userId, email: fixture.email },
    });
    const claims = decodeJwtPayload(mock.accessToken);
    expect(claims.sub).toBe(fixture.userId);
    expect(claims.email).toBe(fixture.email);
    expect(claims.app_metadata).toMatchObject({ provider, providers: [provider] });
    expect(typeof claims.exp).toBe("number");
    expect((claims.exp as number) * 1000).toBeGreaterThan(Date.now());

    // The Account screen intentionally masks the email (accountEmailLabel): the identity
    // row shows the masked label and never the full address.
    await openAccount(page);
    const identity = page.getByTestId("account-identity");
    await expect(identity.locator(".mo-row-detail")).toHaveText(fixture.maskedEmail);
    await expect(identity).not.toContainText(fixture.email);
    // The JWT app_metadata.provider claim drives the identity row title.
    await expect(identity.locator(".mo-row-title")).toHaveText(`Signed in with ${fixture.label}`);

    await page.reload();
    const identityAfterReload = page.getByTestId("account-identity");
    await expect(identityAfterReload.locator(".mo-row-title")).toHaveText(`Signed in with ${fixture.label}`);
    await expect(identityAfterReload.locator(".mo-row-detail")).toHaveText(fixture.maskedEmail);
    await expect(identityAfterReload).not.toContainText(fixture.email);
    const storedAfterReload = await readSession(page);
    expect(storedAfterReload?.accessToken).toBe(mock.accessToken);
    expect(storedAfterReload?.user.id).toBe(fixture.userId);
    expect(storedAfterReload?.user.email).toBe(fixture.email);
    expect(tokenCalls(mock, "pkce")).toHaveLength(1);

    // Sign out through the real UI row on the Account screen (reached by navigation above).
    await page.getByTestId("account-sign-out").click();
    await expect(page.getByTestId("account-guest")).toBeVisible();
    expect(await readSession(page)).toBeNull();
    expect(await readVerifier(page)).toBeNull();
    const logouts = mock.calls.filter((call) => new URL(call.url).pathname === "/auth/v1/logout");
    expect(logouts).toHaveLength(1);
    expect(logouts[0].method).toBe("POST");
    expect(logouts[0].headers.authorization).toBe(`Bearer ${mock.accessToken}`);

    await page.reload();
    await expect(page.getByTestId("account-guest")).toBeVisible();
    await expect(page.getByTestId("account-sign-out")).toHaveCount(0);
    expect(await readSession(page)).toBeNull();
    expectNoOutbound(mock);
  });
}

test("web cancellation returns to sign-in without a session or error and scrubs the callback", async ({ page, baseURL }) => {
  const appOrigin = new URL(baseURL!).origin;
  const mock = await installMockNetwork(page, "apple", { behavior: "canceled" });
  await openSignIn(page);
  await page.getByRole("button", { name: "Continue with Apple", exact: true }).click();

  await waitForScrubbedCallback(page, appOrigin);
  await expect(page.locator(".signin-providers")).toBeVisible();
  await expect(page.locator(".signin").getByRole("alert")).toHaveCount(0);
  expect(tokenCalls(mock, "pkce")).toHaveLength(0);
  expect(await readSession(page)).toBeNull();
  expect(await readVerifier(page)).toBeNull();
  expectNoOutbound(mock);
});

test("web provider errors are visible, scrubbed, and never exchanged", async ({ page, baseURL }) => {
  const appOrigin = new URL(baseURL!).origin;
  const mock = await installMockNetwork(page, "google", { behavior: "provider-error" });
  await openSignIn(page);
  await page.getByRole("button", { name: "Continue with Google", exact: true }).click();

  await waitForScrubbedCallback(page, appOrigin);
  await expect(page.locator(".signin").getByRole("alert")).toHaveText(
    "Couldn't sign in with Google. Try again or use email.",
  );
  expect(tokenCalls(mock, "pkce")).toHaveLength(0);
  expect(await readSession(page)).toBeNull();
  expect(await readVerifier(page)).toBeNull();
  expectNoOutbound(mock);
});

test("web token exchange rejection is visible and leaves no persisted session", async ({ page, baseURL }) => {
  const appOrigin = new URL(baseURL!).origin;
  const mock = await installMockNetwork(page, "apple", { exchangeStatus: 400 });
  await openSignIn(page);
  await page.getByRole("button", { name: "Continue with Apple", exact: true }).click();

  await waitForScrubbedCallback(page, appOrigin);
  await expect(page.locator(".signin").getByRole("alert")).toHaveText(
    "Couldn't sign in with Apple. Try again or use email.",
  );
  expect(tokenCalls(mock, "pkce")).toHaveLength(1);
  expect(await readSession(page)).toBeNull();
  expect(await readVerifier(page)).toBeNull();
  expectNoOutbound(mock);
});

test("a callback without its verifier fails closed and scrubs sensitive params", async ({ page, baseURL }) => {
  const appOrigin = new URL(baseURL!).origin;
  const mock = await installMockNetwork(page, "google");
  await page.goto(
    "/auth/callback?code=orphaned-code&state=state-secret-123&keep=visible#expires_in=3600&keep_hash=visible",
  );

  await waitForScrubbedCallback(page, appOrigin);
  await expect(page.locator(".signin").getByRole("alert")).toHaveText(
    "Your sign-in session expired. Please try again.",
  );
  expect(tokenCalls(mock, "pkce")).toHaveLength(0);
  expect(await readSession(page)).toBeNull();
  expectNoOutbound(mock);
});

test("native iOS Apple bridge hashes the nonce and exchanges the identity token", async ({ page }) => {
  const mock = await installMockNetwork(page, "apple");
  await installNativeBridge(page, {
    apple: {
      identityToken: "native-apple-id-token",
      authorizationCode: "native-apple-authorization-code",
      user: "native-apple-user",
      email: PROVIDERS.apple.email,
    },
    google: { canceled: true },
  });
  await openSignIn(page);
  await page.getByRole("button", { name: "Continue with Apple", exact: true }).click();
  await waitForSession(page, mock.accessToken);

  const native = await readNativeCalls(page);
  expect(native.apple).toHaveLength(1);
  expect(native.google).toHaveLength(0);
  expect(native.apple[0].nonce).toMatch(/^[0-9a-f]{64}$/);
  const exchanges = tokenCalls(mock, "id_token");
  expect(exchanges).toHaveLength(1);
  const body = exchanges[0].body as Record<string, unknown>;
  expect(body).toMatchObject({ provider: "apple", id_token: "native-apple-id-token" });
  const rawNonce = String(body.nonce);
  expect(rawNonce).toMatch(/^[0-9a-f]{64}$/);
  expect(rawNonce).not.toBe(native.apple[0].nonce);
  expect(sha256Hex(rawNonce)).toBe(native.apple[0].nonce);
  expect(mock.authorizeUrl).toBeNull();
  expectNoOutbound(mock);
});

test("native iOS Google bridge uses mike callback and S256 PKCE", async ({ page }) => {
  const mock = await installMockNetwork(page, "google");
  await installNativeBridge(page, {
    apple: { canceled: true },
    google: { callbackUrl: "mike://auth-callback?code=native-google-auth-code" },
  });
  await openSignIn(page);
  await page.getByRole("button", { name: "Continue with Google", exact: true }).click();
  await waitForSession(page, mock.accessToken);

  const native = await readNativeCalls(page);
  expect(native.apple).toHaveLength(0);
  expect(native.google).toHaveLength(1);
  expect(native.google[0].callbackScheme).toBe("mike");
  const authorize = new URL(native.google[0].url);
  expect(authorize.origin).toBe(SUPABASE_ORIGIN);
  expect(authorize.pathname).toBe("/auth/v1/authorize");
  expect(authorize.searchParams.get("provider")).toBe("google");
  expect(authorize.searchParams.get("redirect_to")).toBe("mike://auth-callback");
  expect(authorize.searchParams.get("prompt")).toBe("select_account");

  const exchanges = tokenCalls(mock, "pkce");
  expect(exchanges).toHaveLength(1);
  const body = exchanges[0].body as Record<string, unknown>;
  expect(body.auth_code).toBe("native-google-auth-code");
  expectS256(authorize, String(body.code_verifier));
  expectNoOutbound(mock);
});
