import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { SearchScreen } from "../src/components/SearchScreen";
import { defaultState, STORAGE_KEY, type CustomFood, type PersistedState } from "../src/lib/storage";
import { FAVOURITES_KEY } from "../src/lib/foodFavourites";
import { filterFoods } from "../src/lib/search";
import type { Food } from "../src/data/foodTypes";

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode) {
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => { root.render(node); });
  mounted = { root, host };
  return host;
}
function click(el: Element | null) {
  expect(el).not.toBeNull();
  act(() => { el!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
}
function key(el: Element, k: string) {
  act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
}

const FOOD: CustomFood = { id: "custom-oats", name: "Overnight oats", servingGrams: 240, servingLabel: "1 serving", perServing: { energy: 240, protein: 8, carbohydrates: 34, totalFat: 6 }, createdAt: 1 };
const MEAL: CustomFood = { id: "quick-bowl", name: "Chicken rice bowl", servingGrams: 100, servingLabel: "1 serving", quickMacro: true, perServing: { energy: 520, protein: 32, carbohydrates: 48, totalFat: 18 }, createdAt: 2 };

function seed(customFoods: CustomFood[]) {
  const state: PersistedState = {
    ...defaultState(),
    customFoods,
    firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
  };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}
function render(props: Record<string, unknown> = {}) {
  return mount(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(SearchScreen, props))));
}
const trigger = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('[data-testid="search-filter-trigger"]')!;
const items = (host: HTMLElement) => [...host.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
function pick(host: HTMLElement, label: string) {
  click(trigger(host));
  click(items(host).find((i) => i.textContent === label) ?? null);
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  document.documentElement.classList.remove("kb-open", "mike-search-focused");
});
afterEach(() => {
  act(() => { mounted?.root.unmount(); });
  mounted = undefined;
  window.localStorage.clear();
  document.body.innerHTML = "";
  document.documentElement.classList.remove("kb-open", "mike-search-focused");
  vi.unstubAllGlobals();
});

const TOAST: CustomFood = { id: "custom-toast", name: "Sourdough toast", servingGrams: 60, servingLabel: "1 slice", perServing: { energy: 160, protein: 6, carbohydrates: 30, totalFat: 1 }, createdAt: 3 };
const GONE: CustomFood = { id: "custom-gone", name: "Old granola", servingGrams: 50, servingLabel: "1 cup", perServing: { energy: 220 }, createdAt: 4, archived: true };

function star(...foods: CustomFood[]) {
  // Newest star first, as the store keeps them.
  window.localStorage.setItem(FAVOURITES_KEY, JSON.stringify(foods.map((f, i) => ({ foodId: f.id, name: f.name, starredAt: 100 - i }))));
}
const rows = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>("[data-result-row]")].map((r) => r.getAttribute("data-result-row"));

describe("My favorites in the Log food dropdown", () => {
  it("lists My favorites right after All foods", () => {
    seed([FOOD, MEAL]);
    const host = render();
    click(trigger(host));
    expect(items(host).map((i) => i.textContent)).toEqual(["All foods", "My favorites", "Custom foods", "Custom meals"]);
  });

  it("shows only the starred foods, newest star first, with gold (on) stars", () => {
    seed([FOOD, MEAL, TOAST]);
    star(TOAST, FOOD);
    const host = render();
    pick(host, "My favorites");
    expect(trigger(host).textContent).toBe("My favorites");
    expect(rows(host)).toEqual(["custom-toast", "custom-oats"]);
    const stars = [...host.querySelectorAll('[data-testid="food-star"]')];
    expect(stars).toHaveLength(2);
    for (const s of stars) {
      expect(s.classList.contains("is-on")).toBe(true);
      expect(s.getAttribute("aria-pressed")).toBe("true");
    }
    expect(host.querySelector('[data-testid="search-create-food"]')).toBeNull();
  });

  it("adds a food the moment it is starred and keeps an un-starred row until the tab is left", () => {
    seed([FOOD, TOAST]);
    star(FOOD);
    const host = render();
    pick(host, "All foods");
    const toastStar = host.querySelector('[data-result-row="custom-toast"]')?.parentElement?.querySelector('[data-testid="food-star"]') ?? null;
    click(toastStar);
    pick(host, "My favorites");
    expect(rows(host)).toEqual(["custom-toast", "custom-oats"]);
    // Un-star by mistake: the row stays, with an empty star, so one tap puts it back.
    const oatsStar = host.querySelector('[data-result-row="custom-oats"]')?.parentElement?.querySelector('[data-testid="food-star"]') ?? null;
    click(oatsStar);
    expect(rows(host)).toEqual(["custom-toast", "custom-oats"]);
    expect(oatsStar!.classList.contains("is-on")).toBe(false);
    pick(host, "All foods");
    pick(host, "My favorites");
    expect(rows(host)).toEqual(["custom-toast"]);
  });

  it("leaves a deleted custom food out", () => {
    seed([FOOD, GONE]);
    star(GONE, FOOD);
    const host = render();
    pick(host, "My favorites");
    expect(rows(host)).toEqual(["custom-oats"]);
  });

  it("says how to add one when nothing is starred", () => {
    seed([FOOD]);
    const host = render();
    pick(host, "My favorites");
    const empty = host.querySelector('[data-testid="favorites-empty"]');
    expect(empty?.textContent).toContain("No favorites yet");
    expect(empty?.textContent).toContain("Tap the star on any food and it shows up here.");
  });
});

describe("filterFoods on the favorites tab", () => {
  const food = (id: string, name: string): Food => ({ id, name, source: "label", per100g: {}, servings: [] } as unknown as Food);
  it("keeps the starred order with no query, ignoring how often a food was logged", () => {
    const list = [food("a", "Apple"), food("b", "Banana")];
    expect(filterFoods(list, "", "favorites", { frequency: new Map([["b", 9]]) }).map((f) => f.id)).toEqual(["a", "b"]);
  });
  it("searches only within the favorites", () => {
    const list = [food("a", "Apple"), food("b", "Banana")];
    expect(filterFoods(list, "banana", "favorites").map((f) => f.id)).toEqual(["b"]);
  });
});
