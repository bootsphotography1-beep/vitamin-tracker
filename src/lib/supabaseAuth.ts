/** Supabase Auth (GoTrue REST) for Mike.
 *
 *  The browser only ever sees the public anon/publishable key from
 *  `VITE_SUPABASE_ANON_KEY`. The service-role key is server-only and is never
 *  read here. When the public config is missing or still a placeholder this
 *  module is HONEST: it reports configured: false, never fabricates a session
 *  and never pretends an OAuth flow succeeded. Guest mode is the default and
 *  the app works fully without an account for everything except custom foods. */

export const AUTH_SESSION_KEY = "mike:auth-session:v1";

export const NOT_CONFIGURED_MESSAGE =
  "Cloud sign-in isn’t available yet. You can continue as a guest right now.";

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
  /** Epoch ms. An expired session is a guest session. */
  expiresAt: number;
  user: AuthUser;
}

export interface AuthOutcome {
  ok: boolean;
  message: string;
  /** Present only after a real token response. */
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

function envValue(name: string): string {
  // Vite injects `import.meta.env`; the cast keeps this module portable in
  // plain Node tooling and avoids needing a second ambient d.ts file.
  const meta = import.meta as unknown as { env?: Record<string, unknown> };
  const value = meta.env?.[name];
  return typeof value === "string" ? value.trim() : "";
}

/** Read the browser-safe environment at call time (never cached secrets). */
export function readSupabaseConfig(): SupabaseConfig {
  const rawUrl = envValue("VITE_SUPABASE_URL");
  const anonKey = envValue("VITE_SUPABASE_ANON_KEY");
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

/** Real GoTrue sign-up. A confirmation-enabled project returns a user with no
 *  session — that is reported truthfully as `needsConfirmation`. */
export async function signUpWithEmail(email: string, password: string): Promise<AuthOutcome> {
  const invalid = validateCredentials(email, password);
  if (invalid) return { ok: false, message: invalid, session: null, needsConfirmation: false };
  const result = await call("/auth/v1/signup", "POST", { email: email.trim(), password });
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

export async function signInWithEmail(email: string, password: string): Promise<AuthOutcome> {
  const invalid = validateCredentials(email, password);
  if (invalid) return { ok: false, message: invalid, session: null, needsConfirmation: false };
  const result = await call("/auth/v1/token?grant_type=password", "POST", { email: email.trim(), password });
  if (!result.ok) return { ok: false, message: result.error ?? NETWORK_MESSAGE, session: null, needsConfirmation: false };
  const session = sessionFrom(result.data);
  if (!session) return { ok: false, message: "Sign-in did not return a session. Please try again.", session: null, needsConfirmation: false };
  writeStoredSession(session);
  return { ok: true, session, needsConfirmation: false, message: "Signed in." };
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
