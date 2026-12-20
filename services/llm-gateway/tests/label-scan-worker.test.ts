import { afterEach, describe, expect, it } from "vitest";
import { clearAuthCache } from "../src/auth";
import type { Env } from "../src/env";
import { handle } from "../src/index";
import { cleanImage, encodeBase64 } from "../src/image";
import { memoryLimiter } from "../src/limits";
import { b64, jpegWithExif, scriptedFetch, type Handler } from "./support";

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

function post(path: string, body: unknown, token: string | null = JWT): Request {
  return new Request(`https://gw.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "capacitor://localhost", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
}

const labelReply = (overrides: Record<string, unknown> = {}) => JSON.stringify({
  readable: true,
  name: "Acme Protein Bar",
  brand: "Acme",
  category: "Snacks",
  serving_text: "1 bar (40 g)",
  serving_amount: 1,
  serving_unit: "bar",
  serving_metric_amount: 40,
  serving_metric_unit: "g",
  per_hundred_only: false,
  servings_per_container: 12,
  nutrients: [
    { key: "energy", amount: 180, unit: "kcal", dv_percent: -1 },
    { key: "protein", amount: 10, unit: "g", dv_percent: 20 },
    { key: "carbohydrates", amount: 20, unit: "g", dv_percent: -1 },
    { key: "totalFat", amount: 6, unit: "g", dv_percent: -1 },
    { key: "salt", amount: 0.5, unit: "g", dv_percent: -1 },
  ],
  confidence: 0.92,
  ...overrides,
});

const geminiLabel = (text: string, usage = { promptTokenCount: 900, candidatesTokenCount: 200 }) =>
  Response.json({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: usage });

const cleanedB64 = (bytes: Uint8Array): string => {
  const cleaned = cleanImage(b64(bytes));
  if (typeof cleaned === "string") throw new Error(`test image did not clean: ${cleaned}`);
  return encodeBase64(cleaned.bytes);
};

afterEach(() => clearAuthCache());

describe("/label-scan", () => {
  it("sends both images label-first with EXIF stripped at high resolution and returns the converted label", async () => {
    const logs: string[] = [];
    const geminiBodies: Array<Record<string, any>> = [];
    const f = scriptedFetch([auth, [/generativelanguage\.googleapis\.com/, (_url, init) => {
      geminiBodies.push(JSON.parse(init.bodyText));
      expect(new Headers(init.headers).get("x-goog-api-key")).toBe("gemini-test-key");
      return geminiLabel(labelReply());
    }]]);
    const c = ctx();
    const response = await handle(post("/label-scan", {
      label: { data: b64(jpegWithExif(768, 576)) },
      front: { data: b64(jpegWithExif(640, 480)) },
      barcode: "0012 3456 78905",
    }), env(), c, { fetch: f.fetch, limiter: memoryLimiter(), log: (line) => logs.push(line) });
    await Promise.all(c.pending);
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("capacitor://localhost");

    // One call (confident reply): text part, then the label, then the front, both EXIF-stripped.
    expect(geminiBodies).toHaveLength(1);
    const parts = geminiBodies[0].contents[0].parts as Array<Record<string, any>>;
    expect(parts).toHaveLength(3);
    expect(typeof parts[0].text).toBe("string");
    expect(parts[1].inline_data.mime_type).toBe("image/jpeg");
    expect(parts[1].inline_data.data).toBe(cleanedB64(jpegWithExif(768, 576)));
    expect(parts[2].inline_data.data).toBe(cleanedB64(jpegWithExif(640, 480)));
    const sentLabel = Buffer.from(parts[1].inline_data.data, "base64").toString("latin1");
    const sentFront = Buffer.from(parts[2].inline_data.data, "base64").toString("latin1");
    expect(sentLabel).not.toMatch(/Exif|GPS|iPhone/);
    expect(sentFront).not.toMatch(/Exif|GPS|iPhone/);
    expect(geminiBodies[0].generationConfig).toMatchObject({
      mediaResolution: "MEDIA_RESOLUTION_HIGH",
      maxOutputTokens: 1200,
      temperature: 0,
      responseMimeType: "application/json",
    });

    const body = await response.json() as Record<string, any>;
    expect(body.name).toBe("Protein Bar"); // brand prefix stripped
    expect(body.brand).toBe("Acme");
    expect(body.category).toBe("Snacks");
    expect(body.serving).toEqual({ text: "1 bar (40 g)", amount: 1, unit: "bar", metricAmount: 40, metricUnit: "g", perHundred: false });
    expect(body.servingsPerContainer).toBe(12);
    expect(body.perServing).toEqual({ energy: 180, protein: 10, carbohydrates: 20, totalFat: 6, sodium: 200 });
    expect(body.convertedFromDv).toEqual([]);
    expect(body.warnings).toEqual([]);
    expect(body.confidence).toBe(0.92);
    expect(body.barcode).toBe("0012345678905");
    expect(body.model).toBe("gemini-2.5-flash-lite");
    expect(body.escalated).toBe(false);
    expect(typeof body.latencyMs).toBe("number");

    // Logs: token counts only. No names, brands, nutrient keys or values.
    expect(logs).toHaveLength(1);
    const line = logs[0];
    expect(line).toContain('"route":"label-scan"');
    expect(line).not.toMatch(/Acme|Protein|sodium|salt|perServing|convertedFromDv|warnings|energy|kcal|barcode/i);
    expect(Object.keys(JSON.parse(line).usage).sort()).toEqual(
      ["inputTokens", "model", "ms", "outputTokens", "provider", "route", "status"],
    );
  });

  it("echoes null without a barcode and caps the digits at 14", async () => {
    const f = scriptedFetch([auth, [/generativelanguage\.googleapis\.com/, () => geminiLabel(labelReply())]]);
    const noBarcode = await handle(post("/label-scan", { label: { data: b64(jpegWithExif()) } }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect((await noBarcode.json() as Record<string, any>).barcode).toBeNull();
    const long = await handle(post("/label-scan", { label: { data: b64(jpegWithExif()) }, barcode: "abc0012345678905123" }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect((await long.json() as Record<string, any>).barcode).toBe("00123456789051");
  });

  it("requires a signed-in Supabase user", async () => {
    const f = scriptedFetch([[/auth\/v1\/user/, () => new Response("{}", { status: 401 })]]);
    expect((await handle(post("/label-scan", {}, null), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() })).status).toBe(401);
    expect((await handle(post("/label-scan", { label: { data: b64(jpegWithExif()) } }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() })).status).toBe(401);
  });

  it("answers 400 without a label image and 415 for an unreadable image", async () => {
    const f = scriptedFetch([auth]);
    const overrides = { fetch: f.fetch, limiter: memoryLimiter() };
    expect((await handle(post("/label-scan", {}), env(), ctx(), overrides)).status).toBe(400);
    expect((await handle(post("/label-scan", { label: {} }), env(), ctx(), overrides)).status).toBe(400);
    expect((await handle(post("/label-scan", { front: { data: b64(jpegWithExif()) } }), env(), ctx(), overrides)).status).toBe(400);
    const bad = await handle(post("/label-scan", { label: { data: Buffer.from("hello").toString("base64") } }), env(), ctx(), overrides);
    expect(bad.status).toBe(415);
    const badFront = await handle(post("/label-scan", {
      label: { data: b64(jpegWithExif()) },
      front: { data: Buffer.from("hello").toString("base64") },
    }), env(), ctx(), overrides);
    expect(badFront.status).toBe(415);
    expect(f.calls.some((call) => call.url.includes("generativelanguage"))).toBe(false);
  });

  it("rejects either image over 900 KB and a combined body over 2.6 MB before inference", async () => {
    const f = scriptedFetch([auth]);
    const opts = { fetch: f.fetch, limiter: memoryLimiter() };
    const label = { data: b64(jpegWithExif()) };
    const oversized = { data: b64(new Uint8Array(900_001)) };
    for (const body of [{ label: oversized }, { label, front: oversized }, { label, padding: "x".repeat(2_600_000) }]) {
      const res = await handle(post("/label-scan", body), env(), ctx(), opts);
      expect(res.status).toBe(413);
    }
    expect(f.calls.every(call => call.url.includes("/auth/v1/user"))).toBe(true);
  });

  it("answers 422 when no model can read the label", async () => {
    const models: string[] = [];
    const f = scriptedFetch([auth, [/generativelanguage\.googleapis\.com/, (url) => {
      models.push(decodeURIComponent(url.pathname.split("/").pop()!.split(":")[0]));
      return geminiLabel(labelReply({ readable: false }));
    }]]);
    const response = await handle(post("/label-scan", { label: { data: b64(jpegWithExif()) } }), env(), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: { code: "unreadable", message: "Couldn’t read that label. Try again in better light, or type it in." } });
    expect(models).toEqual(["gemini-2.5-flash-lite"]);
  });

  it("uses Scout only on an outage and forwards both cleaned photos", async () => {
    const f = scriptedFetch([auth, [/generativelanguage/, () => new Response(null, { status: 429 })]]);
    const models: string[] = [];
    const AI = { run: async (model: string, inputs: Record<string, unknown>) => {
      models.push(model);
      expect(JSON.stringify(inputs).match(/data:image\/jpeg;base64/g)).toHaveLength(2);
      return { response: labelReply() };
    } };
    const image = { data: b64(jpegWithExif()) };
    const response = await handle(post("/label-scan", { label: image, front: image }), env({ AI }), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(response.status).toBe(200);
    expect(models).toEqual(["@cf/meta/llama-4-scout-17b-16e-instruct"]);
  });

  it("shares the per-user photo cap with /photo-log", async () => {
    const f = scriptedFetch([auth, [/generativelanguage\.googleapis\.com/, () => geminiLabel(labelReply())]]);
    const limiter = memoryLimiter();
    const capped = env({ DAILY_PHOTO_CAP: "1" });
    const first = await handle(post("/label-scan", { label: { data: b64(jpegWithExif()) } }), capped, ctx(), { fetch: f.fetch, limiter });
    expect(first.status).toBe(200);
    const second = await handle(post("/label-scan", { label: { data: b64(jpegWithExif()) } }), capped, ctx(), { fetch: f.fetch, limiter });
    expect(second.status).toBe(429);
    // The photo cap is shared: /photo-log is turned away before any model call.
    const photo = await handle(post("/photo-log", { image: { data: b64(jpegWithExif()) } }), capped, ctx(), { fetch: f.fetch, limiter });
    expect(photo.status).toBe(429);
    expect(f.calls.filter((call) => call.url.includes("generativelanguage"))).toHaveLength(1);
  });

  it("fails closed when no vision route passes the provider policy", async () => {
    const f = scriptedFetch([auth]);
    const response = await handle(post("/label-scan", { label: { data: b64(jpegWithExif()) } }),
      env({ GEMINI_BILLING_TIER: "free" }), ctx(), { fetch: f.fetch, limiter: memoryLimiter() });
    expect(response.status).toBe(503);
    expect(f.calls.some((call) => call.url.includes("generativelanguage"))).toBe(false);
  });
});
