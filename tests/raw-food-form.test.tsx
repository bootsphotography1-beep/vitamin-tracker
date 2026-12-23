import { act, createElement, useEffect, useRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { CustomFoodScreen } from "../src/components/CustomFoodScreen";
import { PortionScreen } from "../src/components/PortionScreen";
import { loadCatalog } from "../src/data/catalogAccess";
import type { CustomFoodDraft } from "../src/lib/labelOcr";
import { setFoodVerifyEnabledForTests } from "../src/lib/foodVerification/config";
import { loadState } from "../src/lib/storage";
import { scaleFood } from "../src/lib/nutrition";
import { customToFood } from "../src/lib/foods";
import { dismissOverlays } from "../src/lib/dismissOverlays";

/** Banana from the curated list: 89 kcal and 1.09 g protein per 100 g. */
const BANANA = "usda-173944";

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode) {
  act(() => mounted?.root.unmount());
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(createElement(AuthProvider, null, createElement(AppStateProvider, null, node))));
  mounted = { root, host };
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

const value = (selector: string) => $<HTMLInputElement>(selector).value;
const unfold = (inside: string) => $(inside).closest(".cooked-unfold")!.getAttribute("data-open");

function Harness({ draft }: { draft?: CustomFoodDraft }) {
  const { state, dispatch } = useAppState();
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    dispatch({ type: "openCustom", ...(draft ? { draft } : {}) });
  }, [dispatch, draft]);
  if (state.portion) return createElement(PortionScreen);
  if (state.customOpen) return createElement(CustomFoodScreen, { mobile: true });
  const saved = state.customFoods.at(-1);
  return saved
    ? createElement("button", { id: "open-portion", onClick: () => dispatch({ type: "openPortion", target: { foodId: saved.id, meal: "lunch" } }) }, "open")
    : null;
}

const openForm = (draft?: CustomFoodDraft) => mount(createElement(Harness, { draft }));
const save = () => click('[data-testid="custom-food-save"]');

function pick(id = BANANA, opener = '[data-testid="custom-raw-start"]') {
  click(opener);
  click(`[data-testid="raw-pick-${id}"]`);
}

beforeAll(async () => {
  await loadCatalog();
}, 30_000);
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  setFoodVerifyEnabledForTests(true);
});
afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted = undefined;
  setFoodVerifyEnabledForTests(null);
});

describe("custom food from a raw food", () => {
  it("picks, weighs, saves, and half the cooked weight logs half the raw total", () => {
    openForm({ name: "", servingGrams: "", servingUnitId: "g", labelRegion: "US", gtinUpc: "0123456789012", values: {} });
    pick();
    expect($('[data-testid="custom-raw-name"]').textContent).toBe("Banana");
    expect(value("#custom-name")).toBe("Banana");
    expect($('label[for="custom-serving"]').textContent).toBe("Raw weight");
    expect(value("#custom-energy")).toBe("");
    expect(unfold('[data-testid="custom-food-gtin"]')).toBe("false");

    type("#custom-serving", "500");
    expect(value("#custom-energy")).toBe("445");
    expect(value("#custom-protein")).toBe("5.45");
    expect(unfold("#custom-cooked-help")).toBe("false");
    type("#custom-cooked", "380");
    expect(unfold("#custom-cooked-help")).toBe("true");
    expect($("#custom-cooked-help").textContent!.replace(/\u00a0/g, " ")).toBe("500 g raw → 380 g cooked · 117 kcal per 100 g cooked");
    save();

    const food = loadState().state.customFoods.at(-1)!;
    expect(food).toMatchObject({ servingGrams: 380, servingLabel: "380 g", shareOptOut: true, uncookedServing: { amount: 500, unitId: "g", grams: 500 } });
    expect(food).not.toHaveProperty("gtinUpc");
    expect(food.perServing.energy).toBe(445);
    expect(food.perServing.potassium).toBeGreaterThan(0);

    click("#open-portion");
    const amount = '[data-testid="portion-amount-input"], [data-mike-amount-editor] input';
    type(amount, "190");
    click('[data-testid="portion-commit-lane"] button.btn-dominant');
    const [entry] = loadState().state.diary;
    expect(scaleFood(customToFood(food), entry.grams).energy).toBeCloseTo(222.5, 6);
  });

  it("recalculates on a new raw weight but leaves a typed amount alone", () => {
    openForm();
    pick();
    type("#custom-serving", "100");
    type("#custom-protein", "7");
    type("#custom-serving", "200");
    expect(value("#custom-energy")).toBe("178");
    expect(value("#custom-protein")).toBe("7");
    type("#custom-protein", "");
    type("#custom-serving", "300");
    expect(value("#custom-protein")).toBe("");
  });

  it("removes the food without leaving calculated amounts behind", () => {
    openForm();
    expect($('[data-testid="custom-food-share"]').getAttribute("data-open")).toBe("true");
    pick();
    type("#custom-serving", "150");
    expect($('[data-testid="custom-food-share"]').getAttribute("data-open")).toBe("false");
    click('[data-testid="custom-raw-remove"]');
    expect($('[data-testid="custom-food-share"]').getAttribute("data-open")).toBe("true");
    expect(value("#custom-name")).toBe("");
    expect(value("#custom-energy")).toBe("");
    expect(value("#custom-protein")).toBe("");
    expect(value("#custom-serving")).toBe("150");
    expect($('label[for="custom-serving"]').textContent).toBe("Serving size");
  });

  it("saves a plain form exactly as before", () => {
    const draft: CustomFoodDraft = { name: "Dough", servingGrams: "100", servingUnitId: "g", labelRegion: "US", values: { energy: "250" } };
    openForm(draft);
    save();
    const { id, createdAt, ...food } = loadState().state.customFoods.at(-1)!;
    expect(food).toEqual({
      name: "Dough", labelRegion: "US", servingGrams: 100, servingLabel: "100 g", servingAmount: 100, servingUnitId: "g",
      perServing: { energy: 250 },
    });
  });

  it("closes the picker on Escape and on a deep link, and keeps the form", () => {
    openForm();
    click('[data-testid="custom-raw-start"]');
    act(() => {
      $('[data-testid="raw-picker"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect($('[data-testid="raw-picker"]')?.getAttribute("data-state") ?? "closing").toBe("closing");
    expect($("#custom-name")).not.toBeNull();
    click('[data-testid="custom-raw-start"]');
    expect($('[data-testid="raw-picker"]').getAttribute("data-state")).toBe("open");
    act(() => dismissOverlays());
    expect($('[data-testid="raw-picker"]')?.getAttribute("data-state") ?? "closing").toBe("closing");
  });

  it("offers only g and oz for a raw weight, and searches by name", () => {
    openForm();
    click('[data-testid="custom-raw-start"]');
    type('[data-testid="raw-picker"] input[type="search"]', "spinach");
    expect($('[data-testid^="raw-pick-"]').textContent).toMatch(/raw/i);
    click('[data-testid^="raw-pick-"]');
    click("#custom-serving-unit");
    expect([...document.querySelectorAll('#custom-serving-unit-listbox [role="option"]')].map((o) => o.getAttribute("data-value"))).toEqual(["g", "oz"]);
  });
});
