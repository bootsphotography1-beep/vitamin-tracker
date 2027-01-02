/** Supabase access-token verification on every request.
 *
 *  The token is checked against Supabase Auth (`GET /auth/v1/user`), which
 *  also rejects revoked sessions. A verified token is remembered for up to 60
 *  seconds per isolate, keyed by its SHA-256 hash (the token itself is never
 *  stored or logged). Guest and local sessions are rejected. */

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface VerifiedUser {
  id: string;
  /** The caller's own token, forwarded to PostgREST so row-level security applies. */
  token: string;
}

const CACHE_MS = 60_000;
const MAX_CACHE = 500;
const cache = new Map<string, { id: string; until: number }>();

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+([A-Za-z0-9._~+/=-]{20,4096})$/.exec(header.trim());
  if (!match) return null;
  // A Supabase access token is a three-part JWT.
  return match[1].split(".").length === 3 ? match[1] : null;
}

export function clearAuthCache(): void {
  cache.clear();
}

export async function verifySupabaseUser(
  request: Request,
  supabaseUrl: string,
  anonKey: string,
  fetcher: FetchLike = fetch,
  now = Date.now(),
): Promise<VerifiedUser | null> {
  const token = bearerToken(request);
  if (!token || !supabaseUrl || !anonKey) return null;
  const key = await sha256(token);
  const hit = cache.get(key);
  if (hit && hit.until > now) return { id: hit.id, token };
  cache.delete(key);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetcher(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, authorization: `Bearer ${token}` },
      redirect: "manual",
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const user = (await response.json()) as { id?: unknown; is_anonymous?: unknown };
    if (typeof user.id !== "string" || !/^[0-9a-f-]{36}$/i.test(user.id) || user.is_anonymous === true) return null;
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value as string);
    cache.set(key, { id: user.id, until: now + CACHE_MS });
    return { id: user.id, token };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
