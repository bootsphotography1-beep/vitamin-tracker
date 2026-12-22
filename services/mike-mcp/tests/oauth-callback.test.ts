/**
 * Focused tests for the OAuth callback and sign-in method switching.
 * Covers: single-attempt verifier cleanup on every callback outcome, stale session
 * clearing when switching sign-in methods, safe copy for ambiguous callbacks, duplicate
 * parameter rejection, write-free replays, one-write-per-key callback and email-verify
 * discipline, legacy records claiming by a verifier hash (never the raw verifier in a KV
 * key), late callbacks that must not overwrite a newer attempt, a changed verifier or a
 * session sealed under the same attempt, or resurrect a deleted record (deferred
 * exchange, mock only), late email verifies that must not overwrite a newer attempt, a
 * deleted record or an already sealed session (deferred verify, mock only), and valid
 * retries via a fresh flow. Both provider flows (apple, google) run against the Supabase
 * mock only; the verifier is read back from KV to simulate the redirect.
 */
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decryptString, sha256Base64Url } from "../src/util/crypto";
import { SupabaseMock } from "./support/supabase-mock";

const BASE = "https://mike-mcp.test";
const REDIRECT = "https://agent.example/callback";
const worker = (path: string, init?: RequestInit) => exports.default.fetch(new Request(path.startsWith("http") ? path : `${BASE}${path}`, init));

let mock: SupabaseMock;
beforeEach(() => {
  mock = new SupabaseMock();
  vi.stubGlobal("fetch", mock.fetch);
});
afterEach(() => vi.unstubAllGlobals());

const hidden = (html: string, name: string) => new RegExp(`name="${name}" value="([^"]*)"`).exec(html)?.[1] ?? "";
const cookieOf = (res: Response) => /mike_pending=[^;]+/.exec(res.headers.get("set-cookie") ?? "")?.[0] ?? "";
const pendingIdOf = (cookie: string) => cookie.replace("mike_pending=", "");
const form = (data: Record<string, string>) => new URLSearchParams(data).toString();
const post = (path: string, cookie: string, data: Record<string, string>) =>
  worker(path, { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: form(data) });

interface PendingState {
  clientName: string;
  scopes: string[];
  csrf: string;
  pkceVerifier?: string;
  attempt?: string;
  session?: string;
  codeAttempts: number;
  emailSends: number;
}

async function readPending(cookie: string): Promise<PendingState | null> {
  return env.OAUTH_KV.get<PendingState>(`mike:pending:${pendingIdOf(cookie)}`, "json");
}

/** Register a client and start an authorization, returning the consent page cookie and hidden fields. */
async function startAuth() {
  const reg = await worker("/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "Claude", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
  });
  const { client_id } = (await reg.json()) as { client_id: string };
  const authz = new URLSearchParams({
    response_type: "code",
    client_id,
    redirect_uri: REDIRECT,
    state: "client-state",
    code_challenge: await sha256Base64Url("v".repeat(60)),
    code_challenge_method: "S256",
    resource: `${BASE}/mcp`,
  });
  const page = await worker(`/authorize?${authz}`);
  expect(page.status).toBe(200);
  const html = await page.text();
  const cookie = cookieOf(page);
  return { cookie, fields: { csrf: hidden(html, "csrf"), state: hidden(html, "state") } };
}

/** Start a provider flow; returns the verifier now stored in KV and the Supabase redirect URL. */
async function startProvider(cookie: string, provider: "apple" | "google") {
  const res = await worker(`/authorize/provider/${provider}`, { headers: { cookie }, redirect: "manual" });
  expect(res.status).toBe(302);
  const location = res.headers.get("location")!;
  expect(location).toContain(`provider=${provider}`);
  const pending = await readPending(cookie);
  expect(pending?.pkceVerifier).toBeTruthy();
  return { verifier: pending!.pkceVerifier!, location };
}

/** Simulate Supabase redirecting back: register code+verifier in the mock, then hit /callback. */
async function simulateCallback(cookie: string, code: string, verifier: string, userEmail: string) {
  const user = mock.users.find((u) => u.email === userEmail) ?? mock.addUser(userEmail);
  mock.pkce.set(`${code}:${verifier}`, user);
  return worker(`/callback?code=${code}`, { headers: { cookie } });
}

/** Complete email sign-in (start + verify) and return the response. */
async function emailSignIn(cookie: string, fields: { csrf: string; state: string }, email: string) {
  await post("/authorize/email/start", cookie, { ...fields, email });
  return post("/authorize/email/verify", cookie, { ...fields, email, code: "123456" });
}

/** Whose sign-in the pending record currently holds (decrypted with the test-only key). */
async function sealedSessionEmail(cookie: string): Promise<string | null> {
  const pending = await readPending(cookie);
  if (!pending?.session) return null;
  const raw = await decryptString(env.TOKEN_ENC_KEY, pending.session, `pending:${pendingIdOf(cookie)}`);
  return (JSON.parse(raw) as { email?: string }).email ?? null;
}

/**
 * Hold the PKCE token exchange until release() is called, so a test can interleave other requests
 * while a /callback is in flight. Mock only: the gate sits in front of the Supabase mock's fetch,
 * and `reached` resolves once the callback has consumed its verifier and asked for the exchange.
 */
function deferPkceExchange() {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let markReached!: () => void;
  const reached = new Promise<void>((r) => { markReached = r; });
  const gated = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href);
    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "pkce") {
      markReached();
      await gate;
    }
    return mock.fetch(input, init);
  };
  vi.stubGlobal("fetch", gated);
  return { reached, release };
}

/**
 * Hold the FIRST email-code verify until release() is called, so a test can interleave other
 * requests while a /authorize/email/verify is in flight; later verify calls pass through.
 * Mock only: the gate sits in front of the Supabase mock's fetch, and `reached` resolves once
 * the attempt has been counted and the verify call is on its way to Supabase.
 */
function deferFirstEmailVerify() {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let markReached!: () => void;
  const reached = new Promise<void>((r) => { markReached = r; });
  let held = false;
  const gated = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href);
    if (url.pathname === "/auth/v1/verify" && !held) {
      held = true;
      markReached();
      await gate;
    }
    return mock.fetch(input, init);
  };
  vi.stubGlobal("fetch", gated);
  return { reached, release };
}

describe("provider callback: single-attempt verifier cleanup", () => {
  it("google: success seals the session and clears the verifier", async () => {
    const { cookie } = await startAuth();
    const { verifier } = await startProvider(cookie, "google");
    const res = await simulateCallback(cookie, "google-code-1", verifier, "sam@example.test");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("sam@example.test");
    const pending = await readPending(cookie);
    expect(pending?.session).toBeTruthy();
    expect(pending?.pkceVerifier).toBeUndefined();
  });

  it("apple: success seals the session and clears the verifier", async () => {
    const { cookie } = await startAuth();
    const { verifier } = await startProvider(cookie, "apple");
    const res = await simulateCallback(cookie, "apple-code-1", verifier, "sam@example.test");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("sam@example.test");
    const pending = await readPending(cookie);
    expect(pending?.session).toBeTruthy();
    expect(pending?.pkceVerifier).toBeUndefined();
  });

  it("cancellation via error param clears the verifier", async () => {
    const { cookie } = await startAuth();
    await startProvider(cookie, "google");
    const res = await worker(`/callback?error=access_denied`, { headers: { cookie } });
    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(/cancelled or did not finish/i);
    const pending = await readPending(cookie);
    expect(pending?.pkceVerifier).toBeUndefined();
    expect(pending?.session).toBeUndefined();
  });

  it("missing code clears the verifier", async () => {
    const { cookie } = await startAuth();
    await startProvider(cookie, "apple");
    const res = await worker(`/callback`, { headers: { cookie } });
    expect(res.status).toBe(400);
    const pending = await readPending(cookie);
    expect(pending?.pkceVerifier).toBeUndefined();
  });

  it("ambiguous callback (both error and code) clears the verifier with safe copy", async () => {
    const { cookie } = await startAuth();
    await startProvider(cookie, "google");
    const res = await worker(`/callback?error=server_error&code=some-code`, { headers: { cookie } });
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).toMatch(/cancelled or did not finish/i);
    expect(text).not.toMatch(/server_error|some-code/); // no internal detail leaks
    const pending = await readPending(cookie);
    expect(pending?.pkceVerifier).toBeUndefined();
  });

  it("exchange failure clears the verifier", async () => {
    const { cookie } = await startAuth();
    await startProvider(cookie, "google");
    // code not registered in the mock -> Supabase rejects the exchange
    const res = await worker(`/callback?code=unknown-code`, { headers: { cookie } });
    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(/did not work/i);
    const pending = await readPending(cookie);
    expect(pending?.pkceVerifier).toBeUndefined();
    expect(pending?.session).toBeUndefined();
  });

  it("a replayed callback after success cannot re-exchange: verifier is already gone", async () => {
    const { cookie } = await startAuth();
    const { verifier } = await startProvider(cookie, "google");
    await simulateCallback(cookie, "google-code-1", verifier, "sam@example.test");
    // replay the same callback URL: the verifier was consumed, so this must not succeed
    const replay = await worker(`/callback?code=google-code-1`, { headers: { cookie } });
    expect(replay.status).toBe(400);
    expect(await replay.text()).toMatch(/cancelled or did not finish/i);
  });

  it("a replayed callback after failure cannot re-exchange either", async () => {
    const { cookie } = await startAuth();
    const { verifier } = await startProvider(cookie, "apple");
    // first attempt fails (code not registered)
    const fail = await worker(`/callback?code=bad-code`, { headers: { cookie } });
    expect(fail.status).toBe(400);
    // now register the code+verifier and replay: the verifier was already consumed
    const user = mock.addUser("sam@example.test");
    mock.pkce.set(`bad-code:${verifier}`, user);
    const replay = await worker(`/callback?code=bad-code`, { headers: { cookie } });
    expect(replay.status).toBe(400);
  });
});

describe("switching sign-in methods clears stale state", () => {
  it("starting a provider flow clears a session sealed by email", async () => {
    const { cookie, fields } = await startAuth();
    mock.addUser("sam@example.test");
    await emailSignIn(cookie, fields, "sam@example.test");
    let pending = await readPending(cookie);
    expect(pending?.session).toBeTruthy();
    // now switch to a provider
    await startProvider(cookie, "google");
    pending = await readPending(cookie);
    expect(pending?.session).toBeUndefined();
    expect(pending?.pkceVerifier).toBeTruthy();
  });

  it("starting an email flow clears a session sealed by a provider", async () => {
    const { cookie, fields } = await startAuth();
    const { verifier } = await startProvider(cookie, "google");
    await simulateCallback(cookie, "google-code-1", verifier, "sam@example.test");
    let pending = await readPending(cookie);
    expect(pending?.session).toBeTruthy();
    // now switch to email
    mock.addUser("sam@example.test");
    await post("/authorize/email/start", cookie, { ...fields, email: "sam@example.test" });
    pending = await readPending(cookie);
    expect(pending?.session).toBeUndefined();
    expect(pending?.pkceVerifier).toBeUndefined();
  });

  it("switching from google to apple clears the google-sealed session", async () => {
    const { cookie } = await startAuth();
    const { verifier } = await startProvider(cookie, "google");
    await simulateCallback(cookie, "google-code-1", verifier, "sam@example.test");
    let pending = await readPending(cookie);
    expect(pending?.session).toBeTruthy();
    // switch to apple
    await startProvider(cookie, "apple");
    pending = await readPending(cookie);
    expect(pending?.session).toBeUndefined();
    expect(pending?.pkceVerifier).toBeTruthy();
  });

  it("email verify success clears any in-flight provider verifier", async () => {
    const { cookie, fields } = await startAuth();
    await startProvider(cookie, "google");
    let pending = await readPending(cookie);
    expect(pending?.pkceVerifier).toBeTruthy();
    // switch to email and complete sign-in
    mock.addUser("sam@example.test");
    await emailSignIn(cookie, fields, "sam@example.test");
    pending = await readPending(cookie);
    expect(pending?.session).toBeTruthy();
    expect(pending?.pkceVerifier).toBeUndefined();
  });
});

describe("valid retries start a fresh flow", () => {
  it("after a cancelled google flow, a new google flow succeeds", async () => {
    const { cookie } = await startAuth();
    await startProvider(cookie, "google");
    // cancel
    const cancelled = await worker(`/callback?error=access_denied`, { headers: { cookie } });
    expect(cancelled.status).toBe(400);
    // start a fresh google flow and complete it
    const { verifier } = await startProvider(cookie, "google");
    const res = await simulateCallback(cookie, "google-code-2", verifier, "sam@example.test");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("sam@example.test");
    const pending = await readPending(cookie);
    expect(pending?.session).toBeTruthy();
    expect(pending?.pkceVerifier).toBeUndefined();
  });

  it("after a failed apple exchange, a new apple flow succeeds", async () => {
    const { cookie } = await startAuth();
    await startProvider(cookie, "apple");
    // fail the exchange
    const failed = await worker(`/callback?code=bad-code`, { headers: { cookie } });
    expect(failed.status).toBe(400);
    // start a fresh apple flow and complete it
    const { verifier } = await startProvider(cookie, "apple");
    const res = await simulateCallback(cookie, "apple-code-2", verifier, "sam@example.test");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("sam@example.test");
  });

  it("after a failed provider flow, switching to email and back to provider works", async () => {
    const { cookie, fields } = await startAuth();
    await startProvider(cookie, "google");
    await worker(`/callback?code=bad-code`, { headers: { cookie } });
    // switch to email, then back to apple
    mock.addUser("sam@example.test");
    await post("/authorize/email/start", cookie, { ...fields, email: "sam@example.test" });
    const { verifier } = await startProvider(cookie, "apple");
    const res = await simulateCallback(cookie, "apple-code-3", verifier, "sam@example.test");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("sam@example.test");
  });
});

describe("callback request shape", () => {
  it("rejects duplicate code parameters and leaves the pending record untouched", async () => {
    const { cookie } = await startAuth();
    const { verifier } = await startProvider(cookie, "google");
    const res = await worker(`/callback?code=a&code=b`, { headers: { cookie } });
    expect(res.status).toBe(400);
    // untouched: a forged link cannot consume the verifier or overwrite state
    expect((await readPending(cookie))?.pkceVerifier).toBe(verifier);
  });

  it("rejects duplicate error parameters and leaves the pending record untouched", async () => {
    const { cookie } = await startAuth();
    const { verifier } = await startProvider(cookie, "google");
    const res = await worker(`/callback?error=a&error=b`, { headers: { cookie } });
    expect(res.status).toBe(400);
    expect((await readPending(cookie))?.pkceVerifier).toBe(verifier);
  });

  it("a replayed callback writes nothing to KV", async () => {
    const { cookie } = await startAuth();
    const { verifier } = await startProvider(cookie, "google");
    await simulateCallback(cookie, "google-code-1", verifier, "sam@example.test");
    const put = vi.spyOn(env.OAUTH_KV, "put");
    const replay = await worker(`/callback?code=google-code-1`, { headers: { cookie } });
    expect(replay.status).toBe(400);
    expect(await replay.text()).toMatch(/cancelled or did not finish/i);
    expect(put).not.toHaveBeenCalled();
    // positive control: the spy must observe writes the worker makes, or the assertion above is vacuous
    await startProvider(cookie, "google");
    expect(put).toHaveBeenCalled();
    put.mockRestore();
  });
});

describe("callback KV write discipline", () => {
  it("a successful callback writes each KV key at most once", async () => {
    const { cookie } = await startAuth();
    const { verifier } = await startProvider(cookie, "google");
    const put = vi.spyOn(env.OAUTH_KV, "put");
    const res = await simulateCallback(cookie, "google-code-1", verifier, "sam@example.test");
    expect(res.status).toBe(200);
    const writes = new Map<string, number>();
    for (const [key] of put.mock.calls) writes.set(key, (writes.get(key) ?? 0) + 1);
    // Workers KV allows one write per key per second: the pending record is written exactly
    // once per callback, and the in-flight claim lives on its own short-lived key.
    expect(writes.get(`mike:pending:${pendingIdOf(cookie)}`)).toBe(1);
    for (const [key, count] of writes) expect(count, `${key} written ${count} times in a single callback`).toBe(1);
    put.mockRestore();
  });
});

describe("late callbacks never overwrite newer state (deferred exchange, mock only)", () => {
  it("a replay arriving while the exchange is in flight cannot start a second exchange", async () => {
    const { cookie } = await startAuth();
    const { verifier } = await startProvider(cookie, "google");
    const user = mock.addUser("sam@example.test");
    mock.pkce.set(`google-code-1:${verifier}`, user);
    const gate = deferPkceExchange();
    const inFlight = worker(`/callback?code=google-code-1`, { headers: { cookie } });
    await gate.reached;
    // the in-flight claim is already persisted on its own short-lived key before the exchange
    // resolves; the pending record itself is not written until the exchange finishes
    const during = await readPending(cookie);
    expect(during?.attempt).toBeTruthy();
    expect(during?.pkceVerifier).toBe(verifier);
    expect(await env.OAUTH_KV.get(`mike:claim:${pendingIdOf(cookie)}:${during?.attempt}`)).not.toBeNull();

    const replay = await worker(`/callback?code=google-code-1`, { headers: { cookie } });
    expect(replay.status).toBe(400);

    gate.release();
    expect((await inFlight).status).toBe(200);
    // only the first callback ever reached the token endpoint
    expect(mock.requests.filter((r) => r.path === "/auth/v1/token")).toHaveLength(1);
  });

  it("a late success after switching to email leaves the newer email session in place", async () => {
    const { cookie, fields } = await startAuth();
    const { verifier } = await startProvider(cookie, "google");
    const providerUser = mock.addUser("provider@example.test");
    mock.pkce.set(`google-code-1:${verifier}`, providerUser);
    const gate = deferPkceExchange();
    const inFlight = worker(`/callback?code=google-code-1`, { headers: { cookie } });
    await gate.reached;

    // the person switches to email and finishes that sign-in while the provider exchange is held
    mock.addUser("email@example.test");
    const emailPage = await emailSignIn(cookie, fields, "email@example.test");
    expect(await emailPage.text()).toContain("email@example.test");

    gate.release();
    const late = await inFlight;
    // the body of a response whose handler was interleaved with other requests cannot be read
    // (Workers I/O contexts), so assert on status and the persisted state instead
    expect(late.status).toBe(200); // re-renders the current state, not an error page
    // the late provider session was never persisted; the newer email attempt wins
    expect(await sealedSessionEmail(cookie)).toBe("email@example.test");
  });

  it("a late success after switching providers keeps the newer verifier and seals nothing", async () => {
    const { cookie } = await startAuth();
    const { verifier: v1 } = await startProvider(cookie, "google");
    const user = mock.addUser("sam@example.test");
    mock.pkce.set(`google-code-1:${v1}`, user);
    const gate = deferPkceExchange();
    const inFlight = worker(`/callback?code=google-code-1`, { headers: { cookie } });
    await gate.reached;

    const { verifier: v2 } = await startProvider(cookie, "apple");
    expect(v2).not.toBe(v1);

    gate.release();
    const late = await inFlight;
    expect(late.status).toBe(200); // re-renders the current (apple) choose step
    const pending = await readPending(cookie);
    expect(pending?.pkceVerifier).toBe(v2);
    expect(pending?.session).toBeUndefined();
  });

  it("a late failure after switching providers does not clear the newer verifier", async () => {
    const { cookie } = await startAuth();
    await startProvider(cookie, "google");
    const gate = deferPkceExchange();
    // the code was never registered with the mock, so the exchange fails once released
    const inFlight = worker(`/callback?code=unknown-code`, { headers: { cookie } });
    await gate.reached;

    const { verifier: v2 } = await startProvider(cookie, "apple");

    gate.release();
    const late = await inFlight;
    expect(late.status).toBe(200);
    const pending = await readPending(cookie);
    expect(pending?.pkceVerifier).toBe(v2);
    expect(pending?.session).toBeUndefined();
  });

  it("a late success after a deny does not resurrect the deleted record", async () => {
    const { cookie, fields } = await startAuth();
    const { verifier } = await startProvider(cookie, "google");
    const user = mock.addUser("sam@example.test");
    mock.pkce.set(`google-code-1:${verifier}`, user);
    const gate = deferPkceExchange();
    const inFlight = worker(`/callback?code=google-code-1`, { headers: { cookie } });
    await gate.reached;

    const deny = await post("/authorize", cookie, { ...fields, decision: "deny" });
    expect(deny.status).toBe(302);
    expect(await readPending(cookie)).toBeNull();

    gate.release();
    const late = await inFlight;
    expect(late.status).toBe(400); // the expired copy, not the approve page a resurrection would render
    expect(await readPending(cookie)).toBeNull();
  });

  it("a late success after an approval does not resurrect the completed record", async () => {
    const { cookie, fields } = await startAuth();
    const { verifier } = await startProvider(cookie, "google");
    const providerUser = mock.addUser("provider@example.test");
    mock.pkce.set(`google-code-1:${verifier}`, providerUser);
    const gate = deferPkceExchange();
    const inFlight = worker(`/callback?code=google-code-1`, { headers: { cookie } });
    await gate.reached;

    // the person signs in by email and approves while the provider exchange is held
    mock.addUser("email@example.test");
    await emailSignIn(cookie, fields, "email@example.test");
    const approve = await post("/authorize", cookie, { ...fields, decision: "approve" });
    expect(approve.status).toBe(302);
    expect(await readPending(cookie)).toBeNull();

    gate.release();
    const late = await inFlight;
    expect(late.status).toBe(400);
    expect(await readPending(cookie)).toBeNull();
  });

  it("a late success does not overwrite a session sealed under the same attempt while the exchange was in flight", async () => {
    const { cookie, fields } = await startAuth();
    // the email code is sent under an earlier attempt...
    mock.addUser("email@example.test");
    await post("/authorize/email/start", cookie, { ...fields, email: "email@example.test" });
    // ...then the person switches to a provider, which re-rolls the attempt
    const { verifier } = await startProvider(cookie, "google");
    const providerUser = mock.addUser("provider@example.test");
    mock.pkce.set(`google-code-1:${verifier}`, providerUser);
    const gate = deferPkceExchange();
    const inFlight = worker(`/callback?code=google-code-1`, { headers: { cookie } });
    await gate.reached;

    // The email verify posted from the still-open page runs under the SAME attempt — the verify
    // reads the attempt when it arrives, and the CSRF token survives method switches — and seals
    // a session while the provider exchange is held.
    const emailVerify = await post("/authorize/email/verify", cookie, { ...fields, email: "email@example.test", code: "123456" });
    expect(emailVerify.status).toBe(200);
    expect(await sealedSessionEmail(cookie)).toBe("email@example.test");

    const put = vi.spyOn(env.OAUTH_KV, "put");
    gate.release();
    const late = await inFlight;
    expect(late.status).toBe(200); // re-renders the approve step for the existing session
    // the concurrently sealed email session wins; the late provider session was never persisted
    expect(await sealedSessionEmail(cookie)).toBe("email@example.test");
    expect(put).not.toHaveBeenCalled();
    put.mockRestore();
  });

  it("a late failure does not write over a session sealed under the same attempt while the exchange was in flight", async () => {
    const { cookie, fields } = await startAuth();
    mock.addUser("email@example.test");
    await post("/authorize/email/start", cookie, { ...fields, email: "email@example.test" });
    await startProvider(cookie, "google");
    const gate = deferPkceExchange();
    // the code was never registered with the mock, so the exchange fails once released
    const inFlight = worker(`/callback?code=unknown-code`, { headers: { cookie } });
    await gate.reached;

    const emailVerify = await post("/authorize/email/verify", cookie, { ...fields, email: "email@example.test", code: "123456" });
    expect(emailVerify.status).toBe(200);
    expect(await sealedSessionEmail(cookie)).toBe("email@example.test");

    const put = vi.spyOn(env.OAUTH_KV, "put");
    gate.release();
    const late = await inFlight;
    // the sealed session wins: the late failure re-renders the approve step and writes nothing
    expect(late.status).toBe(200);
    expect(await sealedSessionEmail(cookie)).toBe("email@example.test");
    expect(put).not.toHaveBeenCalled();
    put.mockRestore();
  });
});

describe("late email verify never overwrites newer state (deferred verify, mock only)", () => {
  it("a late verify success after switching to a provider keeps the newer verifier and seals nothing", async () => {
    const { cookie, fields } = await startAuth();
    mock.addUser("sam@example.test");
    await post("/authorize/email/start", cookie, { ...fields, email: "sam@example.test" });
    const gate = deferFirstEmailVerify();
    const inFlight = post("/authorize/email/verify", cookie, { ...fields, email: "sam@example.test", code: "123456" });
    await gate.reached;

    // the person switches to a provider flow while the email verify is held
    const { verifier } = await startProvider(cookie, "google");

    gate.release();
    const late = await inFlight;
    expect(late.status).toBe(200); // re-renders the current (provider) choose step, not an error page
    const pending = await readPending(cookie);
    expect(pending?.pkceVerifier).toBe(verifier);
    expect(pending?.session).toBeUndefined();
    expect(await sealedSessionEmail(cookie)).toBeNull();
  });

  it("a late verify success after a deny does not resurrect the deleted record", async () => {
    const { cookie, fields } = await startAuth();
    mock.addUser("sam@example.test");
    await post("/authorize/email/start", cookie, { ...fields, email: "sam@example.test" });
    const gate = deferFirstEmailVerify();
    const inFlight = post("/authorize/email/verify", cookie, { ...fields, email: "sam@example.test", code: "123456" });
    await gate.reached;

    const deny = await post("/authorize", cookie, { ...fields, decision: "deny" });
    expect(deny.status).toBe(302);
    expect(await readPending(cookie)).toBeNull();

    gate.release();
    const late = await inFlight;
    expect(late.status).toBe(400); // the expired copy, not the approve page a resurrection would render
    expect(await readPending(cookie)).toBeNull();
  });

  it("a late verify success does not overwrite a session already sealed under the same attempt", async () => {
    const { cookie, fields } = await startAuth();
    mock.addUser("sam@example.test");
    await post("/authorize/email/start", cookie, { ...fields, email: "sam@example.test" });
    const gate = deferFirstEmailVerify();
    const first = post("/authorize/email/verify", cookie, { ...fields, email: "sam@example.test", code: "123456" });
    await gate.reached;

    // a second verify under the same attempt completes while the first is still held
    const second = await post("/authorize/email/verify", cookie, { ...fields, email: "sam@example.test", code: "123456" });
    expect(second.status).toBe(200);
    const sealedBySecond = (await readPending(cookie))?.session;
    expect(sealedBySecond).toBeTruthy();

    gate.release();
    const late = await first;
    expect(late.status).toBe(200); // re-renders the approve step for the existing session
    // the late verify wrote nothing: the sealed session is still exactly the second one's
    // (a fresh seal would produce different ciphertext — AES-GCM uses a random IV)
    expect((await readPending(cookie))?.session).toBe(sealedBySecond);
    expect(await sealedSessionEmail(cookie)).toBe("sam@example.test");
  });
});

describe("legacy pending records (no attempt field)", () => {
  it("claims the in-flight exchange by a hash of the verifier, never the raw verifier in a KV key", async () => {
    const { cookie } = await startAuth();
    const { verifier } = await startProvider(cookie, "google");
    // Rewrite the record as one created before the attempt field existed: same verifier, no attempt.
    const id = pendingIdOf(cookie);
    const record = JSON.parse((await env.OAUTH_KV.get(`mike:pending:${id}`))!);
    delete record.attempt;
    await env.OAUTH_KV.put(`mike:pending:${id}`, JSON.stringify(record));
    expect((await readPending(cookie))?.attempt).toBeUndefined();

    const user = mock.addUser("sam@example.test");
    mock.pkce.set(`google-code-1:${verifier}`, user);
    const put = vi.spyOn(env.OAUTH_KV, "put");
    const res = await worker(`/callback?code=google-code-1`, { headers: { cookie } });
    expect(res.status).toBe(200);
    const keys = put.mock.calls.map(([k]) => k);
    // the in-flight claim lives under the verifier's hash...
    expect(keys).toContain(`mike:claim:${id}:${await sha256Base64Url(verifier)}`);
    // ...and the raw verifier appears in no KV key at all
    for (const key of keys) expect(key).not.toContain(verifier);
    expect(await env.OAUTH_KV.get(`mike:claim:${id}:${verifier}`)).toBeNull();
    put.mockRestore();
  });
});

describe("email verify KV write discipline", () => {
  it("a successful verify writes the pending key exactly once — the count rides with the seal", async () => {
    const { cookie, fields } = await startAuth();
    mock.addUser("sam@example.test");
    await post("/authorize/email/start", cookie, { ...fields, email: "sam@example.test" });
    const put = vi.spyOn(env.OAUTH_KV, "put");
    const res = await post("/authorize/email/verify", cookie, { ...fields, email: "sam@example.test", code: "123456" });
    expect(res.status).toBe(200);
    expect(await sealedSessionEmail(cookie)).toBe("sam@example.test");
    // Workers KV allows one write per key per second: a count-then-seal pair would put this
    // key twice inside a single fast verification and be rate-limited.
    expect(put.mock.calls.filter(([k]) => k === `mike:pending:${pendingIdOf(cookie)}`)).toHaveLength(1);
    put.mockRestore();
  });

  it("a failed verify still counts the attempt with a single write, and the attempt limit still blocks", async () => {
    const { cookie, fields } = await startAuth();
    mock.addUser("sam@example.test");
    await post("/authorize/email/start", cookie, { ...fields, email: "sam@example.test" });
    const pKey = `mike:pending:${pendingIdOf(cookie)}`;
    const put = vi.spyOn(env.OAUTH_KV, "put");
    for (let i = 0; i < 8; i++) {
      const res = await post("/authorize/email/verify", cookie, { ...fields, email: "sam@example.test", code: "000000" });
      expect(res.status).toBe(400);
      expect(await res.text()).toMatch(/did not work/i);
    }
    // every failed verify persisted its incremented count in exactly one write
    expect(put.mock.calls.filter(([k]) => k === pKey)).toHaveLength(8);
    expect((await readPending(cookie))?.codeAttempts).toBe(8);
    const blocked = await post("/authorize/email/verify", cookie, { ...fields, email: "sam@example.test", code: "000000" });
    expect(blocked.status).toBe(400);
    expect(await blocked.text()).toMatch(/too many attempts/i);
    // the blocked request wrote nothing
    expect(put.mock.calls.filter(([k]) => k === pKey)).toHaveLength(8);
    put.mockRestore();
  });
});
