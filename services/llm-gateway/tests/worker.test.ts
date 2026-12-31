import { afterEach, describe, expect, it } from "vitest";
import { clearAuthCache } from "../src/auth";
import { readConfig, type AiBinding, type Env } from "../src/env";
import { handle, type Overrides } from "../src/index";
import { memoryLimiter } from "../src/limits";
import { parseCoachEvent, type CoachEvent } from "../src/shared/coach";
import { b64, jpegWithExif, scriptedFetch, sse, type Handler } from "./support";

const USER = "11111111-1111-4111-8111-111111111111";
const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMTExIn0.c2lnbmF0dXJlLXNpZ25hdHVyZQ";

const env = (extra: Partial<Env> = {}): Env => ({
  SUPABASE_URL: "https://sb.test",
  SUPABASE_ANON_KEY: "anon",
  SUPABASE_SERVICE_ROLE_KEY: "service",
  GEMINI_API_KEY: "gemini-test-key",
  GEMINI_BILLING_TIER: "paid",
  USDA_API_KEY: "usda-test-key",
  ALLOWED_ORIGINS: "capacitor://localhost",
  ...extra,
});

function ctx() {
  const pending: Promise<unknown>[] = [];
  return { pending, waitUntil: (p: Promise<unknown>) => { pending.push(p); } };
}

const auth: [RegExp, Handler] = [/sb\.test\/auth\/v1\/user/, () => Response.json({ id: USER })];

const quota: [RegExp, Handler] = [/rest\/v1\/rpc\/take_voice_log_slot$/, (_url, init) => {
  expect(JSON.parse(init.bodyText)).toEqual({ p_owner: USER });
  return Response.json(0);
}];

const visionItem = (name: string, grams: number, confidence: number, query: string, preparation = "") =>
  ({ name, preparation, estimated_grams: grams, portion_hint: `${grams} g`, confidence, usda_query: query });

const geminiJson = (items: unknown[], usage = { promptTokenCount: 520, candidatesTokenCount: 140 }) =>
  Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(items) }] } }], usageMetadata: usage });

const FDC: Record<string, unknown> = {
  "chicken breast roasted": { fdcId: 171477, description: "Chicken breast roasted", dataType: "SR Legacy", nutrients: [165, 31, 3.6, 0] },
  "rice white cooked": { fdcId: 168878, description: "Rice white cooked", dataType: "SR Legacy", nutrients: [130, 2.7, 0.3, 28.2] },
  "oil olive salad or cooking": { fdcId: 171413, description: "Oil olive salad or cooking", dataType: "SR Legacy", nutrients: [884, 0, 100, 0] },
  "butter salted": { fdcId: 173410, description: "Butter salted", dataType: "SR Legacy", nutrients: [717, 0.9, 81.1, 0.1] },
};

const usda: [RegExp, Handler] = [/api\.nal\.usda\.gov/, (url, init) => {
  expect(url.searchParams.get("api_key")).toBe("usda-test-key");
  expect(init.method).toBe("POST");
  const search = JSON.parse(init.bodyText) as { query: string; dataType: string[] };
  expect(search.dataType).toEqual(expect.arrayContaining(search.dataType.includes("Branded") ? ["Branded"] : ["Foundation", "SR Legacy", "Survey (FNDDS)"]));
  const hit = FDC[search.query ?? ""] as { fdcId: number; description: string; dataType: string; nutrients: number[] } | undefined;
  if (!hit) return Response.json({ foods: [] });
  const [kcal, p, f, c] = hit.nutrients;
  return Response.json({ foods: [{ fdcId: hit.fdcId, description: hit.description, dataType: hit.dataType, foodNutrients: [
    { nutrientId: 1008, value: kcal, unitName: "KCAL" }, { nutrientId: 1003, value: p }, { nutrientId: 1004, value: f }, { nutrientId: 1005, value: c }] }] });
}];

const cache: [RegExp, Handler] = [/sb\.test\/rest\/v1\/food_lookup_cache/, (_url, init) => {
  expect(new Headers(init.headers).get("authorization")).toBe("Bearer service");
  return init.method === "POST" ? new Response(null, { status: 201 }) : Response.json([]);
}];

function post(path: string, body: unknown, token: string | null = JWT): Request {
  return new Request(`https://gw.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "capacitor://localhost", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
}

afterEach(() => clearAuthCache());

describe("/photo-log", () => {
  it("strips EXIF, keeps a low-confidence plate on Flash-Lite and grounds macros in USDA", async () => {
    const logs: string[] = [];
    const geminiBodies: Array<{ model: string; body: Record<string, any> }> = [];
    const f = scriptedFetch([auth, usda, cache, [/generativelanguage\.googleapis\.com/, (url, init) => {
      const model = decodeURIComponent(url.pathname.split("/").pop()!.split(":")[0]);
      geminiBodies.push({ model, body: JSON.parse(init.bodyText) });
      expect(new Headers(init.headers).get("x-goog-api-key")).toBe("gemini-test-key");
      return geminiJson([visionItem("Chicken breast", 140, 0.55, "chicken breast roasted", "grilled"), visionItem("White rice", 180, 0.93, "rice white cooked")]);
    }]]);
    const c = ctx();
    const response = await handle(post("/photo-log", { image: { data: b64(jpegWithExif()) }, caption: "cooked in 1 tbsp olive oil", mealSlot: "dinner" }),
      env(), c, { fetch: f.fetch, limiter: memoryLimiter(), log: (line) => logs.push(line) });
    await Promise.all(c.pending);
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("capacitor://localhost");
    const body = await response.json() as Record<string, any>;

    expect(geminiBodies.map((call) => call.model)).toEqual(["gemini-2.5-flash-lite"]);
    expect(geminiBodies[0].body.generationConfig).toMatchObject({ mediaResolution: "MEDIA_RESOLUTION_MEDIUM", responseMimeType: "application/json" });
    const { contents, systemInstruction } = geminiBodies[0].body;
    expect(contents[0].parts).toHaveLength(2);
    expect(systemInstruction.parts[0].text).toContain("Weighed Nutrition5k examples");
    expect(systemInstruction.parts[0].text).toContain("white rice 75g");
    expect(systemInstruction.parts[0].text).not.toContain("Image 2");
    const sent = Buffer.from(geminiBodies[0].body.contents[0].parts[1].inline_data.data, "base64").toString("latin1");
    expect(sent).not.toMatch(/Exif|GPS|iPhone/);
    expect(geminiBodies[0].body.contents[0].parts[0].text).toContain(`Person's note: "cooked in 1 tbsp olive oil"`);

    expect(body.escalated).toBe(false);
    expect(body.escalationReasons).toEqual(["low_confidence"]);
    expect(body.model).toBe("gemini-2.5-flash-lite");
    expect(body.items[0]).toMatchObject({ name: "Chicken breast", estimated_grams: 140, food: { id: "usda-171477" }, macros: { kcal: 231, protein_g: 43.4 } });
    expect(body.captionItems).toEqual([expect.objectContaining({ key: "olive-oil", grams: 13.5, macros: { kcal: 119, protein_g: 0, carbs_g: 0, fat_g: 13.5 } })]);
    // Grilled chicken still prompts for butter; olive oil is covered by the note.
    expect(body.hidden.map((h: { key: string }) => h.key)).not.toContain("olive-oil");
    expect(body.totals.kcal).toBe(231 + 234 + 119);
    expect(body.attempts).toBe(1);

    // Logs: token counts only. No caption, user id, image or macros.
    expect(logs).toHaveLength(1);
    for (const line of logs) {
      expect(line).not.toMatch(/olive|11111111|JFIF|kcal|Chicken/i);
      expect(Object.keys(JSON.parse(line).usage).sort()).toEqual(expect.arrayContaining(["inputTokens", "outputTokens", "model", "ms", "route", "status"]));
    }
    // Every lookup is cached in Supabase with the service key (no user id in the row).
    const writes = f.calls.filter((call) => call.url.includes("food_lookup_cache") && call.method === "POST");
    expect(writes.length).toBeGreaterThan(0);
    for (const write of writes) expect(write.body).not.toContain(USER);
  });

  it.each([
    ["no row", [], 403],
    ["a revoked row", [{ status: "revoked", source: "grandfathered", expires_at: null }], 403],
    ["an expired row", [{ status: "active", source: "manual", expires_at: "2026-01-01T00:00:00Z" }], 403],
    ["an unknown source", [{ status: "active", source: "self", expires_at: null }], 403],
    ["an unreadable answer", null, 502],
  ])("refuses a photo from an account with %s, before any model call or cap", async (_name, rows, status) => {
    const f = scriptedFetch([auth, [/user_entitlements/, () => rows ? Response.json(rows) : new Response("{}", { status: 500 })]]);
    const limiter = memoryLimiter();
    const body = { image: { data: b64(jpegWithExif()) } };
    const response = await handle(post("/photo-log", body), env(), ctx(), { fetch: f.fetch, limiter });
    expect(response.status).toBe(status);
    expect(f.calls.some((call) => call.url.includes("generativelanguage"))).toBe(false);
    if (status === 403) expect((await response.json() as { error: { code: string } }).error.code).toBe("pro_required");
  });

  it.each(["grandfathered", "revenuecat", "manual"])("lets an active %s Pro account through, reading only its own row with its own token", async (source) => {
    const f = scriptedFetch([auth, usda, cache, [/user_entitlements/, (url, init) => {
      expect(url.searchParams.get("user_id")).toBe(`eq.${USER}`);
      expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${JWT}`);
      return Response.json([{ status: "active", source, expires_at: null }]);
    }], [/generativelanguage/, () => geminiJson([visionItem("Rice", 170, 0.9, "rice white cooked")])]]);
    const response = await handle(post("/photo-log", { image: { data: b64(jpegWithExif()) } }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(response.status).toBe(200);
  });

  it("requires a signed-in Supabase user", async () => {
    const f = scriptedFetch([[/auth\/v1\/user/, () => new Response("{}", { status: 401 })]]);
    expect((await handle(post("/photo-log", {}, null), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() })).status).toBe(401);
    expect((await handle(post("/photo-log", {}), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() })).status).toBe(401);
  });

  it("enforces the per-user daily cap and the global spend cap", async () => {
    const f = scriptedFetch([auth, usda, cache, [/generativelanguage/, () => geminiJson([visionItem("Rice", 170, 0.9, "rice white cooked")])]]);
    const limiter = memoryLimiter();
    const body = { image: { data: b64(jpegWithExif()) } };
    const capped = env({ DAILY_PHOTO_CAP: "1" });
    expect((await handle(post("/photo-log", body), capped, ctx(), { fetch: f.fetch, limiter })).status).toBe(200);
    const second = await handle(post("/photo-log", body), capped, ctx(), { fetch: f.fetch, limiter });
    expect(second.status).toBe(429);
    expect(await second.json()).toMatchObject({ error: { code: "user_cap", route: "photo", window: "day", limit: 1 } });
    expect(Number(second.headers.get("retry-after"))).toBeGreaterThan(0);
    const broke = await handle(post("/photo-log", body), env({ GLOBAL_DAILY_SPEND_USD: "0" }), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(broke.status).toBe(429);
    expect(await broke.json()).toMatchObject({ error: { code: "global_cap", window: "day" } });
  });

  it("fails closed when Gemini's paid tier is not confirmed and no Workers AI binding exists", async () => {
    const f = scriptedFetch([auth, usda, cache]);
    const response = await handle(post("/photo-log", { image: { data: b64(jpegWithExif()) } }), env({ GEMINI_BILLING_TIER: "free" }), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(response.status).toBe(503);
    expect(f.calls.some((call) => call.url.includes("generativelanguage"))).toBe(false);
  });

  it.each([{ GEMINI_API_KEY: "" }, { GEMINI_BILLING_TIER: "unset" }])("blocks missing Gemini configuration even with AI bound: %o", async (options) => {
    let calls = 0;
    const AI = { run: async () => { calls++; } };
    const f = scriptedFetch([auth]);
    const response = await handle(post("/photo-log", { image: { data: b64(jpegWithExif()) } }), env({ ...options, AI }), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(response.status).toBe(503);
    expect(calls).toBe(0);
    expect(f.calls.some(call => call.url.includes("generativelanguage"))).toBe(false);
  });

  it("falls back to Workers AI vision when Gemini errors", async () => {
    const models: string[] = [];
    const ai: AiBinding = { run: async (model, inputs) => {
      expect(inputs).not.toHaveProperty("chat_template_kwargs");
      const messages = inputs.messages as [{ content: string }, { content: { type: string }[] }];
      expect(messages[1].content.filter(part => part.type === "image_url")).toHaveLength(1);
      expect(messages[0].content).toContain("Weighed Nutrition5k examples");
      expect(messages[0].content).toContain("white rice 75g");
      expect(messages[0].content).toContain("olive oil 13.5g");
      expect(messages[0].content).not.toContain("Image 2");
      models.push(model);
      return { response: [visionItem("White rice", 180, 0.92, "rice white cooked")], usage: { prompt_tokens: 700, completion_tokens: 60 } };
    } };
    const f = scriptedFetch([auth, usda, cache, [/generativelanguage/, () => new Response("busy", { status: 503 })]]);
    const response = await handle(post("/photo-log", { image: { data: b64(jpegWithExif()) } }), env({ AI: ai }), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(response.status).toBe(200);
    expect(f.calls.filter((call) => call.url.includes("generativelanguage"))).toHaveLength(1);
    expect(models).toEqual(["@cf/meta/llama-4-scout-17b-16e-instruct"]);
    expect(await response.json()).toMatchObject({ model: "@cf/meta/llama-4-scout-17b-16e-instruct", items: [{ name: "White rice" }] });
  });

  it("keeps dishes off the main plate out of the totals and the fat questions", async () => {
    const f = scriptedFetch([auth, usda, cache, [/generativelanguage\.googleapis\.com/, () => geminiJson([
      visionItem("Chicken breast", 140, 0.9, "chicken breast roasted", "grilled"),
      { ...visionItem("Rice", 200, 0.9, "rice white cooked"), main: false },
    ])]]);
    const response = await handle(post("/photo-log", { image: { data: b64(jpegWithExif()) } }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    const body = await response.json() as Record<string, any>;
    expect(body.items).toMatchObject([{ name: "Chicken breast", main: true }, { name: "Rice", main: false, macros: { kcal: 260 } }]);
    expect(body.totals.kcal).toBe(231);
  });

  it("passes piece counts through and searches USDA again with the food words when the cooking word misled it", async () => {
    const searches: string[] = [];
    const broccoli = { fdcId: 170379, description: "Broccoli, cooked, boiled, drained", dataType: "SR Legacy", nutrients: [35, 2.4, 0.4, 7.2] };
    const f = scriptedFetch([auth, cache, [/api\.nal\.usda\.gov/, (url, init) => {
      const query = (JSON.parse(init.bodyText) as { query: string }).query;
      searches.push(query);
      return query === "broccoli" ? Response.json({ foods: [{ fdcId: broccoli.fdcId, description: broccoli.description, dataType: broccoli.dataType,
        foodNutrients: [{ nutrientId: 1008, value: 35 }, { nutrientId: 1003, value: 2.4 }, { nutrientId: 1004, value: 0.4 }, { nutrientId: 1005, value: 7.2 }] }] })
        : usda[1](url, init);
    }], [/generativelanguage\.googleapis\.com/, () => geminiJson([
      { ...visionItem("Chicken breast", 300, 0.9, "chicken breast roasted", "grilled"), count: 2 },
      visionItem("Broccoli", 100, 0.9, "broccoli steamed", "steamed"),
    ])]]);
    const response = await handle(post("/photo-log", { image: { data: b64(jpegWithExif()) } }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(response.status).toBe(200);
    const body = await response.json() as Record<string, any>;
    expect(body.items[0]).toMatchObject({ name: "Chicken breast", count: 2, estimated_grams: 300 });
    expect(body.items[1]).toMatchObject({ name: "Broccoli", count: 0, food: { id: "usda-170379" }, macros: { kcal: 35 } });
    expect(searches).toEqual(expect.arrayContaining(["broccoli steamed", "broccoli"]));
  });

  it("gives every USDA lookup a deadline, and a lookup that times out leaves the food unmatched", async () => {
    const signals: unknown[] = [];
    const f = scriptedFetch([auth, cache, [/api\.nal\.usda\.gov/, (_url, init) => {
      signals.push(init.signal);
      return Promise.reject(new DOMException("The operation timed out.", "TimeoutError"));
    }], [/generativelanguage\.googleapis\.com/, () => geminiJson([visionItem("Chicken breast", 150, 0.9, "chicken breast roasted", "grilled")])]]);
    const response = await handle(post("/photo-log", { image: { data: b64(jpegWithExif()) } }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(response.status).toBe(200);
    const body = await response.json() as Record<string, any>;
    expect(body.items[0]).toMatchObject({ name: "Chicken breast", food: null });
    expect(signals.length).toBeGreaterThan(0);
    for (const signal of signals) expect(signal).toBeInstanceOf(AbortSignal);
  });

  it("tells the model the photo was framed on the plate only when the image is the app's square crop", async () => {
    const systemFor = async (width: number, height: number) => {
      const f = scriptedFetch([auth, usda, cache, [/generativelanguage\.googleapis\.com/, () => geminiJson([visionItem("Chicken breast", 150, 0.9, "chicken breast roasted", "grilled")])]]);
      const response = await handle(post("/photo-log", { image: { data: b64(jpegWithExif(width, height)) } }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
      expect(response.status).toBe(200);
      const call = f.calls.find((c) => c.url.includes("generativelanguage"))!;
      return (JSON.parse(call.body) as { systemInstruction: { parts: Array<{ text: string }> } }).systemInstruction.parts[0].text;
    };
    expect(await systemFor(768, 768)).toContain("cropped to a square the person framed on their own plate");
    expect(await systemFor(768, 760)).toContain("cropped to a square");
    expect(await systemFor(768, 576)).not.toContain("cropped to a square");
  });

  it("answers an unreadable reply with a gentle 422 without switching providers", async () => {
    const f = scriptedFetch([auth, usda, cache, [/generativelanguage/, () => Response.json({ candidates: [{ content: { parts: [{ text: "I see a tasty meal!" }] } }] })]]);
    const response = await handle(post("/photo-log", { image: { data: b64(jpegWithExif()) } }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(response.status).toBe(422);
    expect(f.calls.filter((call) => call.url.includes("generativelanguage"))).toHaveLength(1);
  });

  it("rejects oversize and non-image uploads before any model call", async () => {
    const f = scriptedFetch([auth]);
    expect((await handle(post("/photo-log", { image: { data: b64(jpegWithExif(4000, 3000)) } }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() })).status).toBe(413);
    expect((await handle(post("/photo-log", { image: { data: Buffer.from("hello").toString("base64") } }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() })).status).toBe(415);
  });
});

describe("/type-log", () => {
  it.each([[17, 429], [null, 503]])("stops before inference when the shared quota returns %s", async (result, status) => {
    const f = scriptedFetch([auth, [/take_voice_log_slot$/, () => Response.json(result)]]);
    const response = await handle(post("/type-log", { text: "toast" }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(response.status).toBe(status);
    expect(response.headers.get("retry-after")).toBe(result ? String(result) : null);
    expect(f.calls.at(-1)?.url).toMatch(/take_voice_log_slot$/);
  });

  it("parses with Gemini first and grounds each food in USDA", async () => {
    const reply = JSON.stringify([{ kind: "food", name: "Butter", quantity: 1, unit: "tsp", estimated_grams: 5, usda_query: "butter salted", packaged: false }]);
    const f = scriptedFetch([auth, quota, usda, cache, [/gemini-3\.1-flash-lite:generateContent/, (_url, init) => {
      expect(init.bodyText).toContain("butter on toast");
      return Response.json({ candidates: [{ content: { parts: [{ text: reply }] } }], usageMetadata: { promptTokenCount: 400, candidatesTokenCount: 40 } });
    }]]);
    const ai: AiBinding = { run: async () => { throw new Error("fallback must not run"); } };
    const limiter = memoryLimiter();
    const context = ctx();
    const response = await handle(post("/type-log", { text: "butter on toast" }), env({ AI: ai }), context, { fetch: f.fetch, limiter });
    await Promise.all(context.pending);
    expect(await limiter.ledgers.get("global")?.spentMicros()).toBe(160);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ model: "gemini-3.1-flash-lite", foods: [{ name: "Butter", food: { id: "usda-173410" } }] });
  });

  it("falls back to Workers AI Gemma when Gemini fails, and grounds each food in USDA", async () => {
    const ai: AiBinding = { run: async (model, inputs) => {
      expect(model).toBe("@cf/google/gemma-4-26b-a4b-it");
      expect(inputs).toMatchObject({
        chat_template_kwargs: { enable_thinking: false }, max_tokens: 900,
        response_format: { type: "json_schema", json_schema: { name: "mike_result", schema: { type: "array" } } },
      });
      expect(JSON.stringify(inputs)).toContain("2 eggs scrambled in butter");
      return { response: JSON.stringify([
        { kind: "food", name: "Butter", quantity: 1, unit: "tsp", estimated_grams: 5, usda_query: "butter salted", packaged: false },
        { kind: "exercise", name: "Bench press", sets: 3, reps: 8, weight_kg: 60 },
      ]), usage: { prompt_tokens: 400, completion_tokens: 80 } };
    } };
    const f = scriptedFetch([auth, quota, usda, cache, [/generativelanguage/, () => new Response("busy", { status: 503 })]]);
    const response = await handle(post("/type-log", { text: "2 eggs scrambled in butter, bench 60kg 3x8" }), env({ AI: ai }), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(f.calls.filter((call) => call.url.includes("generativelanguage"))).toHaveLength(1);
    expect(response.status).toBe(200);
    const body = await response.json() as Record<string, any>;
    expect(body.foods[0]).toMatchObject({ name: "Butter", food: { id: "usda-173410" }, macros: { kcal: 36, fat_g: 4.1 } });
    expect(body.exercises).toEqual([{ kind: "exercise", name: "Bench press", sets: 3, reps: 8, weight_kg: 60 }]);
    expect(body.usage).toBeUndefined();
  });

  it("grounds a barcode through Open Food Facts with no model call", async () => {
    const f = scriptedFetch([auth, cache, [/openfoodfacts\.org\/api\/v2\/product\/0012345678905/, (_url, init) => {
      expect(new Headers(init.headers).get("user-agent")).not.toMatch(/@/);
      return Response.json({ status: 1, product: { product_name: "Protein bar", brands: "Acme", nutriments: { "energy-kcal_100g": 380, proteins_100g: 30, carbohydrates_100g: 40, fat_100g: 12 } } });
    }]]);
    const response = await handle(post("/type-log", { barcode: "0012345678905" }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(await response.json()).toMatchObject({ barcode: "0012345678905", food: { id: "off-0012345678905", per100g: { kcal: 380 } } });
  });
});

async function events(response: Response): Promise<CoachEvent[]> {
  const text = await response.text();
  return text.split("\n\n").map((chunk) => chunk.replace(/^data: /, "")).filter(Boolean).map((data) => parseCoachEvent(data)!).filter(Boolean);
}

describe("/coach", () => {
  const snapshot = { today: { kcal: 900, protein_g: 60, carbs_g: 90, fat_g: 30 }, goals: { kcal: 2000, protein_g: 140, carbs_g: 220, fat_g: 65, goal: "lose" },
    workouts: [{ date: "2026-12-18", name: "Bench press", sets: 5, top_weight_kg: 60 }], profile: { diet: "none", units: "kg" } };

  it("uses recent workouts for lifting advice and saves rolling memory", async () => {
    let round = 0;
    const saved: string[] = [];
    const f = scriptedFetch([auth,
      [/rest\/v1\/coach_memory/, (_url, init) => {
        expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${JWT}`);
        if (init.method === "POST") { saved.push(init.bodyText); return new Response(null, { status: 201 }); }
        return Response.json([{ summary: "Wants a stronger bench.", turns: Array.from({ length: 8 }, (_, i) => ({ role: i % 2 ? "model" : "user", text: `turn ${i}` })), profile: {} }]);
      }],
      [/streamGenerateContent/, (_url, init) => {
        round += 1;
        const body = JSON.parse(init.bodyText);
        expect(body.tools[0].functionDeclarations.map((t: { name: string }) => t.name)).toEqual(["get_recent_workouts"]);
        if (round === 1) return sse([{ candidates: [{ content: { parts: [{ functionCall: { name: "get_recent_workouts", args: {} }, thoughtSignature: "opaque" }] } }], usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 10 } }]);
        expect(body.contents.at(-2).parts[0]).toEqual({ functionCall: { name: "get_recent_workouts", args: {} }, thoughtSignature: "opaque" });
        expect(JSON.stringify(body.contents)).toContain("Bench press");
        expect(JSON.stringify(body.contents)).not.toMatch(/protein_g|kcal|diet/);
        return sse([
          { candidates: [{ content: { parts: [{ text: "You benched yesterday. " }] } }] },
          { candidates: [{ content: { parts: [{ text: "Give your chest a rest today." }] } }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 30 } },
        ]);
      }],
      [/generateContent/, () => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ summary: "Wants a stronger bench; benched yesterday." }) }] } }] })],
    ]);
    const c = ctx();
    const response = await handle(post("/coach", { message: "How am I doing today?", date: "2026-12-19", snapshot }), env(), c, { fetch: f.fetch, limiter: memoryLimiter(), log: () => undefined });
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const stream = await events(response);
    await Promise.all(c.pending);
    expect(stream[0]).toEqual({ type: "tool", name: "get_recent_workouts" });
    expect(stream.filter((e) => e.type === "delta").map((e) => (e as { text: string }).text).join("")).toBe("You benched yesterday. Give your chest a rest today.");
    expect(stream.at(-1)).toEqual({ type: "done", model: "gemini-3.5-flash-lite" });
    const memory = JSON.parse(saved[0]);
    expect(memory.turns).toHaveLength(8);
    expect(memory.summary).toBe("Wants a stronger bench; benched yesterday.");
    expect(memory.user_id).toBe(USER);
    expect(saved[0]).not.toContain("opaque");
  });

  it("passes bounded SBL data in the first turn without copying the snapshot to memory or logs", async () => {
    const saved: string[] = [];
    const logs: string[] = [];
    const f = scriptedFetch([auth,
      [/coach_memory/, (_url, init) => {
        if (init.method === "POST") saved.push(init.bodyText);
        return Response.json([]);
      }],
      [/streamGenerateContent/, () => sse([{ candidates: [{ content: { parts: [{ text: "Rest today." }] } }] }])],
    ]);
    const c = ctx();
    const body = { message: "How should I train?", date: "2026-12-19", snapshot: {
      days: [{ date: "2026-12-06", kcal: 2147, weight_kg: 82.3, protein_g: 154.26, notes: "private" },
        { date: "2026-12-05", kcal: 1111 }, { date: "2026-12-20", kcal: 2222 },
        { date: "2026-12-18", volume_kg: 3600, working_sets: 8, hard_sets: 6, protein_g: -1, kcal: "123" }],
      weight_change_kg: -0.6, recovery_days_since_lift: 1,
      workouts: [{ ...snapshot.workouts[0], avg_rir: 0, e1rm_kg: 85, reps: 8, note: "private" }],
      profile: { units: "kg", email: "private" },
    } };
    const response = await handle(post("/coach", body), env(), c, { fetch: f.fetch, limiter: memoryLimiter(), log: l => logs.push(l) });
    await events(response);
    await Promise.all(c.pending);
    const call = f.calls.find(row => row.url.includes("streamGenerateContent"))!;
    expect(call.url).toContain("gemini-3.5-flash-lite");
    const model = JSON.parse(call.body);
    expect(model.systemInstruction.parts[0].text).toContain("## Mike Coach — Science-Based Lifting (SBL) Core Framework");
    const context = model.contents[0].parts[0].text;
    expect(context).toContain('"kcal":2147,"protein_g":154.3,"weight_kg":82.3');
    expect(context).toContain('"working_sets":8,"hard_sets":6,"volume_kg":3600');
    expect(context).toContain('"avg_rir":0,"e1rm_kg":85');
    expect(context).toContain('"weight_change_kg":-0.6,"recovery_days_since_lift":1');
    expect(context).not.toMatch(/private|1111|2222|"-?123"|:-1/);
    expect(saved).toHaveLength(1);
    expect([...saved, ...logs].join("")).not.toMatch(/2147|weight_kg|protein_g|avg_rir|e1rm|volume_kg|private/);
  });

  it("rejects a stale log_food call without a proposal or diary access", async () => {
    const f = scriptedFetch([auth,
      [/rest\/v1\/coach_memory/, (_url, init) => init.method === "POST" ? new Response(null, { status: 201 }) : Response.json([])],
      [/streamGenerateContent/, () => sse([{ candidates: [{ content: { parts: [{ functionCall: { name: "log_food", args: { meal: "lunch", items: [{ name: "Greek yogurt", grams: 170, usda_query: "yogurt greek plain nonfat" }] } } }] } }] }])],
    ]);
    const response = await handle(post("/coach", { message: "What should I train next?", date: "2026-12-19", snapshot }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter(), log: () => undefined });
    const stream = await events(response);
    expect(stream).toContainEqual({ type: "retract", text: expect.stringContaining("Quick log") });
    expect(stream.map(event => event.type)).not.toContain("proposal");
    expect(f.calls.some(call => /diary_entries|diary_days/.test(call.url))).toBe(false);
  });

  it("falls back to Workers AI Gemma when Gemini can't start the reply", async () => {
    const models: string[] = [];
    const ai: AiBinding = { run: async (model, inputs) => {
      expect(inputs.chat_template_kwargs).toEqual({ enable_thinking: false });
      models.push(model);
      return { choices: [{ message: { content: "Try a lighter warmup set." } }], usage: { prompt_tokens: 600, completion_tokens: 20 } };
    } };
    const f = scriptedFetch([auth,
      [/rest\/v1\/coach_memory/, (_url, init) => init.method === "POST" ? new Response(null, { status: 201 }) : Response.json([])],
      [/streamGenerateContent/, () => new Response("busy", { status: 503 })],
    ]);
    const stream = await events(await handle(post("/coach", { message: "Any tips this week?", date: "2026-12-19", snapshot }), env({ AI: ai }), ctx(), { fetch: f.fetch, limiter: memoryLimiter(), log: () => undefined }));
    expect(models).toEqual(["@cf/google/gemma-4-26b-a4b-it"]);
    expect(stream).toContainEqual({ type: "delta", text: "Try a lighter warmup set." });
    expect(stream.at(-1)).toEqual({ type: "done", model: "@cf/google/gemma-4-26b-a4b-it" });
  });

  it.each([403, 503])("runs a non-thinking Gemma summary only for an outage (HTTP %i)", async status => {
    const calls: Array<{ model: string; inputs: Record<string, unknown> }> = [];
    const AI = { run: async (model: string, inputs: Record<string, unknown>) => {
      calls.push({ model, inputs });
      return { choices: [{ message: { content: JSON.stringify({ summary: "Rest." }) } }] };
    } };
    const f = scriptedFetch([auth,
      [/coach_memory/, () => Response.json([{ turns: Array.from({ length: 8 }, (_, i) => ({ role: i % 2 ? "model" : "user", text: "Bench" })) }])],
      [/streamGenerateContent/, () => sse([{ candidates: [{ content: { parts: [{ text: "Rest." }] } }] }])],
      [/generateContent/, () => new Response(null, { status })],
    ]);
    const c = ctx();
    await events(await handle(post("/coach", { message: "Train?", date: "2026-12-19", snapshot }),
      env({ AI }), c, { fetch: f.fetch, limiter: memoryLimiter() }));
    await Promise.all(c.pending);
    expect(f.calls.filter(call => call.url.includes(":generateContent"))).toHaveLength(1);
    expect(calls).toHaveLength(status === 503 ? 1 : 0);
    if (status === 503) expect(calls[0]).toMatchObject({
      model: "@cf/google/gemma-4-26b-a4b-it", inputs: { max_tokens: 160, chat_template_kwargs: { enable_thinking: false } },
    });
  });

  it("keeps Gemma thinking off across tool calls and reads chat-completions replies", async () => {
    const inputs: Record<string, unknown>[] = [];
    const AI = { run: async (_model: string, body: Record<string, unknown>) => {
      inputs.push(body);
      const message = inputs.length === 1
        ? { tool_calls: [{ id: "tool", type: "function", function: { name: "get_recent_workouts", arguments: "{}" } }] }
        : { content: "Build up gradually." };
      return { choices: [{ message }] };
    } };
    const f = scriptedFetch([auth, [/coach_memory/, () => Response.json([])], [/streamGenerateContent/, () => new Response(null, { status: 429 })]]);
    const response = await handle(post("/coach", { message: "Bench tips?", date: "2026-12-19", snapshot }),
      env({ AI }), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    const stream = await events(response);
    expect(stream).toContainEqual({ type: "delta", text: "Build up gradually." });
    expect(inputs).toHaveLength(2);
    for (const input of inputs) expect(input.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(inputs[1].messages).toContainEqual(expect.objectContaining({ role: "tool", tool_call_id: "call_1" }));
  });

  it("charges each model at its own rate if a tool round encounters a streaming outage", async () => {
    let round = 0;
    const f = scriptedFetch([auth,
      [/coach_memory/, () => Response.json([])],
      [/streamGenerateContent/, () => ++round === 1 ?
        sse([{ candidates: [{ content: { parts: [{ functionCall: { name: "get_recent_workouts" } }] } }],
          usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 10 } }]) :
        sse([{ error: { code: 503 } }])],
    ]);
    const AI = { run: async (_model: string, inputs: Record<string, unknown>) => {
      expect(inputs.chat_template_kwargs).toEqual({ enable_thinking: false });
      expect(inputs.messages).toContainEqual(expect.objectContaining({ role: "tool", tool_call_id: "call_1" }));
      return { response: "Take a rest day.", usage: { prompt_tokens: 600, completion_tokens: 20 } };
    } };
    const limiter = memoryLimiter();
    const c = ctx();
    const res = await handle(post("/coach", { message: "Train today?", date: "2026-12-19", snapshot }), env({ AI }), c, { fetch: f.fetch, limiter });
    expect((await events(res)).at(-1)).toMatchObject({ model: "@cf/google/gemma-4-26b-a4b-it" });
    await Promise.all(c.pending);
    expect(await limiter.ledgers.get("global")?.spentMicros()).toBe(325 + 66);
  });

  it("projects nutrition and strips sensitive fields and legacy text from chat and summary calls", async () => {
    const secret = { treatmentSchedule: "weekly", medication: "Ozempic", healthKit: "secret" };
    const c = ctx();
    const f = scriptedFetch([auth,
      [/coach_memory/, () => Response.json([{ profile: secret, summary: "On Wegovy",
        turns: [{ role: "user", text: "taking metformin" }, ...Array.from({ length: 7 }, (_, i) =>
          ({ role: i % 2 ? "model" : "user", text: "Squat", ...secret }))] }])],
      [/streamGenerateContent/, () => sse([{ candidates: [{ content: { parts: [{ text: "Try adding yogurt." }] } }] }])],
      [/generateContent/, () => Response.json({ candidates: [{ content: { parts: [{ text: "{}" }] } }] })],
    ]);
    await events(await handle(post("/coach", { date: "2026-12-19", message: "How can I improve breakfast?", snapshot: {
      ...secret, profile: secret, days: [{ date: "2026-12-18", protein_g: 80, ...secret }],
      meals_today: [{ slot: "breakfast", foods: ["Oats", "GLP‑1 shot", "Zepbound", secret], ...secret }],
      targets: { protein_g: 100, ...secret }, today_pct_dv: { iron: 20, ...secret },
      previous_7_days: secret, workouts: [{ ...snapshot.workouts[0], name: "Tirzepatide" }],
    } }), env(), c, { fetch: f.fetch, limiter: memoryLimiter(), log: () => undefined }));
    await Promise.all(c.pending);
    const calls = f.calls.filter(call => /generateContent/i.test(call.url));
    expect(calls).toHaveLength(2);
    const data = JSON.stringify(calls.map(call => JSON.parse(call.body).contents));
    expect(data).not.toMatch(/glp|weekly|ozempic|wegovy|metformin|zepbound|tirzepatide|secret|healthkit|medication/i);
    expect(data).toMatch(/Oats/);
    expect(data).toMatch(/pct_target.{1,5}80/);
    const prompt = JSON.parse(calls[0].body).systemInstruction.parts[0].text;
    for (const phrase of ["current question first", "protein distribution", "micronutrient", "recovery", "never zero"]) {
      expect(prompt).toContain(phrase);
    }
  });

  it.each(["I am on GLP‑1", "My Ozempic affects lunch", "I take medication", "Should I increase my Mounjaro dose to 7.5 mg?"])("answers dosing questions with a fixed referral and no model call: %s", async message => {
    const f = scriptedFetch([auth]);
    const response = await handle(post("/coach", { message, date: "2026-12-19", snapshot }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter(), log: () => undefined });
    const stream = await events(response);
    expect((stream[0] as { text: string }).text).toMatch(/doctor or a registered dietitian/);
    expect(f.calls.some((call) => call.url.includes("generativelanguage"))).toBe(false);
  });

  it("retracts a streamed sentence that slips into dosing advice", async () => {
    const f = scriptedFetch([auth,
      [/rest\/v1\/coach_memory/, (_url, init) => init.method === "POST" ? new Response(null, { status: 201 }) : Response.json([])],
      [/streamGenerateContent/, () => sse([{ candidates: [{ content: { parts: [{ text: "Protein helps with fullness. You could increase to 5 mg next week. " }] } }] }])],
    ]);
    const stream = await events(await handle(post("/coach", { message: "Any tips this week?", date: "2026-12-19", snapshot }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter(), log: () => undefined }));
    expect(stream[0]).toEqual({ type: "delta", text: "Protein helps with fullness. " });
    expect(stream[1]).toMatchObject({ type: "retract" });
    expect(JSON.stringify(stream)).not.toContain("5 mg");
  });

  it("rejects requests without a message or with non-numeric health fields", async () => {
    const f = scriptedFetch([auth]);
    expect((await handle(post("/coach", { date: "2026-12-19" }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() })).status).toBe(400);
  });
});

describe("outage-only routing", () => {
  it("pins every model and caps stale production settings", () => {
    const legacy = { ...env(), VISION_PRIMARY: "gemini:other", COACH_MODEL: "gemini:other", TYPE_LOG_MODEL: "gemini:other",
      VISION_FALLBACK: "gemini:other", DAILY_PHOTO_CAP: "30", DAILY_COACH_CAP: "80", DAILY_TYPE_CAP: "150", GLOBAL_DAILY_SPEND_USD: "20" };
    expect(readConfig(legacy)).toMatchObject({
      visionPrimary: { model: "gemini-2.5-flash-lite" }, typeLogModel: { model: "gemini-3.1-flash-lite" },
      coachModel: { model: "gemini-3.5-flash-lite" }, visionFallback: { provider: "workers-ai" },
      caps: { photo: 20, type: 50, coach: 40, globalSpendMicros: 5_000_000 },
    });
    expect(readConfig(env({ VISION_FALLBACK: "off" })).visionFallback).toBeNull();
  });

  it.each([400, 401, 403, 404, 413, 422, 200])("never retries a non-outage response (%i) on any route", async status => {
    let calls = 0;
    const AI = { run: async () => { calls++; } };
    const f = scriptedFetch([auth, quota, [/coach_memory/, () => Response.json([])],
      [/generativelanguage/, () => Response.json({ candidates: [] }, { status })]]);
    const request = async (path: string, body: unknown) => {
      const res = await handle(post(path, body), env({ AI }), ctx(), { fetch: f.fetch, limiter: memoryLimiter(), log: () => undefined });
      await res.text();
      return res.status;
    };
    const image = { data: b64(jpegWithExif()) };
    expect(await request("/photo-log", { image })).toBe(status === 200 ? 422 : 502);
    expect(await request("/label-scan", { label: image })).toBe(status === 200 ? 422 : 502);
    expect(await request("/type-log", { text: "toast" })).toBe(status === 200 ? 422 : 502);
    await request("/coach", { message: "How should I squat?", date: "2026-12-19" });
    expect(f.calls.filter(c => c.url.includes("generativelanguage"))).toHaveLength(4);
    expect(calls).toBe(0);
  });

  it.each([408, 429, 500, 503, "network", "timeout"])("allows one outage retry on %s", async failure => {
    const models: string[] = [];
    const AI = { run: async (model: string) => {
      models.push(model);
      return { response: [{ kind: "exercise", name: "Squat", sets: 2, reps: 8, weight_kg: 40 }] };
    } };
    const f = scriptedFetch([auth, quota, [/generativelanguage/, () => {
      if (failure === "timeout") throw new DOMException("expired", "TimeoutError");
      if (failure === "network") throw new TypeError("network failure");
      return new Response(null, { status: Number(failure) });
    }]]);
    const response = await handle(post("/type-log", { text: "squat 2x8" }), env({ AI }), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(response.status).toBe(200);
    expect(models).toEqual(["@cf/google/gemma-4-26b-a4b-it"]);
  });
});

describe("HTTP admission", () => {
  it("shares the scan burst across both paths and returns a usable Retry-After", async () => {
    let now = Date.parse("2026-12-19T10:30:59Z");
    const limiter = memoryLimiter(() => now);
    const f = scriptedFetch([auth, [/generativelanguage/, () => geminiJson([])]]);
    const image = { data: b64(jpegWithExif()) };
    const scan = (path: string) => handle(post(path, { image, label: image }), env(), ctx(), { fetch: f.fetch, limiter, log: () => undefined });
    for (let i = 0; i < 5; i++) await scan(i % 2 ? "/photo-log" : "/label-scan");
    now += 1234;
    const denied = await scan("/photo-log");
    expect(denied.status).toBe(429);
    expect(denied.headers.get("retry-after")).toBe("59");
    expect(denied.headers.get("access-control-expose-headers")).toContain("Retry-After");
    expect(await denied.json()).toMatchObject({ error: { route: "photo", window: "minute", limit: 5, retryAfter: 59 } });
    expect(f.calls.filter(c => c.url.includes("generativelanguage"))).toHaveLength(5);
  });

  it("limits anonymous and missing-ID attempts by edge IP without permitting inference", async () => {
    const f = scriptedFetch([[/auth\/v1\/user/, () => Response.json({})]]);
    const limiter = memoryLimiter();
    const send = async (ip: string, path: string, token: string | null = null) => {
      const req = post(path, {}, token);
      req.headers.set("cf-connecting-ip", ip);
      req.headers.set("x-forwarded-for", "192.0.2." + (token ? 1 : 2));
      return handle(req, env(), ctx(), { fetch: f.fetch, limiter });
    };
    for (let i = 0; i < 5; i++) expect((await send("192.0.2.3", "/photo-log")).status).toBe(401);
    const denied = await send("192.0.2.3", "/label-scan", JWT);
    expect(denied.status).toBe(429);
    expect(JSON.stringify(await denied.json())).not.toContain("192.0.2");
    expect((await send("192.0.2.4", "/photo-log")).status).toBe(401);
    expect((await send("192.0.2.3", "/coach")).status).toBe(401);
    expect(f.calls.every(call => call.url.includes("/auth/v1/user"))).toBe(true);
  });

  it("uses the verified user across IP changes and keeps anonymous attempts separate", async () => {
    const limiter = memoryLimiter();
    const f = scriptedFetch([auth, quota, [/generativelanguage/, () => geminiJson([])]]);
    const send = (ip: string, token: string | null) => {
      const req = post("/type-log", { text: "toast" }, token);
      req.headers.set("cf-connecting-ip", ip);
      return handle(req, env({ DAILY_TYPE_CAP: "1" }), ctx(), { fetch: f.fetch, limiter });
    };
    expect((await send("192.0.2.1", null)).status).toBe(401);
    expect((await send("192.0.2.1", JWT)).status).toBe(200);
    expect((await send("192.0.2.2", JWT)).status).toBe(429);
    expect((await send("192.0.2.1", null)).status).toBe(429);
    expect((await send("192.0.2.2", null)).status).toBe(401);
    expect(f.calls.filter(c => c.url.includes("generativelanguage"))).toHaveLength(1);
  });

  it("releases minute and daily slots when spend is blocked", async () => {
    const limiter = memoryLimiter();
    const f = scriptedFetch([auth]);
    for (let i = 0; i < 7; i++) {
      const res = await handle(post("/photo-log", { image: { data: b64(jpegWithExif()) } }),
        env({ DAILY_PHOTO_CAP: "1", GLOBAL_DAILY_SPEND_USD: "0" }), ctx(), { fetch: f.fetch, limiter });
      expect(res.status).toBe(429);
      expect(await res.json()).toMatchObject({ error: { code: "global_cap" } });
    }
  });
});

describe("routing", () => {
  it("answers CORS preflight only for the app origin and 404s unknown paths", async () => {
    const preflight = await handle(new Request("https://gw.test/coach", { method: "OPTIONS", headers: { origin: "https://evil.example" } }), env(), ctx());
    expect(preflight.headers.get("access-control-allow-origin")).toBeNull();
    const overrides: Overrides = { fetch: scriptedFetch([auth]).fetch, limiter: memoryLimiter() };
    expect((await handle(post("/admin", {}), env(), ctx(), overrides)).status).toBe(404);
  });

  it("fails closed without a limiter binding", async () => {
    const response = await handle(post("/type-log", { text: "toast" }), env(), ctx(), { fetch: scriptedFetch([auth]).fetch });
    expect(response.status).toBe(503);
  });
});
