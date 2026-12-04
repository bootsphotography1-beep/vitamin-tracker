/** Supabase Edge Function: permanently delete the caller's account.
 *
 *  App Store Review 5.1.1(v): an app that supports account creation must let
 *  people delete the account inside the app.
 *
 *  - `verify_jwt = true` (supabase/config.toml): the gateway rejects tokens with
 *    a bad signature or past expiry before this code runs.
 *  - The caller is identified ONLY from that verified token (GET /auth/v1/user).
 *    The one optional body field, `apple_authorization_code`, is NOT an identity claim: it is
 *    only handed to Apple (apple.ts) after the deletion, to revoke Sign in with Apple tokens.
 *    Nothing in the body can point the deletion at another user.
 *  - Sign in with Apple: with APPLE_TEAM_ID / APPLE_KEY_ID / APPLE_CLIENT_ID / APPLE_PRIVATE_KEY set,
 *    the code is exchanged and revoked at Apple. Without them (or if Apple fails) the deletion still
 *    completes and the response says `apple_revoked: false` with a reason.
 *  - CORS: `DELETE_ACCOUNT_ALLOWED_ORIGINS` (comma-separated origins) is the allowlist. When unset only the
 *    app's own origins in `DEFAULT_ALLOWED_ORIGINS` are allowed; add the production web origin through the secret.
 *  - With the service-role key (function env, never logged) every row the user
 *    owns is hard-deleted (see `plan.ts`), then the auth user is deleted last.
 *  - Logs carry only an opaque correlation id (a truncated SHA-256), never an
 *    email, a user id or a token.
 */

import {
  runAccountDeletion,
  type DeletionDb,
  type DeletionResult,
  type StepOutcome,
  type UserLookup,
} from "./plan.ts";
import { APPLE_REASON_MESSAGES, revokeAppleTokens, type AppleRevokeResult } from "./apple.ts";

export type Env = Record<string, string | undefined>;

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface HandlerOptions {
  env: Env;
  fetch?: FetchLike;
  /** Injected for tests; defaults to a console logger that receives opaque fields only. */
  log?: (message: string, fields: Record<string, unknown>) => void;
}

const DB_TIMEOUT_MS = 10_000;
const AUTH_TIMEOUT_MS = 8_000;

const ENV_KEYS = [
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "SUPABASE_PUBLISHABLE_KEYS",
  "SUPABASE_SERVICE_ROLE_KEY",
  "DELETE_ACCOUNT_ALLOWED_ORIGINS",
  "APPLE_TEAM_ID",
  "APPLE_KEY_ID",
  "APPLE_CLIENT_ID",
  "APPLE_PRIVATE_KEY",
] as const;

/** Origins that may call the function when `DELETE_ACCOUNT_ALLOWED_ORIGINS` is not set: the native iOS shell
 *  (Capacitor) and the local dev server. The production web origin is added with the secret. */
export const DEFAULT_ALLOWED_ORIGINS: readonly string[] = [
  "capacitor://localhost",
  "ionic://localhost",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
];

/** A request body larger than this is ignored (the only field read is a ~1 KB Apple code). */
const MAX_BODY_BYTES = 8 * 1024;

function envGet(env: Env, key: string): string | undefined {
  const value = env[key];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get("origin") ?? "";
  const allowedRaw = envGet(env, "DELETE_ACCOUNT_ALLOWED_ORIGINS");
  const headers: Record<string, string> = {
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type, apikey, authorization, x-client-info",
    "access-control-max-age": "86400",
    vary: "Origin",
  };
  if (allowedRaw) {
    const allowed = allowedRaw.split(",").map((item) => item.trim()).filter(Boolean);
    if (origin && (allowed.includes("*") || allowed.includes(origin))) headers["access-control-allow-origin"] = origin;
    else if (allowed.length > 0) headers["access-control-allow-origin"] = allowed[0];
  } else if (!origin) {
    // Not a browser (no Origin): CORS does not apply; the wildcard only keeps tools like curl simple.
    headers["access-control-allow-origin"] = "*";
  } else if (DEFAULT_ALLOWED_ORIGINS.includes(origin)) {
    headers["access-control-allow-origin"] = origin;
  }
  // Any other origin gets no Access-Control-Allow-Origin, so a browser blocks the cross-origin call.
  return headers;
}

function jsonResponse(status: number, body: Record<string, unknown>, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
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

function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+([A-Za-z0-9._~+/=-]+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await response.json();
    return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** PostgREST says a table is absent with 404 + PGRST205 (schema cache) or 42P01 (relation). */
function isMissingTable(status: number, body: Record<string, unknown>): boolean {
  if (status !== 404 && status !== 400) return false;
  const code = typeof body.code === "string" ? body.code : "";
  return code === "PGRST205" || code === "42P01" || code === "PGRST200";
}

/** The Apple subjects (`sub`) among a GoTrue user's identities. Empty when the user has none. */
function appleSubjectsOf(user: Record<string, unknown>): string[] {
  const identities = Array.isArray(user.identities) ? user.identities : [];
  const out: string[] = [];
  for (const identity of identities) {
    if (!identity || typeof identity !== "object") continue;
    const item = identity as { provider?: unknown; id?: unknown; identity_data?: unknown };
    if (item.provider !== "apple") continue;
    const data = item.identity_data && typeof item.identity_data === "object" ? (item.identity_data as { sub?: unknown }) : {};
    for (const candidate of [data.sub, item.id]) {
      if (typeof candidate === "string" && candidate && !out.includes(candidate)) out.push(candidate);
    }
  }
  return out;
}

interface RestDbConfig {
  supabaseUrl: string;
  serviceRoleKey: string;
  userLookupKey: string;
  fetchImpl: FetchLike;
}

/** `DeletionDb` over Supabase REST + GoTrue admin, using fetch only (no SDK import). */
export function createRestDb(config: RestDbConfig): DeletionDb {
  const base = config.supabaseUrl.replace(/\/+$/, "");
  const serviceHeaders: Record<string, string> = {
    apikey: config.serviceRoleKey,
    authorization: `Bearer ${config.serviceRoleKey}`,
    "content-type": "application/json",
  };
  const filter = (column: string, userId: string) => `${encodeURIComponent(column)}=eq.${encodeURIComponent(userId)}`;

  async function step(url: string, init: RequestInit): Promise<StepOutcome> {
    try {
      const response = await fetchWithTimeout(config.fetchImpl, url, init, DB_TIMEOUT_MS);
      if (response.ok) return { status: "ok" };
      const body = await readJson(response);
      if (isMissingTable(response.status, body)) return { status: "missing" };
      return { status: "error", code: `http_${response.status}` };
    } catch {
      return { status: "error", code: "network" };
    }
  }

  return {
    async getUser(jwt: string): Promise<UserLookup> {
      try {
        const response = await fetchWithTimeout(
          config.fetchImpl,
          `${base}/auth/v1/user`,
          { method: "GET", redirect: "error", headers: { apikey: config.userLookupKey, authorization: `Bearer ${jwt}` } },
          AUTH_TIMEOUT_MS,
        );
        const body = await readJson(response);
        if (response.ok) {
          return typeof body.id === "string" && body.id
            ? { kind: "user", id: body.id, appleSubjects: appleSubjectsOf(body) }
            : { kind: "error" };
        }
        // A genuine token whose user was already deleted: GoTrue answers 403 `user_not_found`.
        const code = typeof body.error_code === "string" ? body.error_code : typeof body.code === "string" ? body.code : "";
        if (response.status === 403 && code === "user_not_found") return { kind: "gone" };
        if (response.status === 401 || response.status === 403) return { kind: "unauthorized" };
        return { kind: "error" };
      } catch {
        return { kind: "error" };
      }
    },

    deleteRows(table, column, userId) {
      return step(`${base}/rest/v1/${encodeURIComponent(table)}?${filter(column, userId)}`, {
        method: "DELETE",
        headers: { ...serviceHeaders, prefer: "return=minimal" },
      });
    },

    detachRows(table, column, userId) {
      return step(`${base}/rest/v1/${encodeURIComponent(table)}?${filter(column, userId)}`, {
        method: "PATCH",
        headers: { ...serviceHeaders, prefer: "return=minimal" },
        body: JSON.stringify({ [column]: null }),
      });
    },

    /** Status row in `account_deletion_jobs`. It cascades away with the user, so it only ever
     *  carries state between a failed attempt and its retry. Best effort: never blocks deletion. */
    async beginJob(userId) {
      try {
        const lookup = await fetchWithTimeout(
          config.fetchImpl,
          `${base}/rest/v1/account_deletion_jobs?${filter("user_id", userId)}&status=neq.completed&select=id&order=requested_at.desc&limit=1`,
          { method: "GET", headers: serviceHeaders },
          DB_TIMEOUT_MS,
        );
        if (!lookup.ok) return;
        const rows: unknown = await lookup.json().catch(() => []);
        const existing = Array.isArray(rows) && rows[0] && typeof (rows[0] as { id?: unknown }).id === "string"
          ? (rows[0] as { id: string }).id
          : null;
        if (existing) {
          await fetchWithTimeout(
            config.fetchImpl,
            `${base}/rest/v1/account_deletion_jobs?id=eq.${encodeURIComponent(existing)}`,
            { method: "PATCH", headers: { ...serviceHeaders, prefer: "return=minimal" }, body: JSON.stringify({ status: "running", error: null }) },
            DB_TIMEOUT_MS,
          );
        } else {
          await fetchWithTimeout(
            config.fetchImpl,
            `${base}/rest/v1/account_deletion_jobs`,
            { method: "POST", headers: { ...serviceHeaders, prefer: "return=minimal" }, body: JSON.stringify({ user_id: userId, status: "running" }) },
            DB_TIMEOUT_MS,
          );
        }
      } catch {
        // Status tracking is optional.
      }
    },

    async failJob(userId, code) {
      try {
        await fetchWithTimeout(
          config.fetchImpl,
          `${base}/rest/v1/account_deletion_jobs?${filter("user_id", userId)}&status=neq.completed`,
          { method: "PATCH", headers: { ...serviceHeaders, prefer: "return=minimal" }, body: JSON.stringify({ status: "failed", error: code.slice(0, 120) }) },
          DB_TIMEOUT_MS,
        );
      } catch {
        // Status tracking is optional.
      }
    },

    async deleteAuthUser(userId) {
      try {
        const response = await fetchWithTimeout(
          config.fetchImpl,
          `${base}/auth/v1/admin/users/${encodeURIComponent(userId)}`,
          { method: "DELETE", headers: serviceHeaders, body: JSON.stringify({ should_soft_delete: false }) },
          AUTH_TIMEOUT_MS,
        );
        if (response.ok) return { status: "ok" };
        if (response.status === 404) return { status: "not_found" };
        return { status: "error", code: `http_${response.status}` };
      } catch {
        return { status: "error", code: "network" };
      }
    },
  };
}

function responseFor(result: DeletionResult, cors: Record<string, string>, apple: AppleRevokeResult): Response {
  if (result.ok) {
    return jsonResponse(
      200,
      {
        ok: true,
        status: result.status,
        message:
          result.status === "already_deleted"
            ? "This account was already deleted."
            : "Your account and its data were deleted.",
        apple_revoked: apple.revoked,
        ...(apple.revoked ? {} : { apple_reason: apple.reason, apple_message: APPLE_REASON_MESSAGES[apple.reason] }),
      },
      cors,
    );
  }
  switch (result.error) {
    case "unauthorized":
      return jsonResponse(401, { ok: false, error: "unauthorized", message: "Sign in again to delete your account." }, cors);
    case "auth_unavailable":
      return jsonResponse(503, { ok: false, error: "auth_unavailable", message: "Couldn’t check your sign-in. Nothing was deleted. Try again." }, cors);
    case "partial_failure":
    case "auth_delete_failed":
      // Some data may already be gone. A retry continues from where this stopped.
      return jsonResponse(
        502,
        {
          ok: false,
          error: result.error,
          partial: result.cleared.length > 0,
          message: "Part of your data was deleted but your account still exists. Try again to finish.",
        },
        cors,
      );
  }
}

/** The optional Apple authorization code from a small JSON body. Anything else in the body is ignored. */
async function readAppleCode(request: Request): Promise<string | undefined> {
  try {
    const length = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(length) && length > MAX_BODY_BYTES) return undefined;
    const text = await request.text();
    if (!text || text.length > MAX_BODY_BYTES) return undefined;
    const parsed: unknown = JSON.parse(text);
    const code = parsed && typeof parsed === "object" ? (parsed as { apple_authorization_code?: unknown }).apple_authorization_code : undefined;
    return typeof code === "string" && code.length > 0 && code.length <= 4096 ? code : undefined;
  } catch {
    return undefined;
  }
}

export async function handleRequest(request: Request, options: HandlerOptions): Promise<Response> {
  const env = options.env ?? {};
  const fetchImpl: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const cors = corsHeaders(request, env);

  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") {
    return jsonResponse(405, { ok: false, error: "method_not_allowed", message: "Use POST." }, cors);
  }

  const token = bearerToken(request);
  if (!token) {
    return jsonResponse(401, { ok: false, error: "unauthorized", message: "Sign in again to delete your account." }, cors);
  }

  const supabaseUrl = envGet(env, "SUPABASE_URL");
  const serviceRoleKey = envGet(env, "SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse(503, { ok: false, error: "not_configured", message: "Account deletion is temporarily unavailable. Nothing was deleted." }, cors);
  }
  const userLookupKey =
    envGet(env, "SUPABASE_ANON_KEY") ?? envGet(env, "SUPABASE_PUBLISHABLE_KEYS")?.split(",")[0]?.trim() ?? serviceRoleKey;

  const log =
    options.log ?? ((message: string, fields: Record<string, unknown>) => console.log(message, JSON.stringify(fields)));

  // Identity comes from the verified token alone. The body may carry ONE optional field, the Apple
  // authorization code, which is only ever passed to Apple (never used to pick the user).
  const appleCode = await readAppleCode(request);
  const db = createRestDb({ supabaseUrl, serviceRoleKey, userLookupKey, fetchImpl });
  let appleSubjects: string[] = [];
  const trackedDb: DeletionDb = {
    ...db,
    async getUser(jwt) {
      const found = await db.getUser(jwt);
      if (found.kind === "user") appleSubjects = found.appleSubjects ?? [];
      return found;
    },
  };
  try {
    const result = await runAccountDeletion(token, trackedDb, { log });
    let apple: AppleRevokeResult = { revoked: false, reason: "no_code" };
    if (result.ok && result.status === "already_deleted") {
      // M2-R5-DB: the user was deleted by an earlier call, so its Apple identities are unreadable here. Never report
      // "no Apple identity" for that (it is unknown), and never exchange the code without a verified identity to check it against.
      apple = { revoked: false, reason: "account_already_deleted" };
    } else if (result.ok) {
      // Best effort and after the data is gone: Apple trouble never undoes or blocks the deletion.
      apple = await revokeAppleTokens({ env, authorizationCode: appleCode, expectedSubjects: appleSubjects, fetch: fetchImpl }).catch(
        (): AppleRevokeResult => ({ revoked: false, reason: "network" }),
      );
      log("delete-account apple revoke", { revoked: apple.revoked, reason: apple.revoked ? "ok" : apple.reason });
    }
    return responseFor(result, cors, apple);
  } catch {
    console.error("delete-account unexpected failure");
    return jsonResponse(500, { ok: false, error: "server_error", message: "Something went wrong. Try again." }, cors);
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
