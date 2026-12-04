/** Sign in with Apple token revocation for the `delete-account` Edge Function.
 *
 *  App Store Review 5.1.1(v) + Apple's guidance: when an account created with Sign in with Apple is
 *  deleted, the app should revoke the Apple tokens (https://developer.apple.com/documentation/sign_in_with_apple/revoke_tokens).
 *
 *  Flow (all server-side, only when every secret below is set):
 *   1. build the client-secret JWT (ES256, signed with the team's .p8 key);
 *   2. exchange the single-use `authorizationCode` (fetched by the app a moment ago, valid ~5 min) at
 *      https://appleid.apple.com/auth/token for a refresh token;
 *   3. revoke that refresh token at https://appleid.apple.com/auth/revoke.
 *
 *  The code and every token stay in memory: they are never logged, stored or returned. The caller's identity
 *  is NOT taken from the code; it only comes from the verified Supabase JWT (see index.ts). The result is a
 *  plain `{ revoked, reason }` that is safe to show to the client.
 *
 *  Secrets (set with `supabase secrets set --env-file <file>`; never commit values):
 *    APPLE_TEAM_ID      10-character Apple Developer Team ID
 *    APPLE_KEY_ID       10-character Key ID of a key with "Sign in with Apple" enabled
 *    APPLE_CLIENT_ID    the app's bundle id (the `aud` of the native identity token; the Services ID for web)
 *    APPLE_PRIVATE_KEY  the full contents of that key's AuthKey_XXXX.p8 file (PEM, "\n" escapes accepted)
 */

export type AppleEnv = Record<string, string | undefined>;

export type AppleFetch = (input: string, init: RequestInit) => Promise<Response>;

export type AppleRevokeReason =
  /** The caller sent no authorization code (web, or the person is not an Apple account). */
  | "no_code"
  /** One or more APPLE_* secrets are not set on the project. */
  | "not_configured"
  /** The private key could not be read or used to sign. */
  | "bad_key"
  /** Apple refused the code (expired, already used, wrong client). */
  | "exchange_rejected"
  /** The code belongs to a different Apple account than the one being deleted. */
  | "identity_mismatch"
  /** The verified user has no Apple identity: a code is never exchanged or revoked for an account that is not Apple-linked. */
  | "no_apple_identity"
  /** The account was already deleted by an earlier call, so its identities cannot be read and Apple is not asked. This says
   *  nothing about whether the account was ever linked to Apple (M2-R5-DB: it is not "no identity"). */
  | "account_already_deleted"
  /** Apple's token endpoint could not be reached. */
  | "network"
  /** Apple refused the revoke call. */
  | "revoke_rejected";

export type AppleRevokeResult = { revoked: true } | { revoked: false; reason: AppleRevokeReason };

export const APPLE_TOKEN_URL = "https://appleid.apple.com/auth/token";
export const APPLE_REVOKE_URL = "https://appleid.apple.com/auth/revoke";
const APPLE_AUDIENCE = "https://appleid.apple.com";
const APPLE_TIMEOUT_MS = 8_000;
const CLIENT_SECRET_TTL_S = 300;

export const APPLE_SECRET_NAMES = ["APPLE_TEAM_ID", "APPLE_KEY_ID", "APPLE_CLIENT_ID", "APPLE_PRIVATE_KEY"] as const;

interface AppleConfig {
  teamId: string;
  keyId: string;
  clientId: string;
  privateKey: string;
}

function clean(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function readAppleConfig(env: AppleEnv): AppleConfig | null {
  const teamId = clean(env.APPLE_TEAM_ID);
  const keyId = clean(env.APPLE_KEY_ID);
  const clientId = clean(env.APPLE_CLIENT_ID);
  const privateKey = clean(env.APPLE_PRIVATE_KEY);
  if (!teamId || !keyId || !clientId || !privateKey) return null;
  return { teamId, keyId, clientId, privateKey };
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlJson(value: unknown): string {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

function pemToDer(pem: string): Uint8Array {
  // Secrets files often carry the key on one line with literal "\n" escapes.
  const body = pem
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN [A-Z ]+-----/, "")
    .replace(/-----END [A-Z ]+-----/, "")
    .replace(/\s+/g, "");
  const binary = atob(body);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/** The ES256 client-secret JWT Apple expects. WebCrypto's ECDSA output is already the raw r||s form JWS needs. */
export async function buildAppleClientSecret(config: AppleConfig, nowMs: number = Date.now()): Promise<string> {
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(config.privateKey) as BufferSource,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const iat = Math.floor(nowMs / 1000);
  const header = base64UrlJson({ alg: "ES256", kid: config.keyId, typ: "JWT" });
  const payload = base64UrlJson({
    iss: config.teamId,
    iat,
    exp: iat + CLIENT_SECRET_TTL_S,
    aud: APPLE_AUDIENCE,
    sub: config.clientId,
  });
  const signingInput = `${header}.${payload}`;
  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(signingInput)),
  );
  return `${signingInput}.${base64Url(signature)}`;
}

function formBody(fields: Record<string, string>): string {
  return new URLSearchParams(fields).toString();
}

async function post(fetchImpl: AppleFetch, url: string, fields: Record<string, string>): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), APPLE_TIMEOUT_MS);
  try {
    return await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: formBody(fields),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function subjectOf(idToken: unknown): string | null {
  if (typeof idToken !== "string") return null;
  const parts = idToken.split(".");
  if (parts.length < 2) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const parsed: unknown = JSON.parse(atob(padded));
    const sub = parsed && typeof parsed === "object" ? (parsed as { sub?: unknown }).sub : null;
    return typeof sub === "string" && sub ? sub : null;
  } catch {
    return null;
  }
}

export interface RevokeAppleOptions {
  env: AppleEnv;
  /** The single-use code the app got from a fresh Sign in with Apple, or undefined/empty. */
  authorizationCode: string | undefined;
  /** Apple subjects (`sub`) of the account's Apple identities, from the verified user. Omitted = not checked (tests); an EMPTY list = the user has no Apple identity, so the code is ignored (D2-R3). */
  expectedSubjects?: readonly string[];
  fetch: AppleFetch;
  now?: () => number;
}

/** Exchange the code, then revoke. Never throws: every failure is a `{ revoked: false, reason }`. */
export async function revokeAppleTokens(options: RevokeAppleOptions): Promise<AppleRevokeResult> {
  const code = typeof options.authorizationCode === "string" ? options.authorizationCode.trim() : "";
  if (!code) return { revoked: false, reason: "no_code" };
  // D2-R3: an explicit empty list means "the verified user has no Apple identity": the code is ignored, never sent to Apple.
  if (options.expectedSubjects && options.expectedSubjects.length === 0) return { revoked: false, reason: "no_apple_identity" };
  const config = readAppleConfig(options.env);
  if (!config) return { revoked: false, reason: "not_configured" };

  let clientSecret: string;
  try {
    clientSecret = await buildAppleClientSecret(config, options.now ? options.now() : Date.now());
  } catch {
    return { revoked: false, reason: "bad_key" };
  }

  let tokens: Record<string, unknown>;
  try {
    const response = await post(options.fetch, APPLE_TOKEN_URL, {
      client_id: config.clientId,
      client_secret: clientSecret,
      code,
      grant_type: "authorization_code",
    });
    if (!response.ok) return { revoked: false, reason: "exchange_rejected" };
    const body: unknown = await response.json().catch(() => null);
    tokens = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return { revoked: false, reason: "network" };
  }

  const expected = options.expectedSubjects ?? [];
  if (expected.length > 0) {
    const subject = subjectOf(tokens.id_token);
    if (!subject || !expected.includes(subject)) return { revoked: false, reason: "identity_mismatch" };
  }

  const refresh = typeof tokens.refresh_token === "string" ? tokens.refresh_token : "";
  const access = typeof tokens.access_token === "string" ? tokens.access_token : "";
  const token = refresh || access;
  if (!token) return { revoked: false, reason: "exchange_rejected" };

  try {
    const response = await post(options.fetch, APPLE_REVOKE_URL, {
      client_id: config.clientId,
      client_secret: clientSecret,
      token,
      token_type_hint: refresh ? "refresh_token" : "access_token",
    });
    return response.ok ? { revoked: true } : { revoked: false, reason: "revoke_rejected" };
  } catch {
    return { revoked: false, reason: "network" };
  }
}

/** Honest, client-safe wording for each reason (no secret names, no Apple response text). */
export const APPLE_REASON_MESSAGES: Record<AppleRevokeReason, string> = {
  no_code: "Apple wasn’t asked to disconnect this app.",
  not_configured: "Apple disconnect isn’t set up on our servers yet.",
  bad_key: "Apple disconnect isn’t set up correctly on our servers.",
  exchange_rejected: "Apple didn’t accept the confirmation.",
  identity_mismatch: "That Apple confirmation was for a different Apple Account.",
  no_apple_identity: "This account isn’t linked to Apple, so no Apple confirmation was used.",
  account_already_deleted: "This account was already deleted, so Apple wasn’t asked to disconnect this app.",
  network: "Couldn’t reach Apple.",
  revoke_rejected: "Apple didn’t disconnect the app.",
};
