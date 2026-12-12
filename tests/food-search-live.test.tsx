import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { SearchScreen } from "../src/components/SearchScreen";
import { registerCatalog } from "../src/data/catalogAccess";
import type { Food } from "../src/data/foodTypes";
import {
  clearOnlineSearchCache,
  queryRetryWords,
  relaxedQuery,
  searchOnlineFoods,
} from "../src/lib/onlineFoodSearch";
import { filterFoods } from "../src/lib/search";

const OFF_ORGANIC = {
  code: "0096602206599",
  product_name: "Kirkland Organic Coconut Water",
  nutriments: { "energy-kcal_100g": 18, proteins_100g: 0.7, carbohydrates_100g: 3.7, fat_100g: 0 },
  serving_quantity: 330,
  serving_size: "330 ml",
};

const FDC_SIGNATURE = {
  fdcId: 2266149,
  description: "KIRKLAND SIGNATURE ORGANIC COCONUT WATER",
  dataType: "Branded",
  brandOwner: "Costco Wholesale",
  gtinUpc: "096619274833",
  foodNutrients: [{ nutrientNumber: "208", unitName: "KCAL", value: 19 }],
};

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => body,
  };
}

/** Open Food Facts matches every word: only "kirkland coconut water" (and its
 *  words) find the organic record, never the phrase with "signature". */
function offAnswer(url: string) {
  const q = new URL(url).searchParams.get("q") ?? "";
  const words = q.split(" ");
  const finds = !words.includes("signature") && words.every((w) => ["kirkland", "coconut", "water"].includes(w));
  return jsonResponse(200, { hits: finds ? [{ ...OFF_ORGANIC, brands: undefined }] : [] });
}

beforeEach(() => {
  clearOnlineSearchCache();
  try { sessionStorage.clear(); } catch { /* none */ }
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  registerCatalog([], {});
  clearOnlineSearchCache();
});

describe("range labels in the query", () => {
  it("drops 'signature' from remote queries and keeps it out of the retry words", () => {
    expect(relaxedQuery("kirkland signature coconut water")).toBe("kirkland coconut water");
    expect(relaxedQuery("signature")).toBe("signature");
    expect(queryRetryWords("kirkland signature coconut water")).toEqual(["kirkland", "coconut", "water"]);
  });
});

describe("Kirkland signature coconut water, USDA rate-limited", () => {
  it("still finds Kirkland coconut water through Open Food Facts and the local filter keeps it", async () => {
    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input);
      if (url.includes("api.nal.usda.gov")) return jsonResponse(429, { error: { code: "OVER_RATE_LIMIT" } });
      if (url.includes("search.openfoodfacts.org")) return offAnswer(url);
      return jsonResponse(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    const outcome = await searchOnlineFoods("kirkland signature coconut water");
    expect(outcome.sources).toEqual(["openfoodfacts"]);
    const kept = filterFoods(outcome.foods, "kirkland signature coconut water", "all");
    expect(kept.map((f) => f.name)).toContain("Kirkland Organic Coconut Water");
  });

  it("reports an unreachable status when both sources fail, instead of a silent empty list", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(503, {})));
    const outcome = await searchOnlineFoods("kirkland coconut water");
    expect(outcome.foods).toEqual([]);
    expect(outcome.status).toBe("error");
  });

  it("stops asking USDA for a while after a 429 so typing stays fast", async () => {
    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input);
      if (url.includes("api.nal.usda.gov")) return jsonResponse(429, {});
      return jsonResponse(200, { hits: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    await searchOnlineFoods("coconut water");
    const first = fetchMock.mock.calls.filter(([u]) => String(u).includes("api.nal.usda.gov")).length;
    await searchOnlineFoods("coconut watermelon");
    const second = fetchMock.mock.calls.filter(([u]) => String(u).includes("api.nal.usda.gov")).length;
    expect(first).toBe(1);
    expect(second).toBe(1);
  });
});

describe("server-side USDA route", () => {
  const SUPABASE = "https://project.supabase.co";
  beforeEach(() => {
    vi.stubEnv("VITE_SUPABASE_URL", SUPABASE);
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_abc123");
  });

  it("asks the food-search route first, with the public key and no USDA key in the request", async () => {
    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input);
      if (url.startsWith(`${SUPABASE}/functions/v1/food-search`)) return jsonResponse(200, { foods: [FDC_SIGNATURE] });
      return jsonResponse(200, { hits: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const outcome = await searchOnlineFoods("kirkland signature coconut water");
    expect(outcome.foods.some((f) => f.fdcId === 2266149)).toBe(true);
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("api.nal.usda.gov"))).toBe(false);
    const call = fetchMock.mock.calls.find(([u]) => String(u).includes("/functions/v1/food-search"))!;
    const init = call[1] as unknown as { headers: Record<string, string>; body: string };
    expect(init.headers.apikey).toBe("sb_publishable_abc123");
    expect(String(call[0])).not.toContain("api_key");
    expect(JSON.parse(init.body).query).toBe("kirkland signature coconut water");
  });

  it("falls back to searching USDA directly while the route is not configured", async () => {
    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input);
      if (url.includes("/functions/v1/food-search")) return jsonResponse(503, { error: "usda_not_configured" });
      if (url.includes("api.nal.usda.gov")) return jsonResponse(200, { foods: [FDC_SIGNATURE] });
      return jsonResponse(200, { hits: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const outcome = await searchOnlineFoods("kirkland signature coconut water");
    expect(outcome.foods.some((f) => f.fdcId === 2266149)).toBe(true);
    // The route is skipped for the next search rather than failing every keystroke.
    await searchOnlineFoods("kirkland signature coconut");
    const routeCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes("/functions/v1/food-search")).length;
    expect(routeCalls).toBe(1);
  });
});

/* ---------------------------- the search screen ---------------------------- */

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

describe("typing in the search screen", () => {
  it("shows a loading state, never 'No foods match' while the request is in flight, then the results", async () => {
    vi.useFakeTimers();
    registerCatalog([], {});
    let release: (value: ReturnType<typeof jsonResponse>) => void = () => {};
    const slow = new Promise<ReturnType<typeof jsonResponse>>((resolve) => { release = resolve; });
    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input);
      if (url.includes("api.nal.usda.gov")) return jsonResponse(429, {});
      if (url.includes("search.openfoodfacts.org/search")) {
        const q = new URL(url).searchParams.get("q") ?? "";
        if (q === "kirkland coconut water") return slow;
        return jsonResponse(200, { hits: [] });
      }
      return jsonResponse(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);

    const host = mount(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(SearchScreen))));
    await flush(0);
    typeInto(host, "kirkland signature coconut water");
    // The very first render after the keystroke: pending, not empty.
    expect(host.textContent).not.toContain("No foods match this search.");
    expect(host.querySelector('[data-testid="search-pending"]')).not.toBeNull();
    await flush(300);
    expect(host.textContent).not.toContain("No foods match this search.");
    expect(host.querySelector('[data-testid="search-pending"]')).not.toBeNull();

    release(jsonResponse(200, { hits: [{ ...OFF_ORGANIC }] }));
    await flush(50);
    expect(host.textContent).toContain("Kirkland Organic Coconut Water");
    expect(host.querySelector('[data-testid="search-pending"]')).toBeNull();
    expect(host.textContent).not.toContain("No foods match this search.");
  });

  it("restarts the search on each keystroke and ignores a stale answer", async () => {
    vi.useFakeTimers();
    const aborted: string[] = [];
    let first = true;
    const fetchMock = vi.fn(async (input: string, init?: { signal?: AbortSignal }) => {
      const url = String(input);
      if (url.includes("api.nal.usda.gov")) return jsonResponse(429, {});
      if (url.includes("search.openfoodfacts.org/search")) {
        const q = new URL(url).searchParams.get("q") ?? "";
        init?.signal?.addEventListener("abort", () => aborted.push(q));
        if (first) { first = false; return new Promise(() => {}); } // the first search never answers
        return jsonResponse(200, { hits: [{ ...OFF_ORGANIC }] });
      }
      return jsonResponse(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
    const host = mount(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(SearchScreen))));
    await flush(0);
    typeInto(host, "coconut");
    await flush(300);
    typeInto(host, "kirkland coconut water");
    await flush(300);
    await flush(50);
    expect(aborted).toContain("coconut");
    expect(host.textContent).toContain("Kirkland Organic Coconut Water");
  });

  it("says the databases could not be reached, with a retry, rather than 'No foods match'", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(503, {})));
    const host = mount(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(SearchScreen))));
    await flush(0);
    typeInto(host, "zzqx food");
    await flush(400);
    await flush(100);
    expect(host.querySelector('[data-testid="search-unreachable"]')).not.toBeNull();
    expect(host.textContent).not.toContain("No foods match this search.");
  });
});

void ({} as Food);
