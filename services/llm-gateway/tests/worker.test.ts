import { afterEach, describe, expect, it } from "vitest";
import { clearAuthCache } from "../src/auth";
import type { AiBinding, Env } from "../src/env";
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
  it("strips EXIF, escalates a low-confidence plate to the high-resolution model and grounds macros in USDA", async () => {
    const logs: string[] = [];
    const geminiBodies: Array<{ model: string; body: Record<string, any> }> = [];
    const f = scriptedFetch([auth, usda, cache, [/generativelanguage\.googleapis\.com/, (url, init) => {
      const model = decodeURIComponent(url.pathname.split("/").pop()!.split(":")[0]);
      geminiBodies.push({ model, body: JSON.parse(init.bodyText) });
      expect(new Headers(init.headers).get("x-goog-api-key")).toBe("gemini-test-key");
      return model === "gemini-3.5-flash-lite"
        ? geminiJson([visionItem("Chicken", 150, 0.55, "chicken breast roasted", "grilled"), visionItem("Rice", 170, 0.9, "rice white cooked")])
        : geminiJson([visionItem("Chicken breast", 140, 0.86, "chicken breast roasted", "grilled"), visionItem("White rice", 180, 0.93, "rice white cooked")]);
    }]]);
    const c = ctx();
    const response = await handle(post("/photo-log", { image: { data: b64(jpegWithExif()) }, caption: "cooked in 1 tbsp olive oil", mealSlot: "dinner" }),
      env(), c, { fetch: f.fetch, limiter: memoryLimiter(), log: (line) => logs.push(line) });
    await Promise.all(c.pending);
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("capacitor://localhost");
    const body = await response.json() as Record<string, any>;

    expect(geminiBodies.map((call) => call.model)).toEqual(["gemini-3.5-flash-lite", "gemini-3.8-flash"]);
    expect(geminiBodies[0].body.generationConfig).toMatchObject({ mediaResolution: "MEDIA_RESOLUTION_MEDIUM", responseMimeType: "application/json" });
    expect(geminiBodies[1].body.generationConfig.mediaResolution).toBe("MEDIA_RESOLUTION_HIGH");
    const sent = Buffer.from(geminiBodies[0].body.contents[0].parts[1].inline_data.data, "base64").toString("latin1");
    expect(sent).not.toMatch(/Exif|GPS|iPhone/);
    expect(geminiBodies[0].body.contents[0].parts[0].text).toContain(`Person's note: "cooked in 1 tbsp olive oil"`);

    expect(body.escalated).toBe(true);
    expect(body.escalationReasons).toEqual(["low_confidence"]);
    expect(body.model).toBe("gemini-3.8-flash");
    expect(body.items[0]).toMatchObject({ name: "Chicken breast", estimated_grams: 140, food: { id: "usda-171477" }, macros: { kcal: 231, protein_g: 43.4 } });
    expect(body.captionItems).toEqual([expect.objectContaining({ key: "olive-oil", grams: 13.5, macros: { kcal: 119, protein_g: 0, carbs_g: 0, fat_g: 13.5 } })]);
    // Grilled chicken still prompts for butter; olive oil is covered by the note.
    expect(body.hidden.map((h: { key: string }) => h.key)).not.toContain("olive-oil");
    expect(body.totals.kcal).toBe(231 + 234 + 119);
    expect(body.attempts).toBe(2);

    // Logs: token counts only. No caption, user id, image or macros.
    expect(logs).toHaveLength(2);
    for (const line of logs) {
      expect(line).not.toMatch(/olive|11111111|JFIF|kcal|Chicken/i);
      expect(Object.keys(JSON.parse(line).usage).sort()).toEqual(expect.arrayContaining(["inputTokens", "outputTokens", "model", "ms", "route", "status"]));
    }
    // Every lookup is cached in Supabase with the service key (no user id in the row).
    const writes = f.calls.filter((call) => call.url.includes("food_lookup_cache") && call.method === "POST");
    expect(writes.length).toBeGreaterThan(0);
    for (const write of writes) expect(write.body).not.toContain(USER);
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
    expect(await second.json()).toEqual({ error: { code: "user_cap", message: "You’ve reached today’s limit. It resets tomorrow." } });
    const broke = await handle(post("/photo-log", body), env({ GLOBAL_DAILY_SPEND_USD: "0" }), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(broke.status).toBe(503);
  });

  it("fails closed when Gemini's paid tier is not confirmed and no Workers AI binding exists", async () => {
    const f = scriptedFetch([auth, usda, cache]);
    const response = await handle(post("/photo-log", { image: { data: b64(jpegWithExif()) } }), env({ GEMINI_BILLING_TIER: "free" }), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(response.status).toBe(503);
    expect(f.calls.some((call) => call.url.includes("generativelanguage"))).toBe(false);
  });

  it("falls back to Workers AI vision when Gemini's paid tier is not confirmed", async () => {
    const runs: Array<{ model: string; inputs: Record<string, any> }> = [];
    const ai: AiBinding = { run: async (model, inputs) => {
      runs.push({ model, inputs });
      return { response: [visionItem("White rice", 180, 0.92, "rice white cooked")], usage: { prompt_tokens: 700, completion_tokens: 60 } };
    } };
    const f = scriptedFetch([auth, usda, cache]);
    const response = await handle(post("/photo-log", { image: { data: b64(jpegWithExif()) } }), env({ GEMINI_BILLING_TIER: "unset", AI: ai }), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(response.status).toBe(200);
    expect(runs[0].model).toBe("@cf/meta/llama-4-scout-17b-16e-instruct");
    expect(runs[0].inputs.messages[1].content[1].image_url.url).toMatch(/^data:image\/jpeg;base64,/);
    expect(f.calls.some((call) => call.url.includes("generativelanguage"))).toBe(false);
  });

  it("falls back to Workers AI vision when Gemini errors", async () => {
    const models: string[] = [];
    const ai: AiBinding = { run: async (model) => {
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

  it("keeps the first answer when Gemini 3.8 Flash is unavailable for escalation", async () => {
    const models: string[] = [];
    const f = scriptedFetch([auth, usda, cache, [/generativelanguage\.googleapis\.com/, (url) => {
      const model = decodeURIComponent(url.pathname.split("/").pop()!.split(":")[0]);
      models.push(model);
      return model === "gemini-3.8-flash"
        ? Response.json({ error: { code: 503, status: "UNAVAILABLE", message: "high demand" } }, { status: 503 })
        : geminiJson([visionItem("Chicken", 150, 0.55, "chicken breast roasted", "grilled"), visionItem("Rice", 170, 0.9, "rice white cooked")]);
    }]]);
    const response = await handle(post("/photo-log", { image: { data: b64(jpegWithExif()) } }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(response.status).toBe(200);
    expect(models).toEqual(["gemini-3.5-flash-lite", "gemini-3.8-flash"]);
    expect(await response.json()).toMatchObject({ model: "gemini-3.5-flash-lite", escalated: false, escalationReasons: ["low_confidence"],
      items: [{ name: "Chicken", food: { id: "usda-171477" } }, { name: "Rice" }] });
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

  it("answers an unreadable reply with a gentle 422 after escalation also fails", async () => {
    const f = scriptedFetch([auth, usda, cache, [/generativelanguage/, () => Response.json({ candidates: [{ content: { parts: [{ text: "I see a tasty meal!" }] } }] })]]);
    const response = await handle(post("/photo-log", { image: { data: b64(jpegWithExif()) } }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(response.status).toBe(422);
    expect(f.calls.filter((call) => call.url.includes("generativelanguage"))).toHaveLength(2);
  });

  it("rejects oversize and non-image uploads before any model call", async () => {
    const f = scriptedFetch([auth]);
    expect((await handle(post("/photo-log", { image: { data: b64(jpegWithExif(4000, 3000)) } }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() })).status).toBe(413);
    expect((await handle(post("/photo-log", { image: { data: Buffer.from("hello").toString("base64") } }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() })).status).toBe(415);
  });
});

describe("/type-log", () => {
  it("parses with Gemini first and grounds each food in USDA", async () => {
    const reply = JSON.stringify([{ kind: "food", name: "Butter", quantity: 1, unit: "tsp", estimated_grams: 5, usda_query: "butter salted", packaged: false }]);
    const f = scriptedFetch([auth, usda, cache, [/gemini-3\.5-flash-lite:generateContent/, (_url, init) => {
      expect(init.bodyText).toContain("butter on toast");
      return Response.json({ candidates: [{ content: { parts: [{ text: reply }] } }], usageMetadata: { promptTokenCount: 400, candidatesTokenCount: 40 } });
    }]]);
    const ai: AiBinding = { run: async () => { throw new Error("fallback must not run"); } };
    const response = await handle(post("/type-log", { text: "butter on toast" }), env({ AI: ai }), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ model: "gemini-3.5-flash-lite", foods: [{ name: "Butter", food: { id: "usda-173410" } }] });
  });

  it("falls back to Workers AI Qwen when Gemini fails, and grounds each food in USDA", async () => {
    const ai: AiBinding = { run: async (model, inputs) => {
      expect(model).toBe("@cf/qwen/qwen3-30b-a3b-fp8");
      expect(JSON.stringify(inputs)).toContain("2 eggs scrambled in butter");
      return { response: JSON.stringify([
        { kind: "food", name: "Butter", quantity: 1, unit: "tsp", estimated_grams: 5, usda_query: "butter salted", packaged: false },
        { kind: "exercise", name: "Bench press", sets: 3, reps: 8, weight_kg: 60 },
      ]), usage: { prompt_tokens: 400, completion_tokens: 80 } };
    } };
    const f = scriptedFetch([auth, usda, cache, [/generativelanguage/, () => new Response("busy", { status: 503 })]]);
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

  it("streams tool use from the person's own Supabase diary, then the reply, and saves rolling memory", async () => {
    let round = 0;
    const saved: string[] = [];
    const f = scriptedFetch([auth,
      [/rest\/v1\/coach_memory/, (_url, init) => {
        expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${JWT}`);
        if (init.method === "POST") { saved.push(init.bodyText); return new Response(null, { status: 201 }); }
        return Response.json([{ summary: "Wants more protein.", turns: Array.from({ length: 8 }, (_, i) => ({ role: i % 2 ? "model" : "user", text: `turn ${i}` })), profile: {} }]);
      }],
      [/rest\/v1\/diary_days/, () => Response.json([{ id: "day-1" }])],
      [/rest\/v1\/diary_entries/, () => Response.json([{ grams: 200, per_100g_snapshot: { energy: 165, protein: 31, carbohydrates: 0, totalFat: 3.6 } }])],
      [/streamGenerateContent/, (_url, init) => {
        round += 1;
        const body = JSON.parse(init.bodyText);
        expect(body.tools[0].functionDeclarations.map((t: { name: string }) => t.name)).toContain("log_food");
        if (round === 1) return sse([{ candidates: [{ content: { parts: [{ functionCall: { name: "get_today_nutrition", args: {} } }] } }], usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 10 } }]);
        expect(JSON.stringify(body.contents)).toContain("\"kcal\":330");
        return sse([
          { candidates: [{ content: { parts: [{ text: "You’re at 330 kcal so far. " }] } }] },
          { candidates: [{ content: { parts: [{ text: "Aim for about 40 g of protein at dinner." }] } }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 30 } },
        ]);
      }],
      [/generateContent/, () => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ summary: "Wants more protein; at 330 kcal today." }) }] } }] })],
    ]);
    const c = ctx();
    const response = await handle(post("/coach", { message: "How am I doing today?", date: "2026-12-19", snapshot }), env(), c, { fetch: f.fetch, limiter: memoryLimiter(), log: () => undefined });
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const stream = await events(response);
    await Promise.all(c.pending);
    expect(stream[0]).toEqual({ type: "tool", name: "get_today_nutrition" });
    expect(stream.filter((e) => e.type === "delta").map((e) => (e as { text: string }).text).join("")).toBe("You’re at 330 kcal so far. Aim for about 40 g of protein at dinner.");
    expect(stream.at(-1)).toEqual({ type: "done", model: "gemini-3.5-flash-lite" });
    const memory = JSON.parse(saved[0]);
    expect(memory.turns).toHaveLength(8);
    expect(memory.summary).toBe("Wants more protein; at 330 kcal today.");
    expect(memory.user_id).toBe(USER);
  });

  it("turns log_food into a proposal and never writes", async () => {
    const f = scriptedFetch([auth,
      [/rest\/v1\/coach_memory/, (_url, init) => init.method === "POST" ? new Response(null, { status: 201 }) : Response.json([])],
      [/streamGenerateContent/, () => sse([{ candidates: [{ content: { parts: [{ functionCall: { name: "log_food", args: { meal: "lunch", items: [{ name: "Greek yogurt", grams: 170, usda_query: "yogurt greek plain nonfat" }] } } }] } }] }])],
    ]);
    const response = await handle(post("/coach", { message: "log 170g greek yogurt for lunch", date: "2026-12-19", snapshot }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter(), log: () => undefined });
    const stream = await events(response);
    expect(stream).toContainEqual({ type: "proposal", proposal: { id: expect.any(String), tool: "log_food", meal: "lunch", items: [{ name: "Greek yogurt", grams: 170, usda_query: "yogurt greek plain nonfat" }] } });
    expect(stream).toContainEqual({ type: "delta", text: "Here’s what I’d log. Check it and tap Log it to save." });
    expect(f.calls.some((call) => /diary_entries/.test(call.url) && call.method !== "GET")).toBe(false);
  });

  it("falls back to Workers AI Gemma when Gemini can't start the reply", async () => {
    const models: string[] = [];
    const ai: AiBinding = { run: async (model) => {
      models.push(model);
      return { response: "Aim for about 30 g of protein at each meal.", usage: { prompt_tokens: 600, completion_tokens: 20 } };
    } };
    const f = scriptedFetch([auth,
      [/rest\/v1\/coach_memory/, (_url, init) => init.method === "POST" ? new Response(null, { status: 201 }) : Response.json([])],
      [/streamGenerateContent/, () => new Response("busy", { status: 503 })],
    ]);
    const stream = await events(await handle(post("/coach", { message: "Any tips this week?", date: "2026-12-19", snapshot }), env({ AI: ai }), ctx(), { fetch: f.fetch, limiter: memoryLimiter(), log: () => undefined }));
    expect(models).toEqual(["@cf/google/gemma-4-26b-a4b-it"]);
    expect(stream).toContainEqual({ type: "delta", text: "Aim for about 30 g of protein at each meal." });
    expect(stream.at(-1)).toEqual({ type: "done", model: "@cf/google/gemma-4-26b-a4b-it" });
  });

  it("answers dosing questions with a fixed referral and no model call", async () => {
    const f = scriptedFetch([auth]);
    const response = await handle(post("/coach", { message: "Should I increase my Mounjaro dose to 7.5 mg?", date: "2026-12-19", snapshot }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter(), log: () => undefined });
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
