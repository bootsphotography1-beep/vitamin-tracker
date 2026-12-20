/**
 * /authorize, /callback and the sign-in steps behind them.
 *
 * Flow: the MCP client sends the person to /authorize (OAuth 2.1 + PKCE, parsed by the provider). We show the consent page,
 * the person signs in with Mike's existing Supabase Auth (Apple/Google through Supabase's PKCE redirect, or an email code),
 * approves diary:read / diary:write, and we complete the grant. The Supabase session is encrypted into a per-grant vault.
 *
 * Browser binding: a short-lived HttpOnly SameSite=Lax cookie names the pending authorization; every POST must carry it AND the
 * matching CSRF token, so a forged cross-site form can neither sign anyone in nor approve a grant.
 */
import type { AuthRequest } from "@cloudflare/workers-oauth-provider";
import { ALL_SCOPES, DEFAULT_SCOPES, devFakeUser, type Env, type GrantProps, type Scope } from "../env";
import { decryptString, encryptString, randomToken, safeEqual, sha256Base64Url } from "../util/crypto";
import { exchangePkceCode, providerAuthorizeUrl, sendEmailOtp, SupabaseAuthError, verifyEmailOtp, type SupabaseConfig, type SupabaseSession } from "../supabase/auth";
import { renderConsentPage, renderDonePage, renderErrorPage } from "../ui";

const PENDING_TTL_SECONDS = 600;
const COOKIE = "mike_pending";
const MAX_CODE_ATTEMPTS = 8;
const MAX_EMAIL_SENDS = 5;

interface Pending {
  authRequest: AuthRequest;
  clientName: string;
  scopes: Scope[];
  csrf: string;
  pkceVerifier?: string;
  /** AES-GCM encrypted JSON of the SupabaseSession (never stored in the clear). */
  session?: string;
  codeAttempts: number;
  emailSends: number;
}

type Step = "choose" | "code" | "approve";

const pendingKey = (id: string) => `mike:pending:${id}`;

export interface AuthorizeDeps {
  fetch: typeof fetch;
  now: () => number;
}
const defaultDeps: AuthorizeDeps = { fetch: (...a) => fetch(...a), now: () => Math.floor(Date.now() / 1000) };

function cfg(env: Env): SupabaseConfig {
  return { url: env.SUPABASE_URL, anonKey: env.SUPABASE_ANON_KEY };
}

function html(body: string, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-frame-options": "DENY",
      "content-security-policy": "frame-ancestors 'none'",
      ...extra,
    },
  });
}

function cookie(value: string, request: Request, maxAge = PENDING_TTL_SECONDS): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
}

function readCookie(request: Request): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return v.join("=") || null;
  }
  return null;
}

async function loadPending(env: Env, id: string | null): Promise<Pending | null> {
  if (!id || !/^[A-Za-z0-9_-]{16,64}$/.test(id)) return null;
  return (await env.OAUTH_KV.get<Pending>(pendingKey(id), "json")) ?? null;
}
async function savePending(env: Env, id: string, p: Pending): Promise<void> {
  await env.OAUTH_KV.put(pendingKey(id), JSON.stringify(p), { expirationTtl: PENDING_TTL_SECONDS });
}

function pageFor(env: Env, request: Request, id: string, p: Pending, step: Step, extra: { email?: string; userEmail?: string; error?: string } = {}): Response {
  const base = baseUrl(env, request);
  const body = renderConsentPage({
    clientName: p.clientName,
    scopes: p.scopes,
    csrf: p.csrf,
    state: id,
    providers: { apple: `${base}/authorize/provider/apple`, google: `${base}/authorize/provider/google` },
    methods: [...signinMethods(env)],
    emailStartAction: `${base}/authorize/email/start`,
    emailVerifyAction: `${base}/authorize/email/verify`,
    step,
    ...extra,
  });
  return html(body, extra.error ? 400 : 200, { "set-cookie": cookie(id, request) });
}

export type SigninMethod = "apple" | "google" | "email";

/** The sign-in options this deployment offers (SIGNIN_METHODS). Unset or empty after parsing means all three. */
export function signinMethods(env: Pick<Env, "SIGNIN_METHODS">): Set<SigninMethod> {
  const all: SigninMethod[] = ["apple", "google", "email"];
  const wanted = (env.SIGNIN_METHODS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter((s): s is SigninMethod => (all as string[]).includes(s));
  return new Set(wanted.length ? wanted : all);
}

const METHOD_OFF = "That sign-in option isn't available yet. Go back and choose another.";

function errorPage(message: string, status = 400): Response {
  return html(renderErrorPage({ message }), status);
}

export function baseUrl(env: Env, request: Request): string {
  return (env.PUBLIC_BASE_URL ?? new URL(request.url).origin).replace(/\/+$/, "");
}

/**
 * The scopes a connection may be granted. Workout scopes are opt-in: a client that omits `scope` gets the diary only,
 * never the workout exchange. Old grants keep the scopes they were issued with; nothing here widens them.
 */
export function cleanScopes(requested: string[] | undefined): Scope[] {
  const wanted = (requested ?? []).filter((s): s is Scope => (ALL_SCOPES as readonly string[]).includes(s));
  return requested?.length ? [...new Set(wanted)] : [...DEFAULT_SCOPES];
}

async function sealSession(env: Env, pendingId: string, s: SupabaseSession): Promise<string> {
  return encryptString(env.TOKEN_ENC_KEY, JSON.stringify(s), `pending:${pendingId}`);
}
async function openSession(env: Env, pendingId: string, sealed: string): Promise<SupabaseSession> {
  return JSON.parse(await decryptString(env.TOKEN_ENC_KEY, sealed, `pending:${pendingId}`)) as SupabaseSession;
}

/* ------------------------------------------------------------------ GET /authorize */
export async function handleAuthorizeGet(request: Request, env: Env): Promise<Response> {
  let authRequest: AuthRequest;
  let clientName: string;
  try {
    authRequest = await env.OAUTH_PROVIDER.parseAuthRequest(request);
    const client = await env.OAUTH_PROVIDER.lookupClient(authRequest.clientId);
    if (!client) return errorPage("This app is not registered with Mike. Ask it to reconnect.");
    clientName = (client.clientName ?? authRequest.clientId).toString().slice(0, 80);
  } catch {
    return errorPage("This connection request is not valid. Go back to your AI app and try connecting again.");
  }
  const id = randomToken(24);
  const pending: Pending = { authRequest, clientName, scopes: cleanScopes(authRequest.scope), csrf: randomToken(24), codeAttempts: 0, emailSends: 0 };

  if (!pending.scopes.length) return errorPage("This app requested unsupported permissions. Check the connection settings and try again.");
  const fake = devFakeUser(env, request.url);
  if (fake) {
    const expiresAt = Math.floor(Date.now() / 1000) + 3600;
    pending.session = await sealSession(env, id, { accessToken: "dev-fake-access-token", refreshToken: "dev-fake-refresh-token", expiresAt, userId: fake.id, email: fake.email });
    await savePending(env, id, pending);
    return pageFor(env, request, id, pending, "approve", { userEmail: fake.email });
  }
  await savePending(env, id, pending);
  return pageFor(env, request, id, pending, "choose");
}

/* ------------------------------------------------------------------ GET /authorize/provider/:name */
export async function handleProviderStart(request: Request, env: Env, provider: string): Promise<Response> {
  if (provider !== "apple" && provider !== "google") return errorPage("Unknown sign-in method.", 404);
  if (!signinMethods(env).has(provider)) return errorPage(METHOD_OFF, 404);
  const id = readCookie(request);
  const pending = await loadPending(env, id);
  if (!id || !pending) return errorPage("This sign-in expired. Go back to your AI app and try connecting again.");
  const verifier = randomToken(48);
  pending.pkceVerifier = verifier;
  await savePending(env, id, pending);
  const challenge = await sha256Base64Url(verifier);
  return Response.redirect(providerAuthorizeUrl(cfg(env), provider, `${baseUrl(env, request)}/callback`, challenge), 302);
}

/* ------------------------------------------------------------------ GET /callback */
export async function handleCallback(request: Request, env: Env, deps: AuthorizeDeps = defaultDeps): Promise<Response> {
  const url = new URL(request.url);
  const id = readCookie(request);
  const pending = await loadPending(env, id);
  if (!id || !pending) return errorPage("This sign-in expired. Go back to your AI app and try connecting again.");
  const code = url.searchParams.get("code");
  if (url.searchParams.get("error") || !code || !pending.pkceVerifier) {
    return pageFor(env, request, id, pending, "choose", { error: "Sign-in was cancelled or did not finish. Please try again." });
  }
  try {
    const session = await exchangePkceCode(cfg(env), code, pending.pkceVerifier, deps.fetch, deps.now());
    pending.session = await sealSession(env, id, session);
    pending.pkceVerifier = undefined; // single use
    await savePending(env, id, pending);
    return pageFor(env, request, id, pending, "approve", { userEmail: session.email });
  } catch {
    return pageFor(env, request, id, pending, "choose", { error: "Sign-in did not work. Please try again." });
  }
}

/* ------------------------------------------------------------------ POST /authorize[/email/start|/email/verify] */
export async function handleAuthorizePost(request: Request, env: Env, deps: AuthorizeDeps = defaultDeps): Promise<Response> {
  const form = await request.formData().catch(() => null);
  if (!form) return errorPage("Bad request.");
  const field = (name: string) => {
    const v = form.get(name);
    return typeof v === "string" ? v : "";
  };
  const id = readCookie(request);
  const pending = await loadPending(env, id);
  if (!id || !pending || !safeEqual(field("state"), id) || !safeEqual(field("csrf"), pending.csrf)) {
    return errorPage("This page expired or did not come from Mike. Go back to your AI app and try connecting again.", 403);
  }

  /* approve / deny */
  const decision = field("decision");
  if (decision) {
    if (decision === "deny") {
      await env.OAUTH_KV.delete(pendingKey(id));
      const u = new URL(pending.authRequest.redirectUri);
      u.searchParams.set("error", "access_denied");
      if (pending.authRequest.state) u.searchParams.set("state", pending.authRequest.state);
      if (pending.authRequest.issuer) u.searchParams.set("iss", pending.authRequest.issuer);
      return Response.redirect(u.toString(), 302);
    }
    if (decision !== "approve") return errorPage("Bad request.");
    if (!pending.session) return pageFor(env, request, id, pending, "choose", { error: "Please sign in first." });
    const session = await openSession(env, id, pending.session);
    const picked = form.getAll("scope").filter((v): v is string => typeof v === "string");
    const granted = pending.scopes.filter(s => s.startsWith("diary:") || picked.includes(s));
    if (!granted.length) return pageFor(env, request, id, pending, "approve", { userEmail: session.email, error: "Choose at least one permission." });

    // one-time use: nothing can replay this approval
    await env.OAUTH_KV.delete(pendingKey(id));
    const vaultId = randomToken(24);
    const fake = devFakeUser(env, request.url) !== null && session.refreshToken === "dev-fake-refresh-token";
    await env.GRANT_VAULT.get(env.GRANT_VAULT.idFromName(vaultId)).init({
      vaultId,
      refreshToken: session.refreshToken,
      accessToken: session.accessToken,
      expiresAt: session.expiresAt,
      userId: session.userId,
      clientName: pending.clientName,
      createdAt: Date.now(),
      fake,
    });
    const props: GrantProps = { userId: session.userId, email: session.email, clientName: pending.clientName, scopes: granted, vaultId };

    // Reconnecting replaces the client's older grants (provider default): retire their vaults too.
    const previous = (await env.OAUTH_PROVIDER.listUserGrants(session.userId)).items.filter((g) => g.clientId === pending.authRequest.clientId);

    const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
      request: pending.authRequest,
      userId: session.userId,
      scope: granted,
      metadata: { app: "mike", clientName: pending.clientName, vaultId },
      props,
    });
    for (const g of previous) {
      const old = (g.metadata as { vaultId?: string } | undefined)?.vaultId;
      if (old) await env.GRANT_VAULT.get(env.GRANT_VAULT.idFromName(old)).destroy().catch(() => undefined);
    }
    return Response.redirect(redirectTo, 302);
  }

  /* email: send code */
  const path = new URL(request.url).pathname;
  if ((form.has("code") || form.has("email")) && !signinMethods(env).has("email")) return errorPage(METHOD_OFF, 404);
  if (!form.has("code") && form.has("email") && !path.endsWith("/verify")) {
    const email = field("email").trim().toLowerCase();
    if (!/^[^\s@]{1,64}@[^\s@]{1,255}$/.test(email) || email.length > 320) return pageFor(env, request, id, pending, "choose", { error: "Enter a valid email address." });
    if (pending.emailSends >= MAX_EMAIL_SENDS) return pageFor(env, request, id, pending, "choose", { error: "Too many codes requested. Go back to your AI app and start again." });
    pending.emailSends += 1;
    await savePending(env, id, pending);
    try {
      await sendEmailOtp(cfg(env), email, deps.fetch);
    } catch (error) {
      // Same answer whether or not the address has an account (no account enumeration); only a throttle is said out loud.
      if (error instanceof SupabaseAuthError && error.status === 429) return pageFor(env, request, id, pending, "choose", { email, error: "Please wait a minute before asking for another code." });
    }
    return pageFor(env, request, id, pending, "code", { email });
  }

  /* email: verify code */
  if (form.has("code")) {
    const email = field("email").trim().toLowerCase();
    const code = field("code").replace(/\s+/g, "");
    if (pending.codeAttempts >= MAX_CODE_ATTEMPTS) return pageFor(env, request, id, pending, "choose", { error: "Too many attempts. Go back to your AI app and start again." });
    pending.codeAttempts += 1;
    await savePending(env, id, pending);
    if (!/^\d{4,10}$/.test(code)) return pageFor(env, request, id, pending, "code", { email, error: "Enter the numeric code from the email." });
    try {
      const session = await verifyEmailOtp(cfg(env), email, code, deps.fetch, deps.now());
      pending.session = await sealSession(env, id, session);
      pending.codeAttempts = 0;
      await savePending(env, id, pending);
      return pageFor(env, request, id, pending, "approve", { userEmail: session.email });
    } catch {
      return pageFor(env, request, id, pending, "code", { email, error: "That code did not work or has expired." });
    }
  }
  return errorPage("Bad request.");
}

export { renderDonePage };
