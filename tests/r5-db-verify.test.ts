// @vitest-environment node
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/* M2-R5-DB-TEST · independent static verification of commit d8cb755 (no database, no Docker, no Supabase CLI).
 * Written by an independent tester, separate from tests/migration-005-shape.test.ts and
 * tests/account-documents-guard-hardening.test.ts, so the checks are re-derived from the SQL itself:
 *  - every table-level key / foreign key / index column and every policy identifier exists on its table;
 *  - every foreign key target is a real key (same column set) of the referenced table;
 *  - no dangling comma before a closing parenthesis;
 *  - migration 008 is byte-identical to the frozen sha256 and its guard function is search_path-safe;
 *  - the hand-off command block (test-results/web-m2/reports/R5-DB.md, gitignored, so skipped when absent)
 *    runs the dry-run first, uses explicit --project-ref and never --linked.
 * `it.fails` marks an open defect (FINDING); a normal `it` is a passing check. */

const ROOT = process.cwd();
const M005 = "supabase/migrations/202611160005_meal_reminders.sql";
const M008 = "supabase/migrations/202612040008_account_documents.sql";
const APPLE_TS = "supabase/functions/delete-account/apple.ts";
const INDEX_TS = "supabase/functions/delete-account/index.ts";
const SHEET = "src/components/DeleteAccountSheet.tsx";
const REPORT = "test-results/web-m2/reports/R5-DB.md";
/** The frozen guard is on the SQL, not the approval header: Fin approved migration 008 on Dec 12, 2026 (3:54 PM CT) and its
 *  stale "HELD FOR APPROVAL" first line became a two-line approval note. Everything BELOW those two lines is still
 *  byte-identical to the file as first reviewed (sha256 of the original line 2 onward; the original whole-file hash was
 *  fdccc8bb2771716c37a58c2a08d8713d7447e04b92c2570d405ce338a29b25de). */
const M008_HEADER_LINES = 2;
const FROZEN_008_SHA256 = "ba6e5596e8b517c575dec81b91da9be40017f1903d302575d510a75f7d4d939e";

const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const stripLineComments = (sql: string) => sql.replace(/--[^\n]*/g, "");
const stripStringLiterals = (sql: string) => sql.replace(/'(?:[^']|'')*'/g, "''");
const splitCols = (list: string) =>
  list
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/** Index of the ')' that closes the '(' at `open`, or -1. */
function closeParen(sql: string, open: number): number {
  let depth = 0;
  for (let i = open; i < sql.length; i++) {
    if (sql[i] === "(") depth++;
    else if (sql[i] === ")") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Splits a table body on commas that sit at paren depth 0. */
function topLevelItems(body: string): string[] {
  const items: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of body) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      items.push(current.trim());
      current = "";
    } else current += ch;
  }
  if (current.trim()) items.push(current.trim());
  return items;
}

interface ParsedTable {
  name: string;
  body: string;
  columns: Set<string>;
  /** Every column set that is a PRIMARY KEY or non-partial UNIQUE (table-level, inline, or unique index). */
  keys: string[][];
  /** Column sets that must exist on the table (partial unique indexes, plain indexes). */
  columnRefs: string[][];
  foreignKeys: Array<{ local: string[]; refTable: string; refColumns: string[] }>;
}

function parseTables(sql: string): Map<string, ParsedTable> {
  const tables = new Map<string, ParsedTable>();
  const createRe = /create table (?:if not exists )?public\.(\w+)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = createRe.exec(sql))) {
    const open = m.index + m[0].length - 1;
    const close = closeParen(sql, open);
    const body = sql.slice(open + 1, close);
    const table: ParsedTable = { name: m[1], body, columns: new Set(), keys: [], columnRefs: [], foreignKeys: [] };
    for (const item of topLevelItems(body)) {
      const named = /^constraint \w+ ([\s\S]*)$/.exec(item);
      const def = named ? named[1] : item;
      let hit: RegExpExecArray | null;
      if ((hit = /^primary key \(([^)]*)\)/.exec(def)) || (hit = /^unique \(([^)]*)\)/.exec(def))) {
        table.keys.push(splitCols(hit[1]));
        table.columnRefs.push(splitCols(hit[1]));
      } else if ((hit = /^foreign key \(([^)]*)\)\s*references public\.(\w+)\s*\(([^)]*)\)/.exec(def))) {
        table.foreignKeys.push({ local: splitCols(hit[1]), refTable: hit[2], refColumns: splitCols(hit[3]) });
      } else if (/^check\b/.test(def)) {
        // table-level CHECK: no column of its own
      } else {
        const name = /^(\w+)/.exec(item)?.[1];
        if (!name || /^(primary|unique|foreign|check|constraint)$/.test(name)) continue;
        table.columns.add(name);
        if (/\bprimary key\b/.test(item)) table.keys.push([name]);
        const inline = /\breferences ([\w.]+)\s*\(([^)]*)\)/.exec(item);
        if (inline && inline[1].startsWith("public.")) {
          table.foreignKeys.push({ local: [name], refTable: inline[1].slice(7), refColumns: splitCols(inline[2]) });
        }
      }
    }
    tables.set(table.name, table);
  }
  // Indexes. Partial unique indexes can never back a foreign key, so they only count as column references.
  const idxRe = /create (unique )?index (?:if not exists )?\w+\s+on public\.(\w+)\s*\(([^)]*)\)(\s+where[^;]*)?;/g;
  while ((m = idxRe.exec(sql))) {
    const table = tables.get(m[2]);
    if (!table) continue;
    const cols = splitCols(m[3]);
    table.columnRefs.push(cols);
    if (m[1] && !m[4]) table.keys.push(cols);
  }
  return tables;
}

const sql005 = stripLineComments(read(M005));
const sql008 = stripLineComments(read(M008));
const tables005 = parseTables(sql005);

describe("M2-R5-DB-TEST · migration 005 (independent static scan)", () => {
  it("the parser sees every table the migration creates (the scan is not vacuous)", () => {
    expect(tables005.size).toBe(11);
    expect(tables005.has("reminder_preferences")).toBe(true);
    expect(tables005.get("reminder_meals")?.keys.length).toBeGreaterThanOrEqual(2);
  });

  it("reminder_preferences has no key naming a missing column (the production failure, fixed)", () => {
    const prefs = tables005.get("reminder_preferences")!;
    expect(prefs.columns.has("id")).toBe(false);
    for (const key of prefs.keys) {
      for (const col of key) expect(prefs.columns.has(col)).toBe(true);
    }
    expect(sql005).not.toMatch(/reminder_preferences_owner_id_id_key/);
    expect(sql005).not.toMatch(/reminder_preferences[\s\S]{0,400}unique \(owner_id, id\)/);
  });

  it("every column named in a key, index or column reference exists on its table", () => {
    const problems: string[] = [];
    for (const t of tables005.values()) {
      for (const refs of [...t.keys, ...t.columnRefs]) {
        for (const col of refs) if (!t.columns.has(col)) problems.push(`${t.name}.${col}`);
      }
      for (const fk of t.foreignKeys) {
        for (const col of fk.local) if (!t.columns.has(col)) problems.push(`${t.name} fk local ${col}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("every foreign key to a table in this file targets a real key (same column set) of that table", () => {
    const problems: string[] = [];
    for (const t of tables005.values()) {
      for (const fk of t.foreignKeys) {
        if (fk.refTable === "auth") continue;
        const target = tables005.get(fk.refTable);
        if (!target) {
          problems.push(`${t.name} -> ${fk.refTable}: table not defined in 005 (must exist from 002/004)`);
          continue;
        }
        const want = [...fk.refColumns].sort().join(",");
        const ok = target.keys.some((k) => [...k].sort().join(",") === want);
        if (!ok) problems.push(`${t.name} -> ${fk.refTable}(${fk.refColumns.join(",")}): no matching key`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("no table body ends in a dangling comma or has an empty list item (the edit left valid SQL)", () => {
    const bodies = [...tables005.values()].map((t) => t.body.trimEnd());
    for (const body of bodies) expect(body.endsWith(",")).toBe(false);
    expect(stripStringLiterals(sql005)).not.toMatch(/,\s*\)/);
    expect(stripStringLiterals(sql005)).not.toMatch(/,\s*,/);
  });

  it("every policy identifier is a column of the table it is on, or a SQL keyword / auth helper", () => {
    const keywords = new Set([
      "select", "insert", "update", "delete", "for", "to", "using", "with", "check", "authenticated", "anon",
      "true", "false", "null", "and", "or", "is", "not", "distinct", "from", "create", "policy",
    ]);
    const problems: string[] = [];
    const policyRe = /create policy (\w+) on public\.(\w+)([\s\S]*?);/g;
    let m: RegExpExecArray | null;
    let count = 0;
    const stripped = stripStringLiterals(sql005);
    while ((m = policyRe.exec(stripped))) {
      count++;
      const table = tables005.get(m[2]);
      if (!table) {
        problems.push(`${m[1]}: table ${m[2]} unknown`);
        continue;
      }
      const expr = m[3];
      for (const id of expr.matchAll(/(?<![\w.])([a-z_][a-z0-9_]*)(?![\w(.])/g)) {
        const word = id[1];
        if (keywords.has(word) || table.columns.has(word)) continue;
        problems.push(`${m[1]} on ${table.name}: ${word}`);
      }
    }
    expect(count).toBeGreaterThanOrEqual(20);
    expect(problems).toEqual([]);
  });

  it("consents and audit_log, which 005 writes to, have the columns the trigger and function use (002)", () => {
    const core = stripLineComments(read("supabase/migrations/202611150002_core_schema.sql"));
    const consents = parseTables(core).get("consents");
    const audit = parseTables(core).get("audit_log");
    for (const col of ["user_id", "consent_type", "version"]) expect(consents?.columns.has(col)).toBe(true);
    for (const col of ["actor_id", "action", "target_table", "target_id", "metadata"]) expect(audit?.columns.has(col)).toBe(true);
  });
});

describe("M2-R5-DB-TEST · migration 008 (independent static check)", () => {
  it("everything below the approval header is byte-identical to the frozen sha256", () => {
    const body = readFileSync(join(ROOT, M008), "utf8").split("\n").slice(M008_HEADER_LINES).join("\n");
    expect(createHash("sha256").update(body).digest("hex")).toBe(FROZEN_008_SHA256);
  });

  it("the header records that Fin approved it (applied Dec 4, approved Dec 12, 2026, 3:54 PM CT)", () => {
    const header = readFileSync(join(ROOT, M008), "utf8").split("\n").slice(0, M008_HEADER_LINES).join("\n");
    expect(header).toMatch(/Applied to production on Dec 4, 2026/);
    expect(header).toMatch(/approved by Fin on Dec 12, 2026, 3:54 PM CT/);
    expect(header).not.toMatch(/HELD FOR APPROVAL|NOT applied/);
  });

  it("the guard function pins search_path to empty in its header", () => {
    const header = /create or replace function public\.account_documents_guard\(\)([\s\S]*?)\$\$/.exec(sql008);
    expect(header).not.toBeNull();
    expect(header![1]).toMatch(/set search_path = ''/);
  });

  it("the guard body has no unqualified function call (only now() via pg_catalog) and no table reference", () => {
    const body = /as \$\$([\s\S]*?)\$\$;/.exec(sql008)![1];
    const calls = [...body.matchAll(/\b([\w.]+)\s*\(/g)].map((c) => c[1]);
    expect(calls.filter((c) => c !== "now" && c !== "pg_catalog.now")).toEqual([]);
    expect(body).not.toMatch(/\bfrom public\.|\binto public\.|\bjoin\b|\bupdate public\./i);
  });

  it("the table, index and trigger references are schema-qualified", () => {
    expect(sql008).toMatch(/create table if not exists public\.account_documents/);
    expect(sql008).toMatch(/references auth\.users\(id\)/);
    expect(sql008).toMatch(/execute function public\.account_documents_guard\(\)/);
    expect(sql008).toMatch(/on public\.account_documents \(owner_id, updated_at\)/);
  });

  it("the guard blocks identity changes and backwards edit_version", () => {
    const body = /as \$\$([\s\S]*?)\$\$;/.exec(sql008)![1];
    for (const col of ["owner_id", "doc_key", "created_at"]) {
      expect(body).toMatch(new RegExp(`new\\.${col} is distinct from old\\.${col}`));
    }
    expect(body).toMatch(/new\.edit_version < old\.edit_version/);
  });

  it("RLS is on and every policy is owner-only", () => {
    expect(sql008).toMatch(/alter table public\.account_documents enable row level security/);
    const policies = [...sql008.matchAll(/create policy \w+ on public\.account_documents([\s\S]*?);/g)].map((m) => m[1]);
    expect(policies.length).toBe(3);
    for (const p of policies) {
      expect(p).toMatch(/auth\.uid\(\) = owner_id/);
      expect(p).not.toMatch(/\btrue\b/);
    }
    expect(sql008).not.toMatch(/for delete/i);
  });

  it("anon and authenticated are revoked before the authenticated grant, and anon is never granted", () => {
    const revokeAnon = sql008.indexOf("revoke all on public.account_documents from anon");
    const revokeAuth = sql008.indexOf("revoke all on public.account_documents from authenticated");
    const grant = sql008.indexOf("grant select, insert, update on public.account_documents to authenticated");
    expect(revokeAnon).toBeGreaterThan(-1);
    expect(revokeAuth).toBeGreaterThan(-1);
    expect(grant).toBeGreaterThan(Math.max(revokeAnon, revokeAuth));
    expect(sql008).not.toMatch(/grant[^;]*\banon\b/i);
  });
});

describe("M2-R5-DB-TEST · delete-account already-deleted path (static)", () => {
  it("the already_deleted branch sets account_already_deleted and never calls Apple", () => {
    const src = read(INDEX_TS);
    const branch = /if \(result\.ok && result\.status === "already_deleted"\) \{([\s\S]*?)\} else if \(result\.ok\)/.exec(src);
    expect(branch).not.toBeNull();
    expect(branch![1]).toMatch(/reason: "account_already_deleted"/);
    expect(branch![1]).not.toMatch(/revokeAppleTokens/);
    expect(branch![1]).not.toMatch(/no_apple_identity/);
  });

  it("the Apple identities come only from the verified GoTrue user, never from the request body", () => {
    const src = read(INDEX_TS);
    const assignments = [...src.matchAll(/\bappleSubjects = ([^;]+);/g)].map((m) => m[1].trim());
    expect(assignments).toEqual(["found.appleSubjects ?? []"]);
    expect(src).toMatch(/const appleCode = await readAppleCode\(request\);/);
  });

  it("the reason message does not claim the account has no Apple identity", () => {
    const src = read(APPLE_TS);
    const line = /account_already_deleted: "([^"]*)"/.exec(src);
    expect(line).not.toBeNull();
    expect(line![1]).not.toMatch(/identity|isn’t linked|not linked|no Apple/i);
  });

  it("the sheet's already-deleted lead says nothing new was removed and does not say this call deleted data", () => {
    const src = read(SHEET);
    expect(src).toContain("This account was already deleted on our servers, so nothing new was removed there.");
    // Localized (2026-12-21): each lead is one whole t() message, one per erased/kept outcome.
    const branch = /alreadyDeleted\s*\?\s*erased\s*\?\s*t\("([^"]*)"\)\s*:\s*t\("([^"]*)"\)/.exec(src);
    expect(branch).not.toBeNull();
    for (const lead of [branch![1], branch![2]]) {
      expect(lead).not.toMatch(/\bwere deleted\b|\bwas deleted from this device\b|\bdeleted your\b/);
    }
  });
});

describe("M2-R5-DB-TEST · hand-off command block (test-results report; skipped when absent)", () => {
  const reportPath = join(ROOT, REPORT);
  const block = existsSync(reportPath)
    ? /## Hand-off[^\n]*\n```[^\n]*\n([\s\S]*?)```/.exec(readFileSync(reportPath, "utf8"))?.[1] ?? null
    : null;
  const lines = (block ?? "").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  const runnable = block !== null;

  it.skipIf(!runnable)("never uses --linked and passes --project-ref on every supabase command", () => {
    expect(block!).not.toMatch(/--linked/);
    const cmds = lines.filter((l) => /^supabase\s/.test(l));
    expect(cmds.length).toBeGreaterThanOrEqual(3);
    for (const c of cmds) expect(c).toMatch(/--project-ref lunogrxfxqgvblyarchc/);
  });

  it.skipIf(!runnable)("runs the dry-run before the real push, and the real push before the deploy", () => {
    const dry = lines.findIndex((l) => /db push --dry-run --include-all/.test(l));
    const push = lines.findIndex((l) => /^supabase db push --include-all/.test(l));
    const deploy = lines.findIndex((l) => /^supabase functions deploy delete-account/.test(l));
    expect(dry).toBeGreaterThan(-1);
    expect(push).toBeGreaterThan(dry);
    expect(deploy).toBeGreaterThan(push);
  });

  it.skipIf(!runnable)("copies the tree to a scratch dir and removes 007 (barcode_label_submissions) only there", () => {
    expect(block!).toMatch(/cp -R supabase "\$SCRATCH\/supabase"/);
    expect(block!).toMatch(/rm "\$SCRATCH\/supabase\/migrations\/202612020007_barcode_label_submissions\.sql"/);
    expect(block!.indexOf("rm ")).toBeLessThan(block!.indexOf("supabase db push --dry-run"));
    expect(block!).not.toMatch(/rm [^\n]*migrations\/2026110\d/);
  });

  it.fails(
    "FINDING R5-DB-TEST-1: a failed or unexpected dry-run must stop the block before the real push and the deploy (no set -e, no && chaining, so they run anyway)",
    () => {
      const chained = /\bset -e\b|\bset -o errexit\b|&&/.test(block ?? "");
      expect(chained).toBe(true);
    },
  );
});
