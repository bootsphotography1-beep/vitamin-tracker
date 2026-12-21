import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { AppStateProvider, useAppState, type PortionTarget } from "../src/state/AppStateContext";
import { PortionScreen } from "../src/components/PortionScreen";
import { FOOD_MAP } from "../src/data/foods";
import type { Food } from "../src/data/foodTypes";
import {
  defaultState,
  sanitizePersistedState,
  STORAGE_KEY,
  type DiaryEntry,
  type PersistedState,
} from "../src/lib/storage";
import {
  formatLoggedAmount,
  formatRowAmount,
  gramsForLoggedAmount,
  loggedAmountOf,
  migrateRowUnits,
  pickerValueForUnit,
  rescaleLoggedAmount,
  unitForPickerValue,
} from "../src/lib/loggedAmount";
import { basisGrams, chooseSearchBasis, SEARCH_RESULTS_BASIS } from "../src/lib/searchBasis";
import { foodNameParts, resultTitleParts } from "../src/lib/foodTitle";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* Fin's rule (Dec 14 2026): a food keeps the unit it was logged in. These tests cover the stored model, the migration of
 * existing local data, how amounts display, the search comparison basis switch, and the food detail's save path. */

const NBSP = " ";
const plain = (text: string | null | undefined) => (text ?? "").replace(/ /g, " ");

const OZ = 28.3495;

function food(partial: Partial<Food> & Pick<Food, "id" | "name">): Food {
  return { source: "usda", per100g: { energy: 61, protein: 10.3, carbohydrates: 3.64, totalFat: 0.37 }, servings: [], ...partial } as Food;
}

describe("logged amount model", () => {
  it("a legacy row reads as grams, exactly what it showed before", () => {
    expect(loggedAmountOf({ grams: 156 })).toEqual({ amount: 156, unit: "g" });
    expect(formatRowAmount({ grams: 40 })).toBe(`40${NBSP}g`);
  });

  it("migration is lossless and idempotent, and never touches grams", () => {
    const legacy = { id: "e1", grams: 155.92, foodId: "x", note: "kept" };
    const once = migrateRowUnits(legacy);
    expect(once).toEqual({ ...legacy, amount: 155.92, unit: "g" });
    expect(migrateRowUnits(once)).toEqual(once);
    const typed = { id: "e2", grams: 155.92, amount: 5.5, unit: "oz" };
    expect(migrateRowUnits(typed)).toBe(typed);
  });

  it("a broken amount or unit is repaired from grams, not guessed", () => {
    expect(migrateRowUnits({ grams: 80, amount: -1, unit: "cup" })).toEqual({ grams: 80, amount: 80, unit: "g" });
    expect(migrateRowUnits({ grams: 80, amount: 2, unit: "  " })).toEqual({ grams: 80, amount: 80, unit: "g" });
  });

  it("displays in the logged unit: oz stays oz, cups stay cups", () => {
    expect(plain(formatLoggedAmount({ amount: 5.5, unit: "oz" }))).toBe("5.5 oz");
    expect(plain(formatLoggedAmount({ amount: 0.5, unit: "cup" }))).toBe("½ cup");
    expect(plain(formatLoggedAmount({ amount: 2, unit: "cup" }))).toBe("2 cups");
    expect(plain(formatLoggedAmount({ amount: 2, unit: "1 medium" }))).toBe("2 × 1 medium");
    expect(plain(formatLoggedAmount({ amount: 150, unit: "g" }))).toBe("150 g");
    expect(formatLoggedAmount({ amount: 5.5, unit: "oz" })).not.toMatch(/\bg\b/);
  });

  it("maps stored units to the unit picker and back", () => {
    for (const unit of ["g", "oz", "lb", "ml", "fl oz", "tsp", "tbsp", "cup", "Serving (40 g)"]) {
      expect(unitForPickerValue(pickerValueForUnit(unit))).toBe(unit);
    }
    expect(pickerValueForUnit("g")).toBe("__grams__");
  });

  it("weight converts exactly for the nutrition basis", () => {
    expect(gramsForLoggedAmount({ amount: 5.5, unit: "oz" }, [])).toBeCloseTo(5.5 * OZ, 3);
    expect(gramsForLoggedAmount({ amount: 2, unit: "Serving (40 g)" }, [{ label: "Serving (40 g)", grams: 40 }])).toBe(80);
  });

  it("a grams change from elsewhere keeps the unit and rescales the amount", () => {
    const next = rescaleLoggedAmount({ grams: 5.5 * OZ, amount: 5.5, unit: "oz" }, 11 * OZ);
    expect(next.unit).toBe("oz");
    expect(next.amount).toBeCloseTo(11, 3);
  });
});

describe("storage migration of existing local data", () => {
  const legacyEntry = { id: "e1", date: "2026-12-10", foodId: "usda-173904", grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 1 };
  const typedEntry = { ...legacyEntry, id: "e2", grams: 5.5 * OZ, amount: 5.5, unit: "oz" };
  const raw = {
    ...defaultState(),
    diary: [legacyEntry, typedEntry],
    savedPortions: [{ id: "p1", foodId: "usda-173904", grams: 80, name: "Rolled oats, dry", savedAt: 2 }],
    customRecipes: [{ id: "r1", name: "Overnight oats", servings: 2, createdAt: 3, ingredients: [{ foodId: "usda-173904", name: "Rolled oats, dry", grams: 80 }] }],
  };

  it("adds amount and unit to every legacy row and loses nothing", () => {
    const state = sanitizePersistedState(JSON.parse(JSON.stringify(raw)))!;
    expect(state.diary[0]).toEqual({ ...legacyEntry, amount: 40, unit: "g" });
    expect(state.diary[1]).toEqual(typedEntry);
    expect(state.savedPortions[0]).toMatchObject({ grams: 80, amount: 80, unit: "g", name: "Rolled oats, dry" });
    expect(state.customRecipes?.[0]?.ingredients[0]).toMatchObject({ grams: 80, amount: 80, unit: "g" });
  });

  it("round-trips: migrating the migrated state changes nothing", () => {
    const once = sanitizePersistedState(JSON.parse(JSON.stringify(raw)))!;
    const twice = sanitizePersistedState(JSON.parse(JSON.stringify(once)))!;
    expect(twice).toEqual(once);
    expect(once.version).toBe(1);
  });
});

describe("search results basis (the switch)", () => {
  const yogurt = food({ id: "usda-330137", name: "Yogurt, Greek, plain, nonfat", servings: [{ label: "container", grams: 156 }] });
  const lowfat = food({ id: "usda-170903", name: "Yogurt, Greek, plain, lowfat", servings: [{ label: "container (7 oz)", grams: 200 }] });

  it("defaults to the Figma behaviour", () => {
    expect(SEARCH_RESULTS_BASIS).toBe("serving");
  });

  it("serving mode compares every result at the top result's serving in oz (156 g -> 5.5 oz)", () => {
    expect(chooseSearchBasis([yogurt, lowfat], [], "serving")).toEqual({ amount: 5.5, unit: "oz" });
  });

  it("custom foods keep their own serving even alongside a weight comparison", () => {
    const oil = food({ id: "oil", name: "Oil", custom: true, servings: [{ label: "1 tbsp", grams: 14.79 }] });
    expect(chooseSearchBasis([oil], [])).toBeNull();
    const basis = chooseSearchBasis([oil, yogurt], []);
    expect(basis).toEqual({ amount: 5.5, unit: "oz" });
    expect(basisGrams(basis, oil)).toBe(14.79);
  });

  it("per 100 g mode keeps the old path", () => {
    expect(chooseSearchBasis([yogurt, lowfat], [], "per100g")).toBeNull();
    expect(basisGrams(null, yogurt)).toBe(100);
  });

  it("the person's latest weight-unit log of a result wins; volume logs are not a comparison basis", () => {
    const diary = [
      { foodId: "usda-170903", grams: 6 * OZ, amount: 6, unit: "oz", addedAt: 10 },
      { foodId: "usda-330137", grams: 240, amount: 1, unit: "cup", addedAt: 20 },
    ];
    expect(chooseSearchBasis([yogurt, lowfat], diary, "serving")).toEqual({ amount: 6, unit: "oz" });
  });

  it("falls back to per 100 g when the top result has no serving", () => {
    expect(chooseSearchBasis([food({ id: "x", name: "Salt" })], [], "serving")).toBeNull();
  });

  it("scales rows to the basis grams", () => {
    expect(basisGrams({ amount: 5.5, unit: "oz" }, yogurt)).toBeCloseTo(155.92, 2);
    expect(basisGrams({ amount: 1, unit: "lb" }, yogurt)).toBeCloseTo(453.592, 3);
  });
});

describe("result and detail titles", () => {
  it("reads a short USDA name like the Figma", () => {
    expect(resultTitleParts({ name: "Yogurt, Greek, plain, nonfat" })).toEqual({ title: "Greek yogurt", variant: "Plain · nonfat" });
    expect(resultTitleParts({ name: "Yogurt, Greek, nonfat, plain, CHOBANI" })).toEqual({ title: "Greek yogurt", variant: "Nonfat · plain · Chobani" });
  });
  it("drops a qualifier the name repeats", () => {
    expect(resultTitleParts({ name: "Rolled oats, dry", qualifier: "dry" })).toEqual({ title: "Rolled oats", variant: "Dry" });
  });
  it("keeps long and custom names whole", () => {
    const long = "Chicken, broilers or fryers, breast, meat only, cooked, roasted";
    expect(resultTitleParts({ name: long }).title).toBe(long);
    expect(resultTitleParts({ name: "Mum's soup, lentil", custom: true }).title).toBe("Mum's soup, lentil");
  });
  it("shows a food's whole name in two weights, dropping nothing", () => {
    expect(foodNameParts({ name: "Chicken, broilers or fryers, breast, meat only, cooked, roasted" })).toEqual({ head: "Chicken", rest: "broilers or fryers, breast, meat only, cooked, roasted" });
    expect(foodNameParts({ name: "Yogurt, Greek, nonfat, plain, CHOBANI" })).toEqual({ head: "Greek yogurt", rest: "nonfat, plain, Chobani" });
    expect(foodNameParts({ name: "Rolled oats, dry", qualifier: "dry" })).toEqual({ head: "Rolled oats", rest: "dry" });
    expect(foodNameParts({ name: "Milk (cow, goat), whole" })).toEqual({ head: "Milk (cow, goat)", rest: "whole" });
    expect(foodNameParts({ name: "Mum's soup, lentil", custom: true })).toEqual({ head: "Mum's soup, lentil", rest: "" });
    expect(foodNameParts({ name: "Oatmeal, cooked with water", qualifier: "cooked" })).toEqual({ head: "Oatmeal", rest: "cooked with water" });
    expect(foodNameParts({ name: "Banana" })).toEqual({ head: "Banana", rest: "" });
  });
});

/* ------------------------------------------------------------------ food detail save path */

function Harness({ target }: { target: PortionTarget }) {
  const { state, dispatch } = useAppState();
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    dispatch({ type: "openPortion", target });
  }, [dispatch, target]);
  return state.portion ? createElement(PortionScreen) : null;
}

function mount(target: PortionTarget, seed?: Partial<PersistedState>) {
  if (seed) localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...defaultState(), ...seed }));
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(createElement(AppStateProvider, null, createElement(Harness, { target })));
  });
  const q = <T extends Element>(sel: string) => container.querySelector<T>(sel);
  return {
    container,
    input: () => q<HTMLInputElement>('[data-testid="portion-amount-input"]')!,
    unit: () => q<HTMLButtonElement>('[data-testid="portion-unit-select"]')!,
    caption: () => plain(q('[data-testid="portion-summary-caption"]')?.textContent),
    pickUnit(label: string) {
      act(() => { this.unit().click(); });
      const row = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'))
        .find((r) => r.querySelector("span")?.textContent?.trim() === label);
      if (!row) throw new Error(`unit row not found: ${label}`);
      act(() => { row.click(); });
    },
    type(value: string) {
      const el = this.input();
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
    },
    commit() {
      act(() => { q<HTMLButtonElement>('[data-testid="portion-commit-lane"] button')!.click(); });
    },
    persisted: (): PersistedState => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null"),
    unmount() { act(() => root.unmount()); container.remove(); },
  };
}

describe("food detail stores the typed amount and unit", () => {
  let mounted: ReturnType<typeof mount> | null = null;
  beforeEach(() => localStorage.clear());
  afterEach(() => { mounted?.unmount(); mounted = null; localStorage.clear(); });

  const oats = FOOD_MAP["usda-173904"]!;

  it("opens at the search's chosen serving in its unit and logs 5.5 oz as 5.5 oz", () => {
    mounted = mount({ foodId: oats.id, meal: "breakfast", presetAmount: { amount: 5.5, unit: "oz" } });
    expect(mounted.input().value).toBe("5.5");
    expect(mounted.unit().textContent?.trim()).toBe("oz");
    expect(mounted.caption()).toBe("For 5.5 oz");
    expect(mounted.container.textContent).toContain("Log to breakfast");
    mounted.commit();
    const entry = mounted.persisted().diary.at(-1)!;
    expect(entry).toMatchObject({ foodId: oats.id, amount: 5.5, unit: "oz" });
    expect(entry.grams).toBeCloseTo(5.5 * OZ, 2);
  });

  it("a food's own serving is stored as that serving, with grams only as the nutrition basis", () => {
    mounted = mount({ foodId: oats.id, meal: "breakfast" });
    mounted.pickUnit("Serving (40 g)");
    mounted.type("2");
    mounted.commit();
    expect(mounted.persisted().diary.at(-1)).toMatchObject({ amount: 2, unit: "Serving (40 g)", grams: 80 });
  });

  it("typing grams stores grams", () => {
    mounted = mount({ foodId: oats.id, meal: "breakfast" });
    mounted.pickUnit("g");
    mounted.type("65");
    mounted.commit();
    expect(mounted.persisted().diary.at(-1)).toMatchObject({ amount: 65, unit: "g", grams: 65 });
  });

  it("editing an oz entry opens in oz and a meal-only change keeps the amount, unit and grams", () => {
    const entry: DiaryEntry = {
      id: "e-oz", date: new Date().toISOString().slice(0, 10), foodId: oats.id, grams: 5.5 * OZ, amount: 5.5, unit: "oz",
      name: oats.name, qualifier: oats.qualifier, meal: "breakfast", addedAt: Date.now(),
    };
    mounted = mount({ foodId: oats.id, meal: "breakfast", entryId: entry.id }, { diary: [entry] });
    expect(mounted.input().value).toBe("5.5");
    expect(mounted.unit().textContent?.trim()).toBe("oz");
    mounted.commit();
    const saved = mounted.persisted().diary.find((e) => e.id === entry.id)!;
    expect(saved).toMatchObject({ amount: 5.5, unit: "oz" });
    expect(saved.grams).toBeCloseTo(entry.grams, 6);
  });

  it("has no +/- steppers", () => {
    mounted = mount({ foodId: oats.id, meal: "breakfast" });
    mounted.pickUnit("Serving (40 g)");
    expect(mounted.container.querySelector(".portion-step")).toBeNull();
    expect(Array.from(mounted.container.querySelectorAll("button")).some((b) => /^[−+-]$/.test(b.textContent?.trim() ?? ""))).toBe(false);
  });
});

describe("food detail back chevron", () => {
  afterEach(() => localStorage.clear());

  it("returns to the same search when the food was opened from search", () => {
    const seen: { search: boolean; portion: boolean }[] = [];
    function FromSearch() {
      const { state, dispatch } = useAppState();
      const opened = useRef(false);
      useEffect(() => {
        if (opened.current) return;
        opened.current = true;
        dispatch({ type: "openSearch", meal: "breakfast" });
        dispatch({ type: "openPortion", target: { foodId: "usda-173904", meal: "breakfast" } });
      }, [dispatch]);
      seen.push({ search: state.search.open, portion: Boolean(state.portion) });
      return state.portion ? createElement(PortionScreen) : null;
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => { root.render(createElement(AppStateProvider, null, createElement(FromSearch))); });
    const back = container.querySelector<HTMLButtonElement>('button.ins-icon-btn[aria-label="Back to search"]');
    expect(back).not.toBeNull();
    act(() => { back!.click(); });
    expect(seen.at(-1)).toEqual({ search: true, portion: false });
    act(() => root.unmount());
    container.remove();
  });
});
