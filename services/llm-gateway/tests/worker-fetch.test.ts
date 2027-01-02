import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { verifySupabaseUser } from "../src/auth";
import { hasMikePro } from "../../../supabase/functions/_shared/mikePro";

/* Cloudflare Workers throws on fetch(..., { redirect: "error" }). Node allows it, so tests with a mocked fetch passed while
 * the live gateway answered every signed-in person with 401 (found 2027-01-01). Use "manual"; a 3xx is never `ok`. */
const workers = (status = 200, body: unknown = {}) => async (_url: unknown, init?: RequestInit) => {
  if (init?.redirect === "error") throw new TypeError('Invalid redirect value, must be one of "follow" or "manual"');
  return new Response(status === 302 ? null : JSON.stringify(body), { status, headers: status === 302 ? { location: "https://elsewhere.test" } : {} });
};
const id = "710e490c-0710-468c-bcb7-000000000003";
const request = (n: number) => new Request("https://g.test", { headers: { authorization: `Bearer aaaaaaaaaaaa.bbbbbbbbbbbb.signature${n}` } });

it("signs people in under the Workers fetch rules, and refuses a redirect", async () => {
  expect(await verifySupabaseUser(request(1), "https://s.test", "anon", workers(200, { id }))).toMatchObject({ id });
  expect(await verifySupabaseUser(request(2), "https://s.test", "anon", workers(302))).toBeNull();
  const user = { id, token: "t" };
  expect(await hasMikePro(user, "https://s.test", "anon", workers(200, [{ status: "active", source: "grandfathered", expires_at: null }]))).toBe(true);
  expect(await hasMikePro(user, "https://s.test", "anon", workers(200, []))).toBe(false);
  expect(await hasMikePro(user, "https://s.test", "anon", workers(302))).toBeNull();
});

it("no gateway source asks fetch for the unsupported mode", () => {
  const src = fileURLToPath(new URL("../src/", import.meta.url));
  for (const file of readdirSync(src, { recursive: true }) as string[]) {
    if (file.endsWith(".ts")) expect(readFileSync(src + file, "utf8"), file).not.toMatch(/redirect:\s*"error"/);
  }
});
