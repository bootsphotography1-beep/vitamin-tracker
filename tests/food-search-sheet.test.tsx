import { MEAL_PHOTOS_ENABLED, setMealPhotosEnabled } from "../src/lib/mikeFeatures";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, initialAppState, reducer, useAppState } from "../src/state/AppStateContext";
import { SearchScreen } from "../src/components/SearchScreen";
import { MOTION_S_CURVE } from "../src/components/motion/motionTokens";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { isMostlyProtein, macroFigure } from "../src/components/foodSearch/amounts";
import { TOAST_MS } from "../src/components/foodSearch/LogToast";
import { HOLD_MS } from "../src/components/foodSearch/useHold";
import { FOOD_MAP } from "../src/data/foods";
import { FAVOURITES_KEY } from "../src/lib/foodFavourites";
import { defaultState, STORAGE_KEY, type CustomFood, type DiaryEntry, type PersistedState } from "../src/lib/storage";

/* The phone's Add food search (Fin's pick "B", 2026-12-30): one row of chips, Frequent, hairline rows with a +, a short portion
 * sheet, and a toast from the bottom that says what was logged. */

const read = (path: string) => readFileSync(path, "utf8");
const BANANA = "usda-173944"; // 89 kcal per 100 g
const MILK = "usda-170872"; // 42 kcal per 100 g, liquid
const OATS: CustomFood = { id: "custom-oats", name: "Overnight oats", servingGrams: 240, servingLabel: "1 serving", perServing: { energy: 240, protein: 8, carbohydrates: 34, totalFat: 6 }, createdAt: 1 };
const BOWL: CustomFood = { id: "quick-bowl", name: "Chicken rice bowl", servingGrams: 100, servingLabel: "1 serving", quickMacro: true, perServing: { energy: 520, protein: 32, carbohydrates: 48, totalFat: 18 }, createdAt: 2 };
const entry = (id: string, foodId: string, at: number, more: Partial<DiaryEntry> = {}): DiaryEntry =>
  ({ id, date: "2026-01-02", foodId, grams: 90, amount: 90, unit: "g", name: FOOD_MAP[foodId]?.name ?? foodId, meal: "breakfast", addedAt: at, ...more });
const TWO = [entry("e1", BANANA, 5), entry("e2", MILK, 6)];

let mounted: { root: Root; host: HTMLElement } | undefined;
let state: ReturnType<typeof useAppState>["state"];
let dispatch: ReturnType<typeof useAppState>["dispatch"];
function Probe() { ({ state, dispatch } = useAppState()); return null; }
function Open() {
  const app = useAppState();
  useEffect(() => { app.dispatch({ type: "openSearch" }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function render(diary: DiaryEntry[] = TWO, { props = {}, extra = null }: { props?: Record<string, unknown>; extra?: ReactNode } = {}) {
  const saved: PersistedState = { ...defaultState(), customFoods: [OATS, BOWL], diary, firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null } };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(createElement(UndoToastProvider, null, createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(SearchScreen, props), createElement(Open), createElement(Probe), extra)))));
  mounted = { root, host };
  return host;
}
const click = (el: Element | null | undefined) => { expect(el).toBeTruthy(); act(() => { el!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); }); };
const type = (input: HTMLInputElement, value: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const field = (host: Element) => host.querySelector<HTMLInputElement>("#food-search")!;
const key = (el: Element, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
const chip = (host: Element, id: string) => host.querySelector<HTMLButtonElement>(`[data-testid="search-chip-${id}"]`)!;
const chosen = (host: Element) => [...host.querySelectorAll('[data-testid="search-chips"] [aria-selected="true"]')].map((el) => el.getAttribute("data-chip"));
const ids = (host: Element) => [...host.querySelectorAll("[data-result-row]")].map((el) => el.getAttribute("data-result-row"));
const row = (host: Element, id: string) => host.querySelector<HTMLElement>(`[data-result-row="${id}"]`)!;
const words = (host: Element, id: string) => row(host, id).querySelector('[data-testid="search-result-numbers"]')!.textContent!;
const serving = (host: Element, id: string) => row(host, id).querySelector(".afs-sub")!.textContent!;
const plus = (host: Element, id: string) => row(host, id).closest(".afs-row")!.querySelector('[data-testid="search-quick-add"]');
const toast = () => document.querySelector<HTMLElement>('[data-testid="search-log-toast"]')!;
const up = () => toast().getAttribute("data-up") === "true";
const said = (host: Element) => host.querySelector('.afs-list > [role="status"]')!.textContent;
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  window.localStorage.clear();
});
afterEach(() => {
  act(() => { mounted?.root.unmount(); });
  mounted = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
  document.body.innerHTML = "";
});

describe("the log toast", () => {
  it("slides up with the food, its amount, calories and macros, and leaves by itself after two seconds", () => {
    const host = render();
    expect(up()).toBe(false);
    click(plus(host, BANANA));
    expect(up()).toBe(true);
    expect(toast().querySelector(".afs-toast-name")?.textContent).toBe(FOOD_MAP[BANANA]!.name);
    expect(toast().querySelector(".afs-toast-amount")?.textContent).toMatch(/^90\sg$/);
    expect(toast().querySelector(".afs-macros")?.textContent).toBe("80 cal1P20.6C0.3F");
    expect(TOAST_MS).toBe(2000);
    wait(TOAST_MS - 20);
    expect(up()).toBe(true);
    wait(40);
    expect(up()).toBe(false);
  });

  it("a quick second log replaces it: one toast, the new food, its two seconds from the start", () => {
    const host = render();
    click(plus(host, BANANA));
    wait(1500);
    click(plus(host, MILK));
    expect(document.querySelectorAll('[data-testid="search-log-toast"]')).toHaveLength(1);
    expect(toast().querySelectorAll(".afs-toast-name")).toHaveLength(1);
    expect(toast().querySelector(".afs-toast-name")?.textContent).toBe(FOOD_MAP[MILK]!.name);
    wait(1500);
    expect(up(), "the first food's time does not take it down").toBe(true);
    wait(520);
    expect(up()).toBe(false);
  });

  it("is announced once per log, also for the same food twice, and is hidden from VoiceOver itself", () => {
    const host = render();
    click(plus(host, BANANA));
    const first = host.querySelector('.afs-list > [role="status"]')!.firstElementChild;
    expect(said(host)).toMatch(/^Added .+, 90\sg, Calories 80, Protein 1 g, Carbs 20\.6 g, Fat 0\.3 g$/);
    expect(toast().getAttribute("aria-hidden")).toBe("true");
    wait(1100);
    click(plus(host, BANANA));
    expect(state.diary).toHaveLength(4);
    expect(host.querySelector('.afs-list > [role="status"]')!.firstElementChild).not.toBe(first);
  });

  it("offers no Undo, and a touch sends it away early", () => {
    const host = render();
    click(plus(host, BANANA));
    expect(toast().querySelector("button")).toBeNull();
    expect(toast().textContent).not.toMatch(/undo/i);
    act(() => { toast().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
    expect(up()).toBe(false);
  });

  it("does not show for a log that could not be saved", () => {
    const host = render();
    const { setItem } = window.localStorage;
    window.localStorage.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
    click(plus(host, BANANA));
    expect(state.diary).toHaveLength(2);
    expect(up()).toBe(false);
    expect(said(host)).toBe("");
    window.localStorage.setItem = setItem;
  });

  it("goes when a food opens over the list or the search closes", () => {
    const host = render();
    click(plus(host, BANANA));
    click(row(host, MILK));
    expect(up()).toBe(false);
    click(document.querySelector('[data-testid="search-portion-sheet"] [aria-label="Close"]'));
    expect(up()).toBe(false);
    wait(1100);
    click(plus(host, BANANA));
    expect(up()).toBe(true);
    act(() => dispatch({ type: "closeSearch" }));
    expect(up()).toBe(false);
  });

  it("slides on the S-curve above the home indicator and the keyboard, clear of the + column, and only fades with Reduce Motion", () => {
    const css = read("src/styles/food-search.css");
    expect(css).toContain(`--afs-ease: ${MOTION_S_CURVE}`);
    expect(css.match(/cubic-bezier/g)).toHaveLength(1);
    const rule = (selector: string) => css.split(`\n${selector} {`)[1]!.split("}")[0]!;
    expect(rule(".afs-toast")).toMatch(/env\(safe-area-inset-bottom/);
    expect(rule(".afs-toast")).toMatch(/var\(--kb-inset/);
    expect(rule(".afs-toast")).toContain("inset-inline: 64px");
    for (const selector of [".afs-toast", '.afs-toast[data-up="true"]']) expect(rule(selector)).toMatch(/transition: transform \d+ms var\(--afs-ease\)/);
    expect(rule('.afs-toast[data-motion="reduced"]')).toMatch(/transform: none; opacity: 0; transition: opacity/);
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    const host = render();
    click(plus(host, BANANA));
    expect(toast().getAttribute("data-motion")).toBe("reduced");
    expect(up()).toBe(true);
  });
});

describe("+ and the portion sheet", () => {
  it("+ logs the serving on the row, once per check, and keeps the search open and the rows still", () => {
    const host = render();
    const before = ids(host);
    expect(serving(host, BANANA)).toMatch(/90\sg$/);
    click(plus(host, BANANA));
    click(plus(host, BANANA));
    expect(state.diary, "a second tap on the check").toHaveLength(3);
    expect(state.diary.find((one) => !["e1", "e2"].includes(one.id))).toMatchObject({ foodId: BANANA, amount: 90, unit: "g", grams: 90 });
    expect(state.search.open).toBe(true);
    expect(state.portion).toBeNull();
    expect(ids(host)).toEqual(before);
    expect(plus(host, BANANA)?.getAttribute("data-logged")).toBe("true");
    wait(1010);
    expect(plus(host, BANANA)?.getAttribute("data-logged")).toBeNull();
  });

  it("a row opens a short sheet over the results; saving logs, closes it and then shows the toast", () => {
    const host = render();
    click(row(host, BANANA));
    expect(state.portion).toBeNull();
    const sheet = document.querySelector('[data-testid="search-portion-sheet"]')!;
    expect(sheet.querySelector('[data-testid="portion-summary-card"]')).toBeNull();
    expect(sheet.querySelector(".afs-sheet-macros")).toBeTruthy();
    type(sheet.querySelector<HTMLInputElement>('[data-testid="portion-amount-input"]')!, "200");
    click(sheet.querySelector(".orbd-add"));
    expect(state.diary.some((one) => one.foodId === BANANA && one.grams === 200)).toBe(true);
    expect(up(), "the sheet is still on its way down").toBe(false);
    wait(300);
    expect(up()).toBe(true);
    expect(toast().textContent).toMatch(/200\sg178 cal/);
  });

  it("closing the search raises one save signal for everything logged in it", () => {
    let next = reducer(initialAppState(), { type: "openSearch" });
    next = reducer(next, { type: "logFromSearch", entry: entry("a", BANANA, 1) });
    next = reducer(next, { type: "logFromSearch", entry: entry("b", MILK, 2) });
    expect(next.search.open).toBe(true);
    expect(next.logReward).toBeNull();
    next = reducer(next, { type: "closeSearch" });
    expect(next.logReward?.entryIds).toEqual(["a", "b"]);
    const reward = next.logReward;
    next = reducer(reducer(next, { type: "openSearch" }), { type: "closeSearch" });
    expect(next.logReward).toBe(reward);
  });
});

describe("chips and lists", () => {
  it("chips filter with a roving tabindex, arrows wrap, Home and End jump, and the chip row is the same element throughout", () => {
    const host = render();
    const chips = host.querySelector('[data-testid="search-chips"]')!;
    expect(chips.getAttribute("role")).toBe("tablist");
    expect([...chips.querySelectorAll("button")].map((el) => el.textContent)).toEqual(["All", "Favorites", "Mine", "Meals", "Protein"]);
    expect([...chips.querySelectorAll("button")].map((el) => el.tabIndex)).toEqual([0, -1, -1, -1, -1]);
    click(chip(host, "my"));
    expect(ids(host)).toEqual([OATS.id]);
    expect(serving(host, OATS.id)).toContain("Custom food");
    click(chip(host, "meals"));
    expect(ids(host)).toEqual([BOWL.id]);
    expect(serving(host, BOWL.id)).toContain("Custom meal");
    click(chip(host, "protein"));
    expect(ids(host).length).toBeGreaterThan(0);
    expect(ids(host)).not.toContain(BANANA);
    key(chips, "ArrowRight");
    expect(chosen(host)).toEqual(["all"]);
    key(chips, "ArrowLeft");
    expect(chosen(host)).toEqual(["protein"]);
    key(chips, "Home");
    expect(chosen(host)).toEqual(["all"]);
    key(chips, "End");
    expect(chosen(host)).toEqual(["protein"]);
    expect(host.querySelector('[data-testid="search-chips"]')).toBe(chips);
  });

  it("keeps clear, optional camera and barcode together at the end of the phone field", () => {
    expect(MEAL_PHOTOS_ENABLED).toBe(false);
    const host = render();
    const tools = () => [...host.querySelectorAll(".search-field button")].map(el => el.getAttribute("aria-label"));
    expect(tools()).toEqual(["Scan barcode"]);
    type(field(host), "oats");
    expect(tools()).toEqual(["Clear search", "Scan barcode"]);
    try {
      setMealPhotosEnabled(true);
      type(field(host), "oat");
      expect(tools()).toEqual(["Clear search", "Take photo", "Scan barcode"]);
      click(host.querySelector('[aria-label="Clear search"]'));
      expect(tools()).toEqual(["Take photo", "Scan barcode"]);
    } finally {
      setMealPhotosEnabled(false);
    }
  });

  it("Frequent comes first with the three actions under it; with no history it is All foods", () => {
    const host = render([entry("e1", BANANA, 5), entry("e2", MILK, 6), entry("e3", MILK, 7)]);
    expect(host.querySelector(".afs-heading")?.textContent).toBe("Frequent");
    expect(ids(host)).toEqual([MILK, BANANA]);
    expect(host.querySelector(".afs-pane")!.lastElementChild?.getAttribute("data-testid")).toBe("search-actions");
    act(() => { mounted?.root.unmount(); });
    const empty = render([]);
    expect(empty.querySelector(".afs-heading")?.textContent).toBe("All foods");
    expect(ids(empty)).toHaveLength(8);
  });

  it("typing lists matches without a heading and keeps Barcode, Create food and Create meal in reach, also with no match", () => {
    const host = render();
    const actions = () => [...host.querySelectorAll('[data-testid="search-actions"] button')].map((el) => el.getAttribute("aria-label") ?? el.textContent);
    type(field(host), "banana");
    expect(ids(host)).toContain(BANANA);
    expect(host.querySelectorAll(".afs-heading")).toHaveLength(0);
    expect(host.querySelectorAll('.search-field [aria-label="Scan barcode"]')).toHaveLength(1);
    expect(actions()).toEqual(["Create food", "Create meal", "Favorites"]);
    click(chip(host, "my"));
    type(field(host), "zzzzz");
    const none = host.querySelector('[data-testid="search-empty"]')!;
    expect(none.textContent).toContain("No foods match this search.");
    expect(none.querySelector('[data-testid="search-create-food"]')).toBeTruthy();
  });

  it("the numbers are for the row's own serving: last logged, else one package serving, else a cup", () => {
    const host = render([entry("e1", BANANA, 5, { grams: 5.5 * 28.3495, amount: 5.5, unit: "oz" })]);
    expect(serving(host, BANANA)).toMatch(/5\.5\s*oz$/);
    expect(words(host, BANANA)).toMatch(/^Calories 139,/); // 89 x 155.92 g
    act(() => { mounted?.root.unmount(); });
    const fresh = render([]);
    type(field(fresh), FOOD_MAP[BANANA]!.name);
    wait(400);
    expect(serving(fresh, BANANA)).toMatch(/1 medium \(118 g\)$/);
    expect(words(fresh, BANANA)).toMatch(/^Calories 105,/);
    type(field(fresh), FOOD_MAP[MILK]!.name);
    wait(400);
    expect(serving(fresh, MILK)).toMatch(/Cup \(245 g\)$/);
    expect(words(fresh, MILK)).toMatch(/^Calories 103,/);
    type(field(fresh), "");
    click(chip(fresh, "my"));
    expect(words(fresh, OATS.id)).toMatch(/^Calories 240,/);
  });

  it("press and hold offers favorite, and delete for the person's own food; the lifting finger opens nothing", () => {
    const host = render();
    const press = (kind: string) => act(() => { row(host, OATS.id).dispatchEvent(new PointerEvent(kind, { bubbles: true, pointerId: 1, pointerType: "touch", isPrimary: true, button: 0, clientX: 40, clientY: 40 })); });
    click(chip(host, "my"));
    press("pointerdown");
    wait(HOLD_MS + 10);
    press("pointerup");
    wait(600);
    expect(document.querySelector('[data-testid="search-portion-sheet"]')).toBeNull();
    expect(document.querySelector('[data-testid="search-hold-delete"]')).toBeTruthy();
    click(document.querySelector('[data-testid="search-hold-star"]'));
    expect(window.localStorage.getItem(FAVOURITES_KEY)).toContain(OATS.id);
  });

  it("writes one decimal below 100, and Protein keeps foods with a quarter of their calories from it", () => {
    expect([5.44, 56.3, 0.5, 0, 105.4].map(macroFigure)).toEqual(["5.4", "56.3", "0.5", "0", "105"]);
    const food = (protein: number, energy: number) => ({ ...FOOD_MAP[BANANA]!, per100g: { protein, energy } });
    expect([food(10, 160), food(9, 160), food(1, 0)].map(isMostlyProtein)).toEqual([true, false, false]);
  });
});

describe("where it is", () => {
  it("not on desktop or in the first-meal draft, which keep their own rows", () => {
    const draft = render(TWO, { props: { draft: { query: "", onQueryChange: () => {}, onSelect: () => {}, onCreateCustom: () => {} } } });
    expect(draft.querySelector(".afs")).toBeNull();
    expect(draft.querySelector(".ins-result")).toBeTruthy();
    act(() => { mounted?.root.unmount(); });
    const desktop = render(TWO, { props: { desktop: true } });
    expect(desktop.querySelector(".afs")).toBeNull();
    expect(desktop.querySelector(".desktop-search-tabs")).toBeTruthy();
    expect(document.querySelector('[data-testid="search-log-toast"]')).toBeNull();
  });

  it("the preview switch and the other two variations are gone, and nothing here offers a meal photo", () => {
    expect(existsSync("src/lib/foodSearchPreview.ts")).toBe(false);
    expect(read("src/main.tsx")).not.toMatch(/foodSearch|food-search/i);
    for (const name of readdirSync("src/components/foodSearch")) {
      expect(read(`src/components/foodSearch/${name}`), name).not.toMatch(/variant|\.\.\/desktop|gemini|MealPhoto/i);
    }
  });
});

describe("the P, C and F letters", () => {
  const luminance = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
  const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x! + 0.05) / (y! + 0.05); };
  const css = read("src/styles/food-search.css");
  const names = ["protein", "carbs", "fat"] as const;

  it("read at 4.5:1 or better in light: on the white page, and on a pressed row", () => {
    const shades = read("src/styles/food-columns.css").split("@media")[0]!;
    const pressed = "#f1f1f1"; // #101113 at 8% x 0.7 over white, rounded down
    for (const name of names) {
      expect(css).toContain(`--afs-${name}: var(--food-${name}-text);`);
      const hue = shades.match(new RegExp(`--food-${name}-text: (#[0-9a-f]{6})`))![1]!;
      expect(contrast(hue, "#ffffff"), name).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hue, pressed), name).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keep Fin's colours in dark, where they already pass, except the C on the raised sheet", () => {
    const dark = css.match(/:root\[data-theme="dark"\] \{([^}]+)\}/)![1]!;
    expect(names.map((name) => dark.match(new RegExp(`--afs-${name}: (#[0-9a-f]{6})`))![1])).toEqual(["#5dbb3f", "#4c7df0", "#f0604d"]);
    for (const hue of ["#5dbb3f", "#4c7df0", "#f0604d"]) expect(contrast(hue, "#141311"), "page").toBeGreaterThanOrEqual(4.5);
    // The toast: one pair for the light skin, one for each way the dark skin is chosen.
    const toasts = [...css.matchAll(/--afs-toast-fill: (#[0-9a-f]{6}); --afs-toast-carbs: (#[0-9a-f]{6})/g)];
    expect(toasts.map((m) => m[1])).toEqual(["#1a1917", "#282623", "#282623"]);
    for (const [, fill, carbs] of toasts) for (const hue of ["#5dbb3f", carbs!, "#f0604d"]) expect(contrast(hue, fill!), `toast ${fill}`).toBeGreaterThanOrEqual(4.5);
    const lifted = css.match(/:root\[data-theme="dark"\] \.afs-sheet \{ --afs-carbs: (#[0-9a-f]{6})/)![1]!;
    expect(contrast("#4c7df0", "#282623")).toBeLessThan(4.5);
    for (const hue of ["#5dbb3f", lifted, "#f0604d"]) expect(contrast(hue, "#282623"), "sheet").toBeGreaterThanOrEqual(4.5);
  });
});
