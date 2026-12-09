/** Supabase Auth (GoTrue) over fetch: the sign-in methods Mike already has (Apple, Google, email code), refresh, and `/user`.
 *  Only the public anon key is used. Nothing here logs a token, an email or a response body. */

export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

export interface SupabaseSession {
  accessToken: string;
  refreshToken: string;
  /** Unix seconds. */
  expiresAt: number;
  userId: string;
  email: string;
}

export class SupabaseAuthError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    /** True when the credential is dead for good (revoked/rotated away), not a blip. */
    readonly terminal = false,
  ) {
    super(`Supabase auth ${status} ${code}`);
    this.name = "SupabaseAuthError";
  }
}

type Fetch = typeof fetch;
const base = (cfg: SupabaseConfig) => cfg.url.replace(/\/+$/, "");
const headers = (cfg: SupabaseConfig, extra?: Record<string, string>) => ({
  apikey: cfg.anonKey,
  "content-type": "application/json",
  ...extra,
});

async function errorOf(res: Response): Promise<SupabaseAuthError> {
  let code = "unknown";
  try {
    const body = (await res.json()) as { error_code?: string; code?: string | number; error?: string };
    code = String(body.error_code ?? body.error ?? body.code ?? "unknown").slice(0, 60);
  } catch {
    // no JSON body
  }
  const terminal = res.status === 400 || res.status === 401 || res.status === 403 ? /refresh_token|invalid_grant|session|not_found|invalid/i.test(code) : false;
  return new SupabaseAuthError(res.status, code, terminal);
}

interface RawSession {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
  expires_at?: number;
  user?: { id: string; email?: string };
}

function toSession(raw: RawSession, now: number): SupabaseSession {
  if (!raw.access_token || !raw.refresh_token || !raw.user?.id) throw new SupabaseAuthError(502, "malformed_session");
  return {
    accessToken: raw.access_token,
    refreshToken: raw.refresh_token,
    expiresAt: raw.expires_at ?? now + (raw.expires_in ?? 3600),
    userId: raw.user.id,
    email: raw.user.email ?? "",
  };
}

/** Where to send the browser for Apple / Google sign-in (PKCE). Supabase redirects back to `redirectTo?code=…`. */
export function providerAuthorizeUrl(cfg: SupabaseConfig, provider: "apple" | "google", redirectTo: string, codeChallenge: string): string {
  const u = new URL(`${base(cfg)}/auth/v1/authorize`);
  u.searchParams.set("provider", provider);
  u.searchParams.set("redirect_to", redirectTo);
  u.searchParams.set("flow_type", "pkce");
  u.searchParams.set("code_challenge", codeChallenge);
  u.searchParams.set("code_challenge_method", "s256");
  return u.toString();
}

export async function exchangePkceCode(cfg: SupabaseConfig, authCode: string, codeVerifier: string, f: Fetch = fetch, now = Math.floor(Date.now() / 1000)): Promise<SupabaseSession> {
  const res = await f(`${base(cfg)}/auth/v1/token?grant_type=pkce`, {
    method: "POST",
    headers: headers(cfg),
    body: JSON.stringify({ auth_code: authCode, code_verifier: codeVerifier }),
  });
  if (!res.ok) throw await errorOf(res);
  return toSession((await res.json()) as RawSession, now);
}

/** Email one-time code. `create_user:false`: the connector signs existing Mike accounts in, it never creates accounts. */
export async function sendEmailOtp(cfg: SupabaseConfig, email: string, f: Fetch = fetch): Promise<void> {
  const res = await f(`${base(cfg)}/auth/v1/otp`, {
    method: "POST",
    headers: headers(cfg),
    body: JSON.stringify({ email, create_user: false }),
  });
  if (!res.ok) throw await errorOf(res);
}

export async function verifyEmailOtp(cfg: SupabaseConfig, email: string, token: string, f: Fetch = fetch, now = Math.floor(Date.now() / 1000)): Promise<SupabaseSession> {
  const res = await f(`${base(cfg)}/auth/v1/verify`, {
    method: "POST",
    headers: headers(cfg),
    body: JSON.stringify({ type: "email", email, token }),
  });
  if (!res.ok) throw await errorOf(res);
  return toSession((await res.json()) as RawSession, now);
}

export async function refreshSession(cfg: SupabaseConfig, refreshToken: string, f: Fetch = fetch, now = Math.floor(Date.now() / 1000)): Promise<SupabaseSession> {
  const res = await f(`${base(cfg)}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: headers(cfg),
    body: JSON.stringify({ refresh_token: refreshToken }),
  });
  if (!res.ok) throw await errorOf(res);
  return toSession((await res.json()) as RawSession, now);
}

/** Verifies a Supabase access token (the app's JWT) with Supabase itself. Returns the user, or null when it is not valid. */
export async function getUser(cfg: SupabaseConfig, accessToken: string, f: Fetch = fetch): Promise<{ id: string; email: string } | null> {
  const res = await f(`${base(cfg)}/auth/v1/user`, { headers: headers(cfg, { authorization: `Bearer ${accessToken}` }) });
  if (res.status === 401 || res.status === 403) return null;
  if (!res.ok) throw await errorOf(res);
  const body = (await res.json()) as { id?: string; email?: string };
  return body.id ? { id: body.id, email: body.email ?? "" } : null;
}
