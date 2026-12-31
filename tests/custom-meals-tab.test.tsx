import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { SearchScreen } from "../src/components/SearchScreen";
import { CustomFoodScreen } from "../src/components/CustomFoodScreen";
import { FoodRowIcon } from "../src/components/ui/FoodRowIcon";
import type { Food } from "../src/data/foodTypes";
import { FOOD_VERIFY_STORAGE_KEY } from "../src/lib/foodVerification/config";
import { enqueueCustomFoodVerification } from "../src/lib/foodVerification/outbox";
import { filterFoods } from "../src/lib/search";
import { defaultState, STORAGE_KEY, type CustomFood, type PersistedState } from "../src/lib/storage";

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode) {
  mounted?.root.unmount();
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(node);
  });
  mounted = { root, host };
  return host;
}

function click(el: Element | null) {
  expect(el).not.toBeNull();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function changeInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

const FOOD: CustomFood = {
  id: "custom-oats",
  name: "Overnight oats",
  servingGrams: 240,
  servingLabel: "1 serving",
  perServing: { energy: 240, protein: 8, carbohydrates: 34, totalFat: 6 },
  createdAt: 1,
};
const MEAL_A: CustomFood = {
  id: "quick-bowl",
  name: "Chicken rice bowl",
  servingGrams: 100,
  servingLabel: "1 serving",
  quickMacro: true,
  perServing: { energy: 520, protein: 32, carbohydrates: 48, totalFat: 18 },
  createdAt: 2,
};
const MEAL_B: CustomFood = { ...MEAL_A, id: "quick-wrap", name: "Turkey wrap", perServing: { energy: 410, protein: 28, carbohydrates: 36, totalFat: 14 } };

function seed(customFoods: CustomFood[]) {
  const state: PersistedState = {
    ...defaultState(),
    customFoods,
    firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
  };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

let latest: ReturnType<typeof useAppState>["state"] | null = null;
function Probe() {
  latest = useAppState().state;
  return null;
}

function renderSearch() {
  return mount(
    createElement(
      AuthProvider,
      null,
      createElement(AppStateProvider, null, createElement(SearchScreen), createElement(Probe)),
    ),
  );
}

function pickTab(host: HTMLElement, id: "all" | "favorites" | "my" | "meals") {
  click(host.querySelector(`[data-testid="search-chip-${id}"]`));
}
function rowNames(host: HTMLElement) {
  // Phone rows name the food in .afs-name; desktop rows keep .food-name.
  return [...host.querySelectorAll(".food-row.search-result .food-name, .afs-name b")].map((el) => el.textContent);
}
function rowSub(host: HTMLElement, id: string) {
  return host.querySelector(`[data-result-row="${id}"] .afs-sub`)?.textContent ?? "";
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  latest = null;
});

afterEach(() => {
  act(() => {
    mounted?.root.unmount();
  });
  mounted = undefined;
  window.localStorage.clear();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Meals filter: filtering", () => {
  const meal = { id: "m", name: "Chicken rice bowl", source: "label" as const, per100g: {}, servings: [], custom: true, customMeal: true };
  const food = { id: "f", name: "Overnight oats", source: "label" as const, per100g: {}, servings: [], custom: true };
  const usda = { id: "u", name: "Banana", source: "usda" as const, per100g: {}, servings: [] };
  const all: Food[] = [usda, food, meal];

  it("meals tab lists only custom meals; My foods never lists them", () => {
    expect(filterFoods(all, "", "meals").map((f) => f.id)).toEqual(["m"]);
    expect(filterFoods(all, "", "my").map((f) => f.id)).toEqual(["f"]);
    expect(filterFoods(all, "", "all").map((f) => f.id)).toEqual(["u", "f", "m"]);
  });

  it("a query filters within the meals tab", () => {
    expect(filterFoods(all, "chicken", "meals").map((f) => f.id)).toEqual(["m"]);
    expect(filterFoods(all, "oats", "meals")).toEqual([]);
  });
});

describe("Meals filter: the search screen", () => {
  it("offers the person's own foods and meals as chips of their own, after All and Favorites", () => {
    seed([FOOD, MEAL_A]);
    const host = renderSearch();
    const tabs = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="search-chips"] [role="tab"]')];
    expect(tabs.map((t) => t.textContent)).toEqual(["All", "Favorites", "Mine", "Meals", "Protein"]);
  });

  it("Meals lists custom meals with the Custom meal label and Mine the custom foods, no chip and no privacy wording", () => {
    seed([FOOD, MEAL_A, MEAL_B]);
    const host = renderSearch();
    pickTab(host, "my");
    expect(rowNames(host)).toEqual(["Overnight oats"]);
    expect(rowSub(host, "custom-oats")).toContain("Custom food");
    pickTab(host, "meals");
    expect(rowNames(host).sort()).toEqual(["Chicken rice bowl", "Turkey wrap"]);
    expect(rowSub(host, "quick-bowl")).toContain("Custom meal");
    expect(rowSub(host, "quick-wrap")).toContain("Custom meal");
    expect(host.querySelector('[data-testid="verification-chip"]')).toBeNull();
    expect(host.textContent).not.toMatch(/Quick entry|private|public database|verif|shared/i);
    // Per serving, with the macros of the saved meal: 520 kcal for 1 serving (100 g).
    expect(rowSub(host, "quick-bowl")).toMatch(/1 serving \(100 g\)$/);
    expect(host.querySelector('[data-result-row="quick-bowl"] [data-testid="search-result-numbers"]')?.textContent).toBe("Calories 520, Protein 32 g, Carbs 48 g, Fat 18 g");
  });

  it("keeps custom meals out of the All tab", () => {
    seed([FOOD, MEAL_A]);
    const host = renderSearch();
    pickTab(host, "all");
    expect(rowNames(host)).not.toContain("Chicken rice bowl");
    pickTab(host, "meals");
    expect(rowNames(host)).toEqual(["Chicken rice bowl"]);
  });

  it("search filters within the tab", () => {
    seed([FOOD, MEAL_A, MEAL_B]);
    const host = renderSearch();
    pickTab(host, "meals");
    changeInput(host.querySelector<HTMLInputElement>("#food-search")!, "turkey");
    expect(rowNames(host)).toEqual(["Turkey wrap"]);
    changeInput(host.querySelector<HTMLInputElement>("#food-search")!, "zzzzz");
    expect(host.querySelector('[data-testid="search-empty"]')?.textContent).toContain("No foods match this search.");
  });

  it("tapping a row opens the meal the way a custom food row does", () => {
    seed([MEAL_A]);
    const host = renderSearch();
    pickTab(host, "meals");
    click(host.querySelector('[data-result-row="quick-bowl"]'));
    expect(latest?.portion).toBeNull();
    expect(document.querySelector('[data-testid="search-portion-sheet"]')?.textContent).toContain("Chicken rice bowl");
  });

  it("with no meals yet Meals says so and offers Create custom meal, which opens the sheet", () => {
    seed([FOOD]);
    const host = renderSearch();
    pickTab(host, "meals");
    expect(host.querySelector('[data-testid="search-empty"]')?.textContent).toContain("No custom meals yet");
    expect(host.textContent).not.toMatch(/private|public database|verif/i);
    click(host.querySelector('[data-testid="custom-meals-create"]'));
    expect(document.body.querySelector('[data-testid="custom-meal-sheet"]')).not.toBeNull();
  });
});

describe("Custom meals are never verified", () => {
  it("a quick-macro meal is not eligible and never enters the outbox", () => {
    expect(enqueueCustomFoodVerification(MEAL_A, { autoFlush: false })).toBe("not_eligible");
    const raw = window.localStorage.getItem(FOOD_VERIFY_STORAGE_KEY);
    expect(raw ?? "").not.toContain(MEAL_A.id);
  });

  it("the new tab code imports no analytics", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("src/components/SearchScreen.tsx", "utf8");
    expect(source).not.toMatch(/analytics|posthog|trackEvent/i);
  });
});

function renderDesktop() {
  return mount(
    createElement(
      AuthProvider,
      null,
      createElement(AppStateProvider, null, createElement(SearchScreen, { desktop: true }), createElement(Probe)),
    ),
  );
}
function desktopTab(host: HTMLElement, label: string) {
  click([...host.querySelectorAll('[role="tab"]')].find((t) => t.textContent === label) ?? null);
}

describe("Meals filter: desktop Add food panel", () => {
  it("adds Meals to the desktop tab list", () => {
    seed([FOOD, MEAL_A]);
    const host = renderDesktop();
    expect([...host.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual([
      "Results", "Recent", "Saved portions", "Custom foods", "Custom meals",
    ]);
  });

  it("lists custom meals with the Meal label, no chip, no privacy wording", () => {
    seed([FOOD, MEAL_A, MEAL_B]);
    const host = renderDesktop();
    desktopTab(host, "Custom meals");
    expect(host.querySelector(".search-section-label")?.textContent).toBe("Custom meals");
    expect(rowNames(host)).toEqual(expect.arrayContaining(["Chicken rice bowl", "Turkey wrap"]));
    expect(rowNames(host)).not.toContain("Overnight oats");
    expect([...host.querySelectorAll(".mike-vrow-label")].map((el) => el.textContent)).toEqual(["Custom meal", "Custom meal"]);
    expect(host.querySelector('[data-testid="verification-chip"]')).toBeNull();
    expect(host.textContent).not.toMatch(/Quick entry|private|public database|verif|shared/i);
    desktopTab(host, "Custom foods");
    expect(rowNames(host)).toContain("Overnight oats");
    expect(rowNames(host)).not.toContain("Chicken rice bowl");
  });

  it("searches within the tab and opens a row like Mine does", () => {
    seed([FOOD, MEAL_A, MEAL_B]);
    const host = renderDesktop();
    desktopTab(host, "Custom meals");
    changeInput(host.querySelector<HTMLInputElement>("#food-search")!, "wrap");
    expect(rowNames(host)).toEqual(["Turkey wrap"]);
    click(host.querySelector('[data-result-row="quick-wrap"]'));
    expect(latest?.portion?.foodId).toBe("quick-wrap");
  });

  it("empty state: No meals yet, with Create a custom meal opening the sheet", () => {
    seed([FOOD]);
    const host = renderDesktop();
    desktopTab(host, "Custom meals");
    expect(host.querySelector('[data-testid="custom-meals-empty"]')?.textContent).toContain("No custom meals yet");
    click(host.querySelector('[data-testid="custom-meals-create"]'));
    expect(document.body.querySelector('[data-testid="custom-meal-sheet"]')).not.toBeNull();
  });
});

describe("Custom meal rows use the bolt", () => {
  it("mobile rows: the bolt for custom meals, the v7 food tile for custom foods", () => {
    seed([FOOD, MEAL_A]);
    const host = renderSearch();
    pickTab(host, "meals");
    expect(host.querySelector('[data-result-row="quick-bowl"] .afs-tile')?.getAttribute("data-food-icon")).toBe("customMeal");
    pickTab(host, "my");
    expect(host.querySelector('[data-result-row="custom-oats"] .afs-tile')?.getAttribute("data-food-icon")).not.toBe("customMeal");
  });

  it("desktop rows use the bolt too", () => {
    seed([MEAL_A]);
    const host = renderDesktop();
    desktopTab(host, "Custom meals");
    expect(host.querySelector(".search-result .search-result-icon")?.getAttribute("data-food-icon")).toBe("customMeal");
  });

  it("the icon never turns into a bundled photo or a name-matched glyph", () => {
    const host = mount(createElement(FoodRowIcon, { name: "Salmon bowl", id: "salmon-bowl", customMeal: true }));
    const icon = host.querySelector(".food-row-icon");
    expect(icon?.getAttribute("data-food-icon")).toBe("customMeal");
    expect(icon?.querySelector("img")).toBeNull();
    expect(icon?.querySelector("path")?.getAttribute("d")).toBe("M13.2 3 5.4 13.2h5.52L9.96 21 18 10.8h-5.52z");
  });
});

describe("no privacy wording on custom food and meal UI", () => {
  it("the first-meal walkthrough button reads Create a custom food", () => {
    seed([]);
    const host = mount(
      createElement(
        AuthProvider,
        null,
        createElement(
          AppStateProvider,
          null,
          createElement(SearchScreen, { draft: { query: "", onQueryChange: () => {}, onSelect: () => {}, onCreateCustom: () => {} } }),
        ),
      ),
    );
    const action = host.querySelector(".mike-row-action");
    expect(action?.textContent).toBe("Create custom food");
    expect(host.textContent).not.toMatch(/private/i);
  });

  it("the create custom food screen says nothing about privacy", () => {
    seed([]);
    const host = mount(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(CustomFoodScreen))));
    expect(host.textContent).not.toMatch(/private|not linked to you|never shared|never your diary/i);
  });
});
