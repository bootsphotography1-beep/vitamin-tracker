// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";
import {
  handleRequest,
  normalizeFoodSearchRequest,
  resetFoodSearchRateLimiter,
  type Env,
  type FetchLike,
} from "../supabase/functions/food-search/index.ts";

const PUBLIC_KEY = "sb_publishable_testkey";
const env: Env = {
  USDA_API_KEY: "usda-test-key-123",
  SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: PUBLIC_KEY }),
};

function post(body: unknown, headers: Record<string, string> = { apikey: PUBLIC_KEY }): Request {
  return new Request("https://example.supabase.co/functions/v1/food-search", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function upstream(status: number, body: unknown) {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetchLike: FetchLike = async (input, init) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  };
  return { calls, fetchLike };
}

beforeEach(() => resetFoodSearchRateLimiter());

describe("food-search request validation", () => {
  it("bounds the query, page size and data types", () => {
    expect(normalizeFoodSearchRequest({ query: "a" })).toBeNull();
    expect(normalizeFoodSearchRequest({ query: "x".repeat(101) })).toBeNull();
    expect(normalizeFoodSearchRequest(null)).toBeNull();
    const ok = normalizeFoodSearchRequest({
      query: "  kirkland   coconut water ",
      dataType: ["Branded", "Evil", 4],
      pageSize: 9999,
    });
    expect(ok).toEqual({ query: "kirkland coconut water", dataType: ["Branded"], pageSize: 200 });
    expect(normalizeFoodSearchRequest({ query: "oat" })?.dataType).toContain("Foundation");
  });
});

describe("food-search function", () => {
  it("holds the USDA key server-side and returns FDC foods", async () => {
    const { calls, fetchLike } = upstream(200, { foods: [{ fdcId: 1, description: "COCONUT WATER" }], totalHits: 99 });
    const res = await handleRequest(post({ query: "kirkland coconut water", dataType: ["Branded"], pageSize: 25 }), {
      env,
      fetch: fetchLike,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ foods: [{ fdcId: 1, description: "COCONUT WATER" }] });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.nal.usda.gov/fdc/v1/foods/search?api_key=usda-test-key-123");
    expect(calls[0].body).toEqual({
      query: "kirkland coconut water",
      dataType: ["Branded"],
      pageSize: 25,
      requireAllWords: false,
    });
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("answers 503 usda_not_configured when the secret is unset, so the app falls back", async () => {
    const { calls, fetchLike } = upstream(200, { foods: [] });
    const res = await handleRequest(post({ query: "oat" }), { env: { ...env, USDA_API_KEY: undefined }, fetch: fetchLike });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "usda_not_configured" });
    expect(calls).toHaveLength(0);
  });

  it("rejects callers without the project's public key", async () => {
    const { calls, fetchLike } = upstream(200, { foods: [] });
    const none = await handleRequest(post({ query: "oat" }, {}), { env, fetch: fetchLike });
    const wrong = await handleRequest(post({ query: "oat" }, { apikey: "sb_publishable_other" }), { env, fetch: fetchLike });
    const bearer = await handleRequest(post({ query: "oat" }, { authorization: `Bearer ${PUBLIC_KEY}` }), { env, fetch: fetchLike });
    expect(none.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(bearer.status).toBe(200);
    expect(calls).toHaveLength(1);
  });

  it("passes a USDA rate limit through as 429 and an outage as 502", async () => {
    const limited = await handleRequest(post({ query: "oat" }), { env, fetch: upstream(429, {}).fetchLike });
    expect(limited.status).toBe(429);
    const down = await handleRequest(post({ query: "oat" }), { env, fetch: upstream(500, {}).fetchLike });
    expect(down.status).toBe(502);
  });

  it("answers 400 for bad bodies, 405 for other methods, and handles preflight", async () => {
    const { fetchLike } = upstream(200, { foods: [] });
    expect((await handleRequest(post("not json"), { env, fetch: fetchLike })).status).toBe(400);
    expect((await handleRequest(post({ query: "" }), { env, fetch: fetchLike })).status).toBe(400);
    const get = new Request("https://x.test/functions/v1/food-search", { method: "GET" });
    expect((await handleRequest(get, { env, fetch: fetchLike })).status).toBe(405);
    const options = new Request("https://x.test/functions/v1/food-search", { method: "OPTIONS" });
    expect((await handleRequest(options, { env, fetch: fetchLike })).status).toBe(204);
  });

  it("rate limits one client without touching USDA again", async () => {
    const { calls, fetchLike } = upstream(200, { foods: [] });
    let last = 200;
    for (let i = 0; i < 95; i += 1) {
      last = (await handleRequest(post({ query: "oat" }, { apikey: PUBLIC_KEY, "x-real-ip": "1.2.3.4" }), { env, fetch: fetchLike })).status;
    }
    expect(last).toBe(429);
    expect(calls.length).toBe(90);
  });
});
