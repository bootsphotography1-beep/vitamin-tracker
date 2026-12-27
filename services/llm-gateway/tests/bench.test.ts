import { describe, expect, it } from "vitest";
import { runBench, toMarkdown } from "../bench/harness";
import { FOOD_BY_KEY, fixtureLookup } from "../bench/fixtures/foods";
import { MEALS } from "../bench/fixtures/meals";
import { TYPED } from "../bench/fixtures/typed";
import { HIDDEN_LIBRARY } from "../src/shared/hidden";

const MODELS = ["gemini-2.5-flash-lite", "gemini-3.5-flash-lite"];

describe("stress-test fixtures", () => {
  it("covers 50-100 weighed meals and tricky typed logs, weighted toward hidden fats and portions", () => {
    expect(MEALS.length).toBeGreaterThanOrEqual(50);
    expect(MEALS.length).toBeLessThanOrEqual(100);
    expect(new Set(MEALS.map((m) => m.id)).size).toBe(MEALS.length);
    expect(MEALS.filter((m) => m.tags.includes("hidden_fat")).length).toBeGreaterThanOrEqual(30);
    expect(MEALS.filter((m) => m.tags.includes("small_portion") || m.tags.includes("large_portion")).length).toBe(40);
    expect(MEALS.filter((m) => m.tags.includes("mixed_bowl")).length).toBeGreaterThanOrEqual(12);
    expect(TYPED.length).toBeGreaterThanOrEqual(40);
    for (const meal of MEALS) for (const c of meal.components) expect(FOOD_BY_KEY.has(c.food), c.food).toBe(true);
    for (const line of TYPED) for (const item of line.items) expect(FOOD_BY_KEY.has(item.food), item.food).toBe(true);
  });

  it("grounds every hidden-ingredient prompt offline", () => {
    for (const ingredient of Object.values(HIDDEN_LIBRARY)) {
      expect(fixtureLookup(ingredient.usdaQuery), ingredient.key).not.toBeNull();
    }
  });
});

describe("mocked head-to-head harness", () => {
  it("is reproducible per seed and reports every metric for both models", async () => {
    const a = await runBench({ mode: "mock", models: MODELS, suites: ["photos", "typed"], seed: "ci" });
    const b = await runBench({ mode: "mock", models: MODELS, suites: ["photos", "typed"], seed: "ci" });
    expect({ ...a, generatedAt: "" }).toEqual({ ...b, generatedAt: "" });
    expect(a.photos.map((r) => r.model)).toEqual(MODELS);
    expect(a.typed.map((r) => r.model)).toEqual(MODELS);
    for (const r of a.photos) {
      expect(r.meals).toBe(MEALS.length);
      expect(r.modelOnly.n).toBe(MEALS.length);
      expect(r.modelOnly.mae.kcal).toBeGreaterThan(0);
      expect(r.modelOnly.mape.kcal).toBeGreaterThan(0);
      expect(r.escalationReasons).toHaveProperty("low_confidence");
      expect(r.costPer1kUsd).toBeGreaterThan(0);
      expect(r.latencyMs.p95).toBeGreaterThanOrEqual(r.latencyMs.p50);
      expect(r.byTag.hidden_fat.n).toBeGreaterThanOrEqual(30);
      // The confirm card's prompts can only add hidden-fat coverage.
      expect(r.hiddenFatRecall.withSuggestions).toBeGreaterThanOrEqual(r.hiddenFatRecall.withCaption);
      expect(r.hiddenFatRecall.withCaption).toBeGreaterThanOrEqual(r.hiddenFatRecall.modelOnly);
      expect(r.withConfirmCard.mape.kcal).toBeLessThanOrEqual(r.modelOnly.mape.kcal + 0.5);
    }
    const markdown = toMarkdown(a);
    expect(markdown).toContain("gemini-2.5-flash-lite");
    expect(markdown).toContain("gemini-3.5-flash-lite");
    expect(markdown).toContain("hidden_fat");
    expect(markdown).toMatch(/synthetic profiles/);
  });

  it("changes with the seed and never escalates", async () => {
    const a = await runBench({ mode: "mock", models: MODELS.slice(0, 1), suites: ["photos"], seed: "one" });
    const b = await runBench({ mode: "mock", models: MODELS.slice(0, 1), suites: ["photos"], seed: "two" });
    expect(a).not.toHaveProperty("escalation");
    expect(a.photos[0].modelOnly.mae.kcal).not.toBe(b.photos[0].modelOnly.mae.kcal);
  });

  it("refuses live runs on Gemini's free tier or unapproved providers", async () => {
    const live = { callModel: async () => { throw new Error("must not be called"); }, photo: async () => null };
    await expect(runBench({ mode: "live", models: ["gemini-2.5-flash-lite"], suites: ["typed"], seed: "x", live, geminiBillingTier: "free" }))
      .rejects.toThrow(/gemini_free_tier/);
    await expect(runBench({ mode: "live", models: ["openrouter:meta-llama/llama-4-scout:free"], suites: ["typed"], seed: "x", live, geminiBillingTier: "paid" }))
      .rejects.toThrow(/free_model/);
  });

  it.each([true, false])("isolates the text-only control (%s) on identical meal input", async (textOnlyReferences) => {
    const requests: import("../src/providers").JsonRequest[] = [];
    const report = await runBench({
      mode: "live", models: [MODELS[0]], suites: ["photos"], seed: "x", geminiBillingTier: "paid",
      meals: MEALS.slice(0, 1), textOnlyReferences,
      live: {
        photo: async () => ({ mime: "image/jpeg", base64: "AAAA" }),
        callModel: async (route, request) => {
          requests.push(request);
          return { text: "[]", usage: { inputTokens: 1, outputTokens: 1 }, model: route.model, provider: "gemini", ms: 1 };
        },
      },
    });
    expect(requests).toHaveLength(1);
    expect(requests[0].image?.base64).toBe("AAAA");
    expect(requests[0].images?.length ?? 0).toBe(textOnlyReferences ? 0 : 1);
    expect(requests[0].system.includes("Image 2")).toBe(!textOnlyReferences);
    expect(report.notes.join(" ")).toContain(textOnlyReferences ? "text only" : "weighed photo grid");
  });

  it("runs live mode through injected hooks and skips missing photos", async () => {
    const report = await runBench({
      mode: "live", models: ["gemini-2.5-flash-lite"], suites: ["photos", "typed"], seed: "x", geminiBillingTier: "paid",
      typed: TYPED.slice(0, 2), meals: MEALS.slice(0, 2),
      live: {
        photo: async (meal) => (meal.id === MEALS[0].id ? { mime: "image/jpeg", base64: "AAAA" } : null),
        callModel: async (route, request) => ({
          text: request.image
            ? JSON.stringify([{ name: "Chicken breast", preparation: "grilled", estimated_grams: 80, portion_hint: "", confidence: 0.9, usda_query: "chicken breast roasted" }])
            : JSON.stringify([{ kind: "food", name: "Egg", estimated_grams: 100, usda_query: "egg whole cooked scrambled" }]),
          usage: { inputTokens: 600, outputTokens: 50 }, model: route.model, provider: "gemini", ms: 900,
        }),
      },
    });
    expect(report.photos[0]).toMatchObject({ meals: 1, skipped: 1 });
    expect(report.typed[0].lines).toBe(2);
  });
});
