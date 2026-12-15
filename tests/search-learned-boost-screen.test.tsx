import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { SearchScreen } from "../src/components/SearchScreen";
import { registerCatalog } from "../src/data/catalogAccess";
import { CATALOG_FOODS } from "../src/data/catalog";
import type { Food } from "../src/data/foodTypes";
import { clearOnlineSearchCache } from "../src/lib/onlineFoodSearch";
import { USUAL_PICKS_STORAGE_KEY, type UsualPick } from "../src/lib/usualFoods";

const BEEF_93_COOKED = "usda-174755";

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => body,
  };
}

let mounted: { root: Root; host: HTMLElement } | undefined;
function mount(node: ReactNode) {
  mounted?.root.unmount();
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => { root.render(node); });
  mounted = { root, host };
  return host;
}
function typeInto(host: HTMLElement, text: string) {
  const input = host.querySelector<HTMLInputElement>("#food-search")!;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const flush = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const rows = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>("[data-result-row]")];

function seedPicks(picks: UsualPick[]) {
  window.localStorage.setItem(USUAL_PICKS_STORAGE_KEY, JSON.stringify(picks));
}

async function searchFor(foods: Food[], query: string) {
  registerCatalog(foods, Object.fromEntries(foods.map((food) => [food.id, food])));
  const host = mount(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(SearchScreen))));
  await flush(0);
  typeInto(host, query);
  await flush(400);
  return host;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  window.localStorage.clear();
  clearOnlineSearchCache();
  // The online databases answer with nothing: only the catalogue is searched.
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = String(input);
    if (url.includes("openfoodfacts")) return jsonResponse(200, { hits: [], products: [] });
    return jsonResponse(200, { foods: [] });
  }));
});
afterEach(() => {
  mounted?.root.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  vi.useRealTimers();
  registerCatalog([], {});
  clearOnlineSearchCache();
});

describe("the search screen with learned picks", () => {
  it('puts Fin\'s cooked 93% lean ground beef first for "93 lean" with the "Your usual" badge', async () => {
    const now = Date.now();
    seedPicks([
      { query: "93 le", foodId: BEEF_93_COOKED, at: now - 3 * 86_400_000 },
      { query: "93 lean", foodId: BEEF_93_COOKED, at: now - 2 * 86_400_000 },
      { query: "93 lean", foodId: BEEF_93_COOKED, at: now - 86_400_000 },
    ]);
    const foods = CATALOG_FOODS.filter((food) => /\b93% lean/.test(food.name));
    const host = await searchFor(foods, "93 lean");
    const [first, second] = rows(host);
    expect(first.getAttribute("data-result-row")).toBe(BEEF_93_COOKED);
    expect(first.querySelector(".search-usual-badge")?.textContent).toBe("Your usual");
    expect(first.querySelector(".search-usual-why")?.textContent).toBe('Picked 3 times for searches like "93 lean"');
    expect(second.querySelector(".search-usual-badge")).toBeNull();
  });

  it("badges the usual food right after an exact name match, which stays first", async () => {
    const now = Date.now();
    const guacamole: Food = { id: "usda-guac", name: "Guacamole", source: "usda", per100g: { energy: 160 }, servings: [], custom: false };
    const cups: Food = { id: "usda-guac-cups", name: "Guacamole cups", brand: "Kirkland Signature", source: "usda", per100g: { energy: 155 }, servings: [], custom: false };
    seedPicks([0, 1, 2].map((i) => ({ query: "guacamole", foodId: cups.id, at: now - i * 86_400_000 })));
    const host = await searchFor([cups, guacamole], "guacamole");
    const [first, second] = rows(host);
    expect(first.getAttribute("data-result-row")).toBe(guacamole.id);
    expect(first.querySelector(".search-usual-badge")).toBeNull();
    expect(second.getAttribute("data-result-row")).toBe(cups.id);
    expect(second.querySelector(".search-usual-badge")?.textContent).toBe("Your usual");
    expect(second.querySelector(".search-usual-why")?.textContent).toBe('Picked 3 times for "guacamole"');
  });
});
