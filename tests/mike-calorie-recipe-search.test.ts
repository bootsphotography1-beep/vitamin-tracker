import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askMike, isMikeRecipeRequest } from "../src/lib/mikeChat";
import {
  askMikeForRecipes,
  clearMyPlateCache,
  parseRecipeIntent,
  type DiscoveredOnlineRecipe,
} from "../src/lib/mikeRecipeAssistant";
import { computeTotals } from "../src/lib/nutrition";
import { clearStoredSession, writeStoredSession } from "../src/lib/supabaseAuth";

const breakfastPrompt = "quick and easy breakfast while around 500 cals and high protein";
const context = { foodNames: [], totals: computeTotals([], () => undefined).totals, targets: null, lowNutrients: [] };

function dummyRecipe(id: number, name: string, changes: Record<string, unknown> = {}) {
  return {
    id, name,
    image: `https://cdn.dummyjson.com/recipe-images/${id}.webp`,
    mealType: ["Breakfast"],
    ingredients: ["Eggs", "Spinach", "Olive oil", "Salt"],
    instructions: ["Cook the spinach and eggs in olive oil, then season with salt."],
    prepTimeMinutes: 5,
    cookTimeMinutes: 10,
    caloriesPerServing: 495,
    ...changes,
  };
}

function mealDbRecipe(idMeal: string, strMeal: string, changes: Record<string, unknown> = {}) {
  return {
    idMeal, strMeal,
    strMealThumb: `https://www.themealdb.com/images/media/meals/${idMeal}.jpg`,
    strCategory: "Breakfast",
    strIngredient1: "Eggs",
    strIngredient2: "Tomato",
    strIngredient3: "Olive oil",
    strInstructions: "Cook the tomatoes and eggs in olive oil, then serve immediately.",
    ...changes,
  };
}

/** One row of the USDA MyPlate Kitchen list response. */
function myPlateListItem(slug: string, name: string, changes: Record<string, unknown> = {}) {
  return {
    slug,
    name,
    description: `${name} with oats and blueberries.`,
    category: "Breakfast",
    food_groups: ["protein-foods", "grains"],
    calories: 320,
    ingredient_count: 4,
    image_url: `https://recipe-images.myplate.food/recipe-images/${slug}.jpg`,
    recipe_url: `https://myplate.food/recipes/${slug}`,
    api_url: `https://myplate.food/api/v1/recipes/${slug}`,
    ...changes,
  };
}

/** One USDA MyPlate Kitchen detail response. */
function myPlateDetail(slug: string, name: string, changes: Record<string, unknown> = {}) {
  return {
    slug,
    name,
    description: `${name} with oats and blueberries.`,
    category: "Breakfast",
    serving_size: "1 bowl (240 g)",
    yield: "4 servings",
    ingredients: [
      { text: "1/2 cup rolled oats", note: null },
      { text: "1 cup low-fat milk", note: "1% low-fat" },
    ],
    directions: "Combine the oats and milk in a jar. Refrigerate overnight. Top with blueberries and serve cold.",
    nutrition: [
      { name: "Total Calories", key: "total_calories", amount: 320.4, unit: null, group: null },
      { name: "Total Fat", key: "total_fat", amount: 6.1, unit: "g", group: null },
      { name: "Cholesterol", key: "cholesterol", amount: 36.28, unit: "mg", group: null },
      { name: "Carbohydrates", key: "carbohydrates", amount: 44, unit: "g", group: null },
      { name: "Dietary Fiber", key: "dietary_fiber", amount: 7.4, unit: "g", group: null },
      { name: "Protein", key: "protein", amount: 18.2, unit: "g", group: null },
      { name: "Calcium", key: "calcium", amount: 210, unit: "mg", group: "Minerals" },
      { name: "Iron", key: "iron", amount: 1.2, unit: "mg", group: "Minerals" },
      // Published in milligrams while selenium is carried in micrograms: this
      // row must be dropped, never converted.
      { name: "Selenium", key: "selenium", amount: 6, unit: "mg", group: "Minerals" },
    ],
    image_url: `https://recipe-images.myplate.food/recipe-images/${slug}.jpg`,
    recipe_url: `https://myplate.food/recipes/${slug}`,
    ...changes,
  };
}

interface MyPlateFixture {
  list?: unknown[];
  details?: Record<string, unknown>;
}

function mockSources(
  dummy: unknown[],
  meals: ReturnType<typeof mealDbRecipe>[],
  myplate: MyPlateFixture = {},
) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (request) => {
    const url = new URL(String(request));
    if (url.hostname === "dummyjson.com") {
      return Response.json({ recipes: dummy, total: dummy.length });
    }
    if (url.hostname === "www.themealdb.com") {
      const id = url.searchParams.get("i");
      return Response.json({ meals: id ? meals.filter((meal) => meal.idMeal === id) : meals });
    }
    if (url.hostname === "myplate.food") {
      if (url.pathname.endsWith("/recipes")) {
        const list = myplate.list ?? [];
        return Response.json({ results: list, count: list.length, total: list.length });
      }
      const slug = url.pathname.split("/").filter(Boolean).pop() ?? "";
      const detail = myplate.details?.[slug];
      if (!detail) return Response.json({ error: "not found" }, { status: 404 });
      return Response.json(detail);
    }
    throw new Error(`Unexpected request to ${url.hostname}`);
  });
}

beforeEach(() => {
  clearMyPlateCache();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Mike calorie-aware recipe search", () => {
  it("keeps meal and nutrition intent out of ingredient terms", () => {
    expect(parseRecipeIntent(breakfastPrompt)).toMatchObject({
      mealSlot: "breakfast", quickOnly: true, highProtein: true, targetCalories: 500,
      keywords: [], searchTerms: [],
    });
    expect(parseRecipeIntent("something that is quick and easy breakfast while around 500 cals and high protein").keywords).toEqual([]);
    expect(parseRecipeIntent("oat breakfast with 30g protein and about 500 kcal")).toMatchObject({
      targetCalories: 500, minProteinGrams: 30, keywords: ["oat"], searchTerms: ["oat"],
    });
    expect(parseRecipeIntent("~500 calories and 40 g of protein at breakfast")).toMatchObject({
      targetCalories: 500, minProteinGrams: 40, keywords: [],
    });
    expect(parseRecipeIntent("lunch under 400 kcal")).toMatchObject({ maxCalories: 400, keywords: [] });
    expect(parseRecipeIntent("lunch less than 600 kcal")).toMatchObject({ maxCalories: 600 });
    expect(parseRecipeIntent("dinner over 600 calories")).toMatchObject({ minCalories: 600, keywords: [] });
    expect(parseRecipeIntent("dinner at least 500 kcal")).toMatchObject({ minCalories: 500 });
  });

  it.each([
    `something that is ${breakfastPrompt}`,
    "quick 500 cal breakfast",
    "high protein meal around 600 calories",
    "under 450 cal lunch",
    "apple snack",
  ])("routes %s to meal search", (prompt) => {
    expect(isMikeRecipeRequest(prompt)).toBe(true);
  });

  it("queries both live catalogs and combines measured breakfast options with USDA meals", async () => {
    const fetch = mockSources([
      dummyRecipe(6, "Broccoli Egg Breakfast", { caloriesPerServing: 355 }),
      dummyRecipe(7, "Eggs and Griddled Potatoes", { caloriesPerServing: 365 }),
      dummyRecipe(8, "Breakfast Oats and Yogurt", { caloriesPerServing: 385 }),
      dummyRecipe(2, "Spinach Dinner Frittata", { mealType: ["Dinner"] }),
      dummyRecipe(1, "Chive and Spinach Scramble", { mealType: ["Lunch", "Breakfast"] }),
    ], [mealDbRecipe("101", "Tomato Breakfast Scramble")]);
    const reply = await askMikeForRecipes({ prompt: breakfastPrompt, diet: "none", exclusions: [] });
    const urls = fetch.mock.calls.map(([url]) => new URL(String(url)));
    expect(urls.some((url) => url.hostname === "dummyjson.com" && url.pathname === "/recipes/meal-type/Breakfast" && url.searchParams.get("limit") === "12")).toBe(true);
    expect(urls.some((url) => url.pathname.endsWith("/filter.php") && url.searchParams.get("c") === "Breakfast")).toBe(true);
    expect(urls.some((url) => url.pathname.endsWith("/filter.php") && url.searchParams.get("i") === "egg")).toBe(true);
    const searchTerms = urls.flatMap((url) => [url.searchParams.get("s"), url.searchParams.get("q")]).filter(Boolean);
    expect(searchTerms).not.toContainEqual(expect.stringMatching(/^(while|around|500|cals)$/));
    expect(reply.suggestions.length).toBeGreaterThanOrEqual(2);
    expect(reply.suggestions.every((suggestion) => suggestion.kind === "curated" && suggestion.evaluated.protein >= 15)).toBe(true);
    const mixed = await askMikeForRecipes({ prompt: "quick and easy breakfast around 500 cals", diet: "none", exclusions: [] });
    expect(mixed.suggestions).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "online", sourceName: "DummyJSON", estimatedCalories: 495, prepMinutes: 15 }),
      expect.objectContaining({ kind: "curated", evaluated: expect.objectContaining({ recipe: expect.objectContaining({ meal: "breakfast" }) }) }),
    ]));
    expect(mixed.suggestions[0]).toMatchObject({ kind: "online", title: "Chive and Spinach Scramble" });
    expect(mixed.suggestions.some((suggestion) => suggestion.kind === "online" && suggestion.title === "Spinach Dinner Frittata")).toBe(false);
    expect(reply.thoughts?.some((thought) => /searching online recipes.*breakfast.*500 kcal/i.test(thought))).toBe(true);
  });

  it("screens ingredients and steps from both catalogs before returning them", async () => {
    mockSources([
      dummyRecipe(2, "Spinach Breakfast Muffin", { instructions: ["Stir in butter right before serving."] }),
      dummyRecipe(3, "Unreadable Egg Breakfast", { ingredients: "eggs and butter" }),
      dummyRecipe(4, "Breakfast Vegetable Scramble", {
        instructions: [...Array(6).fill("Warm the vegetables in the pan."), "Add milk."],
      }),
      dummyRecipe(1, "Chive and Spinach Scramble"),
    ], [
      mealDbRecipe("102", "Breakfast Omelette", { strInstructions: "Fry the eggs in a generous amount of butter." }),
      mealDbRecipe("103", "Unspecified Breakfast", { strIngredient1: "", strIngredient2: "", strIngredient3: "" }),
      mealDbRecipe("104", "Breakfast Egg and Onion", { strInstructions: "Cook the vegetables until tender.\nAdd milk." }),
      mealDbRecipe("101", "Tomato Breakfast Scramble"),
    ]);
    const reply = await askMikeForRecipes({ prompt: "breakfast ideas", diet: "none", exclusions: ["dairy"] });
    const online = reply.suggestions.filter((suggestion) => suggestion.kind === "online");
    expect(online.map((recipe) => recipe.title).sort()).toEqual([
      "Chive and Spinach Scramble", "Tomato Breakfast Scramble",
    ]);
  });

  it("keeps numeric bounds and does not substitute an unrelated snack", async () => {
    mockSources([
      dummyRecipe(1, "Chicken Rice Lunch", { mealType: ["Lunch"], caloriesPerServing: 425 }),
      dummyRecipe(2, "Chicken Pasta Lunch", { mealType: ["Lunch"], caloriesPerServing: 695 }),
      dummyRecipe(5, "Chicken and Greens Lunch", { mealType: ["Lunch"], caloriesPerServing: 450 }),
      dummyRecipe(3, "Apple Peanut Snack", { mealType: ["Snack"], ingredients: ["Apple", "Peanut butter"] }),
      dummyRecipe(4, "Cheese Snack", { mealType: ["Snack"], ingredients: ["Cheese", "Crackers"] }),
    ], [mealDbRecipe("101", "Cheese Crackers", { strCategory: "Miscellaneous", strIngredient1: "Cheese" })]);
    const lunch = await askMike({ prompt: "under 450 cal lunch", context, diet: "none", exclusions: [] });
    expect(lunch.suggestions.some((suggestion) => suggestion.kind === "online" && suggestion.estimatedCalories === 425)).toBe(true);
    expect(lunch.suggestions.every((suggestion) =>
      suggestion.kind === "online" ? (suggestion.estimatedCalories ?? Infinity) < 450 :
        suggestion.kind === "curated" && suggestion.evaluated.kcal < 450,
    )).toBe(true);
    const inclusive = await askMike({ prompt: "lunch at most 450 kcal", context, diet: "none", exclusions: [] });
    expect(inclusive.suggestions.some((suggestion) => suggestion.kind === "online" && suggestion.estimatedCalories === 450)).toBe(true);
    const snack = await askMike({ prompt: "apple snack", context, diet: "none", exclusions: ["peanuts"] });
    expect(snack.searchedOnline).toBe(true);
    expect(snack.suggestions).toHaveLength(0);
  });

  it("screens peanut mentions in title, ingredients, or steps on apple snack", async () => {
    mockSources([
      dummyRecipe(10, "Apple Peanut Crunch", { mealType: ["Snack"], ingredients: ["Apple", "Oats"], instructions: ["Slice and serve."] }),
      dummyRecipe(11, "Crisp Apple Dip", { mealType: ["Snack"], ingredients: ["Apple", "Peanut butter"], instructions: ["Dip apples."] }),
      dummyRecipe(12, "Cinnamon Apple Slices", { mealType: ["Snack"], ingredients: ["Apple", "Cinnamon"], instructions: ["Serve alongside satay or peanut butter."] }),
      dummyRecipe(13, "Cinnamon Apple Bowl", { mealType: ["Snack"], ingredients: ["Apple", "Cinnamon"], instructions: ["Slice apple and dust with cinnamon."] }),
    ], [
      mealDbRecipe("201", "Apple Groundnut Bite", { strCategory: "Miscellaneous", strIngredient1: "Apple", strInstructions: "Top with crushed groundnuts." }),
    ]);
    const snack = await askMike({ prompt: "apple snack", context, diet: "none", exclusions: ["peanuts"] });
    expect(snack.suggestions.map((s) => (s.kind === "curated" ? s.evaluated.recipe.title : s.title))).toEqual([
      "Cinnamon Apple Bowl",
    ]);
  });

  it("does not use inferred protein to meet an explicit gram minimum", async () => {
    mockSources([
      dummyRecipe(1, "Chicken and Rice Dinner", {
        mealType: ["Dinner"], ingredients: ["Chicken", "Rice", "Salt"], caloriesPerServing: 495,
      }),
    ], []);
    const reply = await askMikeForRecipes({ prompt: "dinner with at least 30g protein", diet: "none", exclusions: [] });
    expect(reply.suggestions.length).toBeGreaterThan(0);
    expect(reply.suggestions.every((recipe) => recipe.kind === "curated" && recipe.evaluated.protein >= 30)).toBe(true);
  });

  it("uses the live catalogs over native Capacitor HTTP", async () => {
    const request = vi.fn(async ({ url }: { url: string }) => ({
      status: 200,
      data: url.includes("dummyjson.com") ? { recipes: [dummyRecipe(1, "Spinach Breakfast Scramble")] } : { meals: [] },
    }));
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, Plugins: { CapacitorHttp: { request } } });
    const webFetch = vi.spyOn(globalThis, "fetch");
    const reply = await askMikeForRecipes({ prompt: "quick breakfast around 500 calories", diet: "none", exclusions: [] });
    expect(request.mock.calls.map(([{ url }]) => new URL(url).hostname)).toEqual(expect.arrayContaining([
      "dummyjson.com", "www.themealdb.com", "myplate.food",
    ]));
    expect(webFetch).not.toHaveBeenCalled();
    expect(reply.suggestions.some((recipe) => recipe.kind === "online" && recipe.sourceName === "DummyJSON")).toBe(true);
  });

  it("keeps a working empty source distinct from a complete outage", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (request) => new URL(String(request)).hostname === "dummyjson.com"
      ? Response.json({ recipes: [] })
      : new Response(null, { status: 503 }));
    const reply = await askMikeForRecipes({ prompt: "quick breakfast", diet: "none", exclusions: [] });
    expect(reply.onlineError).toBe(false);
    expect(reply.suggestions.some((recipe) => recipe.kind === "curated")).toBe(true);
  });

  it("widens a soft target on-device while keeping the meal slot and exclusions", async () => {
    mockSources([], []);
    vi.stubGlobal("Capacitor", {
      isNativePlatform: () => true,
      getPlatform: () => "ios",
      Plugins: {
        MikeFoundationModels: {
          availability: async () => ({ available: true }),
          generateRecipeReply: async () => ({ reply: "Here are some ideas.", searchTerms: ["around 1000 kcal", "breakfast"] }),
        },
      },
    });
    const reply = await askMikeForRecipes({
      prompt: "quick high protein breakfast around 1000 kcal", diet: "vegan", exclusions: ["dairy"],
    });
    expect(reply.usedAppleIntelligence).toBe(true);
    expect(reply.suggestions.length).toBeGreaterThan(0);
    expect(reply.suggestions.every((item) => item.kind === "curated" && item.evaluated.recipe.meal === "breakfast" && !item.evaluated.recipe.tags.includes("dairy"))).toBe(true);
    expect(reply.thoughts?.some((thought) => /Widening the calorie window/.test(thought))).toBe(true);
  });

  it("replaces an Apple Intelligence dish claim when that dish is absent from the cards", async () => {
    mockSources([], []);
    const generateRecipeReply = vi.fn(async () => ({ reply: "Try a salmon taco for breakfast.", searchTerms: [] }));
    vi.stubGlobal("Capacitor", {
      isNativePlatform: () => true,
      getPlatform: () => "ios",
      Plugins: { MikeFoundationModels: { availability: async () => ({ available: true }), generateRecipeReply } },
    });
    const answer = await askMikeForRecipes({ prompt: "Breakfast high protein and fast", diet: "none", exclusions: [] });
    const topPick = answer.suggestions[0]!;
    expect(topPick.kind).toBe("curated");
    expect(answer.reply).toContain(topPick.kind === "curated" ? topPick.evaluated.recipe.title : topPick.title);
    expect(answer.reply).toMatch(/g protein/);
    expect(answer.reply).not.toMatch(/salmon taco/i);
    expect(generateRecipeReply).toHaveBeenCalledWith(expect.objectContaining({ candidateRecipes: expect.any(Array) }));
  });

  it("reads carbohydrate and fat budgets out of the prompt", () => {
    expect(parseRecipeIntent("under 100 carbs")).toMatchObject({ maxCarbs: 100, maxCarbsExclusive: true });
    expect(parseRecipeIntent("under 100g carbs")).toMatchObject({ maxCarbs: 100, maxCarbsExclusive: true });
    expect(parseRecipeIntent("less than 50 g carbohydrates")).toMatchObject({ maxCarbs: 50, maxCarbsExclusive: true });
    expect(parseRecipeIntent("at most 60 carbs")).toMatchObject({ maxCarbs: 60, maxCarbsExclusive: false });
    expect(parseRecipeIntent("below 40g carbs")).toMatchObject({ maxCarbs: 40, maxCarbsExclusive: true });
    expect(parseRecipeIntent("max 80 carbs")).toMatchObject({ maxCarbs: 80, maxCarbsExclusive: false });
    expect(parseRecipeIntent("over 30g carbs")).toMatchObject({ minCarbs: 30, minCarbsExclusive: true });
    expect(parseRecipeIntent("at least 40 carbs")).toMatchObject({ minCarbs: 40, minCarbsExclusive: false });
    expect(parseRecipeIntent("more than 50g carbohydrates")).toMatchObject({ minCarbs: 50, minCarbsExclusive: true });
    expect(parseRecipeIntent("around 50g carbs")).toMatchObject({ targetCarbs: 50 });
    expect(parseRecipeIntent("about 40 carbs")).toMatchObject({ targetCarbs: 40 });
    expect(parseRecipeIntent("under 20g fat")).toMatchObject({ maxFat: 20, maxFatExclusive: true });
    expect(parseRecipeIntent("less than 15 g fat")).toMatchObject({ maxFat: 15, maxFatExclusive: true });
    expect(parseRecipeIntent("at most 25g fat")).toMatchObject({ maxFat: 25, maxFatExclusive: false });
    expect(parseRecipeIntent("low carb lunch")).toMatchObject({ lowCarb: true, lowFat: false });
    expect(parseRecipeIntent("a lean low-fat dinner")).toMatchObject({ lowCarb: false, lowFat: true });
    // A macro budget is never an ingredient.
    expect(parseRecipeIntent("under 100 carbs").keywords).toEqual([]);
    expect(parseRecipeIntent("under 100 carbs").searchTerms).toEqual([]);
    expect(parseRecipeIntent("low carb lunch").keywords).toEqual([]);
    expect(parseRecipeIntent("low carb lunch").searchTerms).toEqual([]);
    expect(parseRecipeIntent("high protein under 50g carbs").keywords).toEqual([]);
    expect(parseRecipeIntent("need a filling post-workout meal").keywords).toEqual([]);
  });

  it("keeps macro vocabulary out of every live search term", async () => {
    const fetch = mockSources(
      [dummyRecipe(1, "Chive and Spinach Scramble")],
      [mealDbRecipe("101", "Tomato Breakfast Scramble")],
    );
    await askMikeForRecipes({
      prompt: "Looking for a good dinner that is high protein and under 100 carbs",
      diet: "none", exclusions: [],
    });
    const urls = fetch.mock.calls.map(([url]) => new URL(String(url)));
    const searchTerms = urls.flatMap((url) => [url.searchParams.get("s"), url.searchParams.get("q")]).filter(Boolean);
    expect(searchTerms).toEqual([]);
    expect(searchTerms.join(" ")).not.toMatch(/carb|protein|cal|100/i);
  });

  it("serves verified dinners under a hard carbohydrate cap", async () => {
    mockSources(
      [dummyRecipe(1, "Chicken Rice Dinner", { mealType: ["Dinner"], caloriesPerServing: 520 })],
      [],
    );
    const reply = await askMikeForRecipes({
      prompt: "Looking for a good dinner that is high protein and under 100 carbs",
      diet: "none", exclusions: [],
    });
    // A web recipe never publishes verified carbs, so it cannot be shown as
    // compliant with a hard carb cap: Mike answers with verified meals only.
    expect(reply.suggestions.length).toBeGreaterThanOrEqual(2);
    expect(reply.suggestions.length).toBeLessThanOrEqual(4);
    expect(reply.suggestions.every((suggestion) => suggestion.kind === "curated")).toBe(true);
    const curated = reply.suggestions.filter(
      (suggestion): suggestion is Extract<typeof suggestion, { kind: "curated" }> => suggestion.kind === "curated",
    );
    expect(curated.every((suggestion) => suggestion.evaluated.recipe.meal === "dinner")).toBe(true);
    expect(curated.every((suggestion) => suggestion.evaluated.protein >= 20)).toBe(true);
    expect(curated.every((suggestion) => suggestion.evaluated.carbohydrates < 100)).toBe(true);
    expect(reply.reply).not.toMatch(/amino acid/i);
    expect(reply.reply).toMatch(/USDA-verified/i);
  });

  it("keeps a low-carb lunch request on the lightest curated lunches", async () => {
    const fetch = mockSources(
      [dummyRecipe(1, "Chive and Spinach Scramble", { mealType: ["Lunch"] })],
      [],
    );
    const reply = await askMikeForRecipes({ prompt: "low carb lunch", diet: "none", exclusions: [] });
    const curated = reply.suggestions.filter(
      (suggestion): suggestion is Extract<typeof suggestion, { kind: "curated" }> => suggestion.kind === "curated",
    );
    expect(curated.length).toBeGreaterThan(0);
    expect(curated.every((suggestion) => suggestion.evaluated.recipe.meal === "lunch")).toBe(true);
    // The lightest matching lunch leads.
    const lightest = Math.min(...curated.map((suggestion) => suggestion.evaluated.carbohydrates));
    expect(curated[0]!.evaluated.carbohydrates).toBe(lightest);
    const urls = fetch.mock.calls.map(([url]) => new URL(String(url)));
    const searchTerms = urls.flatMap((url) => [url.searchParams.get("s"), url.searchParams.get("q")]).filter(Boolean);
    expect(searchTerms.join(" ")).not.toMatch(/carb|low/i);
  });

  it("enforces a strict carbohydrate cap on a breakfast request", async () => {
    mockSources(
      [dummyRecipe(1, "Chive and Spinach Scramble", { mealType: ["Breakfast"] })],
      [],
    );
    const reply = await askMikeForRecipes({ prompt: "under 50g carbs breakfast", diet: "none", exclusions: [] });
    expect(reply.suggestions.length).toBeGreaterThan(0);
    expect(reply.suggestions.every((suggestion) => suggestion.kind === "curated")).toBe(true);
    expect(
      reply.suggestions.every((suggestion) =>
        suggestion.kind === "curated" &&
        suggestion.evaluated.recipe.meal === "breakfast" &&
        suggestion.evaluated.carbohydrates < 50),
    ).toBe(true);
  });

  /* ── R5 Slice A · conversational NLU, MyPlate discovery, cloud contract ─── */

  it("reads a casual breakfast request without turning filler into ingredients", () => {
    const casual = parseRecipeIntent(
      "Give me some good breakfast things that are quick to cook and around 500 cals",
    );
    expect(casual).toMatchObject({
      mealSlot: "breakfast", quickOnly: true, targetCalories: 500,
    });
    // "things" and "cook" describe the request, never the food.
    expect(casual.keywords).toEqual([]);
    expect(casual.searchTerms).toEqual([]);
    expect(casual.casualTerms).toEqual(expect.arrayContaining(["things", "cook"]));

    const terse = parseRecipeIntent("Breakfast high protein and fast");
    expect(terse).toMatchObject({ mealSlot: "breakfast", quickOnly: true, highProtein: true });
    expect(terse.keywords).toEqual([]);
    expect(terse.searchTerms).toEqual([]);
  });

  it("answers both real breakfast requests with cards and never searches for filler", async () => {
    const fetch = mockSources(
      [dummyRecipe(1, "Chive and Spinach Scramble", { mealType: ["Breakfast"], caloriesPerServing: 495 })],
      [],
      {
        list: [myPlateListItem("blueberry-overnight-oats", "Blueberry Overnight Oats")],
        details: {
          "blueberry-overnight-oats": myPlateDetail("blueberry-overnight-oats", "Blueberry Overnight Oats"),
        },
      },
    );
    for (const prompt of [
      "Give me some good breakfast things that are quick to cook and around 500 cals",
      "Breakfast high protein and fast",
    ]) {
      const reply = await askMikeForRecipes({ prompt, diet: "none", exclusions: [] });
      expect(reply.suggestions.length, prompt).toBeGreaterThan(0);
      const searched = fetch.mock.calls.map(([input]) => new URL(String(input)).searchParams);
      for (const params of searched) {
        for (const value of [params.get("s"), params.get("q")]) {
          expect(value ?? "").not.toMatch(/things|cook|stuff/i);
        }
      }
    }
  });

  it("discovers USDA MyPlate recipes with real macros and drops a mismatched unit", async () => {
    const fetch = mockSources(
      [],
      [],
      {
        list: [myPlateListItem("blueberry-overnight-oats", "Blueberry Overnight Oats")],
        details: {
          "blueberry-overnight-oats": myPlateDetail("blueberry-overnight-oats", "Blueberry Overnight Oats"),
        },
      },
    );
    const reply = await askMikeForRecipes({
      prompt: "Breakfast high protein and fast", diet: "none", exclusions: [],
    });
    const card = reply.suggestions.find(
      (suggestion): suggestion is DiscoveredOnlineRecipe => suggestion.kind === "online",
    );
    expect(card).toBeDefined();
    expect(card).toMatchObject({
      id: "myplate-blueberry-overnight-oats",
      sourceName: "USDA MyPlate Kitchen",
      nutritionBasis: "usda-myplate",
      proteinGrams: 18.2,
      carbGrams: 44,
      fatGrams: 6.1,
      fiberGrams: 7.4,
    });
    // The directions are a single string and are split into readable steps.
    expect(card!.steps.length).toBeGreaterThan(1);
    // No prep time is published, so the time stays unknown — speed is never
    // inferred from the instructions.
    expect(card!.prepMinutes).toBeUndefined();
    // Minerals with a compatible unit are kept ...
    expect(card!.micronutrients?.map((micro) => micro.id)).toEqual(["calcium", "iron"]);
    expect(card!.micronutrients?.[0]).toMatchObject({ id: "calcium", amount: 210, unit: "mg" });
    // ... and a row published in the wrong unit is dropped, never converted.
    expect(card!.micronutrients?.some((micro) => micro.id === "selenium")).toBe(false);

    const urls = fetch.mock.calls.map(([input]) => new URL(String(input)));
    const list = urls.find((url) => url.hostname === "myplate.food" && url.pathname.endsWith("/recipes"));
    expect(list?.searchParams.get("category")).toBe("Breakfast");
    expect(list?.searchParams.get("food_group")).toBe("protein-foods");
    expect(list?.searchParams.get("limit")).toBe("12");
    expect(urls.some((url) => url.pathname === "/api/v1/recipes/blueberry-overnight-oats")).toBe(true);
  });

  it("scopes the MyPlate list to a hard calorie cap and an ingredient word", async () => {
    const fetch = mockSources([], [], { list: [], details: {} });
    await askMikeForRecipes({
      prompt: "oat breakfast under 400 calories", diet: "none", exclusions: [],
    });
    const urls = fetch.mock.calls.map(([input]) => new URL(String(input)));
    const list = urls.find((url) => url.hostname === "myplate.food" && url.pathname.endsWith("/recipes"));
    expect(list?.searchParams.get("max_calories")).toBe("400");
    expect(list?.searchParams.get("q")).toBe("oat");
  });

  it("fails a MyPlate recipe closed when its ingredients break a preference", async () => {
    mockSources(
      [],
      [],
      {
        list: [myPlateListItem("blueberry-overnight-oats", "Blueberry Overnight Oats")],
        details: {
          "blueberry-overnight-oats": myPlateDetail("blueberry-overnight-oats", "Blueberry Overnight Oats"),
        },
      },
    );
    const reply = await askMikeForRecipes({
      prompt: "Breakfast high protein and fast", diet: "none", exclusions: ["dairy"],
    });
    expect(
      reply.suggestions.some(
        (suggestion) => suggestion.kind === "online" && suggestion.sourceName === "USDA MyPlate Kitchen",
      ),
    ).toBe(false);
  });

  it("holds a MyPlate card to the protein floor and steps unknown-protein cards aside", async () => {
    const fetch = mockSources(
      // An online card with no published protein at all.
      [dummyRecipe(1, "Chive and Spinach Scramble", { mealType: ["Breakfast"], caloriesPerServing: 495 })],
      [],
      {
        list: [
          myPlateListItem("blueberry-overnight-oats", "Blueberry Overnight Oats"),
          myPlateListItem("egg-white-omelet", "Egg White Omelet"),
        ],
        details: {
          "blueberry-overnight-oats": myPlateDetail("blueberry-overnight-oats", "Blueberry Overnight Oats"),
          "egg-white-omelet": myPlateDetail(
            "egg-white-omelet",
            "Egg White Omelet",
            {
              nutrition: [
                { name: "Total Calories", key: "total_calories", amount: 210, unit: null, group: null },
                { name: "Protein", key: "protein", amount: 24, unit: "g", group: null },
                { name: "Carbohydrates", key: "carbohydrates", amount: 6, unit: "g", group: null },
                { name: "Total Fat", key: "total_fat", amount: 7, unit: "g", group: null },
              ],
            },
          ),
        },
      },
    );
    const reply = await askMikeForRecipes({
      prompt: "Breakfast high protein and fast", diet: "none", exclusions: [],
    });
    const online = reply.suggestions.filter(
      (suggestion): suggestion is DiscoveredOnlineRecipe => suggestion.kind === "online",
    );
    // Two verified cards exist, so the card with an unknown protein steps aside.
    expect(online.map((recipe) => recipe.sourceName)).toEqual([
      "USDA MyPlate Kitchen",
      "USDA MyPlate Kitchen",
    ]);
    expect(online.every((recipe) => (recipe.proteinGrams ?? 0) >= 15)).toBe(true);
    expect(fetch.mock.calls.some(([input]) => String(input).includes("dummyjson.com"))).toBe(true);
  });

  it("drops a MyPlate card whose published protein is below the breakfast floor", async () => {
    mockSources(
      [],
      [],
      {
        list: [myPlateListItem("oat-milk-cereal", "Oat Milk Cereal")],
        details: {
          "oat-milk-cereal": myPlateDetail(
            "oat-milk-cereal",
            "Oat Milk Cereal",
            {
              nutrition: [
                { name: "Total Calories", key: "total_calories", amount: 180, unit: null, group: null },
                { name: "Protein", key: "protein", amount: 6, unit: "g", group: null },
              ],
            },
          ),
        },
      },
    );
    const reply = await askMikeForRecipes({
      prompt: "Breakfast high protein and fast", diet: "none", exclusions: [],
    });
    expect(
      reply.suggestions.some(
        (suggestion) => suggestion.kind === "online" && suggestion.sourceName === "USDA MyPlate Kitchen",
      ),
    ).toBe(false);
  });

  it("links a TheMealDB card to the publisher, then the video, then its own page", async () => {
    const cases: Array<[ReturnType<typeof mealDbRecipe>, string]> = [
      [mealDbRecipe("601", "Publisher Breakfast", { strSource: "https://publisher.example.com/breakfast" }),
        "https://publisher.example.com/breakfast"],
      [mealDbRecipe("602", "Video Breakfast", { strYoutube: "https://youtube.example.com/watch?v=1" }),
        "https://youtube.example.com/watch?v=1"],
      [mealDbRecipe("603", "Plain Breakfast"), "https://www.themealdb.com/meal/603"],
    ];
    for (const [meal, expected] of cases) {
      mockSources([], [meal]);
      const reply = await askMikeForRecipes({
        prompt: "breakfast ideas", diet: "none", exclusions: [],
      });
      const card = reply.suggestions.find(
        (suggestion): suggestion is DiscoveredOnlineRecipe => suggestion.kind === "online",
      );
      expect(card?.sourceUrl, meal.strMeal).toBe(expected);
    }
  });

  it("never repeats a request after the person cancels", async () => {
    const controller = new AbortController();
    let detailCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (request) => {
      const url = new URL(String(request));
      if (url.hostname === "dummyjson.com") return Response.json({ recipes: [] });
      if (url.hostname === "www.themealdb.com") return Response.json({ meals: [] });
      if (url.hostname === "myplate.food" && url.pathname.endsWith("/recipes")) {
        return Response.json({
          results: [myPlateListItem("blueberry-overnight-oats", "Blueberry Overnight Oats")],
          count: 1,
          total: 1,
        });
      }
      detailCalls += 1;
      controller.abort();
      throw new DOMException("Aborted", "AbortError");
    });
    await expect(
      askMikeForRecipes({
        prompt: "Breakfast high protein and fast",
        diet: "none",
        exclusions: [],
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(detailCalls).toBe(1);
  });

  it("broadens a casual request once and never discards an explicit cap", async () => {
    // The hard cap cannot be met by anything, so the strict pass finds
    // nothing at all and one wider attempt is made.
    mockSources([], [], { list: [], details: {} });
    const reply = await askMikeForRecipes({
      prompt: "Give me some delightful breakfast things that are quick to cook and under 200 cals",
      diet: "none",
      exclusions: [],
    });
    // The wider attempt is reported.
    expect(reply.thoughts?.some((thought) => /Broadening the search past/i.test(thought))).toBe(true);
    // An explicit cap is never dropped: nothing is served over it.
    expect(
      reply.suggestions.every((suggestion) =>
        suggestion.kind === "curated"
          ? suggestion.evaluated.kcal < 200
          : (suggestion.estimatedCalories ?? 0) < 200,
      ),
    ).toBe(true);
    expect(reply.reply).toMatch(/nothing matched/i);
  });

  it("never discards a deliberate ingredient to reach a match", async () => {
    const fetch = mockSources([], [], { list: [], details: {} });
    const reply = await askMikeForRecipes({
      prompt: "oat breakfast under 120 cals",
      diet: "none",
      exclusions: [],
    });
    // The ingredient is still the query, and the cap still rules.
    const searched = fetch.mock.calls.map(([input]) => new URL(String(input)));
    expect(searched.some((url) => url.searchParams.get("q") === "oat")).toBe(true);
    expect(
      reply.suggestions.every((suggestion) =>
        suggestion.kind === "curated"
          ? suggestion.evaluated.kcal < 120
          : (suggestion.estimatedCalories ?? 0) < 120,
      ),
    ).toBe(true);
  });

  it("sends the cross-slice cloud contract and keeps the selection inside the screened cards", async () => {
    const previous = process.env.VITE_RECIPE_AI_URL;
    process.env.VITE_RECIPE_AI_URL = "https://example.com/mike-chat";
    try {
      const bodies: Array<Record<string, unknown>> = [];
      vi.spyOn(globalThis, "fetch").mockImplementation(async (request, init) => {
        const url = new URL(String(request));
        if (url.hostname === "example.com") {
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          bodies.push(body);
          return Response.json({
            reply: "Here is the protein-forward pick.",
            selectedIds: ["not-a-real-id"],
            searchTerms: ["oats"],
            wantsRecipes: false,
          });
        }
        if (url.hostname === "dummyjson.com") return Response.json({ recipes: [] });
        if (url.hostname === "www.themealdb.com") return Response.json({ meals: [] });
        if (url.hostname === "myplate.food") return Response.json({ results: [], count: 0, total: 0 });
        throw new Error(`Unexpected request to ${url.hostname}`);
      });
      const reply = await askMikeForRecipes({
        prompt: "Breakfast high protein and fast",
        diet: "none",
        exclusions: ["dairy"],
        history: [{ role: "user", text: "what should I eat?" }],
      });
      expect(reply.usedCloudAi).toBe(true);
      expect(bodies.length).toBe(1);
      const body = bodies[0]!;
      expect(Object.keys(body).sort()).toEqual(
        ["candidateRecipes", "context", "diet", "exclusions", "focusNutrients", "history", "prompt"].sort(),
      );
      expect(body.prompt).toBe("Breakfast high protein and fast");
      expect(body.diet).toBe("none");
      expect(body.exclusions).toEqual(["dairy"]);
      expect(body.history).toEqual([{ role: "user", text: "what should I eat?" }]);
      const candidates = body.candidateRecipes as Array<Record<string, unknown>>;
      expect(candidates.length).toBeGreaterThan(0);
      for (const candidate of candidates) {
        expect(typeof candidate.id).toBe("string");
        expect(typeof candidate.title).toBe("string");
      }
      // A selected id that was never supplied changes nothing.
      expect(reply.suggestions.length).toBeGreaterThan(0);
    } finally {
      if (previous === undefined) delete process.env.VITE_RECIPE_AI_URL;
      else process.env.VITE_RECIPE_AI_URL = previous;
    }
  });

  it("sends the signed-in token only to the first-party Supabase route", async () => {
    const previousUrl = process.env.VITE_RECIPE_AI_URL;
    const previousSupabase = process.env.VITE_SUPABASE_URL;
    const previousKey = process.env.VITE_SUPABASE_ANON_KEY;
    process.env.VITE_SUPABASE_URL = "https://project.supabase.co";
    process.env.VITE_SUPABASE_ANON_KEY = "sb_publishable_testkey";
    try {
      const sent: Array<{ url: string; headers: Record<string, string> }> = [];
      vi.spyOn(globalThis, "fetch").mockImplementation(async (request, init) => {
        const url = new URL(String(request));
        if (url.hostname === "project.supabase.co" || url.hostname === "example.com") {
          sent.push({ url: url.href, headers: (init?.headers ?? {}) as Record<string, string> });
          return Response.json({ reply: "Grounded reply.", wantsRecipes: false });
        }
        if (url.hostname === "dummyjson.com") return Response.json({ recipes: [] });
        if (url.hostname === "www.themealdb.com") return Response.json({ meals: [] });
        if (url.hostname === "myplate.food") return Response.json({ results: [], count: 0, total: 0 });
        throw new Error(`Unexpected request to ${url.hostname}`);
      });
      writeStoredSession({
        accessToken: "signed-in-jwt",
        refreshToken: "signed-in-refresh",
        expiresAt: Date.now() + 60_000,
        user: { id: "user-1", email: "person@example.com" },
      });

      // The first-party function is the only route that may see the token.
      process.env.VITE_RECIPE_AI_URL = "https://project.supabase.co/functions/v1/mike-chat";
      await askMikeForRecipes({ prompt: "Breakfast high protein and fast", diet: "none", exclusions: [] });
      const firstParty = sent.find((call) => call.url.includes("/functions/v1/mike-chat"));
      expect(firstParty?.headers.apikey).toBe("sb_publishable_testkey");
      expect(firstParty?.headers.Authorization).toBe("Bearer signed-in-jwt");

      // A generic proxy never receives a bearer token.
      sent.length = 0;
      process.env.VITE_RECIPE_AI_URL = "https://example.com/mike-chat";
      await askMikeForRecipes({ prompt: "Breakfast high protein and fast", diet: "none", exclusions: [] });
      const proxy = sent.find((call) => call.url.includes("example.com"));
      expect(proxy).toBeDefined();
      expect(proxy?.headers.Authorization).toBeUndefined();
      expect(proxy?.headers.apikey).toBeUndefined();
    } finally {
      if (previousUrl === undefined) delete process.env.VITE_RECIPE_AI_URL;
      else process.env.VITE_RECIPE_AI_URL = previousUrl;
      if (previousSupabase === undefined) delete process.env.VITE_SUPABASE_URL;
      else process.env.VITE_SUPABASE_URL = previousSupabase;
      if (previousKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
      else process.env.VITE_SUPABASE_ANON_KEY = previousKey;
      clearStoredSession();
    }
  });

  it("lets a guest silently use the local answer on the first-party route", async () => {
    const previousUrl = process.env.VITE_RECIPE_AI_URL;
    const previousSupabase = process.env.VITE_SUPABASE_URL;
    const previousKey = process.env.VITE_SUPABASE_ANON_KEY;
    process.env.VITE_SUPABASE_URL = "https://project.supabase.co";
    process.env.VITE_SUPABASE_ANON_KEY = "sb_publishable_testkey";
    process.env.VITE_RECIPE_AI_URL = "https://project.supabase.co/functions/v1/mike-chat";
    try {
      const headers: Array<Record<string, string>> = [];
      vi.spyOn(globalThis, "fetch").mockImplementation(async (request, init) => {
        const url = new URL(String(request));
        if (url.hostname === "project.supabase.co") {
          headers.push((init?.headers ?? {}) as Record<string, string>);
          return Response.json({ reply: "Grounded reply.", wantsRecipes: false });
        }
        if (url.hostname === "dummyjson.com") return Response.json({ recipes: [] });
        if (url.hostname === "www.themealdb.com") return Response.json({ meals: [] });
        if (url.hostname === "myplate.food") return Response.json({ results: [], count: 0, total: 0 });
        throw new Error(`Unexpected request to ${url.hostname}`);
      });
      // No session is stored: the guest is never asked for a credential and
      // the route is simply not used.
      const reply = await askMikeForRecipes({
        prompt: "Breakfast high protein and fast", diet: "none", exclusions: [],
      });
      expect(headers.length).toBe(0);
      expect(reply.usedCloudAi).toBe(false);
      expect(reply.suggestions.length).toBeGreaterThan(0);
    } finally {
      if (previousUrl === undefined) delete process.env.VITE_RECIPE_AI_URL;
      else process.env.VITE_RECIPE_AI_URL = previousUrl;
      if (previousSupabase === undefined) delete process.env.VITE_SUPABASE_URL;
      else process.env.VITE_SUPABASE_URL = previousSupabase;
      if (previousKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
      else process.env.VITE_SUPABASE_ANON_KEY = previousKey;
      clearStoredSession();
    }
  });

  it("lets a guest use the first-party Supabase route with only the publishable key when VITE_RECIPE_AI_ALLOW_GUEST=true", async () => {
    const previousUrl = process.env.VITE_RECIPE_AI_URL;
    const previousSupabase = process.env.VITE_SUPABASE_URL;
    const previousKey = process.env.VITE_SUPABASE_ANON_KEY;
    const previousGuest = process.env.VITE_RECIPE_AI_ALLOW_GUEST;
    process.env.VITE_SUPABASE_URL = "https://project.supabase.co";
    process.env.VITE_SUPABASE_ANON_KEY = "sb_publishable_testkey";
    process.env.VITE_RECIPE_AI_URL = "https://project.supabase.co/functions/v1/mike-chat";
    process.env.VITE_RECIPE_AI_ALLOW_GUEST = "true";
    try {
      const sentHeaders: Array<Record<string, string>> = [];
      vi.spyOn(globalThis, "fetch").mockImplementation(async (request, init) => {
        const url = new URL(String(request));
        if (url.hostname === "project.supabase.co") {
          sentHeaders.push((init?.headers ?? {}) as Record<string, string>);
          return Response.json({ reply: "Quick high-protein picks ready for your morning.", wantsRecipes: false });
        }
        if (url.hostname === "dummyjson.com") return Response.json({ recipes: [] });
        if (url.hostname === "www.themealdb.com") return Response.json({ meals: [] });
        if (url.hostname === "myplate.food") return Response.json({ results: [], count: 0, total: 0 });
        throw new Error(`Unexpected request to ${url.hostname}`);
      });
      clearStoredSession();
      const reply = await askMikeForRecipes({
        prompt: "Breakfast high protein and fast", diet: "none", exclusions: [],
      });
      expect(sentHeaders).toHaveLength(1);
      expect(sentHeaders[0]?.apikey).toBe("sb_publishable_testkey");
      expect(sentHeaders[0]?.Authorization).toBeUndefined();
      expect(reply.usedCloudAi).toBe(true);
      expect(reply.suggestions.length).toBeGreaterThan(0);
    } finally {
      if (previousUrl === undefined) delete process.env.VITE_RECIPE_AI_URL;
      else process.env.VITE_RECIPE_AI_URL = previousUrl;
      if (previousSupabase === undefined) delete process.env.VITE_SUPABASE_URL;
      else process.env.VITE_SUPABASE_URL = previousSupabase;
      if (previousKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
      else process.env.VITE_SUPABASE_ANON_KEY = previousKey;
      if (previousGuest === undefined) delete process.env.VITE_RECIPE_AI_ALLOW_GUEST;
      else process.env.VITE_RECIPE_AI_ALLOW_GUEST = previousGuest;
      clearStoredSession();
    }
  });
});
