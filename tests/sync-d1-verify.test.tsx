import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DISABLED_VIEW,
  createMemoryStore,
  createSyncClient,
  createSyncController,
  type DocKey,
  type DocValues,
  type DocumentsLocal,
  type SyncViewState,
} from "../src/lib/sync";
import { createAdoptingDocumentsSync as createDocumentsSync } from "./helpers/adoptingDocs";
import { getFoodResolver } from "../src/lib/foods";
import { describeSync, describeSyncCompact } from "../src/components/SyncStatus";

/* M2-D1-TEST · independent verification of commit 6fa752d ("sign-in always backs up").
 *
 * Written by the independent tester, NOT the builder. Everything runs against an in-memory PostgREST double that is
 * reached through the REAL `createSyncClient` (so URL filters, headers, status → SyncError mapping are the production
 * code). No real network, no real project, no real accounts.
 *
 * The four defects this verification found were written as expected-failures; D1-R2 fixed them and they are now
 * ordinary tests (titles keep "FIXED D1-R2 (was …)" so the history stays readable). */

const OWNER_A = "11111111-1111-4111-8111-111111111111";
const OWNER_B = "22222222-2222-4222-8222-222222222222";
const BASE = "https://sync-test.invalid";
const ANON = "anon-test-key";
const NOW = Date.parse("2026-12-03T12:00:00.000Z");
const TOKEN_MARKER = "SECRET-TOKEN-MARKER-d1t";

type Row = { owner_id: string; doc_key: string; body: unknown; edit_version: number; created_at: string; updated_at: string };
type Call = { method: string; url: string; body: unknown; auth: string | null };

/* ------------------------------------------------------------------ fake PostgREST (honours the filters it is sent) */

function json(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

function fakeBackend(
  opts: { tableMissing?: "plain404" | "PGRST205" | "42P01"; rejectToken?: string } = {},
) {
  const rows: Row[] = [];
  const calls: Call[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const auth = new Headers(init?.headers).get("Authorization");
    calls.push({ method, url, body, auth });
    if (opts.rejectToken && auth === `Bearer ${opts.rejectToken}`) return json(401, { code: "PGRST301", message: "JWT expired" });
    if (opts.tableMissing === "plain404") return json(404, {});
    if (opts.tableMissing === "PGRST205") return json(404, { code: "PGRST205", message: "Could not find the table 'public.account_documents' in the schema cache" });
    if (opts.tableMissing === "42P01") return json(400, { code: "42P01", message: 'relation "public.account_documents" does not exist' });
    const u = new URL(url);
    const q = u.searchParams;
    if (method === "GET") {
      const owner = q.get("owner_id")?.replace(/^eq\./, "");
      const matched = rows.filter((r) => r.owner_id === owner).map((r) => ({ doc_key: r.doc_key, body: r.body, edit_version: r.edit_version, updated_at: r.updated_at }));
      return json(200, matched);
    }
    if (method === "POST") {
      const dup = rows.find((r) => r.owner_id === body.owner_id && r.doc_key === body.doc_key);
      if (dup) return json(201, []); // resolution=ignore-duplicates
      const row = { ...body } as Row;
      rows.push(row);
      return json(201, [row]);
    }
    // PATCH: compare-and-set on (owner, doc_key, edit_version)
    const owner = q.get("owner_id")?.replace(/^eq\./, "");
    const key = q.get("doc_key")?.replace(/^eq\./, "");
    const version = q.get("edit_version")?.replace(/^eq\./, "");
    const match = rows.find((r) => r.owner_id === owner && r.doc_key === key && String(r.edit_version) === version);
    if (!match) return json(200, []);
    Object.assign(match, body);
    return json(200, [match]);
  });
  return { rows, calls, fetchImpl };
}

type Backend = ReturnType<typeof fakeBackend>;

/* ------------------------------------------------------------------ one device (its own local documents + store) */

const recipe = (id: string, name: string) => ({ id, name, servings: 2, createdAt: 1, ingredients: [] });

function device(initial: Partial<DocValues> = {}) {
  const values: DocValues = {
    nutrition_profile: {},
    diet_preferences: { diet: "none", exclusions: [] },
    custom_recipes: [],
    saved_portions: [],
    ...initial,
  };
  const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  const local: DocumentsLocal = {
    read: () => clone(values),
    write: (key: DocKey, value: unknown) => {
      values[key] = clone(value) as never;
    },
  };
  const store = createMemoryStore();
  return { values, local, store };
}

function syncAs(backend: Backend, owner: string, dev: ReturnType<typeof device>, token = `token-${owner}`, extra: { unavailableRetryMs?: number } = {}) {
  const client = createSyncClient({
    baseUrl: BASE,
    anonKey: ANON,
    ownerId: owner,
    getCredentials: async () => ({ userId: owner, accessToken: token }),
    fetchImpl: backend.fetchImpl as unknown as typeof fetch,
  });
  const sync = createDocumentsSync({ ownerId: owner, rest: client.rest, local: dev.local, store: dev.store, now: () => NOW, ...extra });
  return sync;
}

const recipeIds = (dev: ReturnType<typeof device>) => (dev.values.custom_recipes as Array<{ id: string }>).map((r) => r.id);

/* ================================================================== A · the held table is missing */

describe("A · documents sync while the account_documents table is NOT applied (migration held)", () => {
  it.each([
    ["plain 404", "plain404"],
    ["PostgREST PGRST205 (404)", "PGRST205"],
    ["Postgres 42P01 (400)", "42P01"],
  ] as const)("%s → reported as unavailable, never as an error, nothing is lost", async (_label, mode) => {
    const backend = fakeBackend({ tableMissing: mode });
    const dev = device({ custom_recipes: [recipe("r1", "Oat bowl")], nutrition_profile: { age: 30 } as never });
    const sync = syncAs(backend, OWNER_A, dev);

    const result = await sync.sync();

    expect(result.unavailable).toBe(true);
    expect(result.error).toBeNull();
    expect(sync.getState().error).toBeNull();
    expect(sync.getState().unavailable).toBe(true);
    expect(recipeIds(dev)).toEqual(["r1"]); // kept on the device, untouched
    expect(dev.values.nutrition_profile).toEqual({ age: 30 });
  });

  it("while unavailable, the documents are not retried on every run (no request storm)", async () => {
    const backend = fakeBackend({ tableMissing: "PGRST205" });
    const dev = device({ custom_recipes: [recipe("r1", "Oat bowl")] });
    let t = NOW;
    const client = createSyncClient({ baseUrl: BASE, anonKey: ANON, ownerId: OWNER_A, getCredentials: async () => ({ userId: OWNER_A, accessToken: "t" }), fetchImpl: backend.fetchImpl as unknown as typeof fetch });
    const sync = createDocumentsSync({ ownerId: OWNER_A, rest: client.rest, local: dev.local, store: dev.store, now: () => t, unavailableRetryMs: 600_000 });
    await sync.sync();
    const afterFirst = backend.calls.length;
    t += 60_000;
    const second = await sync.sync();
    expect(second.unavailable).toBe(true);
    expect(backend.calls.length).toBe(afterFirst); // inside the retry window: no request at all
    t += 600_000;
    await sync.sync();
    expect(backend.calls.length).toBeGreaterThan(afterFirst); // retried after the window
  });

  it("the table appearing later: the device's documents go up on the next run (nothing was dropped)", async () => {
    const backend = fakeBackend({ tableMissing: "plain404" });
    const dev = device({ custom_recipes: [recipe("r1", "Oat bowl")] });
    const sync = syncAs(backend, OWNER_A, dev);
    await sync.sync();
    // Migration applied: same backend, table now answers.
    const applied = fakeBackend();
    const later = syncAs(applied, OWNER_A, dev, "t", { unavailableRetryMs: 0 });
    const result = await later.sync();
    expect(result.unavailable).toBe(false);
    expect(result.pushed).toContain("custom_recipes");
    expect(applied.rows.find((r) => r.doc_key === "custom_recipes")?.body).toEqual({ v: 1, value: [recipe("r1", "Oat bowl")] });
  });
});

/* ================================================================== B · round trip, owner-only, no tokens */

describe("B · documents round trip (table present) — owner-only, no tokens stored", () => {
  it("push on one device, pull on a second device of the same account: the four documents arrive intact", async () => {
    const backend = fakeBackend();
    const phone = device({
      nutrition_profile: { sex: "female", age: 34, heightCm: 168, goal: "maintain" } as never,
      diet_preferences: { diet: "vegetarian", exclusions: ["dairy"] },
      custom_recipes: [recipe("r1", "Oat bowl")],
      saved_portions: [{ id: "p1", name: "Half bagel", grams: 60 }] as never,
    });
    const laptop = device();
    await syncAs(backend, OWNER_A, phone).sync();
    const pulled = await syncAs(backend, OWNER_A, laptop).sync();

    expect(pulled.pulled.sort()).toEqual(["custom_recipes", "diet_preferences", "nutrition_profile", "saved_portions"].sort());
    expect(laptop.values).toEqual(phone.values);
  });

  it("owner-only: every request is filtered to the signed-in owner and no other account's uuid is ever sent", async () => {
    const backend = fakeBackend();
    // Another account already has documents on the same backend.
    backend.rows.push({ owner_id: OWNER_B, doc_key: "custom_recipes", body: { v: 1, value: [recipe("b-secret", "B's private recipe")] }, edit_version: 4, created_at: "x", updated_at: "x" });
    const dev = device({ custom_recipes: [recipe("a1", "A's recipe")] });
    const result = await syncAs(backend, OWNER_A, dev).sync();

    expect(result.error).toBeNull();
    const gets = backend.calls.filter((c) => c.method === "GET");
    expect(gets.length).toBeGreaterThan(0);
    for (const c of gets) expect(new URL(c.url).searchParams.get("owner_id")).toBe(`eq.${OWNER_A}`);
    for (const c of backend.calls) {
      expect(c.url).not.toContain(OWNER_B);
      expect(JSON.stringify(c.body ?? null)).not.toContain(OWNER_B);
    }
    expect(recipeIds(dev)).toEqual(["a1"]); // B's document never reached this device
    // And A's push never touched B's row.
    expect(backend.rows.find((r) => r.owner_id === OWNER_B)?.edit_version).toBe(4);
  });

  it("no token ever lands in a stored document, a baseline, or a request body (the token is only in the Authorization header)", async () => {
    const backend = fakeBackend();
    const dev = device({ custom_recipes: [recipe("r1", "Oat bowl")], nutrition_profile: { age: 30 } as never });
    await syncAs(backend, OWNER_A, dev, TOKEN_MARKER).sync();
    await syncAs(backend, OWNER_A, device(), TOKEN_MARKER).sync();

    const bodies = backend.calls.map((c) => JSON.stringify(c.body ?? null)).join("\n");
    expect(bodies).not.toContain(TOKEN_MARKER);
    expect(JSON.stringify(backend.rows)).not.toContain(TOKEN_MARKER);
    expect(JSON.stringify(dev.store.dump())).not.toContain(TOKEN_MARKER);
    expect(JSON.stringify(dev.values)).not.toContain(TOKEN_MARKER);
    // It is sent only as the bearer header.
    expect(backend.calls.every((c) => c.auth === `Bearer ${TOKEN_MARKER}`)).toBe(true);
  });

  it("token refresh: an expired access token (401) is renewed once and the documents still go up", async () => {
    const backend = fakeBackend({ rejectToken: "old-token" });
    const dev = device({ custom_recipes: [recipe("r1", "Oat bowl")] });
    const client = createSyncClient({
      baseUrl: BASE,
      anonKey: ANON,
      ownerId: OWNER_A,
      getCredentials: async (opts) => ({ userId: OWNER_A, accessToken: opts?.forceRefresh ? "fresh-token" : "old-token" }),
      fetchImpl: backend.fetchImpl as unknown as typeof fetch,
    });
    const sync = createDocumentsSync({ ownerId: OWNER_A, rest: client.rest, local: dev.local, store: dev.store, now: () => NOW });
    const result = await sync.sync();
    expect(result.error).toBeNull();
    expect(result.pushed).toContain("custom_recipes");
    expect(backend.calls.some((c) => c.auth === "Bearer fresh-token")).toBe(true);
  });

  it("a device with a document the account lacks pushes it, and an unchanged second run sends no write", async () => {
    const backend = fakeBackend();
    const dev = device({ saved_portions: [{ id: "p1" }] as never });
    const sync = syncAs(backend, OWNER_A, dev);
    expect((await sync.sync()).pushed).toEqual(["saved_portions"]);
    const writes = backend.calls.filter((c) => c.method !== "GET").length;
    const again = await sync.sync();
    expect(again.pushed).toEqual([]);
    expect(backend.calls.filter((c) => c.method !== "GET").length).toBe(writes);
  });
});

/* ================================================================== C · copy truthfulness (the Account row) */

describe("C · the account row only says what is true", () => {
  const signedInIdle = (over: Partial<SyncViewState> = {}): SyncViewState => ({
    ...DISABLED_VIEW,
    phase: "idle",
    lastSyncedAt: NOW,
    roundTripConfirmed: false,
    ...over,
  });

  it("guest / on-device / demo (sync disabled) → 'Not backed up'", () => {
    expect(describeSyncCompact(DISABLED_VIEW, NOW)).toBe("Not backed up");
  });

  it("never 'Synced' before a confirmed round trip, whatever the phase", () => {
    for (const phase of ["idle", "syncing", "offline", "error"] as const) {
      const text = describeSyncCompact(signedInIdle({ phase, roundTripConfirmed: false, lastSyncedAt: NOW }), NOW);
      expect(text, `phase=${phase}`).not.toMatch(/^Synced/);
    }
  });

  it("a signed-in account with a confirmed round trip shows the time of it", () => {
    expect(describeSyncCompact(signedInIdle({ roundTripConfirmed: true }), NOW)).toMatch(/^Synced · /);
  });

  it("the signed-out Settings row says 'Sign in to back up your diary' (exact copy in the screen)", () => {
    const src = readFileSync(join(process.cwd(), "src/components/PreferencesScreen.tsx"), "utf8");
    expect(src).toContain(': t("Sign in to back up your diary")');
    // Routine sync is silent on the row (owner, 2026-12-14): the detail is how you signed in (plus "Not backed up"
    // when nothing is), and only a failed sync adds a notice.
    expect(src).toContain("moreAccountDetail(auth.hasAppleIdentity === true, auth.configured, sync, auth.hasGoogleIdentity === true)");
    expect(src).toContain("syncProblem(sync)");
  });

  it("the signed-in detail uses the same compact phrase the sync panel uses (one source of truth)", () => {
    const view = signedInIdle({ roundTripConfirmed: true });
    expect(describeSyncCompact(view, NOW)).toBe(describeSync(view, NOW).title);
  });

  it(
    "FIXED D1-R2 (was medium, copy overclaims): with the documents table missing, goals/recipes/preferences/portions are NOT on the account, yet the row still reads 'Synced · <time>' — the view's `documents.state` is ignored by describeSync",
    () => {
      const view = signedInIdle({ roundTripConfirmed: true, documents: { state: "unavailable", pending: 0 } });
      // Truthful copy must not call the account "Synced" while four documents are kept on this device only.
      expect(describeSyncCompact(view, NOW)).not.toMatch(/^Synced/);
    },
  );
});

/* ================================================================== D · the risk D1 flagged, and cross-account */

describe("D · whole-document merge: deletions and account switching", () => {
  it(
    "FIXED D1-R2 (was medium, data resurrection): recipe X deleted on device A; device B (which also edited recipe Y) syncs → X comes back on both devices",
    async () => {
      const backend = fakeBackend();
      const a = device({ custom_recipes: [recipe("x", "Deleted soup"), recipe("y", "Oat bowl")] });
      const b = device();
      await syncAs(backend, OWNER_A, a).sync();
      await syncAs(backend, OWNER_A, b).sync();

      // Device A deletes X and syncs: the account now has only Y.
      a.values.custom_recipes = [recipe("y", "Oat bowl")] as never;
      await syncAs(backend, OWNER_A, a).sync();

      // Device B, still holding X, renames Y and syncs (both sides changed → whole-document merge).
      b.values.custom_recipes = [recipe("x", "Deleted soup"), recipe("y", "Oat bowl (edited)")] as never;
      await syncAs(backend, OWNER_A, b).sync();

      // The deletion of X must survive. (Fails today: merge unions in B's copy of X.)
      expect(recipeIds(b)).toEqual(["y"]);
      expect(backend.rows.find((r) => r.doc_key === "custom_recipes")?.body).toEqual({ v: 1, value: [recipe("y", "Oat bowl (edited)")] });
    },
  );

  it(
    "FIXED D1-R2 (was low, field resurrection): goals field height removed on device A; device B edits age → the removed height comes back",
    async () => {
      const backend = fakeBackend();
      const a = device({ nutrition_profile: { age: 30, heightCm: 170 } as never });
      const b = device();
      await syncAs(backend, OWNER_A, a).sync();
      await syncAs(backend, OWNER_A, b).sync();
      a.values.nutrition_profile = { age: 30 } as never;
      await syncAs(backend, OWNER_A, a).sync();
      b.values.nutrition_profile = { age: 31, heightCm: 170 } as never;
      await syncAs(backend, OWNER_A, b).sync();
      expect(b.values.nutrition_profile).toEqual({ age: 31 });
    },
  );

  it("precondition for the next finding: on a shared device, the first sync for account B pushes what the device holds (the documents are not per-account)", async () => {
    const backend = fakeBackend();
    // Account A used this device; its goals and recipes are still on the device after sign-out (sign-out clears only
    // the sync keys, not bloom:v1 or the profile key).
    const device1 = device({ custom_recipes: [recipe("a-recipe", "A's private recipe")], nutrition_profile: { firstName: "Ana" } as never });
    const result = await syncAs(backend, OWNER_B, device1).sync();
    expect(result.pushed).toContain("custom_recipes");
  });

  it(
    "FIXED D1-R2 (was high, privacy — cross-account): account A signs out, account B signs in on the same device → A's recipes and goals are uploaded to B's account",
    async () => {
      const backend = fakeBackend();
      const shared = device({ custom_recipes: [recipe("a-recipe", "A's private recipe")], nutrition_profile: { firstName: "Ana" } as never });
      // A's own copy is on its account (not the point here); B signs in on this device with an empty account.
      await syncAs(backend, OWNER_A, shared).sync();
      await syncAs(backend, OWNER_B, shared).sync();
      const bRows = JSON.stringify(backend.rows.filter((r) => r.owner_id === OWNER_B));
      // The diary has a provenance guard for exactly this case ("never reaches this one"); documents have none.
      expect(bRows).not.toContain("A's private recipe");
      expect(bRows).not.toContain("Ana");
    },
  );
});

/* ================================================================== E · auto-start: no opt-in anywhere */

describe("E · sync starts by itself for a signed-in account (no flag, setting or env switch)", () => {
  it("the controller starts its runs on start() with no options beyond the account (no autoSync flag, no opt-in)", async () => {
    const fetchImpl = vi.fn(async () => json(200, []));
    const store = createMemoryStore();
    let diary: unknown[] = [];
    const controller = createSyncController({
      userId: OWNER_A,
      baseUrl: BASE,
      anonKey: ANON,
      getCredentials: async () => ({ userId: OWNER_A, accessToken: "token-a" }),
      local: {
        read: () => ({ diary: diary as never, customFoods: [] }),
        write: (next) => {
          diary = next.diary;
        },
      },
      store,
      lookupFor: (customFoods) => getFoodResolver(customFoods),
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => NOW,
      timezone: () => "UTC",
    });
    await controller.start();
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchImpl.mock.calls.length).toBeGreaterThan(0);
    expect(fetchImpl.mock.calls.every((c) => String(c[0]).startsWith(`${BASE}/rest/v1/`))).toBe(true);
    controller.stop();
  });

  it("no sync on/off switch in the signed-in path: the provider reads no sync flag and the source has no VITE_ or env gate", () => {
    const files = ["src/state/SyncContext.tsx", "src/lib/sync/controller.ts", "src/lib/sync/documents.ts", "src/lib/sync/engine.ts"];
    for (const f of files) {
      const src = readFileSync(join(process.cwd(), f), "utf8");
      expect(src, f).not.toMatch(/import\.meta\.env\.[A-Z_]*SYNC/);
      expect(src, f).not.toMatch(/getItem\(["'][^"']*(sync|backup)[^"']*(enabled|opt|toggle)/i);
      expect(src, f).not.toMatch(/syncEnabled|backupEnabled|optInSync|syncOptIn/i);
    }
    const ctx = readFileSync(join(process.cwd(), "src/state/SyncContext.tsx"), "utf8");
    // The only gates are: the cloud config is present, there is a real account, and not demo sample data.
    expect(ctx).toContain("const active = cloud && !!authOwner && !state.demo ? authOwner : null;");
  });
});

/* ================================================================== F · migration review (static, the held SQL) */

describe("F · supabase/migrations/202612040008_account_documents.sql — RLS review (report only, no edits)", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/202612040008_account_documents.sql"), "utf8");

  it("owner-only: RLS enabled; select, insert and update gated on auth.uid() = owner_id", () => {
    expect(sql).toMatch(/enable row level security/);
    expect(sql).toMatch(/for select using \(auth\.uid\(\) = owner_id\)/);
    expect(sql).toMatch(/for insert with check \(auth\.uid\(\) = owner_id\)/);
    expect(sql).toMatch(/for update using \(auth\.uid\(\) = owner_id\) with check \(auth\.uid\(\) = owner_id\)/);
  });

  it("no client DELETE policy (hard deletes are service_role only)", () => {
    expect(sql).not.toMatch(/for delete/i);
    expect(sql).not.toMatch(/grant[^;]*delete/i);
  });

  it("identity columns are immutable and edit_version cannot go backwards (like 004)", () => {
    expect(sql).toMatch(/new\.owner_id is distinct from old\.owner_id/);
    expect(sql).toMatch(/new\.doc_key is distinct from old\.doc_key/);
    expect(sql).toMatch(/new\.created_at is distinct from old\.created_at/);
    expect(sql).toMatch(/new\.edit_version < old\.edit_version/);
    expect(sql).toMatch(/before update on public\.account_documents/);
  });

  it("owner is bound to the auth user and cascades with it; grants go to authenticated only", () => {
    expect(sql).toMatch(/owner_id\s+uuid not null references auth\.users\(id\) on delete cascade/);
    expect(sql).toMatch(/grant select, insert, update on public\.account_documents to authenticated;/);
  });

  it("the body is size-capped and the key is constrained", () => {
    expect(sql).toMatch(/pg_column_size\(body\) <= 524288/);
    expect(sql).toMatch(/doc_key ~ '\^\[a-z\]\[a-z0-9_\]\{0,47\}\$'/);
  });
});
