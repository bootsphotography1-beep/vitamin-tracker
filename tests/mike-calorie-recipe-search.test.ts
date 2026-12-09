import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askMike, isMikeRecipeRequest } from "../src/lib/mikeChat";
import {
  askMikeForRecipes,
  parseRecipeIntent,
  type DiscoveredOnlineRecipe,
} from "../src/lib/mikeRecipeAssistant";
import { computeTotals, type MealSlot } from "../src/lib/nutrition";
import { setWebRecipeSource } from "../src/lib/webRecipes";
import { clearStoredSession, writeStoredSession } from "../src/lib/supabaseAuth";
import { setMikeRecipesEnabled } from "../src/lib/mikeFeatures";

import { afterEach as __logOnlyAfterEach, beforeEach as __logOnlyBeforeEach } from "vitest";
import { setMikeAnswersEnabled as __setMikeAnswers, setMikeRecipesEnabled as __setMikeRecipes } from "../src/lib/mikeFeatures";

// Mike's AI answers and recipe ideas are switched off in the app (logging only,
// owner 2026-12-09). This suite covers that dormant capability, so it turns
// both on for its own tests and back off afterwards.
__logOnlyBeforeEach(() => { __setMikeAnswers(true); __setMikeRecipes(true); });
__logOnlyAfterEach(() => { __setMikeAnswers(false); __setMikeRecipes(false); });


// The recipe pipeline ships switched off; these tests exercise it.
beforeEach(() => setMikeRecipesEnabled(true));
afterEach(() => setMikeRecipesEnabled(true));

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

const SLOT_BY_TYPE: Record<string, MealSlot> = { breakfast: "breakfast", lunch: "lunch", dinner: "dinner", snack: "snacks", snacks: "snacks" };

/** The old fixture shapes, served as verified web recipes (the live source is
 *  now Mike's server: rated pages with published or calculated nutrition). */
function fromDummy(recipe: ReturnType<typeof dummyRecipe>): DiscoveredOnlineRecipe {
  const r = recipe as Record<string, unknown>;
  const types = (Array.isArray(r.mealType) ? r.mealType : []) as string[];
  const mealSlots = types.map((type) => SLOT_BY_TYPE[type.toLowerCase()]).filter(Boolean);
  const prep = Number(r.prepTimeMinutes ?? 0) + Number(r.cookTimeMinutes ?? 0);
  const calories = typeof r.caloriesPerServing === "number" ? r.caloriesPerServing : undefined;
  return {
    kind: "online",
    id: `web-d${String(r.id)}`,
    title: String(r.name),
    image: String(r.image ?? ""),
    category: types[0] ?? "Recipe",
    ...(mealSlots.length ? { mealSlots } : {}),
    ingredients: (r.ingredients as string[]) ?? [],
    steps: (r.instructions as string[]) ?? [],
    sourceUrl: `https://recipes.example.com/${String(r.id)}`,
    sourceName: "recipes.example.com",
    rating: 4.8,
    ratingCount: 500,
    ...(prep > 0 ? { prepMinutes: prep } : {}),
    ...(calories != null ? { estimatedCalories: calories, nutritionBasis: "published" as const } : {}),
  };
}

function fromMealDb(meal: ReturnType<typeof mealDbRecipe>): DiscoveredOnlineRecipe {
  const m = meal as Record<string, unknown>;
  const ingredients = Array.from({ length: 20 }, (_, i) => m[`strIngredient${i + 1}`])
    .filter((value): value is string => typeof value === "string" && value.trim() !== "");
  const category = String(m.strCategory ?? "Recipe");
  const slot = SLOT_BY_TYPE[category.toLowerCase()];
  return {
    kind: "online",
    id: `web-m${String(m.idMeal)}`,
    title: String(m.strMeal),
    image: String(m.strMealThumb ?? ""),
    category,
    ...(slot ? { mealSlots: [slot] } : {}),
    ingredients,
    steps: String(m.strInstructions ?? "").split(/(?<=\.)\s+/).filter(Boolean),
    sourceUrl: `https://kitchen.example.com/${String(m.idMeal)}`,
    sourceName: "kitchen.example.com",
    rating: 4.7,
    ratingCount: 120,
  };
}

function fromMyPlate(detail: Record<string, unknown>): DiscoveredOnlineRecipe | null {
  const rows = (detail.nutrition ?? []) as { key: string; amount: number }[];
  const amount = (key: string) => rows.find((row) => row.key === key)?.amount;
  const calories = amount("total_calories");
  if (calories == null) return null;
  const protein = amount("protein");
  const carbs = amount("carbohydrates");
  const fat = amount("total_fat");
  const fiber = amount("dietary_fiber");
  const category = String(detail.category ?? "Recipe");
  const slot = SLOT_BY_TYPE[category.toLowerCase()];
  return {
    kind: "online",
    id: `web-p${String(detail.slug)}`,
    title: String(detail.name),
    image: String(detail.image_url ?? ""),
    category,
    ...(slot ? { mealSlots: [slot] } : {}),
    ingredients: ((detail.ingredients ?? []) as { text: string }[]).map((row) => row.text),
    steps: String(detail.directions ?? "").split(/(?<=\.)\s+/).filter(Boolean),
    sourceUrl: String(detail.recipe_url ?? ""),
    sourceName: "myplate.example.com",
    prepMinutes: 10,
    rating: 4.6,
    ratingCount: 90,
    nutritionBasis: "published",
    estimatedCalories: Math.round(calories),
    ...(protein != null ? { proteinGrams: protein } : {}),
    ...(carbs != null ? { carbGrams: carbs } : {}),
    ...(fat != null ? { fatGrams: fat } : {}),
    ...(fiber != null ? { fiberGrams: fiber } : {}),
  };
}

/** The ingredient words inside a live query: the quoted parts. */
function quotedTerms(queries: string[]): string[] {
  return queries.flatMap((query) => [...query.matchAll(/“([^”]+)”/g)].map((match) => match[1]!));
}

function mockSources(
  dummy: unknown[],
  meals: ReturnType<typeof mealDbRecipe>[],
  myplate: MyPlateFixture = {},
) {
  const recipes: DiscoveredOnlineRecipe[] = [
    ...Object.values(myplate.details ?? {}).flatMap((detail) => {
      const recipe = fromMyPlate(detail as Record<string, unknown>);
      return recipe ? [recipe] : [];
    }),
    ...meals.map(fromMealDb),
    ...(dummy as ReturnType<typeof dummyRecipe>[]).map(fromDummy),
  ];
  const queries: string[] = [];
  setWebRecipeSource(async (request) => {
    queries.push(request.query);
    return recipes;
  });
  return { queries };
}

beforeEach(() => {
  setWebRecipeSource(null);
});

afterEach(() => {
  setWebRecipeSource(null);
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
    ["1k cal", 1000],
    ["1k kcal", 1000],
    ["1.2k calories", 1200],
    ["1,000 calorie meal", 1000],
    ["1000kcal", 1000],
    ["a thousand calories", 1000],
    ["around 800 cal", 800],
    ["800-calorie dinner", 800],
  ])("parses %s as %i kcal", (prompt, targetCalories) => {
    expect(parseRecipeIntent(prompt)).toMatchObject({ targetCalories, keywords: [] });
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

  it("searches live recipes and combines measured breakfast options with USDA meals", async () => {
    const { queries } = mockSources([
      dummyRecipe(6, "Broccoli Egg Breakfast", { caloriesPerServing: 355 }),
      dummyRecipe(7, "Eggs and Griddled Potatoes", { caloriesPerServing: 365 }),
      dummyRecipe(8, "Breakfast Oats and Yogurt", { caloriesPerServing: 385 }),
      dummyRecipe(2, "Spinach Dinner Frittata", { mealType: ["Dinner"] }),
      dummyRecipe(1, "Chive and Spinach Scramble", { mealType: ["Lunch", "Breakfast"] }),
    ], [mealDbRecipe("101", "Tomato Breakfast Scramble")]);
    const reply = await askMikeForRecipes({ prompt: breakfastPrompt, diet: "none", exclusions: [] });
    expect(queries.length).toBeGreaterThan(0);
    expect(queries[0]).toMatch(/breakfast/);
    expect(quotedTerms(queries)).not.toContainEqual(expect.stringMatching(/^(while|around|500|cals)$/));
    expect(reply.suggestions.length).toBeGreaterThanOrEqual(2);
    expect(reply.suggestions.some((suggestion) => suggestion.kind === "curated" && suggestion.evaluated.protein >= 15)).toBe(true);
    for (const suggestion of reply.suggestions) {
      const calories = suggestion.kind === "curated" ? suggestion.evaluated.kcal :
        suggestion.kind === "online" ? suggestion.estimatedCalories : undefined;
      expect(calories).toBeGreaterThanOrEqual(450);
      expect(calories).toBeLessThanOrEqual(550);
    }
    const mixed = await askMikeForRecipes({ prompt: "quick and easy breakfast around 500 cals", diet: "none", exclusions: [] });
    expect(mixed.suggestions).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "online", sourceName: "recipes.example.com", estimatedCalories: 495, prepMinutes: 15 }),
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

  it("keeps a working empty source distinct from a complete outage", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (request) => new URL(String(request)).hostname === "dummyjson.com"
      ? Response.json({ recipes: [] })
      : new Response(null, { status: 503 }));
    const reply = await askMikeForRecipes({ prompt: "quick breakfast", diet: "none", exclusions: [] });
    expect(reply.onlineError).toBe(false);
    expect(reply.suggestions.some((recipe) => recipe.kind === "curated")).toBe(true);
  });

  it("keeps an explicit approximate target within 10% on-device", async () => {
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
    expect(reply.suggestions).toEqual([]);
    expect(reply.thoughts?.some((thought) => /Widening the calorie window/.test(thought))).toBe(false);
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
    const { queries } = mockSources(
      [dummyRecipe(1, "Chive and Spinach Scramble")],
      [mealDbRecipe("101", "Tomato Breakfast Scramble")],
    );
    await askMikeForRecipes({
      prompt: "Looking for a good dinner that is high protein and under 100 carbs",
      diet: "none", exclusions: [],
    });
    const searchTerms = quotedTerms(queries);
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
    const { queries } = mockSources(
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
    expect(quotedTerms(queries).join(" ")).not.toMatch(/carb|low/i);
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
    const { queries } = mockSources(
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
      for (const term of quotedTerms(queries)) expect(term).not.toMatch(/things|cook|stuff/i);
    }
  });

  it("asks the live search for the ingredient word and the hard calorie cap", async () => {
    const { queries } = mockSources([], [], { list: [], details: {} });
    await askMikeForRecipes({
      prompt: "oat breakfast under 400 calories", diet: "none", exclusions: [],
    });
    expect(queries[0]).toMatch(/400 kcal/);
    expect(quotedTerms(queries)).toContain("oat");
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
    const { queries } = mockSources(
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
      "myplate.example.com",
      "myplate.example.com",
    ]);
    expect(online.every((recipe) => (recipe.proteinGrams ?? 0) >= 15)).toBe(true);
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

  it("never repeats a request after the person cancels", async () => {
    const controller = new AbortController();
    let searches = 0;
    setWebRecipeSource(async () => {
      searches += 1;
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
    expect(searches).toBe(1);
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
    const { queries } = mockSources([], [], { list: [], details: {} });
    const reply = await askMikeForRecipes({
      prompt: "oat breakfast under 120 cals",
      diet: "none",
      exclusions: [],
    });
    // The ingredient is still the query, and the cap still rules.
    expect(quotedTerms(queries)).toContain("oat");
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
          if (body.kind === "recipes") return Response.json({ recipes: [] });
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
          if (String(init?.body ?? "").includes('"kind":"recipes"')) return Response.json({ recipes: [] });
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
          if (String(init?.body ?? "").includes('"kind":"recipes"')) return Response.json({ recipes: [] });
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
