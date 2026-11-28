import { afterEach, describe, expect, it, vi } from "vitest";
import { askMike, isMikeRecipeRequest } from "../src/lib/mikeChat";
import { askMikeForRecipes, parseRecipeIntent } from "../src/lib/mikeRecipeAssistant";
import { computeTotals } from "../src/lib/nutrition";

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

function mockSources(dummy: unknown[], meals: ReturnType<typeof mealDbRecipe>[]) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (request) => {
    const url = new URL(String(request));
    if (url.hostname === "dummyjson.com") {
      return Response.json({ recipes: dummy, total: dummy.length });
    }
    if (url.hostname === "www.themealdb.com") {
      const id = url.searchParams.get("i");
      return Response.json({ meals: id ? meals.filter((meal) => meal.idMeal === id) : meals });
    }
    throw new Error(`Unexpected request to ${url.hostname}`);
  });
}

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
    expect(reply.suggestions).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "online", sourceName: "DummyJSON", estimatedCalories: 495, prepMinutes: 15 }),
      expect.objectContaining({ kind: "curated", evaluated: expect.objectContaining({ recipe: expect.objectContaining({ meal: "breakfast" }) }) }),
    ]));
    expect(reply.suggestions[0]).toMatchObject({ kind: "online", title: "Chive and Spinach Scramble" });
    expect(reply.suggestions.some((suggestion) => suggestion.kind === "online" && suggestion.title === "Spinach Dinner Frittata")).toBe(false);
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
    const reply = await askMikeForRecipes({ prompt: "high protein breakfast", diet: "none", exclusions: ["dairy"] });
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

  it("uses the same two catalogs over native Capacitor HTTP", async () => {
    const request = vi.fn(async ({ url }: { url: string }) => ({
      status: 200,
      data: url.includes("dummyjson.com") ? { recipes: [dummyRecipe(1, "Spinach Breakfast Scramble")] } : { meals: [] },
    }));
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, Plugins: { CapacitorHttp: { request } } });
    const webFetch = vi.spyOn(globalThis, "fetch");
    const reply = await askMikeForRecipes({ prompt: breakfastPrompt, diet: "none", exclusions: [] });
    expect(request.mock.calls.map(([{ url }]) => new URL(url).hostname)).toEqual(expect.arrayContaining([
      "dummyjson.com", "www.themealdb.com",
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
});
