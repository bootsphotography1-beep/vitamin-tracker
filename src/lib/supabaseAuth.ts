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

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

function utf8Bytes(value: string): Uint8Array {
  if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(value);
  const out: number[] = [];
  for (let i = 0; i < value.length; i++) {
    let cp = value.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (next - 0xdc00);
        i++;
      }
    }
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return new Uint8Array(out);
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));

/** Deterministic pure-JS SHA-256 for environments without WebCrypto. */
function sha256Bytes(bytes: Uint8Array): string {
  const bitLength = bytes.length * 8;
  const paddedLength = (bytes.length + 9 + 63) & ~63;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000));
  view.setUint32(paddedLength - 4, bitLength >>> 0);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15];
      const y = w[i - 2];
      const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
      const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  // Print words big-endian explicitly: a Uint32Array view would render in
  // native (little-endian) byte order and silently produce the wrong digest.
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((word) => word.toString(16).padStart(8, "0")).join("");
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = utf8Bytes(value);
  const subtle = (globalThis as { crypto?: { subtle?: { digest: (algorithm: string, data: Uint8Array) => Promise<ArrayBuffer> } } }).crypto?.subtle;
  if (subtle && typeof subtle.digest === "function") {
    try {
      return bytesToHex(new Uint8Array(await subtle.digest("SHA-256", bytes)));
    } catch {
      // WebCrypto is not usable here (e.g. happy-dom): use the JS fallback.
    }
  }
  return sha256Bytes(bytes);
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

export async function signInWithEmail(email: string, password: string): Promise<AuthOutcome> {
  const invalid = validateCredentials(email, password);
  if (invalid) return localFailure(invalid);
  if (!readSupabaseConfig().configured) return localSignIn(email, password);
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
