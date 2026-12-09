/**
 * Live data-path check: the Mike Agent Connector against the REAL Supabase project, as the dedicated test user only.
 *
 * What it proves (the mocks in tests/ cannot): RLS, the immutability and food-ref triggers (202611150004), CHECK
 * constraints, unique keys, and that the app's own sync mappers read the connector's rows back correctly.
 *
 * It runs the server's own modules: the real tool handlers over the real MCP protocol, the real PostgREST layer
 * (src/supabase/rest.ts), the real token refresh (src/supabase/auth.ts) and the app's sync readers (src/lib/sync/*).
 *
 * Secrets: values are read from ~/.config/mike-mcp/test-user.env and the public anon key from the app's .env.local.
 * Nothing secret is printed. Only the anon role is accepted (a service-role key is refused).
 *
 * Usage (from services/mike-mcp):  npx tsx scripts/live-check.mts
 */
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { scaleFood } from "../src/app";
import { getFoodById } from "../src/catalogue";
import type { GrantProps } from "../src/env";
import { agentMarkerFromSnapshot } from "../../../src/lib/agentSource";
import { customFoodFromRow, entryFromRow } from "../../../src/lib/sync/client";
import { unpackFoodId } from "../../../src/lib/sync/types";
import { createMikeServer } from "../src/server";
import { refreshSession, type SupabaseConfig, type SupabaseSession } from "../src/supabase/auth";
import { createDiaryDb, DbError } from "../src/supabase/rest";
import { registerMikeTools, type ToolContext } from "../src/tools";
import { localParts } from "../src/time";

const TZ = "America/Chicago";
const CLIENT_NAME = "Live check (test user)";
const TEST_ENV_PATH = join(homedir(), ".config/mike-mcp/test-user.env");
const APP_ENV_PATH = "/Users/fin/.t3/projects/vitamin-tracker/.env.local";

/* ------------------------------------------------------------------ reporting */

let failures = 0;
let passes = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) passes += 1;
  else failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}
function note(text: string): void {
  console.log(`      ${text}`);
}
/** Thrown when a later step cannot run because an earlier one failed. Cleanup still runs. */
class Stop extends Error {}
function die(message: string): never {
  console.error(`ABORT  ${message}`);
  process.exit(2);
}

/* ------------------------------------------------------------------ config (values never printed) */

function readEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of readFileSync(path, "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    out[line.slice(0, eq).trim()] = value;
  }
  return out;
}

function jwtRole(token: string): string | undefined {
  try {
    return (JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { role?: string }).role;
  } catch {
    return undefined;
  }
}

const testEnv = readEnvFile(TEST_ENV_PATH);
const appEnv = readEnvFile(APP_ENV_PATH);
for (const key of ["MIKE_TEST_EMAIL", "MIKE_TEST_PASSWORD", "MIKE_TEST_USER_ID", "SUPABASE_URL"]) {
  if (!testEnv[key]) die(`test-user.env is missing ${key}`);
}
const anonKey = appEnv.VITE_SUPABASE_ANON_KEY ?? "";
if (!anonKey) die("VITE_SUPABASE_ANON_KEY is not set in the app's .env.local");
// Only the public client key is acceptable: a new-style publishable key (sb_publishable_…) or a legacy JWT with role "anon".
const isPublicKey = anonKey.startsWith("sb_publishable_") || jwtRole(anonKey) === "anon";
if (!isPublicKey || anonKey.startsWith("sb_secret_") || jwtRole(anonKey) === "service_role") die("refusing to run: the key is not the public client key");
const url = testEnv.SUPABASE_URL.replace(/\/+$/, "");
if ((appEnv.VITE_SUPABASE_URL ?? "").replace(/\/+$/, "") !== url) die("test-user.env SUPABASE_URL does not match the app's VITE_SUPABASE_URL");
const cfg: SupabaseConfig = { url, anonKey };

/* ------------------------------------------------------------------ sign in (password grant) */

const signIn = await fetch(`${url}/auth/v1/token?grant_type=password`, {
  method: "POST",
  headers: { apikey: anonKey, "content-type": "application/json" },
  body: JSON.stringify({ email: testEnv.MIKE_TEST_EMAIL, password: testEnv.MIKE_TEST_PASSWORD }),
});
if (!signIn.ok) {
  const body = (await signIn.json().catch(() => ({}))) as { error_code?: string; error?: string };
  die(`password sign-in failed: HTTP ${signIn.status} ${body.error_code ?? body.error ?? "unknown"}`);
}
const raw = (await signIn.json()) as {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  expires_in?: number;
  user: { id: string; email?: string };
};
if (raw.user.id !== testEnv.MIKE_TEST_USER_ID) die("the signed-in user is not MIKE_TEST_USER_ID; refusing to touch it");
let session: SupabaseSession = {
  accessToken: raw.access_token,
  refreshToken: raw.refresh_token,
  expiresAt: raw.expires_at ?? Math.floor(Date.now() / 1000) + (raw.expires_in ?? 3600),
  userId: raw.user.id,
  email: raw.user.email ?? "",
};
const USER = session.userId;

/** The connector's session contract (what GrantVault.getSession provides in production). Refreshes via the server's own refreshSession. */
async function sessionSource(opts?: { force?: boolean }): Promise<{ accessToken: string }> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (opts?.force || session.expiresAt - 60 <= nowSec) session = await refreshSession(cfg, session.refreshToken);
  return { accessToken: session.accessToken };
}

/* ------------------------------------------------------------------ raw PostgREST as the user (for read-back and negative tests) */

interface Rest {
  status: number;
  rows: any[];
  code: string;
  message: string;
}
async function rest(table: string, query: Record<string, string>, init: { method?: string; body?: unknown; prefer?: string } = {}): Promise<Rest> {
  const { accessToken } = await sessionSource();
  const u = new URL(`${url}/rest/v1/${table}`);
  for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
  const res = await fetch(u, {
    method: init.method ?? "GET",
    headers: {
      apikey: anonKey,
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
      ...(init.prefer ? { prefer: init.prefer } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await res.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  const isErr = res.status >= 400;
  return {
    status: res.status,
    rows: Array.isArray(parsed) ? parsed : [],
    code: isErr && parsed && typeof parsed.code === "string" ? parsed.code : "",
    message: isErr && parsed && typeof parsed.message === "string" ? parsed.message : "",
  };
}

const byIds = (table: string, ids: string[]) => rest(table, { select: "*", id: `in.(${ids.join(",")})` });
const findDay = async (localDate: string) => (await rest("diary_days", { select: "*", local_date: `eq.${localDate}` })).rows[0] ?? null;
const liveEntriesOfDay = async (dayId: string) => (await rest("diary_entries", { select: "*", diary_day_id: `eq.${dayId}`, deleted_at: "is.null" })).rows;
const isoNow = () => new Date().toISOString();

/* ------------------------------------------------------------------ the connector, wired like production (minus the Durable Object) */

interface Call {
  isError: boolean;
  data: any;
  text: string;
}
interface Mike {
  call(name: string, args?: Record<string, unknown>): Promise<Call>;
}

/** Every write-budget check the connector makes, across all grants: lets a step prove that a replay spent none. */
let writeCalls = 0;

function contextFor(grantId: string): ToolContext {
  let writes = 0;
  const props: GrantProps = {
    userId: USER,
    email: session.email,
    clientName: CLIENT_NAME,
    scopes: ["diary:read", "diary:write"],
    vaultId: `live-${grantId}`,
    grantId,
  };
  return {
    props,
    db: createDiaryDb(cfg, USER, sessionSource, fetch),
    vault: {
      async consumeWrite() {
        writeCalls += 1;
        writes += 1;
        return { ok: writes <= 60, remaining: Math.max(0, 60 - writes), retryAfterSec: 60 };
      },
      async consumeRead() {
        return { ok: true, remaining: 1000, retryAfterSec: 0 };
      },
    },
    now: () => new Date(),
    uuid: () => randomUUID(),
  };
}

async function connect(ctx: ToolContext): Promise<Mike> {
  const server = createMikeServer();
  registerMikeTools(server, ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "live-check", version: "0.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return {
    async call(name, args = {}) {
      try {
        const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; structuredContent?: any; content: { text?: string }[] };
        return { isError: !!r.isError, data: r.structuredContent ?? {}, text: r.content[0]?.text ?? "" };
      } catch (error) {
        return { isError: true, data: { error: "protocol" }, text: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}

const errOf = (c: Call) => (c.isError ? `${c.data?.error ?? "error"}: ${c.data?.message ?? c.text}`.slice(0, 220) : "");
const same = (a: unknown, b: unknown) => isDeepStrictEqual(a, b);
const near = (a: number, b: number, tol = 1) => Math.abs(a - b) <= tol;

/* ------------------------------------------------------------------ one full run */

async function runOnce(label: string): Promise<void> {
  const grantId = randomUUID();
  const prefix = `agent:${grantId}:`;
  const ctx = contextFor(grantId);
  const mike = await connect(ctx);
  const today = localParts(new Date(), TZ).date;
  console.log(`\n=== ${label} · grant ${grantId.slice(0, 8)} · day ${today} (${TZ}) ===`);

  // ---- baseline (read only)
  const dayBefore = await findDay(today);
  const liveBefore = dayBefore ? await liveEntriesOfDay(dayBefore.id) : [];
  const leftover = (await rest("diary_entries", { select: "id", client_entry_id: "like.agent:*", deleted_at: "is.null" })).rows.length;
  check("baseline: no live agent rows left by earlier runs", leftover === 0, `live agent rows: ${leftover}`);
  note(`day row ${dayBefore ? "already exists" : "absent"}; live entries on that day before the run: ${liveBefore.length}`);

  const created = { entries: [] as string[], customs: [] as string[] };
  let stopReason = "";
  try {
    // ---- 1. search_foods
    const search = await mike.call("search_foods", { query: "rolled oats" });
    const searchOk = !search.isError && search.data.count > 0 && search.data.foods.every((f: any) => typeof f.id === "string" && !!getFoodById(f.id));
    check("1. search_foods('rolled oats') returns catalogue ids", searchOk, errOf(search) || `${search.data.count} matches`);

    // ---- 2. log_meal: one catalogue match + one estimate (creates a custom food)
    const log = await mike.call("log_meal", {
      meal: "snacks",
      date: today,
      timezone: TZ,
      items: [
        { name: "banana", grams: 118 },
        {
          name: "grandma's lentil soup",
          grams: 300,
          estimate: { kcal: 210, protein_g: 12, carbs_g: 30, fat_g: 4.5, fiber_g: 8, micros: { calcium: 40, iron: 3.2 } },
        },
      ],
    });
    check("2. log_meal (snacks, 2 items) succeeds", !log.isError && log.data.logged === 2, errOf(log));
    if (log.isError) throw new Stop("log_meal failed, so nothing was written to verify");
    const [banana, soup] = log.data.items as any[];
    check("2a. 'banana' matched the catalogue by name", banana.source === "catalogue", `matched "${banana.matched}", ${banana.match}, ${banana.confidence}`);
    check("2b. 'grandma's lentil soup' logged from the estimate (custom food)", soup.source === "agent_estimate", `source ${soup.source}`);
    created.entries.push(banana.entry_id, soup.entry_id);

    // ---- 2c. read back the rows as the user and verify each field
    const bRow = (await byIds("diary_entries", [banana.entry_id])).rows[0];
    const sRow = (await byIds("diary_entries", [soup.entry_id])).rows[0];
    const dayRow = await findDay(today);
    check("2c. diary_days row for today exists, owned by the user, in America/Chicago", !!dayRow && dayRow.owner_id === USER && dayRow.timezone === TZ, dayRow ? `timezone ${dayRow.timezone}` : "missing");
    if (!bRow || !sRow || !dayRow) throw new Stop("rows not readable after log_meal");
    check(
      "2d. catalogue entry row: right day, meal, grams, agent marker, catalogue ref",
      bRow.owner_id === USER &&
        bRow.diary_day_id === dayRow.id &&
        bRow.client_entry_id.startsWith(prefix) &&
        bRow.meal === "snacks" &&
        Number(bRow.grams) === 118 &&
        bRow.food_ref_type === "catalogue" &&
        bRow.food_ref_id === null &&
        bRow.deleted_at === null &&
        bRow.edit_version === 1,
    );
    check(
      "2e. estimate entry row: custom ref, qualifier, label source, estimate flag",
      sRow.owner_id === USER &&
        sRow.diary_day_id === dayRow.id &&
        sRow.food_ref_type === "custom" &&
        !!sRow.food_ref_id &&
        sRow.food_qualifier === "agent estimate" &&
        sRow.food_source === "label" &&
        sRow.servings_snapshot?.agent?.estimate === true &&
        Number(sRow.grams) === 300 &&
        sRow.deleted_at === null,
    );
    const customRow = (await byIds("custom_foods", [sRow.food_ref_id])).rows[0];
    check(
      "2f. custom_foods row written with the estimate per serving",
      !!customRow &&
        customRow.owner_id === USER &&
        customRow.name === "grandma's lentil soup" &&
        Number(customRow.serving_grams) === 300 &&
        customRow.serving_label === "300 g" &&
        Number(customRow.energy) === 210 &&
        Number(customRow.protein) === 12 &&
        Number(customRow.fiber) === 8 &&
        Number(customRow.calcium) === 40 &&
        Number(customRow.iron) === 3.2 &&
        customRow.client_entry_id?.startsWith(prefix) &&
        customRow.deleted_at === null,
      customRow ? `energy ${customRow.energy}` : "not found",
    );
    if (customRow) created.customs.push(customRow.id);

    // ---- 2g. the snapshot round-trips through the app's own readers
    const bSync = entryFromRow(bRow, today, null);
    const sSync = entryFromRow(sRow, today, customRow?.client_entry_id ?? null);
    check("2g. app entryFromRow reads the catalogue entry; its app food id resolves in the catalogue", bSync.refType === "catalogue" && !!getFoodById(unpackFoodId(bSync.servingsSnapshot) ?? ""), `foodId ${unpackFoodId(bSync.servingsSnapshot)}`);
    check("2h. app entryFromRow reads the estimate entry; snapshot id is the app's snap- id", sSync.refType === "custom" && unpackFoodId(sSync.servingsSnapshot) === `snap-${sRow.client_entry_id}`);
    check("2i. agent marker { client, grantId } survives the round trip", same(agentMarkerFromSnapshot(bSync.servingsSnapshot), { client: CLIENT_NAME, grantId }) && same(agentMarkerFromSnapshot(sSync.servingsSnapshot), { client: CLIENT_NAME, grantId }));
    check("2j. per-100 g snapshot round-trips unchanged", same(bSync.per100gSnapshot, bRow.per_100g_snapshot) && same(sSync.per100gSnapshot, sRow.per_100g_snapshot));
    const bKcal = Math.round(scaleFood({ per100g: bRow.per_100g_snapshot }, Number(bRow.grams)).energy ?? 0);
    const sKcal = Math.round(scaleFood({ per100g: sRow.per_100g_snapshot }, Number(sRow.grams)).energy ?? 0);
    check("2k. app scaleFood on the stored snapshot matches the kcal the tool reported", near(bKcal, banana.kcal) && near(sKcal, soup.kcal) && sKcal === 210, `banana ${bKcal}/${banana.kcal}, soup ${sKcal}/${soup.kcal}`);
    const cSync = customFoodFromRow(customRow);
    check("2l. app customFoodFromRow reads the estimate values per serving", cSync.name === "grandma's lentil soup" && cSync.servingGrams === 300 && cSync.perServing.energy === 210 && cSync.perServing.protein === 12);

    // ---- 3. constraints, triggers, unique keys, RLS (all must be rejected, nothing written)
    const dupEntry = await ctx.db.insertEntries([{ ...bRow, id: randomUUID() }]).then(
      () => ({ rejected: false as const }),
      (e: unknown) => ({ rejected: true as const, e }),
    );
    check("3a. unique key: same (owner, client_entry_id) insert is rejected with 409", dupEntry.rejected && dupEntry.e instanceof DbError && dupEntry.e.status === 409, dupEntry.rejected && dupEntry.e instanceof DbError ? `HTTP ${dupEntry.e.status} ${dupEntry.e.code}` : "accepted");
    const dupCustom = await ctx.db.insertCustomFoods([{ ...customRow, id: randomUUID() }]).then(
      () => ({ rejected: false as const }),
      (e: unknown) => ({ rejected: true as const, e }),
    );
    check("3b. unique key: same (owner, client_entry_id) custom food is rejected with 409", dupCustom.rejected && dupCustom.e instanceof DbError && dupCustom.e.status === 409, dupCustom.rejected && dupCustom.e instanceof DbError ? `HTTP ${dupCustom.e.status} ${dupCustom.e.code}` : "accepted");
    const again = await ctx.db.getOrCreateDay(today, TZ, isoNow(), randomUUID());
    const daysToday = (await rest("diary_days", { select: "id", local_date: `eq.${today}` })).rows.length;
    check("3c. getOrCreateDay reuses today's day (no second diary_days row)", again.id === dayRow.id && daysToday === 1, `day rows for today: ${daysToday}`);

    const otherOwner = randomUUID();
    const rlsInsert = await rest("diary_days", {}, { method: "POST", body: { id: randomUUID(), owner_id: otherOwner, local_date: "1999-01-01", timezone: "UTC", created_at: isoNow(), updated_at: isoNow() }, prefer: "return=minimal" });
    check("3d. RLS: inserting a diary day for another owner is refused", rlsInsert.status >= 400, `HTTP ${rlsInsert.status} ${rlsInsert.code}`);

    const tamper = await rest("diary_entries", { id: `eq.${bRow.id}`, owner_id: `eq.${USER}` }, { method: "PATCH", body: { food_name: "tampered" }, prefer: "return=representation" });
    const nameNow = (await byIds("diary_entries", [bRow.id])).rows[0]?.food_name;
    check("3e. immutability trigger (202611150004): changing a snapshot column is refused", tamper.status >= 400 && nameNow === bRow.food_name, `HTTP ${tamper.status} ${tamper.code}: ${tamper.message.slice(0, 90)}`);

    const forgedMarker = await rest("diary_entries", { id: `eq.${bRow.id}`, owner_id: `eq.${USER}` }, { method: "PATCH", body: { servings_snapshot: { agent: { client: "forged", grantId: "x" } } }, prefer: "return=representation" });
    check("3f. immutability trigger: the agent marker cannot be rewritten after insert", forgedMarker.status >= 400, `HTTP ${forgedMarker.status} ${forgedMarker.code}`);

    const badRef = await rest("diary_entries", {}, {
      method: "POST",
      prefer: "return=minimal",
      body: {
        owner_id: USER,
        diary_day_id: dayRow.id,
        client_entry_id: `${prefix}bad-ref`,
        food_ref_type: "custom",
        food_ref_id: randomUUID(),
        food_name: "bad ref",
        food_qualifier: null,
        food_source: "label",
        fdc_id: null,
        catalogue_version: null,
        per_100g_snapshot: {},
        servings_snapshot: null,
        grams: 10,
        meal: "snacks",
        added_at: isoNow(),
        updated_at: isoNow(),
        edit_version: 1,
        deleted_at: null,
      },
    });
    check("3g. food-ref trigger: a custom ref that is not owned/present is refused", badRef.status >= 400, `HTTP ${badRef.status} ${badRef.code}`);

    const zeroGrams = await rest("diary_entries", {}, {
      method: "POST",
      prefer: "return=minimal",
      body: { ...bRow, id: randomUUID(), client_entry_id: `${prefix}zero-grams`, grams: 0 },
    });
    check("3h. CHECK constraint: grams must be > 0", zeroGrams.status >= 400 && zeroGrams.code === "23514", `HTTP ${zeroGrams.status} ${zeroGrams.code}`);

    // ---- 4. get_day
    const day1 = await mike.call("get_day", { date: today, timezone: TZ });
    const dayEntries: any[] = day1.data.entries ?? [];
    const seen = (id: string) => dayEntries.find((e) => e.id === id);
    check("4. get_day lists both new entries, flagged by_agent", !day1.isError && !!seen(banana.entry_id)?.by_agent && !!seen(soup.entry_id)?.by_agent, errOf(day1));
    check("4a. get_day live count = before + 2", dayEntries.length === liveBefore.length + 2, `${dayEntries.length} vs ${liveBefore.length + 2}`);
    check("4b. get_day totals include the meal's kcal", typeof day1.data.totals?.kcal === "number" && day1.data.totals.kcal >= banana.kcal + soup.kcal, `totals.kcal ${day1.data.totals?.kcal}`);

    // ---- 5. get_targets
    const targets = await mike.call("get_targets", {});
    check("5. get_targets returns the day targets", !targets.isError && typeof targets.data.kcal?.target === "number", errOf(targets) || `source ${targets.data.source}, kcal target ${targets.data.kcal?.target}`);

    // ---- 6. undo_last removes the most recent meal this grant logged
    const undo = await mike.call("undo_last", {});
    const undone = ((undo.data.deleted ?? []) as { entry_id: string }[]).map((d) => d.entry_id);
    const bothGone = undone.includes(banana.entry_id) && undone.includes(soup.entry_id);
    check("6. undo_last removes the last log_meal call (both items, one batch)", !undo.isError && undone.length === 2 && bothGone, errOf(undo) || `removed ${undone.length}`);
    note("ticket expected undo_last to remove only the last entry; the tool's documented behaviour is the whole most-recent log_meal batch");
    const bAfter = (await byIds("diary_entries", [banana.entry_id])).rows[0];
    const sAfter = (await byIds("diary_entries", [soup.entry_id])).rows[0];
    check("6a. soft delete: deleted_at set, edit_version bumped to 2, row kept", !!bAfter?.deleted_at && !!sAfter?.deleted_at && bAfter.edit_version === 2 && sAfter.edit_version === 2);
    const cAfter = customRow ? (await byIds("custom_foods", [customRow.id])).rows[0] : undefined;
    check("6b. undo_last also soft-deletes the estimate food that only that meal used", !!cAfter?.deleted_at, cAfter ? (cAfter.deleted_at ? "soft-deleted" : "still live") : "no custom food row");

    // ---- 7. delete_entry: one more item, removed by id; cross-grant isolation
    const single = await mike.call("log_meal", { meal: "snacks", date: today, timezone: TZ, items: [{ name: "banana", grams: 118 }] });
    check("7. log_meal (1 item) succeeds for delete_entry", !single.isError && single.data.logged === 1, errOf(single));
    if (single.isError) throw new Stop("second log_meal failed");
    const singleId: string = single.data.items[0].entry_id;
    created.entries.push(singleId);

    const otherGrant = randomUUID();
    const otherMike = await connect(contextFor(otherGrant));
    const otherLog = await otherMike.call("log_meal", { meal: "snacks", date: today, timezone: TZ, items: [{ name: "banana", grams: 50 }] });
    const otherId: string | undefined = otherLog.data.items?.[0]?.entry_id;
    if (otherId) created.entries.push(otherId);
    const crossDelete = await mike.call("delete_entry", { entry_id: otherId ?? randomUUID() });
    const otherRow = otherId ? (await byIds("diary_entries", [otherId])).rows[0] : null;
    check("7a. delete_entry refuses another grant's entry (not_found, untouched)", crossDelete.isError && crossDelete.data.error === "not_found" && !!otherRow && !otherRow.deleted_at, errOf(crossDelete));
    const otherUndo = await otherMike.call("undo_last", {});
    check("7b. the other grant can still undo its own entry", !otherUndo.isError && otherUndo.data.count === 1, errOf(otherUndo));

    const del = await mike.call("delete_entry", { entry_id: singleId });
    check("7c. delete_entry removes one of this grant's entries", !del.isError && del.data.deleted?.[0]?.entry_id === singleId, errOf(del));
    const singleRow = (await byIds("diary_entries", [singleId])).rows[0];
    check("7d. delete_entry sets deleted_at and bumps edit_version", !!singleRow?.deleted_at && singleRow.edit_version === 2);
    const delAgain = await mike.call("delete_entry", { entry_id: singleId });
    check("7f. a second delete_entry on the same id succeeds with already_deleted (idempotent)", !delAgain.isError && delAgain.data.already_deleted === true, errOf(delAgain));

    const day2 = await mike.call("get_day", { date: today, timezone: TZ });
    check("7e. get_day no longer lists the removed entries", !((day2.data.entries ?? []) as any[]).some((e) => [banana.entry_id, soup.entry_id, singleId].includes(e.id)));

    // ---- 9. request_id replay: a retry is answered from the diary, writes nothing and spends no write budget
    const rid = `live-${randomUUID().slice(0, 8)}-lunch`;
    const replayItems = [
      { name: "banana", grams: 118 },
      { name: "grandma's lentil soup", grams: 300, estimate: { kcal: 210, protein_g: 12, carbs_g: 30, fat_g: 4.5, fiber_g: 8 } },
    ];
    const replayCall = { request_id: rid, meal: "snacks", date: today, timezone: TZ, items: replayItems };
    const first9 = await mike.call("log_meal", replayCall);
    check("9. log_meal with a request_id succeeds (not a replay)", !first9.isError && first9.data.already_logged === false, errOf(first9));
    if (first9.isError) throw new Stop("request_id log_meal failed");
    const firstIds = (first9.data.items as any[]).map((i) => i.entry_id);
    const budgetBefore = writeCalls;
    const replay9 = await mike.call("log_meal", replayCall);
    check(
      "9a. replay returns the same entries with already_logged true",
      !replay9.isError && replay9.data.already_logged === true && same((replay9.data.items as any[]).map((i) => i.entry_id), firstIds),
      errOf(replay9),
    );
    check("9b. replay spends no write budget", writeCalls === budgetBefore, `writes before ${budgetBefore}, after ${writeCalls}`);
    const replayRows = (await rest("diary_entries", { select: "id", client_entry_id: `like.${prefix}${rid}:*`, deleted_at: "is.null" })).rows.length;
    const replayFoods = (await rest("custom_foods", { select: "id", client_entry_id: `like.${prefix}${rid}:*`, deleted_at: "is.null" })).rows.length;
    check("9c. the replay wrote no new rows: 2 entries and 1 custom food for the request_id", replayRows === 2 && replayFoods === 1, `entries ${replayRows}, custom foods ${replayFoods}`);
    const clash = await mike.call("log_meal", { ...replayCall, items: [{ name: "banana", grams: 50 }] });
    check("9d. the same request_id with different foods is refused", clash.isError && clash.data.error === "request_id_reused", errOf(clash));
    const fresh = await mike.call("log_meal", { ...replayCall, request_id: `${rid}-b`, items: [{ name: "banana", grams: 118 }] });
    check("9e. a different request_id logs a new meal", !fresh.isError && fresh.data.already_logged === false && !firstIds.includes(fresh.data.items?.[0]?.entry_id), errOf(fresh));
  } catch (error) {
    if (error instanceof Stop) stopReason = error.message;
    else {
      stopReason = `unexpected error: ${error instanceof Error ? error.message : String(error)}`;
      check("run completed without an unexpected exception", false, stopReason);
    }
  } finally {
    // ---- 8. cleanup: soft-delete anything this grant still has live, then the custom food (hard delete is RLS-blocked)
    const nowIso = isoNow();
    const liveAgent = (await rest("diary_entries", { select: "*", client_entry_id: `like.${prefix}*`, deleted_at: "is.null" })).rows;
    for (const row of liveAgent) await ctx.db.softDelete(row, nowIso);
    const liveCustoms = (await rest("custom_foods", { select: "*", client_entry_id: `like.${prefix}*`, deleted_at: "is.null" })).rows;
    for (const food of liveCustoms) {
      const hard = await rest("custom_foods", { id: `eq.${food.id}` }, { method: "DELETE", prefer: "return=representation" });
      const stillThere = (await byIds("custom_foods", [food.id])).rows.length === 1;
      if (hard.rows.length === 0 && stillThere) note("hard DELETE on custom_foods: 0 rows (RLS has no delete policy for the user), so soft-deleting instead");
      await rest("custom_foods", { id: `eq.${food.id}`, edit_version: `eq.${food.edit_version}` }, { method: "PATCH", body: { deleted_at: nowIso, updated_at: nowIso, edit_version: food.edit_version + 1 }, prefer: "return=representation" });
    }
    if (stopReason) note(`stopped early: ${stopReason}`);
  }

  // ---- 8. verify the diary is back to how it was
  const dayEnd = await findDay(today);
  const liveEnd = dayEnd ? await liveEntriesOfDay(dayEnd.id) : [];
  const liveAgentEnd = (await rest("diary_entries", { select: "id", client_entry_id: `like.${prefix}*`, deleted_at: "is.null" })).rows.length;
  const liveCustomEnd = (await rest("custom_foods", { select: "id", client_entry_id: `like.${prefix}*`, deleted_at: "is.null" })).rows.length;
  const auditRows = (await rest("diary_entries", { select: "id", client_entry_id: `like.${prefix}*`, deleted_at: "not.is.null" })).rows.length;
  check("8. cleanup: no live rows left from this run; live entries back to baseline", liveAgentEnd === 0 && liveCustomEnd === 0 && liveEnd.length === liveBefore.length, `live agent entries ${liveAgentEnd}, live custom foods ${liveCustomEnd}, day entries ${liveEnd.length} (was ${liveBefore.length})`);
  note(`soft-deleted audit rows from this run: ${auditRows} diary entries${dayBefore ? "" : "; the day row was created by this run and is left in place (hard-deleting it would cascade the audit rows)"}`);
}

/* ------------------------------------------------------------------ main */

const label = process.argv[2] ?? "live check";
await runOnce(label);
console.log(`\n${passes} passed, ${failures} failed`);
process.exitCode = failures > 0 ? 1 : 0;
