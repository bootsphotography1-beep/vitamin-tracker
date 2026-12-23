/**
 * Mike Agent Connector: an MCP server (Streamable HTTP at /mcp) behind OAuth 2.1 + PKCE with dynamic client
 * registration, so a person's own AI agent can log food into their Mike diary. The OAuth provider owns /authorize-parsing,
 * /token, /register and the /.well-known metadata; everything else is `defaultHandler` below.
 */
import OAuthProvider, { type TokenExchangeCallbackOptions } from "@cloudflare/workers-oauth-provider";
import { ALL_SCOPES, type Env, type GrantProps } from "./env";
import { MikeMcpAgent } from "./mcp-agent";
import { baseUrl, handleAuthorizeGet, handleAuthorizePost, handleCallback, handleProviderStart } from "./oauth/authorize";
import { handleGrantsApi } from "./oauth/grants-api";
import { pageResponse } from "./oauth/page";
import { renderErrorPage } from "./ui";
import { GrantVault } from "./vault";

export { MikeMcpAgent, GrantVault };

async function tokenExchangeCallback(options: TokenExchangeCallbackOptions<Env>) {
  // First code exchange: the grant now has an id. Bind it to the vault and put it in the props, so tool calls can stamp
  // `agent:<grantId>:…` on entries and refuse to touch anything created through another grant.
  if (options.grantType === "authorization_code") {
    const props = options.props as GrantProps;
    await options.env.GRANT_VAULT.get(options.env.GRANT_VAULT.idFromName(props.vaultId)).bindGrant(options.grantId);
    return { newProps: { ...props, grantId: options.grantId } satisfies GrantProps };
  }
}

/**
 * Access tokens last one day, not the library's one hour. Each refresh writes two KV keys (the grant and the new token), and the
 * Free plan allows 1,000 KV writes a day for the whole account. At one hour, an agent in use through the day refreshes about
 * hourly, so a few dozen daily users would use up the writes; at one day, a user refreshes about once a day (about 2 writes).
 * The trade-off: a token that is not revoked stays usable for up to a day. Revoking in the app deletes its token keys and marks
 * the vault revoked, and the vault refuses the grant's calls, so the next call after revoking is refused.
 */
const ACCESS_TOKEN_TTL_SECONDS = 60 * 60 * 24;

const defaultHandler = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path === "/authorize" && request.method === "GET") return await handleAuthorizeGet(request, env);
      // /callback takes the POST too: after a provider sign-in the approve page is served from there, and a copy of it rendered
      // before its form named /authorize posts back to its own address. The handler checks the cookie and CSRF token either way.
      if ((path === "/authorize" || path === "/callback" || path.startsWith("/authorize/email/")) && request.method === "POST") return await handleAuthorizePost(request, env);
      const provider = /^\/authorize\/provider\/([a-z]+)$/.exec(path);
      if (provider && request.method === "GET") return await handleProviderStart(request, env, provider[1]);
      if (path === "/callback" && request.method === "GET") return await handleCallback(request, env);
      if (path === "/api/grants" || path.startsWith("/api/grants/")) return await handleGrantsApi(request, env);
      if (path === "/.well-known/openai-apps-challenge" && env.OPENAI_APPS_CHALLENGE) {
        return new Response(env.OPENAI_APPS_CHALLENGE, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
      }
      if (path === "/health") {
        return Response.json({ name: "Mike Agent Connector", mcp: `${baseUrl(env, request)}/mcp`, status: "ok" });
      }
    } catch (error) {
      console.error("mike-mcp request error", error instanceof Error ? error.name : "unknown");
      return failure(request, 500, "Something went wrong.", { message: "Mike could not finish that. Go back to your AI app and try connecting again." });
    }
    if (path === "/sse") return new Response(`Connect to ${baseUrl(env, request)}/mcp instead.`, { status: 410 });
    return failure(request, 404, "Not found", { title: "Page not found", message: "There is nothing at this address. The setup steps show the link to give your AI app." });
  },
};

/** A Mike page for a person in a browser; short plain text for every other caller. */
function failure(request: Request, status: number, text: string, page: { title?: string; message: string }): Response {
  if ((request.headers.get("accept") ?? "").includes("text/html")) return pageResponse(renderErrorPage(page), status);
  return new Response(text, { status });
}

/** resourceMetadata.resource and the issuer are absolute URLs, so the provider is built per public origin (cached). */
const providers = new Map<string, OAuthProvider<Env>>();
function providerFor(base: string): OAuthProvider<Env> {
  let p = providers.get(base);
  if (!p) {
    p = new OAuthProvider<Env>({
      apiHandlers: { "/mcp": MikeMcpAgent.serve("/mcp") },
      defaultHandler,
      authorizeEndpoint: `${base}/authorize`,
      tokenEndpoint: `${base}/token`,
      clientRegistrationEndpoint: `${base}/register`,
      scopesSupported: [...ALL_SCOPES],
      // The exact URL people give their client. The MCP spec has clients ask for a token for that URL, and RFC 9728 has them check
      // that the metadata names it; with the bare origin here, a client that does either is refused.
      resourceMetadata: { resource: `${base}/mcp`, authorization_servers: [base], resource_name: "Mike food diary" },
      accessTokenTTL: ACCESS_TOKEN_TTL_SECONDS,
      refreshTokenIdleTTL: 60 * 60 * 24 * 90,
      tokenExchangeCallback,
    });
    providers.set(base, p);
  }
  return p;
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    // The SDK would hold a standing SSE stream open on GET /mcp: a connection that lasts for hours and keeps its Durable Object
    // awake. Clients only need POST (and DELETE, to end a session), so an authorised GET gets 405 with the Allow header, which the
    // MCP spec allows. An unauthenticated GET still goes to the provider, so the 401 discovery challenge is unchanged.
    if (request.method === "GET" && url.pathname === "/mcp" && request.headers.has("authorization")) {
      const origin = request.headers.get("origin"); // this answer skips the provider, which adds CORS to all of its own
      const cors: Record<string, string> = origin ? { "access-control-allow-origin": origin, vary: "Origin" } : {};
      return Promise.resolve(new Response("Method Not Allowed", { status: 405, headers: { allow: "POST, DELETE", ...cors } }));
    }
    // The provider serves this metadata only at the address that ends in the resource's path. The MCP spec also lets clients look at
    // the root, and some look nowhere else.
    if (url.pathname === "/.well-known/oauth-protected-resource") {
      url.pathname += "/mcp";
      request = new Request(url, request);
    }
    return providerFor(baseUrl(env, request)).fetch(request, env, ctx);
  },
};
