import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { CustomFoodScreen } from "../src/components/CustomFoodScreen";
import { loadState } from "../src/lib/storage";
import { deviceLabelRegion, preferredLabelRegion, rememberLabelRegion } from "../src/lib/labelRegion";
import { setFoodVerifyEnabledForTests } from "../src/lib/foodVerification/config";

type Draft = NonNullable<ReturnType<typeof useAppState>["state"]["customDraft"]>;

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode) {
  mounted?.root.unmount();
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted = { root, host };
  return host;
}

// Keeps the screen mounted after save so the saving state can be inspected.
function Harness({ draft, mobile }: { draft?: Draft; mobile?: boolean }) {
  const { dispatch } = useAppState();
  useEffect(() => {
    dispatch({ type: "openCustom", ...(draft ? { draft } : {}) });
  }, [dispatch, draft]);
  return createElement(CustomFoodScreen, { mobile });
}

function mountForm(draft?: Draft, mobile = false) {
  return mount(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(Harness, { draft, mobile }))));
}

function click(el: Element | null) {
  expect(el).not.toBeNull();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function type(host: HTMLElement, selector: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(selector);
  expect(input).not.toBeNull();
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, value);
    input!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const saveBtn = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('[data-testid="custom-food-save"]')!;
const group = (host: HTMLElement, key: string) => host.querySelector<HTMLButtonElement>(`[data-testid="custom-group-${key}"] button`)!;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  setFoodVerifyEnabledForTests(false);
});
afterEach(() => {
  mounted?.root.unmount();
  mounted = undefined;
  vi.restoreAllMocks();
  setFoodVerifyEnabledForTests(null);
});

describe("mobile label entry", () => {
  const value = (host: HTMLElement, id: string) => host.querySelector<HTMLInputElement>(`#custom-${id}`)!.value;
  function choose(host: HTMLElement, id: string, choice: string) {
    click(host.querySelector(`#food-label-${id}`));
    const menu = document.querySelector(`#food-label-${id}-listbox.mike-pop`)!;
    expect(menu.getAttribute("data-state")).toBe("open");
    click(menu.querySelector(`[role="option"][data-value="${choice}"]`));
    expect(menu.getAttribute("data-state")).toBe("closing");
  }

  it.each([
    ["fr_CA", "Europe/London", "CA"], ["en-Latn-US", "America/Toronto", "US"],
    ["en", "America/Vancouver", "CA"], ["fr", "Europe/Paris", "EU"],
    ["en", "Pacific/Auckland", "AU"], ["en", "Australia/Perth", "AU"], ["en", "America/Denver", "US"],
  ])("resolves %s with %s without location access", (locale, zone, expected) => {
    expect(deviceLabelRegion(locale, zone)).toBe(expected);
  });

  it("uses the device, remembers a manual override across forms, and can return to automatic", () => {
    vi.spyOn(window.navigator, "language", "get").mockReturnValue("fr-CA");
    let host = mountForm(undefined, true);
    expect(host.querySelector("#food-label-region")?.textContent).toContain("Canada");
    expect(host.textContent).toContain("Sugars / Sucres");
    choose(host, "region", "AU");
    host = mountForm(undefined, true);
    expect(host.querySelector("#food-label-region")?.textContent).toContain("Australia");
    expect(host.querySelector("#custom-energy")?.getAttribute("aria-label")).toBe("Energy per 100 g (kJ)");
    expect(host.querySelector("#custom-sodium")?.getAttribute("aria-label")).toBe("Sodium per 100 g (mg)");
    choose(host, "region", "auto");
    expect(preferredLabelRegion()).toBe("CA");
    expect(host.querySelector("#food-label-region")?.getAttribute("data-value")).toBe("CA");
  });

  it("switches a scanned serving to EU and back with no change to the saved amounts", () => {
    rememberLabelRegion("AU");
    const host = mountForm({ name: "Oats", labelRegion: "US", servingGrams: "40",
      values: { energy: "160", carbohydrates: "33", fiber: "3", sodium: "140", iron: "3.6123456789" } }, true);
    expect(host.querySelector("#food-label-region")?.getAttribute("data-value")).toBe("US");
    choose(host, "region", "EU");
    expect(value(host, "energy")).toBe("1673.6");
    expect(value(host, "sodium")).toBe("0.875");
    expect(value(host, "carbohydrates")).toBe("75");
    expect(host.querySelector('[data-testid="custom-net-carbs"]')).toBeNull();
    choose(host, "energy", "kcal");
    expect(value(host, "energy")).toBe("400");
    choose(host, "basis", "serving");
    expect(value(host, "carbohydrates")).toBe("30");
    choose(host, "region", "CA");
    expect(value(host, "carbohydrates")).toBe("33");
    expect(host.querySelector('[data-testid="custom-net-carbs"]')?.textContent).toBe("30");
    click(saveBtn(host));
    expect(loadState().state.customFoods[0]).toMatchObject({ labelRegion: "CA", perServing: {
      energy: 160, sodium: 140, carbohydrates: 33, fiber: 3, netCarbs: 30, iron: 3.6123456789,
    } });
  });

  it("keeps the printed column stable through serving and fibre edits, then saves canonical units", () => {
    rememberLabelRegion("EU");
    const host = mountForm(undefined, true);
    type(host, "#custom-name", "Cereal");
    type(host, "#custom-energy", "1255.2");
    type(host, "#custom-sodium", "0,");
    expect(value(host, "sodium")).toBe("0,");
    type(host, "#custom-sodium", "0,75");
    type(host, "#custom-carbohydrates", "50");
    type(host, "#custom-fiber", "4");
    type(host, "#custom-fiber", "6");
    type(host, "#custom-sugar", "0");
    type(host, "#custom-serving", "30");
    type(host, "#custom-serving", "");
    type(host, "#custom-serving", "50");
    expect(value(host, "carbohydrates")).toBe("50");
    expect(value(host, "energy")).toBe("1255.2");
    click(saveBtn(host));
    const [food] = loadState().state.customFoods;
    expect(food.labelRegion).toBe("EU");
    expect(food.perServing).toEqual({ energy: 150, sodium: 150, carbohydrates: 28, fiber: 3, netCarbs: 25, sugar: 0 });
  });

  it("keeps supplement doses per serving and never assumes a missing weight", () => {
    const host = mountForm({ name: "D3", labelRegion: "AU", supplement: true, servingGrams: "", values: { vitaminD: "25" } }, true);
    expect(host.querySelector<HTMLButtonElement>("#food-label-basis")?.disabled).toBe(true);
    choose(host, "region", "EU");
    expect(value(host, "serving")).toBe("");
    type(host, "#custom-serving", "0.5");
    click(group(host, "vitamins"));
    expect(value(host, "vitaminD")).toBe("25");
    click(saveBtn(host));
    expect(loadState().state.customFoods[0].perServing).toEqual({ vitaminD: 25 });
  });

  it("leaves the desktop form alone even when a mobile preference exists", () => {
    rememberLabelRegion("EU");
    const host = mountForm({ name: "Oats", servingGrams: "40", values: { energy: "160" } });
    expect(host.querySelector("#food-label-region")).toBeNull();
    expect(value(host, "energy")).toBe("160");
    expect(host.querySelector("#custom-energy")?.getAttribute("aria-label")).toBe("Energy per serving (kcal)");
  });
});

describe("custom food form", () => {
  it("shows the header, tile, total and groups, and none of the removed copy", () => {
    const host = mountForm();
    expect(host.querySelector("h1")?.textContent).toBe("Custom food");
    expect(host.querySelector('[data-testid="custom-food-tile"]')?.textContent).toContain("Name your food");
    expect(host.querySelector('[data-testid="custom-food-tile"]')?.textContent).toContain("Custom food · per serving");
    expect(saveBtn(host).textContent).toBe("Save custom food");
    expect(host.textContent).not.toMatch(/Per serving$|Saved on this device|Leave unlisted|Energy uses kcal|Servings per container/);
    expect(host.textContent).toContain("Brand");
    expect(group(host, "vitamins").textContent).toContain("Vitamins · 0 of 13");
    expect(group(host, "minerals").textContent).toContain("Minerals · 0 of 14");
    expect(host.querySelector("#custom-choline")).not.toBeNull();
    expect(host.querySelector("#custom-saturatedFat")).not.toBeNull();
    expect(host.textContent).not.toContain("mcg");
  });

  it("collapsible headers are disclosure buttons that start collapsed", () => {
    const host = mountForm();
    const vit = group(host, "vitamins");
    expect(vit.getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelector("#custom-vitaminE")).toBeNull();
    click(vit);
    expect(vit.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector("#custom-vitaminE")).not.toBeNull();
    expect(host.querySelector<HTMLInputElement>("#custom-vitaminA")?.getAttribute("aria-label")).toBe("Vitamin A per serving (µg RAE)");
    click(vit);
    expect(host.querySelector("#custom-vitaminE")).toBeNull();
  });

  it("updates the live total and net carbs as the person types", () => {
    const host = mountForm();
    expect(host.querySelector('[data-testid="custom-net-carbs"]')?.textContent).toBe("—");
    type(host, "#custom-energy", "240");
    type(host, "#custom-carbohydrates", "34");
    type(host, "#custom-fiber", "5");
    expect(host.querySelector('[data-testid="custom-food-total-kcal"]')?.textContent).toBe("240");
    expect(host.querySelector('[data-testid="custom-food-total"]')?.textContent).toContain("34 g");
    const net = host.querySelector('[data-testid="custom-net-carbs"]')!;
    expect(net.textContent).toBe("29");
    expect(net.getAttribute("aria-label")).toBe("Net carbs per serving (g)");
    expect(net.tagName).toBe("OUTPUT");
  });

  it("shows errors on save, links them, summarises them and clears them on change", () => {
    const host = mountForm();
    click(saveBtn(host));
    expect(host.querySelector('[data-testid="custom-food-summary"]')?.textContent).toBe("2 fields need attention before you can save.");
    expect(host.textContent).toContain("Give this food a name.");
    expect(host.textContent).toContain("Enter an amount greater than 0.");
    expect(host.querySelector("#custom-name")?.getAttribute("aria-describedby")).toBe("custom-name-error");
    expect(host.querySelector("#custom-name-error")).not.toBeNull();
    type(host, "#custom-name", "Oats");
    expect(host.querySelector("#custom-name-error")).toBeNull();
    expect(host.querySelector('[data-testid="custom-food-summary"]')?.textContent).toBe("1 field needs attention before you can save.");
    expect(loadState().state.customFoods).toHaveLength(0);
  });

  it("flags saturated fat above total fat", () => {
    const host = mountForm({ name: "Oats", servingGrams: "40", values: { totalFat: "6", saturatedFat: "8" } });
    click(saveBtn(host));
    expect(host.textContent).toContain("Saturated fat can’t be more than total fat.");
    expect(host.querySelector("#custom-saturatedFat")?.getAttribute("aria-describedby")).toBe("custom-saturatedFat-error");
    type(host, "#custom-saturatedFat", "2");
    expect(host.textContent).not.toContain("can’t be more");
  });

  it("saves every typed nutrient, net carbs, and leaves blanks unknown", () => {
    const host = mountForm({ name: "Oats", servingGrams: "40", values: { energy: "240", carbohydrates: "34", fiber: "5" } });
    type(host, "#custom-saturatedFat", "1.5");
    type(host, "#custom-cholesterol", "0");
    click(saveBtn(host));
    const [food] = loadState().state.customFoods;
    expect(food.perServing).toEqual({ energy: 240, carbohydrates: 34, fiber: 5, saturatedFat: 1.5, cholesterol: 0, netCarbs: 29 });
    expect("protein" in food.perServing).toBe(false);
  });

  it("keeps label-scan values, counts those in collapsed groups, and saves them", () => {
    const host = mountForm({
      name: "Scanned bar",
      servingGrams: "50",
      values: { energy: "200", saturatedFat: "2", totalFat: "8", sugar: "9", vitaminE: "3", zinc: "1.1" },
    });
    expect(host.querySelector<HTMLInputElement>("#custom-saturatedFat")?.value).toBe("2");
    expect(host.querySelector<HTMLInputElement>("#custom-sugar")?.value).toBe("9");
    expect(group(host, "vitamins").textContent).toContain("Vitamins · 1 of 13");
    expect(group(host, "minerals").textContent).toContain("Minerals · 1 of 14");
    click(group(host, "minerals"));
    expect(host.querySelector<HTMLInputElement>("#custom-zinc")?.value).toBe("1.1");
    click(saveBtn(host));
    const [food] = loadState().state.customFoods;
    expect(food.perServing).toMatchObject({ saturatedFat: 2, sugar: 9, vitaminE: 3, zinc: 1.1, energy: 200, totalFat: 8 });
  });

  it("shows a saving state: spinner, Saving…, disabled, aria-busy, dimmed form", () => {
    const host = mountForm({ name: "Oats", servingGrams: "40", values: {} });
    click(saveBtn(host));
    const btn = saveBtn(host);
    expect(btn.textContent).toContain("Saving…");
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute("aria-busy")).toBe("true");
    expect(btn.querySelector(".cf-spinner")).not.toBeNull();
    expect(host.querySelector(".cf-form")?.getAttribute("data-saving")).toBe("true");
    expect(loadState().state.customFoods).toHaveLength(1);
    click(btn);
    expect(loadState().state.customFoods).toHaveLength(1);
  });
});
