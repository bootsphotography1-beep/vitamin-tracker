import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, createElement, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  AppStateProvider,
  useAppState,
  type AppState,
  type PortionTarget,
} from "../src/state/AppStateContext";
import { AddFoodSheet } from "../src/components/AddFoodSheet";
import { FOOD_MAP } from "../src/data/foods";
import type { Food } from "../src/data/foodTypes";
import { rememberBarcodeFood } from "../src/lib/barcodeLookup";
import { foodFromGateway } from "../src/lib/gatewayFoods";
import { defaultState, STORAGE_KEY, type DiaryEntry, type PersistedState } from "../src/lib/storage";
import { todayKey } from "../src/lib/dates";
import { whenLabel } from "../src/lib/logWhen";
import { timestampToTimeInput } from "../src/lib/format";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* The phone food detail (OrbitDetail, rendered by AddFoodSheet for any `state.portion`): the starting-amount rule,
 * editing a logged row, the inline serving-size picker, and the neutral rows. Driven through the real AddFoodSheet
 * with the real store, the way the app mounts it. */

const OZ = 28.3495;
const OATS = FOOD_MAP["usda-173904"]!; // Rolled oats, dry — solid, servings "Serving (40 g)" and "100 g"
const MILK = FOOD_MAP["usda-170872"]!; // Milk, low-fat 1% — liquid
const PER100_ENERGY = OATS.per100g.energy!;

/** A product whose record has no serving, like the H-E-B tortillas Fin found: only the "100 g" every food carries. */
const NO_SERVING = foodFromGateway({ source: "openfoodfacts", id: "off-0041220892051", barcode: "0041220892051", description: "Heb yellow corn tortillas",
  per100g: { kcal: 200, protein_g: 5, carbs_g: 40, fat_g: 3 } } as never, "Heb yellow corn tortillas");
const TORTILLAS: Food = { ...NO_SERVING, id: "off-0099482406165", name: "Corn tortillas", servings: [{ label: "2 tortillas (40 g)", grams: 40 }, { label: "100 g", grams: 100 }] };

type Probe = { state: AppState | null };

function Harness({ target, probe }: { target: PortionTarget; probe: Probe }) {
  const { state, dispatch } = useAppState();
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    dispatch({ type: "openPortion", target });
  }, [dispatch, target]);
  probe.state = state;
  return createElement(AddFoodSheet, { open: Boolean(state.portion) });
}

function mount(target: PortionTarget, seed?: Partial<PersistedState>) {
  window.localStorage.clear();
  rememberBarcodeFood(NO_SERVING);
  rememberBarcodeFood(TORTILLAS);
  if (seed) window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...defaultState(), ...seed }));
  const probe: Probe = { state: null };
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(createElement(AppStateProvider, null, createElement(Harness, { target, probe })));
  });
  const q = <T extends Element>(sel: string) => container.querySelector<T>(sel);
  const api = {
    container,
    probe,
    input: () => q<HTMLInputElement>('[data-testid="portion-amount-input"]')!,
    unitRow: () => q<HTMLButtonElement>('[data-testid="portion-unit-select"]')!,
    whenRow: () => q<HTMLButtonElement>('[data-testid="portion-when"]')!,
    mealRow: () => q<HTMLButtonElement>('[data-testid="portion-meal"]')!,
    row: (testId: string) => q<HTMLElement>(`[data-testid="${testId}"]`),
    unitSymbol: () => q<HTMLElement>(".orbd-unit")?.textContent?.trim() ?? "",
    kcal: () => (q('[data-testid="portion-summary-kcal"]')?.textContent ?? "").replace(/\s+/g, " ").trim(),
    commit: () => q<HTMLButtonElement>('[data-testid="portion-commit-lane"] button')!,
    options: (rowButton: HTMLButtonElement) =>
      Array.from((rowButton.nextElementSibling ?? document.createElement("div")).querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')),
    pickOption(rowButton: HTMLButtonElement, label: string) {
      act(() => { rowButton.click(); });
      const option = api.options(rowButton).find((b) => b.querySelector("span")?.textContent?.trim() === label);
      if (!option) throw new Error(`option not found: ${label}`);
      act(() => { option.click(); });
    },
    pickMeal(mealId: string) {
      const row = api.mealRow();
      act(() => { row.click(); });
      const option = (row.nextElementSibling ?? document.createElement("div")).querySelector<HTMLButtonElement>(`[data-meal="${mealId}"]`);
      if (!option) throw new Error(`meal option not found: ${mealId}`);
      act(() => { option.click(); });
    },
    type(value: string) {
      const el = api.input();
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
    },
    save() {
      act(() => { api.commit().click(); });
    },
    persisted: (): PersistedState => JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null"),
    unmount() { act(() => root.unmount()); container.remove(); },
  };
  return api;
}

function todayAt(hours: number, minutes: number): { date: string; addedAt: number } {
  const d = new Date();
  d.setHours(hours, minutes, 0, 0);
  return { date: todayKey(), addedAt: d.getTime() };
}

/** An oats row logged as 2 × "Serving (40 g)" at lunch, 08:30 today. */
function oatsEntry(over: Partial<DiaryEntry> = {}): DiaryEntry {
  const { date, addedAt } = todayAt(8, 30);
  return {
    id: "e-oats",
    date,
    foodId: OATS.id,
    grams: 80,
    amount: 2,
    unit: "Serving (40 g)",
    name: OATS.name,
    qualifier: OATS.qualifier,
    meal: "lunch",
    addedAt,
    ...over,
  };
}

let mounted: Array<() => void> = [];
beforeEach(() => { window.localStorage.clear(); mounted = []; });
afterEach(() => {
  mounted.splice(0).forEach((fn) => fn());
  window.localStorage.clear();
  document.body.innerHTML = "";
});

function track<T extends { unmount: () => void }>(m: T): T {
  mounted.push(m.unmount);
  return m;
}

describe("orbit detail: starting amount", () => {
  it("a new food with a package serving: 1 of it, its clean label and weight, and it saves under the stored label", () => {
    const m = track(mount({ foodId: TORTILLAS.id, meal: "breakfast" }));
    expect(m.input().value).toBe("1");
    expect(m.unitSymbol()).toBe("");
    expect(m.unitRow().textContent).toContain("2 tortillas · 40 g");
    expect(m.kcal()).toBe("80 kcal");
    const option = m.options(m.unitRow()).find((o) => o.getAttribute("aria-checked") === "true")!;
    expect([...option.querySelectorAll("span")].map((s) => s.textContent)).toEqual(["2 tortillas", "40 g"]);
    m.save();
    expect(m.persisted().diary[0]).toMatchObject({ amount: 1, unit: "2 tortillas (40 g)", grams: 40 });
  });

  it("40 g handed over by another screen, or logged as grams before, opens as the 40 g package serving", () => {
    const preset = track(mount({ foodId: TORTILLAS.id, meal: "breakfast", presetGrams: 40 }));
    expect(preset.input().value).toBe("1");
    expect(preset.unitRow().textContent).toContain("2 tortillas · 40 g");
    preset.unmount();
    const other = track(mount({ foodId: TORTILLAS.id, meal: "breakfast", presetGrams: 55 }));
    expect(other.input().value).toBe("55");
    expect(other.unitSymbol()).toBe("g");
    other.unmount();
    const before = oatsEntry({ foodId: TORTILLAS.id, grams: 40, amount: 40, unit: "g" });
    const again = track(mount({ foodId: TORTILLAS.id, meal: "breakfast" }, { diary: [before] }));
    expect(again.input().value).toBe("1");
    expect(again.unitRow().textContent).toContain("2 tortillas · 40 g");
  });

  it("a new food without a serving: 100 g, 'Grams', the per-100 g kcal, 'Add to {meal}'", () => {
    const m = track(mount({ foodId: NO_SERVING.id, meal: "breakfast" }));
    expect(m.input().value).toBe("100");
    expect(m.unitSymbol()).toBe("g");
    expect(m.unitRow().textContent).toContain("Serving size");
    expect(m.unitRow().textContent).toContain("Grams");
    expect(m.kcal()).toBe("200 kcal");
    expect(m.commit().textContent?.trim()).toBe("Add to Breakfast");
  });

  it("a new liquid with a serving: 1 cup", () => {
    const m = track(mount({ foodId: MILK.id, meal: "breakfast" }));
    expect(m.input().value).toBe("1");
    expect(m.unitRow().textContent).toContain("Cup · 245 g");
    expect(m.kcal()).toBe("103 kcal");
  });

  it("a food logged before opens at the last logged amount and unit, never reset to 100 g, and saves them", () => {
    const logged = oatsEntry({ id: "e-oz", grams: 5.5 * OZ, amount: 5.5, unit: "oz", addedAt: todayAt(7, 15).addedAt });
    const m = track(mount({ foodId: OATS.id, meal: "breakfast" }, { diary: [logged] }));
    expect(m.input().value).toBe("5.5");
    expect(m.unitSymbol()).toBe("oz");
    expect(m.unitRow().textContent).toContain("Ounces");
    m.save();
    const rows = m.persisted().diary;
    expect(rows).toHaveLength(2);
    const saved = rows.find((e) => e.id !== "e-oz")!;
    expect(saved.amount).toBe(5.5);
    expect(saved.unit).toBe("oz");
    expect(saved.grams).toBeCloseTo(5.5 * OZ, 2);
  });
});

describe("orbit detail: editing a logged entry", () => {
  it("opens the entry's own amount, unit, time and meal; an untouched save changes nothing and adds no row", () => {
    const entry = oatsEntry();
    const m = track(mount({ foodId: OATS.id, meal: "breakfast", entryId: entry.id }, { diary: [entry] }));
    expect(m.input().value).toBe("2");
    expect(m.unitRow().textContent).toContain("1 serving · 40 g");
    expect(m.whenRow().textContent).toContain(whenLabel(entry.date, timestampToTimeInput(entry.addedAt)));
    expect(m.mealRow().textContent).toContain("Lunch");
    expect(m.commit().textContent?.trim()).toBe("Save changes");
    m.save();
    const rows = m.persisted().diary;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: entry.id,
      date: entry.date,
      grams: 80,
      amount: 2,
      unit: "Serving (40 g)",
      meal: "lunch",
      addedAt: entry.addedAt,
    });
  });

  it("an entry logged as 40 g keeps 40 g on reopen, with the package serving there to pick", () => {
    const entry = oatsEntry({ foodId: TORTILLAS.id, grams: 40, amount: 40, unit: "g" });
    const m = track(mount({ foodId: TORTILLAS.id, meal: "lunch", entryId: entry.id, presetGrams: 40 }, { diary: [entry] }));
    expect(m.input().value).toBe("40");
    expect(m.unitSymbol()).toBe("g");
    expect(m.unitRow().textContent).toContain("Grams");
    expect(m.options(m.unitRow()).map((o) => o.querySelector("span")!.textContent)).toContain("2 tortillas");
    m.save();
    expect(m.persisted().diary[0]).toMatchObject({ id: entry.id, amount: 40, unit: "g", grams: 40 });
  });

  it("editing the amount, serving size and meal updates the same row (same id), row count unchanged", () => {
    const entry = oatsEntry();
    const m = track(mount({ foodId: OATS.id, meal: "breakfast", entryId: entry.id }, { diary: [entry] }));
    m.type("3"); // 3 servings = 120 g
    m.pickOption(m.unitRow(), "Ounces"); // converts, the grams stay the same
    m.pickMeal("dinner");
    m.save();
    const rows = m.persisted().diary;
    expect(rows).toHaveLength(1);
    const saved = rows[0];
    expect(saved.id).toBe(entry.id);
    expect(saved.unit).toBe("oz");
    expect(saved.meal).toBe("dinner");
    expect(saved.grams).toBeCloseTo(120, 0);
    expect(Math.abs(saved.amount! - 120 / OZ)).toBeLessThan(0.01);
    expect(saved.addedAt).toBe(entry.addedAt);
  });

  it("portion-remove-entry exists only while editing and deletes that one row", () => {
    const fresh = track(mount({ foodId: OATS.id, meal: "breakfast" }));
    expect(fresh.row("portion-remove-entry")).toBeNull();
    fresh.unmount();

    const entry = oatsEntry();
    const other = oatsEntry({ id: "e-other", addedAt: entry.addedAt + 1000 });
    const m = track(mount({ foodId: OATS.id, meal: "breakfast", entryId: entry.id }, { diary: [entry, other] }));
    const remove = m.row("portion-remove-entry");
    expect(remove).not.toBeNull();
    act(() => { remove!.click(); });
    expect(m.persisted().diary.map((e) => e.id)).toEqual(["e-other"]);
  });
});

describe("orbit detail: the inline serving-size picker", () => {
  it("portion-unit-select toggles aria-expanded; options are menuitemradio with the current one checked", () => {
    const m = track(mount({ foodId: OATS.id, meal: "breakfast" }));
    const row = m.unitRow();
    expect(row.getAttribute("aria-expanded")).toBe("false");
    act(() => { row.click(); });
    expect(row.getAttribute("aria-expanded")).toBe("true");
    const options = m.options(row);
    expect(options.length).toBeGreaterThan(1);
    const checked = options.filter((o) => o.getAttribute("aria-checked") === "true");
    expect(checked).toHaveLength(1);
    expect(checked[0].querySelector("span")?.textContent?.trim()).toBe("1 serving");
    act(() => { row.click(); });
    expect(row.getAttribute("aria-expanded")).toBe("false");
  });

  it("an untouched package serving switched to grams shows its weight, any other unit 1 of it, and back is 1 again", () => {
    const m = track(mount({ foodId: TORTILLAS.id, meal: "breakfast" }));
    m.pickOption(m.unitRow(), "Grams");
    expect(m.input().value).toBe("40");
    m.pickOption(m.unitRow(), "Ounces");
    expect(m.input().value).toBe("1");
    m.pickOption(m.unitRow(), "2 tortillas");
    expect(m.input().value).toBe("1");
    expect(m.kcal()).toBe("80 kcal");
  });

  it("an untouched default switched to another unit becomes 1 of it (100 for g)", () => {
    const m = track(mount({ foodId: NO_SERVING.id, meal: "breakfast" }));
    m.pickOption(m.unitRow(), "Ounces");
    expect(m.input().value).toBe("1");
    expect(m.unitSymbol()).toBe("oz");
    m.pickOption(m.unitRow(), "Grams");
    expect(m.input().value).toBe("100");
    expect(m.unitSymbol()).toBe("g");
  });

  it("an untouched liquid serving switched to mL shows its volume", () => {
    const m = track(mount({ foodId: MILK.id, meal: "breakfast" }));
    m.pickOption(m.unitRow(), "Cups");
    expect(m.input().value).toBe("1");
    m.pickOption(m.unitRow(), "Milliliters");
    expect(m.input().value).toBe("236.6");
    expect(m.unitSymbol()).toBe("mL");
  });

  it("a logged amount converts so the grams stay the same (within rounding)", () => {
    const logged = oatsEntry({ id: "e-oz", grams: 5.5 * OZ, amount: 5.5, unit: "oz" });
    const m = track(mount({ foodId: OATS.id, meal: "breakfast" }, { diary: [logged] }));
    expect(m.input().value).toBe("5.5");
    m.pickOption(m.unitRow(), "Grams");
    expect(m.input().value).toBe(String(Math.round((5.5 * OZ) * 10) / 10));
    expect(m.unitSymbol()).toBe("g");
  });

  it("a typed amount converts so the grams stay the same (within rounding)", () => {
    const m = track(mount({ foodId: OATS.id, meal: "breakfast" }));
    m.type("5"); // 5 servings = 200 g
    m.pickOption(m.unitRow(), "Ounces");
    expect(m.unitSymbol()).toBe("oz");
    expect(Number(m.input().value) * OZ).toBeCloseTo(200, 0);
  });
});

describe("orbit detail: typing an amount", () => {
  it("updates portion-summary-kcal; an empty or 0 amount disables the add button and shows no NaN", () => {
    const m = track(mount({ foodId: OATS.id, meal: "breakfast" }));
    expect(m.kcal()).toBe(`${Math.round(PER100_ENERGY * 0.4)} kcal`);
    m.type("5");
    expect(m.kcal()).toBe(`${Math.round(PER100_ENERGY * 2)} kcal`);
    expect(m.commit().disabled).toBe(false);
    m.type("");
    expect(m.commit().disabled).toBe(true);
    expect(m.kcal()).toBe("— kcal");
    expect(m.container.textContent).not.toContain("NaN");
    m.type("0");
    expect(m.commit().disabled).toBe(true);
    expect(m.container.textContent).not.toContain("NaN");
  });
});

describe("orbit detail: neutral rows and the macros", () => {
  it("meal, timestamp and serving size rows carry no colour class; the three macros show the current serving", () => {
    const m = track(mount({ foodId: OATS.id, meal: "breakfast" }));
    for (const id of ["portion-unit-select", "portion-when", "portion-meal"]) {
      expect(m.row(id)!.className).toBe("orbd-row");
    }
    // Same display rule as OrbitDetail's figure(): >= 10 rounds to an integer, else 1-2 decimals.
    const figure = (n: number) =>
      n >= 10 ? String(Math.round(n)) : String(Math.round(n * (n >= 1 ? 10 : 100)) / (n >= 1 ? 10 : 100));
    const macros: Array<[string, string, number]> = [
      ["portion-macro-protein", "Protein", OATS.per100g.protein!],
      ["portion-macro-carbs", "Carbs", OATS.per100g.carbohydrates!],
      ["portion-macro-fat", "Fat", OATS.per100g.totalFat!],
    ];
    for (const [id, label, per100] of macros) {
      const el = m.row(id)!;
      expect(el).not.toBeNull();
      expect(el.textContent).toContain(label);
      expect(el.textContent).toContain("g");
      expect(el.querySelector(".sr-only")?.textContent).toBe(figure(per100 * 0.4)); // 1 serving = 40 g
    }
  });
});
