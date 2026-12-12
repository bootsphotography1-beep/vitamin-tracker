import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import { FOODS, FOOD_MAP } from "../src/data/foods";
import { NUTRIENT_MAP } from "../src/data/nutrients";
import { askMike, type MikeChatContext } from "../src/lib/mikeChat";
import { computeTotals, type DiaryEntryLike } from "../src/lib/nutrition";
import { matchesPreferences } from "../src/lib/recommendations";
import { setTasteRng } from "../src/lib/recipeTaste";
import { formatNumber } from "../src/lib/format";
import { installLegacyRecipeBridge, removeLegacyRecipeBridge } from "./legacyRecipeBridge";

import { afterEach as __logOnlyAfterEach, beforeEach as __logOnlyBeforeEach } from "vitest";
import { setMikeAnswersEnabled as __setMikeAnswers, setMikeRecipesEnabled as __setMikeRecipes } from "../src/lib/mikeFeatures";

// Mike's AI answers and recipe ideas are switched off in the app (logging only,
// owner 2026-12-09). This suite covers that dormant capability, so it turns
// both on for its own tests and back off afterwards.
__logOnlyBeforeEach(() => { __setMikeAnswers(true); __setMikeRecipes(true); });
__logOnlyAfterEach(() => { __setMikeAnswers(false); __setMikeRecipes(false); });


beforeEach(installLegacyRecipeBridge);
afterEach(removeLegacyRecipeBridge);

const oats = FOOD_MAP["usda-173904"]!;
const entries: DiaryEntryLike[] = [{ foodId: oats.id, grams: 100, meal: "breakfast" }];
const context: MikeChatContext = {
  foodNames: [oats.name],
  totals: computeTotals(entries, (id) => FOOD_MAP[id]).totals,
  targets: { energy: 2_000, protein: 100, carbohydrates: 250, totalFat: 67 },
  lowNutrients: ["magnesium", "vitaminD"],
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  setTasteRng(null);
});

describe("Mike conversation", () => {
  it("answers greetings, helps and explains nutrients without searching recipes", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    for (const [prompt, text] of [
      ["Hey Mike", /Hi!/],
      ["What can you help with?", /today’s log/],
      ["Thanks", /welcome/i],
      ["What does magnesium do?", /magnesium/i],
      ["What does fiber do?", /digestion/i],
      ["How do I roast vegetables?", /single layer/i],
      ["What can I use instead of cream?", /tofu|avocado/i],
    ] as const) {
      const result = await askMike({ prompt, context, diet: "vegan", exclusions: ["dairy", "peanuts"] });
      expect(result.reply).toMatch(text);
      expect(result.suggestions).toEqual([]);
      expect(result.searchedOnline).toBe(false);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("uses today's log and actual target values for progress, intake, and amounts left", async () => {
    const ask = (prompt: string, day = context) => askMike({ prompt, context: day, diet: "none", exclusions: [] });
    const progress = await ask("How am I doing today?");
    expect(progress.reply).toContain(oats.name);
    expect(progress.reply).toMatch(/Calories.*Protein.*Carbohydrate.*Fat/is);
    expect(progress.suggestions).toEqual([]);
    expect((await ask("How much protein have I had today?")).reply).toContain(
      `${formatNumber(context.totals.protein.sum!, "g")} g of 100 g`,
    );
    expect((await ask("Calories left?")).reply).toContain(
      `${formatNumber(2_000 - context.totals.energy.sum!, "kcal")} kcal left`,
    );
    expect((await ask("What am I low on?")).reply).toContain(NUTRIENT_MAP.magnesium.label);
    const partial = { ...context, totals: { ...context.totals, energy: { ...context.totals.energy, complete: false } } };
    expect((await ask("Calories left?", partial)).reply).toMatch(/missing calories data/i);
    expect((await ask("How many calories have I logged?", partial)).reply).toContain("(partial)");
    const empty = { ...context, foodNames: [], totals: computeTotals([], () => undefined).totals, lowNutrients: [] };
    expect((await ask("How am I doing today?", empty)).reply).toMatch(/no foods logged/i);
    expect((await ask("Calories left?", empty)).reply).not.toMatch(/\d/);
  });

  it("uses recent turns for a nutrient follow-up and filters verified food sources", async () => {
    const result = await askMike({
      prompt: "What about calcium?",
      context,
      diet: "vegan",
      exclusions: ["dairy", "peanuts", "treeNuts"],
      history: [{ role: "user", text: "What are good sources of magnesium?" }],
    });
    expect(result.suggestions).toEqual([]);
    expect(result.reply).toContain("fit your preferences");
    const foodsMentioned = FOODS.filter((food) => result.reply.includes(food.name));
    expect(foodsMentioned.length).toBeGreaterThan(0);
    expect(foodsMentioned.some((food) => matchesPreferences(food, "vegan", ["dairy", "peanuts", "treeNuts"]))).toBe(true);
    expect(result.reply).not.toMatch(/\b(?:cow'?s milk|cheese|yogurt|peanut|almond)\b/i);
  });

  it("searches recipes only for a cooking request and retains exclusions in a refinement", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true, json: async () => ({ meals: [] }),
    } as Response);
    const result = await askMike({
      prompt: "Make it faster and dairy-free",
      context, diet: "vegan", exclusions: ["peanuts"],
      history: [
        { role: "user", text: "What should I make for dinner with tofu?" },
        { role: "mike", text: "Here are some dinner ideas." },
      ],
    });
    expect(result.searchedOnline).toBe(true);
    expect(result.suggestions.length).toBeGreaterThan(0);
    expect(result.suggestions.every((recipe) => recipe.kind === "curated")).toBe(true);
    expect(result.reply).toMatch(/peanuts.*dairy|dairy.*peanuts/i);
    expect(fetch.mock.calls.some(([input]) => /themealdb.*tofu/.test(String(input)))).toBe(true);
    expect(fetch.mock.calls.every(([input]) => !String(input).includes(encodeURIComponent(oats.name)))).toBe(true);
  });

  it("supplies actual diary context to the native conversational reply without exposing branding", async () => {
    const generateRecipeReply = vi.fn(async (_options: unknown) => ({
      reply: "Try pairing bright flavors with a familiar ingredient.",
      wantsRecipes: false, searchTerms: [], suggestedRecipes: [],
    }));
    vi.stubGlobal("Capacitor", {
      getPlatform: () => "ios",
      Plugins: { MikeFoundationModels: {
        availability: async () => ({ available: true }), generateRecipeReply,
      } },
    });
    const result = await askMike({ prompt: "Can we talk about flavor?", context, diet: "vegan", exclusions: ["peanuts"] });
    expect(result.reply).toContain("bright flavors");
    expect(result.suggestions).toEqual([]);
    expect(generateRecipeReply.mock.calls[0][0]).toMatchObject({
      diet: "vegan", exclusions: ["peanuts"],
      context: {
        foodNames: [oats.name],
        totals: { protein: { sum: context.totals.protein.sum, complete: true } },
        targets: context.targets,
        lowNutrients: context.lowNutrients,
      },
    });
  });

  it("drops unverified nutrition numbers from generated recipe copy and cards", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, json: async () => ({ meals: [] }) } as Response);
    vi.stubGlobal("Capacitor", {
      getPlatform: () => "ios",
      Plugins: { MikeFoundationModels: {
        availability: async () => ({ available: true }),
        generateRecipeReply: async () => ({
          wantsRecipes: true,
          reply: "This tofu bowl has 500 calories and 42 g of protein.",
          searchTerms: ["tofu"],
          suggestedRecipes: [{ title: "500 calorie tofu bowl", prepMinutes: 15,
            ingredients: ["Firm tofu", "Rice"], steps: ["Cook the rice.", "Brown the tofu and serve."] }],
        }),
      } },
    });
    const result = await askMike({ prompt: "What should I cook with tofu?", context, diet: "vegan", exclusions: [] });
    expect(result.reply).not.toMatch(/500|42 g/);
    expect(result.suggestions.some((recipe) => recipe.kind === "ai")).toBe(false);
  });

  it("honors natural-language allergy phrasing in recipes, nutrient Q&A, and later turns", async () => {
    const allergyMeals = [
      {
        idMeal: "50001",
        strMeal: "Creamy Butter Pasta",
        strCategory: "Pasta",
        strMealThumb: "https://example.com/butter-pasta.jpg",
        strInstructions: "Melt butter and stir in heavy cream.",
        strIngredient1: "Butter",
        strMeasure1: "2 tbsp",
        strIngredient2: "Heavy Cream",
        strMeasure2: "1 cup",
      },
      {
        idMeal: "50002",
        strMeal: "Garlic Chickpea Skillet",
        strCategory: "Vegan",
        strMealThumb: "https://example.com/chickpea-skillet.jpg",
        strInstructions: "Saute garlic, spinach, and chickpeas in olive oil.",
        strIngredient1: "Chickpeas",
        strMeasure1: "1 can",
        strIngredient2: "Spinach",
        strMeasure2: "2 cups",
      },
    ];
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const idMatch = url.match(/[?&]i=([^&]+)/);
      if (url.includes("lookup.php") && idMatch) {
        const found = allergyMeals.find((m) => m.idMeal === idMatch[1]);
        return { ok: true, json: async () => ({ meals: found ? [found] : null }) } as Response;
      }
      return { ok: true, json: async () => ({ meals: allergyMeals }) } as Response;
    });

    const mealReply = await askMike({
      prompt: "Give me a quick late-night high-iron meal. I can't eat dairy or peanuts",
      context,
      diet: "none",
      exclusions: [],
    });
    expect(mealReply.reply).toMatch(/dairy.*peanuts|peanuts.*dairy/i);
    expect(mealReply.suggestions.some((s) => s.kind === "online" && s.title === "Garlic Chickpea Skillet")).toBe(true);
    expect(mealReply.suggestions.every((s) => !(s.kind === "online" && /butter|cream/i.test(s.title)))).toBe(true);
    expect(fetch.mock.calls.every(([url]) => !/dairy|peanut/i.test(String(url)))).toBe(true);

    const magReply = await askMike({
      prompt: "What does magnesium do? I can't eat peanuts",
      context,
      diet: "none",
      exclusions: [],
    });
    expect(magReply.reply).not.toMatch(/peanut/i);

    const followUpMag = await askMike({
      prompt: "What are good sources of magnesium?",
      context,
      diet: "none",
      exclusions: [],
      history: [{ role: "user", text: "I am allergic to peanuts and dairy" }],
    });
    expect(followUpMag.reply).not.toMatch(/peanut|milk|cheese|yogurt/i);
  });

  it("reports exact displayed recipe counts and returns fresh quicker options without echoing prompt soup", async () => {
    // applyTaste adds rotation jitter so equal-fit recipes rotate. Inject a
    // constant rng for this exact-count check: it keeps the scored order and
    // leaves the rest of the pipeline untouched. Whether one of three equally
    // good online meals is shown is a separate product question.
    setTasteRng(() => 0.5);
    const meals = [
      { idMeal: "9001", strMeal: "Lemon Lentil Bowl", strCategory: "Vegan", strMealThumb: "https://example.com/lentil.jpg", strInstructions: "Simmer lentils until tender.", strIngredient1: "Lentils", strMeasure1: "1 cup" },
      { idMeal: "9002", strMeal: "Spiced Chickpea Stew", strCategory: "Vegan", strMealThumb: "https://example.com/chickpea.jpg", strInstructions: "Simmer chickpeas with spices.", strIngredient1: "Chickpeas", strMeasure1: "1 can" },
      { idMeal: "9003", strMeal: "Roasted Veggie Quinoa", strCategory: "Vegan", strMealThumb: "https://example.com/quinoa.jpg", strInstructions: "Roast vegetables and toss with quinoa.", strIngredient1: "Quinoa", strMeasure1: "1 cup" },
    ];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const idMatch = url.match(/[?&]i=([^&]+)/);
      if (url.includes("lookup.php") && idMatch) {
        const found = meals.find((m) => m.idMeal === idMatch[1]);
        return { ok: true, json: async () => ({ meals: found ? [found] : null }) } as Response;
      }
      return { ok: true, json: async () => ({ meals }) } as Response;
    });

    const first = await askMike({
      prompt: "Give me a high-iron dinner without dairy or peanuts",
      context,
      diet: "vegan",
      exclusions: ["dairy", "peanuts"],
    });
    const onlineCount = first.suggestions.filter((s) => s.kind === "online").length;
    const curatedCount = first.suggestions.filter((s) => s.kind === "curated").length;
    expect(onlineCount).toBe(2);
    expect(curatedCount).toBe(2);
    expect(first.reply).toContain(`${onlineCount} fresh online recipes plus ${curatedCount} USDA-verified meals`);

    const shownIds = first.suggestions.map((s) => (s.kind === "curated" ? s.evaluated.recipe.id : s.id));
    const faster = await askMike({
      prompt: "make it faster",
      context,
      diet: "vegan",
      exclusions: ["dairy", "peanuts"],
      previousRecipeIds: shownIds,
      history: [
        { role: "user", text: "Give me a high-iron dinner without dairy or peanuts" },
        { role: "mike", text: first.reply },
      ],
    });
    expect(faster.suggestions.length).toBeGreaterThan(0);
    const fasterIds = faster.suggestions.map((s) => (s.kind === "curated" ? s.evaluated.recipe.id : s.id));
    expect(fasterIds.every((id) => !shownIds.includes(id))).toBe(true);
    expect(faster.reply).toContain("Showing quicker options.");
    expect(faster.reply).not.toContain(". make it faster");
  });

  it("does not silently swap unrelated Miscellaneous dishes when explicit ingredient matches are filtered out", async () => {
    const applePie = {
      idMeal: "77001",
      strMeal: "Classic Apple Pie",
      strCategory: "Dessert",
      strMealThumb: "https://example.com/apple-pie.jpg",
      strInstructions: "Bake sliced apples in a butter pastry crust.",
      strIngredient1: "Apples",
      strMeasure1: "4",
      strIngredient2: "Butter",
      strMeasure2: "100 g",
    };
    const achioteOil = {
      idMeal: "77002",
      strMeal: "Achiote Oil",
      strCategory: "Miscellaneous",
      strMealThumb: "https://example.com/achiote.jpg",
      strInstructions: "Warm annatto seeds in oil.",
      strIngredient1: "Olive Oil",
      strMeasure1: "1 cup",
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("search.php?s=apple")) {
        return { ok: true, json: async () => ({ meals: [applePie] }) } as Response;
      }
      if (url.includes("filter.php?c=Miscellaneous")) {
        return { ok: true, json: async () => ({ meals: [achioteOil] }) } as Response;
      }
      if (url.includes("lookup.php?i=77002")) {
        return { ok: true, json: async () => ({ meals: [achioteOil] }) } as Response;
      }
      return { ok: true, json: async () => ({ meals: null }) } as Response;
    });

    const result = await askMike({
      prompt: "Give me an apple snack without dairy or peanuts",
      context,
      diet: "none",
      exclusions: ["dairy", "peanuts"],
    });
    expect(fetchSpy.mock.calls.some(([url]) => String(url).includes("filter.php?c=Miscellaneous"))).toBe(false);
    expect(result.suggestions.some((s) => s.kind === "online" && /achiote|apple pie/i.test(s.title))).toBe(false);
  });

  it("routes a natural meal request with macro budgets to meals, never to a nutrient textbook", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true, json: async () => ({ meals: [] }),
    } as Response);

    const result = await askMike({
      prompt: "Looking for a good dinner that is high protein and under 100 carbs",
      context,
      diet: "none",
      exclusions: [],
    });

    // It is a MEAL request: real dinner suggestions come back.
    expect(result.searchedOnline).toBe(true);
    expect(result.suggestions.length).toBeGreaterThanOrEqual(2);
    expect(result.suggestions.length).toBeLessThanOrEqual(4);
    expect(result.suggestions.every((suggestion) => suggestion.kind === "curated")).toBe(true);

    const curated = result.suggestions.filter(
      (suggestion): suggestion is Extract<typeof suggestion, { kind: "curated" }> => suggestion.kind === "curated",
    );
    // Every dinner is high protein AND strictly under 100 g of carbohydrates.
    expect(curated.every((suggestion) => suggestion.evaluated.recipe.meal === "dinner")).toBe(true);
    expect(curated.every((suggestion) => suggestion.evaluated.protein >= 20)).toBe(true);
    expect(curated.every((suggestion) => suggestion.evaluated.carbohydrates < 100)).toBe(true);

    // The reply is a warm, meal-first answer — not a protein definition.
    expect(result.reply).not.toMatch(/amino acid/i);
    expect(result.reply).not.toMatch(/build and repair tissue/i);
    expect(result.reply).toMatch(new RegExp(curated[0]!.evaluated.recipe.title, "i"));

    // No macro vocabulary ever becomes an ingredient search term.
    const searched = fetch.mock.calls.map(([input]) => String(input));
    expect(searched.some((url) => /carbs/i.test(url))).toBe(false);
    expect(searched.some((url) => /[?&]q=100\b/.test(url) || /[?&]s=100\b/.test(url))).toBe(false);
  });

  it("keeps every macro budget in any word order out of the ingredient search", async () => {
    const pasta = {
      id: 91,
      name: "Creamy Garlic Pasta",
      image: "https://cdn.dummyjson.com/recipe-images/91.webp",
      mealType: ["Dinner"],
      ingredients: ["Spaghetti", "Garlic", "Olive Oil"],
      instructions: ["Boil the spaghetti until al dente.", "Toss with garlic and olive oil."],
      prepTimeMinutes: 10,
      cookTimeMinutes: 15,
      caloriesPerServing: 520,
    };
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.hostname === "dummyjson.com") return Response.json({ recipes: [pasta], total: 1 });
      return Response.json({ meals: [] });
    });
    for (const prompt of [
      "Looking for a good dinner that is high protein and under 100 carbs",
      "something low carb with chicken",
      "need a filling post-workout meal",
      "craving pasta under 600 cals",
      "high protein under 50g carbs",
      "something with more iron",
    ]) {
      fetch.mockClear();
      const result = await askMike({ prompt, context, diet: "none", exclusions: [] });
      expect(result.searchedOnline, prompt).toBe(true);
      expect(result.suggestions.length, prompt).toBeGreaterThan(0);
      const searched = fetch.mock.calls.map(([input]) => String(input));
      for (const token of ["carbs", "carb", "fat", "macros", "100", "50", "600"]) {
        expect(
          searched.some((url) => new RegExp(`[?&](?:s|q)=${token}\\b`).test(url)),
          `${prompt} searched ${token}`,
        ).toBe(false);
      }
    }
  });

  it("answers an explicit nutrient question with the role, real sources and a meal offer", async () => {
    const result = await askMike({ prompt: "what is protein?", context, diet: "none", exclusions: [] });
    expect(result.suggestions).toEqual([]);
    expect(result.searchedOnline).toBe(false);
    expect(result.reply).toMatch(/amino acid/i);
    expect(result.reply).toMatch(/fit your preferences/i);
    expect(result.reply).toMatch(/want me to pull up a few meals/i);
  });

  it("keeps an on-device reply that only uses ordinary numbers instead of discarding it", async () => {
    const generateRecipeReply = vi.fn(async (_options: unknown) => ({
      reply: "Here are 2 ideas — each takes about 15 minutes.",
      wantsRecipes: false, searchTerms: [], suggestedRecipes: [],
    }));
    vi.stubGlobal("Capacitor", {
      getPlatform: () => "ios",
      Plugins: { MikeFoundationModels: {
        availability: async () => ({ available: true }), generateRecipeReply,
      } },
    });
    const result = await askMike({ prompt: "Do you enjoy cooking?", context, diet: "vegan", exclusions: ["peanuts"] });
    expect(result.reply).toContain("15 minutes");
    expect(result.reply).toContain("2 ideas");
    expect(result.usedAppleIntelligence).toBe(true);
    expect(result.suggestions).toEqual([]);
  });

  it("still discards an on-device reply that invents nutrition numbers", async () => {
    const generateRecipeReply = vi.fn(async (_options: unknown) => ({
      reply: "This bowl has 42 g of protein and 500 calories.",
      wantsRecipes: false, searchTerms: [], suggestedRecipes: [],
    }));
    vi.stubGlobal("Capacitor", {
      getPlatform: () => "ios",
      Plugins: { MikeFoundationModels: {
        availability: async () => ({ available: true }), generateRecipeReply,
      } },
    });
    const result = await askMike({ prompt: "Do you enjoy cooking?", context, diet: "vegan", exclusions: ["peanuts"] });
    expect(result.reply).not.toMatch(/42 g|500/);
  });

  /* ── R5 Slice A · terse follow-ups use the turn that came before ────────── */

  it("explains the meals it just showed when the person sends a terse follow-up", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true, json: async () => ({ meals: [] }),
    } as Response);
    const first = await askMike({
      prompt: "Breakfast high protein and fast", context, diet: "none", exclusions: [],
    });
    expect(first.suggestions.length).toBeGreaterThan(0);
    const shownTitle = first.suggestions[0]!.kind === "curated"
      ? first.suggestions[0]!.evaluated.recipe.title
      : first.suggestions[0]!.title;

    const followUp = await askMike({
      prompt: "?",
      context,
      diet: "none",
      exclusions: [],
      previousSuggestions: first.suggestions,
      history: [
        { role: "user", text: "Breakfast high protein and fast" },
        { role: "mike", text: first.reply },
      ],
    });
    // The real picks, their real numbers and their real timing.
    expect(followUp.suggestions).toEqual([]);
    expect(followUp.reply).toContain(shownTitle);
    expect(followUp.reply).toMatch(/kcal/);
    expect(followUp.reply).toMatch(/g protein/);
    // And a way to refine them.
    expect(followUp.reply).toMatch(/quicker|higher in protein|calorie cap/i);
  });

  it("sends a terse follow-up, context and the shown verified cards to the configured coach", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ results: [], meals: [], recipes: [] }));
    const first = await askMike({ prompt: "Breakfast high protein and fast", context, diet: "none", exclusions: [] });
    const shown = first.suggestions.find((item) => item.kind === "curated")!;
    const title = shown.evaluated.recipe.title;
    const history = [{ role: "user", text: "Breakfast high protein and fast" }, { role: "mike", text: first.reply }] as const;

    vi.stubEnv("VITE_RECIPE_AI_URL", "https://example.com/recipe-coach");
    const proxy = vi.mocked(fetch).mockImplementation(async (_url, init) => {
      const sent = JSON.parse(String(init?.body));
      expect(sent).toMatchObject({ prompt: "?", history, context: { foodNames: context.foodNames } });
      expect(sent.candidateRecipes).toContainEqual(expect.objectContaining({ title, proteinGrams: shown.evaluated.protein }));
      return Response.json({ reply: `I picked ${title} for your morning.`, wantsRecipes: false });
    });
    proxy.mockClear();
    const followUp = await askMike({ prompt: "?", context, diet: "none", exclusions: [], history, previousSuggestions: first.suggestions });
    expect(proxy).toHaveBeenCalledTimes(1);
    expect(followUp.usedCloudAi).toBe(true);
    expect(followUp.reply).toContain(title);
    expect(followUp.suggestions).toEqual([]);
  });

  it("retries the previous meal request when the last turn found nothing", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true, json: async () => ({ meals: [] }),
    } as Response);
    const followUp = await askMike({
      prompt: "try again",
      context,
      diet: "none",
      exclusions: [],
      previousSuggestions: [],
      history: [{ role: "user", text: "Breakfast high protein and fast" }],
    });
    expect(followUp.searchedOnline).toBe(true);
    expect(followUp.suggestions.length).toBeGreaterThan(0);
  });

  it("uses the history alone for a terse follow-up when no cards are wired", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true, json: async () => ({ meals: [] }),
    } as Response);
    const followUp = await askMike({
      prompt: "??",
      context,
      diet: "none",
      exclusions: [],
      history: [{ role: "user", text: "Breakfast high protein and fast" }],
    });
    expect(followUp.searchedOnline).toBe(true);
    expect(followUp.suggestions.length).toBeGreaterThan(0);
  });

  it("keeps a terse follow-up about the diary on the diary path", async () => {
    const followUp = await askMike({
      prompt: "why?",
      context,
      diet: "none",
      exclusions: [],
      history: [{ role: "user", text: "How am I doing today?" }],
    });
    expect(followUp.suggestions).toEqual([]);
    expect(followUp.reply).toMatch(/Calories[\s\S]*Protein/);
  });

  it("explains the active constraints when a terse follow-up still finds nothing", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true, json: async () => ({ meals: [] }),
    } as Response);
    const followUp = await askMike({
      prompt: "huh?",
      context,
      diet: "vegan",
      exclusions: ["dairy"],
      previousSuggestions: [],
      history: [{ role: "user", text: "Breakfast high protein and fast under 40 cals" }],
    });
    expect(followUp.suggestions).toEqual([]);
    expect(followUp.reply).toMatch(/vegan[\s\S]*dairy-free/i);
    expect(followUp.reply).toMatch(/still in force/i);
  });

  it("routes general open-ended coaching questions to the cloud coach even after earlier recipe cards", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ results: [], meals: [], recipes: [] }));
    const first = await askMike({ prompt: "Breakfast high protein and fast", context, diet: "none", exclusions: [] });
    expect(first.suggestions.length).toBeGreaterThan(0);

    vi.stubEnv("VITE_RECIPE_AI_URL", "https://example.com/recipe-coach");
    const proxy = vi.mocked(fetch).mockImplementation(async () =>
      Response.json({
        reply: "Consistency comes from repeating two simple staples you actually enjoy each weekday.",
        wantsRecipes: false,
      }),
    );
    proxy.mockClear();
    const coaching = await askMike({
      prompt: "How do I stay consistent with healthy habits during a busy workweek?",
      context,
      diet: "none",
      exclusions: [],
      previousSuggestions: first.suggestions,
      history: [{ role: "user", text: "Breakfast high protein and fast" }],
    });
    expect(proxy).toHaveBeenCalledTimes(1);
    expect(coaching.usedCloudAi).toBe(true);
    expect(coaching.reply).toContain("repeating two simple staples");
    expect(coaching.suggestions).toEqual([]);
  });

  /* ── Food mode switching (model-mode semantics) ─────────────────────────── */

  it("obeys a switched food mode instead of repeating the previous meal slot or recipes", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ results: [], meals: [], recipes: [] }));

    // Turn 1: Breakfast mode
    const breakfastTurn = await askMike({
      prompt: "Suggest something to eat",
      context,
      diet: "none",
      exclusions: [],
      lookingFor: "breakfast",
    });
    expect(breakfastTurn.suggestions.length).toBeGreaterThan(0);
    expect(
      breakfastTurn.suggestions.every((s) => s.kind === "curated" && s.evaluated.recipe.meal === "breakfast"),
    ).toBe(true);
    const breakfastIds = breakfastTurn.suggestions.map((s) => (s.kind === "curated" ? s.evaluated.recipe.id : s.id));

    // Turn 2: Switch mode Breakfast -> Dinner and send the EXACT same prompt, "another", "try again", and "?"
    const history = [
      { role: "user" as const, text: "Suggest a quick breakfast around 500 calories", lookingFor: "breakfast" },
      { role: "mike" as const, text: breakfastTurn.reply, lookingFor: "breakfast" },
    ];
    for (const followPrompt of ["Suggest something to eat", "another", "try again", "?", "what about now?"]) {
      const dinnerTurn = await askMike({
        prompt: followPrompt,
        context,
        diet: "none",
        exclusions: [],
        lookingFor: "dinner",
        previousLookingFor: "breakfast",
        modeSwitched: true,
        previousRecipeIds: breakfastIds,
        previousSuggestions: breakfastTurn.suggestions,
        history,
      });
      expect(dinnerTurn.suggestions.length, followPrompt).toBeGreaterThan(0);
      expect(
        dinnerTurn.suggestions.every((s) => s.kind === "curated" && s.evaluated.recipe.meal === "dinner"),
        `${followPrompt} returned non-dinner cards`,
      ).toBe(true);
      const dinnerIds = dinnerTurn.suggestions.map((s) => (s.kind === "curated" ? s.evaluated.recipe.id : s.id));
      expect(dinnerIds.every((id) => !breakfastIds.includes(id)), followPrompt).toBe(true);
    }
  });

  it("avoids repeating the same dishes when switching from Anything to High protein, Quick & easy, and Vitamin boost", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ results: [], meals: [], recipes: [] }));

    const first = await askMike({
      prompt: "Give me a meal idea",
      context,
      diet: "none",
      exclusions: [],
      lookingFor: "anything",
      // Mode variety across every slot; the time-of-day slot is covered elsewhere.
      timeAware: false,
    });
    expect(first.suggestions.length).toBeGreaterThan(0);
    const firstIds = first.suggestions.map((s) => (s.kind === "curated" ? s.evaluated.recipe.id : s.id));

    const highProtein = await askMike({
      prompt: "Give me a meal idea",
      context,
      diet: "none",
      exclusions: [],
      lookingFor: "high protein",
      // Mode variety across every slot; the time-of-day slot is covered elsewhere.
      timeAware: false,
      previousLookingFor: "anything",
      modeSwitched: true,
      previousRecipeIds: firstIds,
      history: [
        { role: "user", text: "Give me a meal idea", lookingFor: "anything" },
        { role: "mike", text: first.reply, lookingFor: "anything" },
      ],
    });
    expect(highProtein.suggestions.length).toBeGreaterThan(0);
    const hpIds = highProtein.suggestions.map((s) => (s.kind === "curated" ? s.evaluated.recipe.id : s.id));
    expect(hpIds.every((id) => !firstIds.includes(id))).toBe(true);
    expect(highProtein.suggestions.every((s) => s.kind === "curated" && s.evaluated.protein >= 15)).toBe(true);

    const quick = await askMike({
      prompt: "Give me a meal idea",
      context,
      diet: "none",
      exclusions: [],
      lookingFor: "quick & easy",
      // Mode variety across every slot; the time-of-day slot is covered elsewhere.
      timeAware: false,
      previousLookingFor: "high protein",
      modeSwitched: true,
      previousRecipeIds: [...firstIds, ...hpIds],
      history: [
        { role: "user", text: "Give me a meal idea", lookingFor: "high protein" },
        { role: "mike", text: highProtein.reply, lookingFor: "high protein" },
      ],
    });
    expect(quick.suggestions.length).toBeGreaterThan(0);
    const quickIds = quick.suggestions.map((s) => (s.kind === "curated" ? s.evaluated.recipe.id : s.id));
    expect(quickIds.every((id) => !firstIds.includes(id) && !hpIds.includes(id))).toBe(true);
    expect(quick.suggestions.every((s) => s.kind === "curated" && s.evaluated.recipe.prepMinutes <= 15)).toBe(true);

    const vitamin = await askMike({
      prompt: "Give me a meal idea",
      context,
      diet: "none",
      exclusions: [],
      lookingFor: "vitamin boost",
      // Mode variety across every slot; the time-of-day slot is covered elsewhere.
      timeAware: false,
      previousLookingFor: "quick & easy",
      modeSwitched: true,
      previousRecipeIds: [...firstIds, ...hpIds, ...quickIds],
      history: [
        { role: "user", text: "Give me a meal idea", lookingFor: "quick & easy" },
        { role: "mike", text: quick.reply, lookingFor: "quick & easy" },
      ],
    });
    expect(vitamin.suggestions.length).toBeGreaterThan(0);
    const vitIds = vitamin.suggestions.map((s) => (s.kind === "curated" ? s.evaluated.recipe.id : s.id));
    expect(vitIds.every((id) => !firstIds.includes(id) && !hpIds.includes(id) && !quickIds.includes(id))).toBe(true);
    expect(vitamin.thoughts?.some((t) => /vitamin-rich/i.test(t))).toBe(true);
  });

  it("sends active food mode, modeSwitched, mode-scoped history, and fresh candidates to cloud and Apple Intelligence", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ results: [], meals: [], recipes: [] }));
    const breakfastTurn = await askMike({
      prompt: "Suggest a quick breakfast",
      context,
      diet: "none",
      exclusions: [],
      lookingFor: "breakfast",
    });
    const breakfastIds = breakfastTurn.suggestions.map((s) => (s.kind === "curated" ? s.evaluated.recipe.id : s.id));
    const history = [
      { role: "user" as const, text: "Suggest a quick breakfast", lookingFor: "breakfast" },
      { role: "mike" as const, text: breakfastTurn.reply, lookingFor: "breakfast" },
    ];

    // 1. Apple Intelligence receives the switched mode, empty pre-switch history, and Dinner-only candidates
    const generateRecipeReply = vi.fn(async () => ({
      reply: "Here are dinner ideas that match your preferences.",
      wantsRecipes: true,
      searchTerms: [],
      mealSlot: "dinner",
    }));
    vi.stubGlobal("Capacitor", {
      getPlatform: () => "ios",
      isNativePlatform: () => true,
      Plugins: {
        MikeFoundationModels: {
          availability: async () => ({ available: true }),
          generateRecipeReply,
        },
        CapacitorHttp: {
          request: async () => ({ status: 200, data: { results: [], meals: [], recipes: [] } }),
        },
      },
    });
    await askMike({
      prompt: "Suggest something",
      context,
      diet: "none",
      exclusions: [],
      lookingFor: "dinner",
      previousLookingFor: "breakfast",
      modeSwitched: true,
      previousRecipeIds: breakfastIds,
      previousSuggestions: breakfastTurn.suggestions,
      history,
    });
    expect(generateRecipeReply).toHaveBeenCalledTimes(1);
    const appleCall = generateRecipeReply.mock.calls[0][0] as Record<string, unknown>;
    expect(appleCall).toMatchObject({
      lookingFor: "dinner",
      previousLookingFor: "breakfast",
      modeSwitched: true,
      history: [],
    });
    const appleCandidates = (appleCall.candidateRecipes as Array<{ id: string }>) ?? [];
    expect(appleCandidates.length).toBeGreaterThan(0);
    expect(appleCandidates.every((c) => !breakfastIds.includes(c.id))).toBe(true);

    // 2. Cloud coach receives lookingFor, previousLookingFor, modeSwitched, empty pre-switch history, and Dinner candidates
    vi.unstubAllGlobals();
    vi.stubEnv("VITE_RECIPE_AI_URL", "https://example.com/recipe-coach");
    const cloudBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname === "example.com") {
        cloudBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return Response.json({ reply: "Fresh dinner ideas ready for you.", wantsRecipes: false });
      }
      return Response.json({ results: [], meals: [], recipes: [] });
    });
    const cloudTurn = await askMike({
      prompt: "Suggest something",
      context,
      diet: "none",
      exclusions: [],
      lookingFor: "dinner",
      previousLookingFor: "breakfast",
      modeSwitched: true,
      previousRecipeIds: breakfastIds,
      previousSuggestions: breakfastTurn.suggestions,
      history,
    });
    expect(cloudTurn.usedCloudAi).toBe(true);
    expect(cloudBodies).toHaveLength(1);
    expect(cloudBodies[0]).toMatchObject({
      lookingFor: "dinner",
      previousLookingFor: "breakfast",
      modeSwitched: true,
      history: [],
    });
    const cloudCandidates = (cloudBodies[0]!.candidateRecipes as Array<{ id: string }>) ?? [];
    expect(cloudCandidates.length).toBeGreaterThan(0);
    expect(cloudCandidates.every((c) => !breakfastIds.includes(c.id))).toBe(true);
  });

  it("routes short food cues under a selected food mode while keeping diary and allergy rules intact", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ results: [], meals: [], recipes: [] }));
    const chickenDinner = await askMike({
      prompt: "chicken",
      context,
      diet: "none",
      exclusions: [],
      lookingFor: "dinner",
      history: [{ role: "user", text: "I am allergic to dairy", lookingFor: "breakfast" }],
      previousLookingFor: "breakfast",
      modeSwitched: true,
    });
    expect(chickenDinner.suggestions.length).toBeGreaterThan(0);
    expect(
      chickenDinner.suggestions.every((s) => s.kind === "curated" && s.evaluated.recipe.meal === "dinner"),
    ).toBe(true);
    expect(chickenDinner.reply).toMatch(/dairy/i);

    const diary = await askMike({
      prompt: "How am I doing today?",
      context,
      diet: "none",
      exclusions: [],
      lookingFor: "dinner",
    });
    expect(diary.suggestions).toEqual([]);
    expect(diary.reply).toContain(oats.name);
  });
});

describe("Mike conversation: duplicate live results", () => {
  it("never lets a repeated live recipe take a second online slot, whatever order the taste shuffle gives", async () => {
    // Every search term returns the same three recipes, so each id arrives twice. The shuffle puts a duplicate first in
    // about one run in five; with the duplicates dropped the answer is always two distinct online recipes.
    const meals = [
      { idMeal: "9101", strMeal: "Lemon Lentil Bowl", strCategory: "Vegan", strMealThumb: "https://example.com/a.jpg", strInstructions: "Simmer lentils until tender.", strIngredient1: "Lentils", strMeasure1: "1 cup" },
      { idMeal: "9102", strMeal: "Spiced Chickpea Stew", strCategory: "Vegan", strMealThumb: "https://example.com/b.jpg", strInstructions: "Simmer chickpeas with spices.", strIngredient1: "Chickpeas", strMeasure1: "1 can" },
      { idMeal: "9103", strMeal: "Roasted Veggie Quinoa", strCategory: "Vegan", strMealThumb: "https://example.com/c.jpg", strInstructions: "Roast vegetables and toss with quinoa.", strIngredient1: "Quinoa", strMeasure1: "1 cup" },
    ];
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => ({ ok: true, json: async () => ({ meals }) }) as Response);
    for (let run = 0; run < 25; run++) {
      localStorage.clear();
      const reply = await askMike({ prompt: "Give me a high-iron dinner without dairy or peanuts", context, diet: "vegan", exclusions: ["dairy", "peanuts"] });
      expect(reply.suggestions.filter((s) => s.kind === "online").length, `run ${run}`).toBe(2);
    }
  });
});
