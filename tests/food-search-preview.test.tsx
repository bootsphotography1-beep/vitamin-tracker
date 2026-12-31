import { readdirSync, readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { SearchScreen } from "../src/components/SearchScreen";
import { MOTION_S_CURVE } from "../src/components/motion/motionTokens";
import { convertAmount, keepsFood, macroFigure, portionOf, shortUnit, stepAmount, unitChoices } from "../src/components/searchPreview/amounts";
import { List } from "../src/components/searchPreview/List";
import { RISE } from "../src/components/searchPreview/RisingPill";
import { showFoodSearchPreview, type SearchVariant } from "../src/components/searchPreview/slot";
import { Top } from "../src/components/searchPreview/Top";
import { HOLD_MS } from "../src/components/searchPreview/useHold";
import { FOOD_MAP } from "../src/data/foods";
import { FAVOURITES_KEY } from "../src/lib/foodFavourites";
import { startingAmountFor } from "../src/lib/startingAmount";
import { defaultState, STORAGE_KEY, type CustomFood, type DiaryEntry, type PersistedState } from "../src/lib/storage";

/* The three food search variations (src/lib/foodSearchPreview.ts) and the promise that a release never contains them. */

const read = (path: string) => readFileSync(path, "utf8");
const BANANA = "usda-173944"; // 89 kcal per 100 g
const MILK = "usda-170872";
const OATS: CustomFood = { id: "custom-oats", name: "Overnight oats", servingGrams: 240, servingLabel: "1 serving", perServing: { energy: 240, protein: 8, carbohydrates: 34, totalFat: 6 }, createdAt: 1 };
const BOWL: CustomFood = { id: "quick-bowl", name: "Chicken rice bowl", servingGrams: 100, servingLabel: "1 serving", quickMacro: true, perServing: { energy: 520, protein: 32, carbohydrates: 48, totalFat: 18 }, createdAt: 2 };
const entry = (id: string, foodId: string, at: number): DiaryEntry => ({ id, date: "2026-01-02", foodId, grams: 90, amount: 90, unit: "g", name: FOOD_MAP[foodId]?.name ?? foodId, meal: "breakfast", addedAt: at } as DiaryEntry);

let mounted: { root: Root; host: HTMLElement } | undefined;
let state: ReturnType<typeof useAppState>["state"];
function Probe() { state = useAppState().state; return null; }

function show(id: SearchVariant | null) {
  showFoodSearchPreview(id && {
    id, keeps: keepsFood, noFavorites: "Press and hold",
    Top: (props) => createElement(Top, { ...props, variant: id }),
    List: (props) => createElement(List, { ...props, variant: id }),
  });
}
function render(id: SearchVariant | null, diary: DiaryEntry[] = [entry("e1", BANANA, 5), entry("e2", MILK, 6)]) {
  const saved: PersistedState = { ...defaultState(), customFoods: [OATS, BOWL], diary, firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null } };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  show(id);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(SearchScreen), createElement(Probe)))));
  mounted = { root, host };
  return host;
}
const click = (el: Element | null | undefined) => { expect(el).toBeTruthy(); act(() => { el!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); }); };
const type = (input: HTMLInputElement, value: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const ids = (host: Element) => [...host.querySelectorAll("[data-result-row]")].map((el) => el.getAttribute("data-result-row"));
const row = (host: Element, id: string) => host.querySelector<HTMLElement>(`[data-result-row="${id}"]`)!;
const plus = (host: Element, id: string) => row(host, id).closest(".fsv-row")!.querySelector('[data-testid="search-quick-add"]');
const pill = () => document.querySelector('[data-testid="search-rising-pill"]');
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  window.localStorage.clear();
});
afterEach(() => {
  act(() => { mounted?.root.unmount(); });
  mounted = undefined;
  showFoodSearchPreview(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  document.body.innerHTML = "";
});

describe("release builds", () => {
  it("draw the shipped search while nothing is registered", () => {
    const host = render(null);
    expect(host.querySelector('[data-testid="search-tabs"]')).toBeTruthy();
    expect(host.querySelector(".orb-barcode-btn")).toBeTruthy();
    expect(host.querySelector(".fsv")).toBeNull();
  });

  it("import the variations only behind the development and preview-build check", () => {
    const main = read("src/main.tsx");
    expect(main.match(/import[^;]*foodSearchPreview/g)).toHaveLength(1);
    expect(main).toMatch(/if \(import\.meta\.env\.MODE === "food-search-preview" \|\|\s*\(import\.meta\.env\.DEV && [^\n]+\) \{\s*\(await import\("\.\/lib\/foodSearchPreview"\)\)/);
    const search = read("src/components/SearchScreen.tsx");
    expect([...search.matchAll(/from "[^"]*searchPreview\/([^"]+)"/g)].map((found) => found[1])).toEqual(["slot"]);
  });

  it("leave desktop alone and offer no meal photo", () => {
    for (const name of readdirSync("src/components/searchPreview")) {
      expect(read(`src/components/searchPreview/${name}`), name).not.toMatch(/components\/desktop|\.\.\/desktop|gemini|MealPhoto/i);
    }
  });
});

describe("shared by A, B and C", () => {
  it.each(["a", "b", "c"] as const)("%s: + logs the serving on the row, keeps the search open and the rows still, and raises the pill", (id) => {
    const host = render(id);
    const before = ids(host);
    const shown = row(host, BANANA).textContent!;
    expect(shown).toMatch(/90\sg/);
    click(plus(host, BANANA));
    expect(state.diary).toHaveLength(3);
    const made = state.diary.find((one) => !["e1", "e2"].includes(one.id))!;
    expect(made).toMatchObject({ foodId: BANANA, amount: 90, unit: "g", grams: 90 });
    expect(state.portion).toBeNull();
    expect(ids(host)).toEqual(before);
    click(plus(host, BANANA));
    expect(state.diary, "a second tap on the check").toHaveLength(3);
    expect(pill()?.textContent).toMatch(/^\+80 cal\+1P\+20\.6C\+0\.3F$/);
    expect(plus(host, BANANA)?.getAttribute("data-logged")).toBe("true");
    wait(RISE[id].ms + 10);
    expect(pill()).toBeNull();
    wait(1000);
    expect(plus(host, BANANA)?.getAttribute("data-logged")).toBeNull();
  });

  it("the pill is gone in well under a second", () => {
    for (const { ms } of Object.values(RISE)) expect(ms).toBeLessThanOrEqual(800);
  });

  it("chips filter, and the chip row itself is the same element throughout", () => {
    const host = render("a");
    const chips = host.querySelector('[data-testid="search-chips"]');
    click(host.querySelector('[data-testid="search-chip-my"]'));
    expect(ids(host)).toEqual([OATS.id]);
    click(host.querySelector('[data-testid="search-chip-meals"]'));
    expect(ids(host)).toEqual([BOWL.id]);
    click(host.querySelector('[data-testid="search-chip-protein"]'));
    expect(host.querySelector('[data-testid="search-chip-protein"]')?.getAttribute("aria-selected")).toBe("true");
    expect(ids(host).length).toBeGreaterThan(0);
    expect(ids(host)).not.toContain(BANANA);
    expect(host.querySelector('[data-testid="search-chips"]')).toBe(chips);
  });

  it("typing folds the actions away and lists matches without headings", () => {
    const host = render("c");
    const fold = host.querySelector(".fsv-actions-fold")!;
    expect(fold.getAttribute("data-open")).toBe("true");
    type(host.querySelector<HTMLInputElement>("#food-search")!, "banana");
    expect(fold.getAttribute("data-open")).toBe("false");
    expect(ids(host)).toContain(BANANA);
    expect(host.querySelectorAll(".fsv-heading")).toHaveLength(0);
  });

  it("press and hold offers favorite, and delete for the person's own food; the lifting finger opens nothing", () => {
    const host = render("a");
    const press = (kind: string) => act(() => { row(host, OATS.id).dispatchEvent(new PointerEvent(kind, { bubbles: true, pointerId: 1, pointerType: "touch", isPrimary: true, button: 0, clientX: 40, clientY: 40 })); });
    click(host.querySelector('[data-testid="search-chip-my"]'));
    press("pointerdown");
    wait(HOLD_MS + 10);
    press("pointerup");
    wait(600);
    expect(document.querySelector('[data-testid="search-portion-sheet"]')).toBeNull();
    expect(document.querySelector('[data-testid="search-hold-delete"]')).toBeTruthy();
    click(document.querySelector('[data-testid="search-hold-star"]'));
    expect(window.localStorage.getItem(FAVOURITES_KEY)).toContain(OATS.id);
  });
});

describe("A and B: the portion sheet", () => {
  it.each(["a", "b"] as const)("%s: a row opens it over the results; saving logs and closes it", (id) => {
    const host = render(id);
    click(row(host, BANANA));
    expect(state.portion).toBeNull();
    const sheet = document.querySelector('[data-testid="search-portion-sheet"]')!;
    expect(Boolean(sheet.querySelector('[data-testid="portion-summary-card"]'))).toBe(id === "a");
    expect(Boolean(sheet.querySelector(".fsv-sheet-macros"))).toBe(id === "b");
    type(sheet.querySelector<HTMLInputElement>('[data-testid="portion-amount-input"]')!, "200");
    click(sheet.querySelector(".orbd-add"));
    expect(state.diary.some((one) => one.foodId === BANANA && one.grams === 200)).toBe(true);
    expect(pill()).toBeNull();
    wait(300);
    expect(pill()?.textContent).toContain("+178 cal");
  });

  it("B: Frequent comes first and the actions sit under it", () => {
    const host = render("b", [entry("e1", BANANA, 5), entry("e2", MILK, 6), entry("e3", MILK, 7)]);
    const list = host.querySelector(".fsv-pane")!;
    expect(list.querySelector(".fsv-heading")?.textContent).toBe("Frequent");
    expect(ids(list)).toEqual([MILK, BANANA]);
    expect(list.lastElementChild?.getAttribute("data-testid")).toBe("search-actions");
  });
});

describe("C: the row opens in place", () => {
  it("steps, types and logs with live numbers, one row at a time", () => {
    const host = render("c");
    click(row(host, BANANA));
    expect(document.querySelector('[data-testid="search-portion-sheet"]')).toBeNull();
    const open = row(host, BANANA).closest(".fsv-row")!;
    expect(open.getAttribute("data-expanded")).toBe("true");
    const input = open.querySelector<HTMLInputElement>("input")!;
    expect(input.value).toBe("90");
    click(open.querySelector('[aria-label="Increase amount"]'));
    expect(input.value).toBe("100");
    type(input, "");
    expect(open.querySelector<HTMLButtonElement>('[data-testid="search-inline-log"]')!.disabled).toBe(true);
    type(input, "4000");
    expect(open.querySelector('[role="alert"]')?.textContent).toContain("3,000 g");
    type(input, "200");
    expect(row(host, BANANA).textContent).toMatch(/200\sg/);
    expect(row(host, BANANA).querySelector('[data-testid="search-result-numbers"]')?.textContent).toContain("178 calories");
    click(row(host, MILK));
    expect(open.getAttribute("data-expanded")).toBeNull();
    click(row(host, BANANA));
    type(input, "200");
    click(open.querySelector('[data-testid="search-inline-log"]'));
    expect(state.diary.some((one) => one.foodId === BANANA && one.grams === 200)).toBe(true);
    expect(pill()?.textContent).toContain("+178 cal");
    expect(open.getAttribute("data-expanded"), "nothing moves under the pill").toBe("true");
    wait(RISE.c.ms + 10);
    expect(open.getAttribute("data-expanded")).toBeNull();
  });
});

describe("amounts", () => {
  it("steps by ten for weights and one for servings, and never reaches zero", () => {
    expect([stepAmount(118, "g", 1), stepAmount(118, "g", -1), stepAmount(10, "g", -1), stepAmount(5, "g", -1), stepAmount(1, "g", -1)]).toEqual([120, 110, 5, 1, 1]);
    expect([stepAmount(1, "serving", 1), stepAmount(1.5, "serving", 1), stepAmount(1.5, "serving", -1), stepAmount(1, "serving", -1), stepAmount(0.5, "serving", -1), stepAmount(0.25, "serving", -1)]).toEqual([2, 2, 1, 0.5, 0.25, 0.25]);
    expect(stepAmount(NaN, "g", 1)).toBe(10);
  });
  it("offers the shown unit first, then plain weight, and converts the same portion", () => {
    const milk = FOOD_MAP[MILK]!;
    const choices = unitChoices(milk, startingAmountFor(milk, []));
    expect(choices[choices.length - 1]!.unit).toBe("mL");
    expect(convertAmount(100, { unit: "g", grams: 1 })).toBe(100);
    expect(convertAmount(1, { unit: "serving", grams: 234 })).toBe(0.004);
    expect(portionOf(0.43, { unit: "serving", grams: 234 }, 100)).toMatchObject({ amount: 0.43, grams: 100 });
  });
  it("names the unit without its count or weight", () => {
    expect(["1 medium (118 g)", "Serving (234 g)", "g", "mL", "1 unit (yield from 1 lb ready-to-cook chicken)"].map(shortUnit)).toEqual(["medium", "serving", "g", "mL", "unit"]);
  });
  it("writes numbers the way the pill does", () => {
    expect([5.44, 56.3, 0.5, 0, 105.4].map(macroFigure)).toEqual(["5.4", "56.3", "0.5", "0", "105"]);
  });
});

it("the stylesheet moves on the app's S-curve", () => {
  const css = read("src/styles/food-search-preview.css");
  expect(css).toContain(`--fsv-ease: ${MOTION_S_CURVE}`);
  expect(css.match(/cubic-bezier/g)).toHaveLength(1);
});
