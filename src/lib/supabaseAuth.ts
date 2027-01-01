/** Mike account access.
 *
 *  Two honest modes, never a fake:
 *   1. A configured build uses the real Supabase GoTrue REST endpoints. The
 *      browser only ever sees the public anon/publishable key from
 *      `VITE_SUPABASE_ANON_KEY`; the service-role key is server-only.
 *   2. An unconfigured build (Simulator / TestFlight without hosted env) uses
 *      a REAL on-device account store in localStorage. Credentials are
 *      validated and stored as a per-account salted SHA-256 hash, never as
 *      plaintext. OAuth is never fabricated in this mode. */

import { bytesToHex, NATIVE_OAUTH_REDIRECT_URL, sha256Hex } from "./nativeAuth";
import { WEB_OAUTH_CALLBACK_PATH } from "./webOAuth";
import { msg, t } from "../i18n";

export const AUTH_SESSION_KEY = "mike:auth-session:v1";

export const NOT_CONFIGURED_MESSAGE =
  msg("Cloud sign-in isn’t available yet. Your account is saved here.");

/* ------------------------------------------------------------------ *
 * Auth generation counter
 *
 * Every sign-out, account deletion, or provider switch increments this.
 * An async token exchange captures the generation when it starts and
 * checks it before persisting a session: if the generation moved, the
 * user signed out (or deleted the account) while the request was in
 * flight, and the late response must NOT write storage or hand back a
 * session. Clearing the verifier alone cannot stop this — the exchange
 * already has the code and verifier in memory.
 * ------------------------------------------------------------------ */

let authGeneration = 0;

/** Current auth generation. Async auth operations capture this at start. */
export function currentAuthGeneration(): number {
  return authGeneration;
}

/** Invalidate all in-flight auth operations (sign-out, account deletion). */
export function bumpAuthGeneration(): number {
  return ++authGeneration;
}

const NETWORK_MESSAGE = msg("Couldn’t reach the sign-in service. Check your connection and try again.");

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
  firstName?: string | null;
  foundingPremiumClaimedAt?: string | null;
  createdAt?: string;
  foundingNoticeSeen?: boolean;
  paywallVariant?: "subscribe" | "claim" | null;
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
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return t("Enter a valid email address.");
  if (password.length < 8) return t("Password must be at least 8 characters.");
  return null;
}

function trimmedNonEmpty(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Only the round-12 CTA-test values are valid; round-11 values read as unset. */
function parsePaywallVariant(value: unknown): "subscribe" | "claim" | undefined {
  return value === "subscribe" || value === "claim" ? value : undefined;
}

function extractFirstName(obj: Record<string, unknown>, meta: Record<string, unknown> | null): string | undefined {
  const direct = trimmedNonEmpty(obj.firstName);
  if (direct) return direct;
  if (!meta) return undefined;
  const fromFirst = trimmedNonEmpty(meta.first_name) ?? trimmedNonEmpty(meta.given_name);
  if (fromFirst) return fromFirst;
  const full = trimmedNonEmpty(meta.full_name) ?? trimmedNonEmpty(meta.name);
  if (!full) return undefined;
  const firstWord = full.split(/\s+/)[0];
  return firstWord || undefined;
}

function userFrom(value: unknown): AuthUser {
  if (typeof value !== "object" || value === null) return { id: "", email: "" };
  const obj = value as Record<string, unknown>;
  const meta =
    typeof obj.user_metadata === "object" && obj.user_metadata !== null
      ? (obj.user_metadata as Record<string, unknown>)
      : null;

  const firstName = extractFirstName(obj, meta);
  const foundingPremiumClaimedAt =
    trimmedNonEmpty(obj.foundingPremiumClaimedAt) ??
    (meta ? trimmedNonEmpty(meta.founding_premium_claimed_at) : undefined);
  const paywallVariant =
    parsePaywallVariant(obj.paywallVariant) ??
    (meta ? parsePaywallVariant(meta.paywall_variant) : undefined);

  return {
    id: typeof obj.id === "string" ? obj.id : "",
    email: typeof obj.email === "string" ? obj.email : "",
    ...(firstName !== undefined ? { firstName } : {}),
    // Restored sessions wait for GoTrue's live profile and receipt before the first greeting.
    ...(typeof obj.created_at === "string" ? { createdAt: obj.created_at } : {}),
    ...(meta?.founding_notice_seen === true ? { foundingNoticeSeen: true } : {}),
    ...(foundingPremiumClaimedAt !== undefined ? { foundingPremiumClaimedAt } : {}),
    ...(paywallVariant !== undefined ? { paywallVariant } : {}),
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
  return t("Sign-in failed ({status}). Please try again.", { status });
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
async function call(endpoint: string, method: "GET" | "POST" | "PUT", body?: object, accessToken?: string): Promise<RequestResult> {
  const config = readSupabaseConfig();
  if (!config.configured) return { ok: false, data: null, error: t(NOT_CONFIGURED_MESSAGE) };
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
    return { ok: false, data: null, error: t(NETWORK_MESSAGE) };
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
  const generation = authGeneration;
  const normalized = normalizeEmail(email);
  const accounts = localAccounts();
  if (accounts.some((account) => account.email === normalized)) {
    return localFailure(t("An account with this email already exists. Sign in instead."));
  }
  const salt = newSalt();
  const passwordHash = await sha256Hex(`${salt}:${password}`);
  if (generation !== authGeneration) return localFailure(t("Signed out."));
  const id = `acct-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const account: LocalAccount = { id, email: normalized, salt, passwordHash, createdAt: Date.now() };
  if (!saveLocalAccounts([...accounts, account])) {
    return localFailure(t("Couldn’t save this account here. Check your storage settings and try again."));
  }
  const session = localSession(id, normalized);
  writeStoredSession(session);
  return { ok: true, session, needsConfirmation: false, message: t("Account created.") };
}

async function localSignIn(email: string, password: string): Promise<AuthOutcome> {
  const generation = authGeneration;
  const normalized = normalizeEmail(email);
  const account = localAccounts().find((item) => item.email === normalized);
  if (!account) return localFailure(t("Incorrect email or password."));
  const passwordHash = await sha256Hex(`${account.salt}:${password}`);
  if (generation !== authGeneration) return localFailure(t("Signed out."));
  if (passwordHash !== account.passwordHash) return localFailure(t("Incorrect email or password."));
  const session = localSession(account.id, account.email);
  writeStoredSession(session);
  return { ok: true, session, needsConfirmation: false, message: t("Signed in.") };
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
  const generation = authGeneration;
  const invalid = validateCredentials(email, password);
  if (invalid) return localFailure(invalid);
  if (!readSupabaseConfig().configured) return localSignUp(email, password);
  const redirect = authRedirectUrl();
  const endpoint = redirect ? `/auth/v1/signup?redirect_to=${encodeURIComponent(redirect)}` : "/auth/v1/signup";
  const body: Record<string, unknown> = { email: email.trim(), password };
  if (redirect) body.options = { email_redirect_to: redirect };
  const result = await call(endpoint, "POST", body);
  if (!result.ok) return { ok: false, message: result.error ?? t(NETWORK_MESSAGE), session: null, needsConfirmation: false };
  const session = sessionFrom(result.data);
  // Signed out / deleted while the request was in flight: drop the session.
  if (generation !== authGeneration) {
    return { ok: false, message: t("Signed out."), session: null, needsConfirmation: false };
  }
  if (session) writeStoredSession(session);
  return {
    ok: true,
    session,
    needsConfirmation: session == null,
    message: session
      ? t("Account created — you’re signed in.")
      : t("Check your email to confirm your address, then sign in."),
  };
}

export async function resendVerificationEmail(email: string): Promise<AuthOutcome> {
  const trimmed = email.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return localFailure(t("Enter a valid email address."));
  if (!readSupabaseConfig().configured) return localFailure(t(NOT_CONFIGURED_MESSAGE));
  const redirect = authRedirectUrl();
  const endpoint = redirect ? `/auth/v1/resend?redirect_to=${encodeURIComponent(redirect)}` : "/auth/v1/resend";
  const body: Record<string, unknown> = { type: "signup", email: trimmed };
  if (redirect) body.options = { email_redirect_to: redirect };
  const result = await call(endpoint, "POST", body);
  if (!result.ok) return { ok: false, message: result.error ?? t(NETWORK_MESSAGE), session: null, needsConfirmation: false };
  return { ok: true, session: null, needsConfirmation: true, message: t("Verification email sent. Check your inbox.") };
}

export async function verifyEmailOtp(email: string, token: string): Promise<AuthOutcome> {
  const generation = authGeneration;
  const trimmedEmail = email.trim();
  const trimmedToken = token.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) return localFailure(t("Enter a valid email address."));
  if (!trimmedToken) return localFailure(t("Enter the verification code."));
  if (!readSupabaseConfig().configured) return localFailure(t(NOT_CONFIGURED_MESSAGE));
  const result = await call("/auth/v1/verify", "POST", { type: "signup", email: trimmedEmail, token: trimmedToken });
  if (!result.ok) return { ok: false, message: result.error ?? t(NETWORK_MESSAGE), session: null, needsConfirmation: false };
  if (generation !== authGeneration) {
    return { ok: false, message: t("Signed out."), session: null, needsConfirmation: false };
  }
  const session = sessionFrom(result.data);
  if (session) writeStoredSession(session);
  return {
    ok: true,
    session,
    needsConfirmation: false,
    message: session ? t("Email verified — you’re signed in.") : t("Email verified. Sign in to continue."),
  };
}

export function consumeAuthCallbackFromUrl(): AuthSession | null {
  if (typeof window === "undefined" || !window.location) return null;
  if (!readSupabaseConfig().configured) return null;

  // The web OAuth callback path must never admit a legacy email hash: a URL
  // carrying both an OAuth code and email tokens is ambiguous mixed
  // credentials. Scrub the hash tokens and fail closed — the web OAuth
  // consumer owns this path.
  if (window.location.pathname === WEB_OAUTH_CALLBACK_PATH) {
    const rawHash = window.location.hash || "";
    const hash = rawHash.startsWith("#") ? rawHash.slice(1) : rawHash;
    if (hash) {
      const params = new URLSearchParams(hash);
      const sensitive = new Set(["access_token", "refresh_token", "expires_in", "expires_at", "token_type", "type"]);
      let changed = false;
      for (const key of sensitive) {
        if (params.has(key)) {
          params.delete(key);
          changed = true;
        }
      }
      if (changed) {
        const remaining = params.toString();
        const next = `${window.location.pathname}${window.location.search}${remaining ? `#${remaining}` : ""}`;
        try {
          window.history.replaceState(window.history.state, "", next);
        } catch {
          // Some embedded web views restrict history changes.
        }
      }
    }
    return null;
  }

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
  return { accessToken, refreshToken, expiresAt, user: userFrom({ id: sub, email, user_metadata: payload?.user_metadata }) };
}

async function exchangeToken(endpoint: string, body: object, expectedGeneration?: number): Promise<AuthOutcome> {
  // When the caller captured a generation before a user-facing step (native
  // sheet, web redirect), pass it here: snapshotting `authGeneration` at call
  // time would miss a sign-out that landed while the sheet was open.
  const generation = expectedGeneration ?? authGeneration;
  const result = await call(endpoint, "POST", body);
  if (!result.ok) return { ok: false, message: result.error ?? t(NETWORK_MESSAGE), session: null, needsConfirmation: false };
  const session = sessionFrom(result.data);
  if (!session) return { ok: false, message: t("Sign-in did not return a session. Please try again."), session: null, needsConfirmation: false };
  // A sign-out or account deletion landed while the exchange was in flight:
  // never persist a session the user has already left.
  if (generation !== authGeneration) {
    return { ok: false, message: t("Signed out."), session: null, needsConfirmation: false };
  }
  writeStoredSession(session);
  return { ok: true, session, needsConfirmation: false, message: t("Signed in.") };
}

export async function signInWithEmail(email: string, password: string): Promise<AuthOutcome> {
  const invalid = validateCredentials(email, password);
  if (invalid) return localFailure(invalid);
  if (!readSupabaseConfig().configured) return localSignIn(email, password);
  return exchangeToken("/auth/v1/token?grant_type=password", { email: email.trim(), password });
}

/** Exchange an Apple identity token + raw nonce for a GoTrue session.
 *  `expectedGeneration` pins the auth generation captured before the native
 *  sheet opened, so a sign-out during the sheet invalidates the exchange. */
export async function signInWithAppleIdToken(idToken: string, rawNonce: string, expectedGeneration?: number): Promise<AuthOutcome> {
  if (!idToken.trim() || !rawNonce.trim()) {
    return localFailure(t("Apple sign-in didn't return an identity token."));
  }
  return exchangeToken("/auth/v1/token?grant_type=id_token", {
    provider: "apple",
    id_token: idToken,
    nonce: rawNonce,
  }, expectedGeneration);
}

/** Exchange a Supabase PKCE authorization code + verifier for a GoTrue session.
 *  `expectedGeneration` pins the auth generation captured before the user-facing
 *  step (native sheet or web redirect) so a mid-flow sign-out invalidates it. */
export async function exchangePkceCode(authCode: string, codeVerifier: string, expectedGeneration?: number): Promise<AuthOutcome> {
  const trimmedCode = authCode.trim();
  if (!trimmedCode || !codeVerifier.trim()) {
    return localFailure(t("Sign-in didn't return an authorization code."));
  }
  return exchangeToken("/auth/v1/token?grant_type=pkce", {
    auth_code: trimmedCode,
    code_verifier: codeVerifier,
  }, expectedGeneration);
}

export type NativeOAuthCallbackResult =
  | { ok: true; code: string }
  | { ok: false; canceled: boolean; error: string; errorDescription?: string };

/** Parse a `mike://auth-callback` URL from ASWebAuthenticationSession.
 *
 * Rejects URLs with embedded userinfo, duplicate or mixed (query+fragment)
 * authorization codes, and wrong scheme/host. `access_denied` is surfaced as
 * a cancellation (canceled: true), not a generic failure. */
export function parseNativeOAuthCallback(callbackUrl: string): NativeOAuthCallbackResult {
  let parsed: URL;
  try {
    parsed = new URL(callbackUrl);
  } catch {
    return { ok: false, canceled: false, error: "invalid_callback" };
  }
  // No user:pass@ embedded in the callback URL.
  if (parsed.username || parsed.password) {
    return { ok: false, canceled: false, error: "invalid_callback" };
  }
  if (parsed.protocol !== "mike:" || parsed.host !== "auth-callback" || (parsed.pathname !== "" && parsed.pathname !== "/")) {
    return { ok: false, canceled: false, error: "invalid_callback" };
  }

  const query = parsed.searchParams;
  const rawHash = parsed.hash.startsWith("#") ? parsed.hash.slice(1) : parsed.hash;
  const fragment = new URLSearchParams(rawHash);

  const error = query.get("error")?.trim() || fragment.get("error")?.trim() || "";
  const errorDescription = query.get("error_description")?.trim() || fragment.get("error_description")?.trim() || "";
  if (error || errorDescription) {
    return {
      ok: false,
      canceled: error === "access_denied",
      error: error || "oauth_error",
      ...(errorDescription ? { errorDescription } : {}),
    };
  }

  // Duplicate or mixed codes (repeated ?code=, or code in both query and
  // fragment) are ambiguous: reject rather than guess. Raw occurrences are
  // counted BEFORE empty values are filtered out: a repeated ?code= is
  // ambiguous even when one value is empty (?code=abc&code= or ?code=abc#code=),
  // matching the web consumer's duplicate detection.
  const rawCodeCount = query.getAll("code").length + fragment.getAll("code").length;
  const queryCodes = query.getAll("code").map((c) => c.trim()).filter(Boolean);
  const fragmentCodes = fragment.getAll("code").map((c) => c.trim()).filter(Boolean);
  const allCodes = [...queryCodes, ...fragmentCodes];
  if (rawCodeCount === 0) return { ok: false, canceled: false, error: "missing_code" };
  if (rawCodeCount > 1) return { ok: false, canceled: false, error: "invalid_callback" };
  // A single raw occurrence that is empty or whitespace-only carries no usable code.
  if (allCodes.length === 0) return { ok: false, canceled: false, error: "missing_code" };
  return { ok: true, code: allCodes[0] };
}

/** Always clears the local session; the server logout is best-effort.
 *  Bumps the auth generation first so any in-flight token exchange
 *  cannot persist a session after this sign-out. */
export async function signOut(): Promise<AuthOutcome> {
  bumpAuthGeneration();
  const session = readStoredSession();
  clearStoredSession();
  if (!readSupabaseConfig().configured || !session) {
    return { ok: true, message: t("Signed out."), session: null, needsConfirmation: false };
  }
  const result = await call("/auth/v1/logout", "POST", undefined, session.accessToken);
  return {
    ok: true,
    message: result.ok
      ? t("Signed out.")
      : result.error
        ? t("Signed out here. {error}", { error: result.error })
        : t("Signed out here."),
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

function updateStoredSessionUser(patch: Partial<AuthUser>, parsedUser?: AuthUser): AuthUser | undefined {
  const stored = readRefreshableSession();
  const baseUser = stored?.user ?? parsedUser;
  if (!baseUser) return parsedUser;
  const merged: AuthUser = {
    ...baseUser,
    ...(parsedUser?.id ? parsedUser : {}),
    ...patch,
  };
  if (stored && (!parsedUser?.id || stored.user.id === parsedUser.id)) {
    writeStoredSession({ ...stored, user: merged });
  }
  return merged;
}

/** This flag can suppress a greeting only. It never grants access to Pro. */
export async function saveFoundingNoticeSeen(userId: string): Promise<boolean> {
  const session = readStoredSession();
  if (!session || session.user.id !== userId || session.accessToken.startsWith("local-")) return false;
  const result = await call("/auth/v1/user", "PUT", { data: { founding_notice_seen: true } }, session.accessToken);
  const saved = result.ok ? userFrom(result.data) : null;
  return saved?.id === userId && saved.foundingNoticeSeen === true;
}

/** Record the user's founding-member free-forever Premium claim in Supabase auth metadata. */
export async function claimFoundingPremium(options?: {
  accessToken?: string;
  claimedAt?: string;
  variant?: "subscribe" | "claim" | null;
}): Promise<{ ok: boolean; claimedAt: string; user?: AuthUser; error?: string; offline?: boolean }> {
  const claimedAt = options?.claimedAt ?? new Date().toISOString();
  const variant =
    options?.variant === "subscribe" || options?.variant === "claim" ? options.variant : undefined;
  const token = options?.accessToken ?? readStoredSession()?.accessToken ?? readRefreshableSession()?.accessToken;
  if (!token) {
    return { ok: false, claimedAt, error: t("Not signed in."), offline: false };
  }

  if (token.startsWith("local-")) {
    const user = updateStoredSessionUser({
      foundingPremiumClaimedAt: claimedAt,
      ...(variant ? { paywallVariant: variant } : {}),
    });
    return { ok: true, claimedAt, ...(user ? { user } : {}) };
  }

  const dataPayload: Record<string, string> = {
    founding_premium_claimed_at: claimedAt,
    ...(variant ? { paywall_variant: variant } : {}),
  };
  const result = await call("/auth/v1/user", "PUT", { data: dataPayload }, token);
  if (!result.ok) {
    const networkMsg = t(NETWORK_MESSAGE);
    return {
      ok: false,
      claimedAt,
      error: result.error ?? networkMsg,
      offline: result.error === networkMsg,
    };
  }

  const parsed = userFrom(result.data);
  const resolvedClaimedAt = parsed.foundingPremiumClaimedAt ?? claimedAt;
  const user = updateStoredSessionUser(
    {
      foundingPremiumClaimedAt: resolvedClaimedAt,
      ...(variant && !parsed.paywallVariant ? { paywallVariant: variant } : {}),
    },
    parsed.id ? parsed : undefined,
  );
  return {
    ok: true,
    claimedAt: resolvedClaimedAt,
    ...(user ? { user } : {}),
  };
}

/** Persist the user's assigned paywall A/B variant in Supabase auth metadata. */
export async function savePaywallVariant(
  variant: "subscribe" | "claim",
  accessToken?: string,
): Promise<{ ok: boolean; error?: string }> {
  const token = accessToken ?? readStoredSession()?.accessToken ?? readRefreshableSession()?.accessToken;
  if (!token) return { ok: false, error: t("Not signed in.") };

  if (token.startsWith("local-")) {
    updateStoredSessionUser({ paywallVariant: variant });
    return { ok: true };
  }

  const result = await call("/auth/v1/user", "PUT", { data: { paywall_variant: variant } }, token);
  if (!result.ok) return { ok: false, error: result.error ?? t(NETWORK_MESSAGE) };

  const parsed = userFrom(result.data);
  updateStoredSessionUser({ paywallVariant: parsed.paywallVariant ?? variant }, parsed.id ? parsed : undefined);
  return { ok: true };
}

/**
 * Web PKCE authorize URL targeting `${origin}/auth/callback`.
 *
 * Uses the authorization code flow with S256 PKCE: the caller generates a
 * verifier + challenge (nativeAuth helpers), stores the verifier in
 * sessionStorage (webOAuth helpers), and passes the challenge here. Supabase
 * redirects back to /auth/callback?code=... which the app exchanges for a
 * session using the stored verifier.
 *
 * Returns null when OAuth cannot work in this build (unconfigured, no window).
 */
export function webOAuthUrl(provider: "apple" | "google", codeChallenge: string): string | null {
  const config = readSupabaseConfig();
  if (!config.configured) return null;
  const challenge = codeChallenge.trim();
  if (!challenge) return null;
  if (typeof window === "undefined" || !window.location?.origin) return null;
  const protocol = window.location.protocol;
  if (protocol !== "http:" && protocol !== "https:") return null;
  const redirectTo = `${window.location.origin}${WEB_OAUTH_CALLBACK_PATH}`;
  const params = new URLSearchParams({
    provider,
    redirect_to: redirectTo,
    code_challenge: challenge,
    code_challenge_method: "s256",
  });
  if (provider === "google") {
    // Always show the Google account chooser so signing out and signing back in
    // (or switching accounts) doesn't silently auto-reuse a cached browser session.
    params.set("prompt", "select_account");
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
  if (provider === "google") {
    // Always show the Google account chooser so signing out and signing back in
    // (or switching accounts) doesn't silently auto-reuse a cached Safari session.
    params.set("prompt", "select_account");
  }
  return `${config.url}/auth/v1/authorize?${params.toString()}`;
}

export function writeStoredSession(session: AuthSession): void {
  try {
    localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Storage may be blocked: the session simply will not survive a reload.
  }
}

export function clearStoredSession(): void {
  try {
    localStorage.removeItem(AUTH_SESSION_KEY);
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}

function parseStoredSession(raw: string): AuthSession | null {
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null) return null;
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
    return null;
  }
  return { accessToken, refreshToken, expiresAt, user };
}

const isLocalSession = (session: AuthSession): boolean => session.accessToken.startsWith("local-");

/** Malformed or fake session data is discarded, never trusted. An expired access token is not a
 *  signed-in session (null) — but a hosted session keeps its refresh token on disk so
 *  `refreshStoredSession` can renew it; only an expired on-device session is deleted here. */
export function readStoredSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(AUTH_SESSION_KEY);
    if (!raw) return null;
    const session = parseStoredSession(raw);
    if (!session) {
      clearStoredSession();
      return null;
    }
    if (session.expiresAt <= Date.now()) {
      if (isLocalSession(session)) clearStoredSession();
      return null;
    }
    return session;
  } catch {
    clearStoredSession();
    return null;
  }
}

/** The stored session even when its access token has expired (the refresh token may still be good).
 *  Never deletes anything. */
export function readRefreshableSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(AUTH_SESSION_KEY);
    return raw ? parseStoredSession(raw) : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * Session refresh (hosted accounts only)
 *
 *   POST {url}/auth/v1/token?grant_type=refresh_token  { refresh_token }
 *
 * - Proactive: `keepSessionFresh` renews REFRESH_LEAD_MS before `expiresAt`.
 * - On demand: `getAccessCredentials` (sync's credential provider) renews a stale
 *   token, and `{ forceRefresh }` (a 401) renews even a "fresh" one.
 * - Single-flight in a tab; across tabs a lock (Web Locks, else a localStorage
 *   lease) serialises the rotation, and a tab that waited ADOPTS the session the
 *   winner stored instead of spending the (single-use) refresh token again.
 * - 400/401 from GoTrue = the refresh token is dead → clear the session (the
 *   diary is untouched). Network failure / 5xx / 429 → keep the session, retry.
 * - Tokens never reach a log or an error message.
 * ------------------------------------------------------------------ */

/** Refresh this long before the access token expires. */
export const REFRESH_LEAD_MS = 60_000;
export const SESSION_EXPIRED_MESSAGE = msg("Your sign-in expired. Sign in again to keep syncing.");
const REFRESH_TIMEOUT_MS = 12_000;
const REFRESH_LEASE_KEY = "mike:auth-refresh-lease:v1";
const REFRESH_LEASE_TTL_MS = 15_000;
const REFRESH_LEASE_WAIT_MS = 16_000;
const RETRY_BASE_MS = 15_000;
const RETRY_MAX_MS = 5 * 60_000;
const MAX_TIMER_MS = 2_000_000_000;

export type RefreshResult =
  /** `changed`: storage now holds a different session than the caller started with. */
  | { status: "ok"; session: AuthSession; changed: boolean }
  /** Refresh token rejected (400/401): the stored session was cleared. */
  | { status: "signed-out"; message: string }
  /** Couldn't reach GoTrue (network, timeout, 5xx, 429): the session is kept. */
  | { status: "offline"; message: string }
  /** No hosted session to refresh (guest, on-device account, or unconfigured build). */
  | { status: "none" };

/** Thrown by the credential getter when the token is unusable and cannot be renewed right now. */
export class AuthRefreshOfflineError extends Error {
  constructor() {
    super(t(NETWORK_MESSAGE));
    this.name = "AuthRefreshOfflineError";
  }
}

export interface RefreshOptions {
  /** Renew even if the access token looks fresh (the server just rejected it). */
  force?: boolean;
  /** The access token the server rejected: if storage already holds a different, fresh one, adopt it. */
  rejectedToken?: string;
}

export type RefreshLock = <T>(work: () => Promise<T>) => Promise<T>;

export interface SessionRefresherOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Cross-tab mutex around one rotation. Default: Web Locks, else a localStorage lease. */
  lock?: RefreshLock;
  sleep?: (ms: number) => Promise<void>;
}

export interface KeepFreshHandlers {
  /** A renewed (or another tab's newer) session is in storage. */
  onSession(session: AuthSession): void;
  /** The refresh token was rejected (message set), or another tab signed out (message ""). */
  onSignedOut(message: string): void;
}

interface Lease {
  holder: string;
  expiresAt: number;
}

function readLease(): Lease | null {
  try {
    const raw = localStorage.getItem(REFRESH_LEASE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Lease>;
    if (typeof parsed.holder === "string" && typeof parsed.expiresAt === "number") return parsed as Lease;
  } catch {
    // corrupt lease = no lease
  }
  return null;
}

function leaseMutex(now: () => number, sleep: (ms: number) => Promise<void>): RefreshLock {
  return async (work) => {
    const holder = `${now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const deadline = now() + REFRESH_LEASE_WAIT_MS;
    let owned = false;
    for (;;) {
      const current = readLease();
      if (!current || current.expiresAt <= now()) {
        try {
          localStorage.setItem(REFRESH_LEASE_KEY, JSON.stringify({ holder, expiresAt: now() + REFRESH_LEASE_TTL_MS } satisfies Lease));
        } catch {
          return work(); // storage unusable: no cross-tab exclusion possible
        }
        await sleep(15);
        if (readLease()?.holder === holder) {
          owned = true;
          break;
        }
      }
      // A crashed holder's lease expires; after the wait budget run anyway — `work` re-reads storage first.
      if (now() >= deadline) return work();
      await sleep(100);
    }
    try {
      return await work();
    } finally {
      try {
        if (owned && readLease()?.holder === holder) localStorage.removeItem(REFRESH_LEASE_KEY);
      } catch {
        // the TTL expires it
      }
    }
  };
}

function defaultLock(now: () => number, sleep: (ms: number) => Promise<void>): RefreshLock {
  const lease = leaseMutex(now, sleep);
  return (work) => {
    const locks = (globalThis as { navigator?: { locks?: { request?: unknown } } }).navigator?.locks as
      | { request<T>(name: string, callback: () => Promise<T>): Promise<T> }
      | undefined;
    if (locks && typeof locks.request === "function") return locks.request("mike-auth-refresh", () => work());
    return lease(work);
  };
}

function refreshedSession(body: unknown, previous: AuthSession, now: number): AuthSession | null {
  if (typeof body !== "object" || body === null) return null;
  const obj = body as Record<string, unknown>;
  const accessToken = typeof obj.access_token === "string" ? obj.access_token : "";
  if (!accessToken) return null;
  // GoTrue rotates the refresh token; keep the old one only if the reply omits it.
  const refreshToken = typeof obj.refresh_token === "string" && obj.refresh_token ? obj.refresh_token : previous.refreshToken;
  const seconds = Number(obj.expires_in);
  const ttl = Number.isFinite(seconds) && seconds > 0 ? seconds : 3600;
  const user = userFrom(obj.user);
  return { accessToken, refreshToken, expiresAt: now + ttl * 1000, user: user.id ? user : previous.user };
}

export function createSessionRefresher(options: SessionRefresherOptions = {}) {
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const lock = options.lock ?? defaultLock(now, sleep);
  let inflight: Promise<RefreshResult> | null = null;
  const listeners = new Set<KeepFreshHandlers>();
  /** The access token this refresher last handed to the credential provider. */
  let served: string | null = null;

  const isFresh = (session: AuthSession): boolean => session.expiresAt - now() > REFRESH_LEAD_MS;
  const doFetch = (input: string, init: RequestInit) => (options.fetchImpl ?? ((i: RequestInfo | URL, n?: RequestInit) => fetch(i, n)))(input, init);

  async function network(current: AuthSession): Promise<RefreshResult> {
    const config = readSupabaseConfig();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REFRESH_TIMEOUT_MS);
    let response: Response;
    let data: unknown = null;
    try {
      response = await doFetch(`${config.url}/auth/v1/token?grant_type=refresh_token`, {
        method: "POST",
        headers: requestHeaders(config.anonKey),
        body: JSON.stringify({ refresh_token: current.refreshToken }),
        signal: controller.signal,
      });
      data = await response.json().catch(() => null);
    } catch {
      return { status: "offline", message: t(NETWORK_MESSAGE) };
    } finally {
      clearTimeout(timer);
    }
    if (response.ok) {
      const next = refreshedSession(data, current, now());
      if (!next) return { status: "offline", message: t(NETWORK_MESSAGE) };
      writeStoredSession(next);
      return { status: "ok", session: next, changed: true };
    }
    if (response.status === 400 || response.status === 401) {
      // The token may simply have been rotated by another path since we read it: adopt that.
      const latest = readRefreshableSession();
      if (latest && latest.refreshToken !== current.refreshToken && latest.expiresAt > now()) {
        return { status: "ok", session: latest, changed: true };
      }
      clearStoredSession();
      return { status: "signed-out", message: t(SESSION_EXPIRED_MESSAGE) };
    }
    return { status: "offline", message: t(NETWORK_MESSAGE) };
  }

  async function run(opts: RefreshOptions): Promise<RefreshResult> {
    if (!readSupabaseConfig().configured) return { status: "none" };
    const start = readRefreshableSession();
    if (!start || isLocalSession(start)) return { status: "none" };
    if (!opts.force && isFresh(start)) return { status: "ok", session: start, changed: false };
    const rejected = opts.force ? opts.rejectedToken ?? served ?? start.accessToken : null;
    return lock(async () => {
      // Re-read under the lock: another tab may have rotated (or signed out) while we waited.
      const current = readRefreshableSession();
      if (!current || isLocalSession(current)) return { status: "none" } as RefreshResult;
      if (isFresh(current) && (rejected === null || current.accessToken !== rejected)) {
        return { status: "ok", session: current, changed: current.accessToken !== start.accessToken } as RefreshResult;
      }
      return network(current);
    });
  }

  /** Single-flight: concurrent callers in this tab share one rotation. */
  function refresh(opts: RefreshOptions = {}): Promise<RefreshResult> {
    if (!inflight) {
      inflight = run(opts)
        .then((result) => {
          // Tell this tab's UI about every rotation / sign-out, whoever asked for the refresh.
          for (const handlers of listeners) {
            if (result.status === "ok" && result.changed) handlers.onSession(result.session);
            else if (result.status === "signed-out") handlers.onSignedOut(result.message);
          }
          return result;
        })
        .finally(() => {
          inflight = null;
        });
    }
    return inflight;
  }

  /** Sync's credential provider: a valid token (renewing it if needed), null when signed out,
   *  or (forced renewal only) an `AuthRefreshOfflineError` when the service can't be reached. */
  async function getAccessCredentials(opts?: { forceRefresh?: boolean }): Promise<{ userId: string; accessToken: string } | null> {
    const stored = readRefreshableSession();
    if (!stored) return null;
    if (isLocalSession(stored)) return stored.expiresAt <= now() ? null : { userId: stored.user.id, accessToken: stored.accessToken };
    const force = opts?.forceRefresh === true;
    if (!force && isFresh(stored)) {
      served = stored.accessToken;
      return { userId: stored.user.id, accessToken: stored.accessToken };
    }
    const result = await refresh({ force, ...(force ? { rejectedToken: served ?? stored.accessToken } : {}) });
    if (result.status === "ok") {
      served = result.session.accessToken;
      return { userId: result.session.user.id, accessToken: result.session.accessToken };
    }
    if (result.status === "signed-out" || result.status === "none") return null;
    // Offline. The engine's pre-flight check reads every throw as "signed out", so a plain call hands back the
    // stored token (an expired one is simply answered 401 or never sent) and the request itself reports
    // "offline"; only the forced retry after a 401 throws, which the client reports as a network error.
    if (!force) {
      served = stored.accessToken;
      return { userId: stored.user.id, accessToken: stored.accessToken };
    }
    throw new AuthRefreshOfflineError();
  }

  /** Keep the stored hosted session fresh for as long as the caller wants: a timer REFRESH_LEAD_MS before
   *  expiry, re-checked on focus/online, retried with back-off while offline, and other tabs' sessions
   *  (the `storage` event) adopted. Returns a stop function. */
  function keepSessionFresh(callbacks: KeepFreshHandlers): () => void {
    const handlers: KeepFreshHandlers = {
      onSession(session) {
        callbacks.onSession(session);
        schedule();
      },
      onSignedOut(message) {
        clear();
        callbacks.onSignedOut(message);
      },
    };
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    let retry = RETRY_BASE_MS;

    const clear = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const handle = (result: RefreshResult) => {
      if (stopped) return;
      if (result.status === "ok") {
        retry = RETRY_BASE_MS;
        schedule();
      } else if (result.status === "offline") {
        clear();
        timer = setTimeout(tick, retry);
        retry = Math.min(retry * 2, RETRY_MAX_MS);
      }
    };
    const tick = () => {
      timer = null;
      void refresh().then(handle);
    };
    function schedule() {
      clear();
      if (stopped || !readSupabaseConfig().configured) return;
      const session = readRefreshableSession();
      if (!session || isLocalSession(session)) return;
      timer = setTimeout(tick, Math.min(MAX_TIMER_MS, Math.max(0, session.expiresAt - REFRESH_LEAD_MS - now())));
    }
    const recheck = () => {
      if (stopped) return;
      const session = readRefreshableSession();
      if (!session || isLocalSession(session)) return;
      if (isFresh(session)) schedule();
      else {
        clear();
        tick();
      }
    };
    const onVisibility = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") recheck();
    };
    const onStorage = (event: StorageEvent) => {
      if (stopped || event.key !== AUTH_SESSION_KEY) return;
      if (event.newValue === null) {
        handlers.onSignedOut(""); // another tab signed out: follow, with no error text
        return;
      }
      let adopted: AuthSession | null = null;
      try {
        adopted = parseStoredSession(event.newValue);
      } catch {
        adopted = null;
      }
      if (adopted && !isLocalSession(adopted)) handlers.onSession(adopted);
      schedule();
    };

    listeners.add(handlers);
    schedule();
    if (typeof window !== "undefined") {
      window.addEventListener("online", recheck);
      window.addEventListener("focus", recheck);
      window.addEventListener("storage", onStorage);
    }
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      listeners.delete(handlers);
      clear();
      if (typeof window !== "undefined") {
        window.removeEventListener("online", recheck);
        window.removeEventListener("focus", recheck);
        window.removeEventListener("storage", onStorage);
      }
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
    };
  }

  return { refresh, getAccessCredentials, keepSessionFresh };
}

const defaultRefresher = createSessionRefresher();
export const refreshStoredSession = defaultRefresher.refresh;
export const getAccessCredentials = defaultRefresher.getAccessCredentials;
export const keepSessionFresh = defaultRefresher.keepSessionFresh;

/* ------------------------------------------------------------------ *
 * Account deletion (App Store Review 5.1.1(v))
 *
 *   POST {url}/functions/v1/delete-account   Authorization: Bearer <access token>
 *
 * The server learns who to delete from the verified token alone. The only optional
 * body field is `apple_authorization_code` (fresh Sign in with Apple re-authentication,
 * for token revocation); it is not an identity claim. Retrying is always safe: the server finishes a partial run, and a
 * second call for an already-deleted account answers `already_deleted`.
 * ------------------------------------------------------------------ */

export type DeleteAccountStatus =
  | "deleted"
  | "already_deleted"
  /** Couldn't reach the server (or it timed out): deletion is NOT confirmed. */
  | "network"
  /** Not signed in, or the sign-in can't be renewed. Nothing was deleted. */
  | "unauthorized"
  /** The server answered but could not start (misconfigured / auth service down). Nothing was deleted. */
  | "unavailable"
  /** Some data was deleted, the account still exists: retry to finish. */
  | "partial"
  /** Unexpected server error: state unknown, retry is safe. */
  | "server";

export interface DeleteAccountOutcome {
  ok: boolean;
  status: DeleteAccountStatus;
  message: string;
  /** Only after a successful delete of a hosted account: did the server revoke the Sign in with Apple
   *  tokens? `false` (with `appleReason`) when it was not asked, isn't set up, or Apple refused; the
   *  account is deleted either way. Absent for on-device accounts and failures. */
  appleRevoked?: boolean;
  appleReason?: string;
}

export const DELETE_ACCOUNT_MESSAGES: Record<DeleteAccountStatus, string> = {
  get deleted() { return t("Your account and its synced data were deleted."); },
  get already_deleted() { return t("This account was already deleted."); },
  get network() {
    return t("Couldn’t reach the server, so we can’t confirm anything was deleted. Check your connection and try again. Retrying is safe.");
  },
  get unauthorized() { return t("Your sign-in expired. Sign in again, then delete your account. Nothing was deleted."); },
  get unavailable() { return t("Account deletion isn’t available right now. Nothing was deleted. Try again in a moment."); },
  get partial() { return t("Part of your data was deleted, but your account still exists. Try again to finish."); },
  get server() { return t("Something went wrong on our side. Some of your data may already be removed. Try again to finish."); },
};

const DELETE_ACCOUNT_TIMEOUT_MS = 30_000;

function deleteOutcome(status: DeleteAccountStatus): DeleteAccountOutcome {
  return { ok: status === "deleted" || status === "already_deleted", status, message: DELETE_ACCOUNT_MESSAGES[status] };
}

export interface DeleteAccountOptions {
  fetchImpl?: (input: string, init: RequestInit) => Promise<Response>;
  /** A FRESH Sign in with Apple authorization code (single use, ~5 min) from re-authenticating at delete
   *  time. Sent in the body for the server to revoke the Apple tokens. NOT an identity claim: the person
   *  is still identified only by the bearer token. */
  appleAuthorizationCode?: string;
}

/** True when a hosted access token says its account has a given OAuth provider identity (`app_metadata`
 *  claims). Only a hint for what to offer in the UI: the server never trusts it. Pure: reads no storage. */
export function accessTokenHasProviderIdentity(accessToken: string, provider: "apple" | "google"): boolean {
  if (!accessToken || accessToken.startsWith("local-")) return false;
  const app = decodeJwtPayload(accessToken)?.app_metadata;
  if (!app || typeof app !== "object") return false;
  const { provider: singular, providers } = app as { provider?: unknown; providers?: unknown };
  return singular === provider || (Array.isArray(providers) && providers.includes(provider));
}

/** True when a hosted access token says its account has a Sign in with Apple identity. */
export function accessTokenHasAppleIdentity(accessToken: string): boolean {
  return accessTokenHasProviderIdentity(accessToken, "apple");
}

/** True when a hosted access token says its account has a Sign in with Google identity. */
export function accessTokenHasGoogleIdentity(accessToken: string): boolean {
  return accessTokenHasProviderIdentity(accessToken, "google");
}

/** Permanently delete the signed-in account on the server. Does NOT sign out or touch local
 *  data: the caller does that only after an `ok` outcome. An on-device (unconfigured build)
 *  account has no server; it is removed from this device instead. */
export async function deleteAccount(options: DeleteAccountOptions = {}): Promise<DeleteAccountOutcome> {
  const stored = readRefreshableSession();
  if (!stored) return deleteOutcome("unauthorized");

  if (isLocalSession(stored)) {
    const remaining = localAccounts().filter((account) => account.id !== stored.user.id);
    try {
      if (remaining.length > 0) localStorage.setItem(LOCAL_ACCOUNTS_KEY, JSON.stringify(remaining));
      else localStorage.removeItem(LOCAL_ACCOUNTS_KEY);
    } catch {
      return deleteOutcome("server");
    }
    return deleteOutcome("deleted");
  }

  const config = readSupabaseConfig();
  if (!config.configured) return deleteOutcome("unavailable");
  const send = options.fetchImpl ?? ((input: string, init: RequestInit) => fetch(input, init));

  const attempt = async (forceRefresh: boolean): Promise<Response | "network" | "unauthorized"> => {
    let credentials: { userId: string; accessToken: string } | null;
    try {
      credentials = await getAccessCredentials(forceRefresh ? { forceRefresh: true } : undefined);
    } catch {
      return "network";
    }
    if (!credentials) return "unauthorized";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DELETE_ACCOUNT_TIMEOUT_MS);
    try {
      const code = options.appleAuthorizationCode?.trim();
      return await send(`${config.url}/functions/v1/delete-account`, {
        method: "POST",
        headers: {
          apikey: config.anonKey,
          Authorization: `Bearer ${credentials.accessToken}`,
          Accept: "application/json",
          ...(code ? { "Content-Type": "application/json" } : {}),
        },
        ...(code ? { body: JSON.stringify({ apple_authorization_code: code }) } : {}),
        signal: controller.signal,
      });
    } catch {
      return "network";
    } finally {
      clearTimeout(timer);
    }
  };

  let result = await attempt(false);
  if (result instanceof Response && result.status === 401) result = await attempt(true);
  if (result === "network" || result === "unauthorized") return deleteOutcome(result);

  if (result.ok) {
    const body: unknown = await result.json().catch(() => null);
    const fields = body && typeof body === "object" ? (body as { status?: unknown; apple_revoked?: unknown; apple_reason?: unknown }) : {};
    const outcome = deleteOutcome(fields.status === "already_deleted" ? "already_deleted" : "deleted");
    if (typeof fields.apple_revoked === "boolean") outcome.appleRevoked = fields.apple_revoked;
    if (fields.apple_revoked === false && typeof fields.apple_reason === "string") outcome.appleReason = fields.apple_reason.slice(0, 40);
    return outcome;
  }
  if (result.status === 401) return deleteOutcome("unauthorized");
  if (result.status === 404 || result.status === 503) return deleteOutcome("unavailable");
  if (result.status === 502) {
    const body: unknown = await result.json().catch(() => null);
    const partial = body && typeof body === "object" ? (body as { partial?: unknown }).partial : true;
    return deleteOutcome(partial === false ? "unavailable" : "partial");
  }
  return deleteOutcome("server");
}
