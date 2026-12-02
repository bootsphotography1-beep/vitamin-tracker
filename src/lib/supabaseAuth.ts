/** Mike account access.
 *
 *  Two honest modes, never a fake:
 *   1. A configured build uses the real Supabase GoTrue REST endpoints. The
 *      browser only ever sees the public anon/publishable key from
 *      `VITE_SUPABASE_ANON_KEY`; the service-role key is server-only.
 *   2. An unconfigured build (Simulator / TestFlight without hosted env) uses
 *      a REAL on-device account store in localStorage. Credentials are
 *      validated and stored as a per-account salted SHA-256 hash, never as
 *      plaintext. OAuth is never fabricated: `oauthUrl()` stays null here. */

import { buildDailyCheckInSyncPayload } from "./dailyCheckIn";
import { bytesToHex, NATIVE_OAUTH_REDIRECT_URL, sha256Hex } from "./nativeAuth";

export const AUTH_SESSION_KEY = "mike:auth-session:v1";

export const NOT_CONFIGURED_MESSAGE =
  "Cloud sign-in isn’t available yet. Your account is saved on this device.";

const NETWORK_MESSAGE = "Couldn’t reach the sign-in service. Check your connection and try again.";

export interface SupabaseConfig {
  /** Normalised base URL, empty when unusable. */
  url: string;
  /** Public anon / publishable key only. */
  anonKey: string;
  configured: boolean;
}

export interface AuthUser {
  id: string;
  email: string;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  /** Epoch ms. An expired session is a signed-out session. */
  expiresAt: number;
  user: AuthUser;
}

export interface AuthOutcome {
  ok: boolean;
  message: string;
  /** Present only after a real sign-in/sign-up succeeded. */
  session: AuthSession | null;
  /** True when GoTrue accepted the sign-up but requires an email confirmation. */
  needsConfirmation: boolean;
}

const URL_PLACEHOLDERS = [
  "your-project",
  "your-supabase",
  "placeholder",
  "example.",
  "change-me",
  "changeme",
  "replace-me",
  "<",
];
const KEY_PLACEHOLDERS = [
  "your-",
  "placeholder",
  "example",
  "change-me",
  "changeme",
  "replace-me",
  "<",
  // A service-role key must never be accepted as a browser key.
  "service_role",
  "service-role",
];

function hasPlaceholder(value: string, markers: string[]): boolean {
  const lower = value.toLowerCase();
  return markers.some((marker) => lower.includes(marker));
}

/** A usable Supabase URL is a real http(s) URL, not a doc placeholder. */
export function validSupabaseUrl(value: string): boolean {
  const url = value.trim();
  if (!url || hasPlaceholder(url, URL_PLACEHOLDERS)) return false;
  try {
    const parsed = new URL(url);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

/** Pure config test, exported so the placeholder scaffold can be pinned. */
export function isConfiguredSupabaseEnv(url: string, key: string): boolean {
  const trimmedKey = key.trim();
  return validSupabaseUrl(url) && trimmedKey.length > 0 && !hasPlaceholder(trimmedKey, KEY_PLACEHOLDERS);
}

function trimEnv(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Read the browser-safe environment at call time (never cached secrets). */
export function readSupabaseConfig(): SupabaseConfig {
  // Static `import.meta.env.VITE_*` property access is required so Vite
  // inlines the public config values into production and Capacitor bundles.
  const rawUrl = trimEnv(typeof import.meta !== "undefined" && import.meta.env ? import.meta.env.VITE_SUPABASE_URL : "");
  const anonKey = trimEnv(typeof import.meta !== "undefined" && import.meta.env ? import.meta.env.VITE_SUPABASE_ANON_KEY : "");
  return {
    url: validSupabaseUrl(rawUrl) ? rawUrl.replace(/\/+$/, "") : "",
    anonKey,
    configured: isConfiguredSupabaseEnv(rawUrl, anonKey),
  };
}

/** Match supabase/config.toml: minimum_password_length = 8. */
export function validateCredentials(email: string, password: string): string | null {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return "Enter a valid email address.";
  if (password.length < 8) return "Password must be at least 8 characters.";
  return null;
}

function userFrom(value: unknown): AuthUser {
  if (typeof value !== "object" || value === null) return { id: "", email: "" };
  const obj = value as Record<string, unknown>;
  return {
    id: typeof obj.id === "string" ? obj.id : "",
    email: typeof obj.email === "string" ? obj.email : "",
  };
}

function sessionFrom(body: unknown): AuthSession | null {
  if (typeof body !== "object" || body === null) return null;
  const obj = body as Record<string, unknown>;
  const accessToken = typeof obj.access_token === "string" ? obj.access_token : "";
  const refreshToken = typeof obj.refresh_token === "string" ? obj.refresh_token : "";
  if (!accessToken || !refreshToken) return null;
  const user = userFrom(obj.user ?? obj);
  if (!user.id) return null;
  const seconds = Number(obj.expires_in);
  const ttl = Number.isFinite(seconds) && seconds > 0 ? seconds : 3600;
  return { accessToken, refreshToken, expiresAt: Date.now() + ttl * 1000, user };
}

function errorMessage(body: unknown, status: number): string {
  if (typeof body === "object" && body !== null) {
    const obj = body as Record<string, unknown>;
    for (const key of ["msg", "message", "error_description", "error"]) {
      const value = obj[key];
      if (typeof value === "string" && value.trim()) return value;
    }
  }
  return `Sign-in failed (${status}). Please try again.`;
}

interface RequestResult {
  ok: boolean;
  data: unknown;
  error: string | null;
}

function requestHeaders(anonKey: string, accessToken?: string): Record<string, string> {
  return {
    apikey: anonKey,
    Accept: "application/json",
    "Content-Type": "application/json",
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
  };
}

/** GoTrue REST call with a hard timeout and no credential logging. */
async function call(endpoint: string, method: "GET" | "POST", body?: object, accessToken?: string): Promise<RequestResult> {
  const config = readSupabaseConfig();
  if (!config.configured) return { ok: false, data: null, error: NOT_CONFIGURED_MESSAGE };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(`${config.url}${endpoint}`, {
      method,
      headers: requestHeaders(config.anonKey, accessToken),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) return { ok: false, data, error: errorMessage(data, response.status) };
    return { ok: true, data, error: null };
  } catch {
    return { ok: false, data: null, error: NETWORK_MESSAGE };
  } finally {
    clearTimeout(timeout);
  }
}

/* ------------------------------------------------------------------ *
 * On-device accounts (unconfigured builds only)
 *
 * A real account record is persisted in localStorage. Passwords are never
 * stored: each account gets a fresh random salt and we persist only
 * SHA-256(`salt:password`). WebCrypto is used when available; the pure-JS
 * implementation below keeps the same answer in happy-dom / older WebViews.
 * ------------------------------------------------------------------ */

const LOCAL_ACCOUNTS_KEY = "mike:local-accounts:v1";
const LOCAL_SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000;

interface LocalAccount {
  id: string;
  email: string;
  salt: string;
  passwordHash: string;
  createdAt: number;
}

function localAccounts(): LocalAccount[] {
  try {
    const raw = localStorage.getItem(LOCAL_ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is LocalAccount => {
      if (typeof item !== "object" || item === null) return false;
      const obj = item as Record<string, unknown>;
      return (
        typeof obj.id === "string" && !!obj.id &&
        typeof obj.email === "string" && !!obj.email &&
        typeof obj.salt === "string" && !!obj.salt &&
        typeof obj.passwordHash === "string" && !!obj.passwordHash
      );
    });
  } catch {
    return [];
  }
}

function saveLocalAccounts(accounts: LocalAccount[]): boolean {
  try {
    localStorage.setItem(LOCAL_ACCOUNTS_KEY, JSON.stringify(accounts));
    return true;
  } catch {
    return false;
  }
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function newSalt(): string {
  const bytes = new Uint8Array(16);
  const cryptoObj = (globalThis as { crypto?: { getRandomValues?: (array: Uint8Array) => Uint8Array } }).crypto;
  if (typeof cryptoObj?.getRandomValues === "function") cryptoObj.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return bytesToHex(bytes);
}

function localSession(id: string, email: string): AuthSession {
  return {
    accessToken: `local-${id}`,
    refreshToken: `local-refresh-${id}`,
    expiresAt: Date.now() + LOCAL_SESSION_TTL_MS,
    user: { id, email },
  };
}

function localFailure(message: string): AuthOutcome {
  return { ok: false, message, session: null, needsConfirmation: false };
}

async function localSignUp(email: string, password: string): Promise<AuthOutcome> {
  const normalized = normalizeEmail(email);
  const accounts = localAccounts();
  if (accounts.some((account) => account.email === normalized)) {
    return localFailure("An account with this email already exists. Sign in instead.");
  }
  const salt = newSalt();
  const passwordHash = await sha256Hex(`${salt}:${password}`);
  const id = `acct-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const account: LocalAccount = { id, email: normalized, salt, passwordHash, createdAt: Date.now() };
  if (!saveLocalAccounts([...accounts, account])) {
    return localFailure("Couldn’t save this account on the device. Check your storage settings and try again.");
  }
  const session = localSession(id, normalized);
  writeStoredSession(session);
  return { ok: true, session, needsConfirmation: false, message: "Account created." };
}

async function localSignIn(email: string, password: string): Promise<AuthOutcome> {
  const normalized = normalizeEmail(email);
  const account = localAccounts().find((item) => item.email === normalized);
  if (!account) return localFailure("Incorrect email or password.");
  const passwordHash = await sha256Hex(`${account.salt}:${password}`);
  if (passwordHash !== account.passwordHash) return localFailure("Incorrect email or password.");
  const session = localSession(account.id, account.email);
  writeStoredSession(session);
  return { ok: true, session, needsConfirmation: false, message: "Signed in." };
}

/** Real GoTrue sign-up. A confirmation-enabled project returns a user with no
 *  session — that is reported truthfully as `needsConfirmation`. When Supabase
 *  is not configured, a real on-device account is created instead. */
function authRedirectUrl(): string | undefined {
  if (typeof window === "undefined" || !window.location) return undefined;
  const { origin, pathname, protocol } = window.location;
  if (protocol !== "http:" && protocol !== "https:") return undefined;
  if (!origin) return undefined;
  return `${origin}${pathname || "/"}`;
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const json = atob(padded);
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function signUpWithEmail(email: string, password: string): Promise<AuthOutcome> {
  const invalid = validateCredentials(email, password);
  if (invalid) return localFailure(invalid);
  if (!readSupabaseConfig().configured) return localSignUp(email, password);
  const redirect = authRedirectUrl();
  const endpoint = redirect ? `/auth/v1/signup?redirect_to=${encodeURIComponent(redirect)}` : "/auth/v1/signup";
  const body: Record<string, unknown> = { email: email.trim(), password };
  if (redirect) body.options = { email_redirect_to: redirect };
  const result = await call(endpoint, "POST", body);
  if (!result.ok) return { ok: false, message: result.error ?? NETWORK_MESSAGE, session: null, needsConfirmation: false };
  const session = sessionFrom(result.data);
  if (session) writeStoredSession(session);
  return {
    ok: true,
    session,
    needsConfirmation: session == null,
    message: session
      ? "Account created — you’re signed in."
      : "Check your email to confirm your address, then sign in.",
  };
}

export async function resendVerificationEmail(email: string): Promise<AuthOutcome> {
  const trimmed = email.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return localFailure("Enter a valid email address.");
  if (!readSupabaseConfig().configured) return localFailure(NOT_CONFIGURED_MESSAGE);
  const redirect = authRedirectUrl();
  const endpoint = redirect ? `/auth/v1/resend?redirect_to=${encodeURIComponent(redirect)}` : "/auth/v1/resend";
  const body: Record<string, unknown> = { type: "signup", email: trimmed };
  if (redirect) body.options = { email_redirect_to: redirect };
  const result = await call(endpoint, "POST", body);
  if (!result.ok) return { ok: false, message: result.error ?? NETWORK_MESSAGE, session: null, needsConfirmation: false };
  return { ok: true, session: null, needsConfirmation: true, message: "Verification email sent. Check your inbox." };
}

export async function verifyEmailOtp(email: string, token: string): Promise<AuthOutcome> {
  const trimmedEmail = email.trim();
  const trimmedToken = token.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) return localFailure("Enter a valid email address.");
  if (!trimmedToken) return localFailure("Enter the verification code.");
  if (!readSupabaseConfig().configured) return localFailure(NOT_CONFIGURED_MESSAGE);
  const result = await call("/auth/v1/verify", "POST", { type: "signup", email: trimmedEmail, token: trimmedToken });
  if (!result.ok) return { ok: false, message: result.error ?? NETWORK_MESSAGE, session: null, needsConfirmation: false };
  const session = sessionFrom(result.data);
  if (session) writeStoredSession(session);
  return {
    ok: true,
    session,
    needsConfirmation: false,
    message: session ? "Email verified — you’re signed in." : "Email verified. Sign in to continue.",
  };
}

export function consumeAuthCallbackFromUrl(): AuthSession | null {
  if (typeof window === "undefined" || !window.location) return null;
  if (!readSupabaseConfig().configured) return null;
  const rawHash = window.location.hash || "";
  const hash = rawHash.startsWith("#") ? rawHash.slice(1) : rawHash;
  if (!hash) return null;
  const params = new URLSearchParams(hash);
  const accessToken = params.get("access_token");
  const refreshToken = params.get("refresh_token");
  if (!accessToken || !refreshToken) return null;
  const type = params.get("type");
  if (type && type !== "signup" && type !== "email") return null;
  const consumed = new Set(["access_token", "refresh_token", "expires_in", "expires_at", "token_type", "type"]);
  const remaining = new URLSearchParams();
  for (const [key, value] of params.entries()) {
    if (!consumed.has(key)) remaining.append(key, value);
  }
  const newHash = remaining.toString();
  const next = `${window.location.pathname}${window.location.search}${newHash ? `#${newHash}` : ""}`;
  try {
    window.history.replaceState(window.history.state, "", next);
  } catch {
    // Some embedded web views restrict history changes.
  }
  const payload = decodeJwtPayload(accessToken);
  const sub = typeof payload?.sub === "string" ? payload.sub : "";
  const email = typeof payload?.email === "string" ? payload.email : "";
  const expiresAt = typeof payload?.exp === "number" ? payload.exp * 1000 : 0;
  if (!sub || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
  // The provider verifies the token with GoTrue before accepting this identity.
  return { accessToken, refreshToken, expiresAt, user: { id: sub, email } };
}

async function exchangeToken(endpoint: string, body: object): Promise<AuthOutcome> {
  const result = await call(endpoint, "POST", body);
  if (!result.ok) return { ok: false, message: result.error ?? NETWORK_MESSAGE, session: null, needsConfirmation: false };
  const session = sessionFrom(result.data);
  if (!session) return { ok: false, message: "Sign-in did not return a session. Please try again.", session: null, needsConfirmation: false };
  writeStoredSession(session);
  return { ok: true, session, needsConfirmation: false, message: "Signed in." };
}

export async function signInWithEmail(email: string, password: string): Promise<AuthOutcome> {
  const invalid = validateCredentials(email, password);
  if (invalid) return localFailure(invalid);
  if (!readSupabaseConfig().configured) return localSignIn(email, password);
  return exchangeToken("/auth/v1/token?grant_type=password", { email: email.trim(), password });
}

/** Exchange an Apple identity token + raw nonce for a GoTrue session. */
export async function signInWithAppleIdToken(idToken: string, rawNonce: string): Promise<AuthOutcome> {
  if (!idToken.trim() || !rawNonce.trim()) {
    return localFailure("Apple sign-in didn't return an identity token.");
  }
  return exchangeToken("/auth/v1/token?grant_type=id_token", {
    provider: "apple",
    id_token: idToken,
    nonce: rawNonce,
  });
}

/** Exchange a Supabase PKCE authorization code + verifier for a GoTrue session. */
export async function exchangePkceCode(authCode: string, codeVerifier: string): Promise<AuthOutcome> {
  const trimmedCode = authCode.trim();
  if (!trimmedCode || !codeVerifier.trim()) {
    return localFailure("Sign-in didn't return an authorization code.");
  }
  return exchangeToken("/auth/v1/token?grant_type=pkce", {
    auth_code: trimmedCode,
    code_verifier: codeVerifier,
  });
}

export type NativeOAuthCallbackResult =
  | { ok: true; code: string }
  | { ok: false; error: string; errorDescription?: string };

/** Parse a `mike://auth-callback` URL from ASWebAuthenticationSession. */
export function parseNativeOAuthCallback(callbackUrl: string): NativeOAuthCallbackResult {
  let parsed: URL;
  try {
    parsed = new URL(callbackUrl);
  } catch {
    return { ok: false, error: "invalid_callback" };
  }
  if (parsed.protocol !== "mike:" || parsed.host !== "auth-callback" || (parsed.pathname !== "" && parsed.pathname !== "/")) {
    return { ok: false, error: "invalid_callback" };
  }

  const query = parsed.searchParams;
  const rawHash = parsed.hash.startsWith("#") ? parsed.hash.slice(1) : parsed.hash;
  const fragment = new URLSearchParams(rawHash);

  const error = query.get("error")?.trim() || fragment.get("error")?.trim() || "";
  const errorDescription = query.get("error_description")?.trim() || fragment.get("error_description")?.trim() || "";
  if (error || errorDescription) {
    return {
      ok: false,
      error: error || "oauth_error",
      ...(errorDescription ? { errorDescription } : {}),
    };
  }

  const code = query.get("code")?.trim() || fragment.get("code")?.trim() || "";
  if (!code) return { ok: false, error: "missing_code" };
  return { ok: true, code };
}

/** Always clears the local session; the server logout is best-effort. */
export async function signOut(): Promise<AuthOutcome> {
  const session = readStoredSession();
  clearStoredSession();
  if (!readSupabaseConfig().configured || !session) {
    return { ok: true, message: "Signed out.", session: null, needsConfirmation: false };
  }
  const result = await call("/auth/v1/logout", "POST", undefined, session.accessToken);
  return {
    ok: true,
    message: result.ok ? "Signed out." : `Signed out on this device. ${result.error ?? ""}`.trim(),
    session: null,
    needsConfirmation: false,
  };
}

/** Verify a restored token against GoTrue. Never called in an unconfigured build. */
export async function fetchAuthUser(accessToken: string): Promise<{ ok: boolean; user: AuthUser | null; unauthorized: boolean }> {
  const result = await call("/auth/v1/user", "GET", undefined, accessToken);
  if (result.ok) return { ok: true, user: userFrom(result.data), unauthorized: false };
  return { ok: false, user: null, unauthorized: typeof result.error === "string" && /401|invalid|expired/i.test(result.error) };
}

/** A real authorize URL, or null when OAuth cannot work in this build. */
export function oauthUrl(provider: "apple" | "google"): string | null {
  const config = readSupabaseConfig();
  if (!config.configured) return null;
  const params = new URLSearchParams({ provider });
  if (typeof window !== "undefined" && window.location?.origin) {
    params.set("redirect_to", `${window.location.origin}${window.location.pathname}`);
  }
  return `${config.url}/auth/v1/authorize?${params.toString()}`;
}

/** Native iOS PKCE authorize URL targeting the `mike://auth-callback` scheme. */
export function nativeOAuthUrl(provider: "apple" | "google", codeChallenge: string): string | null {
  const config = readSupabaseConfig();
  if (!config.configured) return null;
  const challenge = codeChallenge.trim();
  if (!challenge) return null;
  const params = new URLSearchParams({
    provider,
    redirect_to: NATIVE_OAUTH_REDIRECT_URL,
    code_challenge: challenge,
    code_challenge_method: "s256",
  });
  return `${config.url}/auth/v1/authorize?${params.toString()}`;
}

export function writeStoredSession(session: AuthSession): void {
  try {
    localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Storage may be blocked: the session simply will not survive a reload.
  }
}

/** Sync metadata for the signed-in account. Pure and network-free: it only
 *  shapes the payload (check-ins always sanitized) and does not call any
 *  endpoint. No request in this module sends it yet. */
export function buildAccountSyncMetadata(state: Parameters<typeof buildDailyCheckInSyncPayload>[0]): {
  dailyCheckIns: ReturnType<typeof buildDailyCheckInSyncPayload>["dailyCheckIns"];
} {
  return buildDailyCheckInSyncPayload(state);
}

export function clearStoredSession(): void {
  try {
    localStorage.removeItem(AUTH_SESSION_KEY);
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}

/** Malformed, expired or fake session data is discarded, never trusted. */
export function readStoredSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(AUTH_SESSION_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      clearStoredSession();
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    const accessToken = obj.accessToken;
    const refreshToken = obj.refreshToken;
    const expiresAt = obj.expiresAt;
    const user = userFrom(obj.user);
    if (
      typeof accessToken !== "string" || !accessToken ||
      typeof refreshToken !== "string" || !refreshToken ||
      typeof expiresAt !== "number" || !Number.isFinite(expiresAt) || !user.id
    ) {
      clearStoredSession();
      return null;
    }
    if (expiresAt <= Date.now()) {
      clearStoredSession();
      return null;
    }
    return { accessToken, refreshToken, expiresAt, user };
  } catch {
    clearStoredSession();
    return null;
  }
}
