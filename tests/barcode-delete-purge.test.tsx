import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { SearchScreen } from "../src/components/SearchScreen";
import { clearBarcodeLookupCache, lookupBarcode, reloadRememberedFoods, rememberBarcodeFood, clearRememberedFoods, rememberedBarcodeFoods, forgetDeletedFood, restoreForgottenFood, getRememberedFood, getRememberedFoodsByGtin } from "../src/lib/barcodeLookup";
import { canonicalizeProductBarcode } from "../backend/food-data/gtin";
import { isDeletedFood } from "../src/lib/deletedFoods";
import { getFoodResolver } from "../src/lib/foods";
import { defaultState, STORAGE_KEY, type CustomFood, type DiaryEntry, type PersistedState } from "../src/lib/storage";

/** Deleting a custom food that has a barcode removes that barcode from the device: a rescan looks it up fresh, name
 *  search stops showing it, and the diary keeps what was logged. */

const CODE = "036000291452";
const FOOD: CustomFood = {
  id: "custom-zzz",
  name: "Zebra granola",
  gtinUpc: CODE,
  servingGrams: 50,
  servingLabel: "1 serving",
  perServing: { energy: 210, protein: 6, carbohydrates: 30, totalFat: 7 },
  createdAt: 1,
};

let mounted: { root: Root; host: HTMLElement } | undefined;
let api: ReturnType<typeof useAppState>;
let fetchSpy: ReturnType<typeof vi.fn>;

function Probe() {
  api = useAppState();
  return null;
}

function seed(customFoods: CustomFood[], diary: DiaryEntry[] = []) {
  const state: PersistedState = {
    ...defaultState(),
    customFoods,
    diary,
    firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
  };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function render(search = false) {
  mounted?.root.unmount();
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(createElement(UndoToastProvider, null, createElement(AuthProvider, null,
      createElement(AppStateProvider, null, search ? createElement(SearchScreen) : null, createElement(Probe)))));
  });
  mounted = { root, host };
  return host;
}

const lookup = () => lookupBarcode(CODE, undefined, undefined, { customFoods: api.state.customFoods });
const names = async () => {
  const result = await lookup();
  return result.status === "match" ? result.foods.map((f) => f.name) : [];
};
/** What the scanner does with a single match: remember it, then open it. */
async function scan() {
  const result = await lookup();
  if (result.status === "match") rememberBarcodeFood(result.foods[0]);
  return result;
}
const remove = () => act(() => { api.dispatch({ type: "deleteCustomFood", id: FOOD.id }); });
const restore = () => act(() => { api.dispatch({ type: "restoreCustomFood", food: FOOD }); });
const entry: DiaryEntry = { id: "e1", date: "2026-12-22", foodId: FOOD.id, grams: 50, name: FOOD.name, meal: "breakfast", addedAt: 5 };

function typeQuery(host: HTMLElement, text: string) {
  const input = host.querySelector<HTMLInputElement>('input[type="search"], [role="searchbox"], input')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const rowNames = (host: HTMLElement) => [...host.querySelectorAll(".food-row.search-result .food-name, .food-row.search-result .orb-result-name-head")].map((el) => el.textContent);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fetchSpy = vi.fn(async () => new Response(JSON.stringify({ status: 0 }), { status: 200 }));
  vi.stubGlobal("fetch", fetchSpy);
  window.localStorage.clear();
  clearRememberedFoods();
  clearBarcodeLookupCache();
});

afterEach(() => {
  act(() => { mounted?.root.unmount(); });
  mounted = undefined;
  window.localStorage.clear();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each([["unused", [] as DiaryEntry[]], ["still in the diary", [entry]]])("deleting a barcode custom food (%s)", (_label, diary) => {
  beforeEach(() => {
    seed([FOOD], diary);
  });

  it("rescan asks the network again and never returns the deleted food", async () => {
    render();
    await scan();
    remove();
    fetchSpy.mockClear();
    expect(await names()).toEqual([]);
    expect(fetchSpy).toHaveBeenCalled();
    reloadRememberedFoods();
    clearBarcodeLookupCache();
    expect(await names()).toEqual([]);
  });

  it("name search does not show it", async () => {
    render();
    await scan();
    remove();
    const host = render(true);
    typeQuery(host, "zebra granola");
    expect(rowNames(host)).not.toContain(FOOD.name);
  });

  it("logged history and its nutrition are untouched", async () => {
    render();
    await scan();
    remove();
    expect(api.state.diary.map((e) => [e.foodId, e.grams, e.name])).toEqual(diary.map((e) => [e.foodId, e.grams, e.name]));
    if (diary.length) expect(getFoodResolver(api.state.customFoods)(FOOD.id)?.per100g.energy).toBe(420);
  });

  it("Undo brings it back, and it is found on scan again", async () => {
    render();
    await scan();
    remove();
    restore();
    expect(await names()).toEqual([FOOD.name]);
  });

  it("adding it again works", async () => {
    render();
    await scan();
    remove();
    act(() => { api.dispatch({ type: "updateCustomFood", food: { ...FOOD, id: "custom-again", name: "Zebra two" } }); });
    expect(await names()).toEqual(["Zebra two"]);
  });
});

it("a copy left behind by an earlier build is cleared at launch", async () => {
  seed([]);
  rememberBarcodeFood({ id: FOOD.id, name: FOOD.name, source: "label", gtinUpc: CODE, per100g: { energy: 420 }, servings: [] });
  render();
  expect(rememberedBarcodeFoods()).toEqual([]);
  expect(await names()).toEqual([]);
});

it("an online product scanned after the deletion survives the next launch", () => {
  const online = { id: "off-1", name: "Online granola", source: "label" as const, gtinUpc: CODE, per100g: { energy: 400 }, servings: [] };
  const copy = { ...online, id: FOOD.id, name: FOOD.name };
  seed([{ ...FOOD, archived: true }], [entry, { ...entry, id: "e2", foodId: online.id, name: online.name }]);
  rememberBarcodeFood(copy);
  rememberBarcodeFood(online);
  render();
  expect(rememberedBarcodeFoods().map((f) => f.id)).toEqual([online.id]);
  expect(isDeletedFood(online.id, api.state.customFoods)).toBe(false);
});

describe("forgetDeletedFood", () => {
  const off = (id: string, gtinUpc: string) => ({ id, name: id, source: "label" as const, gtinUpc, per100g: { energy: 100 }, servings: [] });
  const nobody = () => false;
  const OTHER = "012000001086";
  const scan = () => {
    const result = canonicalizeProductBarcode(CODE);
    if (!result.ok) throw new Error("bad code");
    return result;
  };
  const answerMatch = () => fetchSpy.mockImplementation(async () => new Response(JSON.stringify({
    status: 1, code: "0036000291452",
    product: { code: "0036000291452", product_name: "Online granola", nutriments: { "energy-kcal_100g": 400, proteins_100g: 10, carbohydrates_100g: 60, fat_100g: 13 } },
  }), { status: 200 }));

  it("removes every spelling of the code, on disk too, and leaves other barcodes", () => {
    rememberBarcodeFood(off("a", CODE));
    rememberBarcodeFood(off("b", "0036000291452"));
    rememberBarcodeFood(off("c", "00036000291452"));
    rememberBarcodeFood(off("keep", OTHER));
    forgetDeletedFood({ id: "custom-x", gtinUpc: "0036000291452" }, nobody);
    reloadRememberedFoods();
    expect(rememberedBarcodeFoods().map((f) => f.id)).toEqual(["keep"]);
  });

  it("keeps a referenced food by id but hides it, until it is picked again", () => {
    rememberBarcodeFood(off("a", CODE));
    forgetDeletedFood({ id: "custom-x", gtinUpc: CODE }, () => true);
    reloadRememberedFoods();
    expect(getRememberedFood("a")?.per100g.energy).toBe(100);
    expect(getRememberedFoodsByGtin(scan())).toEqual([]);
    expect(rememberedBarcodeFoods()).toEqual([]);
    expect(isDeletedFood("a", [])).toBe(true);
    rememberBarcodeFood(off("a", CODE));
    reloadRememberedFoods();
    expect(rememberedBarcodeFoods().map((f) => f.id)).toEqual(["a"]);
  });

  it("Undo puts the removed entries back", () => {
    rememberBarcodeFood(off("a", CODE));
    forgetDeletedFood({ id: "custom-x", gtinUpc: CODE }, nobody);
    restoreForgottenFood("custom-x");
    reloadRememberedFoods();
    expect(rememberedBarcodeFoods().map((f) => f.id)).toEqual(["a"]);
  });

  it("drops the session's cached match and miss", async () => {
    answerMatch();
    expect((await lookupBarcode(CODE)).status).toBe("match");
    fetchSpy.mockClear();
    await lookupBarcode(CODE);
    expect(fetchSpy).not.toHaveBeenCalled();
    forgetDeletedFood({ id: "custom-x", gtinUpc: CODE }, nobody);
    await lookupBarcode(CODE);
    expect(fetchSpy).toHaveBeenCalled();

    clearBarcodeLookupCache();
    clearRememberedFoods();
    vi.stubEnv("VITE_BARCODE_LOOKUP_URL", "https://proxy.test/barcode"); // a clean "not found" is only cached when every source agrees
    fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ status: "not-found" }), { status: 200 }));
    expect((await lookupBarcode(CODE)).status).toBe("not-found");
    fetchSpy.mockClear();
    await lookupBarcode(CODE);
    expect(fetchSpy).not.toHaveBeenCalled();
    forgetDeletedFood({ id: "custom-x", gtinUpc: CODE }, nobody);
    await lookupBarcode(CODE);
    expect(fetchSpy).toHaveBeenCalled();
  });

  it("never throws on corrupt or refusing storage", () => {
    for (const raw of ["{not json", "[1,2]", "null", JSON.stringify({ a: 5, b: null })]) {
      window.localStorage.setItem("bloom:barcode-foods:v1", raw);
      reloadRememberedFoods();
      expect(() => forgetDeletedFood({ id: "custom-x", gtinUpc: CODE }, nobody)).not.toThrow();
    }
    rememberBarcodeFood(off("a", CODE));
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => { throw new Error("full"); });
    expect(() => forgetDeletedFood({ id: "custom-x", gtinUpc: CODE }, nobody)).not.toThrow();
  });
});
