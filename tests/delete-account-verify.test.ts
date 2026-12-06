import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleRequest } from "../supabase/functions/delete-account/index.ts";
import { OWNED_TABLES } from "../supabase/functions/delete-account/plan.ts";

/* D2-TEST · independent verification of the `delete-account` Edge Function.
 *
 * Everything runs against an in-memory fake of the two Supabase surfaces the function talks to
 * (GoTrue /auth/v1/* and PostgREST /rest/v1/*). No network, no account, no deploy.
 * The fake deliberately does NOT cascade on auth-user delete, so a row only disappears when the
 * function's own explicit step removed it. FINDING comments mark defects found by these tests. */

const SERVICE_KEY = "service-role-test-value-not-real";
const ANON_KEY = "anon-test-value-not-real";
const BASE = "https://fake-project.test";
const ENV = { SUPABASE_URL: BASE, SUPABASE_ANON_KEY: ANON_KEY, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY };
const FN_URL = "https://fn.test/functions/v1/delete-account";

const USER_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const USER_B = "bbbbbbbb-0000-4000-8000-00000000000b";
const EMAIL_A = "alice.private@example.test";
const TOKEN_A = "token-alice-valid";
const TOKEN_B = "token-bob-valid";

interface FakeState {
  users: Map<string, { email: string }>;
  tokens: Map<string, { userId: string; expired: boolean }>;
  tables: Map<string, Record<string, unknown>[]>;
  /** Tables that do not exist remotely (PostgREST PGRST205). */
  missing: Set<string>;
  /** One-shot failures: table name (or "auth_user") -> HTTP status for the next attempt only. */
  failOnce: Map<string, number>;
  /** GoTrue /auth/v1/user outage: HTTP status returned for every lookup when set. */
  lookupOutage: number | null;
  jobs: Record<string, unknown>[];
  /** Ordered record of every outbound call: "METHOD /path". */
  calls: string[];
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function freshState(): FakeState {
  return {
    users: new Map([
      [USER_A, { email: EMAIL_A }],
      [USER_B, { email: "bob.private@example.test" }],
    ]),
    tokens: new Map([
      [TOKEN_A, { userId: USER_A, expired: false }],
      [TOKEN_B, { userId: USER_B, expired: false }],
      ["token-alice-expired", { userId: USER_A, expired: true }],
    ]),
    tables: new Map(),
    missing: new Set(),
    failOnce: new Map(),
    lookupOutage: null,
    jobs: [],
    calls: [],
  };
}

/** Seed one row per owned table for each of two users, so cross-user leakage is visible. */
function seedOwnedRows(state: FakeState) {
  for (const step of OWNED_TABLES) {
    const rows = state.tables.get(step.table) ?? [];
    rows.push({ _key: `${step.table}-a`, [step.column]: USER_A }, { _key: `${step.table}-b`, [step.column]: USER_B });
    state.tables.set(step.table, rows);
  }
}

function fakeFetch(state: FakeState) {
  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    state.calls.push(`${method} ${url.pathname}`);

    if (url.pathname === "/auth/v1/user" && method === "GET") {
      if (state.lookupOutage !== null) return json(state.lookupOutage, { msg: "auth down" });
      const bearer = (headers.get("authorization") ?? "").replace(/^Bearer /, "");
      const token = state.tokens.get(bearer);
      if (!token || token.expired) return json(401, { code: 401, error_code: "bad_jwt", msg: "invalid or expired token" });
      const user = state.users.get(token.userId);
      if (!user) return json(403, { code: 403, error_code: "user_not_found", msg: "User not found" });
      return json(200, { id: token.userId, email: user.email });
    }

    const admin = /^\/auth\/v1\/admin\/users\/([^/]+)$/.exec(url.pathname);
    if (admin && method === "DELETE") {
      if (headers.get("apikey") !== SERVICE_KEY) return json(401, { msg: "not service role" });
      const once = state.failOnce.get("auth_user");
      if (once) {
        state.failOnce.delete("auth_user");
        return json(once, { msg: "auth delete failed" });
      }
      const id = decodeURIComponent(admin[1]);
      if (!state.users.has(id)) return json(404, { msg: "not found" });
      state.users.delete(id);
      return new Response(null, { status: 200 });
    }

    const rest = /^\/rest\/v1\/([^/]+)$/.exec(url.pathname);
    if (rest) {
      const table = decodeURIComponent(rest[1]);
      if (headers.get("apikey") !== SERVICE_KEY) return json(401, { message: "anon may not write" });
      if (table === "account_deletion_jobs") return jobsRoute(state, url, method, init);
      if (state.missing.has(table)) {
        return json(404, { code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache` });
      }
      const once = state.failOnce.get(table);
      if (once) {
        state.failOnce.delete(table);
        return json(once, { code: "XX000", message: "transient" });
      }
      const [column, rawFilter] = [...url.searchParams.entries()][0] ?? ["", ""];
      const value = rawFilter.replace(/^eq\./, "");
      const rows = state.tables.get(table) ?? [];
      state.tables.set(table, rows);
      if (method === "DELETE") {
        state.tables.set(table, rows.filter((row) => String(row[column]) !== value));
        return new Response(null, { status: 204 });
      }
      if (method === "PATCH") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        for (const row of rows) if (String(row[column]) === value) Object.assign(row, body);
        return new Response(null, { status: 204 });
      }
      return json(405, { message: "unsupported in fake" });
    }

    return json(404, { message: "unknown route" });
  };
}

function jobsRoute(state: FakeState, url: URL, method: string, init?: RequestInit): Response {
  if (method === "GET") {
    const userId = url.searchParams.get("user_id")?.replace(/^eq\./, "") ?? "";
    const rows = state.jobs.filter((job) => job.user_id === userId && job.status !== "completed");
    return json(200, rows.slice(0, 1).map((job) => ({ id: job.id })));
  }
  if (method === "POST") {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    state.jobs.push({ id: `job-${state.jobs.length + 1}`, ...body });
    return new Response(null, { status: 201 });
  }
  if (method === "PATCH") {
    const id = url.searchParams.get("id")?.replace(/^eq\./, "");
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    for (const job of state.jobs) {
      const scoped = id ? job.id === id : job.user_id === url.searchParams.get("user_id")?.replace(/^eq\./, "");
      if (scoped) Object.assign(job, body);
    }
    return new Response(null, { status: 204 });
  }
  return json(405, {});
}

function request(token: string | null, options: { method?: string; body?: string; headers?: Record<string, string>; search?: string } = {}) {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  return new Request(`${FN_URL}${options.search ?? ""}`, {
    method: options.method ?? "POST",
    headers,
    body: options.body,
  });
}

/** happy-dom's Request drops the forbidden `origin` header, so CORS cases use a minimal request shape. */
function corsRequest(method: string, origin?: string): Request {
  const headers = new Map<string, string>();
  if (origin) headers.set("origin", origin);
  return { method, url: FN_URL, headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null } } as unknown as Request;
}

function rowsOf(state: FakeState, table: string): Record<string, unknown>[] {
  return state.tables.get(table) ?? [];
}

/** A row still "belongs" to a user if its owner column holds that user's id. */
function ownedBy(state: FakeState, userId: string): Array<{ table: string; column: string }> {
  const left: Array<{ table: string; column: string }> = [];
  for (const step of OWNED_TABLES) {
    if (rowsOf(state, step.table).some((row) => row[step.column] === userId)) left.push({ table: step.table, column: step.column });
  }
  return left;
}

let state: FakeState;
let logs: Array<{ message: string; fields: Record<string, unknown> }>;
let consoleOut: string[];

async function run(req: Request, env: Record<string, string | undefined> = ENV) {
  const res = await handleRequest(req, {
    env,
    fetch: fakeFetch(state),
    log: (message, fields) => logs.push({ message, fields }),
  });
  const text = await res.text();
  return { res, status: res.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : null, text };
}

beforeEach(() => {
  state = freshState();
  seedOwnedRows(state);
  logs = [];
  consoleOut = [];
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void consoleOut.push(args.map(String).join(" ")));
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void consoleOut.push(args.map(String).join(" ")));
});

afterEach(() => {
  vi.restoreAllMocks();
});

/* ------------------------------------------------------------------ identity */

describe("delete-account · identity comes only from the verified token", () => {
  it("deletes only the token's user when the body, query and headers all name another user", async () => {
    const { status, body } = await run(
      request(TOKEN_A, {
        body: JSON.stringify({ user_id: USER_B, userId: USER_B, sub: USER_B }),
        search: `?user_id=${USER_B}`,
        headers: { "content-type": "application/json", "x-user-id": USER_B, "x-forwarded-user": USER_B },
      }),
    );
    expect(status).toBe(200);
    expect(body?.status).toBe("deleted");
    // Alice's rows are gone (or detached); every one of Bob's rows is untouched and Bob still exists.
    expect(ownedBy(state, USER_A)).toEqual([]);
    expect(state.users.has(USER_B)).toBe(true);
    for (const step of OWNED_TABLES) {
      const bobRows = rowsOf(state, step.table).filter((row) => row._key === `${step.table}-b`);
      expect(bobRows.length, step.table).toBe(1);
      expect(bobRows[0][step.column], step.table).toBe(USER_B);
    }
  });

  it("a missing Authorization header is 401: no GoTrue lookup, no writes", async () => {
    const before = JSON.stringify([...state.tables.entries()]);
    const { status, body } = await run(request(null));
    expect(status).toBe(401);
    expect(body?.error).toBe("unauthorized");
    expect(state.calls).toEqual([]);
    expect(JSON.stringify([...state.tables.entries()])).toBe(before);
  });

  it.each([
    ["an unknown (forged) token", TOKEN_A + "-forged"],
    ["an expired token", "token-alice-expired"],
    ["a malformed bearer value", "not a jwt!!"],
  ])("%s is 401 and nothing is deleted", async (_label, token) => {
    const before = JSON.stringify([...state.tables.entries()]);
    const { status, body } = await run(request(token));
    expect(status).toBe(401);
    expect(body?.ok).toBe(false);
    expect(JSON.stringify([...state.tables.entries()])).toBe(before);
    expect(state.users.has(USER_A)).toBe(true);
    // Only the identity lookup was attempted; no REST or admin write followed it.
    expect(state.calls.every((call) => call.endsWith("/auth/v1/user") || !call.includes("DELETE") && !call.includes("PATCH"))).toBe(true);
  });

  it("an auth-service outage on the identity lookup is 503 auth_unavailable and deletes nothing", async () => {
    state.lookupOutage = 500;
    const before = JSON.stringify([...state.tables.entries()]);
    const { status, body } = await run(request(TOKEN_A));
    expect(status).toBe(503);
    expect(body?.error).toBe("auth_unavailable");
    expect(JSON.stringify([...state.tables.entries()])).toBe(before);
    expect(state.users.has(USER_A)).toBe(true);
  });

  it("a missing service-role key is 503 not_configured and nothing is called", async () => {
    const { status, body } = await run(request(TOKEN_A), { ...ENV, SUPABASE_SERVICE_ROLE_KEY: "" });
    expect(status).toBe(503);
    expect(body?.error).toBe("not_configured");
    expect(state.calls).toEqual([]);
  });

  it("only POST deletes; other methods are 405 and OPTIONS preflight is 204 without auth", async () => {
    const get = await run(request(TOKEN_A, { method: "GET" }));
    expect(get.status).toBe(405);
    const preflight = await run(new Request(FN_URL, { method: "OPTIONS" }));
    expect(preflight.status).toBe(204);
    expect(state.calls).toEqual([]);
  });
});

/* ------------------------------------------------------------------ coverage */

const REPO = process.cwd();
const MIGRATIONS_DIR = `${resolve(REPO, "supabase/migrations")}/`;
const FUNCTION_DIR = resolve(REPO, "supabase/functions/delete-account");

/** Accounts-owned columns the function must handle. */
const USER_COLUMNS = new Set(["owner_id", "user_id", "submitted_by", "actor_id"]);

/** Tables that link to auth.users but are handled outside OWNED_TABLES on purpose. */
const DELIBERATELY_EXCLUDED: Record<string, string> = {
  account_deletion_jobs: "cascades with the user; status only (plan.ts documents this)",
};

function migrationTables(): Map<string, { columns: Set<string>; refs: Set<string> }> {
  const out = new Map<string, { columns: Set<string>; refs: Set<string> }>();
  for (const file of readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith(".sql")).sort()) {
    const sql = readFileSync(`${MIGRATIONS_DIR}${file}`, "utf8").replace(/--[^\n]*/g, "");
    const blocks = sql.split(/create table (?:if not exists )?/i).slice(1);
    for (const block of blocks) {
      const name = /^(?:public\.)?(\w+)/.exec(block)?.[1];
      if (!name) continue;
      const entry = out.get(name) ?? { columns: new Set<string>(), refs: new Set<string>() };
      const body = block.slice(0, block.indexOf(");") >= 0 ? block.indexOf(");") : block.length);
      for (const line of body.split("\n")) {
        const column = /^\s+(\w+)\s+(uuid|text|bigint|int|timestamptz|jsonb|boolean|numeric|date|integer)\b/i.exec(line)?.[1];
        if (column && (USER_COLUMNS.has(column) || /references auth\.users/i.test(line))) entry.columns.add(column);
        if (/references auth\.users/i.test(line) && /^\s+id\s/.test(line)) entry.columns.add("id");
      }
      for (const ref of body.matchAll(/references public\.(\w+)/gi)) entry.refs.add(ref[1]);
      out.set(name, entry);
    }
  }
  return out;
}

describe("delete-account · coverage of every user-owned table in the migrations", () => {
  it("every (table, column) that links a row to a user in ANY migration is in OWNED_TABLES", () => {
    const found = migrationTables();
    // Sanity: the parser really sees the schema (a silent empty parse would make the check vacuous).
    expect(found.size).toBeGreaterThan(25);
    expect(found.get("reminder_outbox")?.columns.has("owner_id")).toBe(true);
    expect(found.get("barcode_label_submissions")?.columns.has("submitted_by")).toBe(true);
    expect(found.get("account_deletion_jobs")?.columns.has("user_id")).toBe(true);
    const planned = new Set(OWNED_TABLES.map((step) => `${step.table}.${step.column}`));
    const missing: string[] = [];
    for (const [table, { columns }] of found) {
      if (DELIBERATELY_EXCLUDED[table]) continue;
      for (const column of columns) {
        if (!planned.has(`${table}.${column}`)) missing.push(`${table}.${column}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("OWNED_TABLES names only tables and columns that exist in the migrations", () => {
    const found = migrationTables();
    const unknown = OWNED_TABLES.filter((step) => !found.get(step.table)?.columns.has(step.column)).map((s) => `${s.table}.${s.column}`);
    expect(unknown).toEqual([]);
  });

  it("the held migration 008 (account_documents) and food_suggestions are covered, and are skipped rather than failing while absent", async () => {
    expect(OWNED_TABLES.some((step) => step.table === "account_documents" && step.action === "delete")).toBe(true);
    expect(OWNED_TABLES.some((step) => step.table === "food_suggestions" && step.column === "owner_id" && step.action === "delete")).toBe(true);
    state.missing.add("account_documents");
    state.tables.delete("account_documents");
    state.missing.add("food_suggestions");
    state.tables.delete("food_suggestions");
    const { status, body } = await run(request(TOKEN_A));
    expect(status).toBe(200);
    expect(body?.status).toBe("deleted");
    expect(state.users.has(USER_A)).toBe(false);
  });
});

describe("delete-account · order of operations", () => {
  it("children are cleared before their parents, per the foreign keys in the migrations", () => {
    const found = migrationTables();
    const index = new Map(OWNED_TABLES.map((step, i) => [step.table, i] as const));
    const violations: string[] = [];
    let edges = 0;
    for (const [child, { refs }] of found) {
      if (!index.has(child)) continue;
      for (const parent of refs) {
        if (!index.has(parent)) continue;
        edges += 1;
        if ((index.get(child) ?? 0) > (index.get(parent) ?? 0)) violations.push(`${child} must go before ${parent}`);
      }
    }
    expect(edges).toBeGreaterThan(5); // the reminder and diary chains really were compared
    expect(violations).toEqual([]);
  });

  it("the auth user is deleted last, after every table step has succeeded", async () => {
    await run(request(TOKEN_A));
    const authIndex = state.calls.findIndex((call) => call.startsWith("DELETE /auth/v1/admin/users/"));
    expect(authIndex).toBeGreaterThan(0);
    const lastRest = Math.max(...state.calls.map((call, i) => (call.includes("/rest/v1/") && !call.includes("account_deletion_jobs") ? i : -1)));
    expect(lastRest).toBeLessThan(authIndex);
    expect(authIndex).toBe(state.calls.length - 1);
  });
});

/* ------------------------------------------------------------------ idempotency and partial failure */

describe("delete-account · partial failure and retry", () => {
  it("a mid-run table failure is 502 partial, and the retry finishes the deletion", async () => {
    state.failOnce.set("diary_entries", 500);
    const first = await run(request(TOKEN_A));
    expect(first.status).toBe(502);
    expect(first.body?.partial).toBe(true);
    expect(state.users.has(USER_A)).toBe(true); // account still exists, so the client shows "try again"
    expect(ownedBy(state, USER_A).length).toBeGreaterThan(0);

    const retry = await run(request(TOKEN_A));
    expect(retry.status).toBe(200);
    expect(retry.body?.status).toBe("deleted");
    expect(ownedBy(state, USER_A)).toEqual([]);
    expect(state.users.has(USER_A)).toBe(false);
  });

  it("a failure of the auth-user delete after every table is cleared is 502, and the retry completes", async () => {
    state.failOnce.set("auth_user", 500);
    const first = await run(request(TOKEN_A));
    expect(first.status).toBe(502);
    expect(first.body?.error).toBe("auth_delete_failed");
    expect(ownedBy(state, USER_A)).toEqual([]);
    expect(state.users.has(USER_A)).toBe(true);

    const retry = await run(request(TOKEN_A));
    expect(retry.status).toBe(200);
    expect(state.users.has(USER_A)).toBe(false);
  });

  it("a second call after success answers already_deleted and makes no table writes", async () => {
    await run(request(TOKEN_A));
    const callsBefore = state.calls.length;
    const again = await run(request(TOKEN_A));
    expect(again.status).toBe(200);
    expect(again.body?.status).toBe("already_deleted");
    const newCalls = state.calls.slice(callsBefore);
    expect(newCalls.filter((call) => call.startsWith("DELETE") || call.startsWith("PATCH") || call.includes("admin"))).toEqual([]);
  });

  it("the run's status row never blocks deletion, even when the jobs table is down", async () => {
    state.failOnce.set("account_deletion_jobs", 500);
    const { status } = await run(request(TOKEN_A));
    expect(status).toBe(200);
    expect(state.users.has(USER_A)).toBe(false);
  });
});

/* ------------------------------------------------------------------ logs and secrets */

describe("delete-account · no PII or secrets in logs or responses", () => {
  it("success and failure paths never log or return the email, user id, token or service-role key", async () => {
    state.failOnce.set("diary_entries", 500);
    const failed = await run(request(TOKEN_A));
    const ok = await run(request(TOKEN_A));
    const forged = await run(request(TOKEN_B + "-forged"));
    const haystack = [
      JSON.stringify(logs),
      consoleOut.join("\n"),
      failed.text,
      ok.text,
      forged.text,
    ].join("\n");
    for (const secret of [EMAIL_A, USER_A, TOKEN_A, SERVICE_KEY, "alice.private", "Bearer"]) {
      expect(haystack.includes(secret), secret).toBe(false);
    }
  });

  it("every console call in the function passes only fixed text or the opaque log fields", () => {
    const sources = ["index.ts", "plan.ts"].map((file) => readFileSync(resolve(FUNCTION_DIR, file), "utf8"));
    const calls = sources.flatMap((src) => src.split("\n").filter((line) => /console\.(log|error|warn|info)\(/.test(line)));
    expect(calls.length).toBeGreaterThan(0);
    for (const line of calls) {
      expect(/token|email|userId|user_id|jwt|serviceRoleKey|SERVICE/i.test(line.replace(/console\.\w+\(/, "")), line).toBe(false);
    }
  });

  it("the log fields are an opaque correlation id and counts, never the raw user id", async () => {
    await run(request(TOKEN_A));
    const started = logs.find((entry) => entry.message === "delete-account started");
    expect(started?.fields.cid).toMatch(/^[0-9a-f]{12}$/);
    expect(JSON.stringify(logs)).not.toContain(USER_A);
  });
});

/* ------------------------------------------------------------------ CORS */

describe("delete-account · CORS", () => {
  // D2-R2: with no allowlist, only the app's own origins are reflected (see DEFAULT_ALLOWED_ORIGINS in index.ts).
  it("with an Origin header from the app the response reflects that origin (never a wildcard)", async () => {
    for (const origin of ["capacitor://localhost", "ionic://localhost", "http://localhost:5173", "http://127.0.0.1:5173"]) {
      const { res } = await run(corsRequest("OPTIONS", origin));
      expect(res.headers.get("access-control-allow-origin")).toBe(origin);
      expect(res.headers.get("access-control-allow-origin")).not.toBe("*");
    }
  });

  it("the wildcard is used only for a request that carries no Origin (non-browser callers)", async () => {
    const { res } = await run(corsRequest("OPTIONS"));
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("with DELETE_ACCOUNT_ALLOWED_ORIGINS set, an unlisted origin gets the first allowed origin, not its own", async () => {
    const env = { ...ENV, DELETE_ACCOUNT_ALLOWED_ORIGINS: "https://app.example, https://other.example" };
    const { res } = await run(corsRequest("OPTIONS", "https://evil.example"), env);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://app.example");
  });

  // FINDING (low): with no allowlist configured the default reflects ANY Origin. The endpoint authenticates with a
  // Bearer token (no cookies), so this is not a credential-leak by itself, but a deployment that forgets to set
  // DELETE_ACCOUNT_ALLOWED_ORIGINS accepts cross-origin deletion calls from every site that obtained a token.
  // Expected: the default does not allow an arbitrary origin. Actual: it echoes `https://evil.example`.
  it("FINDING (low) · default CORS does not echo an arbitrary origin when no allowlist is set", async () => {
    const { res } = await run(corsRequest("OPTIONS", "https://evil.example"));
    expect(res.headers.get("access-control-allow-origin")).not.toBe("https://evil.example");
  });
});

/* ------------------------------------------------------------------ SIWA claim in D2.md (static) */

describe("delete-account · Sign in with Apple reasoning in D2.md", () => {
  // FINDING (medium, App Review note): D2.md says "the native flow never obtains [an Apple refresh token]: the app
  // only forwards the identityToken", and proposes sending `authorizationCode` at delete time. But the native
  // plugin contract already declares `authorizationCode` (src/lib/nativeAuth.ts), and AuthContext discards it.
  // Apple's authorization code is single-use and short-lived (about 5 minutes), so it cannot be kept until a
  // later deletion. Expected: the sign-in path exchanges it (or stores what revocation needs) at sign-in time.
  // Actual: it is dropped, so Apple tokens can never be revoked on delete.
  it("FINDING (medium) · the sign-in path keeps the Apple authorizationCode for later revocation", () => {
    const nativeAuth = readFileSync(resolve(REPO, "src/lib/nativeAuth.ts"), "utf8");
    const authContext = readFileSync(resolve(REPO, "src/state/AuthContext.tsx"), "utf8");
    expect(nativeAuth).toMatch(/authorizationCode: string/);
    expect(authContext).toMatch(/authorizationCode/);
  });
});
