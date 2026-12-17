/** Helpers shared by the USDA Edge Functions (`usda-barcode`, `usda-search`): request auth, CORS, JSON
 *  responses, timeouts and the one place that talks to USDA FoodData Central with the server-side key.
 *  No Deno globals, so vitest imports it directly. */

export type Env = Record<string, string | undefined>;
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type UsdaUnavailableReason = "rate_limited" | "timeout" | "upstream_error" | "network" | "not_configured";

export type UsdaAnswer =
  | { kind: "ok"; payload: unknown }
  | { kind: "unavailable"; reason: UsdaUnavailableReason };

export const FDC_SEARCH_URL = "https://api.nal.usda.gov/fdc/v1/foods/search";
export const USDA_TIMEOUT_MS = 4500;

export function envGet(env: Env, key: string): string | undefined {
  const value = env[key];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** CORS: authentication is the apikey header, never a cookie, so a wildcard is safe by default. */
export function corsHeaders(request: Request, env: Env, originsVar: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  const allowList = (envGet(env, originsVar) ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (allowList.length === 0 || allowList.includes("*")) {
    headers["Access-Control-Allow-Origin"] = "*";
    return headers;
  }
  const origin = request.headers.get("origin") ?? "";
  if (origin && allowList.includes(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

export function json(
  status: number,
  body: unknown,
  cors: Record<string, string>,
  extra: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, ...extra, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const left = enc.encode(a);
  const right = enc.encode(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left[i] ^ right[i];
  return diff === 0;
}

function publicKeys(env: Env): string[] {
  const keys: string[] = [];
  const published = envGet(env, "SUPABASE_PUBLISHABLE_KEYS");
  if (published) {
    try {
      const key: unknown = JSON.parse(published)?.default;
      if (typeof key === "string" && key.startsWith("sb_publishable_")) keys.push(key);
    } catch {
      // Fall back to the legacy anon key below.
    }
  }
  const anon = envGet(env, "SUPABASE_ANON_KEY");
  if (anon && !keys.includes(anon)) keys.push(anon);
  return keys;
}

/** True when the request carries one of the project's public keys (in `apikey`, or as the bearer). A signed-in
 *  user's access token travels with the same apikey header, so this covers guests and signed-in users alike. */
export function hasPublicKey(request: Request, env: Env): boolean {
  const apikey = (request.headers.get("apikey") ?? "").trim();
  const bearer = (request.headers.get("authorization") ?? "").replace(/^bearer\s+/i, "").trim();
  const keys = publicKeys(env);
  return [apikey, bearer].some((candidate) => candidate && keys.some((key) => timingSafeEqualStrings(candidate, key)));
}

/** In-memory rate-limit key. Never logged, never stored. */
export function clientKey(request: Request): string {
  const forwarded = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for") ?? "";
  return forwarded.split(",")[0].trim().slice(0, 64) || "unknown";
}

export async function withTimeout(fetchImpl: FetchLike, url: string, init: RequestInit, ms: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** One FoodData Central search with the server-side key (first secret name that is set). Never throws.
 *  429, 5xx, a timeout and a network error are all "unavailable". The key goes in a header, not the URL. */
export async function searchUsda(
  env: Env,
  fetchImpl: FetchLike,
  body: Record<string, unknown>,
  keyNames: string[] = ["USDA_FDC_API_KEY"],
): Promise<UsdaAnswer> {
  const key = keyNames.map((name) => envGet(env, name)).find((value) => value !== undefined);
  if (!key) return { kind: "unavailable", reason: "not_configured" };
  try {
    const response = await withTimeout(
      fetchImpl,
      FDC_SEARCH_URL,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": key, accept: "application/json" },
        body: JSON.stringify(body),
      },
      USDA_TIMEOUT_MS,
    );
    if (response.status === 429) return { kind: "unavailable", reason: "rate_limited" };
    if (!response.ok) return { kind: "unavailable", reason: "upstream_error" };
    try {
      return { kind: "ok", payload: await response.json() };
    } catch {
      return { kind: "unavailable", reason: "upstream_error" };
    }
  } catch (error) {
    const aborted = (error as { name?: string })?.name === "AbortError";
    return { kind: "unavailable", reason: aborted ? "timeout" : "network" };
  }
}
