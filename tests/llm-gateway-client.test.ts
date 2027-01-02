import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCoachChatEnabled, setGatewayTextEnabled } from "../src/lib/mikeFeatures";
import { AI_CONSENT_KEY } from "../src/lib/aiConsent";
import { AUTH_SESSION_KEY } from "../src/lib/supabaseAuth";
import { coachStream, gatewayAvailable, gatewayUrl, photoLog, readCoachStream, typeLog, type PhotoLogReply } from "../src/lib/llmGateway";
import { amountLabel, foodFromGateway, photoReview, PORTION_HISTORY_KEY, rememberPortions, stepGrams, usualGrams } from "../src/lib/gatewayFoods";
import { checkPhoto, readMeal, rememberTypedMeal, TYPE_LOG_RECENT_KEY } from "../src/lib/localMeal";
import { parseNutritionLabel, parsePhraseOnDevice } from "../src/lib/nativeTier0";
import { FOODS } from "../src/data/foods";

const GATEWAY = "https://llm-gateway.test.invalid";
const TOKEN = "header.payload.signature";

function signIn() {
  localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify({
    accessToken: TOKEN, refreshToken: "refresh", expiresAt: Date.now() + 3_600_000, user: { id: "user-1", email: "person@example.test" },
  }));
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const chicken = {
  source: "usda" as const, id: "usda-999001", fdcId: 999001, description: "Chicken, broilers or fryers, breast, meat only, cooked, roasted",
  dataType: "SR Legacy", per100g: { kcal: 165, protein_g: 31, carbs_g: 0, fat_g: 3.6 },
};
const oliveOil = {
  source: "usda" as const, id: "usda-999002", fdcId: 999002, description: "Oil, olive, salad or cooking",
  dataType: "SR Legacy", per100g: { kcal: 884, protein_g: 0, carbs_g: 0, fat_g: 100 },
};

beforeEach(() => {
  setGatewayTextEnabled(true); // Off in the app for now: the gateway serves photos only.
  setCoachChatEnabled(true);
  localStorage.clear();
  vi.stubEnv("VITE_LLM_GATEWAY_URL", GATEWAY);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("gateway routing and privacy", () => {
  it("only accepts an https gateway", () => {
    expect(gatewayUrl()).toBe(GATEWAY);
    vi.stubEnv("VITE_LLM_GATEWAY_URL", "http://llm-gateway.test.invalid");
    expect(gatewayUrl()).toBeNull();
    vi.stubEnv("VITE_LLM_GATEWAY_URL", "");
    expect(gatewayUrl()).toBeNull();
    expect(gatewayAvailable()).toBe(false);
  });

  it("sends nothing when signed out, on a local session, or when cloud AI is off", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await typeLog("2 eggs")).toBeNull();
    localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify({
      accessToken: "local-abc", refreshToken: "r", expiresAt: Date.now() + 60_000, user: { id: "u", email: "e@example.test" },
    }));
    expect(await typeLog("2 eggs")).toBeNull();
    signIn();
    localStorage.setItem(AI_CONSENT_KEY, "declined");
    expect(gatewayAvailable()).toBe(false);
    expect(await photoLog({ image: "data:image/jpeg;base64,AAAA" })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends the person's token, a cleaned caption and no provider key", async () => {
    signIn();
    const fetch = vi.fn().mockResolvedValue(jsonResponse({ items: [], captionItems: [], hidden: [], totals: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }, model: "m", escalated: false, latencyMs: 1 }));
    vi.stubGlobal("fetch", fetch);
    await photoLog({ image: "data:image/jpeg;base64,AAAA", caption: "cooked in <b>olive oil</b> {x}", mealSlot: "dinner" });
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(GATEWAY + "/photo-log");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer " + TOKEN);
    const body = JSON.parse(String(init.body));
    expect(body).toEqual({ image: { data: "data:image/jpeg;base64,AAAA" }, caption: "cooked in b olive oil /b x", mealSlot: "dinner" });
    expect(String(init.body)).not.toMatch(/key|gemini/i);
  });

  it("surfaces the gateway's sentence-case error", async () => {
    signIn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ error: { code: "user_cap", message: "You’ve reached today’s limit. It resets tomorrow." } }, 429)));
    await expect(typeLog("2 eggs")).rejects.toMatchObject({ status: 429, message: "You’ve reached today’s limit. It resets tomorrow." });
  });
});

describe("coach stream", () => {
  it("parses split chunks and CRLF events", async () => {
    const encoder = new TextEncoder();
    const chunks = ["data: {\"type\":\"tool\",\"name\":\"get_recent_workouts\"}\r\n\r\ndata: {\"type\":\"del", "ta\",\"text\":\"Hi.\"}\n\n", "data: nope\n\ndata: {\"type\":\"done\",\"model\":\"m\"}\n\n"];
    const body = new ReadableStream<Uint8Array>({ start(c) { for (const chunk of chunks) c.enqueue(encoder.encode(chunk)); c.close(); } });
    const events = [];
    for await (const event of readCoachStream(body)) events.push(event);
    expect(events).toEqual([{ type: "tool", name: "get_recent_workouts" }, { type: "delta", text: "Hi." }, { type: "done", model: "m" }]);
  });

  it("posts the message with a numeric snapshot only", async () => {
    signIn();
    const fetch = vi.fn().mockResolvedValue(new Response("data: {\"type\":\"done\",\"model\":\"m\"}\n\n"));
    vi.stubGlobal("fetch", fetch);
    const stream = await coachStream("How am I doing?", "2026-12-19", { workouts: [], profile: { units: "kg" } });
    const events = [];
    for await (const event of stream!) events.push(event);
    expect(events).toEqual([{ type: "done", model: "m" }]);
    expect(JSON.parse(String((fetch.mock.calls[0] as [string, RequestInit])[1].body))).toEqual({
      message: "How am I doing?", date: "2026-12-19", snapshot: { workouts: [], profile: { units: "kg" } },
    });
  });
});

describe("grounded foods and portion history", () => {
  it("maps USDA records to Mike foods and prefers the bundled catalog", () => {
    const food = foodFromGateway(chicken, "grilled chicken");
    expect(food).toMatchObject({ id: "usda-999001", name: "Grilled chicken", source: "usda", dataset: "sr-legacy", per100g: { energy: 165, protein: 31, totalFat: 3.6 } });
    const bundled = FOODS[0];
    expect(foodFromGateway({ ...chicken, id: bundled.id }, "x")).toBe(bundled);
  });

  it("saves corrections, not confirmations, and uses them next time", async () => {
    rememberPortions([{ key: "usda-999001", estimated: 150, grams: 152 }, { key: "hidden:olive-oil", estimated: 14, grams: 28 }]);
    expect(usualGrams("usda-999001")).toBeNull();
    expect(usualGrams("hidden:olive-oil")).toBe(28);
    const reply: PhotoLogReply = {
      items: [{ name: "Grilled chicken", preparation: "grilled", estimated_grams: 150, portion_hint: "palm", confidence: 0.5, usda_query: "chicken breast roasted", food: chicken, macros: null }],
      captionItems: [],
      hidden: [{ key: "olive-oil", label: "Olive oil", grams: 14, portion: "1 tbsp", usdaQuery: "oil olive", reason: "Cooked in oil?", food: oliveOil, macros: null }],
      totals: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }, model: "m", escalated: false, latencyMs: 1,
    };
    const { rows, prompts } = await photoReview(reply);
    expect(rows[0]).toMatchObject({ grams: "150", selected: true, hint: "Not sure about this one. Check it." });
    expect(prompts[0]).toMatchObject({ key: "olive-oil", label: "Olive oil", portion: "1 tbsp", row: { grams: "28", selected: false, hint: "Your usual portion" } });
    expect(JSON.parse(localStorage.getItem(PORTION_HISTORY_KEY)!)).toHaveProperty(["hidden:olive-oil", "grams"], 28);
  });

  it("lets the person step whole pieces for counted foods and quarter portions for the rest", async () => {
    rememberPortions([{ key: "usda-999001", estimated: 150, grams: 400 }]);
    const reply: PhotoLogReply = {
      items: [
        { name: "Chicken skewers", preparation: "grilled", count: 6, estimated_grams: 180, portion_hint: "6 skewers", confidence: 0.9, usda_query: "chicken breast roasted", food: chicken, macros: null },
        { name: "Olive oil", preparation: "", count: 0, estimated_grams: 20, portion_hint: "drizzle", confidence: 0.9, usda_query: "oil olive", food: oliveOil, macros: null },
      ],
      captionItems: [], hidden: [], totals: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }, model: "m", escalated: false, latencyMs: 1,
    };
    const { rows } = await photoReview(reply);
    // Counted pieces start from the photo's count, not a remembered gram weight for another count.
    expect(rows[0]).toMatchObject({ grams: "180", countable: true, unitGrams: 30 });
    expect(rows[0].historyKey).toBeUndefined();
    expect(amountLabel(rows[0])).toBe("6 pieces");
    expect(stepGrams(rows[0], -1)).toBe("150");
    expect(stepGrams(rows[0], 1)).toBe("210");
    expect(amountLabel({ ...rows[0], grams: "30" })).toBe("1 piece");
    expect(stepGrams({ ...rows[0], grams: "30" }, -1)).toBeNull();
    // Typed grams round to the nearest piece.
    expect(amountLabel({ ...rows[0], grams: "100" })).toBe("3 pieces");

    expect(rows[1]).toMatchObject({ grams: "20", unitGrams: 20 });
    expect(rows[1].countable).toBeUndefined();
    expect(amountLabel(rows[1])).toBe("1 portion");
    expect(stepGrams(rows[1], -1)).toBe("15");
    expect(amountLabel({ ...rows[1], grams: "10" })).toBe("½ portion");
    expect(amountLabel({ ...rows[1], grams: "30" })).toBe("1½ portions");
    expect(stepGrams({ ...rows[1], grams: "5" }, -1)).toBeNull();
    expect(stepGrams({ ...rows[1], grams: "80" }, 1)).toBeNull();
    // Food beside the main plate starts unticked with a hint, and keeps its stepper.
    const beside = await photoReview({ ...reply, items: [{ ...reply.items[1], name: "Cola", main: false }] });
    expect(beside.rows[0]).toMatchObject({ selected: false, hint: "Beside your plate. Tick it if you ate it.", unitGrams: 20 });
    // A row without a photo estimate has no stepper.
    expect(amountLabel({ food: FOODS[0], grams: "80", selected: true })).toBe("");
  });
});

describe("type to log tiers", () => {
  it("answers a repeated line from the recent cache without any request", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    rememberTypedMeal("My usual oats", [{ food: FOODS[0], grams: "80", selected: true }]);
    expect(JSON.parse(localStorage.getItem(TYPE_LOG_RECENT_KEY)!)).toHaveProperty("my usual oats");
    const review = await readMeal("my usual oats.", []);
    expect(review.items).toMatchObject([{ food: { id: FOODS[0].id }, grams: "80" }]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("falls back to the gateway with USDA macros when the offline parser can't match", async () => {
    signIn();
    const fetch = vi.fn().mockResolvedValue(jsonResponse({
      foods: [{ kind: "food", name: "zzqx protein bar", quantity: 1, unit: "bar", estimated_grams: 60, usda_query: "zzqx bar", packaged: true,
        food: { source: "openfoodfacts", id: "off-0123456789012", barcode: "0123456789012", description: "Zzqx bar", per100g: { kcal: 380, protein_g: 33, carbs_g: 40, fat_g: 12 } } }],
      exercises: [], model: "gemini-2.5-flash-lite",
    }));
    vi.stubGlobal("fetch", fetch);
    const review = await readMeal("1 zzqxwv", []);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(review.items[0]).toMatchObject({ grams: "60", estimated: 60, food: { id: "off-0123456789012", source: "label", sharedSource: "openfoodfacts" } });
  });

  it("keeps everything offline when no gateway is configured", async () => {
    vi.stubEnv("VITE_LLM_GATEWAY_URL", "");
    signIn();
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(readMeal("1 zzqxzzqx", [])).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("uses Apple's on-device model before the cloud", async () => {
    const parseFoodPhrase = vi.fn().mockResolvedValue({ status: "parsed", items: [{ name: "banana", quantity: 1, unit: "", grams: 118 }] });
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios", Plugins: { MikeTier0: { parseFoodPhrase } } });
    expect(await parsePhraseOnDevice("a banana")).toEqual([{ name: "banana", quantity: 1, unit: "", grams: 118 }]);
    parseFoodPhrase.mockResolvedValueOnce({ status: "unavailable", reason: "deviceNotEligible" });
    expect(await parsePhraseOnDevice("a banana")).toBeNull();
  });
});

describe("photo check", () => {
  // A camera shot the iPhone already cropped to its plate frame (see tests/plate-frame.test.ts for library photos).
  const capture = {
    framed: true,
    preview: "data:image/jpeg;base64,cHJldmlldw==",
    result: { status: "analyzed" as const, source: "library" as const, model: "Apple Vision", labels: [{ identifier: "banana", confidence: 0.96 }],
      subjectAreaRatio: 0.3, suggestedAnchorId: "palm" as const, suggestedFineTunePercent: 0, segmentationMethod: "default_frame" as const },
  };

  it("returns grounded rows and hidden-ingredient prompts from the gateway", async () => {
    signIn();
    vi.stubGlobal("createImageBitmap", undefined);
    const fetch = vi.fn().mockImplementation(async () => jsonResponse({
      items: [{ name: "Grilled chicken", preparation: "grilled", estimated_grams: 140, portion_hint: "", confidence: 0.9, usda_query: "chicken breast roasted", food: chicken, macros: null }],
      captionItems: [{ key: "olive-oil", label: "Olive oil", grams: 13.5, portion: "1 tbsp", usdaQuery: "oil olive", food: oliveOil, macros: null }],
      hidden: [{ key: "butter", label: "Butter", grams: 14, portion: "1 tbsp", usdaQuery: "butter salted", reason: "Butter on it?", food: { ...oliveOil, id: "usda-999003", description: "Butter, salted" }, macros: null }],
      totals: { kcal: 350, protein_g: 43, carbs_g: 0, fat_g: 18 }, model: "gemini-2.5-flash-lite", escalated: false, latencyMs: 900,
    }));
    vi.stubGlobal("fetch", fetch);
    const review = await checkPhoto(capture, "cooked in 1 tbsp olive oil");
    expect(review.items.map(i => [i.food.name, i.grams, i.selected, i.origin])).toEqual([
      ["Grilled chicken", "140", true, "photo"], ["Olive oil", "14", true, "note"],
    ]);
    expect(review.hidden?.map(p => p.label)).toEqual(["Butter"]);
    expect(review.notice).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String((fetch.mock.calls[0] as [string, RequestInit])[1].body));
    expect(body.caption).toBe("cooked in 1 tbsp olive oil");
  });

  it("falls back to quick on-device matches when the gateway can't be reached", async () => {
    signIn();
    vi.stubGlobal("createImageBitmap", undefined);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    const review = await checkPhoto(capture, "");
    expect(review.notice).toBe("Couldn’t reach the photo check. Here are quick matches instead.");
    expect(review.items[0].food.name.toLowerCase()).toContain("banana");
  });
});

describe("nutrition label regex (Tier 0)", () => {
  it("reads a US Nutrition Facts panel and derives per-100 g values", () => {
    const label = parseNutritionLabel(["Nutrition Facts", "8 servings per container", "Serving size 2/3 cup (55g)", "Calories 230",
      "Total Fat 8g 10%", "Saturated Fat 1g", "Sodium 160mg 7%", "Total Carbohydrate 37g 13%", "Dietary Fiber 4g", "Total Sugars 12g", "Protein 3g"]);
    expect(label).toEqual({
      servingGrams: 55,
      perServing: { kcal: 230, fat_g: 8, carbs_g: 37, protein_g: 3, fiber_g: 4, sugar_g: 12, sodium_mg: 160 },
      per100g: { kcal: 418.2, protein_g: 5.5, carbs_g: 67.3, fat_g: 14.5 },
    });
  });

  it("reads an EU per-100 g table and rejects impossible readings", () => {
    expect(parseNutritionLabel(["Energy 1046 kJ / 250 kcal", "Fat 9.5 g", "Carbohydrate 30 g", "Protein 10,5 g"])?.perServing)
      .toEqual({ kcal: 250, fat_g: 9.5, carbs_g: 30, protein_g: 10.5 });
    expect(parseNutritionLabel(["Serving size 30g", "Calories 120", "Total Fat 100g", "Protein 2g"])).toBeNull();
    expect(parseNutritionLabel(["Ingredients: oats, salt"])).toBeNull();
  });
});
