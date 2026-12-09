import { afterEach, describe, expect, it, vi } from "vitest";
import { FOOD_MAP } from "../src/data/foods";
import { askMike, buildHelpfulFallbackReply, type MikeChatContext } from "../src/lib/mikeChat";
import { mealMoment, mealMomentTags, remainingKcal, suggestionCalorieCap } from "../src/lib/mikeMealMoment";
import { classifyNoteLine, resolveNoteFoodLine, sharesFoodWord } from "../src/lib/mikeNotes";
import { computeTotals } from "../src/lib/nutrition";
import { setMikeRecipesEnabled } from "../src/lib/mikeFeatures";
import { setWebRecipeSource } from "../src/lib/webRecipes";
import type { DiscoveredOnlineRecipe } from "../src/lib/mikeRecipeAssistant";

import { afterEach as __logOnlyAfterEach, beforeEach as __logOnlyBeforeEach } from "vitest";
import { setMikeAnswersEnabled as __setMikeAnswers, setMikeRecipesEnabled as __setMikeRecipes } from "../src/lib/mikeFeatures";

// Mike's AI answers and recipe ideas are switched off in the app (logging only,
// owner 2026-12-09). This suite covers that dormant capability, so it turns
// both on for its own tests and back off afterwards.
__logOnlyBeforeEach(() => { __setMikeAnswers(true); __setMikeRecipes(true); });
__logOnlyAfterEach(() => { __setMikeAnswers(false); __setMikeRecipes(false); });


const at = (hour: number, minute = 0) => new Date(2026, 11, 7, hour, minute);

describe("meal moment: Mike knows the time of day", () => {
  it("maps the clock to a meal", () => {
    expect(mealMoment(at(7, 30)).slot).toBe("breakfast");
    expect(mealMoment(at(12, 15)).slot).toBe("lunch");
    expect(mealMoment(at(15, 30))).toMatchObject({ slot: "snacks", late: false });
    expect(mealMoment(at(18, 45)).slot).toBe("dinner");
    expect(mealMoment(at(21, 5))).toMatchObject({ slot: "snacks", late: true, label: "late evening" });
    expect(mealMoment(at(1, 0))).toMatchObject({ slot: "snacks", late: true });
  });

  it("caps ideas by what is left today and by the hour", () => {
    expect(suggestionCalorieCap(mealMoment(at(12)), 1860)).toBe(800);
    expect(suggestionCalorieCap(mealMoment(at(12)), 420)).toBe(420);
    // At 9 pm a small snack, even with lots left.
    expect(suggestionCalorieCap(mealMoment(at(21)), 1860)).toBe(300);
    // Over target: still something small, never nothing.
    expect(suggestionCalorieCap(mealMoment(at(18)), -200)).toBe(150);
    expect(suggestionCalorieCap(mealMoment(at(18)), null)).toBe(900);
  });

  it("works out calories left from the totals and the target", () => {
    expect(remainingKcal({ energy: { sum: 69 } }, { energy: 2000 })).toBe(1931);
    expect(remainingKcal({}, { energy: 2000 })).toBe(2000);
    expect(remainingKcal({ energy: { sum: 500 } }, null)).toBeNull();
  });

  it("tells the coach the time in short tags the server accepts (24 characters)", () => {
    const tags = mealMomentTags(mealMoment(at(21, 5)));
    expect(tags).toEqual(["time 9:05 pm", "meal now: late evening"]);
    expect(tags.every((tag) => tag.length <= 24)).toBe(true);
  });
});

describe("askMike suggests food that fits the hour and the calories left", () => {
  afterEach(() => {
    setMikeRecipesEnabled(true);
    setWebRecipeSource(null);
  });
  const oats = FOOD_MAP["oats"] ?? Object.values(FOOD_MAP)[0];
  const context = (eatenKcal: number): MikeChatContext => ({
    foodNames: [oats.name],
    totals: { ...computeTotals([], () => undefined).totals, energy: { sum: eatenKcal } } as MikeChatContext["totals"],
    targets: { energy: 2000, protein: 100, carbohydrates: 250, totalFat: 67 } as MikeChatContext["targets"],
    lowNutrients: [],
  });

  it("at 9 pm suggests small snacks, not a full meal", async () => {
    const reply = await askMike({ prompt: "what should I eat?", diet: "none", exclusions: [], context: context(140), now: at(21, 0) });
    const curated = reply.suggestions.filter((s) => s.kind === "curated");
    expect(curated.length).toBeGreaterThan(0);
    for (const s of curated) {
      if (s.kind !== "curated") continue;
      expect(s.evaluated.recipe.meal).toBe("snacks");
      expect(s.evaluated.kcal).toBeLessThanOrEqual(300);
    }
  });

  it("at breakfast time suggests breakfast within what is left", async () => {
    const reply = await askMike({ prompt: "give me some meal ideas", diet: "none", exclusions: [], context: context(1600), now: at(8, 0) });
    for (const s of reply.suggestions) {
      if (s.kind !== "curated") continue;
      expect(s.evaluated.recipe.meal).toBe("breakfast");
      expect(s.evaluated.kcal).toBeLessThanOrEqual(400);
    }
  });

  const online = (calories: number, title = "Salmon with rice", ingredients = ["salmon", "rice"]): DiscoveredOnlineRecipe => ({
    kind: "online", id: `test-${calories}`, title, image: "", category: "Dinner", mealSlots: ["dinner"],
    ingredients, steps: [], sourceUrl: `https://example.com/recipe-${calories}`,
    sourceName: "Example", estimatedCalories: calories, nutritionBasis: "published",
    proteinGrams: 50, carbGrams: 70, fatGrams: 20,
  });

  it("searches for the requested 1k calorie meal at 9:37 pm without a snack cap", async () => {
    setWebRecipeSource(async (query) => {
      expect(query.query).toContain("around 1000 calories");
      expect(query.mealSlot).toBeUndefined();
      return [online(1000), online(1040, "Grilled salmon and rice"), online(275, "Small snack")];
    });
    const reply = await askMike({
      prompt: "Give me a 1k cal meal", diet: "none", exclusions: [], context: context(1950),
      now: at(21, 37), webFirst: true, conversation: true,
    });
    expect(reply.suggestions).toMatchObject([{ estimatedCalories: 1000 }, { estimatedCalories: 1040 }]);
    expect(reply.reply).not.toMatch(/light|snack|heavy|left|pm/i);
  });

  it("keeps a named meal and every requested ingredient within the 10% window", async () => {
    setWebRecipeSource(async (query) => {
      expect(query.mealSlot).toBe("dinner");
      return [online(720), online(880, "Grilled salmon and rice"), online(719), online(881),
        online(800, "Salmon and potatoes", ["salmon", "potatoes"]),
        { ...online(790, "Salmon and rice snack"), mealSlots: ["snacks"] }];
    });
    const reply = await askMike({
      prompt: "Give me a dinner with salmon and rice around 800 cal", diet: "none", exclusions: [],
      context: context(1950), now: at(21, 37), webFirst: true,
    });
    expect(reply.suggestions).toHaveLength(2);
    expect(reply.suggestions.map((item) => item.kind === "online" ? item.estimatedCalories : null).sort()).toEqual([720, 880]);
  });

  it("uses its own recipe data after a failed search", async () => {
    setWebRecipeSource(async () => { throw new Error("search unavailable"); });
    const reply = await askMike({
      prompt: "dinner ideas", diet: "none", exclusions: [], context: context(1950), now: at(21, 37), webFirst: true,
    });
    expect(reply.reply).toContain("I couldn’t reach recipe search.");
    expect(reply.suggestions.length).toBeGreaterThanOrEqual(2);
    expect(reply.suggestions.every((item) => item.kind === "curated" && item.evaluated.recipe.meal === "dinner")).toBe(true);
  });

  it("a slot the person names wins over the clock", async () => {
    const reply = await askMike({ prompt: "dinner ideas", diet: "none", exclusions: [], context: context(140), now: at(8, 0) });
    for (const s of reply.suggestions) {
      if (s.kind === "curated") expect(s.evaluated.recipe.meal).toBe("dinner");
    }
  });
});

describe("chat is never logged as food", () => {
  it("reads talk about the conversation as chat", () => {
    expect(classifyNoteLine("that wasn't a question tho").kind).toBe("question");
    expect(classifyNoteLine("that wasn’t a question tho").kind).toBe("question");
    expect(classifyNoteLine("you misunderstood me").kind).toBe("question");
    expect(classifyNoteLine("2 eggs and toast").kind).toBe("food");
    expect(classifyNoteLine("100 g grapes").kind).toBe("food");
    expect(classifyNoteLine("a banana").kind).toBe("food");
  });

  it("never logs a match that shares no word with the line", async () => {
    expect(sharesFoodWord("tho", "Grapes, red or green (European type, such as Thompson seedless), raw")).toBe(false);
    expect(sharesFoodWord("grapes", "Grapes, red or green, raw")).toBe(true);
    expect(sharesFoodWord("strawb", "Strawberries, raw")).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"foods":[]}', { status: 200 })));
    try {
      expect((await resolveNoteFoodLine("that wasn't a question tho", {})).kind).toBe("not_food");
      expect((await resolveNoteFoodLine("100 g grapes", {})).kind).toBe("logged");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("offline fallback for corrections", () => {
  it("owns the mistake instead of a generic pep talk", () => {
    const reply = buildHelpfulFallbackReply("that wasn't a question tho", { foodNames: [], totals: {} as never, targets: null, lowNutrients: [] });
    expect(reply).toMatch(/my mistake/i);
    expect(reply).toMatch(/didn't log anything/);
  });
});
