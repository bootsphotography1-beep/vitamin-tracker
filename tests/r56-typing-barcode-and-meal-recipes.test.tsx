import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { SearchScreen } from "../src/components/SearchScreen";
import { SigninScreen } from "../src/components/SigninScreen";
import { MealIdeasSection } from "../src/components/MealIdeasSection";
import { useMikeChatContext } from "../src/components/MikeChatPage";
import { useNutritionProfile } from "../src/components/reference/useNutritionProfile";
import { NutritionSetup } from "../src/components/nutrition-setup/NutritionSetup";
import { FOOD_MAP } from "../src/data/foods";
import { CATALOG_FOODS } from "../src/data/catalog";
import { MEAL_RECIPES } from "../src/data/mealRecipes";
import { evaluateMealRecipe, matchesRecipePreferences, suggestMealRecipes } from "../src/lib/mealRecipes";
import { loadProfile } from "../src/lib/nutrientReference";
import {
  effectiveExclusionTags,
  hasGluten,
  inferFoodExclusionTags,
  inferTextExclusionTags,
} from "../src/lib/allergens";
import {
  askMikeForRecipes,
  onlineRecipeMatchesPreferences,
  parseRecipeIntent,
  textViolatesPreferences,
} from "../src/lib/mikeRecipeAssistant";
import {
  checkAppleIntelligenceAvailability,
  generateAppleIntelligenceRecipeReply,
} from "../src/lib/appleIntelligence";
import { matchesPreferences } from "../src/lib/recommendations";
import { STORAGE_KEY } from "../src/lib/storage";
import { todayKey } from "../src/lib/dates";
import type { ExclusionTag, Food } from "../src/data/foodTypes";
import { installLegacyRecipeBridge, removeLegacyRecipeBridge } from "./legacyRecipeBridge";

import { afterEach as __logOnlyAfterEach, beforeEach as __logOnlyBeforeEach } from "vitest";
import { setMikeAnswersEnabled as __setMikeAnswers, setMikeRecipesEnabled as __setMikeRecipes } from "../src/lib/mikeFeatures";

// Mike's AI answers and recipe ideas are switched off in the app (logging only,
// owner 2026-12-09). This suite covers that dormant capability, so it turns
// both on for its own tests and back off afterwards.
__logOnlyBeforeEach(() => { __setMikeAnswers(true); __setMikeRecipes(true); });
__logOnlyAfterEach(() => { __setMikeAnswers(false); __setMikeRecipes(false); });


/** The Mike tab is now the notes page; the recipe chat that used to sit on it
 *  (still behind the weekly-plan chat) is mounted directly here. */
function AskMikeRecipesPanel() {
  const { profile } = useNutritionProfile();
  const getChatContext = useMikeChatContext();
  return createElement(MealIdeasSection, { profile, getChatContext });
}

beforeEach(installLegacyRecipeBridge);
afterEach(removeLegacyRecipeBridge);

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(node: ReturnType<typeof createElement>) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  return {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

function withProviders(node: ReturnType<typeof createElement>) {
  return createElement(
    AuthProvider,
    null,
    createElement(AppStateProvider, null, createElement(ReminderProvider, null, node)),
  );
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
  document.body.innerHTML = "";
});

describe("R56 · Barcode button stays reachable while typing in SearchScreen (Orbit)", () => {
  it("keeps the barcode button beside the field when empty, while typing, and after clear", () => {
    const mounted = mount(withProviders(createElement(SearchScreen)));
    try {
      // The Orbit redesign intentionally replaces the old R56 rule that removed the barcode
      // button while typing: on the phone it now stays visible beside the field at all times.
      const barcode = () => mounted.host.querySelector('button.orb-barcode-btn[aria-label="Scan barcode"]');
      expect(barcode()).not.toBeNull();
      expect(mounted.host.querySelector("button.ins-barcode-in-field")).toBeNull();

      const input = mounted.host.querySelector<HTMLInputElement>("#food-search")!;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      act(() => {
        setter.call(input, "oat");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      // Still in the DOM & accessibility tree while typing.
      expect(barcode()).not.toBeNull();

      const clearBtn = mounted.host.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]')!;
      act(() => {
        clearBtn.click();
      });
      expect(barcode()).not.toBeNull();
    } finally {
      mounted.unmount();
    }
  });
});

describe("R56 · Preference-tailored delicious high-nutrient meal suggestions", () => {
  it("backs every recipe with verified USDA FOOD_MAP ingredients and realistic nutrition", () => {
    expect(MEAL_RECIPES.length).toBeGreaterThanOrEqual(16);
    for (const recipe of MEAL_RECIPES) {
      expect(recipe.image).toBe(`./recipe-images/${recipe.id}.jpg`);
      const imagePath = resolve(process.cwd(), "public", "recipe-images", `${recipe.id}.jpg`);
      expect(existsSync(imagePath), `missing recipe image ${imagePath}`).toBe(true);
      expect(statSync(imagePath).size).toBeGreaterThan(10_000);
      expect(recipe.ingredients.length).toBeGreaterThanOrEqual(3);
      expect(recipe.steps.length).toBeGreaterThanOrEqual(2);
      for (const ing of recipe.ingredients) {
        expect(FOOD_MAP[ing.foodId], `${recipe.id} -> ${ing.foodId}`).toBeDefined();
        expect(ing.grams).toBeGreaterThan(0);
      }
      const evaled = evaluateMealRecipe(recipe);
      expect(evaled.kcal).toBeGreaterThan(100);
      expect(evaled.highlights.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("filters strictly fail-closed across diet patterns and every allergen exclusion while covering all 4 meal types", () => {
    const allExclusions: ExclusionTag[] = ["dairy", "eggs", "fish", "peanuts", "treeNuts", "gluten"];

    for (const meal of ["breakfast", "lunch", "dinner", "snacks"] as const) {
      const strictVegan = suggestMealRecipes({
        diet: "vegan",
        exclusions: allExclusions,
        mealFilter: meal,
      });
      expect(strictVegan.length, `strict vegan + allergen-free ${meal}`).toBeGreaterThanOrEqual(1);
      for (const item of strictVegan) {
        expect(matchesRecipePreferences(item.recipe, "vegan", allExclusions)).toBe(true);
        expect(item.recipe.tags).toEqual([]);
      }
    }

    // Vegetarian never includes meat or fish
    const veg = suggestMealRecipes({ diet: "vegetarian", exclusions: [] });
    expect(veg.some((r) => r.recipe.tags.includes("meat") || r.recipe.tags.includes("fish"))).toBe(false);
    expect(veg.some((r) => r.recipe.tags.includes("eggs") || r.recipe.tags.includes("dairy"))).toBe(true);

    // Peanut exclusion removes peanut recipes
    const noPeanuts = suggestMealRecipes({ diet: "none", exclusions: ["peanuts"] });
    expect(noPeanuts.some((r) => r.recipe.tags.includes("peanuts"))).toBe(false);
  });

  it("ranks gap-boosting recipes first and honors personalized age-18 (14-18) DRI references", () => {
    const tofuEval18 = evaluateMealRecipe(
      MEAL_RECIPES.find((r) => r.id === "mediterranean-tofu-shakshuka")!,
      { age: 18, ageBand: "14-18", sex: "female" },
    );
    const tofuEval30 = evaluateMealRecipe(
      MEAL_RECIPES.find((r) => r.id === "mediterranean-tofu-shakshuka")!,
      { age: 25, ageBand: "19-30", sex: "female" },
    );
    const cal18 = tofuEval18.highlights.find((h) => h.id === "calcium");
    const cal30 = tofuEval30.highlights.find((h) => h.id === "calcium");
    expect(cal18).toBeDefined();
    expect(cal30).toBeDefined();
    // 1,300 mg RDA for age 18 yields a lower % than 1,000 mg RDA for age 25
    expect(cal18!.pctOfReference).toBeLessThan(cal30!.pctOfReference);

    const boosted = suggestMealRecipes({
      diet: "none",
      exclusions: [],
      focusNutrients: ["vitaminC"],
    });
    expect(boosted[0]?.matchedFocus).toContain("vitaminC");
  });

  it("shows zero pre-chat cards/tabs on Eat Better, filters via What are you looking for? + Mike chat, expands recipe, and logs all ingredients", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, json: async () => ({ meals: [] }) } as unknown as Response);
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        diary: [],
        preferences: { diet: "vegan", exclusions: ["peanuts", "gluten"] },
      }),
    );

    const mounted = mount(withProviders(createElement(AskMikeRecipesPanel)));
    try {
      const section = mounted.host.querySelector('[data-testid="meal-ideas-section"]')!;
      expect(section).not.toBeNull();
      // Zero pre-chat recipe cards, zero preset chips, and zero old meal tabs
      expect(section.querySelectorAll("article.mike-suggestion-card")).toHaveLength(0);
      expect(section.querySelector(".mike-ask-chips")).toBeNull();
      expect(section.querySelector(".mike-recipes-tabs")).toBeNull();

      // Select Dinner from "What are you looking for?" dropdown
      const dropdown = section.querySelector<HTMLButtonElement>('[data-testid="eat-better-looking-for"]')!;
      expect(dropdown).not.toBeNull();
      act(() => dropdown.click());
      const dinnerOpt = document.querySelector<HTMLButtonElement>(
        '[data-testid="eat-better-looking-for-listbox"] [role="option"][data-value="dinner"]',
      )!;
      expect(dinnerOpt).not.toBeNull();
      act(() => dinnerOpt.click());

      // Ask Mike for a tofu dinner
      const input = section.querySelector<HTMLTextAreaElement>(".mike-ask-input")!;
      const setVal = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
      act(() => {
        setVal.call(input, "Give me a dinner idea with tofu");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const chat = document.querySelector('[data-testid="mike-chat-fullscreen"]')!;
      await act(async () => {
        chat.querySelector<HTMLButtonElement>(".mike-ask-submit")!.click();
        for (let i = 0; i < 8; i++) await Promise.resolve();
      });

      // Chicken & peanut recipes are excluded; matching vegan tofu dinner appears
      expect(chat.querySelector('[data-testid="curated-recipe-smashed-avocado-chicken-power-bowl"]')).toBeNull();
      expect(chat.querySelector('[data-testid="curated-recipe-apple-peanut-butter-cinnamon-crunch"]')).toBeNull();
      const tofuDinner = chat.querySelector('[data-testid="curated-recipe-crispy-lemon-garlic-tofu-broccoli-bowl"]');
      expect(tofuDinner).not.toBeNull();

      // Nutrition is visible on expansion. Recipe steps remain a separate disclosure.
      const trigger = tofuDinner!.querySelector<HTMLButtonElement>("button.mike-suggestion-trigger")!;
      act(() => trigger.click());
      expect(tofuDinner!.querySelector('[data-testid="recipe-macros-grid"]')?.textContent).toMatch(/Calories.*Protein.*Carbs.*Fat.*Fiber/);
      expect(tofuDinner!.querySelector('[data-testid="recipe-micros-section"]')?.textContent).toContain("% DV");
      const steps = tofuDinner!.querySelector<HTMLDetailsElement>("details.mike-recipe-steps-disclosure")!;
      expect(steps.open).toBe(false);
      expect(steps.querySelector("summary")?.textContent).toBe("View recipe steps");

      // One-tap log meal into Diary
      const logBtn = tofuDinner!.querySelector<HTMLButtonElement>(
        '[data-testid="suggestion-log-crispy-lemon-garlic-tofu-broccoli-bowl"]',
      )!;
      act(() => logBtn.click());
      const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
      expect(saved.diary.length).toBe(5);
      expect(saved.diary.every((e: { meal: string }) => e.meal === "dinner")).toBe(true);
    } finally {
      mounted.unmount();
    }
  });
});

describe("R56 · Quiet typing bar and open sign-up", () => {
  it("adds .is-typing to .search-row while a query is typed and removes it when cleared", () => {
    // The phone row is now .orb-search-row and never compacts (the barcode button stays visible,
    // see the R56 barcode test above). The .is-typing rule survives in the onboarding draft,
    // which the redesign leaves unchanged, so it is asserted there.
    function DraftHarness() {
      const [query, setQuery] = useState("");
      return createElement(SearchScreen, { draft: { query, onQueryChange: setQuery, onSelect: () => {}, onCreateCustom: () => {} } });
    }
    const mounted = mount(withProviders(createElement(DraftHarness)));
    try {
      const row = mounted.host.querySelector<HTMLElement>(".search-row")!;
      expect(row).not.toBeNull();
      expect(row.classList.contains("is-typing")).toBe(false);

      const input = mounted.host.querySelector<HTMLInputElement>("#food-search")!;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      act(() => {
        setter.call(input, "oat");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(row.classList.contains("is-typing")).toBe(true);

      const clearBtn = mounted.host.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]')!;
      act(() => clearBtn.click());
      expect(row.classList.contains("is-typing")).toBe(false);
    } finally {
      mounted.unmount();
    }
  });

  it("never shows an 18+ gate or device-storage copy on sign-up", () => {
    const mounted = mount(withProviders(createElement(SigninScreen)));
    try {
      const body = mounted.host.textContent ?? "";
      expect(body).not.toContain("For adults 18 and over.");
      expect(body).not.toContain("stored on this device");
      expect(body).toContain("Create your account");
    } finally {
      mounted.unmount();
    }
  });
});

describe("R56 · Age 18 is supported in the typed onboarding age field", () => {
  it("renders #ns-age as a numeric input with min=18 and stores age 18", () => {
    let finished = false;
    const mounted = mount(withProviders(
      createElement(NutritionSetup, { onFinish: () => { finished = true; } }),
    ));
    try {
      const ageInput = mounted.host.querySelector<HTMLInputElement>('input#ns-age[data-testid="ns-age-input"]')!;
      expect(ageInput).not.toBeNull();
      expect(ageInput.min).toBe("18");
      expect(ageInput.max).toBe("120");

      const setInput = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      act(() => {
        setInput.call(ageInput, "18");
        ageInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(ageInput.value).toBe("18");

      // Walk the calm steps; skipping height/weight/goal still persists the age draft.
      act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-about-continue"]')!.click());
      act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-height-skip"]')!.click());
      act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-weight-skip"]')!.click());
      act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-goal-skip"]')!.click());
      act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-activity-skip"]')!.click());
      act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-exclusions-none"]')!.click());

      expect(finished).toBe(true);
      expect(loadProfile().profile.age).toBe(18);
    } finally {
      mounted.unmount();
    }
  });
});

describe("R56 · Ask Mike recipe assistant intent and fail-closed online filter", () => {
  it("parses meal slots, quick prep, high protein, nutrients and ingredient keywords", () => {
    const dinner = parseRecipeIntent("Quick high-protein dinner with spinach, iron and vitamin C");
    expect(dinner.mealSlot).toBe("dinner");
    expect(dinner.quickOnly).toBe(true);
    expect(dinner.highProtein).toBe(true);
    expect(dinner.requestedNutrients).toContain("iron");
    expect(dinner.requestedNutrients).toContain("vitaminC");
    expect(dinner.keywords).toContain("spinach");

    expect(parseRecipeIntent("breakfast ideas").mealSlot).toBe("breakfast");
    expect(parseRecipeIntent("lunch ideas").mealSlot).toBe("lunch");
    expect(parseRecipeIntent("afternoon snack").mealSlot).toBe("snacks");
  });

  it("fails closed for vegan/gluten-free/peanut-free and never treats coconut milk as dairy", () => {
    expect(
      onlineRecipeMatchesPreferences("Chicken pasta", "Chicken", ["Chicken breast", "pasta"], "vegan", []),
    ).toBe(false);
    expect(
      onlineRecipeMatchesPreferences("Cheese omelette", "Breakfast", ["cheese", "egg"], "vegan", []),
    ).toBe(false);
    expect(
      onlineRecipeMatchesPreferences("Honey oats", "Breakfast", ["honey", "oats"], "vegan", []),
    ).toBe(false);
    expect(
      onlineRecipeMatchesPreferences("Wheat pasta", "Pasta", ["wheat flour", "pasta"], "none", ["gluten"]),
    ).toBe(false);
    expect(
      onlineRecipeMatchesPreferences("Peanut noodles", "Pasta", ["peanut butter", "noodles"], "none", ["peanuts"]),
    ).toBe(false);
    expect(
      onlineRecipeMatchesPreferences("Coconut curry", "Vegetarian", ["coconut milk", "rice"], "vegan", ["dairy"]),
    ).toBe(true);
    // No parseable ingredients means no safe online recipe.
    expect(onlineRecipeMatchesPreferences("Mystery dish", "Recipe", [], "none", [])).toBe(false);
  });

  it("searches TheMealDB, filters unsafe recipes out and returns safe online + USDA recipes", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("search.php")) {
        return {
          ok: true,
          json: async () => ({
            meals: [
              {
                idMeal: "52772",
                strMeal: "Chicken Tofu Stir Fry",
                strCategory: "Chicken",
                strMealThumb: "https://example.com/chicken.jpg",
                strIngredient1: "Chicken breast",
                strIngredient2: "Tofu",
                strMeasure1: "200 g",
                strMeasure2: "100 g",
                strInstructions: "Sear the chicken and tofu in a hot pan until golden, then serve warm with rice.",
              },
              {
                idMeal: "52802",
                strMeal: "Coconut Tofu Curry",
                strCategory: "Vegetarian",
                strMealThumb: "https://example.com/tofu.jpg",
                strIngredient1: "Firm tofu",
                strIngredient2: "Coconut milk",
                strMeasure1: "200 g",
                strMeasure2: "1 cup",
                strInstructions: "Simmer the tofu with coconut milk and spices until fragrant, then serve over rice.",
              },
            ],
          }),
        } as unknown as Response;
      }
      return { ok: true, json: async () => ({ meals: [] }) } as unknown as Response;
    });

    const reply = await askMikeForRecipes({
      prompt: "Something with tofu",
      diet: "vegan",
      exclusions: ["dairy"],
    });

    expect(fetchSpy).toHaveBeenCalled();
    expect(fetchSpy.mock.calls.some(([input]) => String(input).includes("themealdb.com"))).toBe(true);
    expect(reply.searchedOnline).toBe(true);
    expect(reply.usedCloudAi).toBe(false);
    expect(reply.onlineError).toBe(false);

    const online = reply.suggestions.filter((s) => s.kind === "online");
    const curated = reply.suggestions.filter((s) => s.kind === "curated");
    expect(online.length).toBeGreaterThanOrEqual(1);
    expect(curated.length).toBeGreaterThanOrEqual(1);
    expect(online.some((s) => s.kind === "online" && s.title === "Chicken Tofu Stir Fry")).toBe(false);
    expect(online.some((s) => s.kind === "online" && s.title === "Coconut Tofu Curry")).toBe(true);
    expect(reply.reply).toContain("USDA-verified");
  });

  it("lets the user interactively ask Mike in MealIdeasSection and displays returned web + curated recipes", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => ({
      ok: true,
      json: async () => ({
        meals: [
          {
            idMeal: "52959",
            strMeal: "Baked Salmon with Fennel",
            strCategory: "Seafood",
            strArea: "British",
            strMealThumb: "https://www.themealdb.com/images/media/meals/1548772327.jpg",
            strIngredient1: "Salmon",
            strMeasure1: "2 fillets",
            strInstructions: "Season the salmon fillets with herbs and roast until flaky and tender.",
          },
        ],
      }),
    }) as unknown as Response);

    const mounted = mount(withProviders(createElement(AskMikeRecipesPanel)));
    try {
      const panel = mounted.host.querySelector('[data-testid="ask-mike-recipes"]')!;
      expect(panel).not.toBeNull();
      const input = panel.querySelector<HTMLTextAreaElement>(".mike-ask-input")!;
      const setVal = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
      act(() => {
        setVal.call(input, "Something with salmon");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const chat = document.querySelector('[data-testid="mike-chat-fullscreen"]')!;
      await act(async () => {
        chat.querySelector<HTMLButtonElement>(".mike-ask-submit")!.click();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(chat.textContent).toContain("Something with salmon");
      const onlineCard = chat.querySelector('[data-testid="online-recipe-web-m52959"]');
      expect(onlineCard).not.toBeNull();
      expect(onlineCard?.textContent).toContain("Baked Salmon with Fennel");
    } finally {
      mounted.unmount();
    }
  });

  it("answers a free-text diary question without showing recipe cards or sending a search", async () => {
    const food = FOOD_MAP["usda-173904"]!;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      version: 1,
      diary: [{ id: "today-oats", date: todayKey(), foodId: food.id, grams: 100, name: food.name, meal: "breakfast", addedAt: 1 }],
    }));
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const mounted = mount(withProviders(createElement(AskMikeRecipesPanel)));
    try {
      const panel = mounted.host.querySelector('[data-testid="ask-mike-recipes"]')!;
      const input = panel.querySelector<HTMLTextAreaElement>('[aria-label="Talk to Mike"]')!;
      expect(input.placeholder).toBe("Tell Mike what you ate, or ask a question…");
      const setValue = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
      act(() => {
        setValue.call(input, "How much protein did I eat today?");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const chat = document.querySelector('[data-testid="mike-chat-fullscreen"]')!;
      const composer = chat.querySelector<HTMLTextAreaElement>(".mike-ask-input")!;
      expect(composer.value).toBe("How much protein did I eat today?");
      expect(chat.querySelector('button[type="submit"]')?.getAttribute("aria-label")).toBe("Send");
      await act(async () => composer.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
      // Mike now knows the target even without a profile (Today's 2,000 kcal reference set).
      expect(chat.querySelector('[role="log"]')?.textContent).toMatch(/Protein: \d+(?:\.\d+)? g(?: of \d+(?:\.\d+)? g)? today\./);
      expect(chat.querySelector(".mike-ask-suggestions")).toBeNull();
      expect(chat.querySelector(".mike-ask-chips")).toBeNull();
      expect(chat.textContent).not.toMatch(/Apple Intelligence|on-device/i);
      expect(fetchSpy.mock.calls.some(([url]) => /themealdb/.test(String(url)))).toBe(false);
    } finally {
      mounted.unmount();
    }
  });
});

describe("R57 · Apple Intelligence on-device recipe bridge", () => {
  const AI_REPLY =
    "Try a bright lemon tofu bowl with spinach and rice — quick, plant-based and full of flavor.";

  function aiPayload(overrides: Record<string, unknown> = {}) {
    return {
      reply: AI_REPLY,
      searchTerms: ["lemon", "tofu"],
      mealSlot: "dinner",
      customRecipe: {
        title: "Lemon Tofu Rice Bowl",
        prepMinutes: 15,
        ingredients: ["Firm tofu", "Cooked rice", "Lemon", "Baby spinach"],
        steps: [
          "Press and cube the tofu, then pan-fry until golden.",
          "Toss with lemon and spinach and serve over rice.",
        ],
      },
      ...overrides,
    };
  }

  function installAppleIntelligence(options: {
    availability?: unknown;
    availabilityThrows?: boolean;
    generation?: unknown;
    generationThrows?: boolean;
  } = {}) {
    const plugin = {
      checkAvailability: vi.fn(async () => {
        if (options.availabilityThrows) throw new Error("native availability failed");
        return options.availability ?? { available: true };
      }),
      generateRecipeReply: vi.fn(async () => {
        if (options.generationThrows) throw new Error("native generation failed");
        return options.generation ?? aiPayload();
      }),
    };
    vi.stubGlobal("Capacitor", {
      isNativePlatform: () => true,
      getPlatform: () => "ios",
      Plugins: { MikeFoundationModels: plugin },
    });
    return plugin;
  }

  function mockThemealDb() {
    return vi.spyOn(globalThis, "fetch").mockImplementation(async () => ({
      ok: true,
      json: async () => ({
        meals: [
          {
            idMeal: "52802",
            strMeal: "Coconut Tofu Curry",
            strCategory: "Vegetarian",
            strMealThumb: "https://example.com/tofu.jpg",
            strIngredient1: "Firm tofu",
            strMeasure1: "200 g",
            strIngredient2: "Coconut milk",
            strMeasure2: "1 cup",
            strInstructions: "Simmer the tofu with coconut milk and spices until fragrant, then serve over rice.",
          },
        ],
      }),
    }) as unknown as Response);
  }

  async function settle(amount = 8) {
    await act(async () => {
      for (let i = 0; i < amount; i++) await Promise.resolve();
    });
  }

  it("reports web without a bridge and available when the native plugin reports available", async () => {
    delete (globalThis as { Capacitor?: unknown }).Capacitor;
    expect(await checkAppleIntelligenceAvailability()).toEqual({ available: false, reason: "web" });

    installAppleIntelligence();
    expect(await checkAppleIntelligenceAvailability()).toEqual({ available: true, reason: "available" });
  });

  it("honours native reasons and degrades honestly on error or the web platform", async () => {
    installAppleIntelligence({ availability: { available: false, reason: "appleIntelligenceNotEnabled" } });
    expect(await checkAppleIntelligenceAvailability()).toEqual({
      available: false,
      reason: "appleIntelligenceNotEnabled",
    });

    installAppleIntelligence({ availabilityThrows: true });
    expect(await checkAppleIntelligenceAvailability()).toEqual({ available: false, reason: "frameworkUnavailable" });

    vi.stubGlobal("Capacitor", { getPlatform: () => "web", Plugins: { MikeFoundationModels: {} } });
    expect(await checkAppleIntelligenceAvailability()).toEqual({ available: false, reason: "web" });
  });

  it("sanitizes native output, drops malformed drafts and returns null on failure", async () => {
    installAppleIntelligence({
      generation: {
        ...aiPayload(),
        reply: "  Bright   tofu   bowl  ",
        searchTerms: ["LEMON", "", "tofu", "lemon"],
        mealSlot: "brunch",
        customRecipe: { title: "Bad draft", prepMinutes: -5, ingredients: [], steps: [] },
      },
    });
    const result = await generateAppleIntelligenceRecipeReply({
      prompt: "Something with tofu",
      diet: "vegan",
      exclusions: [],
      focusNutrients: [],
    });
    expect(result?.reply).toBe("Bright tofu bowl");
    expect(result?.searchTerms).toEqual(["lemon", "tofu"]);
    expect(result?.mealSlot).toBeUndefined();
    expect(result?.customRecipe).toBeUndefined();

    installAppleIntelligence({ generationThrows: true });
    expect(
      await generateAppleIntelligenceRecipeReply({
        prompt: "Something with tofu",
        diet: "vegan",
        exclusions: [],
        focusNutrients: [],
      }),
    ).toBeNull();

    installAppleIntelligence();
    const controller = new AbortController();
    controller.abort();
    await expect(
      generateAppleIntelligenceRecipeReply({
        prompt: "Something with tofu",
        diet: "vegan",
        exclusions: [],
        focusNutrients: [],
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("uses Apple Intelligence first, merges its search terms and includes a safe AI draft", async () => {
    const plugin = installAppleIntelligence();
    const fetchSpy = mockThemealDb();

    const reply = await askMikeForRecipes({
      prompt: "Something with tofu",
      diet: "vegan",
      exclusions: ["dairy"],
    });

    expect(plugin.generateRecipeReply).toHaveBeenCalled();
    expect(reply.usedAppleIntelligence).toBe(true);
    expect(reply.reply).toContain("bright lemon tofu bowl");
    expect(fetchSpy.mock.calls.some(([input]) => String(input).includes("themealdb.com"))).toBe(true);
    // Apple's term leads TheMealDB lookup, not only our local NLU term.
    expect(fetchSpy.mock.calls.some(([input]) => String(input).includes("search.php?s=lemon"))).toBe(true);
    expect(
      reply.suggestions.some(
        (s) => s.kind === "ai" && s.title === "Lemon Tofu Rice Bowl" && s.sourceName === "Apple Intelligence",
      ),
    ).toBe(true);
    expect(
      reply.suggestions.some((s) => s.kind === "ai" && s.ingredients.includes("Firm tofu") && s.prepMinutes === 15),
    ).toBe(true);
    expect(reply.suggestions.some((s) => s.kind === "online")).toBe(true);
    expect(reply.suggestions.some((s) => s.kind === "curated")).toBe(true);
    expect(reply.suggestions.length).toBeLessThanOrEqual(4);
  });

  it("fail-closed drops an AI draft violating vegan/allergen rules but keeps the reply and safe cards", async () => {
    installAppleIntelligence({
      generation: aiPayload({
        customRecipe: {
          title: "Cheesy Tofu Bake",
          prepMinutes: 20,
          ingredients: ["Firm tofu", "Butter", "Cheddar cheese", "Spinach"],
          steps: ["Melt butter and cheese over the tofu.", "Bake until bubbling."],
        },
      }),
    });
    mockThemealDb();

    const reply = await askMikeForRecipes({
      prompt: "Something with tofu",
      diet: "vegan",
      exclusions: ["dairy"],
    });

    expect(reply.usedAppleIntelligence).toBe(true);
    expect(reply.reply).toContain("bright lemon tofu bowl");
    expect(reply.suggestions.some((s) => s.kind === "ai")).toBe(false);
    expect(reply.suggestions.some((s) => s.kind === "online")).toBe(true);
    expect(reply.suggestions.some((s) => s.kind === "curated")).toBe(true);
  });

  it("falls back to local NLU + TheMealDB when Apple Intelligence fails at runtime", async () => {
    installAppleIntelligence({ generationThrows: true });
    const fetchSpy = mockThemealDb();

    const reply = await askMikeForRecipes({
      prompt: "Something with tofu",
      diet: "vegan",
      exclusions: [],
    });

    expect(fetchSpy).toHaveBeenCalled();
    expect(fetchSpy.mock.calls.some(([input]) => String(input).includes("themealdb.com"))).toBe(true);
    expect(reply.usedAppleIntelligence).toBeUndefined();
    expect(reply.usedCloudAi).toBe(false);
    expect(reply.searchedOnline).toBe(true);
    expect(reply.suggestions.length).toBeGreaterThan(0);
    expect(reply.reply).toContain("USDA-verified");

    // An availability failure is equally non-fatal.
    installAppleIntelligence({ availabilityThrows: true });
    await expect(
      askMikeForRecipes({ prompt: "Something with tofu", diet: "vegan", exclusions: [] }),
    ).resolves.toBeDefined();
  });

  it("renders Mike’s recipe drafts without model branding and carries recent conversation", async () => {
    const plugin = installAppleIntelligence();
    mockThemealDb([]);
    const mounted = mount(withProviders(createElement(AskMikeRecipesPanel)));
    try {
      await settle(4);
      const panel = mounted.host.querySelector('[data-testid="ask-mike-recipes"]')!;
      expect(panel.querySelector('[data-testid="mike-apple-intelligence-badge"]')).toBeNull();
      expect(panel.textContent).not.toMatch(/Apple Intelligence|on-device/i);

      const input = panel.querySelector<HTMLTextAreaElement>(".mike-ask-input")!;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
      act(() => {
        setter.call(input, "Dinner idea with tofu");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const chat = document.querySelector('[data-testid="mike-chat-fullscreen"]')!;
      await act(async () => {
        chat.querySelector<HTMLButtonElement>(".mike-ask-submit")!.click();
        for (let i = 0; i < 8; i++) await Promise.resolve();
      });

      const card = chat.querySelector<HTMLElement>('[data-testid^="ai-recipe-"]')!;
      expect(card).not.toBeNull();
      expect(card.querySelector("img")).toBeNull();
      expect(card.textContent).toContain("Mike's idea");
      expect(card.textContent).toContain("Lemon Tofu Rice Bowl");
      expect(card.textContent).toContain("15 min");

      act(() => card.querySelector<HTMLButtonElement>("button.mike-suggestion-trigger")!.click());
      expect(card.querySelector('[data-testid="recipe-macros-grid"]')?.textContent).toContain("Calories—");
      expect(card.querySelector<HTMLDetailsElement>("details.mike-recipe-steps-disclosure")?.open).toBe(false);
      expect(card.textContent).toContain("Find foods to log");
      expect(chat.textContent).not.toMatch(/Apple Intelligence|on-device/i);

      act(() => {
        const composer = chat.querySelector<HTMLTextAreaElement>(".mike-ask-input")!;
        setter.call(composer, "Another tofu idea");
        composer.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const submit = chat.querySelector<HTMLButtonElement>(".mike-ask-submit")!;
      await act(async () => {
        submit.click();
        for (let i = 0; i < 8; i++) await Promise.resolve();
      });

      expect(plugin.generateRecipeReply).toHaveBeenCalledTimes(2);
      expect(plugin.generateRecipeReply.mock.calls[1]?.[0]?.history).toEqual([
        { role: "user", text: "Dinner idea with tofu" },
        { role: "mike", text: AI_REPLY },
      ]);
    } finally {
      mounted.unmount();
    }
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * R59 regressions — fail-closed allergens, on-device AI safety/timeouts and
 * the Ask Mike / age-picker UI fixes. Every case is deliberately small and
 * fast: pure detector calls, one mocked bridge, or one mounted panel.
 * ──────────────────────────────────────────────────────────────────────────── */
describe("R59 · fail-closed detection, Apple Intelligence safety and Ask Mike UI", () => {
  const SAFE_AI_REPLY =
    "On-device idea: a bright lemon tofu bowl with spinach and rice — quick, plant-based and full of flavor.";
  const TOFU_DRAFT = {
    title: "Lemon Tofu Rice Bowl",
    prepMinutes: 15,
    ingredients: ["Firm tofu", "Cooked rice", "Lemon", "Baby spinach"],
    steps: [
      "Press and cube the tofu, then pan-fry until golden.",
      "Toss with lemon and spinach and serve over rice.",
    ],
  };
  const COCONUT_TOFU_MEAL = {
    idMeal: "52802",
    strMeal: "Coconut Tofu Curry",
    strCategory: "Vegetarian",
    strMealThumb: "https://example.com/tofu.jpg",
    strIngredient1: "Firm tofu",
    strIngredient2: "Coconut milk",
    strMeasure1: "200 g",
    strMeasure2: "1 cup",
    strInstructions: "Simmer the tofu with coconut milk and spices until fragrant, then serve over rice.",
  };

  function installAi(
    overrides: { availability?: unknown; generation?: unknown } = {},
  ) {
    const plugin = {
      availability: vi.fn(async () => overrides.availability ?? { available: true }),
      generateRecipeReply: vi.fn(async () =>
        overrides.generation ?? { reply: SAFE_AI_REPLY, searchTerms: ["lemon", "tofu"], customRecipe: TOFU_DRAFT },
      ),
    };
    vi.stubGlobal("Capacitor", {
      isNativePlatform: () => true,
      getPlatform: () => "ios",
      Plugins: { MikeFoundationModels: plugin },
    });
    return plugin;
  }

  function mockThemealDb(meals: unknown[] = [COCONUT_TOFU_MEAL]) {
    return vi.spyOn(globalThis, "fetch").mockImplementation(async () => ({
      ok: true,
      json: async () => ({ meals }),
    }) as unknown as Response);
  }

  async function settle(amount = 8) {
    await act(async () => {
      for (let i = 0; i < amount; i++) await Promise.resolve();
    });
  }

  it("P0-1 · plural meats, fish and chestnuts are detected and fail closed", () => {
    // One shared detector: plurals and spaced compound names must not slip through.
    expect(inferTextExclusionTags("meatballs")).toContain("meat");
    expect(inferTextExclusionTags("sausages")).toContain("meat");
    expect(inferTextExclusionTags("hot dog")).toContain("meat");
    expect(inferTextExclusionTags("smoked mussels")).toContain("fish");
    expect(inferTextExclusionTags("clams")).toContain("fish");
    expect(inferTextExclusionTags("scallops")).toContain("fish");
    expect(inferTextExclusionTags("sardines")).toContain("fish");
    expect(inferTextExclusionTags("chestnuts")).toContain("treeNuts");

    // Neutral category so the ingredient alone decides the fail-closed outcome.
    expect(onlineRecipeMatchesPreferences("Meatball soup", "Recipe", ["meatballs"], "vegetarian", [])).toBe(false);
    expect(onlineRecipeMatchesPreferences("Sausage bake", "Recipe", ["sausages"], "vegetarian", [])).toBe(false);
    expect(onlineRecipeMatchesPreferences("Hot dog", "Recipe", ["hot dog"], "vegetarian", [])).toBe(false);
    expect(onlineRecipeMatchesPreferences("Mussel dish", "Recipe", ["smoked mussels"], "none", ["fish"])).toBe(false);
    expect(onlineRecipeMatchesPreferences("Clam bake", "Recipe", ["clams"], "none", ["fish"])).toBe(false);
    expect(onlineRecipeMatchesPreferences("Scallop plate", "Recipe", ["scallops"], "none", ["fish"])).toBe(false);
    expect(onlineRecipeMatchesPreferences("Sardine toast", "Recipe", ["sardines"], "none", ["fish"])).toBe(false);
    expect(onlineRecipeMatchesPreferences("Chestnut cake", "Recipe", ["chestnuts"], "none", ["treeNuts"])).toBe(false);
  });

  it("P0-2 · pesto is both dairy and tree nuts, and is rejected for either plus vegan", () => {
    expect(inferTextExclusionTags("3 tbsp basil pesto")).toEqual(expect.arrayContaining(["dairy", "treeNuts"]));
    expect(onlineRecipeMatchesPreferences("Green bowl", "Recipe", ["3 tbsp basil pesto"], "none", ["dairy"])).toBe(false);
    expect(onlineRecipeMatchesPreferences("Green bowl", "Recipe", ["3 tbsp basil pesto"], "vegan", [])).toBe(false);
    expect(onlineRecipeMatchesPreferences("Green bowl", "Recipe", ["3 tbsp basil pesto"], "none", ["treeNuts"])).toBe(false);
  });

  it("P0-3 / P2-23 · mixed lines still fail while safe homonyms never falsely trigger", () => {
    // Category-specific stripping: coconut milk is removed, but butter survives.
    expect(inferTextExclusionTags("Simmer with butter and coconut milk")).toContain("dairy");
    expect(
      onlineRecipeMatchesPreferences("Curry", "Recipe", ["Simmer with butter and coconut milk"], "none", ["dairy"]),
    ).toBe(false);

    expect(inferTextExclusionTags("coconut yoghurt")).not.toContain("dairy");
    expect(inferTextExclusionTags("cream of tartar")).not.toContain("dairy");
    expect(inferTextExclusionTags("water chestnuts")).not.toContain("treeNuts");
    expect(inferTextExclusionTags("rice flour")).not.toContain("gluten");

    expect(onlineRecipeMatchesPreferences("Safe bowl", "Recipe", ["coconut yoghurt"], "none", ["dairy"])).toBe(true);
    expect(onlineRecipeMatchesPreferences("Safe bowl", "Recipe", ["cream of tartar"], "none", ["dairy"])).toBe(true);
    expect(onlineRecipeMatchesPreferences("Safe bowl", "Recipe", ["water chestnuts"], "none", ["treeNuts"])).toBe(true);
    expect(onlineRecipeMatchesPreferences("Safe bowl", "Recipe", ["rice flour"], "none", ["gluten"])).toBe(true);
  });

  it("P0-4 · unsafe AI prose is replaced with a safe summary that discloses filtered preferences", async () => {
    installAi({
      generation: {
        reply: "Finish with butter and honey for richness.",
        searchTerms: ["tofu"],
        customRecipe: TOFU_DRAFT,
      },
    });
    mockThemealDb();

    const reply = await askMikeForRecipes({
      prompt: "Something with tofu",
      diet: "vegan",
      exclusions: ["dairy"],
    });

    expect(reply.usedAppleIntelligence).toBe(true);
    expect(reply.reply).not.toContain("butter");
    expect(reply.reply).not.toContain("honey");
    expect(reply.reply).toMatch(/clear your filters/);
    expect(reply.reply).toContain("Filtered for your vegan, dairy-free preferences.");
  });

  it("P1-6 · a hanging availability call times out to modelNotReady", async () => {
    vi.stubGlobal("Capacitor", {
      isNativePlatform: () => true,
      getPlatform: () => "ios",
      Plugins: {
        MikeFoundationModels: {
          availability: vi.fn(() => new Promise(() => {})),
        },
      },
    });

    await expect(checkAppleIntelligenceAvailability({ timeoutMs: 25 })).resolves.toEqual({
      available: false,
      reason: "modelNotReady",
    });
  });

  it("P1-11 · a real UNAVAILABLE error never retries alias availability methods", async () => {
    const availability = vi.fn(async () => {
      const err = new Error("UNAVAILABLE") as Error & { code: string };
      err.code = "UNAVAILABLE";
      throw err;
    });
    const checkAvailability = vi.fn(async () => ({ available: true }));
    const getAvailability = vi.fn(async () => ({ available: true }));
    vi.stubGlobal("Capacitor", {
      isNativePlatform: () => true,
      getPlatform: () => "ios",
      Plugins: { MikeFoundationModels: { availability, checkAvailability, getAvailability } },
    });

    await expect(checkAppleIntelligenceAvailability()).resolves.toEqual({
      available: false,
      reason: "frameworkUnavailable",
    });
    expect(availability).toHaveBeenCalledTimes(1);
    expect(checkAvailability).not.toHaveBeenCalled();
    expect(getAvailability).not.toHaveBeenCalled();
  });

  it("P1-7 · aborting an in-flight generation cancels it on the native bridge", async () => {
    const cancelGeneration = vi.fn(async () => undefined);
    const generateRecipeReply = vi.fn(() => new Promise<unknown>(() => {}));
    vi.stubGlobal("Capacitor", {
      isNativePlatform: () => true,
      getPlatform: () => "ios",
      Plugins: { MikeFoundationModels: { generateRecipeReply, cancelGeneration } },
    });

    const controller = new AbortController();
    const pending = generateAppleIntelligenceRecipeReply({
      prompt: "Something with tofu",
      diet: "vegan",
      exclusions: [],
      focusNutrients: [],
      signal: controller.signal,
    });
    expect(generateRecipeReply).toHaveBeenCalledTimes(1);
    expect(cancelGeneration).not.toHaveBeenCalled();

    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(cancelGeneration).toHaveBeenCalledTimes(1);
  });

  it("P1-8 · the user's meal slot wins over Apple Intelligence's guess", async () => {
    installAi({ generation: { reply: SAFE_AI_REPLY, searchTerms: ["tofu"], mealSlot: "dinner" } });
    mockThemealDb();

    const reply = await askMikeForRecipes({ prompt: "breakfast ideas", diet: "none", exclusions: [] });
    const curated = reply.suggestions.filter((s) => s.kind === "curated");
    expect(curated.length).toBeGreaterThan(0);
    for (const suggestion of curated) {
      if (suggestion.kind === "curated") expect(suggestion.evaluated.recipe.meal).toBe("breakfast");
    }
  });

  it("P1-10 · quick prompts drop style/duration tokens and fall back to a safe category lookup", async () => {
    expect(parseRecipeIntent("High-protein dinner").searchTerms).toEqual([]);
    expect(parseRecipeIntent("Quick 10-min breakfast").searchTerms).toEqual([]);
    expect(parseRecipeIntent("High-protein dinner").highProtein).toBe(true);
    expect(parseRecipeIntent("Quick 10-min breakfast").quickOnly).toBe(true);

    const chickenMeal = {
      idMeal: "53006",
      strMeal: "Lemon Herb Chicken",
      strCategory: "Chicken",
      strMealThumb: "https://example.com/chicken.jpg",
      strIngredient1: "Chicken breast",
      strIngredient2: "Lemon",
      strMeasure1: "200 g",
      strMeasure2: "1",
      strInstructions: "Season the chicken with lemon and herbs, then roast until golden and serve warm.",
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("filter.php?c=Chicken")) {
        return { ok: true, json: async () => ({ meals: [{ idMeal: "53006" }] }) } as unknown as Response;
      }
      if (url.includes("lookup.php?i=53006")) {
        return { ok: true, json: async () => ({ meals: [chickenMeal] }) } as unknown as Response;
      }
      return { ok: true, json: async () => ({ meals: [] }) } as unknown as Response;
    });

    const reply = await askMikeForRecipes({ prompt: "High-protein dinner", diet: "none", exclusions: [] });
    expect(fetchSpy.mock.calls.some(([input]) => String(input).includes("filter.php?c=Chicken"))).toBe(true);
    expect(reply.suggestions.length).toBeGreaterThanOrEqual(2);
    expect(reply.suggestions.every((item) => item.kind === "curated" && item.evaluated.protein >= 20)).toBe(true);
  });

  it("Age 18+ · typed age input validates 18..120 bounds and allows clearing", () => {
    const mounted = mount(withProviders(createElement(NutritionSetup, { onFinish: () => {} })));
    try {
      const ageInput = mounted.host.querySelector<HTMLInputElement>('input#ns-age[data-testid="ns-age-input"]')!;
      expect(ageInput).not.toBeNull();
      expect(ageInput.min).toBe("18");
      expect(ageInput.max).toBe("120");

      const setInput = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      act(() => {
        setInput.call(ageInput, "17");
        ageInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      act(() => mounted.host.querySelector<HTMLButtonElement>('[data-testid="ns-about-continue"]')!.click());
      expect(mounted.host.querySelector('[role="alert"]')?.textContent).toContain("18");

      act(() => {
        setInput.call(ageInput, "25");
        ageInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(mounted.host.querySelector('[role="alert"]')).toBeNull();
      expect(ageInput.value).toBe("25");

      act(() => {
        setInput.call(ageInput, "");
        ageInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(ageInput.value).toBe("");
    } finally {
      mounted.unmount();
    }
  });

  it("Ask Mike · Stop aborts a pending query without an error message", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal ?? null;
          if (signal?.aborted) {
            reject(new DOMException("Aborted", "AbortError"));
            return;
          }
          signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
        }),
    );
    const mounted = mount(withProviders(createElement(AskMikeRecipesPanel)));
    try {
      const panel = mounted.host.querySelector('[data-testid="ask-mike-recipes"]')!;
      const input = panel.querySelector<HTMLTextAreaElement>(".mike-ask-input")!;
      const setVal = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
      act(() => {
        setVal.call(input, "High-protein dinner");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const chat = document.querySelector('[data-testid="mike-chat-fullscreen"]')!;
      await act(async () => {
        chat.querySelector<HTMLButtonElement>(".mike-ask-submit")!.click();
        await Promise.resolve();
        await Promise.resolve();
      });
      const cancel = chat.querySelector<HTMLButtonElement>('[data-testid="ask-mike-cancel"]')!;
      expect(cancel).not.toBeNull();
      expect(cancel.textContent).toContain("Stop");
      const thoughtToggle = chat.querySelector<HTMLButtonElement>('[data-testid="mike-brain-thoughts-toggle"]')!;
      expect(thoughtToggle.getAttribute("aria-expanded")).toBe("false");
      expect(thoughtToggle.querySelectorAll(".mike-brain-thought-latest")).toHaveLength(1);
      expect(chat.querySelector(".mike-brain-thoughts-all")).toBeNull();
      act(() => thoughtToggle.click());
      expect(thoughtToggle.getAttribute("aria-expanded")).toBe("true");
      expect(chat.querySelectorAll(".mike-brain-thoughts-all li").length).toBeGreaterThan(1);
      act(() => thoughtToggle.click());
      expect(chat.querySelector(".mike-brain-thoughts-all")).toBeNull();

      await act(async () => {
        cancel.click();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(chat.querySelector('[data-testid="ask-mike-cancel"]')).toBeNull();
      expect(chat.querySelector<HTMLTextAreaElement>(".mike-ask-input")!.disabled).toBe(false);
      expect(chat.textContent).not.toContain("I couldn't finish that reply");
    } finally {
      mounted.unmount();
    }
  });

  it("Ask Mike · keeps model availability out of the chat interface", async () => {
    installAi({ availability: { available: false, reason: "modelNotReady" } });
    const mounted = mount(withProviders(createElement(AskMikeRecipesPanel)));
    try {
      await settle(4);
      const panel = mounted.host.querySelector('[data-testid="ask-mike-recipes"]')!;
      expect(panel.querySelector('[data-testid="mike-apple-intelligence-badge"]')).toBeNull();
      expect(panel.textContent).not.toMatch(/Apple Intelligence|on-device/i);
      expect(panel.textContent).toContain("Talk to Mike");
    } finally {
      mounted.unmount();
    }
  });

  it("Ask Mike · Find ingredients in Diary navigates to search with the pre-filled ingredient", async () => {
    mockThemealDb();

    function SearchProbe() {
      const { state } = useAppState();
      return createElement("div", {
        "data-testid": "search-probe",
        "data-open": String(state.search.open),
        "data-query": state.search.query,
      });
    }

    const mounted = mount(
      withProviders(createElement("div", null, createElement(AskMikeRecipesPanel), createElement(SearchProbe))),
    );
    try {
      const panel = mounted.host.querySelector('[data-testid="ask-mike-recipes"]')!;
      const input = panel.querySelector<HTMLTextAreaElement>(".mike-ask-input")!;
      const setVal = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
      act(() => {
        setVal.call(input, "Something with tofu");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const chat = document.querySelector('[data-testid="mike-chat-fullscreen"]')!;
      await act(async () => {
        chat.querySelector<HTMLButtonElement>(".mike-ask-submit")!.click();
        for (let i = 0; i < 8; i++) await Promise.resolve();
      });

      const card = chat.querySelector<HTMLElement>('[data-testid="online-recipe-web-m52802"]')!;
      expect(card).not.toBeNull();
      await act(async () => {
        card.querySelector<HTMLButtonElement>("button.mike-suggestion-trigger")!.click();
      });
      const findButton = card.querySelector<HTMLButtonElement>('[data-testid^="suggestion-find-"]')!;
      expect(findButton).not.toBeNull();
      expect(findButton.textContent).toContain("Find foods to log");

      await act(async () => findButton.click());
      const probe = mounted.host.querySelector<HTMLElement>('[data-testid="search-probe"]')!;
      expect(probe.dataset.open).toBe("true");
      expect(probe.dataset.query).toBe("Firm tofu");
    } finally {
      mounted.unmount();
    }
  });

  it("Ask Mike · suggestion triggers contain no block-level HTML descendants", async () => {
    installAi();
    mockThemealDb();
    const mounted = mount(withProviders(createElement(AskMikeRecipesPanel)));
    try {
      await settle(4);
      const input = mounted.host.querySelector<HTMLTextAreaElement>(".mike-ask-input")!;
      const setVal = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
      act(() => {
        setVal.call(input, "High-protein dinner");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const chat = document.querySelector('[data-testid="mike-chat-fullscreen"]')!;
      await act(async () => {
        chat.querySelector<HTMLButtonElement>(".mike-ask-submit")!.click();
        for (let i = 0; i < 8; i++) await Promise.resolve();
      });

      const triggers = Array.from(
        chat.querySelectorAll<HTMLButtonElement>("button.mike-suggestion-trigger"),
      );
      expect(triggers.length).toBeGreaterThan(0);
      for (const button of triggers) {
        expect(button.querySelector("div, h3, h4, p"), `block-level child in ${button.className}`).toBeNull();
      }
    } finally {
      mounted.unmount();
    }
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * R60 regressions — the seven verified Round 2 defects:
 *   P1-1 online/cloud recipes must be screened in their COOKING STEPS too,
 *   P1-2 real TheMealDB allergen/diet keyword gaps (and no bare "mince"),
 *   P2-1 the cloud proxy prose is screened exactly like the on-device prose,
 *   P2-2 a dead network must report onlineError instead of "nothing matched",
 *   P2-3 a new dish must not inherit the previous turn's meal slot,
 *   P2-4 prose negations ("no dairy") are honoured, real allergens are not,
 *   P2-5 safe phrases must never eat a real allergen.
 * ──────────────────────────────────────────────────────────────────────────── */
describe("R60 · allergen/diet safety, online search and multi-turn quality", () => {
  const SAFE_REPLY =
    "On-device idea: a bright lemon tofu bowl with spinach and rice — quick, plant-based and full of flavor.";

  function installAi(generation: unknown) {
    const plugin = {
      availability: vi.fn(async () => ({ available: true })),
      generateRecipeReply: vi.fn(async () => generation),
    };
    vi.stubGlobal("Capacitor", {
      isNativePlatform: () => true,
      getPlatform: () => "ios",
      Plugins: { MikeFoundationModels: plugin },
    });
    return plugin;
  }

  function mockThemealDb(meals: unknown[] = []) {
    return vi.spyOn(globalThis, "fetch").mockImplementation(async () => ({
      ok: true,
      json: async () => ({ meals }),
    }) as unknown as Response);
  }

  /* ── P1-1 · cooking steps are screened too ─────────────────────────────── */

  it("P1-1 · an allergen that appears ONLY in the cooking steps fails closed", () => {
    // "butter" only in the method.
    expect(
      onlineRecipeMatchesPreferences(
        "Brown Rolls",
        "Miscellaneous",
        ["Strong flour", "Yeast", "Salt"],
        "none",
        ["dairy"],
        ["Melt butter over the hot rolls and serve warm."],
      ),
    ).toBe(false);
    // "pine nuts" + Worcestershire sauce only in the method.
    expect(
      onlineRecipeMatchesPreferences(
        "Garden Salad",
        "Salad",
        ["Lettuce", "Cucumber", "Tomato"],
        "none",
        ["treeNuts"],
        ["Scatter toasted pine nuts and drizzle with Worcestershire sauce."],
      ),
    ).toBe(false);
    // "Worcestershire sauce" is fish (anchovies) — only in the method.
    expect(
      onlineRecipeMatchesPreferences(
        "Roast Dinner",
        "Beef",
        ["Potatoes", "Carrots", "Beef"],
        "none",
        ["fish"],
        ["Pour Worcestershire sauce over the beef before serving."],
      ),
    ).toBe(false);
    // "almonds" + honey only in the method — never vegan.
    expect(
      onlineRecipeMatchesPreferences(
        "Fruit Plate",
        "Dessert",
        ["Apple", "Pear", "Orange"],
        "vegan",
        [],
        ["Top with chopped almonds and a drizzle of honey."],
      ),
    ).toBe(false);

    // Zero parseable ingredients ALWAYS fails closed, even with steps.
    expect(
      onlineRecipeMatchesPreferences("Mystery Dish", "Recipe", [], "none", [], [
        "Melt butter over the top and serve warm.",
      ]),
    ).toBe(false);
    expect(
      onlineRecipeMatchesPreferences("Mystery Dish", "Recipe", [], "none", [], []),
    ).toBe(false);
  });

  it("P1-1 · a TheMealDB meal whose instructions hide an allergen is dropped", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("search.php")) {
        return {
          ok: true,
          json: async () => ({
            meals: [
              {
                idMeal: "53001",
                strMeal: "Buttered Rolls",
                strCategory: "Miscellaneous",
                strMealThumb: "https://example.com/rolls.jpg",
                strIngredient1: "Strong flour",
                strMeasure1: "500 g",
                strIngredient2: "Yeast",
                strMeasure2: "7 g",
                strInstructions: "Melt butter over the hot rolls, then dust with flour and serve.",
              },
            ],
          }),
        } as unknown as Response;
      }
      return { ok: true, json: async () => ({ meals: [] }) } as unknown as Response;
    });

    const reply = await askMikeForRecipes({
      prompt: "flour rolls",
      diet: "none",
      exclusions: ["dairy"],
    });

    expect(fetchSpy.mock.calls.some(([input]) => String(input).includes("themealdb.com"))).toBe(true);
    expect(reply.suggestions.some((s) => s.kind === "online" && s.title === "Buttered Rolls")).toBe(false);
  });

  /* ── P1-2 · real TheMealDB keyword gaps ────────────────────────────────── */

  it("P1-2 · real TheMealDB ingredients are tagged and the bare word mince is not meat", () => {
    expect(inferTextExclusionTags("Mincemeat")).toContain("meat");
    expect(inferTextExclusionTags("Gelatine Leafs")).toContain("meat");
    expect(inferTextExclusionTags("Beef Tallow")).toContain("meat");
    expect(inferTextExclusionTags("Codfish Bulljaw")).toContain("fish");
    expect(inferTextExclusionTags("Monkfish")).toContain("fish");
    expect(inferTextExclusionTags("Hake")).toContain("fish");
    expect(inferTextExclusionTags("Phyllo Dough")).toContain("gluten");
    expect(inferTextExclusionTags("Maria Cookies")).toContain("gluten");
    expect(inferTextExclusionTags("Egg Roll Wrappers")).toEqual(expect.arrayContaining(["eggs", "gluten"]));

    // Goat dairy is dairy (vegetarian-safe), never meat — goat curry is meat.
    const goatCheese = inferTextExclusionTags("Goat's Cheese");
    expect(goatCheese).toContain("dairy");
    expect(goatCheese).not.toContain("meat");
    expect(inferTextExclusionTags("Goat Curry")).toContain("meat");

    // "mince" alone is an ordinary word, not meat.
    expect(inferTextExclusionTags("Mince Pies")).not.toContain("meat");
    expect(inferTextExclusionTags("Minced Garlic")).not.toContain("meat");
    // ...but real minced meat still is.
    expect(inferTextExclusionTags("Minced beef")).toContain("meat");

    // Filters see the new keywords.
    expect(
      onlineRecipeMatchesPreferences("Mince Pies", "Dessert", ["Plain flour", "Butter", "Sugar"], "vegetarian", []),
    ).toBe(true);
    expect(
      onlineRecipeMatchesPreferences("Mincemeat Pie", "Pork", ["Mincemeat", "Pastry"], "vegetarian", []),
    ).toBe(false);
    expect(
      onlineRecipeMatchesPreferences("Codfish Bulljaw", "Fish", ["Codfish", "Butter"], "none", ["fish"]),
    ).toBe(false);
    expect(
      onlineRecipeMatchesPreferences("Maria Cookies", "Dessert", ["Maria Cookies", "Butter"], "none", ["gluten"]),
    ).toBe(false);
    expect(
      onlineRecipeMatchesPreferences("Phyllo Rolls", "Dessert", ["Phyllo Dough", "Sugar"], "none", ["gluten"]),
    ).toBe(false);
  });

  it("P1-2 · recommendations.matchesPreferences blocks honey for a vegan", () => {
    const honeyFood: Food = {
      id: "test-honey-granola",
      name: "Honey Granola",
      source: "usda",
      per100g: { energy: 400 },
      servings: [{ label: "100 g", grams: 100 }],
      ingredients: "Rolled oats, honey",
    };
    expect(matchesPreferences(honeyFood, "vegan", [])).toBe(false);
    expect(matchesPreferences(honeyFood, "none", [])).toBe(true);
    expect(matchesPreferences(honeyFood, "vegetarian", [])).toBe(true);
  });

  /* ── P2-5 · safe phrases never eat a real allergen ─────────────────────── */

  it("P2-5 · safe phrases no longer create false positives or bypass holes", () => {
    // Gluten-free compounds are consumed whole.
    expect(inferTextExclusionTags("gluten free almond flour")).not.toContain("gluten");
    expect(inferTextExclusionTags("gluten-free all-purpose flour")).not.toContain("gluten");
    expect(inferTextExclusionTags("gluten-free soy sauce")).not.toContain("gluten");
    expect(inferTextExclusionTags("gluten-free bread crumbs")).not.toContain("gluten");
    expect(inferTextExclusionTags("gluten-free cookies")).not.toContain("gluten");
    expect(inferTextExclusionTags("gluten-free pasta")).not.toContain("gluten");
    expect(inferTextExclusionTags("rice cake")).not.toContain("gluten");
    expect(inferTextExclusionTags("puffed rice cakes")).not.toContain("gluten");

    // Plant / dairy-free replacements.
    expect(inferTextExclusionTags("plant based milk")).not.toContain("dairy");
    expect(inferTextExclusionTags("dairy free ice cream")).not.toContain("dairy");
    const cashew = inferTextExclusionTags("cashew sour cream");
    expect(cashew).not.toContain("dairy");
    expect(cashew).toContain("treeNuts");

    // …but real allergens still fail closed.
    expect(inferTextExclusionTags("gluten-free pasta with wheat bread")).toContain("gluten");
    expect(inferTextExclusionTags("Simmer with butter and coconut milk")).toContain("dairy");
    expect(inferTextExclusionTags("gluten free")).not.toContain("gluten");
    expect(
      onlineRecipeMatchesPreferences("Safe bowl", "Recipe", ["gluten free almond flour"], "none", ["gluten"]),
    ).toBe(true);
    expect(
      onlineRecipeMatchesPreferences("Unsafe bowl", "Recipe", ["gluten-free pasta with wheat bread"], "none", [
        "gluten",
      ]),
    ).toBe(false);
  });

  /* ── P2-4 · prose negations ────────────────────────────────────────────── */

  it("P2-4 · prose negations are honoured, real allergens are never talked away", () => {
    // Helpful prose that explains the exclusion is KEPT.
    expect(
      textViolatesPreferences(
        "Since you avoid meat, this chickpea and spinach bowl is a great fit.",
        "vegetarian",
        [],
      ),
    ).toBe(false);
    expect(
      textViolatesPreferences("No dairy needed - just olive oil, lemon and a little garlic.", "none", [
        "dairy",
      ]),
    ).toBe(false);
    expect(
      textViolatesPreferences("Without meat or dairy, try roasted chickpeas.", "vegan", []),
    ).toBe(false);

    // A real allergen later in the same sentence still fails closed.
    expect(
      textViolatesPreferences("No dairy, finish with butter and honey.", "vegan", ["dairy"]),
    ).toBe(true);
    expect(
      textViolatesPreferences("Since you avoid meat, try chicken soup.", "vegetarian", []),
    ).toBe(true);
    expect(
      textViolatesPreferences("No nuts, but use almonds and cashews.", "none", ["treeNuts"]),
    ).toBe(true);
  });

  /* ── P2-1 · the cloud proxy is screened like the on-device reply ────────── */

  it("P2-1 · unsafe cloud prose is replaced and a cloud allergen in the steps is dropped", async () => {
    const previous = process.env.VITE_RECIPE_AI_URL;
    process.env.VITE_RECIPE_AI_URL = "https://example.com/recipe-ai";
    try {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes("recipe-ai")) {
          return {
            ok: true,
            json: async () => ({
              reply: "Finish with butter and honey for richness.",
              recipes: [
                {
                  kind: "online",
                  id: "cloud-1",
                  title: "Cloud Chicken Bake",
                  image: "https://example.com/1.jpg",
                  category: "Chicken",
                  ingredients: ["Chicken breast", "Rosemary"],
                  steps: ["Roast until golden and rest before slicing."],
                  sourceName: "Cloud",
                },
                {
                  kind: "online",
                  id: "cloud-2",
                  title: "Cloud Garden Salad",
                  image: "https://example.com/2.jpg",
                  category: "Salad",
                  ingredients: ["Lettuce", "Cucumber"],
                  steps: ["Toast pine nuts and drizzle with Worcestershire sauce."],
                  sourceName: "Cloud",
                },
              ],
            }),
          } as unknown as Response;
        }
        return { ok: true, json: async () => ({ meals: [] }) } as unknown as Response;
      });

      const reply = await askMikeForRecipes({
        prompt: "Something with tofu",
        diet: "vegan",
        exclusions: ["dairy"],
      });

      expect(reply.usedCloudAi).toBe(true);
      expect(reply.reply).not.toContain("butter");
      expect(reply.reply).not.toContain("honey");
      expect(reply.reply).toMatch(/that clear(?:s)? your filters|could not find anything that clears/);
      expect(reply.reply).toContain("Filtered for your vegan, dairy-free preferences.");
      // Chicken (vegan) and the steps-only nut/fish allergen are both dropped.
      expect(reply.suggestions.some((s) => s.kind === "online" && s.title === "Cloud Chicken Bake")).toBe(false);
      expect(reply.suggestions.some((s) => s.kind === "online" && s.title === "Cloud Garden Salad")).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.VITE_RECIPE_AI_URL;
      else process.env.VITE_RECIPE_AI_URL = previous;
    }
  });

  /* ── P2-2 · a dead network reports onlineError ─────────────────────────── */

  it("P2-2 · a dead network reports onlineError and the honest offline reply", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    const offline = await askMikeForRecipes({
      prompt: "Something with tofu",
      diet: "vegan",
      exclusions: ["dairy"],
    });
    expect(offline.onlineError).toBe(true);
    expect(offline.reply).toContain("Online search is offline right now");

    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () => ({ ok: false, status: 500 }) as unknown as Response,
    );
    const serverError = await askMikeForRecipes({
      prompt: "Something with tofu",
      diet: "vegan",
      exclusions: ["dairy"],
    });
    expect(serverError.onlineError).toBe(true);
    expect(serverError.reply).toContain("Online search is offline right now");
  });

  it("P2-2 · a working lookup that simply finds nothing is NOT reported as an outage", async () => {
    mockThemealDb([]);
    const reply = await askMikeForRecipes({
      prompt: "Something with tofu",
      diet: "vegan",
      exclusions: ["dairy"],
    });
    expect(reply.onlineError).toBe(false);
    expect(reply.reply).not.toContain("Online search is offline right now");
  });

  it("P2-2 · the on-device branch also reports the outage when the live lookup dies", async () => {
    installAi({ reply: SAFE_REPLY, searchTerms: ["tofu"] });
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));

    const reply = await askMikeForRecipes({
      prompt: "Something with tofu",
      diet: "vegan",
      exclusions: ["dairy"],
    });

    expect(reply.usedAppleIntelligence).toBe(true);
    expect(reply.onlineError).toBe(true);
  });

  /* ── P2-3 · multi-turn meal-slot inheritance ───────────────────────────── */

  it("P2-3 · a new dish does not inherit the previous slot, a real follow-up does", async () => {
    const history = [{ role: "user" as const, text: "breakfast ideas" }];

    // A brand-new dish: no inheritance, and Apple Intelligence's slot wins.
    installAi({ reply: SAFE_REPLY, searchTerms: ["soup"], mealSlot: "lunch" });
    mockThemealDb();
    const newDish = await askMikeForRecipes({
      prompt: "chicken soup",
      diet: "none",
      exclusions: [],
      history,
    });
    const newDishCurated = newDish.suggestions.filter((s) => s.kind === "curated");
    expect(newDishCurated.length).toBeGreaterThan(0);
    for (const item of newDishCurated) {
      if (item.kind === "curated") expect(item.evaluated.recipe.meal).toBe("lunch");
    }

    // A real follow-up ("make it quicker") keeps the previous slot.
    installAi({ reply: SAFE_REPLY, searchTerms: ["quicker"] });
    mockThemealDb();
    const followUp = await askMikeForRecipes({
      prompt: "make it quicker",
      diet: "none",
      exclusions: [],
      history,
    });
    const followUpCurated = followUp.suggestions.filter((s) => s.kind === "curated");
    expect(followUpCurated.length).toBeGreaterThan(0);
    for (const item of followUpCurated) {
      if (item.kind === "curated") expect(item.evaluated.recipe.meal).toBe("breakfast");
    }

    // A goal-only follow-up ("high protein") keeps the previous slot too.
    installAi({ reply: SAFE_REPLY, searchTerms: ["protein"] });
    mockThemealDb();
    const goalOnly = await askMikeForRecipes({
      prompt: "high protein",
      diet: "none",
      exclusions: [],
      history,
    });
    const goalCurated = goalOnly.suggestions.filter((s) => s.kind === "curated");
    expect(goalCurated.length).toBeGreaterThan(0);
    for (const item of goalCurated) {
      if (item.kind === "curated") expect(item.evaluated.recipe.meal).toBe("breakfast");
    }

    // Apple's slot beats an INHERITED slot (it only loses to a slot the
    // person typed in this very turn).
    installAi({ reply: SAFE_REPLY, searchTerms: ["quicker"], mealSlot: "lunch" });
    mockThemealDb();
    const inheritedButOverridden = await askMikeForRecipes({
      prompt: "make it quicker",
      diet: "none",
      exclusions: [],
      history,
    });
    const overriddenCurated = inheritedButOverridden.suggestions.filter((s) => s.kind === "curated");
    expect(overriddenCurated.length).toBeGreaterThan(0);
    for (const item of overriddenCurated) {
      if (item.kind === "curated") expect(item.evaluated.recipe.meal).toBe("lunch");
    }
  });

  it("P2-3 · an explicit slot in the prompt still beats Apple Intelligence", async () => {
    installAi({ reply: SAFE_REPLY, searchTerms: ["oats"], mealSlot: "dinner" });
    mockThemealDb();
    const reply = await askMikeForRecipes({ prompt: "Quick breakfast", diet: "none", exclusions: [] });
    const curated = reply.suggestions.filter((s) => s.kind === "curated");
    expect(curated.length).toBeGreaterThan(0);
    for (const item of curated) {
      if (item.kind === "curated") expect(item.evaluated.recipe.meal).toBe("breakfast");
    }
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * R61 regressions — the final four surgical safety/contract fixes:
 *   R61-1 malt/malted/graham are gluten; maltodextrin/maltose and explicit
 *         gluten-free claims are not.
 *   R61-2 the cloud proxy validates every untrusted recipe shape and URL
 *         scheme without dropping valid siblings or the reply.
 *   R61-3 the online filter fails closed on blank strings / non-array payloads.
 *   R61-4 a caller abort wins even when Apple Intelligence already fulfilled.
 * ──────────────────────────────────────────────────────────────────────────── */
describe("R61 · final surgical safety & contract fixes", () => {
  it("R61-1 · malt/graham aliases tag real gluten foods but not maltodextrin or gluten-free claims", () => {
    for (const name of [
      "Cereals ready-to-eat, MALT-O-MEAL, Frosted Flakes",
      "Beverages, OVALTINE, chocolate malt powder",
      "Syrups, malt",
      "Malt beverage",
      "Malted drink mix",
      "HONEY GRAHAM SQUARES",
    ]) {
      expect(inferTextExclusionTags(name), name).toContain("gluten");
    }
    expect(inferTextExclusionTags("maltodextrin")).not.toContain("gluten");
    expect(inferTextExclusionTags("maltose")).not.toContain("gluten");
    expect(inferTextExclusionTags("gluten-free graham crackers")).not.toContain("gluten");
    expect(inferTextExclusionTags("gluten-free malt")).not.toContain("gluten");
  });

  it("R61-2 · cloud proxy drops malformed/unsafe recipes but keeps valid siblings + reply", async () => {
    const previous = process.env.VITE_RECIPE_AI_URL;
    process.env.VITE_RECIPE_AI_URL = "https://example.com/r61-recipe-ai";
    try {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        if (String(input).includes("r61-recipe-ai")) {
          return {
            ok: true,
            json: async () => ({
              reply: "Here are two cloud ideas for you.",
              recipes: [
                {
                  title: "String ingredients",
                  ingredients: "butter and honey",
                  steps: ["Stir."],
                  sourceName: "Cloud",
                },
                { ingredients: ["Rice", "Beans"], steps: ["Cook."], sourceName: "Cloud" },
                {
                  id: "cloud-unsafe-url",
                  title: "Cloud Rice & Beans",
                  category: "Vegetarian",
                  ingredients: ["Rice", "Black beans", "Lemon"],
                  steps: ["Simmer until tender."],
                  sourceUrl: "javascript:alert(1)",
                  sourceName: "Cloud",
                },
                {
                  title: "Cloud Citrus Salad",
                  category: "Salad",
                  ingredients: ["Orange", "Lettuce"],
                  steps: "Steam and serve.",
                  sourceName: "Cloud",
                },
                {
                  title: "Cloud Veggie Bowl",
                  category: "Vegetarian",
                  ingredients: ["Broccoli", "Carrot", "Rice"],
                  steps: ["Steam and serve."],
                  sourceUrl: "https://example.com/veggie-bowl",
                  sourceName: "Cloud",
                },
              ],
            }),
          } as unknown as Response;
        }
        return { ok: true, json: async () => ({ meals: [] }) } as unknown as Response;
      });

      const reply = await askMikeForRecipes({ prompt: "Anything with rice", diet: "none", exclusions: [] });
      expect(reply.usedCloudAi).toBe(true);
      expect(reply.reply).toBe("Here are two cloud ideas for you.");
      const online = reply.suggestions.filter((s) => s.kind === "online");
      // Non-array ingredients, missing title and non-array steps are all dropped.
      expect(online.map((s) => s.title)).toEqual(["Cloud Rice & Beans", "Cloud Veggie Bowl"]);
      // Unsafe URL scheme is stripped; a valid https sibling survives intact.
      expect(online[0]?.sourceUrl).toBeUndefined();
      expect(online[1]?.sourceUrl).toBe("https://example.com/veggie-bowl");
      expect(reply.suggestions.some((s) => s.title === "String ingredients")).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.VITE_RECIPE_AI_URL;
      else process.env.VITE_RECIPE_AI_URL = previous;
    }
  });

  it("R61-3 · online filter fails closed on blank entries and non-array payloads", () => {
    expect(onlineRecipeMatchesPreferences("X", "Recipe", [""], "none", [], ["Stir."])).toBe(false);
    expect(onlineRecipeMatchesPreferences("X", "Recipe", ["   "], "none", [], ["Stir."])).toBe(false);
    expect(
      onlineRecipeMatchesPreferences("X", "Recipe", "butter" as unknown as string[], "none", [], ["Stir."]),
    ).toBe(false);
    expect(
      onlineRecipeMatchesPreferences("X", "Recipe", ["Rice"], "none", [], "Stir." as unknown as string[]),
    ).toBe(false);
    // Blank entries are ignored; real ingredients still pass.
    expect(onlineRecipeMatchesPreferences("X", "Recipe", ["Rice", " "], "none", [], ["Stir.", ""])).toBe(true);
  });

  it("R61-4 · an abort after Apple Intelligence fulfills still rejects instead of resolving", async () => {
    const plugin = {
      availability: vi.fn(async () => ({ available: true })),
      generateRecipeReply: vi.fn(async () => ({ reply: "Here is a safe tofu idea.", searchTerms: ["tofu"] })),
    };
    vi.stubGlobal("Capacitor", {
      isNativePlatform: () => true,
      getPlatform: () => "ios",
      Plugins: { MikeFoundationModels: plugin },
    });
    const controller = new AbortController();
    // The live search stays in flight until the caller aborts it.
    vi.spyOn(globalThis, "fetch").mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal ?? null;
          if (signal?.aborted) {
            reject(new DOMException("Aborted", "AbortError"));
            return;
          }
          signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
        }),
    );

    const pending = askMikeForRecipes({
      prompt: "Something with tofu",
      diet: "none",
      exclusions: [],
      signal: controller.signal,
    });
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
    expect(plugin.generateRecipeReply).toHaveBeenCalledTimes(1);

    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * R62 regressions — the last Round 4 P1 defect.
 *
 * A certified gluten-free product is still a cookie, a loaf and a roll, so
 * the old detector read every "Gluten Free …" catalogue food as gluten
 * (38 of the 40 certified foods) and rejected every live "Gluten Free …"
 * recipe title. The detector is now clause-aware and fail-closed: a gluten
 * word always wins, a product form only counts when its own clause makes no
 * gluten-free claim, and a name is never allowed to excuse its ingredients.
 * ──────────────────────────────────────────────────────────────────────────── */
describe("R62 · gluten-free products and recipes are not false-positived", () => {
  const GLUTEN_FREE_NAME_RE = /\bgluten[\s-]?free\b/i;
  const GLUTEN_GRAIN_RE =
    /\b(wheat|barley|rye|seitan|malt|malted|graham|semolina|spelt|farro|kamut|triticale|bulgur)\b/i;
  const MALT_GRAIN_RE = /\b(malt|malted|graham)\b/i;

  /** Foods the catalogue itself certifies as gluten-free. */
  const certifiedGlutenFree = CATALOG_FOODS.filter(
    (food) =>
      GLUTEN_FREE_NAME_RE.test(food.name) &&
      !(food.tags ?? []).includes("gluten") &&
      !GLUTEN_GRAIN_RE.test(food.ingredients ?? ""),
  );

  it("R62-1 · every certified gluten-free catalogue food is NOT tagged gluten", () => {
    // Guard against a vacuous test: the catalogue really does ship certified
    // gluten-free products, and they really do carry no gluten tag.
    expect(certifiedGlutenFree.length).toBeGreaterThanOrEqual(38);
    for (const food of certifiedGlutenFree) {
      expect(food.tags ?? [], food.name).not.toContain("gluten");
      expect(effectiveExclusionTags(food), food.name).not.toContain("gluten");
    }
  });

  it("R62-2 · malt/graham foods still carry gluten (no R61 regression)", () => {
    const maltFoods = CATALOG_FOODS.filter(
      (food) =>
        MALT_GRAIN_RE.test(food.name) ||
        MALT_GRAIN_RE.test(food.qualifier ?? "") ||
        MALT_GRAIN_RE.test(food.ingredients ?? ""),
    );
    expect(maltFoods.length).toBeGreaterThanOrEqual(55);
    for (const food of maltFoods) {
      expect(effectiveExclusionTags(food), food.name).toContain("gluten");
    }
  });

  it("R62-3 · no catalogue food loses an explicitly declared allergen", () => {
    const withTags = CATALOG_FOODS.filter((food) => (food.tags ?? []).length > 0);
    expect(withTags.length).toBeGreaterThanOrEqual(3000);
    for (const food of withTags) {
      const effective = new Set(effectiveExclusionTags(food));
      for (const tag of food.tags ?? []) {
        expect(effective.has(tag), `${food.name} is missing the declared "${tag}"`).toBe(true);
      }
    }
  });

  it("R62-4 · a gluten-free claim never excuses real gluten", () => {
    // A safe name can never hide wheat in the ingredient list.
    expect(inferFoodExclusionTags("Gluten-Free Cookies", "enriched flour, sugar")).toContain("gluten");
    expect(inferFoodExclusionTags("Gluten-Free Cookies", "contains wheat")).toContain("gluten");
    // A gluten-free clause cannot excuse the next clause.
    expect(inferTextExclusionTags("gluten-free pasta with wheat bread")).toContain("gluten");
    expect(inferTextExclusionTags("gluten-free pasta with breadcrumbs")).toContain("gluten");
    expect(inferTextExclusionTags("Try gluten-free oats. Then toast sourdough bread.")).toContain("gluten");
    // …but a genuine gluten-free product is clean.
    expect(inferTextExclusionTags("Gluten Free Chocolate Chip Cookies")).not.toContain("gluten");
    expect(inferTextExclusionTags("Udi's Gluten Free Sandwich Bread")).not.toContain("gluten");
    expect(inferTextExclusionTags("Schar, Gluten-Free, Wheat-Free, Classic White Bread")).not.toContain("gluten");
    expect(hasGluten("Gluten Free Chocolate Chip Cookies")).toBe(false);
    expect(hasGluten("gluten-free pasta with breadcrumbs")).toBe(true);
  });

  it("R62-5 · a live gluten-free recipe is kept, the same title with wheat is not", () => {
    expect(
      onlineRecipeMatchesPreferences(
        "Gluten Free Chocolate Chip Cookies",
        "Dessert",
        ["almond flour", "chocolate chips"],
        "none",
        ["gluten"],
      ),
    ).toBe(true);
    expect(
      onlineRecipeMatchesPreferences(
        "Gluten Free Chocolate Chip Cookies",
        "Dessert",
        ["all-purpose flour", "sugar"],
        "none",
        ["gluten"],
      ),
    ).toBe(false);
  });

  it("R62-6 · AI prose about gluten-free cookies is kept, wheat beside it is not", () => {
    expect(
      textViolatesPreferences("Gluten Free Chocolate Chip Cookies are a great treat.", "none", ["gluten"]),
    ).toBe(false);
    expect(
      textViolatesPreferences("Gluten Free Cookies served with wheat bread.", "none", ["gluten"]),
    ).toBe(true);
  });

  it("R62-7 · a caller abort with a custom reason still rejects with an AbortError", async () => {
    let observedReason: unknown = null;
    vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
      const signal = init?.signal ?? null;
      if (signal?.aborted) {
        observedReason = signal.reason;
        return Promise.reject(signal.reason);
      }
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener(
          "abort",
          () => {
            observedReason = signal.reason;
            reject(signal.reason);
          },
          { once: true },
        );
      });
    });

    const controller = new AbortController();
    const pending = askMikeForRecipes({
      prompt: "Something with tofu",
      diet: "none",
      exclusions: [],
      signal: controller.signal,
    });
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    // The caller cancels with its OWN reason — the app must still see a clean
    // AbortError, never the caller's custom Error.
    controller.abort(new Error("user cancelled"));
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(observedReason).toBeInstanceOf(DOMException);
    expect((observedReason as DOMException).name).toBe("AbortError");
    expect((observedReason as DOMException).message).not.toContain("user cancelled");
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * R63 regressions — the two remaining Round 5 findings:
 *   F1 (P1) a "gluten-free" claim can no longer excuse an unqualified wheat
 *           form or a coordinated breadcrumb/flour clause;
 *   F2 (P2) "toast" as a cooking verb is stripped, and naturally GF
 *           starch-backed cheese breads are no longer false-positived.
 * ──────────────────────────────────────────────────────────────────────────── */
describe("R63 · F1 clause scoping and F2 toast verb & naturally GF breads", () => {
  it("F1 · a gluten-free claim never excuses coordinated wheat forms or breadcrumbs", () => {
    expect(inferTextExclusionTags("gluten-free pasta and breadcrumbs")).toContain("gluten");
    expect(inferTextExclusionTags("gluten-free cookies made of all-purpose flour")).toContain("gluten");
    expect(inferTextExclusionTags("Add the gluten-free pasta and breadcrumbs, then bake.")).toContain("gluten");
    expect(inferTextExclusionTags("Certified gluten-free but contains breadcrumbs")).toContain("gluten");

    // A name can never swallow a coordinated gluten ingredient, and prose that
    // uses a verb clause ("uses breadcrumbs") is no exception either.
    expect(
      onlineRecipeMatchesPreferences(
        "Gluten Free Chocolate Chip Cookies",
        "Dessert",
        ["gluten-free pasta and breadcrumbs"],
        "none",
        ["gluten"],
      ),
    ).toBe(false);
    expect(textViolatesPreferences("This gluten-free pasta recipe uses breadcrumbs.", "none", ["gluten"])).toBe(true);
  });

  it("F1 · properly qualified gluten-free compounds stay safe", () => {
    expect(inferTextExclusionTags("gluten-free breadcrumbs")).not.toContain("gluten");
    expect(inferTextExclusionTags("gluten-free all-purpose flour")).not.toContain("gluten");
    expect(inferTextExclusionTags("gluten-free sourdough")).not.toContain("gluten");
  });

  it("F2 · 'toast' is a cooking verb only when it governs what follows", () => {
    // Verb uses are stripped: the object is never the toast itself.
    expect(hasGluten("Toast briefly and serve.")).toBe(false);
    expect(hasGluten("Toast the slices and serve.")).toBe(false);
    expect(hasGluten("Toast the cumin seeds in a skillet.")).toBe(false);

    // The word "toast" as a food (or a real bread in the object) still fails.
    expect(hasGluten("Toast the bread.")).toBe(true);
    expect(hasGluten("Toast the sourdough bread.")).toBe(true);
    expect(hasGluten("Avocado toast")).toBe(true);
    expect(hasGluten("French toast")).toBe(true);
    expect(hasGluten("Serve on toast")).toBe(true);
    expect(hasGluten("2 slices of toast")).toBe(true);

    expect(
      onlineRecipeMatchesPreferences(
        "Gluten-Free Pita Chips",
        "Snack",
        ["chickpeas", "olive oil"],
        "none",
        ["gluten"],
        ["Toast briefly and serve."],
      ),
    ).toBe(true);
  });

  it("F2 · naturally GF cheese breads pass, but a generic bread still fails closed", () => {
    expect(hasGluten("Brazilian cheese bread (pão de queijo)")).toBe(false);
    expect(
      onlineRecipeMatchesPreferences(
        "Brazilian cheese bread (pão de queijo)",
        "Side",
        ["Whole Milk", "Butter", "Salt", "Tapioca", "Eggs", "Parmesan"],
        "none",
        ["gluten"],
        [],
      ),
    ).toBe(true);
    expect(
      onlineRecipeMatchesPreferences(
        "Almojábanas (Colombian Cheese Bread)",
        "Side",
        [
          "1 1/4 cup Cornmeal",
          "3 Cups Queso Fresco",
          "1 cup Mozzarella",
          "2 tablespoons Butter",
          "1 tsp Baking Powder",
          "1/4 tsp Salt",
          "2 Eggs",
          "4 tablespoons Milk",
        ],
        "none",
        ["gluten"],
        [],
      ),
    ).toBe(true);

    // Fail closed: no GF starch, or real wheat flour, or an explicit grain in
    // the title, must never be excused by the new naturally-GF-starch rule.
    expect(
      onlineRecipeMatchesPreferences(
        "Cornbread",
        "Side",
        ["1 cup Cornmeal", "1 cup All-Purpose Flour", "2 Eggs"],
        "none",
        ["gluten"],
        [],
      ),
    ).toBe(false);
    expect(
      onlineRecipeMatchesPreferences("White Bread", "Side", ["Water", "Salt", "Yeast"], "none", ["gluten"], []),
    ).toBe(false);
    expect(
      onlineRecipeMatchesPreferences(
        "Wheat Bread",
        "Side",
        ["Tapioca", "Eggs"],
        "none",
        ["gluten"],
        [],
      ),
    ).toBe(false);
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * R64 regressions — the final three Round 6 P2 findings:
 *   P2-1 "toast" as a cooking verb is stripped with a POSITIVE LOOKAHEAD, so
 *        only the verb is consumed and the object noun is never eaten;
 *   P2-2 compound bread nouns (breadsticks, flatbread, cornbread, …) are
 *        gluten forms, while a gluten-free claim about them stays safe;
 *   P2-3 wheatena/farina/matzo/zwieback/rusk are real gluten grains.
 * ──────────────────────────────────────────────────────────────────────────── */
describe("R64 · toast lookahead, compound bread nouns & Wheatena", () => {
  it("P2-1 · toast verb stripping never consumes the object noun (nor 'the toast')", () => {
    // A real bread object after "toast" must still fail closed — the verb rule
    // no longer eats the noun that follows it.
    expect(hasGluten("Toast tortillas")).toBe(true);
    expect(hasGluten("Toast tortilla")).toBe(true);
    expect(hasGluten("Toast tortilla chips")).toBe(true);
    expect(hasGluten("Toast the toast in a skillet.")).toBe(true);
    expect(textViolatesPreferences("Toast tortillas", "none", ["gluten"])).toBe(true);

    // Verb-only uses are stripped; the safe object survives to be judged.
    expect(hasGluten("Toast the slices and serve.")).toBe(false);
    expect(hasGluten("Toast briefly and serve.")).toBe(false);
    expect(hasGluten("Toast in a dry skillet.")).toBe(false);
    expect(hasGluten("Toast corn tortillas")).toBe(false);
    expect(hasGluten("Toast the cumin seeds in a dry skillet.")).toBe(false);
  });

  it("P2-1 · the food word 'toast' still fails closed outside the verb pattern", () => {
    expect(hasGluten("Toast the bread.")).toBe(true);
    expect(hasGluten("Avocado toast")).toBe(true);
    expect(hasGluten("French toast")).toBe(true);
    expect(hasGluten("Toast on the side")).toBe(true);
  });

  it("P2-2 · compound bread nouns are gluten, but gluten-free claims about them stay safe", () => {
    expect(hasGluten("Toast the breadsticks")).toBe(true);
    expect(hasGluten("Toast the breadsticks and serve.")).toBe(true);
    expect(hasGluten("Garlic Breadsticks")).toBe(true);
    expect(hasGluten("Flatbread")).toBe(true);
    expect(hasGluten("Cornbread")).toBe(true);
    expect(hasGluten("Gingerbread")).toBe(true);
    expect(hasGluten("Shortbreads")).toBe(true);
    // sweetbread is organ meat, never a bread form.
    expect(hasGluten("sweetbreads")).toBe(false);

    expect(
      onlineRecipeMatchesPreferences("Garlic Breadsticks", "Snack", ["breadsticks"], "none", ["gluten"], []),
    ).toBe(false);
    expect(hasGluten("gluten-free breadsticks")).toBe(false);
    expect(hasGluten("gluten-free flatbread")).toBe(false);
  });

  it("P2-3 · all five shipped SR Legacy catalogue IDs are tagged gluten and rejected", () => {
    const ids = ["usda-170788", "usda-170789", "usda-171665", "usda-171666", "usda-171676"];
    for (const id of ids) {
      const food = CATALOG_FOODS.find((f) => f.id === id);
      expect(food, `${id} must ship in CATALOG_FOODS`).toBeDefined();
      expect(effectiveExclusionTags(food!), `${id} effective tags`).toContain("gluten");
      expect(matchesPreferences(food!, "none", ["gluten"]), `${id} must be rejected`).toBe(false);
    }
  });

  it("P2-3 · the R62 catalogue sweeps still hold (0/40 GF, 57/57 malt, 0/3282 tags)", () => {
    const gfNameRe = /\bgluten[\s-]?free\b/i;
    const grainRe =
      /\b(wheat|barley|rye|seitan|malt|malted|graham|semolina|spelt|farro|kamut|triticale|bulgur)\b/i;
    const maltRe = /\b(malt|malted|graham)\b/i;

    const certifiedGlutenFree = CATALOG_FOODS.filter(
      (food) =>
        gfNameRe.test(food.name) &&
        !(food.tags ?? []).includes("gluten") &&
        !grainRe.test(food.ingredients ?? ""),
    );
    expect(certifiedGlutenFree.length, "shipped certified gluten-free catalogue foods").toBe(40);
    const gfLost = certifiedGlutenFree.filter((food) => effectiveExclusionTags(food).includes("gluten"));
    expect(gfLost.map((food) => food.name), "0/40 certified GF foods may be tagged gluten").toEqual([]);

    const maltFoods = CATALOG_FOODS.filter(
      (food) =>
        maltRe.test(food.name) || maltRe.test(food.qualifier ?? "") || maltRe.test(food.ingredients ?? ""),
    );
    expect(maltFoods.length, "shipped malt/graham catalogue foods").toBe(57);
    const maltLost = maltFoods.filter((food) => !effectiveExclusionTags(food).includes("gluten"));
    expect(maltLost.map((food) => food.name), "57/57 malt/graham foods must carry gluten").toEqual([]);

    const withTags = CATALOG_FOODS.filter((food) => (food.tags ?? []).length > 0);
    expect(withTags.length, "shipped explicitly-tagged catalogue foods").toBe(3282);
    const lostTags = withTags.filter((food) => {
      const effective = new Set(effectiveExclusionTags(food));
      return (food.tags ?? []).some((tag) => !effective.has(tag));
    });
    expect(lostTags.map((food) => food.name), "0/3282 explicit tags may be lost").toEqual([]);
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * R65 regression — the sole remaining Round 7 P2 finding:
 *   P2-1 "toast" is a bread noun unless it has BOTH a verb-position left
 *        anchor and a cooking complement; unanchored food uses fail closed.
 * ──────────────────────────────────────────────────────────────────────────── */
describe("R65 · toast food-noun vs verb-position guard", () => {
  it("P2-1 · food-noun toast uses fail closed (never stripped as a verb)", () => {
    expect(hasGluten("Serve toast for breakfast")).toBe(true);
    expect(hasGluten("Serve the toast for breakfast")).toBe(true);
    expect(hasGluten("toast for breakfast")).toBe(true);
    expect(hasGluten("Serve toast until golden")).toBe(true);
    expect(hasGluten("Serve toast over the grill")).toBe(true);
    expect(hasGluten("Dry toast")).toBe(true);
    expect(hasGluten("Add butter to toast")).toBe(true);
    expect(textViolatesPreferences("Serve toast for breakfast with fresh jam.", "none", ["gluten"])).toBe(true);
    expect(
      onlineRecipeMatchesPreferences(
        "Overnight Oats",
        "Breakfast",
        ["rolled oats", "milk", "berries"],
        "none",
        ["gluten"],
        ["Serve toast for breakfast with fresh jam."],
      ),
    ).toBe(false);
  });

  it("P2-1 · genuine cooking-verb uses stay safe", () => {
    expect(hasGluten("Toast the slices and serve.")).toBe(false);
    expect(hasGluten("Toast briefly and serve.")).toBe(false);
    expect(hasGluten("Toast in a dry skillet.")).toBe(false);
    expect(hasGluten("Toast for 2 minutes until fragrant.")).toBe(false);
    expect(hasGluten("Toast over medium heat.")).toBe(false);
    expect(hasGluten("Dry-toast the cumin seeds.")).toBe(false);
    expect(hasGluten("Add oil, then toast the cumin seeds.")).toBe(false);
    expect(hasGluten("Toast corn tortillas")).toBe(false);
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * R66 regression — the sole remaining Round 8 P2 finding:
 *   P2-1 "toast for <duration>" is a verb only when the complement carries an
 *        explicit time unit; a bare count ("toast for two") is the food noun
 *        and must fail closed.
 * ──────────────────────────────────────────────────────────────────────────── */
describe("R66 · `toast for <duration>` requires a time unit", () => {
  it("P2-1 · a bare count after 'for' is the food noun, never a cooking verb", () => {
    expect(hasGluten("Toast for two")).toBe(true);
    expect(hasGluten("Toast for two people")).toBe(true);
    expect(hasGluten("Toast for 2")).toBe(true);
    expect(hasGluten("Toast for 2 servings")).toBe(true);
    expect(hasGluten("Toast for one")).toBe(true);
    expect(hasGluten("Toast for three")).toBe(true);
    expect(hasGluten("Toast for several")).toBe(true);
    expect(hasGluten("to toast for two")).toBe(true);
    expect(hasGluten("Add eggs, toast for two")).toBe(true);
    expect(textViolatesPreferences("Toast for two", "none", ["gluten"])).toBe(true);
    expect(
      onlineRecipeMatchesPreferences(
        "Toast for Two",
        "Breakfast",
        ["1 ripe avocado", "olive oil", "lemon juice"],
        "none",
        ["gluten"],
        ["Toast for two and serve."],
      ),
    ).toBe(false);
  });

  it("P2-1 · a duration-unit complement keeps genuine cooking-verb uses safe", () => {
    expect(hasGluten("Toast for 2 minutes until fragrant.")).toBe(false);
    expect(hasGluten("Toast for 2-3 mins.")).toBe(false);
    expect(hasGluten("Toast for a minute.")).toBe(false);
    expect(hasGluten("Toast for 30 seconds.")).toBe(false);
    // Other accepted duration spellings stay safe too.
    expect(hasGluten("Toast for a few minutes.")).toBe(false);
    expect(hasGluten("Toast for one minute.")).toBe(false);
    expect(hasGluten("Toast for several hours.")).toBe(false);
    expect(hasGluten("Toast for 2 secs.")).toBe(false);
    expect(hasGluten("Toast for 1 hr.")).toBe(false);
  });

  it("switching food mode inside full-screen chat preserves prior cards, updates composer hint, and suggests fresh meals for the new mode", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({ results: [], meals: [], recipes: [] }),
    } as unknown as Response);

    const mounted = mount(withProviders(createElement(AskMikeRecipesPanel)));
    try {
      const section = mounted.host.querySelector('[data-testid="meal-ideas-section"]')!;
      const restingDropdown = section.querySelector<HTMLButtonElement>('[data-testid="eat-better-looking-for"]')!;
      act(() => restingDropdown.click());
      act(() => {
        document.querySelector<HTMLButtonElement>(
          '[data-testid="eat-better-looking-for-listbox"] [role="option"][data-value="breakfast"]',
        )!.click();
      });

      const setVal = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
      const restingInput = section.querySelector<HTMLTextAreaElement>(".mike-ask-input")!;
      act(() => {
        setVal.call(restingInput, "Suggest something to eat");
        restingInput.dispatchEvent(new Event("input", { bubbles: true }));
      });

      const chat = document.querySelector('[data-testid="mike-chat-fullscreen"]')!;
      const fsInput = chat.querySelector<HTMLTextAreaElement>(".mike-ask-input")!;
      expect(fsInput.placeholder).toBe("Ask Mike for breakfast ideas…");

      // Turn 1: Breakfast mode
      await act(async () => {
        chat.querySelector<HTMLButtonElement>(".mike-ask-submit")!.click();
        for (let i = 0; i < 10; i++) await Promise.resolve();
      });

      const turn1Cards = Array.from(chat.querySelectorAll<HTMLElement>("article.mike-suggestion-card"));
      expect(turn1Cards.length).toBeGreaterThan(0);
      expect(turn1Cards.every((card) => /Breakfast/i.test(card.textContent ?? ""))).toBe(true);
      const turn1Ids = turn1Cards.map((card) => card.dataset.testid);

      // Switch mode inside the full-screen composer from Breakfast -> Dinner
      const fsDropdown = chat.querySelector<HTMLButtonElement>('[data-testid="eat-better-looking-for"]')!;
      act(() => fsDropdown.click());
      act(() => {
        document.querySelector<HTMLButtonElement>(
          '[data-testid="eat-better-looking-for-listbox"] [role="option"][data-value="dinner"]',
        )!.click();
      });

      // Past Turn 1 Breakfast cards stay visible (model-mode behavior) and composer hint updates
      expect(chat.querySelectorAll("article.mike-suggestion-card").length).toBe(turn1Cards.length);
      expect(fsInput.placeholder).toBe("Ask Mike for dinner ideas…");

      // Turn 2: Ask the exact same prompt in Dinner mode
      act(() => {
        setVal.call(fsInput, "Suggest something to eat");
        fsInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        chat.querySelector<HTMLButtonElement>(".mike-ask-submit")!.click();
        for (let i = 0; i < 10; i++) await Promise.resolve();
      });

      const mikeTurns = Array.from(chat.querySelectorAll(".mike-ask-msg--mike"));
      expect(mikeTurns.length).toBe(2);
      const turn2Cards = Array.from(mikeTurns[1]!.querySelectorAll<HTMLElement>("article.mike-suggestion-card"));
      expect(turn2Cards.length).toBeGreaterThan(0);
      expect(turn2Cards.every((card) => /Dinner/i.test(card.textContent ?? ""))).toBe(true);
      const turn2Ids = turn2Cards.map((card) => card.dataset.testid);
      expect(turn2Ids.every((id) => !turn1Ids.includes(id))).toBe(true);
    } finally {
      mounted.unmount();
    }
  });
});
