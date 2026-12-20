/**
 * Web OAuth (PKCE) helpers for Apple/Google sign-in via Supabase.
 *
 * The web flow uses the authorization code flow with PKCE (S256):
 *   1. Generate a code verifier + S256 challenge (nativeAuth helpers).
 *   2. Store the verifier in sessionStorage (per-tab, short-lived, single-use).
 *   3. Redirect to Supabase /auth/v1/authorize with redirect_to = origin + /auth/callback.
 *   4. Supabase redirects back to /auth/callback?code=... (or ?error=...).
 *   5. The app exchanges the code + verifier for a session, then scrubs the URL.
 *
 * The verifier lives in sessionStorage (not localStorage) so it is scoped to
 * one tab and cleared when the tab closes. It is single-use: consumed on
 * callback, cleared on sign-out, account deletion, or a new sign-in attempt.
 * A stale or replayed callback cannot resurrect a session because the verifier
 * is gone.
 */

export const WEB_OAUTH_CALLBACK_PATH = "/auth/callback";
export const WEB_OAUTH_VERIFIER_KEY = "mike:web-oauth-verifier:v1";
/** Verifier lifetime: long enough to complete a provider round-trip, short enough to limit replay risk. */
export const WEB_OAUTH_TTL_MS = 10 * 60 * 1000;

export type WebOAuthProvider = "apple" | "google";

interface StoredWebOAuthVerifier {
  verifier: string;
  provider: WebOAuthProvider;
  createdAt: number;
}

/** Persist the PKCE verifier for the in-flight web OAuth attempt (per-tab, short-lived).
 *  Returns false when storage is unavailable: the caller must NOT redirect in that case,
 *  because the callback would have no verifier to exchange the code with. */
export function storeWebOAuthVerifier(verifier: string, provider: WebOAuthProvider): boolean {
  try {
    const record: StoredWebOAuthVerifier = { verifier, provider, createdAt: Date.now() };
    sessionStorage.setItem(WEB_OAUTH_VERIFIER_KEY, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

/** Read the raw stored verifier record without TTL filtering (internal use). */
function readRawWebOAuthVerifier(): StoredWebOAuthVerifier | null {
  try {
    const raw = sessionStorage.getItem(WEB_OAUTH_VERIFIER_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.verifier !== "string" || !obj.verifier) return null;
    if (obj.provider !== "apple" && obj.provider !== "google") return null;
    if (typeof obj.createdAt !== "number" || !Number.isFinite(obj.createdAt)) return null;
    return { verifier: obj.verifier, provider: obj.provider, createdAt: obj.createdAt };
  } catch {
    return null;
  }
}

/** Read the stored verifier, or null when absent, malformed, or past its TTL. */
export function readWebOAuthVerifier(): StoredWebOAuthVerifier | null {
  const record = readRawWebOAuthVerifier();
  if (!record) return null;
  if (Date.now() - record.createdAt > WEB_OAUTH_TTL_MS) return null;
  return record;
}

/** Invalidate any in-flight web OAuth attempt (sign-out, account deletion, new attempt, callback consumed). */
export function clearWebOAuthVerifier(): void {
  try {
    sessionStorage.removeItem(WEB_OAUTH_VERIFIER_KEY);
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}

/* ------------------------------------------------------------------ *
 * URL scrubbing
 *
 * Sensitive auth parameters (authorization codes, tokens, provider errors)
 * must never remain in the address bar where analytics, screen tracking, or
 * browser history could capture them. Unrelated query params and hash
 * fragments are preserved.
 * ------------------------------------------------------------------ */

const SENSITIVE_QUERY_KEYS = new Set([
  "code", "state", "error", "error_description", "error_code",
  "provider_token", "provider_refresh_token",
  // Legacy implicit-flow tokens can appear in the query on a mixed-credential
  // callback URL; scrub them there too so they never reach analytics or history.
  "access_token", "refresh_token", "expires_in", "expires_at", "token_type", "type",
]);
const SENSITIVE_HASH_KEYS = new Set([
  "access_token", "refresh_token", "expires_in", "expires_at", "token_type", "type",
  "code", "state", "error", "error_description", "error_code",
  "provider_token", "provider_refresh_token",
]);

/**
 * Remove sensitive auth parameters from the current URL (query and hash),
 * preserving unrelated params. Safe to call when no auth params are present.
 * Uses history.replaceState so no navigation occurs.
 */
export function scrubAuthParamsFromUrl(): void {
  if (typeof window === "undefined" || !window.location || !window.history) return;
  const { pathname, search, hash } = window.location;

  let nextSearch = search;
  if (search) {
    const params = new URLSearchParams(search);
    let changed = false;
    for (const key of SENSITIVE_QUERY_KEYS) {
      if (params.has(key)) {
        params.delete(key);
        changed = true;
      }
    }
    if (changed) {
      const s = params.toString();
      nextSearch = s ? `?${s}` : "";
    }
  }

  let nextHash = hash;
  if (hash) {
    const rawHash = hash.startsWith("#") ? hash.slice(1) : hash;
    const params = new URLSearchParams(rawHash);
    let changed = false;
    for (const key of SENSITIVE_HASH_KEYS) {
      if (params.has(key)) {
        params.delete(key);
        changed = true;
      }
    }
    if (changed) {
      const h = params.toString();
      nextHash = h ? `#${h}` : "";
    }
  }

  if (nextSearch !== search || nextHash !== hash) {
    const next = `${pathname}${nextSearch}${nextHash}`;
    try {
      window.history.replaceState(window.history.state, "", next);
    } catch {
      // Some embedded web views restrict history changes.
    }
  }
}

/* ------------------------------------------------------------------ *
 * Callback consumption
 * ------------------------------------------------------------------ */

export type WebOAuthCallbackResult =
  | { kind: "success"; code: string; verifier: string; provider: WebOAuthProvider }
  | { kind: "canceled"; provider: WebOAuthProvider | null }
  | {
      kind: "error";
      reason: "provider_error" | "missing_verifier" | "expired_verifier" | "invalid_callback";
      provider: WebOAuthProvider | null;
    };

/**
 * Check the current URL for a web OAuth callback and consume it exactly once.
 *
 * Only acts on WEB_OAUTH_CALLBACK_PATH: a ?code= on any other path is not a
 * web OAuth callback and is left untouched (null). When callback params are
 * present (in query or fragment), scrubs all sensitive params from the URL
 * immediately (before any analytics or routing sees them), invalidates the
 * stored verifier, and returns the outcome.
 *
 * - ?error=access_denied (or #error=access_denied) -> { kind: "canceled" }
 * - ?error=<other> (or fragment error)             -> { kind: "error", reason: "provider_error" }
 * - exactly one ?code= with valid verifier         -> { kind: "success", code, verifier, provider }
 * - duplicate/mixed codes (query+fragment, repeated, or repeated with an empty
 *   value such as ?code=abc&code=)                 -> { kind: "error", reason: "invalid_callback" }
 * - sensitive params with no usable code or error (an empty ?code= together
 *   with state/tokens, a bare ?error_code=, ...): scrubbed and the verifier
 *   cleared immediately                            -> { kind: "error", reason: "invalid_callback" }
 * - ?code=... with no verifier     -> { kind: "error", reason: "missing_verifier" }
 * - ?code=... with expired verifier-> { kind: "error", reason: "expired_verifier" }
 *
 * An empty or whitespace-only ?code= on its own carries no auth material and
 * is left untouched (null), exactly like unrelated query/hash keys.
 */
export function consumeWebOAuthCallback(): WebOAuthCallbackResult | null {
  if (typeof window === "undefined" || !window.location) return null;

  // Only the dedicated callback path carries a web OAuth response. A ?code= on
  // any other path (deep link, shared URL, etc.) is not ours to consume, and
  // scoping here guarantees the callback is captured before any routing
  // replaceState can rewrite the path out from under it.
  if (window.location.pathname !== WEB_OAUTH_CALLBACK_PATH) return null;

  const query = new URLSearchParams(window.location.search);
  const rawHash = window.location.hash || "";
  const hash = rawHash.startsWith("#") ? rawHash.slice(1) : rawHash;
  const fragment = new URLSearchParams(hash);

  // Raw code param occurrences, counted BEFORE empty values are filtered out:
  // a repeated ?code= is ambiguous even when one value is empty
  // (?code=abc&code=), so duplicates are detected from the raw params.
  const rawCodeCount = query.getAll("code").length + fragment.getAll("code").length;
  const queryCodes = query.getAll("code").map((c) => c.trim()).filter(Boolean);
  const fragmentCodes = fragment.getAll("code").map((c) => c.trim()).filter(Boolean);
  const allCodes = [...queryCodes, ...fragmentCodes];

  const error =
    query.get("error")?.trim() ||
    fragment.get("error")?.trim() ||
    "";
  const errorDescription =
    query.get("error_description")?.trim() ||
    fragment.get("error_description")?.trim() ||
    "";

  // Sensitive auth params other than code/error/error_description (state,
  // tokens, error_code, provider tokens, ...). On the dedicated callback path
  // their presence without a usable code or provider error marks a malformed
  // OAuth response: it must be scrubbed and rejected immediately rather than
  // left in the address bar with a lingering verifier. Unrelated keys
  // (?tab=diary, #section=...) never count, and neither does an empty ?code=
  // on its own.
  const hasOtherSensitiveParams =
    [...SENSITIVE_QUERY_KEYS].some(
      (key) => key !== "code" && key !== "error" && key !== "error_description" && query.has(key),
    ) ||
    [...SENSITIVE_HASH_KEYS].some(
      (key) => key !== "code" && key !== "error" && key !== "error_description" && fragment.has(key),
    );

  // Nothing to consume: no usable code, no provider error, no duplicate code
  // params, and no other sensitive auth params. Every URL this returns null
  // for is also invisible to urlCarriesWebOAuthCallback (webRoutes), so
  // routing and the auth layer keep agreeing on which URLs are the callback.
  if (
    !error &&
    !errorDescription &&
    allCodes.length === 0 &&
    rawCodeCount <= 1 &&
    !hasOtherSensitiveParams
  ) {
    return null;
  }

  // Read the raw verifier before scrubbing/clearing so we know the provider for
  // analytics and can distinguish "missing" from "expired".
  const stored = readRawWebOAuthVerifier();
  const provider = stored?.provider ?? null;

  // Scrub sensitive params from the URL before anything else reads it.
  scrubAuthParamsFromUrl();

  // Explicit user cancellation at the provider (query or fragment).
  if (error === "access_denied") {
    clearWebOAuthVerifier();
    return { kind: "canceled", provider };
  }

  // Provider returned an error (server_error, temporarily_unavailable, etc.).
  if (error || errorDescription) {
    clearWebOAuthVerifier();
    return { kind: "error", reason: "provider_error", provider };
  }

  // Mixed, duplicate, or empty-only codes — including a duplicate with an
  // empty value and sensitive params with no usable code at all — are
  // ambiguous or malformed: reject rather than guess.
  if (rawCodeCount > 1 || allCodes.length !== 1) {
    clearWebOAuthVerifier();
    return { kind: "error", reason: "invalid_callback", provider };
  }

  const code = allCodes[0];

  // Authorization code present but no verifier was stored (different tab,
  // storage cleared, sign-out happened mid-flow, or a forged callback).
  if (!stored) {
    return { kind: "error", reason: "missing_verifier", provider: null };
  }

  // Verifier past its TTL: the attempt is stale.
  if (Date.now() - stored.createdAt > WEB_OAUTH_TTL_MS) {
    clearWebOAuthVerifier();
    return { kind: "error", reason: "expired_verifier", provider: stored.provider };
  }

  // Single-use: clear the verifier now so a replayed callback cannot reuse it.
  clearWebOAuthVerifier();

  return { kind: "success", code, verifier: stored.verifier, provider: stored.provider };
}
