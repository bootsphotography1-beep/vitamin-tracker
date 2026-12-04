// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/* M2-R5-DB · migration 008 (account_documents) is frozen for the owner to apply. Its guard trigger function pins an empty
 * search_path (D1 testers' low-risk hardening). Fixed text checks only; nothing here runs SQL. */

const SQL = readFileSync(join(process.cwd(), "supabase/migrations/202612040008_account_documents.sql"), "utf8");

describe("migration 008 · account_documents guard function", () => {
  const fn = /create or replace function public\.account_documents_guard\(\)[\s\S]*?\$\$;/.exec(SQL)?.[0] ?? "";

  it("pins search_path so the trigger cannot resolve names through the caller's path", () => {
    expect(fn).not.toBe("");
    expect(fn).toMatch(/language plpgsql\s+set search_path = ''\s+as \$\$/);
  });

  it("is still invoker-rights (no security definer) and still guards identity and edit_version", () => {
    expect(fn).not.toMatch(/security definer/i);
    expect(fn).toMatch(/new\.owner_id is distinct from old\.owner_id/);
    expect(fn).toMatch(/new\.edit_version < old\.edit_version/);
  });
});
