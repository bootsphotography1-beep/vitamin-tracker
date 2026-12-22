import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { SearchScreen } from "../src/components/SearchScreen";
import { OrbitResultRow } from "../src/components/orbit/OrbitResultRow";
import { FOOD_MAP } from "../src/data/foods";
import { defaultState, STORAGE_KEY, type CustomFood, type DiaryEntry, type PersistedState } from "../src/lib/storage";
import { FAVOURITES_KEY } from "../src/lib/foodFavourites";

/* The phone Add food sheet after the Orbit redesign: the filter dropdown is gone, replaced by the
 * All / Favorites / Custom segmented control (search-tabs). Rows sit in headed group cards and carry a
 * macro ring whose kcal is for the row's starting amount (last logged, custom serving, else 100 g / 100 mL).
 * Replaces tests/search-filter-dropdown.test.tsx, which was entirely about the deleted dropdown. */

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
function changeInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

const OATS: CustomFood = { id: "custom-oats", name: "Overnight oats", servingGrams: 240, servingLabel: "1 serving", perServing: { energy: 240, protein: 8, carbohydrates: 34, totalFat: 6 }, createdAt: 1 };
const BOWL: CustomFood = { id: "quick-bowl", name: "Chicken rice bowl", servingGrams: 100, servingLabel: "1 serving", quickMacro: true, perServing: { energy: 520, protein: 32, carbohydrates: 48, totalFat: 18 }, createdAt: 2 };

const BANANA = "usda-173944"; // energy 89 kcal per 100 g, solid
const MILK = "usda-170872"; // energy 42 kcal per 100 g, liquid (mL)

function seed(customFoods: CustomFood[] = [], diary: DiaryEntry[] = []) {
  const state: PersistedState = {
    ...defaultState(),
    customFoods,
    diary,
    firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
  };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

let latest: ReturnType<typeof useAppState>["state"] | null = null;
function Probe() {
  latest = useAppState().state;
  return null;
}

function render(props: Record<string, unknown> = {}, extra: ReactNode = null) {
  return mount(
    createElement(AuthProvider, null,
      createElement(AppStateProvider, null,
        createElement(SearchScreen, props),
        extra,
        createElement(Probe))),
  );
}

/** Dispatches one action on mount, to reach states the tabs cannot click to (e.g. tab "meals"). */
function Dispatch({ action }: { action: Parameters<ReturnType<typeof useAppState>["dispatch"]>[0] }) {
  const { dispatch } = useAppState();
  useEffect(() => { dispatch(action); }, [dispatch, action]);
  return null;
}

const tab = (host: HTMLElement, id: string) => host.querySelector<HTMLButtonElement>(`[data-testid="search-tab-${id}"]`)!;
const tabs = (host: HTMLElement) => [...host.querySelectorAll<HTMLButtonElement>('[data-testid="search-tabs"] [role="tab"]')];
const selected = (host: HTMLElement) => tabs(host).filter((t) => t.getAttribute("aria-selected") === "true").map((t) => t.getAttribute("data-testid"));
const headings = (host: HTMLElement) => [...host.querySelectorAll(".orb-group-heading")].map((h) => h.textContent);
const cards = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>(".orb-group-card")];
const row = (host: HTMLElement, id: string) => host.querySelector<HTMLElement>(`[data-result-row="${id}"]`)!;
const kcal = (host: HTMLElement, id: string) => row(host, id).querySelector<HTMLElement>('[data-testid="search-result-kcal"]')!.textContent ?? "";
const sub = (host: HTMLElement, id: string) => row(host, id).querySelector<HTMLElement>(".orb-result-sub")!.textContent ?? "";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  latest = null;
});
afterEach(() => {
  act(() => { mounted?.root.unmount(); });
  mounted = undefined;
  window.localStorage.clear();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("Orbit search tabs", () => {
  it("click selects a tab and aria-selected follows, with a roving tabindex", () => {
    seed([OATS]);
    const host = render();
    expect(host.querySelector('[data-testid="search-tabs"]')?.getAttribute("role")).toBe("tablist");
    expect(tabs(host).map((t) => t.getAttribute("data-testid"))).toEqual(["search-tab-all", "search-tab-favorites", "search-tab-custom"]);
    expect(selected(host)).toEqual(["search-tab-all"]);
    expect(tabs(host).map((t) => t.tabIndex)).toEqual([0, -1, -1]);

    click(tab(host, "favorites"));
    expect(selected(host)).toEqual(["search-tab-favorites"]);
    expect(tabs(host).map((t) => t.tabIndex)).toEqual([-1, 0, -1]);

    click(tab(host, "custom"));
    expect(selected(host)).toEqual(["search-tab-custom"]);
  });

  it("arrow keys move and select, wrapping at both ends; Home and End jump", () => {
    seed([OATS]);
    const host = render();
    const list = host.querySelector<HTMLElement>('[data-testid="search-tabs"]')!;
    key(list, "ArrowRight");
    expect(selected(host)).toEqual(["search-tab-favorites"]);
    key(list, "ArrowRight");
    expect(selected(host)).toEqual(["search-tab-custom"]);
    key(list, "ArrowRight");
    expect(selected(host)).toEqual(["search-tab-all"]);
    key(list, "ArrowLeft");
    expect(selected(host)).toEqual(["search-tab-custom"]);
    key(list, "Home");
    expect(selected(host)).toEqual(["search-tab-all"]);
    key(list, "End");
    expect(selected(host)).toEqual(["search-tab-custom"]);
  });

  it("state tab my and meals both select the Custom tab", () => {
    seed([OATS, BOWL]);
    const host = render({}, createElement(Dispatch, { action: { type: "setSearchTab", tab: "meals" } }));
    expect(selected(host)).toEqual(["search-tab-custom"]);
    expect(headings(host)).toEqual(["Foods you made", "Meals you made"]);
  });

  it("never renders in the first-meal draft or on desktop", () => {
    seed([OATS]);
    const draft = render({ draft: { query: "", onQueryChange: () => {}, onSelect: () => {}, onCreateCustom: () => {} } });
    expect(draft.querySelector('[data-testid="search-tabs"]')).toBeNull();
    act(() => { mounted?.root.unmount(); });
    const desktop = render({ desktop: true });
    expect(desktop.querySelector('[data-testid="search-tabs"]')).toBeNull();
    expect(desktop.querySelector(".desktop-search-tabs")).not.toBeNull();
  });
});

describe("Orbit groups and headings", () => {
  it("All tab: up to 3 foods logged twice at this meal under Often at {meal}, the rest under All results", () => {
    const diary: DiaryEntry[] = [];
    let at = 1;
    for (const meal of ["breakfast", "lunch", "dinner", "snacks"]) {
      for (let i = 0; i < 2; i += 1) {
        diary.push({ id: `e${at}`, date: "2026-12-22", foodId: BANANA, grams: 118, name: "Banana", meal, addedAt: at });
        at += 1;
      }
    }
    seed([], diary);
    const host = render();
    const heads = headings(host);
    expect(heads).toHaveLength(2);
    expect(heads[0]).toMatch(/^Often at \S+/);
    expect(heads[1]).toBe("All results");
    const groups = cards(host);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.querySelector(`[data-result-row="${BANANA}"]`)).not.toBeNull();
    expect(groups[1]!.querySelector(`[data-result-row="${BANANA}"]`)).toBeNull();
  });

  it("All tab with no history and no query carries no heading", () => {
    seed([OATS]);
    const host = render();
    expect(headings(host)).toEqual([]);
  });

  it("Favorites tab heads the list Your favorites", async () => {
    seed([OATS]);
    window.localStorage.setItem(FAVOURITES_KEY, JSON.stringify([{ foodId: BANANA, name: "Banana", starredAt: 100 }]));
    const host = render();
    click(tab(host, "favorites"));
    // The starred catalog food resolves once the catalogue read settles.
    await act(async () => { await Promise.resolve(); });
    expect(headings(host)).toEqual(["Your favorites"]);
    expect(cards(host)[0]!.querySelector(`[data-result-row="${BANANA}"]`)).not.toBeNull();
  });

  it("Custom tab holds custom foods under Foods you made and custom meals under Meals you made", () => {
    seed([OATS, BOWL]);
    const host = render();
    click(tab(host, "custom"));
    expect(headings(host)).toEqual(["Foods you made", "Meals you made"]);
    const groups = cards(host);
    expect(groups[0]!.querySelector('[data-result-row="custom-oats"]')).not.toBeNull();
    expect(groups[0]!.querySelector('[data-result-row="quick-bowl"]')).toBeNull();
    expect(groups[1]!.querySelector('[data-result-row="quick-bowl"]')).not.toBeNull();
    expect(sub(host, "custom-oats")).toContain("Custom food");
    expect(sub(host, "quick-bowl")).toContain("Custom meal");
  });
});

describe("Orbit row kcal is for the row's starting amount", () => {
  it("recovers missing calories for the displayed portion just like the phone editor", () => {
    const food = { ...FOOD_MAP[BANANA]!, per100g: { protein: 2, carbohydrates: 12, fiber: 2, totalFat: 1 } };
    const host = render({}, <OrbitResultRow food={{ ...food, id: "cached" }}
      start={{ amount: 150, grams: 150, unit: "g", from: "logged" }}
      usual={null} exclusions={[]} focusFirst={false} getCatalogFood={() => undefined} />);
    // 57 kcal per 100 g, scaled to 150 g and rounded to the nearest kcal.
    expect(kcal(host, "cached")).toMatch(/^86\b/);
  });

  it("never logged solid: 100 g, so kcal is the per-100 g energy", () => {
    seed();
    const host = render();
    expect(kcal(host, BANANA)).toMatch(/^89\b/);
    expect(sub(host, BANANA)).toMatch(/^100\s*g\b/);
  });

  it("never logged liquid: 100 mL weighed by the food's own cup (245 g per cup), so 42 x 103.56 / 100", () => {
    seed();
    const host = render();
    expect(sub(host, MILK)).toMatch(/^100\s*mL\b/);
    // The editor and diary round 43.4952 to 43.50 before formatting whole kcal.
    expect(kcal(host, MILK)).toMatch(/^44\b/);
  });

  it("last logged as 5.5 oz: the ring is for 5.5 oz, not 100 g", () => {
    const entry: DiaryEntry = { id: "e1", date: "2026-12-22", foodId: BANANA, grams: 5.5 * 28.3495, amount: 5.5, unit: "oz", name: "Banana", meal: "breakfast", addedAt: 5 };
    seed([], [entry]);
    const host = render();
    expect(sub(host, BANANA)).toMatch(/^5\.5\s*oz\b/);
    // 89 kcal per 100 g x 155.92 g / 100 = 138.77
    expect(kcal(host, BANANA)).toMatch(/^139\b/);
  });

  it("custom food: its own serving, so the ring carries the per-serving energy", () => {
    seed([OATS]);
    const host = render();
    click(tab(host, "custom"));
    expect(sub(host, "custom-oats")).toContain("Custom food");
    // 240 kcal per 240 g serving, start = 1 serving (240 g)
    expect(kcal(host, "custom-oats")).toMatch(/^240\b/);
  });
});

describe("Orbit row interactions", () => {
  it("tapping a row opens the portion with no preset grams or amount", () => {
    seed();
    const host = render();
    click(row(host, BANANA));
    expect(latest?.portion?.foodId).toBe(BANANA);
    expect(latest?.portion?.presetGrams).toBeUndefined();
    expect(latest?.portion?.presetAmount).toBeUndefined();
  });

  it("tapping the star stars the food without opening it", () => {
    seed();
    const host = render();
    const star = row(host, BANANA).parentElement!.querySelector<HTMLElement>('[data-testid="food-star"]')!;
    expect(star).not.toBeNull();
    click(star);
    expect(latest?.portion).toBeNull();
    expect(star.getAttribute("aria-pressed")).toBe("true");
    expect(star.classList.contains("is-on")).toBe(true);
  });

  it("the barcode button stays beside the field with and without a query", () => {
    seed();
    const host = render();
    const barcode = () => host.querySelector<HTMLButtonElement>(".orb-barcode-btn[aria-label=\"Scan barcode\"]");
    expect(barcode()).not.toBeNull();
    expect(host.querySelector(".ins-barcode-in-field")).toBeNull();
    const input = host.querySelector<HTMLInputElement>("#food-search")!;
    changeInput(input, "oat");
    expect(barcode()).not.toBeNull();
    changeInput(input, "");
    expect(barcode()).not.toBeNull();
  });

  it("the no-results view offers Create custom food", () => {
    seed([OATS]);
    const host = render();
    click(tab(host, "custom"));
    changeInput(host.querySelector<HTMLInputElement>("#food-search")!, "zzzzz");
    const empty = host.querySelector<HTMLElement>('[data-testid="search-empty"]')!;
    expect(empty).not.toBeNull();
    expect(empty.textContent).toContain("No foods match this search.");
    expect(empty.querySelector('[data-testid="search-create-food"]')).not.toBeNull();
  });
});
