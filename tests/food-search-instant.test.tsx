import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ONLINE_SEARCH_DEBOUNCE_MS, SearchScreen } from "../src/components/SearchScreen";
import { registerCatalog } from "../src/data/catalogAccess";
import type { Food } from "../src/data/foodTypes";
import { clearOnlineSearchCache, peekOnlineSearch, searchOnlineFoods } from "../src/lib/onlineFoodSearch";
import { holdShownRows, LruMap } from "../src/lib/searchCache";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { defaultState, STORAGE_KEY } from "../src/lib/storage";
import { AuthProvider } from "../src/state/AuthContext";

const food = (id: string, name: string): Food =>
  ({ id, name, per100g: { energy: 100 }, servings: [{ label: "100 g", grams: 100 }], source: "usda" }) as unknown as Food;

const LOCAL = [food("l1", "Plantain, raw"), food("l2", "Plantain, cooked"), food("l3", "Plantain chips"), food("l4", "Plantain, fried")];

const offHit = (code: string, name: string) => ({
  code, product_name: name, serving_quantity: 30, serving_size: "30 g",
  nutriments: { "energy-kcal_100g": 500, proteins_100g: 2, carbohydrates_100g: 60, fat_100g: 25 },
});
const json = (body: unknown, status = 200) => ({
  ok: status < 300, status, headers: new Headers({ "content-type": "application/json" }), json: async () => body,
});
const USDA = "/functions/v1/usda-search";
const usdaItem = {
  fdcId: 991, description: "PLANTAIN CRISPS", dataType: "Branded", brandOwner: "Acme",
  foodNutrients: [{ nutrientNumber: "208", unitName: "KCAL", value: 480 }],
};

let mounted: { root: Root; host: HTMLElement } | undefined;
function ProviderProbe({ onRender }: { onRender: (query: string) => void }) {
  onRender(useAppState().state.search.query);
  return null;
}

function screen(onRender?: (query: string) => void) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => { root.render(createElement(AuthProvider, null,
    createElement(AppStateProvider, null, createElement(SearchScreen),
      onRender && createElement(ProviderProbe, { onRender })))); });
  mounted = { root, host };
  return host;
}
function typeInto(host: HTMLElement, text: string) {
  const input = host.querySelector<HTMLInputElement>("#food-search")!;
  act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const rows = (host: HTMLElement) => Array.from(host.querySelectorAll("[data-result-row] .orb-result-name"), (row) => row.textContent);
const flush = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const after = <T,>(ms: number, value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  clearOnlineSearchCache();
  registerCatalog(LOCAL, Object.fromEntries(LOCAL.map((item) => [item.id, item])));
  vi.stubEnv("VITE_SUPABASE_URL", "https://project.supabase.co");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_abc123");
});
afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted = undefined;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  registerCatalog([], {});
  clearOnlineSearchCache();
});

describe("local results first", () => {
  it("shows device matches in the keystroke's own render, and asks online only after the short pause", async () => {
    const fetchMock = vi.fn((_url: string) => new Promise(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    const host = screen();
    await flush(0);
    typeInto(host, "plantain");
    expect(rows(host)).toHaveLength(4);
    expect(host.querySelector('[data-testid="search-pending-more"]')).not.toBeNull();
    await flush(ONLINE_SEARCH_DEBOUNCE_MS - 1);
    expect(fetchMock).not.toHaveBeenCalled();
    await flush(1);
    expect(fetchMock).toHaveBeenCalled();
    expect(ONLINE_SEARCH_DEBOUNCE_MS).toBeGreaterThanOrEqual(120);
    expect(ONLINE_SEARCH_DEBOUNCE_MS).toBeLessThanOrEqual(180);
  });

  it("merges each source as it arrives, below the rows already on screen", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      if (String(url).includes(USDA)) return after(900, json({ status: "ok", foods: [usdaItem] }));
      if (String(url).includes("search.openfoodfacts.org")) return after(300, json({ hits: [offHit("111", "Plantain")] }));
      return after(10, json({}, 404));
    }));
    const host = screen();
    await flush(0);
    typeInto(host, "plantain");
    const before = rows(host);
    const started = Date.now();
    // Open Food Facts is in; USDA is still answering.
    await flush(ONLINE_SEARCH_DEBOUNCE_MS + 300);
    expect(Date.now() - started).toBeLessThan(500);
    const partial = rows(host);
    expect(partial).toHaveLength(5);
    expect(host.querySelector('[data-testid="search-pending-more"]')).not.toBeNull();
    await flush(700);
    const whole = rows(host);
    expect(whole).toHaveLength(6);
    expect(host.querySelector('[data-testid="search-pending-more"]')).toBeNull();
    // The exact name may lead; the rows that were under the finger keep their order.
    for (const list of [partial, whole]) expect(list.filter((name) => before.slice(0, 3).includes(name))).toEqual(before.slice(0, 3));
    expect(whole.indexOf(before[0]!)).toBeLessThanOrEqual(1);
  });
});

describe("cache", () => {
  const answer = () => vi.fn(async (url: string) => {
    if (String(url).includes("search.openfoodfacts.org")) return json({ hits: [offHit("222", "Plantain Puffs")] });
    return json({ status: "ok", foods: [] });
  });

  it("shows an answered query again at once, with no request and no pending state", async () => {
    const fetchMock = answer();
    vi.stubGlobal("fetch", fetchMock);
    await searchOnlineFoods("plantain");
    const calls = fetchMock.mock.calls.length;
    const host = screen();
    await flush(0);
    typeInto(host, "plantain");
    expect(host.textContent).toContain("Plantain Puffs");
    expect(host.querySelector('[data-testid="search-pending-more"]')).toBeNull();
    await flush(1000);
    expect(fetchMock.mock.calls.length).toBe(calls);
  });

  it("reuses the answer for a shorter start of the text while the longer query is in flight", async () => {
    vi.stubGlobal("fetch", answer());
    await searchOnlineFoods("plantain");
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    expect(peekOnlineSearch("plantain puf")).toMatchObject({ exact: false });
    const host = screen();
    await flush(0);
    typeInto(host, "plantain puf");
    expect(host.textContent).toContain("Plantain Puffs");
    expect(host.querySelector('[data-testid="search-pending-more"]')).not.toBeNull();
  });

  it("forgets the entry used longest ago", () => {
    const cache = new LruMap<number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.get("a");
    cache.set("c", 3);
    expect([cache.get("a"), cache.get("b"), cache.get("c"), cache.size]).toEqual([1, undefined, 3, 2]);
  });
});

describe("stale answers", () => {
  it("cancels the older request and ignores its late answer", async () => {
    let release: () => void = () => {};
    const aborted: boolean[] = [];
    vi.stubGlobal("fetch", vi.fn((url: string, init?: { signal?: AbortSignal }) => {
      const text = String(url);
      if (text.includes("search.openfoodfacts.org") && new URL(text).searchParams.get("q") === "plan") {
        init?.signal?.addEventListener("abort", () => aborted.push(true));
        return new Promise((resolve) => { release = () => resolve(json({ hits: [offHit("333", "Plantain Stale Snack")] })); });
      }
      if (text.includes("search.openfoodfacts.org")) return Promise.resolve(json({ hits: [] }));
      return Promise.resolve(json({ status: "ok", foods: [] }));
    }));
    const host = screen();
    await flush(0);
    typeInto(host, "plan");
    await flush(ONLINE_SEARCH_DEBOUNCE_MS);
    typeInto(host, "plantain");
    await flush(ONLINE_SEARCH_DEBOUNCE_MS + 50);
    expect(aborted.length).toBeGreaterThan(0);
    await act(async () => { release(); });
    await flush(100);
    expect(host.textContent).not.toContain("Stale Snack");
    expect(rows(host)).toHaveLength(4);
  });
});

describe("holding rows in place", () => {
  const items = (ids: string) => ids.split("").map((id) => ({ id }));
  const ids = (list: { id: string }[]) => list.map((item) => item.id).join("");

  it("keeps the shown rows first, lets a new exact match lead, and drops rows that left", () => {
    expect(ids(holdShownRows(items("xaybz"), ["a", "b"], () => false))).toBe("abxyz");
    expect(ids(holdShownRows(items("eab"), ["a", "b"], (item) => item.id === "e"))).toBe("eab");
    expect(ids(holdShownRows(items("xb"), ["a", "b"], () => false))).toBe("bx");
    expect(ids(holdShownRows(items("xy"), [], () => false))).toBe("xy");
  });
});


it("profiles the first letter and warm typing through the mounted sheet", async () => {
  const { CATALOG_FOODS } = await import("../src/data/catalog");
  const { isSearchIndexWarm } = await import("../src/lib/search");
  registerCatalog(CATALOG_FOODS, Object.fromEntries(CATALOG_FOODS.map(f => [f.id, f])));
  vi.stubGlobal("fetch", vi.fn(async () => json({ status: "ok", foods: [], hits: [] })));
  const host = screen();
  const measure = (query: string) => {
    const start = performance.now();
    typeInto(host, query);
    return performance.now() - start;
  };
  const first = measure("c");
  expect(rows(host).length).toBeGreaterThan(0);
  // A cold keystroke must not finish 8k index builds synchronously.
  expect(isSearchIndexWarm(CATALOG_FOODS)).toBe(false);
  await flush(5000);
  expect(isSearchIndexWarm(CATALOG_FOODS)).toBe(true);
  const keys = ["ch", "chi", "chic", "chick", "chicke", "chicken", "chicken b", "chicken br", "chicken bre"];
  const times = keys.map(measure);
  const repeat = keys.slice(0, -1).reverse().map(measure);
  const mean = (v: number[]) => Math.round(v.reduce((a, b) => a + b) / v.length * 10) / 10;
  console.log("sheet ms", { first, warm: mean(times), back: mean(repeat) });
}, 30000);

it("shows a logged catalogue product at zero and one letter, with its brand and last serving", async () => {
  const logged = { ...food("usda-777771", "Plantain crisps"), brand: "Fin Farms", dataset: "openfoodfacts" as const };
  const catalog = [...LOCAL, logged];
  registerCatalog(catalog, Object.fromEntries(catalog.map(f => [f.id, f])));
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...defaultState(), diary: [{
    id: "diary-1", foodId: logged.id, date: "2026-12-26", name: logged.name,
    grams: 37, addedAt: Date.now(), meal: "breakfast",
  }] }));
  const fetchMock = vi.fn(async () => json({ hits: [] }));
  vi.stubGlobal("fetch", fetchMock);
  const host = screen();
  await flush(0);
  for (const query of ["", "p", "f", "pla"]) {
    typeInto(host, query);
    const top = host.querySelector("[data-result-row]")!;
    expect(top.getAttribute("data-result-row")).toBe(logged.id);
    expect(top.textContent).toContain("Fin Farms");
    expect(top.textContent).toContain("37");
    expect(fetchMock).not.toHaveBeenCalled();
  }
});

it("coalesces a normalized query, streams the first hydrated hit and detaches only the cancelled listener", async () => {
  const signals: AbortSignal[] = [];
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    signals.push(init.signal!);
    if (url.includes(USDA)) return after(900, json({ status: "ok", foods: [] }));
    if (url.includes("/product/")) return after(700, json({ product: offHit("223", "Plantain bars") }));
    return after(100, json({ hits: [offHit("224", "Plantain flakes"), { code: "223" }, { code: "223" }] }));
  });
  vi.stubGlobal("fetch", fetchMock);
  const controller = new AbortController();
  const cancelled = vi.fn();
  const partial = vi.fn();
  const first = searchOnlineFoods("  PLANTAIN ", { signal: controller.signal, onPartial: cancelled });
  const second = searchOnlineFoods("plantain", { onPartial: partial });
  controller.abort();
  await expect(first).rejects.toMatchObject({ name: "AbortError" });
  expect(signals.every(signal => !signal.aborted)).toBe(true);
  await flush(100);
  expect(cancelled).not.toHaveBeenCalled();
  expect(partial.mock.calls[0][0][0].name).toContain("Plantain flakes");
  const replay = vi.fn();
  const third = searchOnlineFoods("plantain", { onPartial: replay });
  expect(replay).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  const offUrl = fetchMock.mock.calls.find(([url]) => url.includes("search.openfoodfacts"))![0];
  expect(new URL(offUrl).searchParams.get("fields")).toContain("nutriments");
  await flush(800);
  expect((await second).foods).toHaveLength(2);
  expect(await third).toEqual(await second);
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it("starts independent OFF fallbacks together and shares product lookups across pages", async () => {
  const fetchMock = vi.fn(async (url: string) => {
    if (url.includes(USDA)) return json({ status: "ok", foods: [] });
    if (url.includes("/product/")) return after(100, json({ product: offHit("777", "Acme Crisps") }));
    const term = new URL(url).searchParams.get("q");
    return after(100, json({ hits: term?.includes("signature") ? [] : [{ code: "777" }] }));
  });
  vi.stubGlobal("fetch", fetchMock);
  const result = searchOnlineFoods("acme signature crisps");
  await flush(100);
  expect(fetchMock.mock.calls.filter(([url]) => url.includes("search.openfoodfacts"))).toHaveLength(4);
  await flush(200);
  expect((await result).foods).toHaveLength(1);
  expect(fetchMock.mock.calls.filter(([url]) => url.includes("/product/"))).toHaveLength(1);
});

it("keeps typing local, then saves the query for Back when leaving for a food", async () => {
  const render = vi.fn();
  const host = screen(render);
  await flush(0);
  render.mockClear();
  for (const text of ["p", "pl", "pla", "plan"]) typeInto(host, text);
  expect(render).not.toHaveBeenCalled();
  act(() => host.querySelector<HTMLButtonElement>("[data-result-row]")!.click());
  expect(render).toHaveBeenLastCalledWith("plan");
});

it("reuses the same USDA brand page for a longer query", async () => {
  const queries: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (!url.includes(USDA)) return json({ hits: [] });
    queries.push(JSON.parse(String(init.body)).query);
    return json({ status: "ok", foods: [usdaItem] });
  }));
  await searchOnlineFoods("plantain chip");
  await searchOnlineFoods("plantain chips");
  expect(queries).toEqual(["plantain chip", "plantain", "plantain chips"]);
});
