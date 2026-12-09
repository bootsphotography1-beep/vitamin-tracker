/**
 * /api/grants: the iPhone app's "Connected agents" list.
 *
 * Auth is the app's own Supabase JWT, verified by asking Supabase (`/auth/v1/user`), never by trusting the token's claims here.
 * A person can only ever see and revoke THEIR OWN grants. CORS is limited to the app's WebView origins.
 */
import type { Env } from "../env";
import { getUser } from "../supabase/auth";

export const ALLOWED_ORIGINS: readonly string[] = ["capacitor://localhost", "https://localhost", "http://localhost:5173"];

function cors(origin: string | null): Record<string, string> {
  if (!origin || !ALLOWED_ORIGINS.includes(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, DELETE, OPTIONS",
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
