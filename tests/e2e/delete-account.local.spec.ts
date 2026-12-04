import { expect, test, type APIRequestContext } from "@playwright/test";

/**
 * M2-D2 · real account deletion against a LOCAL Supabase stack (never a hosted project).
 *
 * Skipped unless E2E_LOCAL_SUPABASE=1. It needs Docker for `supabase start`, plus:
 *
 *   supabase start
 *   supabase functions serve delete-account --env-file <(supabase status -o env)   # or a local .env file
 *   eval "$(supabase status -o env | sed 's/^/export /')"        # exposes API_URL, ANON_KEY, SERVICE_ROLE_KEY
 *   E2E_LOCAL_SUPABASE=1 \
 *   E2E_SUPABASE_URL="$API_URL" E2E_SUPABASE_ANON_KEY="$ANON_KEY" E2E_SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" \
 *   E2E_PORT=5402 E2E_OUTPUT_DIR=test-results/pw-D2 npx playwright test tests/e2e/delete-account.local.spec.ts
 *
 * The keys come from the environment only. The spec refuses any URL that is not localhost / 127.0.0.1.
 * Not run on the machine that wrote it: Docker is absent there.
 */

const ENABLED = process.env.E2E_LOCAL_SUPABASE === "1";
const URL_BASE = (process.env.E2E_SUPABASE_URL ?? "http://127.0.0.1:54321").replace(/\/+$/, "");
const ANON = process.env.E2E_SUPABASE_ANON_KEY ?? "";
const SERVICE = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY ?? "";

test.describe("delete-account against local Supabase", () => {
  test.skip(!ENABLED, "set E2E_LOCAL_SUPABASE=1 (needs Docker + `supabase start` + `supabase functions serve delete-account`)");
  test.skip(ENABLED && (!ANON || !SERVICE), "E2E_SUPABASE_ANON_KEY and E2E_SUPABASE_SERVICE_ROLE_KEY are required");

  test.beforeAll(() => {
    const host = new URL(URL_BASE).hostname;
    if (host !== "localhost" && host !== "127.0.0.1") throw new Error("refusing to run against a non-local Supabase");
  });

  const admin = { apikey: SERVICE, authorization: `Bearer ${SERVICE}`, "content-type": "application/json" };

  async function createUser(request: APIRequestContext, label: string) {
    const email = `delete-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
    const password = `Pw-${Math.random().toString(36).slice(2)}-Aa1`;
    const created = await request.post(`${URL_BASE}/auth/v1/admin/users`, { headers: admin, data: { email, password, email_confirm: true } });
    expect(created.ok()).toBeTruthy();
    const { id } = (await created.json()) as { id: string };
    const session = await signIn(request, email, password);
    expect(session.status).toBe(200);
    return { id, email, password, accessToken: session.accessToken };
  }

  async function signIn(request: APIRequestContext, email: string, password: string) {
    const response = await request.post(`${URL_BASE}/auth/v1/token?grant_type=password`, {
      headers: { apikey: ANON, "content-type": "application/json" },
      data: { email, password },
    });
    const body = (await response.json()) as { access_token?: string };
    return { status: response.status(), accessToken: body.access_token ?? "" };
  }

  async function seed(request: APIRequestContext, userId: string) {
    const insert = async (table: string, rows: object) => {
      const response = await request.post(`${URL_BASE}/rest/v1/${table}`, { headers: { ...admin, prefer: "return=minimal" }, data: rows });
      expect(response.ok(), `seed ${table}: ${response.status()}`).toBeTruthy();
    };
    await insert("profiles", { id: userId, display_name: "E2E" });
    await insert("preferences", { user_id: userId, diet: "vegan" });
    await insert("consents", { user_id: userId, consent_type: "privacy", version: "e2e" });
    await insert("diary_days", { owner_id: userId, local_date: "2026-12-03", timezone: "Europe/London" });
    await insert("guest_migrations", { user_id: userId, client_migration_id: `e2e-${userId}` });
    await insert("audit_log", { actor_id: userId, action: "e2e.seed" });
    await insert("barcode_label_submissions", { gtin_upc: "12345678", submitted_by: userId, name: "E2E bar", serving_grams: 30, serving_label: "1 bar" });
  }

  async function count(request: APIRequestContext, table: string, column: string, userId: string) {
    const response = await request.get(`${URL_BASE}/rest/v1/${table}?${column}=eq.${userId}&select=${column}`, { headers: { ...admin, prefer: "count=exact" } });
    expect(response.ok(), `count ${table}`).toBeTruthy();
    return ((await response.json()) as unknown[]).length;
  }

  const OWNED: Array<[string, string]> = [
    ["profiles", "id"],
    ["preferences", "user_id"],
    ["consents", "user_id"],
    ["diary_days", "owner_id"],
    ["guest_migrations", "user_id"],
    ["account_deletion_jobs", "user_id"],
    ["audit_log", "actor_id"],
    ["barcode_label_submissions", "submitted_by"],
  ];

  async function call(request: APIRequestContext, token: string, body?: object) {
    return request.post(`${URL_BASE}/functions/v1/delete-account`, {
      headers: { apikey: ANON, authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body ? { data: body } : {}),
    });
  }

  test("deletes the user's rows and auth user, ignores a body user id, and is idempotent", async ({ request }) => {
    const victim = await createUser(request, "a");
    const bystander = await createUser(request, "b");
    await seed(request, victim.id);
    await seed(request, bystander.id);
    for (const [table, column] of OWNED.filter(([t]) => t !== "account_deletion_jobs")) {
      expect(await count(request, table, column, victim.id), `${table} seeded`).toBeGreaterThan(0);
    }

    // A forged body naming someone else must change nothing for them.
    const response = await call(request, victim.accessToken, { user_id: bystander.id, userId: bystander.id });
    expect(response.status()).toBe(200);
    expect(((await response.json()) as { status: string }).status).toBe("deleted");

    for (const [table, column] of OWNED) {
      expect(await count(request, table, column, victim.id), `${table} cleared`).toBe(0);
    }
    // Detached, not deleted: the shared label row and the audit trail survive without the link.
    const orphanLabels = await request.get(`${URL_BASE}/rest/v1/barcode_label_submissions?gtin_upc=eq.12345678&submitted_by=is.null&select=id`, { headers: admin });
    expect(((await orphanLabels.json()) as unknown[]).length).toBeGreaterThan(0);
    const orphanAudit = await request.get(`${URL_BASE}/rest/v1/audit_log?action=eq.e2e.seed&actor_id=is.null&select=id`, { headers: admin });
    expect(((await orphanAudit.json()) as unknown[]).length).toBeGreaterThan(0);

    // The account is gone: sign-in fails, the admin API no longer finds it.
    expect((await signIn(request, victim.email, victim.password)).status).toBe(400);
    const lookup = await request.get(`${URL_BASE}/auth/v1/admin/users/${victim.id}`, { headers: admin });
    expect(lookup.status()).toBe(404);

    // The bystander is untouched.
    expect(await count(request, "diary_days", "owner_id", bystander.id)).toBeGreaterThan(0);
    expect((await signIn(request, bystander.email, bystander.password)).status).toBe(200);

    // Idempotent: the same still-valid token again is a clear success, not an error.
    const again = await call(request, victim.accessToken);
    expect(again.status()).toBe(200);
    expect(((await again.json()) as { status: string }).status).toBe("already_deleted");

    // Cleanup of the bystander.
    expect((await call(request, bystander.accessToken)).status()).toBe(200);
  });

  test("rejects a missing or forged token and deletes nothing", async ({ request }) => {
    const user = await createUser(request, "c");
    await seed(request, user.id);
    const none = await request.post(`${URL_BASE}/functions/v1/delete-account`, { headers: { apikey: ANON } });
    expect([401, 403]).toContain(none.status());
    const forged = await call(request, "not.a.jwt");
    expect([401, 403]).toContain(forged.status());
    expect(await count(request, "diary_days", "owner_id", user.id)).toBeGreaterThan(0);
    expect((await call(request, user.accessToken)).status()).toBe(200);
  });
});
