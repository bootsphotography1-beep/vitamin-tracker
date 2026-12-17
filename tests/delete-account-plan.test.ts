// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { handleRequest, type FetchLike } from "../supabase/functions/delete-account/index.ts";
import {
  OWNED_TABLES,
  correlationId,
  runAccountDeletion,
  type DeletionDb,
  type StepOutcome,
  type UserLookup,
} from "../supabase/functions/delete-account/plan.ts";

/* M2-D2 · server side of in-app account deletion: the pure plan (fake DB) and the HTTP handler (fake fetch).
 * No Supabase, no Docker, no secrets. */

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "99999999-9999-4999-8999-999999999999";

interface FakeOptions {
  user?: UserLookup;
  failAt?: string;
  missing?: string[];
  authFails?: boolean;
}

function fakeDb(options: FakeOptions = {}) {
  const events: string[] = [];
  const logs: string[] = [];
  const seenUsers: string[] = [];
  const db: DeletionDb = {
    async getUser() {
      events.push("getUser");
      return options.user ?? { kind: "user", id: OWNER };
    },
    async deleteRows(table, column, userId): Promise<StepOutcome> {
      events.push(`delete:${table}`);
      seenUsers.push(userId);
      expect(column).toBe(OWNED_TABLES.find((t) => t.table === table)?.column);
      if (options.missing?.includes(table)) return { status: "missing" };
      if (options.failAt === table) return { status: "error", code: "http_500" };
      return { status: "ok" };
    },
    async detachRows(table, column, userId): Promise<StepOutcome> {
      events.push(`detach:${table}`);
      seenUsers.push(userId);
      expect(column).toBe(OWNED_TABLES.find((t) => t.table === table)?.column);
      if (options.missing?.includes(table)) return { status: "missing" };
      if (options.failAt === table) return { status: "error", code: "http_500" };
      return { status: "ok" };
    },
    async beginJob() {
      events.push("beginJob");
    },
    async failJob(_userId, code) {
      events.push(`failJob:${code}`);
    },
    async deleteAuthUser(userId) {
      events.push("deleteAuthUser");
      seenUsers.push(userId);
      return options.authFails ? { status: "error", code: "http_500" } : { status: "ok" };
    },
  };
  return { db, events, logs, seenUsers, log: (message: string, fields: Record<string, unknown>) => logs.push(`${message} ${JSON.stringify(fields)}`) };
}

describe("runAccountDeletion (pure plan)", () => {
  it("clears every owned table, in order, then deletes the auth user LAST", async () => {
    const fake = fakeDb();
    const result = await runAccountDeletion("jwt", fake.db, { log: fake.log });
    expect(result).toMatchObject({ ok: true, status: "deleted" });
    const steps = fake.events.filter((e) => /^(delete|detach):/.test(e)).map((e) => e.split(":")[1]);
    expect(steps).toEqual(OWNED_TABLES.map((t) => t.table));
    expect(fake.events[0]).toBe("getUser");
    expect(fake.events[fake.events.length - 1]).toBe("deleteAuthUser");
    expect(fake.events.indexOf("deleteAuthUser")).toBeGreaterThan(fake.events.lastIndexOf(`delete:${OWNED_TABLES[OWNED_TABLES.length - 1].table}`) - 1);
    expect(new Set(fake.seenUsers)).toEqual(new Set([OWNER]));
  });

  it("deletes health data and detaches (not deletes) the shared label and audit rows", () => {
    const byTable = Object.fromEntries(OWNED_TABLES.map((t) => [t.table, t.action]));
    for (const table of ["diary_entries", "diary_days", "diary_day_totals", "custom_foods", "profiles", "preferences", "consents", "guest_migrations", "recommendation_responses", "account_documents", "food_suggestions", "reminder_schedules"]) {
      expect(byTable[table], table).toBe("delete");
    }
    expect(byTable.barcode_label_submissions).toBe("detach");
    expect(byTable.audit_log).toBe("detach");
  });

  it("children are cleared before their parents", () => {
    const order = OWNED_TABLES.map((t) => t.table);
    const before = (child: string, parent: string) => expect(order.indexOf(child), `${child} < ${parent}`).toBeLessThan(order.indexOf(parent));
    before("reminder_outbox_attempts", "reminder_outbox");
    before("reminder_outbox", "reminder_occurrences");
    before("reminder_occurrences", "reminder_meals");
    before("reminder_meals", "reminder_schedules");
    before("reminder_outbox", "reminder_plans");
    before("diary_entries", "diary_days");
    before("diary_day_totals", "diary_days");
    before("recommendation_responses", "diary_days");
  });

  it("tolerates tables that are not deployed (migrations 005 / 007 / 008 / 202612060001 not applied)", async () => {
    const missing = OWNED_TABLES.filter((t) => /^reminder_|^account_documents|^barcode_|^food_suggestions/.test(t.table)).map((t) => t.table);
    const fake = fakeDb({ missing });
    const result = await runAccountDeletion("jwt", fake.db);
    expect(result).toMatchObject({ ok: true, status: "deleted", skipped: missing });
    expect(fake.events[fake.events.length - 1]).toBe("deleteAuthUser");
  });

  it("a failing step stops BEFORE the auth user is touched, records a PII-free code and reports partial", async () => {
    const fake = fakeDb({ failAt: "diary_entries" });
    const result = await runAccountDeletion("jwt", fake.db, { log: fake.log });
    expect(result).toMatchObject({ ok: false, error: "partial_failure", failedStep: "diary_entries" });
    expect(fake.events).not.toContain("deleteAuthUser");
    expect(fake.events).toContain("failJob:diary_entries:http_500");
    expect(fake.events).not.toContain("delete:diary_days");
  });

  it("is idempotent: the retry after a partial failure completes", async () => {
    const first = fakeDb({ failAt: "custom_foods" });
    expect(await runAccountDeletion("jwt", first.db)).toMatchObject({ ok: false, error: "partial_failure" });
    const retry = fakeDb();
    expect(await runAccountDeletion("jwt", retry.db)).toMatchObject({ ok: true, status: "deleted" });
    expect(retry.events[retry.events.length - 1]).toBe("deleteAuthUser");
  });

  it("an auth-user delete failure after every table was cleared is retryable", async () => {
    const fake = fakeDb({ authFails: true });
    const result = await runAccountDeletion("jwt", fake.db);
    expect(result).toMatchObject({ ok: false, error: "auth_delete_failed" });
    expect(fake.events).toContain("failJob:auth_user:http_500");
  });

  it("a second call for an already-deleted user returns a clear result and touches nothing", async () => {
    const fake = fakeDb({ user: { kind: "gone" } });
    const result = await runAccountDeletion("jwt", fake.db);
    expect(result).toEqual({ ok: true, status: "already_deleted", cleared: [], skipped: [] });
    expect(fake.events).toEqual(["getUser"]);
  });

  it("rejects an unauthorized token and an unreachable auth service without deleting anything", async () => {
    const bad = fakeDb({ user: { kind: "unauthorized" } });
    expect(await runAccountDeletion("jwt", bad.db)).toEqual({ ok: false, error: "unauthorized" });
    expect(bad.events).toEqual(["getUser"]);
    const down = fakeDb({ user: { kind: "error" } });
    expect(await runAccountDeletion("jwt", down.db)).toEqual({ ok: false, error: "auth_unavailable" });
    expect(down.events).toEqual(["getUser"]);
  });

  it("logs carry only an opaque correlation id: no user id, no email, no token", async () => {
    const fake = fakeDb();
    await runAccountDeletion("secret-jwt-value", fake.db, { log: fake.log });
    const text = fake.logs.join("\n");
    expect(text).toContain(await correlationId(OWNER));
    expect(text).not.toContain(OWNER);
    expect(text).not.toContain("secret-jwt-value");
    expect(text).not.toMatch(/@/);
    const failing = fakeDb({ failAt: "profiles" });
    await runAccountDeletion("secret-jwt-value", failing.db, { log: failing.log });
    expect(failing.logs.join("\n")).not.toContain(OWNER);
  });
});

describe("migration coverage guard", () => {
  it("every table with a column referencing auth.users is in the plan (or is the job table)", () => {
    const dir = resolve(process.cwd(), "supabase/migrations");
    const found = new Set<string>();
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql"))) {
      const sql = readFileSync(resolve(dir, file), "utf8").replace(/--.*$/gm, "");
      const chunks = sql.split(/create table (?:if not exists )?public\./i).slice(1);
      for (const chunk of chunks) {
        const table = /^(\w+)/.exec(chunk)?.[1];
        const body = chunk.split(/\n\);/)[0];
        for (const m of body.matchAll(/^\s*(\w+)\s+uuid[^,\n]*references\s+auth\.users/gim)) {
          if (table) found.add(`${table}.${m[1]}`);
        }
      }
    }
    expect(found.size).toBeGreaterThan(10);
    const planned = new Set(OWNED_TABLES.map((t) => `${t.table}.${t.column}`));
    planned.add("account_deletion_jobs.user_id"); // cascades with the user; used for status only
    const missing = [...found].filter((entry) => !planned.has(entry));
    expect(missing).toEqual([]);
  });
});

/* ---------------------------------------------------------------- HTTP handler over a fake Supabase */

interface Recorded {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | undefined;
}

function fakeSupabase(options: { user?: "ok" | "gone" | "bad"; failTable?: string; missingTables?: string[] } = {}) {
  const calls: Recorded[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ method: String(init?.method ?? "GET"), url, headers, body: typeof init?.body === "string" ? init.body : undefined });
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.endsWith("/auth/v1/user")) {
      if (options.user === "bad") return json(401, { error_code: "bad_jwt" });
      if (options.user === "gone") return json(403, { error_code: "user_not_found" });
      return json(200, { id: OWNER, email: "person@example.com", app_metadata: { provider: "apple" } });
    }
    if (url.includes("/auth/v1/admin/users/")) return json(200, {});
    if (url.includes("/rest/v1/account_deletion_jobs")) return String(init?.method) === "GET" ? json(200, []) : json(201, {});
    const table = /\/rest\/v1\/(\w+)/.exec(url)?.[1] ?? "";
    if (options.missingTables?.includes(table)) return json(404, { code: "PGRST205", message: "Could not find the table" });
    if (options.failTable === table) return json(500, { message: "boom" });
    return new Response(null, { status: 204 });
  };
  return { calls, fetchImpl };
}

const ENV = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-key-secret",
};

function post(body?: unknown, headers: Record<string, string> = { authorization: "Bearer user.jwt.token" }): Request {
  return new Request("https://project.supabase.co/functions/v1/delete-account", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("delete-account handler", () => {
  it("identifies the caller from the verified token only: a user id in the body is ignored", async () => {
    const supabase = fakeSupabase();
    const logs: string[] = [];
    const response = await handleRequest(post({ user_id: OTHER, userId: OTHER, owner_id: OTHER }), {
      env: ENV,
      fetch: supabase.fetchImpl,
      log: (m, f) => logs.push(`${m} ${JSON.stringify(f)}`),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, status: "deleted" });
    expect(supabase.calls.some((c) => c.url.includes(OTHER) || (c.body ?? "").includes(OTHER))).toBe(false);
    const deletes = supabase.calls.filter((c) => c.method === "DELETE");
    expect(deletes.length).toBeGreaterThan(10);
    expect(deletes.slice(0, -1).every((c) => c.url.includes(`=eq.${OWNER}`))).toBe(true);
    expect(logs.join("\n")).not.toContain(OWNER);
  });

  it("verifies the token against /auth/v1/user and deletes the auth user last through the admin API", async () => {
    const supabase = fakeSupabase();
    await handleRequest(post(), { env: ENV, fetch: supabase.fetchImpl, log: () => {} });
    expect(supabase.calls[0].url).toBe("https://project.supabase.co/auth/v1/user");
    expect(supabase.calls[0].headers.authorization).toBe("Bearer user.jwt.token");
    expect(supabase.calls[0].headers.apikey).toBe("anon-key");
    const last = supabase.calls[supabase.calls.length - 1];
    expect(last.method).toBe("DELETE");
    expect(last.url).toBe(`https://project.supabase.co/auth/v1/admin/users/${OWNER}`);
    expect(last.headers.authorization).toBe("Bearer service-role-key-secret");
    expect(JSON.parse(last.body ?? "{}")).toEqual({ should_soft_delete: false });
    const tables = supabase.calls.map((c) => /\/rest\/v1\/(\w+)\?/.exec(c.url)?.[1]).filter((t): t is string => !!t && t !== "account_deletion_jobs");
    expect(tables).toEqual(OWNED_TABLES.map((t) => t.table));
  });

  it("detaches barcode submissions and audit rows instead of deleting them", async () => {
    const supabase = fakeSupabase();
    await handleRequest(post(), { env: ENV, fetch: supabase.fetchImpl, log: () => {} });
    const barcode = supabase.calls.find((c) => c.url.includes("/rest/v1/barcode_label_submissions"));
    expect(barcode?.method).toBe("PATCH");
    expect(JSON.parse(barcode?.body ?? "{}")).toEqual({ submitted_by: null });
    const audit = supabase.calls.find((c) => c.url.includes("/rest/v1/audit_log"));
    expect(audit?.method).toBe("PATCH");
    expect(JSON.parse(audit?.body ?? "{}")).toEqual({ actor_id: null });
  });

  it("skips tables missing remotely (PGRST205) and still deletes the account", async () => {
    const supabase = fakeSupabase({ missingTables: ["reminder_outbox", "account_documents", "barcode_label_submissions"] });
    const response = await handleRequest(post(), { env: ENV, fetch: supabase.fetchImpl, log: () => {} });
    expect(response.status).toBe(200);
    expect(supabase.calls[supabase.calls.length - 1].url).toContain("/auth/v1/admin/users/");
  });

  it("build 152 ships without the food_suggestions table: its delete is skipped on PGRST205 and on 42P01, and the account is still deleted", async () => {
    // Table absent, PostgREST schema-cache style.
    const cache = fakeSupabase({ missingTables: ["food_suggestions"] });
    const first = await handleRequest(post(), { env: ENV, fetch: cache.fetchImpl, log: () => {} });
    expect(first.status).toBe(200);
    expect(cache.calls.some((c) => c.url.includes("/rest/v1/food_suggestions"))).toBe(true); // it was attempted, then skipped
    expect(cache.calls[cache.calls.length - 1].url).toContain("/auth/v1/admin/users/");
    // Table absent, Postgres relation style (SQLSTATE 42P01, HTTP 400).
    const inner = fakeSupabase();
    const relation = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/rest/v1/food_suggestions")) {
        return new Response(JSON.stringify({ code: "42P01", message: 'relation "public.food_suggestions" does not exist' }), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      }
      return inner.fetchImpl(input, init);
    }) as typeof fetch;
    const second = await handleRequest(post(), { env: ENV, fetch: relation, log: () => {} });
    expect(second.status).toBe(200);
    expect(inner.calls[inner.calls.length - 1].url).toContain("/auth/v1/admin/users/");
  });

  it("answers 401 with no token and for a forged or expired one, deleting nothing", async () => {
    const noToken = fakeSupabase();
    const missing = await handleRequest(post(undefined, {}), { env: ENV, fetch: noToken.fetchImpl, log: () => {} });
    expect(missing.status).toBe(401);
    expect(noToken.calls).toHaveLength(0);
    const forged = fakeSupabase({ user: "bad" });
    const response = await handleRequest(post(), { env: ENV, fetch: forged.fetchImpl, log: () => {} });
    expect(response.status).toBe(401);
    expect(forged.calls.filter((c) => c.method !== "GET")).toHaveLength(0);
  });

  it("a repeat call with a still-valid token for an already-deleted user is a clear 200", async () => {
    const supabase = fakeSupabase({ user: "gone" });
    const response = await handleRequest(post(), { env: ENV, fetch: supabase.fetchImpl, log: () => {} });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, status: "already_deleted" });
    expect(supabase.calls).toHaveLength(1);
  });

  it("a failing table answers 502 partial, never touching the auth user, and never echoing internals", async () => {
    const supabase = fakeSupabase({ failTable: "diary_entries" });
    const response = await handleRequest(post(), { env: ENV, fetch: supabase.fetchImpl, log: () => {} });
    expect(response.status).toBe(502);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ ok: false, error: "partial_failure", partial: true });
    expect(JSON.stringify(body)).not.toContain("diary_entries");
    expect(supabase.calls.some((c) => c.url.includes("/auth/v1/admin/users/"))).toBe(false);
  });

  it("503s without a service role key, 405s on GET, answers CORS preflight, and never leaks the key", async () => {
    const supabase = fakeSupabase();
    const noKey = await handleRequest(post(), { env: { SUPABASE_URL: ENV.SUPABASE_URL }, fetch: supabase.fetchImpl, log: () => {} });
    expect(noKey.status).toBe(503);
    const get = await handleRequest(new Request("https://x.test/", { method: "GET" }), { env: ENV, fetch: supabase.fetchImpl });
    expect(get.status).toBe(405);
    const options = await handleRequest(new Request("https://x.test/", { method: "OPTIONS", headers: { origin: "https://app.example" } }), { env: ENV, fetch: supabase.fetchImpl });
    expect(options.status).toBe(204);
    expect(options.headers.get("access-control-allow-methods")).toContain("POST");
    const ok = await handleRequest(post(), { env: ENV, fetch: supabase.fetchImpl, log: () => {} });
    expect(await ok.text()).not.toContain("service-role-key-secret");
  });
});
