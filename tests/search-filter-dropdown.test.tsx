import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { SearchScreen } from "../src/components/SearchScreen";
import { defaultState, STORAGE_KEY, type CustomFood, type PersistedState } from "../src/lib/storage";
import { finishExits } from "./helpers/finishExits";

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

describe("Log food filter dropdown", () => {
  it("replaces the three pills with one trigger on the Food results row", () => {
    seed([FOOD, MEAL]);
    const host = render();
    expect(host.querySelector('[role="radiogroup"][aria-label="Food catalogue"]')).toBeNull();
    expect(host.querySelector(".search-filter")).toBeNull();
    const t = trigger(host);
    expect(t.textContent).toBe("All foods");
    expect(t.querySelector("svg")).not.toBeNull();
    expect(t.closest(".search-results-head")?.querySelector(".search-section-label")?.textContent).toBe("Food results");
    expect(t.getAttribute("aria-expanded")).toBe("false");
  });

  it("opens a menu with four options and a checkmark on the current one", () => {
    seed([FOOD, MEAL]);
    const host = render();
    click(trigger(host));
    expect(host.querySelector('[role="menu"]')).not.toBeNull();
    expect(items(host).map((i) => i.textContent)).toEqual(["All foods", "My favorites", "Custom foods", "Custom meals"]);
    expect(items(host).map((i) => i.getAttribute("aria-checked"))).toEqual(["true", "false", "false", "false"]);
    expect(items(host).map((i) => i.querySelector("svg") !== null)).toEqual([true, false, false, false]);
  });

  it("My foods lists custom foods only, with the Custom food label", () => {
    seed([FOOD, MEAL]);
    const host = render();
    pick(host, "Custom foods");
    finishExits();
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(trigger(host).textContent).toBe("Custom foods");
    expect([...host.querySelectorAll(".food-row.search-result .food-name")].map((e) => e.textContent)).toEqual(["Overnight oats"]);
    expect([...host.querySelectorAll(".mike-vrow-label")].map((e) => e.textContent)).toEqual(["Custom food"]);
  });

  it("Meals lists meals with the Custom meal label", () => {
    seed([FOOD, MEAL]);
    const host = render();
    pick(host, "Custom meals");
    expect(trigger(host).textContent).toBe("Custom meals");
    expect([...host.querySelectorAll(".food-row.search-result .food-name")].map((e) => e.textContent)).toEqual(["Chicken rice bowl"]);
    expect([...host.querySelectorAll(".mike-vrow-label")].map((e) => e.textContent)).toEqual(["Custom meal"]);
  });

  it("Custom meals empty state reads No custom meals yet with Create custom meal", () => {
    seed([FOOD]);
    const host = render();
    pick(host, "Custom meals");
    const empty = host.querySelector('[data-testid="custom-meals-empty"]');
    expect(empty?.textContent).toContain("No custom meals yet");
    expect(empty?.textContent).toContain("Create custom meal");
  });

  it("Escape closes the menu and returns focus to the trigger", () => {
    seed([FOOD]);
    const host = render();
    document.body.appendChild(host);
    click(trigger(host));
    const focused = document.activeElement as HTMLElement;
    expect(focused.getAttribute("role")).toBe("menuitemradio");
    key(focused, "Escape");
    finishExits();
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger(host));
  });

  it("the scrim closes the menu", () => {
    seed([FOOD]);
    const host = render();
    click(trigger(host));
    click(host.querySelector('[data-testid="search-filter-scrim"]'));
    finishExits();
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });

  it("arrow keys move between options and Enter-click picks the focused one", () => {
    seed([FOOD, MEAL]);
    const host = render();
    click(trigger(host));
    expect(document.activeElement).toBe(items(host)[0]);
    key(document.activeElement!, "ArrowDown");
    expect(document.activeElement).toBe(items(host)[1]);
    key(document.activeElement!, "ArrowDown");
    key(document.activeElement!, "ArrowDown");
    key(document.activeElement!, "ArrowDown");
    expect(document.activeElement).toBe(items(host)[0]);
    key(document.activeElement!, "ArrowUp");
    expect(document.activeElement).toBe(items(host)[3]);
    key(document.activeElement!, "Home");
    expect(document.activeElement).toBe(items(host)[0]);
    key(document.activeElement!, "End");
    expect(document.activeElement).toBe(items(host)[3]);
    // A native button turns Enter into a click.
    click(document.activeElement);
    expect(trigger(host).textContent).toBe("Custom meals");
  });

  it("is hidden while typing with the keyboard up (search-secondary) and absent on desktop", async () => {
    seed([FOOD]);
    document.documentElement.classList.add("kb-open");
    const host = render();
    expect(trigger(host).closest(".search-secondary")).not.toBeNull();
    act(() => { const input = host.querySelector<HTMLInputElement>("#food-search")!; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!; set.call(input, "oat"); input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(document.documentElement.classList.contains("mike-search-focused")).toBe(true);
    expect(trigger(host).closest(".search-secondary")).not.toBeNull();
    act(() => { mounted?.root.unmount(); });
    const desktop = render({ desktop: true });
    expect(desktop.querySelector('[data-testid="search-filter-trigger"]')).toBeNull();
  });

  it("never shows in the first-meal draft", () => {
    seed([FOOD]);
    const host = render({ draft: { query: "", onQueryChange: () => {}, onSelect: () => {}, onCreateCustom: () => {} } });
    expect(host.querySelector('[data-testid="search-filter-trigger"]')).toBeNull();
  });
});
