import { act, createElement, useEffect, useRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { CustomFoodScreen } from "../src/components/CustomFoodScreen";
import { CustomMealSheet } from "../src/components/CustomMealSheet";
import { PortionScreen } from "../src/components/PortionScreen";
import type { CustomFoodDraft } from "../src/lib/labelOcr";
import { setFoodVerifyEnabledForTests } from "../src/lib/foodVerification/config";
import { defaultState, loadState, STORAGE_KEY, type CustomFood } from "../src/lib/storage";

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode) {
  act(() => mounted?.root.unmount());
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(createElement(AuthProvider, null, createElement(AppStateProvider, null, node))));
  mounted = { root, host };
  return host;
}

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

function click(selector: string) {
  const el = $(selector);
  expect(el, selector).not.toBeNull();
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function type(selector: string, value: string) {
  const input = $<HTMLInputElement>(selector);
  expect(input, selector).not.toBeNull();
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function blur(selector: string) {
  act(() => {
    $(selector).dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
}

const value = (selector: string) => $<HTMLInputElement>(selector).value;

function chooseUnit(id: string, unit: string) {
  click(`#${id}`);
  click(`#${id}-listbox [role="option"][data-value="${unit}"]`);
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
});

/* ---- custom food form ---- */

const DRAFT: CustomFoodDraft = {
  name: "Baked chicken",
  servingGrams: "400",
  servingUnitId: "g",
  labelRegion: "US",
  values: { energy: "480", protein: "90" },
};

function FoodHarness({ draft, mobile }: { draft: CustomFoodDraft; mobile: boolean }) {
  const { state, dispatch } = useAppState();
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    dispatch({ type: "openCustom", draft });
  }, [dispatch, draft]);
  if (state.portion) return createElement(PortionScreen);
  if (state.customOpen) return createElement(CustomFoodScreen, { mobile });
  const saved = state.customFoods.at(-1);
  return saved
    ? createElement("button", { id: "open-portion", onClick: () => dispatch({ type: "openPortion", target: { foodId: saved.id, meal: "lunch" } }) }, "open")
    : null;
}

const openForm = (draft: CustomFoodDraft = DRAFT, mobile = true) => mount(createElement(FoodHarness, { draft, mobile }));
const save = () => click('[data-testid="custom-food-save"]');
const unfold = (inside: string) => $(inside).closest(".cooked-unfold")!.getAttribute("data-open");

describe("custom food form", () => {
  it("creates a food with a cooked weight, then logs half of it", () => {
    openForm();
    expect($<HTMLInputElement>("#custom-cooked").placeholder).toBe("Optional");
    expect($('label[for="custom-cooked"]').textContent).toBe("Cooked weight");
    expect(unfold("#custom-cooked-help")).toBe("false");

    type("#custom-cooked", "300");
    expect(unfold("#custom-cooked-help")).toBe("true");
    expect($("#custom-cooked-help").textContent).toBe("150 g cooked = half of this serving");
    save();
    const food = loadState().state.customFoods.at(-1)!;
    expect(food).toMatchObject({ servingGrams: 300, servingLabel: "300 g", uncookedServing: { amount: 400, unitId: "g", grams: 400 } });

    click("#open-portion");
    const amount = '[data-testid="portion-amount-input"], [data-mike-amount-editor] input';
    expect(value(amount)).toBe("300");
    type(amount, "150");
    click('[data-testid="portion-commit-lane"] button.btn-dominant');
    const [entry] = loadState().state.diary;
    expect(entry.grams).toBe(150);
    // Half the cooked weight is half of the 480 kcal typed.
    expect((entry.grams / food.servingGrams) * food.perServing.energy!).toBe(240);
  });

  it("saves as before when the field is left blank", () => {
    openForm();
    type("#custom-cooked", "300");
    type("#custom-cooked", "");
    expect(unfold("#custom-cooked-help")).toBe("false");
    save();
    const food = loadState().state.customFoods.at(-1)!;
    expect(food).toMatchObject({ servingGrams: 400, servingLabel: "400 g" });
    expect(food).not.toHaveProperty("uncookedServing");
  });

  it("takes ounces with a comma, and a later serving unit change leaves the cooked unit alone", () => {
    openForm();
    type("#custom-cooked", "10,5");
    chooseUnit("custom-cooked-unit", "oz");
    expect($("#custom-cooked-help").textContent).toBe("5.25 oz cooked = half of this serving");
    chooseUnit("custom-serving-unit", "oz");
    expect($("#custom-cooked-unit").textContent).toContain("oz");
  });

  it("marks an unusable weight on the cooked field and does not save", () => {
    openForm();
    type("#custom-cooked", "0");
    save();
    expect($("#custom-cooked").getAttribute("aria-invalid")).toBe("true");
    expect($("#custom-cooked").getAttribute("aria-describedby")).toBe("custom-cooked-error");
    expect($("#custom-cooked-error").textContent).toBe("Enter a cooked weight greater than 0, or leave it blank.");
    expect(loadState().state.customFoods).toHaveLength(0);
    type("#custom-cooked", "20");
    save();
    expect($("#custom-cooked-error").textContent).toContain("kcal per 100 g");
    expect($("#custom-serving").getAttribute("aria-invalid")).toBeNull();
  });

  it.each([true, false])("saves a 14 ml oil at 130 kcal and logs it (phone layout: %s)", (mobile) => {
    openForm({ name: "MCT Oil", servingGrams: "14", servingUnitId: "ml", labelRegion: "US", values: { energy: "130", totalFat: "14" } }, mobile);
    save();
    expect($("#custom-serving-error")).toBeNull();
    const food = loadState().state.customFoods.at(-1)!;
    expect(food).toMatchObject({ name: "MCT Oil", servingGrams: 14, servingLabel: "14 ml" });
    click("#open-portion");
    click('[data-testid="portion-commit-lane"] button.btn-dominant');
    const [entry] = loadState().state.diary;
    expect(entry).toMatchObject({ grams: 14, amount: 14, unit: "ml" });
  });

  it("leaves the desktop form as it was", () => {
    openForm(DRAFT, false);
    expect($("#custom-serving")).not.toBeNull();
    expect($("#custom-cooked")).toBeNull();
  });
});

/* ---- meal builder ---- */

const BASE: CustomFood = {
  id: "custom-base",
  name: "Chili base",
  servingGrams: 800,
  servingLabel: "800 g",
  perServing: { energy: 1000, protein: 80 },
  createdAt: 1,
};

const cookedField = '[data-testid="custom-meal-cooked"]';
const portionField = '[data-testid="custom-meal-portion"]';
const servingsField = '[data-testid="custom-meal-servings"]';
const portionOpen = () => unfold(portionField);

function openMeal() {
  return mount(createElement(CustomMealSheet, { open: true, meal: "dinner", date: "2026-12-23", initialStep: "ingredients", onClose: () => {} }));
}

function seed() {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...defaultState(), customFoods: [BASE] }));
}

function addBase() {
  click('[data-testid="custom-meal-add-ingredient"]');
  click(`[data-testid="ing-pick-${BASE.id}"]`);
}

const log = () => click('[data-testid="custom-meal-log-ingredients"]');
const lastEntry = () => loadState().state.diary.at(-1)!;
const recipes = () => loadState().state.customRecipes ?? [];
const totals = () => $(".mike-ing-total-kcal").textContent;

describe("meal builder", () => {
  beforeEach(seed);

  it("starts the portion at cooked weight / servings and keeps a typed one", () => {
    openMeal();
    addBase();
    expect(portionOpen()).toBe("false");
    type(servingsField, "2");
    type(cookedField, "600");
    expect(portionOpen()).toBe("true");
    expect(value(portionField)).toBe("300");
    type(servingsField, "4");
    expect(value(portionField)).toBe("150");
    expect(totals()).toBe("250 kcal");

    type(portionField, "300");
    type(servingsField, "3");
    expect(value(portionField)).toBe("300");
    expect(totals()).toBe("500 kcal");

    // Unusable text keeps the last good portion.
    type(portionField, "abc");
    expect($(portionField).getAttribute("aria-invalid")).toBe("true");
    expect(totals()).toBe("500 kcal");
    blur(portionField);
    expect(value(portionField)).toBe("300");

    log();
    expect(lastEntry()).toMatchObject({ grams: 400, amount: 400, unit: "g" });
  });

  it("returns to servings maths when the cooked weight is cleared", () => {
    openMeal();
    addBase();
    type(servingsField, "4");
    type(cookedField, "600");
    type(portionField, "300");
    type(cookedField, "");
    expect(portionOpen()).toBe("false");
    expect(totals()).toBe("250 kcal");
    log();
    expect(lastEntry()).toMatchObject({ grams: 200, amount: 200 });
  });

  it("saves the cooked weight with the meal, restores it, and updates rather than copies", () => {
    openMeal();
    addBase();
    type("#custom-meal-cooked", "20");
    chooseUnit("custom-meal-cooked-unit", "oz");
    type(servingsField, "2");
    expect(value(portionField)).toBe("10");
    click('[data-testid="custom-meal-save-recipe"]');
    log();
    expect(lastEntry().grams).toBe(400);
    const [first] = recipes();
    expect(first).toMatchObject({ cookedGrams: 566.99, cookedUnit: "oz", servings: 2 });

    openMeal();
    click(".mike-recipe-chip");
    expect(value(cookedField)).toBe("20");
    expect(value(portionField)).toBe("10");
    expect($("#custom-meal-cooked-unit").textContent).toContain("oz");
    type(cookedField, "25");
    click('[data-testid="custom-meal-save-recipe"]');
    log();
    expect(recipes()).toHaveLength(1);
    expect(recipes()[0]).toMatchObject({ id: first.id, createdAt: first.createdAt, cookedGrams: 708.74 });
  });

  it("an old meal without a cooked weight loads and logs as before", () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...defaultState(),
        customFoods: [BASE],
        customRecipes: [{ id: "old", name: "Old chili", servings: 4, createdAt: 1, ingredients: [{ foodId: BASE.id, name: BASE.name, grams: 800 }] }],
      }),
    );
    openMeal();
    click(".mike-recipe-chip");
    expect(value(cookedField)).toBe("");
    expect(portionOpen()).toBe("false");
    log();
    expect(lastEntry().grams).toBe(200);
  });
});
