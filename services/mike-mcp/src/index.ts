/**
 * Mike Agent Connector: an MCP server (Streamable HTTP at /mcp, legacy SSE at /sse) behind OAuth 2.1 + PKCE with dynamic client
 * registration, so a person's own AI agent can log food into their Mike diary. The OAuth provider owns /authorize-parsing,
 * /token, /register and the /.well-known metadata; everything else is `defaultHandler` below.
 */
import OAuthProvider, { type TokenExchangeCallbackOptions } from "@cloudflare/workers-oauth-provider";
import type { Env, GrantProps } from "./env";
import { MikeMcpAgent } from "./mcp-agent";
import { baseUrl, handleAuthorizeGet, handleAuthorizePost, handleCallback, handleProviderStart } from "./oauth/authorize";
import { handleGrantsApi } from "./oauth/grants-api";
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

const defaultHandler = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path === "/authorize" && request.method === "GET") return await handleAuthorizeGet(request, env);
      if ((path === "/authorize" || path.startsWith("/authorize/email/")) && request.method === "POST") return await handleAuthorizePost(request, env);
      const provider = /^\/authorize\/provider\/([a-z]+)$/.exec(path);
      if (provider && request.method === "GET") return await handleProviderStart(request, env, provider[1]);
      if (path === "/callback" && request.method === "GET") return await handleCallback(request, env);
      if (path === "/api/grants" || path.startsWith("/api/grants/")) return await handleGrantsApi(request, env);
      if (path === "/" || path === "/health") {
        return Response.json({ name: "Mike Agent Connector", mcp: `${baseUrl(env, request)}/mcp`, status: "ok" });
      }
    } catch (error) {
      console.error("mike-mcp request error", error instanceof Error ? error.name : "unknown");
      return new Response("Something went wrong.", { status: 500 });
    }
    return new Response("Not found", { status: 404 });
  },
};

/** resourceMetadata.resource and the issuer are absolute URLs, so the provider is built per public origin (cached). */
const providers = new Map<string, OAuthProvider<Env>>();
function providerFor(base: string): OAuthProvider<Env> {
  let p = providers.get(base);
  if (!p) {
    p = new OAuthProvider<Env>({
      apiHandlers: {
        "/mcp": MikeMcpAgent.serve("/mcp"),
        "/sse": MikeMcpAgent.serveSSE("/sse"),
      },
      defaultHandler,
      authorizeEndpoint: `${base}/authorize`,
      tokenEndpoint: `${base}/token`,
      clientRegistrationEndpoint: `${base}/register`,
      scopesSupported: ["diary:read", "diary:write"],
      resourceMetadata: { resource: `${base}/mcp`, authorization_servers: [base], resource_name: "Mike food diary" },
      accessTokenTTL: 3600,
      refreshTokenIdleTTL: 60 * 60 * 24 * 90,
      tokenExchangeCallback,
    });
    providers.set(base, p);
  }
  return p;
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return providerFor(baseUrl(env, request)).fetch(request, env, ctx);
  },
};
