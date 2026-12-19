import { act, createElement, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState, type PortionTarget } from "../src/state/AppStateContext";
import { CustomFoodScreen } from "../src/components/CustomFoodScreen";
import { PortionScreen } from "../src/components/PortionScreen";
import { lookupBarcode, rememberBarcodeFood } from "../src/lib/barcodeLookup";
import { customToFood } from "../src/lib/foods";
import { STORAGE_KEY, loadState, type CustomFood, type PersistedState } from "../src/lib/storage";
import { setFoodVerifyEnabledForTests } from "../src/lib/foodVerification/config";

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: React.ReactNode) {
  act(() => mounted?.root.unmount());
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted = { root, host };
  return host;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  setFoodVerifyEnabledForTests(false);
});

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted = undefined;
  setFoodVerifyEnabledForTests(null);
  vi.unstubAllGlobals();
});

type Draft = NonNullable<ReturnType<typeof useAppState>["state"]["customDraft"]>;

function FormHarness({ draft }: { draft?: Draft }) {
  const { dispatch } = useAppState();
  useEffect(() => {
    dispatch({ type: "openCustom", ...(draft ? { draft } : {}) });
  }, [dispatch, draft]);
  return createElement(CustomFoodScreen);
}

function mountForm(draft?: Draft) {
  return mount(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(FormHarness, { draft }))));
}

function clickSave(host: HTMLElement) {
  const btn = host.querySelector<HTMLButtonElement>('[data-testid="custom-food-save"]')!;
  act(() => btn.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

describe("custom food creation preserves serving amount and unit", () => {
  it("stores servingAmount and servingUnitId alongside servingGrams and servingLabel for a tbsp serving", () => {
    const host = mountForm({
      name: "Olive oil",
      servingGrams: "1",
      servingUnitId: "tbsp",
      values: { energy: "120", totalFat: "14" },
    });
    clickSave(host);
    const [food] = loadState().state.customFoods;
    expect(food.name).toBe("Olive oil");
    expect(food.servingAmount).toBe(1);
    expect(food.servingUnitId).toBe("tbsp");
    expect(food.servingLabel).toBe("1 tbsp");
    expect(food.servingGrams).toBeCloseTo(14.79, 1);
  });

  it("labels a gram-unit serving with its actual amount, not the generic '1 serving'", () => {
    const host = mountForm({
      name: "Chicken breast",
      servingGrams: "100",
      servingUnitId: "g",
      values: { energy: "165", protein: "31" },
    });
    clickSave(host);
    const [food] = loadState().state.customFoods;
    expect(food.servingLabel).toBe("100 g");
    expect(food.servingAmount).toBe(100);
    expect(food.servingUnitId).toBe("g");
    expect(food.servingGrams).toBe(100);
  });

  it("labels a 1 g serving as '1 g', not '1 serving'", () => {
    const host = mountForm({
      name: "Pinch of salt",
      servingGrams: "1",
      servingUnitId: "g",
      values: { energy: "0" },
    });
    clickSave(host);
    const [food] = loadState().state.customFoods;
    expect(food.servingLabel).toBe("1 g");
    expect(food.servingGrams).toBe(1);
  });

  it("stores the original amount for a non-gram unit with a fractional quantity", () => {
    const host = mountForm({
      name: "Honey",
      servingGrams: "0.5",
      servingUnitId: "tbsp",
      values: { energy: "64", carbohydrates: "17" },
    });
    clickSave(host);
    const [food] = loadState().state.customFoods;
    expect(food.servingAmount).toBe(0.5);
    expect(food.servingUnitId).toBe("tbsp");
    expect(food.servingLabel).toBe("0.5 tbsp");
    expect(food.servingGrams).toBeCloseTo(7.39, 1);
  });
});

const OIL: CustomFood = {
  id: "custom-oil",
  name: "Olive oil",
  servingGrams: 14.79,
  servingLabel: "1 tbsp",
  servingAmount: 1,
  servingUnitId: "tbsp",
  perServing: { energy: 120, totalFat: 14 },
  createdAt: 1,
};

describe("customToFood preserves the original serving unit on the Food", () => {
  it("copies servingAmount and servingUnitId onto the Food as customServingAmount and customServingUnitId", () => {
    const food = customToFood(OIL);
    expect(food.customServingAmount).toBe(1);
    expect(food.customServingUnitId).toBe("tbsp");
    expect(food.custom).toBe(true);
  });

  it("omits the custom serving fields for legacy custom foods that predate them", () => {
    const legacy: CustomFood = {
      id: "custom-legacy",
      name: "Old oats",
      servingGrams: 40,
      servingLabel: "1 serving",
      perServing: { energy: 150 },
      createdAt: 1,
    };
    const food = customToFood(legacy);
    expect(food.customServingAmount).toBeUndefined();
    expect(food.customServingUnitId).toBeUndefined();
  });

  it("does not duplicate the gram weight in the serving label when the label already states it", () => {
    const gramFood: CustomFood = {
      id: "custom-gram",
      name: "Chicken breast",
      servingGrams: 100,
      servingLabel: "100 g",
      servingAmount: 100,
      servingUnitId: "g",
      perServing: { energy: 165 },
      createdAt: 1,
    };
    const food = customToFood(gramFood);
    expect(food.servings[0].label).toBe("100 g");
    expect(food.servings[0].label).not.toContain("(");
  });

  it("keeps the parenthetical gram weight for non-gram labels", () => {
    const food = customToFood(OIL);
    expect(food.servings[0].label).toBe("1 tbsp (14.79 g)");
    expect(food.servings[0].grams).toBeCloseTo(14.79, 1);
  });

  it("still derives correct per-100g values from the per-serving amounts", () => {
    const food = customToFood(OIL);
    // 120 kcal per 14.79 g serving -> 811.36 kcal per 100 g
    expect(food.per100g.energy).toBeCloseTo((120 / 14.79) * 100, 0);
    expect(food.per100g.totalFat).toBeCloseTo((14 / 14.79) * 100, 0);
  });
});

function PortionHarness({ target }: { target: PortionTarget }) {
  const { state, dispatch } = useAppState();
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    dispatch({ type: "openPortion", target });
  }, [dispatch, target]);
  if (state.customOpen) return createElement(CustomFoodScreen);
  return state.portion ? createElement(PortionScreen) : null;
}

function seedCustomFood(food: CustomFood) {
  const state: PersistedState = {
    version: 1,
    diary: [],
    customFoods: [food],
    preferences: { diet: "none", exclusions: [] },
    demo: false,
    savedPortions: [],
  };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function mountPortionForCustomFood(food: CustomFood, preset: Partial<PortionTarget> = {}) {
  seedCustomFood(food);
  const target: PortionTarget = { foodId: food.id, meal: "breakfast", ...preset };
  return mount(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(PortionHarness, { target }))));
}

describe("PortionScreen opens a custom food in its own serving unit", () => {
  it("a new log of a custom oil created as '1 tbsp' opens in servings mode with amount 1, not grams", () => {
    const host = mountPortionForCustomFood(OIL);
    // The amount field shows the original typed amount, not the gram equivalent.
    const amountInput = host.querySelector<HTMLInputElement>('[data-testid="portion-amount-input"], [data-mike-amount-editor] input');
    expect(amountInput).not.toBeNull();
    expect(amountInput!.value).toBe("1");
    // The summary caption reads the logged unit, not grams.
    const caption = host.querySelector('[data-testid="portion-summary-caption"]')?.textContent ?? "";
    expect(caption).toContain("tbsp");
    expect(caption).not.toBe("For 14.8 g");
  });

  it("logging without changes persists amount=1, unit=tbsp, and the correct grams", () => {
    const host = mountPortionForCustomFood(OIL);
    const commitBtn = host.querySelector<HTMLButtonElement>('[data-testid="portion-commit-lane"] button.btn-dominant')!;
    act(() => commitBtn.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const state = loadState().state;
    expect(state.diary).toHaveLength(1);
    const entry = state.diary[0];
    expect(entry.amount).toBe(1);
    expect(entry.unit).toBe("tbsp");
    expect(entry.grams).toBeCloseTo(14.79, 1);
    expect(entry.foodId).toBe("custom-oil");
  });

  it("a custom food created in grams still opens in grams mode (backward compatible)", () => {
    const gramFood: CustomFood = {
      id: "custom-gram",
      name: "Chicken breast",
      servingGrams: 100,
      servingLabel: "100 g",
      servingAmount: 100,
      servingUnitId: "g",
      perServing: { energy: 165, protein: 31 },
      createdAt: 1,
    };
    const host = mountPortionForCustomFood(gramFood);
    const amountInput = host.querySelector<HTMLInputElement>('[data-testid="portion-amount-input"], [data-mike-amount-editor] input');
    expect(amountInput).not.toBeNull();
    // Gram-unit custom foods open in grams mode as before.
    expect(amountInput!.value).toBe("100");
  });

  it("a legacy custom food without preserved fields opens in grams mode as before", () => {
    const legacy: CustomFood = {
      id: "custom-legacy",
      name: "Old oats",
      servingGrams: 40,
      servingLabel: "1 serving",
      perServing: { energy: 150 },
      createdAt: 1,
    };
    const host = mountPortionForCustomFood(legacy);
    const amountInput = host.querySelector<HTMLInputElement>('[data-testid="portion-amount-input"], [data-mike-amount-editor] input');
    expect(amountInput).not.toBeNull();
    expect(amountInput!.value).toBe("40");
  });
});

describe("editing a custom food entry preserves the logged unit", () => {
  it("opens an entry in tbsp and keeps its amount and weight on save", () => {
    const entry = {
      id: "entry-1",
      date: "2026-12-18",
      foodId: "custom-oil",
      grams: 14.79,
      amount: 1,
      unit: "tbsp",
      name: "Olive oil",
      meal: "breakfast" as const,
      addedAt: 1,
    };
    const state: PersistedState = {
      version: 1,
      diary: [entry],
      customFoods: [OIL],
      preferences: { diet: "none", exclusions: [] },
      demo: false,
      savedPortions: [],
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    const target: PortionTarget = { foodId: "custom-oil", meal: "breakfast", entryId: "entry-1" };
    const host = mount(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(PortionHarness, { target }))));
    const amountInput = host.querySelector<HTMLInputElement>('[data-testid="portion-amount-input"], [data-mike-amount-editor] input');
    expect(amountInput).not.toBeNull();
    expect(amountInput!.value).toBe("1");
    const caption = host.querySelector('[data-testid="portion-summary-caption"]')?.textContent ?? "";
    expect(caption).toContain("tbsp");
    const commitBtn = host.querySelector<HTMLButtonElement>('[data-testid="portion-commit-lane"] button.btn-dominant')!;
    act(() => commitBtn.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const saved = loadState().state;
    expect(saved.diary).toHaveLength(1);
    expect(saved.diary[0].amount).toBe(1);
    expect(saved.diary[0].unit).toBe("tbsp");
    expect(saved.diary[0].grams).toBeCloseTo(14.79, 1);
  });
});

it("restores an older or synced label without guessing a serving from grams", () => {
  const host = mountPortionForCustomFood({ ...OIL, servingAmount: undefined, servingUnitId: undefined });
  expect(host.querySelector('[data-testid="portion-summary-caption"]')?.textContent).toContain("tbsp");
});

it("an explicit gram preset takes precedence over the custom serving", () => {
  const host = mountPortionForCustomFood(OIL, { presetAmount: { amount: 1, unit: "g" } });
  const commit = host.querySelector<HTMLButtonElement>('[data-testid="portion-commit-lane"] button.btn-dominant')!;
  act(() => commit.click());
  expect(loadState().state.diary[0]).toMatchObject({ amount: 1, unit: "g", grams: 1 });
});

it("can correct a scanned label from Food details and reuse it on the next scan", async () => {
  const gtinUpc = "012345678905";
  const foodId = "barcode-correction-example";
  expect(rememberBarcodeFood({
    id: foodId, gtinUpc, name: "Cherries", source: "usda",
    per100g: { energy: 70, carbohydrates: 17, fiber: 2 },
    servings: [{ label: "100 g", grams: 100 }],
  })).toBe(true);
  const target: PortionTarget = { foodId, meal: "breakfast" };
  const host = mount(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(PortionHarness, { target }))));
  act(() => host.querySelector<HTMLButtonElement>(".portion-correct-label")!.click());
  const energy = host.querySelector<HTMLInputElement>("#custom-energy")!;
  expect(energy.value).toBe("70");
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(energy, "90");
    energy.dispatchEvent(new Event("input", { bubbles: true }));
  });
  clickSave(host);
  const { customFoods } = loadState().state;
  expect(customFoods[0]).toMatchObject({ gtinUpc, perServing: { energy: 90, fiber: 2, netCarbs: 15 } });
  const scan = await lookupBarcode(gtinUpc, undefined, undefined, { customFoods });
  expect(scan).toMatchObject({ status: "match", foods: [{ custom: true, per100g: { energy: 90 } }] });
});
