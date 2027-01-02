// @vitest-environment node
/** Mike's Gemini modes on the mike-chat Edge Function: the photo scan
 *  (`kind: "vision"`) and verified online recipes (`kind: "recipes"`). Gemini,
 *  Supabase Auth and recipe pages are all mocked — no network, no secrets. */

import { beforeEach, describe, expect, it } from "vitest";
import { handleRequest, resetGuestRateLimiter, type Env, type FetchLike } from "../supabase/functions/mike-chat/index.ts";
import { buildGeminiBody, parseGeminiPayload } from "../supabase/functions/mike-chat/gemini.ts";
import { normalizeVisionRequest, parseVisionItems } from "../supabase/functions/mike-chat/vision.ts";
import {
  discoveryUrls,
  extractRecipeNodes,
  fetchRecipePage,
  isoMinutes,
  nutrientAmount,
  publishedNutrition,
  ratingOf,
  safeRecipeUrl,
  toVerifiedRecipe,
} from "../supabase/functions/mike-chat/recipes.ts";

const API_KEY = "test-key-abcdefghijklmnop";
const env: Env = {
  MIKE_AI_PROVIDER: "gemini",
  MIKE_AI_API_KEY: API_KEY,
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_testkey",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function geminiReply(text: string, sources: string[] = []): Response {
  return json({
    candidates: [{
      content: { parts: [{ text }] },
      groundingMetadata: { groundingChunks: sources.map((uri) => ({ web: { uri } })) },
    }],
  });
}

function post(body: unknown): Request {
  return new Request("https://project.supabase.co/functions/v1/mike-chat", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer signed-in-jwt" },
    body: JSON.stringify(body),
  });
}

function recipePage(recipe: Record<string, unknown>): Response {
  const html = `<html><head><script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [{ "@type": "WebPage", name: "x" }, { "@type": "Recipe", ...recipe }],
  })}</script></head><body>…</body></html>`;
  return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
}

const SALMON = {
  name: "Honey Garlic Salmon",
  image: ["https://img.example.com/salmon.jpg"],
  recipeYield: ["4", "4 servings"],
  totalTime: "PT25M",
  recipeIngredient: ["4 salmon fillets", "2 tbsp honey", "3 cloves garlic"],
  recipeInstructions: [{ "@type": "HowToStep", text: "Whisk the glaze." }, { "@type": "HowToStep", text: "Bake 12 minutes." }],
  aggregateRating: { "@type": "AggregateRating", ratingValue: "4.8", ratingCount: "1520" },
  nutrition: { calories: "412 kcal", proteinContent: "34 g", carbohydrateContent: "18g", fatContent: "22 g", sodiumContent: "510 mg" },
};

beforeEach(() => resetGuestRateLimiter());

describe("Gemini request shape", () => {
  it("asks for JSON with a schema, or searches Google — never both", () => {
    const schemaBody = buildGeminiBody({ system: "s", parts: [{ text: "u" }], schema: { type: "OBJECT" } });
    expect((schemaBody.generationConfig as Record<string, unknown>).responseMimeType).toBe("application/json");
    expect(schemaBody.tools).toBeUndefined();
    const searchBody = buildGeminiBody({ system: "s", parts: [{ text: "u" }], schema: { type: "OBJECT" }, googleSearch: true });
    expect(searchBody.tools).toEqual([{ google_search: {} }]);
    expect((searchBody.generationConfig as Record<string, unknown>).responseSchema).toBeUndefined();
  });

  it("reads the reply text and only https grounding sources", () => {
    const result = parseGeminiPayload({
      candidates: [{
        content: { parts: [{ text: "{\"a\":" }, { text: "1}" }] },
        groundingMetadata: { groundingChunks: [{ web: { uri: "https://a.example/x" } }, { web: { uri: "http://b.example" } }] },
      }],
    });
    expect(result).toEqual({ text: "{\"a\":1}", sources: ["https://a.example/x"] });
  });
});

describe("photo scan", () => {
  it("accepts only small JPEG, PNG or WebP photos", () => {
    expect("error" in normalizeVisionRequest({ image: { mimeType: "image/gif", data: "AAAA" } })).toBe(true);
    expect("error" in normalizeVisionRequest({ image: { mimeType: "image/jpeg", data: "not base64!" } })).toBe(true);
    expect(normalizeVisionRequest({ image: { mimeType: "image/jpeg", data: "AAAA" }, mealSlot: "lunch" }))
      .toEqual({ mimeType: "image/jpeg", data: "AAAA", mealSlot: "lunch" });
  });

  it("keeps sane items only and never passes nutrition through", () => {
    const items = parseVisionItems(JSON.stringify({
      items: [
        { name: "salmon, cooked", grams: 140.4, preparation: "grilled", confidence: 0.9, calories: 300 },
        { name: "", grams: 50, confidence: 1 },
        { name: "olive oil", grams: -2, confidence: 0.5 },
        { name: "white rice, cooked", grams: 9000, confidence: 3 },
      ],
    }));
    expect(items).toEqual([
      { name: "salmon, cooked", grams: 140, preparation: "grilled", confidence: 0.9 },
      { name: "white rice, cooked", grams: 1500, preparation: "", confidence: 1 },
    ]);
  });

  it("sends the photo to native Gemini with the API key header and returns items", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const fetchImpl: FetchLike = async (input, init = {}) => {
      const url = String(input);
      seen.push({ url, init });
      if (url.endsWith("/auth/v1/user")) return json({ id: "user-1", is_anonymous: false });
      if (url.includes("/rest/v1/user_entitlements")) return json([{ status: "active", source: "grandfathered", expires_at: null }]);
      return geminiReply(JSON.stringify({ items: [{ name: "banana, raw", grams: 118, confidence: 0.95 }] }));
    };
    const response = await handleRequest(
      post({ kind: "vision", image: { mimeType: "image/jpeg", data: "AAAA" }, mealSlot: "breakfast" }),
      { env, fetch: fetchImpl },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [{ name: "banana, raw", grams: 118, preparation: "", confidence: 0.95 }] });
    const gemini = seen.find((call) => call.url.includes(":generateContent"))!;
    expect(gemini.url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent");
    expect((gemini.init.headers as Record<string, string>)["x-goog-api-key"]).toBe(API_KEY);
    const body = JSON.parse(String(gemini.init.body));
    expect(body.contents[0].parts[1]).toEqual({ inline_data: { mime_type: "image/jpeg", data: "AAAA" } });
  });

  it("refuses a photo from an account without Mike Pro and never calls Gemini", async () => {
    const seen: string[] = [];
    const fetchImpl: FetchLike = async (input) => {
      seen.push(String(input));
      return String(input).endsWith("/auth/v1/user") ? json({ id: "user-1", is_anonymous: false }) : json([]);
    };
    const response = await handleRequest(post({ kind: "vision", image: { mimeType: "image/jpeg", data: "AAAA" } }), { env, fetch: fetchImpl });
    expect(response.status).toBe(403);
    expect(seen.some((url) => url.includes(":generateContent"))).toBe(false);
  });

  it("is unavailable on a non-Gemini provider", async () => {
    const fetchImpl: FetchLike = async (input) => String(input).includes("user_entitlements")
      ? json([{ status: "active", source: "grandfathered", expires_at: null }]) : json({ id: "user-1" });
    const response = await handleRequest(
      post({ kind: "vision", image: { mimeType: "image/jpeg", data: "AAAA" } }),
      { env: { ...env, MIKE_AI_PROVIDER: "groq" }, fetch: fetchImpl },
    );
    expect(response.status).toBe(503);
  });

  it("still caps chat requests at 64 KB", async () => {
    const response = await handleRequest(post({ prompt: "x".repeat(70_000) }), { env, fetch: async () => json({}) });
    expect(response.status).toBe(413);
  });
});

describe("recipe pages", () => {
  it("reads published nutrition, rating, servings, time and steps from JSON-LD", () => {
    const [node] = extractRecipeNodes(`<script type="application/ld+json">${JSON.stringify({ "@graph": [{ "@type": "Recipe", ...SALMON }] })}</script>`);
    const recipe = toVerifiedRecipe(node, "https://www.example-recipes.com/honey-salmon")!;
    expect(recipe).toMatchObject({
      title: "Honey Garlic Salmon",
      sourceName: "example-recipes.com",
      servings: 4,
      prepMinutes: 25,
      rating: 4.8,
      ratingCount: 1520,
      nutritionBasis: "published",
      nutrition: { calories: 412, proteinGrams: 34, carbGrams: 18, fatGrams: 22, sodiumMg: 510 },
      steps: ["Whisk the glaze.", "Bake 12 minutes."],
      image: "https://img.example.com/salmon.jpg",
    });
  });

  it("keeps a matching publisher recipe even if ratings are sparse or absent", () => {
    expect(toVerifiedRecipe({ "@type": "Recipe", ...SALMON, aggregateRating: { ratingValue: 4.4, ratingCount: 9 } }, "https://a.com/r"))
      .toMatchObject({ rating: 4.4, ratingCount: 9 });
    expect(toVerifiedRecipe({ "@type": "Recipe", ...SALMON, aggregateRating: undefined }, "https://a.com/r"))
      .not.toHaveProperty("rating");
    expect(ratingOf({ aggregateRating: { ratingValue: "9.2", bestRating: "10", reviewCount: "80" } })).toEqual({ rating: 4.6, count: 80 });
  });

  it("marks a recipe without full published macros for calculation", () => {
    const recipe = toVerifiedRecipe({ "@type": "Recipe", ...SALMON, nutrition: { calories: "400 calories" } }, "https://a.com/r")!;
    expect(recipe.nutritionBasis).toBe("calculate");
    expect(recipe.nutrition).toBeUndefined();
    expect(publishedNutrition({ nutrition: { calories: "9000", proteinContent: "1g", carbohydrateContent: "1g", fatContent: "1g" } })).toBeUndefined();
  });

  it("parses amounts and ISO durations", () => {
    expect(nutrientAmount("12,5 g")).toBe(12.5);
    expect(nutrientAmount("1,020 kcal")).toBe(1020);
    expect(nutrientAmount("about")).toBeUndefined();
    expect(isoMinutes("PT1H15M")).toBe(75);
    expect(isoMinutes("PT0M")).toBeUndefined();
  });

  it("only fetches public https pages", () => {
    expect(safeRecipeUrl("https://www.allrecipes.com/recipe/1")).not.toBeNull();
    for (const bad of ["http://a.com/r", "https://localhost/r", "https://127.0.0.1/r", "https://[::1]/r", "https://a.com:8443/r", "https://user:pw@a.com/r", "https://metadata.internal/r", "javascript:alert(1)"]) {
      expect(safeRecipeUrl(bad)).toBeNull();
    }
    expect(discoveryUrls('{"urls":["https://a.com/r#x","http://b.com/r"]}', ["https://a.com/r", "https://c.com/r"]))
      .toEqual(["https://a.com/r", "https://c.com/r"]);
  });

  it("follows a grounding redirect but refuses one into a private host", async () => {
    const hops: string[] = [];
    const pageFetch: FetchLike = async (input) => {
      const url = String(input);
      hops.push(url);
      if (url.includes("redirect-ok")) return new Response(null, { status: 302, headers: { location: "https://recipes.example.com/salmon" } });
      if (url.includes("redirect-bad")) return new Response(null, { status: 302, headers: { location: "https://127.0.0.1/admin" } });
      return recipePage(SALMON);
    };
    expect((await fetchRecipePage(pageFetch, "https://vertexaisearch.cloud.google.com/redirect-ok"))?.url).toBe("https://recipes.example.com/salmon");
    expect(await fetchRecipePage(pageFetch, "https://vertexaisearch.cloud.google.com/redirect-bad")).toBeNull();
    expect(hops).not.toContain("https://127.0.0.1/admin");
  });
});

describe("recipe search end to end", () => {
  it("fetches grounded publisher pages and parses published nutrition or ingredient weights", async () => {
    const geminiCalls: Record<string, unknown>[] = [];
    const fetchImpl: FetchLike = async (input, init = {}) => {
      const url = String(input);
      if (url.endsWith("/auth/v1/user")) return json({ id: "user-1", is_anonymous: false });
      const body = JSON.parse(String(init.body));
      geminiCalls.push(body);
      if (body.tools) {
        return geminiReply('{"urls":["https://good.example/salmon","https://low.example/salmon","https://plain.example/stew"]}', ["https://good.example/salmon"]);
      }
      const request = JSON.parse(body.contents[0].parts[0].text) as { recipes: { id: string }[] };
      return geminiReply(JSON.stringify({
        recipes: request.recipes.map((recipe) => ({ id: recipe.id, ingredients: [{ food: "beef, chuck, raw", grams: 900 }, { food: "carrots, raw", grams: 300 }] })),
      }));
    };
    const pageFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes("good.example")) return recipePage(SALMON);
      if (url.includes("low.example")) return recipePage({ ...SALMON, name: "Meh Salmon", aggregateRating: { ratingValue: 3.9, ratingCount: 400 } });
      return recipePage({ ...SALMON, name: "Beef Stew", nutrition: undefined, aggregateRating: { ratingValue: 4.7, ratingCount: 2300 } });
    };
    const response = await handleRequest(post({ kind: "recipes", query: "salmon dinner", mealSlot: "dinner" }), { env, fetch: fetchImpl, pageFetch });
    expect(response.status).toBe(200);
    const result = await response.json() as { recipes: Record<string, unknown>[]; checkedPages: number };
    expect(result.checkedPages).toBe(3);
    expect(result.recipes.map((recipe) => recipe.title)).toEqual(["Honey Garlic Salmon", "Beef Stew", "Meh Salmon"]);
    expect(result.recipes[0]).toMatchObject({ nutritionBasis: "published", nutrition: { calories: 412 } });
    expect(result.recipes[1]).toMatchObject({ nutritionBasis: "calculate", ingredientGrams: [{ food: "beef, chuck, raw", grams: 900 }, { food: "carrots, raw", grams: 300 }] });
    expect(geminiCalls[0].tools).toEqual([{ google_search: {} }]);
  });

  it("returns an error when Google Search is unavailable so the app can use its library", async () => {
    let modelCalls = 0;
    const fetchImpl: FetchLike = async (input, init = {}) => {
      if (String(input).endsWith("/auth/v1/user")) return json({ id: "user-1" });
      modelCalls++;
      expect(JSON.parse(String(init.body)).tools).toEqual([{ google_search: {} }]);
      return json({ error: { code: 429, status: "RESOURCE_EXHAUSTED" } }, 429);
    };
    const pageFetch: FetchLike = async () => { throw new Error("No recipe page should be requested"); };
    const response = await handleRequest(post({ kind: "recipes", query: "salmon" }), { env, fetch: fetchImpl, pageFetch });
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: "provider_error" });
    expect(modelCalls).toBe(1);
  });

  it("rejects links from a response with no search grounding", async () => {
    const fetchImpl: FetchLike = async (input) =>
      String(input).endsWith("/auth/v1/user") ? json({ id: "user-1" })
        : geminiReply('{"urls":["https://made-up.example/stew"]}');
    const pageFetch: FetchLike = async () => { throw new Error("No recipe page should be requested"); };
    const response = await handleRequest(post({ kind: "recipes", query: "stew" }), { env, fetch: fetchImpl, pageFetch });
    expect(response.status).toBe(502);
  });

  it("drops a calculate-only recipe when the gram conversion fails", async () => {
    const fetchImpl: FetchLike = async (input, init = {}) => {
      if (String(input).endsWith("/auth/v1/user")) return json({ id: "user-1" });
      const body = JSON.parse(String(init.body));
      return body.tools ? geminiReply('{"urls":["https://plain.example/stew"]}', ["https://plain.example/stew"]) : json({}, 500);
    };
    const pageFetch: FetchLike = async () => recipePage({ ...SALMON, nutrition: undefined });
    const response = await handleRequest(post({ kind: "recipes", query: "stew" }), { env, fetch: fetchImpl, pageFetch });
    expect((await response.json() as { recipes: unknown[] }).recipes).toEqual([]);
  });
});
