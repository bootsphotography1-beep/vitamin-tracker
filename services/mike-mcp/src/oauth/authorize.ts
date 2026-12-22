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
import { pageResponse } from "./page";

const PENDING_TTL_SECONDS = 600;
/** In-flight exchange claims live on their own key with a short TTL (KV's minimum), so the
 *  pending record itself is written at most once per callback (KV: one write per key per second). */
const CLAIM_TTL_SECONDS = 60;
const COOKIE = "mike_pending";
/** Names the last authorization this browser approved, so going back to it says "connected" instead of "expired". */
const DONE_COOKIE = "mike_connected";
const MAX_CODE_ATTEMPTS = 8;
const MAX_EMAIL_SENDS = 5;

interface Pending {
  authRequest: AuthRequest;
  clientName: string;
  scopes: Scope[];
  csrf: string;
  pkceVerifier?: string;
  /** Re-rolled on every sign-in method switch, so a late /callback can tell its own attempt
   *  apart from a newer one before writing anything back. */
  attempt?: string;
  /** AES-GCM encrypted JSON of the SupabaseSession (never stored in the clear). */
  session?: string;
  codeAttempts: number;
  emailSends: number;
}

type Step = "choose" | "code" | "approve";

const pendingKey = (id: string) => `mike:pending:${id}`;
/** One short-lived claim per sign-in attempt marks an exchange as in flight for that attempt. */
const claimKey = (id: string, attempt: string) => `mike:claim:${id}:${attempt}`;

export interface AuthorizeDeps {
  fetch: typeof fetch;
  now: () => number;
}
const defaultDeps: AuthorizeDeps = { fetch: (...a) => fetch(...a), now: () => Math.floor(Date.now() / 1000) };

function cfg(env: Env): SupabaseConfig {
  return { url: env.SUPABASE_URL, anonKey: env.SUPABASE_ANON_KEY };
}

function cookie(value: string, request: Request, name = COOKIE): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${name}=${value}; Path=/; Max-Age=${PENDING_TTL_SECONDS}; HttpOnly; SameSite=Lax${secure}`;
}

function readCookie(request: Request, name = COOKIE): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=") || null;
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
    returnTo: returnHost(p.authRequest.redirectUri),
    approveAction: `${base}/authorize`,
    emailStartAction: `${base}/authorize/email/start`,
    emailVerifyAction: `${base}/authorize/email/verify`,
    step,
    ...extra,
  });
  return pageResponse(body, extra.error ? 400 : 200, { "set-cookie": cookie(id, request) });
}

/** Where Allow and Cancel send the person, in words. The app picks its own name, so this is the part of the page it cannot choose. */
function returnHost(redirectUri: string): string {
  const { hostname, host } = new URL(redirectUri);
  return /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(hostname) ? "an app on this device" : host;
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
  return pageResponse(renderErrorPage({ message }), status);
}

export function baseUrl(env: Env, request: Request): string {
  return (env.PUBLIC_BASE_URL ?? new URL(request.url).origin).replace(/\/+$/, "");
}

/**
 * The scopes a connection may be granted. The profile and workout scopes are opt-in: a client that omits `scope` gets the diary only,
 * never the body profile or workouts. Old grants keep the scopes they were issued with; nothing here widens them.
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
  const pending: Pending = { authRequest, clientName, scopes: cleanScopes(authRequest.scope), csrf: randomToken(24), attempt: randomToken(16), codeAttempts: 0, emailSends: 0 };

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
  pending.attempt = randomToken(16); // a new attempt: a late /callback from the previous one must not write over this
  pending.session = undefined; // switching methods: a previously sealed session must not survive into the new flow
  await savePending(env, id, pending);
  const challenge = await sha256Base64Url(verifier);
  return Response.redirect(providerAuthorizeUrl(cfg(env), provider, `${baseUrl(env, request)}/callback`, challenge), 302);
}

/* ------------------------------------------------------------------ GET /callback */
const EXPIRED_COPY = "This sign-in expired. Go back to your AI app and try connecting again.";
const CANCELLED_COPY = "Sign-in was cancelled or did not finish. Please try again.";
const FAILED_COPY = "Sign-in did not work. Please try again.";

/**
 * Render the page that matches the record's current state. Used when a late callback must not write:
 * the person sees where their sign-in actually stands, not a stale snapshot.
 */
async function pageForCurrent(env: Env, request: Request, id: string, p: Pending): Promise<Response> {
  if (p.session) {
    try {
      const session = await openSession(env, id, p.session);
      return pageFor(env, request, id, p, "approve", { userEmail: session.email });
    } catch {
      // the sealed session no longer opens: fall back to the choose step
    }
  }
  return pageFor(env, request, id, p, "choose");
}

export async function handleCallback(request: Request, env: Env, deps: AuthorizeDeps = defaultDeps): Promise<Response> {
  const url = new URL(request.url);
  // Repeated parameters are ambiguous (which code did the provider mean?); reject them and touch
  // nothing, so a forged link can neither consume a verifier nor overwrite state.
  const codes = url.searchParams.getAll("code");
  const errors = url.searchParams.getAll("error");
  if (codes.length > 1 || errors.length > 1) return errorPage("Bad request.");
  const id = readCookie(request);
  const pending = await loadPending(env, id);
  // Back from the AI app after Allow: the page is never cached, so the browser asks for it again.
  if (id && !pending && readCookie(request, DONE_COOKIE) === id) return pageResponse(renderDonePage());
  if (!id || !pending) return errorPage(EXPIRED_COPY);
  const code = codes[0] ?? null;
  const verifier = pending.pkceVerifier;
  const attempt = pending.attempt;

  // No verifier: this callback was already consumed (a replay) or never started one. Render the safe
  // copy and write nothing back — a replay must not spend KV writes or mutate the record.
  if (!verifier) return pageFor(env, request, id, pending, "choose", { error: CANCELLED_COPY });

  // In-flight replay detection: a claim on this attempt's own short-lived key means an exchange is
  // already running for it. A second callback for the same attempt neither starts a second exchange
  // nor writes the pending record. Records created before the attempt field existed claim by a hash
  // of the verifier: the raw verifier must never appear in a KV key, where list() would expose it.
  const claimId = attempt ?? (await sha256Base64Url(verifier));
  if (await env.OAUTH_KV.get(claimKey(id, claimId))) {
    return pageFor(env, request, id, pending, "choose", { error: CANCELLED_COPY });
  }

  if (errors.length || !code) {
    // Cancelled or incomplete: consume the verifier, but only while this attempt still owns the record.
    const current = await loadPending(env, id);
    if (!current) return errorPage(EXPIRED_COPY);
    if (current.attempt === attempt && current.pkceVerifier === verifier) {
      current.pkceVerifier = undefined;
      await savePending(env, id, current);
      return pageFor(env, request, id, current, "choose", { error: CANCELLED_COPY });
    }
    return pageForCurrent(env, request, id, current);
  }

  // Re-read before claiming: a method switch or a deny may have replaced or deleted the record
  // since the first read.
  const claimed = await loadPending(env, id);
  if (!claimed) return errorPage(EXPIRED_COPY);
  if (claimed.attempt !== attempt || claimed.pkceVerifier !== verifier) return pageForCurrent(env, request, id, claimed);

  // Claim this attempt BEFORE the exchange, on its own short-lived key rather than on the pending
  // record: a replay arriving while the exchange is in flight finds the claim and turns away, and
  // the pending key sees at most one write per callback (Workers KV allows one write per key per
  // second). KV is eventually consistent and offers no compare-and-swap, so each guard re-reads
  // first: this narrows the race window, it does not close it, and nothing here claims atomicity.
  await env.OAUTH_KV.put(claimKey(id, claimId), "1", { expirationTtl: CLAIM_TTL_SECONDS });

  try {
    const session = await exchangePkceCode(cfg(env), code, verifier, deps.fetch, deps.now());
    const sealed = await sealSession(env, id, session);
    // Re-read before the single pending write: a method switch, a deny or an approval may have
    // replaced or deleted the record while the exchange was in flight, and another sign-in may
    // have sealed a session under this same attempt (an email verify reads the attempt when it
    // arrives, not when its page was rendered). A late callback overwrites none of those — the
    // current state wins and this callback only re-renders it.
    const current = await loadPending(env, id);
    if (!current) return errorPage(EXPIRED_COPY);
    if (current.attempt !== attempt || current.pkceVerifier !== verifier || current.session) return pageForCurrent(env, request, id, current);
    current.session = sealed;
    current.pkceVerifier = undefined;
    await savePending(env, id, current);
    return pageFor(env, request, id, current, "approve", { userEmail: session.email });
  } catch {
    // The exchange failed: consume the verifier so a replay cannot re-exchange, but only while
    // this attempt still owns the record, still holds this verifier and has no session sealed —
    // one pending write, same as the success path. If a newer attempt took the record, the
    // verifier changed, or another sign-in sealed a session meanwhile, re-render that state
    // instead of writing.
    const current = await loadPending(env, id);
    if (!current) return errorPage(EXPIRED_COPY);
    if (current.attempt !== attempt || current.pkceVerifier !== verifier || current.session) return pageForCurrent(env, request, id, current);
    current.pkceVerifier = undefined;
    await savePending(env, id, current);
    return pageFor(env, request, id, current, "choose", { error: FAILED_COPY });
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
  if (!pending && field("state") && readCookie(request, DONE_COOKIE) === field("state")) return pageResponse(renderDonePage());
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
    return new Response(null, { status: 302, headers: { location: redirectTo, "cache-control": "no-store", "set-cookie": cookie(id, request, DONE_COOKIE) } });
  }

  /* email: send code */
  const path = new URL(request.url).pathname;
  if ((form.has("code") || form.has("email")) && !signinMethods(env).has("email")) return errorPage(METHOD_OFF, 404);
  if (!form.has("code") && form.has("email") && !path.endsWith("/verify")) {
    const email = field("email").trim().toLowerCase();
    if (!/^[^\s@]{1,64}@[^\s@]{1,255}$/.test(email) || email.length > 320) return pageFor(env, request, id, pending, "choose", { error: "Enter a valid email address." });
    if (pending.emailSends >= MAX_EMAIL_SENDS) return pageFor(env, request, id, pending, "choose", { error: "Too many codes requested. Go back to your AI app and start again." });
    pending.emailSends += 1;
    pending.session = undefined; // switching methods: drop any previously sealed session
    pending.pkceVerifier = undefined; // and any in-flight provider verifier
    pending.attempt = randomToken(16); // and mark a new attempt, so a late provider /callback cannot write over this flow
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
    const attempt = pending.attempt;
    // Re-read first so a method switch that landed since the page was rendered is not overwritten
    // by a stale snapshot. The attempt count is persisted with the outcome write below, never
    // before it: a verification puts the pending key at most once (Workers KV allows one write
    // per key per second, so a count-then-seal pair on a fast success would be rate-limited).
    const counted = await loadPending(env, id);
    if (!counted) return errorPage(EXPIRED_COPY);
    if (counted.attempt !== attempt) return pageForCurrent(env, request, id, counted);
    if (!/^\d{4,10}$/.test(code)) {
      counted.codeAttempts += 1;
      await savePending(env, id, counted);
      return pageFor(env, request, id, counted, "code", { email, error: "Enter the numeric code from the email." });
    }
    try {
      const session = await verifyEmailOtp(cfg(env), email, code, deps.fetch, deps.now());
      const sealed = await sealSession(env, id, session);
      // Re-read before the single write: while the verify was in flight a newer attempt may have
      // started, the record may have been denied or approved (deleted), or another sign-in may
      // already have sealed a session. A late verify overwrites none of those — the current state
      // wins and this response only re-renders it.
      const current = await loadPending(env, id);
      if (!current) return errorPage(EXPIRED_COPY);
      if (current.attempt !== attempt) return pageForCurrent(env, request, id, current);
      if (current.session) return pageForCurrent(env, request, id, current); // already sealed: the existing session wins
      current.session = sealed;
      current.codeAttempts = 0;
      current.pkceVerifier = undefined; // session sealed via email: any in-flight provider verifier is stale
      await savePending(env, id, current);
      return pageFor(env, request, id, current, "approve", { userEmail: session.email });
    } catch {
      // The code did not verify: persist the attempt count with this verification's single write,
      // but only while this attempt still owns the record and no session was sealed meanwhile.
      const current = await loadPending(env, id);
      if (!current) return errorPage(EXPIRED_COPY);
      if (current.attempt !== attempt || current.session) return pageForCurrent(env, request, id, current);
      current.codeAttempts += 1;
      await savePending(env, id, current);
      return pageFor(env, request, id, current, "code", { email, error: "That code did not work or has expired." });
    }
  }
  return errorPage("Bad request.");
}
