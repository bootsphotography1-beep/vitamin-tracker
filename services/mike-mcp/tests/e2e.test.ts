/**
 * The whole path, through the real Worker: dynamic client registration -> /authorize -> email-code sign-in -> consent ->
 * /token (PKCE) -> MCP over Streamable HTTP into the McpAgent Durable Object -> tools -> rows in (mock) Supabase ->
 * the app's Connected agents list -> revoke. Only Supabase is faked.
 */
import { exports } from "cloudflare:workers";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sha256Base64Url } from "../src/util/crypto";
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
const form = (data: Record<string, string>) => new URLSearchParams(data).toString();
const post = (path: string, cookie: string, data: Record<string, string>) =>
  worker(path, { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: form(data) });

async function connect(scope: string | null = "diary:read diary:write", email = "sam@example.test", checked: string[] = []) {
  const user = mock.users.find((u) => u.email === email) ?? mock.addUser(email);
  const reg = await worker("/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "Claude", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
  });
  const { client_id } = (await reg.json()) as { client_id: string };
  const verifier = "v".repeat(60);
  const authz = new URLSearchParams({ response_type: "code", client_id, redirect_uri: REDIRECT, state: "client-state", code_challenge: await sha256Base64Url(verifier), code_challenge_method: "S256", resource: `${BASE}/mcp` });
  if (scope !== null) authz.set("scope", scope);
  const page = await worker(`/authorize?${authz}`);
  expect(page.status).toBe(200);
  const html = await page.text();
  const cookie = cookieOf(page);
  const fields = { csrf: hidden(html, "csrf"), state: hidden(html, "state") };
  expect(html).toContain("Claude"); // the consent page is told who is asking
  expect(cookie).toMatch(/mike_pending=/);

  // email code sign-in
  const sent = await post("/authorize/email/start", cookie, { ...fields, email });
  expect(await sent.text()).toContain('name="code"');
  const verified = await post("/authorize/email/verify", cookie, { ...fields, email, code: "123456" });
  const approvePage = await verified.text();
  expect(approvePage).toContain(email);
  const approval = new URLSearchParams({ ...fields, decision: "approve" });
  for (const s of checked) approval.append("scope", s);
  const done = await worker("/authorize", { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: approval.toString() });
  expect(done.status).toBe(302);
  const back = new URL(done.headers.get("location")!);
  expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
  expect(back.searchParams.get("state")).toBe("client-state");
  const code = back.searchParams.get("code")!;

  const tok = await worker("/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id, code_verifier: verifier, resource: `${BASE}/mcp` }),
  });
  expect(tok.status).toBe(200);
  const token = (await tok.json()) as { access_token: string; refresh_token: string; scope: string; expires_in: number };
  return { user, client_id, token, fields, cookie };
}

function mcp(accessToken: string) {
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${accessToken}` } },
    fetch: ((input: RequestInfo | URL, init?: RequestInit) => exports.default.fetch(new Request(input, init))) as typeof fetch,
  });
  const client = new Client({ name: "e2e", version: "0" });
  return { client, transport, connect: () => client.connect(transport) };
}

describe("OAuth sign-in, consent and a real MCP session", () => {
  it("connects an agent, logs a meal into the person's diary, and the app can list and revoke the connection", async () => {
    const { user, token, client_id } = await connect();
    expect(token.scope).toContain("diary:write");

    const { client, connect: open } = mcp(token.access_token);
    await open();
    expect(client.getInstructions()).toMatch(/search_foods/);
    // what a client shows for the connector: a name and an icon it can fetch
    expect(client.getServerVersion()).toMatchObject({ name: "mike", title: "Mike", websiteUrl: `${BASE}/` });
    expect(client.getServerVersion()?.icons?.[0]).toEqual({ src: `${BASE}/icon-512.png`, mimeType: "image/png", sizes: ["512x512"] });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toContain("log_meal");
    // OpenAI's review asks for all three hints, spelled out, on every tool
    for (const tool of tools) {
      for (const hint of ["readOnlyHint", "destructiveHint", "openWorldHint"] as const) expect(typeof tool.annotations?.[hint], `${tool.name}.${hint}`).toBe("boolean");
    }

    const found = (await client.callTool({ name: "search_foods", arguments: { query: "banana", limit: 2 } })) as unknown as { structuredContent: { foods: { id: string }[] } };
    expect(found.structuredContent.foods[0].id).toBe("usda-173944");

    const logged = (await client.callTool({
      name: "log_meal",
      arguments: { timezone: "UTC", meal: "breakfast", items: [{ name: "banana", grams: 118, catalogue_id: "usda-173944" }] },
    })) as unknown as { isError?: boolean; structuredContent: Record<string, any> };
    expect(logged.isError).toBeFalsy();
    expect(logged.structuredContent.items[0].source).toBe("catalogue");

    // the row is in the PERSON's account, written with THEIR jwt (RLS), carrying this grant's id
    const [entry] = mock.tables.diary_entries as Record<string, any>[];
    expect(entry.owner_id).toBe(user.id);
    expect(entry.client_entry_id).toMatch(/^agent:[A-Za-z0-9_-]+:[0-9a-f-]{36}$/);
    const grantId = entry.client_entry_id.split(":")[1];
    expect(entry.servings_snapshot.agent).toMatchObject({ client: "Claude", grantId });
    expect(mock.requests.filter((r) => r.path.startsWith("/rest/v1/")).every((r) => r.auth?.startsWith("Bearer at-"))).toBe(true); // user JWTs only

    // get_day sees it
    const day = (await client.callTool({ name: "get_day", arguments: { timezone: "UTC" } })) as unknown as { structuredContent: { entries: { name: string }[] } };
    expect(day.structuredContent.entries).toHaveLength(1);

    // the iPhone app lists this connection with ITS Supabase jwt ...
    const appJwt = mock.session(user).access_token;
    const list = await worker("/api/grants", { headers: { authorization: `Bearer ${appJwt}`, origin: "capacitor://localhost" } });
    expect(list.status).toBe(200);
    expect(list.headers.get("access-control-allow-origin")).toBe("capacitor://localhost");
    const { grants } = (await list.json()) as { grants: { id: string; client_name: string; last_used_at: string | null; scopes: string[] }[] };
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ id: grantId, client_name: "Claude", scopes: ["diary:read", "diary:write"] });
    expect(grants[0].last_used_at).not.toBeNull();

    // ... and revokes it: the agent is cut off immediately
    const del = await worker(`/api/grants/${grantId}`, { method: "DELETE", headers: { authorization: `Bearer ${appJwt}` } });
    expect(del.status).toBe(204);
    const denied = await worker("/mcp", { method: "POST", headers: { authorization: `Bearer ${token.access_token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    expect(denied.status).toBe(401);
    const refresh = await worker("/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form({ grant_type: "refresh_token", refresh_token: token.refresh_token, client_id }) });
    expect(refresh.status).toBeGreaterThanOrEqual(400);
  });

  it("a person who approves only diary:read gets a connection that cannot write", async () => {
    const reg = await connectReadOnly();
    const { client, connect: open } = mcp(reg.access_token);
    await open();
    const r = (await client.callTool({ name: "log_meal", arguments: { timezone: "UTC", items: [{ name: "banana", grams: 100 }] } })) as unknown as { isError?: boolean; structuredContent: { error: string } };
    expect(r.isError).toBe(true);
    expect(r.structuredContent.error).toBe("insufficient_scope");
    expect(mock.tables.diary_entries).toHaveLength(0);
  });

  it("workout scopes are opt-in: explicitly requested ones are granted, and omitting scope grants the diary only", async () => {
    const explicit = await connect("workout:read workout:write", "workout@example.test", ["workout:read", "workout:write"]);
    expect(explicit.token.scope.split(" ").sort()).toEqual(["workout:read", "workout:write"]);

    const session = mcp(explicit.token.access_token);
    await session.connect();
    const headers = { authorization: "Bearer " + mock.session(explicit.user).access_token, "content-type": "application/json" };
    const list = await worker("/api/grants", { headers });
    const { grants } = await list.json() as { grants: { id: string }[] };
    const path = "/api/grants/" + grants[0].id + "/workout";
    const summary = "Push-ups 2x8";
    expect((await worker(path, { method: "PUT", headers, body: JSON.stringify({ summary }) })).status).toBe(204);
    expect((await session.client.callTool({ name: "get_workout", arguments: {} })).structuredContent).toMatchObject({ summary });
    const args = { request_id: "test-session", text: "Bench press 60kg 3x8" };
    expect((await session.client.callTool({ name: "log_workout", arguments: args })).structuredContent).toMatchObject({ queued: true });
    expect(await (await worker(path, { headers })).json()).toEqual({ pending: args });
    expect((await worker(path, { method: "DELETE", headers, body: JSON.stringify({ request_id: args.request_id }) })).status).toBe(204);
    expect((await session.client.callTool({ name: "log_workout", arguments: args })).structuredContent).toMatchObject({ queued: false, already_reviewed: true });
    await session.client.close();

    const declined = await connect("diary:read workout:read workout:write", "declined@example.test");
    expect(declined.token.scope).toBe("diary:read");
    const omitted = await connect(null, "diary-default@example.test");
    expect(omitted.token.scope.split(" ").sort()).toEqual(["diary:read", "diary:write"]);
  });

  it("when Supabase rejects the cached access token the vault refreshes (rotating the refresh token) and the call still succeeds", async () => {
    const { user, token } = await connect();
    const { client, connect: open } = mcp(token.access_token);
    await open();
    // every Supabase access token the vault holds expires: the next tool call must refresh (rotating the refresh token)
    for (const [k] of mock.accessTokens) if (k.startsWith("at-") && mock.accessTokens.get(k) === user.id) mock.accessTokens.delete(k);
    const day = (await client.callTool({ name: "get_day", arguments: { timezone: "UTC" } })) as { isError?: boolean };
    expect(day.isError).toBeFalsy();
    expect(mock.requests.some((r) => r.path === "/auth/v1/token")).toBe(true);
  });

  it("deny sends the client back an access_denied error and creates no grant", async () => {
    const reg = await worker("/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Claude", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" }) });
    const { client_id } = (await reg.json()) as { client_id: string };
    const page = await worker(`/authorize?${new URLSearchParams({ response_type: "code", client_id, redirect_uri: REDIRECT, state: "s1", code_challenge: await sha256Base64Url("x".repeat(50)), code_challenge_method: "S256", resource: `${BASE}/mcp` })}`);
    const html = await page.text();
    const res = await post("/authorize", cookieOf(page), { csrf: hidden(html, "csrf"), state: hidden(html, "state"), decision: "deny" });
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("error")).toBe("access_denied");
    expect(loc.searchParams.get("state")).toBe("s1");
  });

  it("refuses a forged approval: wrong CSRF, missing cookie, or approval before sign-in", async () => {
    const reg = await worker("/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Claude", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" }) });
    const { client_id } = (await reg.json()) as { client_id: string };
    const page = await worker(`/authorize?${new URLSearchParams({ response_type: "code", client_id, redirect_uri: REDIRECT, state: "s2", code_challenge: await sha256Base64Url("y".repeat(50)), code_challenge_method: "S256", resource: `${BASE}/mcp` })}`);
    const html = await page.text();
    const fields = { csrf: hidden(html, "csrf"), state: hidden(html, "state") };
    expect((await post("/authorize", cookieOf(page), { ...fields, csrf: "forged", decision: "approve" })).status).toBe(403);
    expect((await post("/authorize", "", { ...fields, decision: "approve" })).status).toBe(403);
    const unsigned = await post("/authorize", cookieOf(page), { ...fields, decision: "approve" }); // not signed in yet
    expect(unsigned.status).toBe(400);
    expect(await unsigned.text()).toMatch(/sign in/i);
    // wrong/expired email codes are refused and rate limited
    const wrong = await post("/authorize/email/verify", cookieOf(page), { ...fields, email: "sam@example.test", code: "000000" });
    expect(await wrong.text()).toMatch(/did not work/);
  });

  it("does not reveal whether an email has a Mike account", async () => {
    const reg = await worker("/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Claude", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" }) });
    const { client_id } = (await reg.json()) as { client_id: string };
    mock.addUser("real@example.test");
    const outcomes: string[] = [];
    for (const email of ["real@example.test", "nobody@example.test"]) {
      const page = await worker(`/authorize?${new URLSearchParams({ response_type: "code", client_id, redirect_uri: REDIRECT, state: "s3", code_challenge: await sha256Base64Url("z".repeat(50)), code_challenge_method: "S256", resource: `${BASE}/mcp` })}`);
      const html = await page.text();
      const res = await post("/authorize/email/start", cookieOf(page), { csrf: hidden(html, "csrf"), state: hidden(html, "state"), email });
      outcomes.push(`${res.status}:${/name="code"/.test(await res.text())}`);
    }
    expect(outcomes[0]).toBe(outcomes[1]);
  });
});

async function connectReadOnly() {
  const { token } = await connect("diary:read", "ro@example.test");
  return token;
}

describe("token lifetime and the standing GET stream", () => {
  it("issues access tokens for one day, the Free-plan KV trade-off in src/index.ts", async () => {
    const { token } = await connect();
    expect(token.expires_in).toBe(60 * 60 * 24);
  });

  it("an authorised GET /mcp is 405 with Allow: POST, DELETE, and never reaches the Durable Object", async () => {
    const { token } = await connect();
    const res = await worker("/mcp", { method: "GET", headers: { authorization: `Bearer ${token.access_token}`, accept: "text/event-stream" } });
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST, DELETE");
  });

  it("an unauthenticated GET /mcp still gets the 401 discovery challenge", async () => {
    const res = await worker("/mcp", { method: "GET" });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toMatch(/resource_metadata/);
  });
});
