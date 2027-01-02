import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { verifySupabaseUser } from "../src/auth";
import type { Env } from "../src/env";
import { groundBarcode, groundFood } from "../src/grounding";
import { handle } from "../src/index";
import { memoryLimiter } from "../src/limits";
import { b64, jpegWithExif } from "./support";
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

it("calls the runtime's own fetch the way Workers allows, all the way to Gemini and the food lookups", async () => {
  // Workers' fetch throws when it is called as a method of another object (`deps.fetch(...)`).
  const seen: string[] = [];
  vi.stubGlobal("fetch", async function (this: unknown, input: unknown) {
    if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
    const url = String(input);
    seen.push(new URL(url).host);
    if (url.includes("/auth/v1/user")) return Response.json({ id });
    if (url.includes("user_entitlements")) return Response.json([{ status: "active", source: "grandfathered", expires_at: null }]);
    if (url.includes("generativelanguage")) return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify([
      { name: "rice", preparation: "", estimated_grams: 100, portion_hint: "100 g", confidence: 0.9, usda_query: "rice white cooked" }]) }] } }] });
    return Response.json({ foods: [] });
  });
  const reply = await handle(new Request("https://g.test/photo-log", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer aaaaaaaaaaaa.bbbbbbbbbbbb.signature9" },
    body: JSON.stringify({ image: { data: b64(jpegWithExif()) } }),
  }), { SUPABASE_URL: "https://s.test", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service", GEMINI_API_KEY: "k", GEMINI_BILLING_TIER: "paid", USDA_API_KEY: "u" } as Env,
  { waitUntil() {} }, { limiter: memoryLimiter() });
  vi.unstubAllGlobals();
  expect(reply.status).toBe(200);
  expect(((await reply.json()) as { model: string }).model).toBe("gemini-2.5-flash-lite");
  expect(seen).toContain("api.nal.usda.gov");
});

it("writes lookups under a key the food_lookup_cache table accepts", async () => {
  // The table's check refused "usda-whole-v2:..." (a digit before the colon), and a refused write is silent.
  const sql = readFileSync(fileURLToPath(new URL("../../../supabase/migrations/202612190001_llm_gateway_cache_and_coach_memory.sql", import.meta.url)), "utf8");
  const shape = new RegExp(/cache_key ~ '([^']+)'/.exec(sql)![1]);
  const keys: string[] = [];
  const deps = { supabaseUrl: "https://s.test", serviceKey: "k", usdaKey: "u", limiter: memoryLimiter(), usdaHourlyCap: 900, defer: () => {},
    fetch: async (url: unknown, init?: RequestInit) => {
      if (init?.method === "POST" && String(url).includes("food_lookup_cache")) keys.push(JSON.parse(String(init.body)).cache_key);
      return Response.json(String(url).includes("food_lookup_cache") ? [] : { foods: [] });
    } };
  await groundFood("tofu, stir-fried", {}, deps);
  await groundFood("granola bar", { packaged: true }, deps);
  await groundBarcode("012345678905", deps);
  expect(keys).toHaveLength(3);
  for (const key of keys) expect(key).toMatch(shape);
});
