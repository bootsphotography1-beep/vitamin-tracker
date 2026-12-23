import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { CustomMealSheet } from "../src/components/CustomMealSheet";
import { RawFoodPicker } from "../src/components/RawFoodPicker";
import { SearchScreen } from "../src/components/SearchScreen";
import { VoiceFoodLogCard, type VoiceFoodLogCardProps } from "../src/components/VoiceFoodLogCard";
import { registerCatalog } from "../src/data/catalogAccess";
import type { Food } from "../src/data/foodTypes";
import { clearOnlineSearchCache } from "../src/lib/onlineFoodSearch";

/* Enter on a food search puts the keyboard away and opens every match, on every phone food search. */

const COUNT = 130;
const FOODS_130: Food[] = Array.from({ length: COUNT }, (_, i) => ({
  id: `zorble-${i}`, name: `Zorble ${i}`, qualifier: "", category: "Test", servings: [{ label: "100 g", grams: 100 }],
  per100g: { energy: 50 + i }, fdcId: 900000 + i,
} as unknown as Food));

/** Every live observer; `reachEnd` is the person scrolling to the end of the list. */
let observers: { callback: IntersectionObserverCallback; on: boolean }[] = [];
class FakeObserver {
  private entry: { callback: IntersectionObserverCallback; on: boolean };
  constructor(callback: IntersectionObserverCallback) { this.entry = { callback, on: false }; observers.push(this.entry); }
  observe() { this.entry.on = true; }
  disconnect() { this.entry.on = false; }
  unobserve() { /* unused */ }
  takeRecords() { return []; }
}
const reachEnd = () => act(() => {
  for (const o of observers.filter((x) => x.on)) o.callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
});

let root: Root | undefined;
let fetchMock: ReturnType<typeof vi.fn>;
const flush = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
async function mount(node: ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(AuthProvider, null, createElement(AppStateProvider, null, node))));
  await flush(0);
}
const input = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
function type(selector: string, text: string) {
  const el = input(selector);
  act(() => {
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const enter = (selector: string, init: KeyboardEventInit = {}) =>
  act(() => { input(selector).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init })); });
const count = (selector: string) => document.querySelectorAll(selector).length;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  observers = [];
  vi.useFakeTimers();
  window.localStorage.clear();
  clearOnlineSearchCache();
  registerCatalog(FOODS_130, Object.fromEntries(FOODS_130.map((food) => [food.id, food])));
  fetchMock = vi.fn(async () => ({ ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }),
    json: async () => ({ hits: [], products: [], foods: [] }) }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
  registerCatalog([], {});
  clearOnlineSearchCache();
});

const voice = { voiceLog: { items: [{ id: "v1", spoken: "zorble", query: "zorble", foodId: "zorble-0", quantity: 1, unit: "serving",
  unitGrams: 100, grams: 100, checked: true }], mealSlot: "lunch" }, onUpdate: () => {}, onSearchQuery: () => {} } as unknown as VoiceFoodLogCardProps;

const SEARCHES: { name: string; field: string; row: string; preview: number; node: () => ReactNode; open?: string }[] = [
  { name: "add food", field: "#food-search", row: "[data-result-row]", preview: 50, node: () => createElement(SearchScreen) },
  { name: "first meal", field: "#food-search", row: "[data-result-row]", preview: 50,
    node: () => createElement(SearchScreen, { draft: { query: "zorble", onQueryChange: () => {}, onSelect: () => {}, onCreateCustom: () => {} } }) },
  { name: "raw food", field: ".raw-picker-search", row: ".raw-picker-result", preview: 30,
    node: () => createElement(RawFoodPicker, { open: true, customFoods: [], onPick: () => {}, onClose: () => {} }) },
  { name: "meal ingredient", field: ".mike-ing-search", row: ".mike-ing-result", preview: 12, open: '[data-testid="custom-meal-add-ingredient"]',
    node: () => createElement(CustomMealSheet, { open: true, meal: "dinner", date: "2026-12-23", initialStep: "ingredients", onClose: () => {} }) },
  { name: "voice swap", field: ".mike-voice-swap-picker input", row: ".mike-voice-swap-option", preview: 8, open: '[data-testid="voice-swap-btn-v1"]',
    node: () => createElement(VoiceFoodLogCard, voice) },
];

describe.each(SEARCHES)("Enter on the $name search", ({ field, row, preview, node, open }) => {
  beforeEach(async () => {
    await mount(node());
    if (open) act(() => { document.querySelector<HTMLElement>(open)!.click(); });
    type(field, "zorble");
    await flush(20);
  });

  it("puts the keyboard away and reaches every match", async () => {
    expect(document.activeElement).toBe(input(field));
    expect(input(field).getAttribute("enterkeyhint")).toBe("search");
    expect(count(row)).toBe(preview);
    enter(field);
    expect(document.activeElement).not.toBe(input(field));
    expect(input(field).value).toBe("zorble");
    for (let i = 0; i < 3; i++) reachEnd();
    expect(count(row)).toBe(COUNT);
    expect(count(".search-more-rows")).toBe(0);
    expect(document.body.textContent).not.toContain("Keep typing");
  });

  it("ignores the Enter that picks a word in an input method", () => {
    enter(field, { isComposing: true });
    enter(field, { keyCode: 229 } as KeyboardEventInit);
    expect(document.activeElement).toBe(input(field));
    expect(count(".search-more-rows")).toBe(0);
  });
});

describe("the add food search", () => {
  it("asks the online databases on Enter without waiting for the typing pause, once", async () => {
    await mount(createElement(SearchScreen));
    type("#food-search", "zorble");
    const before = fetchMock.mock.calls.length;
    enter("#food-search");
    await flush(0);
    const asked = fetchMock.mock.calls.length;
    expect(asked).toBeGreaterThan(before);
    await flush(1000);
    expect(fetchMock.mock.calls.length).toBe(asked);
  });

  it("goes back to the short list when the text changes", async () => {
    await mount(createElement(SearchScreen));
    type("#food-search", "zorble");
    enter("#food-search");
    reachEnd();
    expect(count("[data-result-row]")).toBe(100);
    type("#food-search", "zorbl");
    expect(count("[data-result-row]")).toBe(50);
  });

  it("leaves the desktop page's Enter alone", async () => {
    await mount(createElement(SearchScreen, { desktop: true }));
    type("#food-search", "zorble");
    enter("#food-search");
    expect(document.activeElement).toBe(input("#food-search"));
  });
});
