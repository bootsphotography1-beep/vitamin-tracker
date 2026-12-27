import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import type { MikeMcpAgent } from "./mcp-agent";
import type { GrantVault } from "./vault";

/** Everything the Worker is configured with. Secrets: SUPABASE_ANON_KEY (public key, but kept out of the repo), TOKEN_ENC_KEY. */
export interface Env {
  // bindings
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
  MCP_OBJECT: DurableObjectNamespace<MikeMcpAgent>;
  GRANT_VAULT: DurableObjectNamespace<GrantVault>;
  // vars
  ENVIRONMENT: string;
  SUPABASE_URL: string;
  PUBLIC_BASE_URL?: string;
  /** Sign-in options on the consent page, comma-separated from apple, google, email. Unset means all three.
   *  Turn one on only once Supabase can serve it: Apple needs web Sign in with Apple (a Services ID and secret);
   *  email needs custom SMTP and a code ({{ .Token }}) in the magic-link template. */
  SIGNIN_METHODS?: string;
  /** The domain-verification token OpenAI's plugin portal shows when this server is submitted. Served as it is at
   *  /.well-known/openai-apps-challenge; unset, that address is a 404. Not a secret. */
  OPENAI_APPS_CHALLENGE?: string;
  // secrets
  SUPABASE_ANON_KEY: string;
  /** 32 random bytes, base64. Encrypts the stored Supabase refresh tokens (AES-GCM). */
  TOKEN_ENC_KEY: string;
  // dev only (ignored unless ENVIRONMENT === "dev" and the request host is localhost)
  DEV_FAKE_USER_ID?: string;
  DEV_FAKE_USER_EMAIL?: string;
}

export type Scope = "diary:read" | "diary:write" | "profile:read" | "workout:read" | "workout:write" | "workout:live";
export const ALL_SCOPES: readonly Scope[] = ["diary:read", "diary:write", "profile:read", "workout:read", "workout:write", "workout:live"];
/** What a connection gets when its client does not ask for any scope: the diary only, never the body profile or workouts. */
export const DEFAULT_SCOPES: readonly Scope[] = ["diary:read", "diary:write"];

/** What the OAuth grant carries to every MCP request (encrypted by the provider). */
export interface GrantProps extends Record<string, unknown> {
  userId: string;
  email: string;
  clientName: string;
  scopes: Scope[];
  /** Random id naming this grant's Durable Object vault (refresh token, rate limit). */
  vaultId: string;
  /** The OAuth grant id; filled in by tokenExchangeCallback on the first code exchange. */
  grantId?: string;
}

/** The dev-only fake sign-in. Impossible in production: needs ENVIRONMENT "dev", a user id, AND a localhost request. */
export function devFakeUser(env: Env, requestUrl?: string): { id: string; email: string } | null {
  if (env.ENVIRONMENT !== "dev" || !env.DEV_FAKE_USER_ID) return null;
  if (requestUrl) {
    const host = new URL(requestUrl).hostname;
    if (host !== "localhost" && host !== "127.0.0.1" && host !== "[::1]") return null;
  }
  return { id: env.DEV_FAKE_USER_ID, email: env.DEV_FAKE_USER_EMAIL ?? "dev@example.test" };
}
