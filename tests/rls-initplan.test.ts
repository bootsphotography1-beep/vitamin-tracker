// @vitest-environment node
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script, no type declarations
import { hasUnwrappedAuthCall, summarize } from "../scripts/check-rls-initplan.mjs";

/* Static guard for the RLS initplan fix: a bare `auth.uid()` in a policy is re-evaluated per row, while
 * `(select auth.uid())` is planned once per statement. No database is involved: the migrations are parsed and the
 * FINAL policy set (later drop/create wins) is checked. */

describe("hasUnwrappedAuthCall", () => {
  it("flags bare auth/current_setting calls", () => {
    expect(hasUnwrappedAuthCall("auth.uid() = owner_id")).toBe(true);
    expect(hasUnwrappedAuthCall("auth.jwt() ->> 'role' = 'x'")).toBe(true);
    expect(hasUnwrappedAuthCall("current_setting('app.x', true) = 'on'")).toBe(true);
    expect(hasUnwrappedAuthCall("(select auth.uid()) = a or auth.uid() = b")).toBe(true);
  });
  it("accepts the (select ...) wrapper", () => {
    expect(hasUnwrappedAuthCall("(select auth.uid()) = owner_id")).toBe(false);
    expect(hasUnwrappedAuthCall("( SELECT auth.role() ) = 'service_role'")).toBe(false);
    expect(hasUnwrappedAuthCall("(select current_setting('app.x', true)) = 'on'")).toBe(false);
    expect(hasUnwrappedAuthCall("((select auth.jwt()) ->> 'role') = 'x'")).toBe(false);
  });
  it("ignores expressions without auth calls", () => {
    expect(hasUnwrappedAuthCall("true")).toBe(false);
    expect(hasUnwrappedAuthCall("status = 'published'")).toBe(false);
    expect(hasUnwrappedAuthCall(null)).toBe(false);
  });
});

describe("final RLS policies in supabase/migrations", () => {
  const { total, unwrapped, policies } = summarize("supabase/migrations");

  it("parses the policy set (later migrations replace earlier ones)", () => {
    expect(total).toBeGreaterThan(40);
    const names = new Set(policies.map((p: { table: string; name: string }) => `${p.table}.${p.name}`));
    expect(names.size).toBe(total);
    expect(names.has("diary_days.diary_days_select_own")).toBe(true);
  });

  it("wraps every auth.uid()/current_setting() call in (select ...)", () => {
    expect(unwrapped.map((p: { table: string; name: string }) => `${p.table}.${p.name}`)).toEqual([]);
  });
});
