/**
 * /api/grants: the iPhone app's "Connected agents" list, and the workout exchange for one connection.
 *
 * Auth is the app's own Supabase JWT, verified by asking Supabase (`/auth/v1/user`), never by trusting the token's claims here.
 * A person can only ever see and revoke THEIR OWN grants, and only touch the workout exchange of a grant they own.
 * CORS is limited to the app's WebView origins.
 *
 * Workout exchange (one summary and one pending workout, both in the grant's encrypted vault; no database):
 *   GET    /api/grants/:id/workout  -> { pending: { request_id, text } | null }  (needs workout:write)
 *   PUT    /api/grants/:id/workout  <- { summary: string }                       (needs workout:read)
 *   DELETE /api/grants/:id/workout  <- { request_id: string }                    (needs workout:write)
 */
import type { Env } from "../env";
import { getUser } from "../supabase/auth";
import { isWorkoutRequestId, WORKOUT_SUMMARY_MAX } from "../workout";

export const ALLOWED_ORIGINS: readonly string[] = ["capacitor://localhost", "https://localhost", "http://localhost:5173"];

function cors(origin: string | null): Record<string, string> {
  if (!origin || !ALLOWED_ORIGINS.includes(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, PUT, DELETE, OPTIONS",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-max-age": "600",
    vary: "Origin",
  };
}

function json(data: unknown, status: number, origin: string | null): Response {
  return new Response(data === null ? null : JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...cors(origin), ...(origin ? { vary: "Origin" } : {}) },
  });
}

function noContent(origin: string | null): Response {
  return new Response(null, { status: 204, headers: { ...cors(origin), "cache-control": "no-store" } });
}

/** Scopes are an array in the provider's GrantSummary; the string branch keeps an older stored grant readable. */
function hasScope(grant: { scope?: unknown }, scope: string): boolean {
  if (Array.isArray(grant.scope)) return grant.scope.includes(scope);
  if (typeof grant.scope === "string") return grant.scope.split(/\s+/).includes(scope);
  return false;
}

function vaultFor(env: Env, grant: { metadata?: unknown }) {
  const vaultId = (grant.metadata as { vaultId?: string } | undefined)?.vaultId;
  return vaultId ? env.GRANT_VAULT.get(env.GRANT_VAULT.idFromName(vaultId)) : null;
}

async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = (await request.json()) as unknown;
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function vaultError(code: string, origin: string | null): Response {
  if (code === "grant_revoked") return json({ error: "grant_revoked" }, 401, origin);
  if (code === "invalid_request" || code === "invalid_summary") return json({ error: code }, 400, origin);
  return json({ error: "storage_error" }, 500, origin);
}

export async function handleGrantsApi(request: Request, env: Env, deps: { fetch?: typeof fetch } = {}): Promise<Response> {
  const origin = request.headers.get("origin");
  if (origin && !ALLOWED_ORIGINS.includes(origin)) return json({ error: "origin_not_allowed" }, 403, null);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });

  const token = /^Bearer\s+(\S{10,4096})$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return json({ error: "unauthorized" }, 401, origin);
  let user: { id: string } | null;
  try {
    user = await getUser({ url: env.SUPABASE_URL, anonKey: env.SUPABASE_ANON_KEY }, token, deps.fetch ?? fetch);
  } catch {
    return json({ error: "auth_unavailable" }, 502, origin);
  }
  if (!user) return json({ error: "unauthorized" }, 401, origin);

  const url = new URL(request.url);
  const grants = (await env.OAUTH_PROVIDER.listUserGrants(user.id, { limit: 100 })).items;

  /* ---------------------------------------------------------- workout exchange */
  const workoutPath = /^\/api\/grants\/([A-Za-z0-9_-]{1,128})\/workout$/.exec(url.pathname);
  if (workoutPath) {
    const grant = grants.find((g) => g.id === workoutPath[1]);
    // Someone else's grant id looks exactly like one that does not exist.
    if (!grant) return json({ error: "not_found" }, 404, origin);
    const vault = vaultFor(env, grant);
    if (!vault) return json({ error: "not_found" }, 404, origin);

    if (request.method === "GET") {
      if (!hasScope(grant, "workout:write")) return json({ error: "insufficient_scope", required_scope: "workout:write" }, 403, origin);
      const r = await vault.getWorkoutPending();
      if (!r.ok) return vaultError(r.code, origin);
      return json({ pending: r.pending ? { request_id: r.pending.requestId, text: r.pending.text } : null }, 200, origin);
    }

    if (request.method === "PUT") {
      if (!hasScope(grant, "workout:read")) return json({ error: "insufficient_scope", required_scope: "workout:read" }, 403, origin);
      const body = await readJsonObject(request);
      if (!body || typeof body.summary !== "string") return json({ error: "invalid_summary" }, 400, origin);
      const summary = body.summary.trim();
      if (summary.length > WORKOUT_SUMMARY_MAX) return json({ error: "summary_too_long", max: WORKOUT_SUMMARY_MAX }, 400, origin);
      const r = await vault.setWorkoutSummary(summary === "" ? null : summary);
      if (!r.ok) return vaultError(r.code, origin);
      return noContent(origin);
    }

    if (request.method === "DELETE") {
      if (!hasScope(grant, "workout:write")) return json({ error: "insufficient_scope", required_scope: "workout:write" }, 403, origin);
      const body = await readJsonObject(request);
      if (!body || !isWorkoutRequestId(body.request_id)) return json({ error: "invalid_request_id" }, 400, origin);
      const r = await vault.discardWorkout(body.request_id);
      if (!r.ok) {
        if (r.code === "request_id_mismatch") return json({ error: "request_id_mismatch", pending_request_id: r.pending.requestId }, 409, origin);
        return vaultError(r.code, origin);
      }
      return noContent(origin);
    }

    return new Response(null, { status: 405, headers: { allow: "GET, PUT, DELETE, OPTIONS", ...cors(origin), "cache-control": "no-store" } });
  }

  if (request.method === "GET" && url.pathname === "/api/grants") {
    const out = await Promise.all(
      grants.map(async (g) => {
        const vaultId = (g.metadata as { vaultId?: string } | undefined)?.vaultId;
        const info = vaultId ? await env.GRANT_VAULT.get(env.GRANT_VAULT.idFromName(vaultId)).info().catch(() => null) : null;
        return {
          id: g.id,
          client_name: info?.clientName ?? (g.metadata as { clientName?: string } | undefined)?.clientName ?? "AI assistant",
          created_at: new Date(g.createdAt * 1000).toISOString(),
          last_used_at: info?.lastUsedAt ? new Date(info.lastUsedAt).toISOString() : null,
          scopes: g.scope,
        };
      }),
    );
    return json({ grants: out }, 200, origin);
  }

  const wanted = /^\/api\/grants\/([A-Za-z0-9_-]{1,128})$/.exec(url.pathname)?.[1] ?? url.searchParams.get("id");
  if (request.method === "DELETE" && wanted) {
    const grant = grants.find((g) => g.id === wanted);
    // Someone else's grant id looks exactly like one that does not exist.
    if (!grant) return json({ error: "not_found" }, 404, origin);
    await env.OAUTH_PROVIDER.revokeGrant(grant.id, user.id);
    const vaultId = (grant.metadata as { vaultId?: string } | undefined)?.vaultId;
    if (vaultId) await env.GRANT_VAULT.get(env.GRANT_VAULT.idFromName(vaultId)).destroy().catch(() => undefined);
    return new Response(null, { status: 204, headers: { ...cors(origin), "cache-control": "no-store" } });
  }
  return json({ error: "not_found" }, 404, origin);
}
