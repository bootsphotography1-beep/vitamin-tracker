/**
 * The connection flow the way a browser and an MCP client really walk it: follow the links on the page, submit each form to the
 * URL the page itself resolves to (its `action`, or the page's own URL when there is none), and never hard-code the next step.
 *
 * tests/e2e.test.ts posts approvals straight to /authorize, which is how the original bug hid: after Google or Apple sign-in the
 * approve page is served from /callback, its form had no `action`, and Allow posted to /callback, a 404.
 */
import { exports } from "cloudflare:workers";
import { auth, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SupabaseMock } from "./support/supabase-mock";

const BASE = "https://mike-mcp.test";
const MCP_URL = `${BASE}/mcp`;
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const EMAIL = "sam@example.test";

const toWorker = ((input: RequestInfo | URL, init?: RequestInit) => exports.default.fetch(new Request(input, init))) as typeof fetch;

let mock: SupabaseMock;
beforeEach(() => {
  mock = new SupabaseMock();
  vi.stubGlobal("fetch", mock.fetch);
});
afterEach(() => vi.unstubAllGlobals());

const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? unescape(m[1]) : null;
};

/** Just enough browser: a cookie jar, the address bar, links and form submission by the HTML rules. */
class Browser {
  url = "about:blank";
  status = 0;
  html = "";
  /** Every response seen on the way, as "METHOD path status". */
  log: string[] = [];
  private jar = new Map<string, string>();

  async go(url: string, init: RequestInit = {}): Promise<string | null> {
    const target = new URL(url);
    const headers = new Headers(init.headers);
    if (this.jar.size) headers.set("cookie", [...this.jar].map(([k, v]) => `${k}=${v}`).join("; "));
    const res = await toWorker(target, { ...init, headers, redirect: "manual" });
    const set = /^([^=]+)=([^;]*)/.exec(res.headers.get("set-cookie") ?? "");
    if (set) this.jar.set(set[1], set[2]);
    this.log.push(`${init.method ?? "GET"} ${target.pathname} ${res.status}`);
    this.status = res.status;
    const location = res.headers.get("location");
    if (location) return location; // the caller decides where a redirect goes (Supabase, the client)
    this.url = target.href;
    this.html = await res.text();
    return null;
  }

  link(text: string): string {
    const tag = [...this.html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/g)].find((m) => m[1].replace(/<[^>]*>/g, "").trim() === text);
    if (!tag) throw new Error(`no link "${text}" at ${this.url}`);
    return new URL(attr(tag[0], "href")!, this.url).href;
  }

  /** Press the submit button with this text: same fields, same target a browser would use. */
  submit(buttonText: string, checked: string[] = []): Promise<string | null> {
    for (const [whole, open, inner] of this.html.matchAll(/(<form\b[^>]*>)([\s\S]*?)<\/form>/g)) {
      const button = [...inner.matchAll(/(<button\b[^>]*>)([\s\S]*?)<\/button>/g)].find((m) => m[2].replace(/<[^>]*>/g, "").trim() === buttonText);
      if (!button) continue;
      const id = attr(open, "id");
      const outside = id ? [...this.html.replace(whole, "").matchAll(/<input\b[^>]*>/g)].map((m) => m[0]).filter((t) => attr(t, "form") === id) : [];
      const body = new URLSearchParams();
      for (const tag of [...[...inner.matchAll(/<input\b[^>]*>/g)].map((m) => m[0]), ...outside]) {
        const name = attr(tag, "name");
        const value = attr(tag, "value") ?? "";
        if (!name || (attr(tag, "type") === "checkbox" && !checked.includes(value))) continue;
        body.append(name, value);
      }
      const name = attr(button[1], "name");
      if (name) body.append(name, attr(button[1], "value") ?? "");
      return this.go(new URL(attr(open, "action") || this.url, this.url).href, {
        method: (attr(open, "method") ?? "get").toUpperCase(),
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: body.toString(),
      });
    }
    throw new Error(`no button "${buttonText}" at ${this.url}`);
  }
}

/** What Claude stores for a connector; the SDK's own `auth()` does discovery, registration, PKCE and the token exchange. */
class ClientProvider implements OAuthClientProvider {
  redirectUrl = REDIRECT;
  clientMetadata = { client_name: "Claude", redirect_uris: [REDIRECT], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "client_secret_post" };
  info?: OAuthClientInformationMixed;
  saved?: OAuthTokens;
  verifier = "";
  authorizeUrl?: URL;
  state = () => "client-state";
  clientInformation = () => this.info;
  saveClientInformation = (info: OAuthClientInformationMixed) => void (this.info = info);
  tokens = () => this.saved;
  saveTokens = (tokens: OAuthTokens) => void (this.saved = tokens);
  redirectToAuthorization = (url: URL) => void (this.authorizeUrl = url);
  saveCodeVerifier = (v: string) => void (this.verifier = v);
  codeVerifier = () => this.verifier;
}

/** Start connecting and sign in with a provider; the browser ends on the approve page served from /callback. */
async function signIn(provider: "Google" | "Apple") {
  const user = mock.addUser(EMAIL);
  const client = new ClientProvider();
  expect(await auth(client, { serverUrl: MCP_URL, scope: "diary:read diary:write workout:read workout:write", fetchFn: toWorker })).toBe("REDIRECT");

  const browser = new Browser();
  await browser.go(client.authorizeUrl!.href);
  expect(browser.status).toBe(200);
  const supabase = new URL((await browser.go(browser.link(`Continue with ${provider}`)))!);
  expect(supabase.pathname).toBe("/auth/v1/authorize");
  expect(supabase.searchParams.get("redirect_to")).toBe(`${BASE}/callback`);

  // Supabase signs the person in and sends the browser back with a code bound to our PKCE challenge.
  const challenge = supabase.searchParams.get("code_challenge")!;
  const supabaseCode = "2f0c1c0e-supabase-code";
  const { env } = await import("cloudflare:workers");
  const pending = (await env.OAUTH_KV.list({ prefix: "mike:pending:" })).keys;
  for (const key of pending) {
    const record = await env.OAUTH_KV.get<{ pkceVerifier?: string }>(key.name, "json");
    if (record?.pkceVerifier) mock.pkce.set(`${supabaseCode}:${record.pkceVerifier}`, user);
  }
  expect(challenge).toBeTruthy();
  await browser.go(`${BASE}/callback?code=${supabaseCode}`);
  expect(browser.status).toBe(200);
  expect(browser.html).toContain(EMAIL);
  return { browser, client, user };
}

describe("Allow and Cancel, pressed on the page a provider sign-in lands on", () => {
  for (const provider of ["Google", "Apple"] as const) {
    it(`${provider}: Allow returns to the client with a code, which becomes a token that calls tools`, async () => {
      const { browser, client, user } = await signIn(provider);

      const back = new URL((await browser.submit("Allow", ["workout:read"]))!);
      expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
      expect(back.searchParams.get("state")).toBe("client-state");
      expect(back.searchParams.get("code")).toBeTruthy();
      expect(browser.log.filter((line) => line.endsWith(" 404"))).toEqual([]);

      expect(await auth(client, { serverUrl: MCP_URL, authorizationCode: back.searchParams.get("code")!, fetchFn: toWorker })).toBe("AUTHORIZED");
      expect(client.saved!.scope!.split(" ").sort()).toEqual(["diary:read", "diary:write", "workout:read"]);

      const mcp = new Client({ name: "Claude", version: "1" });
      await mcp.connect(new StreamableHTTPClientTransport(new URL(MCP_URL), { authProvider: client, fetch: toWorker }));
      expect(mcp.getServerVersion()?.name).toBe("mike");
      expect((await mcp.listTools()).tools.map((t) => t.name)).toEqual(expect.arrayContaining(["log_meal", "get_day", "search_foods"]));
      const logged = await mcp.callTool({ name: "log_meal", arguments: { timezone: "UTC", meal: "breakfast", items: [{ name: "banana", grams: 118 }], request_id: "browser-flow-1" } });
      expect(logged.isError).toBeFalsy();
      expect((mock.tables.diary_entries as { owner_id: string }[]).map((r) => r.owner_id)).toEqual([user.id]);
      await mcp.close();
    });
  }

  it("going Back after Allow, or sending the form twice, says it is connected and changes nothing", async () => {
    const { browser, client } = await signIn("Google");
    const page = { url: browser.url, html: browser.html };
    const code = new URL((await browser.submit("Allow"))!).searchParams.get("code")!;
    Object.assign(browser, page);
    expect(await browser.submit("Allow")).toBeNull();
    expect(browser.status).toBe(200);
    expect(browser.html).toContain("You’re connected");
    await browser.go(page.url); // Back: the page is no-store, so the browser requests it again
    expect(browser.status).toBe(200);
    expect(browser.html).toContain("You’re connected");
    // the first approval is untouched
    expect(await auth(client, { serverUrl: MCP_URL, authorizationCode: code, fetchFn: toWorker })).toBe("AUTHORIZED");
  });

  it("Cancel returns to the client with access_denied", async () => {
    const { browser } = await signIn("Google");
    const back = new URL((await browser.submit("Cancel"))!);
    expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
    expect(back.searchParams.get("error")).toBe("access_denied");
  });

  it("a page rendered before this fix, whose form still posts to /callback, also completes", async () => {
    const { browser } = await signIn("Google");
    browser.html = browser.html.replace(/(<form\b[^>]*id="grant"[^>]*?)\saction="[^"]*"/, "$1");
    const back = new URL((await browser.submit("Allow"))!);
    expect(back.searchParams.get("code")).toBeTruthy();
  });
});

describe("discovery for clients that follow the MCP spec to the letter", () => {
  it("the 401 challenge names metadata whose resource is the URL the client connected to", async () => {
    const challenge = await toWorker(MCP_URL, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(challenge.status).toBe(401);
    const metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge.headers.get("www-authenticate")!)![1];
    expect(metadataUrl).toBe(`${BASE}/.well-known/oauth-protected-resource/mcp`);
    const res = await toWorker(metadataUrl);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ resource: MCP_URL, authorization_servers: [BASE] });
  });

  it("a browser client can read the 405 for the standing GET stream", async () => {
    const res = await toWorker(MCP_URL, { headers: { authorization: "Bearer x", origin: "http://localhost:6274" } });
    expect(res.status).toBe(405);
    expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:6274");
  });
});

describe("pages for wrong turns", () => {
  it("an unknown page opened in a browser is a Mike page, and stays plain for other callers", async () => {
    const page = await toWorker(`${BASE}/nope`, { headers: { accept: "text/html,application/xhtml+xml" } });
    expect(page.status).toBe(404);
    expect(page.headers.get("content-type")).toMatch(/text\/html/);
    const html = await page.text();
    expect(html).toContain("Page not found");
    expect(html).toContain(`href="/"`);
    const plain = await toWorker(`${BASE}/nope`);
    expect(plain.status).toBe(404);
    expect(await plain.text()).toBe("Not found");
  });
});
