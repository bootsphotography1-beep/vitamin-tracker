/** Supabase Edge Function: email gate for the Mike TestFlight beta.
 *
 *  Validates the submitted email, enforces a honeypot + per-IP rate limit,
 *  stores the email in `public.testflight_signups` (service_role only), and
 *  returns the server-side `TESTFLIGHT_PUBLIC_URL` so the TestFlight invite
 *  link is never exposed in static client HTML before signup.
 */

export type Env = Record<string, string | undefined>;

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface HandlerOptions {
  env: Env;
  fetch?: FetchLike;
  now?: () => number;
}

const MAX_BODY_BYTES = 8 * 1024;
const MAX_EMAIL_CHARS = 254;
const MAX_META_CHARS = 120;
const MAX_REFERRER_CHARS = 300;
const DB_TIMEOUT_MS = 8_000;

const DEFAULT_RATE_LIMIT = 10;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const MAX_RATE_BUCKETS = 2000;

const EMAIL_PATTERN =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

const ENV_KEYS = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "TESTFLIGHT_PUBLIC_URL",
  "TESTFLIGHT_ALLOWED_ORIGINS",
  "TESTFLIGHT_RATE_LIMIT",
] as const;

const rateBuckets = new Map<string, number[]>();

export function resetRateLimiter(): void {
  rateBuckets.clear();
}

function envGet(env: Env, key: string): string | undefined {
  const value = env[key];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function sanitizeOptionalText(value: unknown, maxLen: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, "").trim();
  if (!cleaned) return null;
  return cleaned.slice(0, maxLen);
}

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed.length > MAX_EMAIL_CHARS) return null;
  if (!EMAIL_PATTERN.test(trimmed)) return null;
  return trimmed;
}

export function validateTestFlightUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return null;
    if (parsed.hostname !== "testflight.apple.com") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get("origin") ?? "";
  const allowedRaw = envGet(env, "TESTFLIGHT_ALLOWED_ORIGINS");
  let allowOrigin = "*";

  if (allowedRaw) {
    const allowed = allowedRaw
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (origin && (allowed.includes("*") || allowed.includes(origin))) {
      allowOrigin = origin;
    } else if (allowed.length > 0) {
      allowOrigin = allowed[0];
    }
  } else if (origin) {
    allowOrigin = origin;
  }

  return {
    "access-control-allow-origin": allowOrigin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type, apikey, authorization",
    "access-control-max-age": "86400",
    vary: "Origin",
  };
}

function jsonResponse(
  status: number,
  body: Record<string, unknown>,
  cors: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...cors,
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function clientIpKey(request: Request): string {
  const cf = request.headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf.slice(0, 64);
  const real = request.headers.get("x-real-ip")?.trim();
  if (real) return real.slice(0, 64);
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded.slice(0, 64);
  return "anonymous";
}

function checkRateLimit(request: Request, env: Env, now: number): boolean {
  const parsed = Number(envGet(env, "TESTFLIGHT_RATE_LIMIT") ?? DEFAULT_RATE_LIMIT);
  const limit = clamp(Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_RATE_LIMIT, 1, 200);
  const key = clientIpKey(request);
  const cutoff = now - RATE_WINDOW_MS;
  const recent = (rateBuckets.get(key) ?? []).filter((ts) => ts > cutoff);

  if (recent.length >= limit) {
    rateBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(key, recent);

  if (rateBuckets.size > MAX_RATE_BUCKETS) {
    for (const [bucketKey, timestamps] of rateBuckets) {
      if (timestamps.every((ts) => ts <= cutoff)) rateBuckets.delete(bucketKey);
      if (rateBuckets.size <= MAX_RATE_BUCKETS) break;
    }
  }
  return true;
}

class BodyTooLargeError extends Error {}

async function readBoundedBody(request: Request, maxBytes: number): Promise<string> {
  const contentLength = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new BodyTooLargeError();
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) {
    throw new BodyTooLargeError();
  }
  return text;
}

async function fetchWithTimeout(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

interface SignupRecord {
  email: string;
  source: string;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  referrer: string | null;
  status: "unlocked" | "waitlisted";
}

async function saveSignup(
  supabaseUrl: string,
  serviceRoleKey: string,
  record: SignupRecord,
  fetchImpl: FetchLike,
  nowIso: string,
): Promise<{ ok: true; alreadySignedUp: boolean } | { ok: false; status: number }> {
  const baseUrl = supabaseUrl.replace(/\/+$/, "");
  const headers: Record<string, string> = {
    "content-type": "application/json",
    apikey: serviceRoleKey,
    authorization: `Bearer ${serviceRoleKey}`,
  };

  const insertRes = await fetchWithTimeout(
    fetchImpl,
    `${baseUrl}/rest/v1/testflight_signups`,
    {
      method: "POST",
      headers: {
        ...headers,
        prefer: "return=minimal",
      },
      body: JSON.stringify({
        ...record,
        last_requested_at: nowIso,
      }),
    },
    DB_TIMEOUT_MS,
  );

  if (insertRes.ok) {
    return { ok: true, alreadySignedUp: false };
  }

  if (insertRes.status === 409) {
    // Email already registered: update last_requested_at and still return their link.
    await fetchWithTimeout(
      fetchImpl,
      `${baseUrl}/rest/v1/testflight_signups?email=eq.${encodeURIComponent(record.email)}`,
      {
        method: "PATCH",
        headers: {
          ...headers,
          prefer: "return=minimal",
        },
        body: JSON.stringify({
          last_requested_at: nowIso,
          ...(record.status === "unlocked" ? { status: "unlocked" } : {}),
        }),
      },
      DB_TIMEOUT_MS,
    );
    return { ok: true, alreadySignedUp: true };
  }

  return { ok: false, status: insertRes.status };
}

export async function handleRequest(
  request: Request,
  options: HandlerOptions,
): Promise<Response> {
  const env = options.env ?? {};
  const fetchImpl: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const nowMs = options.now ? options.now() : Date.now();
  const cors = corsHeaders(request, env);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }
  if (request.method !== "POST") {
    return jsonResponse(405, { error: "method_not_allowed", message: "Use POST." }, cors);
  }

  if (!checkRateLimit(request, env, nowMs)) {
    return jsonResponse(
      429,
      {
        error: "rate_limited",
        message: "Too many attempts right now. Please wait a minute and try again.",
      },
      cors,
    );
  }

  let raw: string;
  try {
    raw = await readBoundedBody(request, MAX_BODY_BYTES);
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      return jsonResponse(413, { error: "payload_too_large", message: "Request too large." }, cors);
    }
    return jsonResponse(400, { error: "bad_request", message: "Could not read request body." }, cors);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return jsonResponse(400, { error: "bad_request", message: "Request body must be JSON." }, cors);
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return jsonResponse(
      400,
      { error: "bad_request", message: "Request body must be a JSON object." },
      cors,
    );
  }

  const payload = parsed as Record<string, unknown>;

  // Honeypot trap: bots fill hidden `company` field. Return quiet 200 without storing or revealing URL.
  const honeypot = sanitizeOptionalText(payload.company, 64);
  if (honeypot) {
    return jsonResponse(
      200,
      {
        ok: true,
        mode: "waitlist",
        alreadySignedUp: false,
        testflightUrl: null,
      },
      cors,
    );
  }

  const email = normalizeEmail(payload.email);
  if (!email) {
    return jsonResponse(
      400,
      {
        error: "invalid_email",
        message: "Enter a valid email address you can open on your iPhone.",
      },
      cors,
    );
  }

  const supabaseUrl = envGet(env, "SUPABASE_URL");
  const serviceRoleKey = envGet(env, "SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse(
      503,
      {
        error: "not_configured",
        message: "Beta signups are temporarily offline. Please try again in a moment.",
      },
      cors,
    );
  }

  const testflightUrl = validateTestFlightUrl(envGet(env, "TESTFLIGHT_PUBLIC_URL"));
  const mode = testflightUrl ? "instant" : "waitlist";

  const record: SignupRecord = {
    email,
    source: sanitizeOptionalText(payload.source, 60) ?? "landing",
    utm_source: sanitizeOptionalText(payload.utmSource, MAX_META_CHARS),
    utm_medium: sanitizeOptionalText(payload.utmMedium, MAX_META_CHARS),
    utm_campaign: sanitizeOptionalText(payload.utmCampaign, MAX_META_CHARS),
    utm_content: sanitizeOptionalText(payload.utmContent, MAX_META_CHARS),
    referrer: sanitizeOptionalText(payload.referrer, MAX_REFERRER_CHARS),
    status: testflightUrl ? "unlocked" : "waitlisted",
  };

  try {
    const saved = await saveSignup(
      supabaseUrl,
      serviceRoleKey,
      record,
      fetchImpl,
      new Date(nowMs).toISOString(),
    );
    if (!saved.ok) {
      console.error("testflight-signup db insert failed", { status: saved.status });
      return jsonResponse(
        502,
        {
          error: "storage_error",
          message: "Could not save your signup right now. Please try again.",
        },
        cors,
      );
    }

    return jsonResponse(
      200,
      {
        ok: true,
        mode,
        alreadySignedUp: saved.alreadySignedUp,
        testflightUrl,
        email,
      },
      cors,
    );
  } catch {
    console.error("testflight-signup db request threw");
    return jsonResponse(
      502,
      {
        error: "storage_error",
        message: "Could not save your signup right now. Please try again.",
      },
      cors,
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Deno entry point                                                            */
/* -------------------------------------------------------------------------- */

declare const Deno:
  | {
      env?: { get(key: string): string | undefined };
      serve?: (handler: (request: Request) => Response | Promise<Response>) => unknown;
    }
  | undefined;

function denoEnv(): Env {
  const env: Env = {};
  const api = typeof Deno !== "undefined" ? Deno?.env : undefined;
  if (!api) return env;
  for (const key of ENV_KEYS) {
    const value = api.get(key);
    if (value != null) env[key] = value;
  }
  return env;
}

const denoServe = typeof Deno !== "undefined" ? Deno?.serve : undefined;

if (denoServe) {
  denoServe((request: Request) => handleRequest(request, { env: denoEnv() }));
}
