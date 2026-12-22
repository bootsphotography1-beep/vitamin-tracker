import { describe, expect, it } from "vitest";
import { act, createElement, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { scaleFood } from "../src/lib/nutrition";
import { FOOD_MAP } from "../src/data/foods";
import { AppStateProvider, useAppState, type PortionTarget } from "../src/state/AppStateContext";
import { PortionScreen } from "../src/components/PortionScreen";
import { STORAGE_KEY, type PersistedState } from "../src/lib/storage";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* These assertions drive the real portion screen: the amount the user types
 * is converted by the app, shown in the "FOR YOUR PORTION" panel, and the
 * grams that reach the diary are read back from localStorage. Asserting the
 * arithmetic in the test file itself would only restate the implementation. */

function Harness({ target, desktop = false }: { target: PortionTarget; desktop?: boolean }) {
  const { state, dispatch } = useAppState();
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    dispatch({ type: "openPortion", target });
  }, [dispatch, target]);
  return state.portion ? createElement(PortionScreen, { desktop }) : null;
}

interface Mounted {
  container: HTMLDivElement;
  clickButton: (label: string) => void;
  selectUnit: (value: string) => void;
  unitSelect: () => HTMLButtonElement;
  input: () => HTMLInputElement;
  panel: () => string;
  selectedUnit: () => string;
  setAmount: (value: string) => void;
  addToBreakfast: () => void;
  persisted: () => PersistedState;
  unmount: () => void;
}

function mountPortion(target: PortionTarget, opts: { desktop?: boolean } = {}): Mounted {
  const desktop = !!opts.desktop;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  act(() => {
    root.render(createElement(AppStateProvider, null, createElement(Harness, { target, desktop })));
  });

  const button = (label: string): HTMLButtonElement => {
    const found = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === label,
    );
    if (!found) throw new Error(`button not found: ${label}`);
    return found;
  };
  /* The phone commit button reads "Log food"; the desktop one "Add to <meal> · N kcal". */
  const addButton = (): HTMLButtonElement => {
    const found = container.querySelector<HTMLButtonElement>('[data-testid="portion-commit-lane"] button.btn-dominant');
    if (!found) throw new Error("commit button not found");
    return found;
  };
  const unitSelect = (): HTMLButtonElement => {
    const found = container.querySelector<HTMLButtonElement>('[data-testid="portion-unit-select"]');
    if (!found) throw new Error("portion unit select not found");
    return found;
  };
  /* The v7 unit pill opens a role="menu" of menuitemradio rows; the row's own
   * label (first span) names the unit. "__grams__" is the grams row, "g". */
  const unitRow = (value: string): HTMLButtonElement => {
    const wanted = value === "__grams__" ? "g" : value;
    const row = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitemradio"]'))
      .find((r) => r.querySelector("span")?.textContent?.trim() === wanted);
    if (!row) throw new Error(`portion unit row not found: ${value}`);
    return row;
  };
  const selectUnit = (value: string) => {
    const trigger = unitSelect();
    act(() => {
      trigger.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const option = unitRow(value);
    act(() => {
      option.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  };
  const input = (): HTMLInputElement => {
    const found = container.querySelector<HTMLInputElement>('[data-testid="portion-amount-input"], [data-mike-amount-editor] :is(input[role="spinbutton"], input.field-input)');
    if (!found) throw new Error("amount input not found");
    return found;
  };
  // The phone summary caption ("For 80 g") plus its live kcal line. The old "2 × 40 g = 80 g" conversion line is gone;
  // the grams that count are asserted on the persisted entry instead.
  const panel = (): string => {
    const card = ['[data-testid="portion-summary-caption"]', '[data-testid="portion-summary-kcal"]']
      .map((sel) => container.querySelector(sel)?.textContent ?? "").join(" ").trim();
    return card || container.querySelector(".portion-nutrition")?.textContent || "";
  };
  const selectedUnit = (): string =>
    container.querySelector('[role="menu"] [role="menuitemradio"][aria-checked="true"] span')?.textContent?.trim() ?? "";
  const click = (el: HTMLElement) => {
    act(() => {
      el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  };
  const setAmount = (value: string) => {
    const el = input();
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const persisted = (): PersistedState => {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    expect(raw, "the portion screen must persist the entry").toBeTruthy();
    return JSON.parse(raw as string) as PersistedState;
  };

  return {
    container,
    clickButton: (label: string) => click(button(label)),
    selectUnit,
    unitSelect,
    input,
    panel,
    selectedUnit,
    setAmount,
    addToBreakfast: () => click(addButton()),
    persisted,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe("portion quantity scaling", () => {
  const oats = FOOD_MAP["usda-173904"];
  const servingGrams = oats.servings[0].grams; // 40

  it("0.5 servings scales to 20 g of the catalogue values", () => {
    const grams = 0.5 * servingGrams;
    expect(grams).toBe(20);
    const scaled = scaleFood(oats, grams);
    expect(scaled.energy).toBeCloseTo(379 * 0.2, 1);
  });

  it("2 servings scales to 80 g of the catalogue values", () => {
    const grams = 2 * servingGrams;
    expect(grams).toBe(80);
    const scaled = scaleFood(oats, grams);
    expect(scaled.energy).toBeCloseTo(379 * 0.8, 1);
  });

  it("direct 40 g entry scales the catalogue values", () => {
    const grams = 40;
    const scaled = scaleFood(oats, grams);
    expect(scaled.energy).toBeCloseTo(379 * 0.4, 1);
  });
});

describe("portion conversion is what gets persisted", () => {
  const target: PortionTarget = { foodId: "usda-173904", meal: "breakfast" };

  const oatsServing = FOOD_MAP["usda-173904"].servings[0].label;

  it("0.5 servings is converted with the serving weight and persists 20 g", () => {
    const app = mountPortion(target);
    try {
      app.selectUnit(oatsServing);
      app.setAmount("0.5");
      // The conversion line is gone; the persisted grams below are what is protected.
      expect(app.input().value).toBe("0.5");

      app.addToBreakfast();

      const state = app.persisted();
      expect(state.diary).toHaveLength(1);
      expect(state.diary[0].grams).toBe(20);
      expect(state.diary[0].amount).toBe(0.5);
      expect(state.diary[0].unit).toBe(oatsServing);
      expect(state.diary[0].foodId).toBe("usda-173904");
      expect(state.diary[0].meal).toBe("breakfast");
    } finally {
      app.unmount();
    }
  });

  it("2 servings is converted with the serving weight and persists 80 g", () => {
    const app = mountPortion(target);
    try {
      app.selectUnit(oatsServing);
      app.setAmount("2");
      expect(app.input().value).toBe("2");

      app.addToBreakfast();

      const state = app.persisted();
      expect(state.diary).toHaveLength(1);
      expect(state.diary[0].grams).toBe(80);
      expect(state.diary[0].amount).toBe(2);
      expect(state.diary[0].unit).toBe(oatsServing);
    } finally {
      app.unmount();
    }
  });

  it("a direct gram entry persists exactly those grams", () => {
    const app = mountPortion(target);
    try {
      app.setAmount("40");
      // A non-breaking space joins the number and its unit.
      expect(app.panel()).toMatch(/For 40\sg/);
      // The phone screen has no energy ring / daily-total section; it lists the entry's vitamins and minerals instead.
      expect(app.container.querySelector('[data-testid="portion-energy-summary"]')).toBeNull();
      expect(app.container.querySelector('[data-testid="portion-daily-total"]')).toBeNull();
      expect(app.container.querySelector('[data-testid="portion-micros-list"]')).not.toBeNull();

      app.addToBreakfast();

      const state = app.persisted();
      expect(state.diary).toHaveLength(1);
      expect(state.diary[0].grams).toBe(40);
      expect(state.diary[0].amount).toBe(40);
      expect(state.diary[0].unit).toBe("g");
    } finally {
      app.unmount();
    }
  });

  it("switching units in the single Serving Size selector keeps the actual amount and its nutrient preview", () => {
    const app = mountPortion(target);
    try {
      app.setAmount("80");
      expect(app.selectedUnit()).toBe("g");
      expect(app.unitSelect().textContent?.trim()).toBe("g");
      app.selectUnit(oatsServing);
      expect(app.selectedUnit()).toBe(oatsServing);
      expect(app.input().value).toBe("2");
      expect(app.panel()).toContain("kcal");
      app.selectUnit("__grams__");
      expect(app.input().value).toBe("80");
      app.addToBreakfast();
      expect(app.persisted().diary[0].grams).toBe(80);
    } finally {
      app.unmount();
    }
  });

  it("an invalid amount never becomes a diary entry and leaves no draft behind", () => {
    for (const invalid of ["0", "", "20000", "abc"]) {
      window.localStorage.clear();
      const app = mountPortion(target);
      try {
        app.setAmount(invalid);
        app.addToBreakfast();
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const state = JSON.parse(raw) as PersistedState;
          expect(state.diary).toHaveLength(0);
          expect(state.foodLogDrafts).toBeUndefined();
          expect(state.foodLogDraft).toBeUndefined();
        }
      } finally {
        app.unmount();
      }
    }
  });
});

/* Food detail v3 (desktop layout; the phone v7 screen has no hero or kcal CTA) · calories and macros come first; micronutrients sit below
 * them; the sticky CTA names the meal and the portion's kcal. */
describe("food detail layout", () => {
  it("puts calories and macros before the micronutrients", () => {
    window.localStorage.clear();
    const app = mountPortion({ foodId: "usda-173904", meal: "breakfast" }, { desktop: true });
    try {
      const hero = app.container.querySelector(".food-hero");
      const micros = app.container.querySelector(".food-micros");
      expect(hero).not.toBeNull();
      expect(micros).not.toBeNull();
      expect(hero!.compareDocumentPosition(micros!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(hero!.querySelectorAll(".food-macro").length).toBe(3);
      expect(app.container.querySelector(".food-detail-photo")).not.toBeNull();
    } finally {
      app.unmount();
    }
  });

  it("the sticky CTA shows the meal and the portion's kcal", () => {
    window.localStorage.clear();
    const app = mountPortion({ foodId: "usda-173904", meal: "breakfast" }, { desktop: true });
    try {
      app.setAmount("40");
      // Rolled oats: 379 kcal per 100 g, so 40 g is 152 kcal.
      const cta = Array.from(document.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Add to breakfast"),
      );
      expect(cta?.textContent?.trim()).toBe("Add to breakfast · 152 kcal");
    } finally {
      app.unmount();
    }
  });

  it("an unknown kcal reads as a dash, never as a number", () => {
    window.localStorage.clear();
    const app = mountPortion({ foodId: "usda-173904", meal: "breakfast" }, { desktop: true });
    try {
      app.setAmount("0");
      const cta = Array.from(document.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Add to breakfast"),
      );
      expect(cta?.textContent?.trim()).toBe("Add to breakfast · — kcal");
    } finally {
      app.unmount();
    }
  });
});

describe("phone vitamins and minerals disclosure", () => {
  it("lists the top 6 vitamins/minerals of the entry, and drops them for an invalid amount", () => {
    window.localStorage.clear();
    const app = mountPortion({ foodId: "usda-173904", meal: "breakfast" });
    try {
      app.setAmount("100");
      const toggle = app.container.querySelector<HTMLButtonElement>('[data-testid="portion-micros-toggle"]');
      expect(toggle?.textContent).toContain("Vitamins and minerals");
      // Open by default on a fresh install.
      expect(toggle?.getAttribute("aria-expanded")).toBe("true");
      const list = app.container.querySelector('[data-testid="portion-micros-list"]');
      const rows = Array.from(list!.querySelectorAll(".ins-micro-row"));
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.length).toBeLessThanOrEqual(6);
      for (const r of rows) expect(r.querySelector(".ins-micro-pct")?.textContent).toMatch(/^\d+%$/);
      for (const r of rows) expect(r.querySelector(".ins-micro-name")?.textContent).toBeTruthy();
      for (const r of rows) expect(r.querySelector(".ins-micro-amt")?.textContent).toMatch(/\d/);
      app.setAmount("0");
      expect(app.container.querySelector(".ins-micro-row")).toBeNull();
      expect(app.container.querySelector(".ins-micro-empty")).not.toBeNull();
    } finally {
      app.unmount();
    }
  });

  it("Full nutrition is closed by default and holds the nutrition table when opened", () => {
    window.localStorage.clear();
    const app = mountPortion({ foodId: "usda-173904", meal: "breakfast" });
    try {
      const toggle = app.container.querySelector<HTMLButtonElement>('[data-testid="portion-full-nutrition-toggle"]');
      expect(toggle?.getAttribute("aria-expanded")).toBe("false");
      expect(app.container.querySelector(".ins-full-body")?.closest('[aria-hidden="true"]')).toBeTruthy();
      act(() => { toggle!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
      expect(toggle!.getAttribute("aria-expanded")).toBe("true");
      expect(app.container.querySelector(".ins-full-body")).not.toBeNull();
    } finally {
      app.unmount();
    }
  });

  it("the commit button reads Log to <meal> and stays disabled while the amount is invalid", () => {
    window.localStorage.clear();
    const app = mountPortion({ foodId: "usda-173904", meal: "breakfast" });
    try {
      expect(app.container.querySelector<HTMLButtonElement>('[data-testid="portion-commit-lane"] button.btn-dominant')?.textContent?.trim()).toBe("Log to breakfast");
      app.setAmount("0");
      expect(app.container.querySelector<HTMLButtonElement>('[data-testid="portion-commit-lane"] button.btn-dominant')?.disabled).toBe(true);
    } finally {
      app.unmount();
    }
  });
});

describe("food detail % of daily target", () => {
  const rowFor = (container: HTMLElement, label: string): HTMLElement | undefined =>
    Array.from(container.querySelectorAll<HTMLElement>(".food-micros-body .portion-row")).find(
      (row) => row.querySelector(".portion-label")?.textContent?.trim() === label,
    );

  it("a reported micronutrient with a target shows its % of daily target", () => {
    window.localStorage.clear();
    // Rolled oats report iron (4.25 mg per 100 g) and calcium, both with a published reference.
    const app = mountPortion({ foodId: "usda-173904", meal: "breakfast" }, { desktop: true });
    try {
      app.setAmount("100");
      for (const label of ["Iron", "Calcium"]) {
        const row = rowFor(app.container, label);
        expect(row, `${label} row`).toBeTruthy();
        const pct = row!.querySelector(".portion-target-pct")?.textContent?.trim() ?? "";
        expect(pct).toMatch(/^\d+% of daily target$/);
        // The amount itself is still the logged value, never replaced by the percentage.
        expect(row!.querySelector(".portion-value")?.textContent?.trim()).not.toBe("—");
      }
    } finally {
      app.unmount();
    }
  });

  it("an unreported micronutrient shows a dash and no percentage", () => {
    window.localStorage.clear();
    // Soy milk (shelf stable) does not report vitamin C, so that row is unknown.
    const foodWithoutVitaminC = Object.values(FOOD_MAP).find((f) => f.per100g.vitaminC == null);
    expect(foodWithoutVitaminC, "a catalogue food without vitamin C").toBeTruthy();
    const app = mountPortion({ foodId: foodWithoutVitaminC!.id, meal: "breakfast" }, { desktop: true });
    try {
      app.setAmount("100");
      const row = Array.from(app.container.querySelectorAll<HTMLElement>(".food-micros-body .portion-row")).find(
        (r) => /vitamin c/i.test(r.querySelector(".portion-label")?.textContent ?? ""),
      );
      expect(row, "Vitamin C row").toBeTruthy();
      expect(row!.querySelector(".portion-target-pct")).toBeNull();
      expect(row!.querySelector(".portion-value")?.textContent).toContain("—");
      expect(row!.querySelector(".portion-unreported")?.textContent).toContain("not reported");
    } finally {
      app.unmount();
    }
  });
});

/* Round 8 · the amount editor is revealed as ONE group: its visible label,
 * the input (with caret/selection untouched) and the full inline error. A
 * restored invalid value and an error typed after focus both keep that
 * association, so the shell can bring the whole group above the accessory bar. */
describe("portion keyboard focus group", () => {
  it("an invalid amount shows the full message beside its accessible name", () => {
    window.localStorage.clear();
    const app = mountPortion({ foodId: "usda-173904", meal: "breakfast" });
    try {
      app.setAmount("0");
      const input = app.input();
      expect(input.value).toBe("0");
      expect(input.getAttribute("aria-invalid")).toBe("true");
      const errorId = input.getAttribute("aria-describedby");
      expect(errorId).toBeTruthy();
      const error = document.getElementById(errorId!);
      expect(error?.textContent).toBe("Enter an amount greater than 0.");
      // v7: the field is named by aria-label (no visible <label>), and the error is a role="alert" paragraph.
      expect(input.getAttribute("aria-label")).toBe("Amount (g)");
      expect(error?.getAttribute("role")).toBe("alert");
      expect(app.container.querySelector("[data-mike-amount-editor]")).toBeTruthy();
    } finally {
      app.unmount();
    }
  });

  it("a late zero error keeps the same input focused with its full description", () => {
    window.localStorage.clear();
    const app = mountPortion({ foodId: "usda-173904", meal: "breakfast" });
    try {
      const input = app.input();
      act(() => { input.focus(); });
      expect(document.activeElement).toBe(input);
      // A valid amount first: no error, so only the label accompanies the
      // field. Then the late error must appear on the SAME element.
      app.setAmount("120");
      expect(input.getAttribute("aria-invalid")).toBeNull();
      app.setAmount("0");
      expect(document.activeElement).toBe(input);
      expect(input.getAttribute("aria-invalid")).toBe("true");
      const errorId = input.getAttribute("aria-describedby");
      expect(errorId).toBeTruthy();
      expect(document.getElementById(errorId!)?.textContent).toBe("Enter an amount greater than 0.");
    } finally {
      app.unmount();
    }
  });
});

describe("v9.1 food detail (Figma Logging flow E): fewer pills, plain grouped rows", () => {
  it("a new log shows a source line, the calories and macros, one bar with the meal, time and typed amount, and Log to <meal>: no pills, no micros count", () => {
    window.localStorage.clear();
    const app = mountPortion({ foodId: "usda-173904", meal: "breakfast" });
    try {
      expect(app.container.querySelector('[data-testid="portion-source-line"]')?.textContent).toMatch(/^Verified · USDA/);
      expect(app.container.querySelector('[data-testid="portion-summary-caption"]')?.textContent).toMatch(/^For /);
      const card = app.container.querySelector('[data-testid="portion-summary-card"]');
      expect(app.container.querySelector('[data-testid="portion-summary-kcal"]')?.textContent).toMatch(/^\d+ kcal$/);
      expect(card?.textContent).toMatch(/Protein.*Carbs.*Fat/);
      const rows = app.container.querySelector('[data-testid="portion-rows"]');
      // The amount is typed between − and +, beside its unit; the meal and the time sit above it.
      expect(app.container.querySelector('[data-testid="portion-amount-input"]')).not.toBeNull();
      expect(app.container.querySelector('[data-testid="portion-unit-select"]')).not.toBeNull();
      expect(rows?.querySelector('[data-testid="ql-context-pill"]')?.textContent).toBe("Breakfast");
      expect(rows?.textContent).toMatch(/\d{1,2}:\d{2} (am|pm)/);
      expect(app.container.querySelector(".v7-when-pill")).toBeNull();
      expect(app.container.querySelector('[data-testid="ql-micros"]')).toBeNull();
      expect(app.container.querySelector('[data-testid="portion-title"]')?.textContent).toBe("Food details");
      expect(app.container.querySelector('[data-testid="portion-remove-entry"]')).toBeNull();
    } finally {
      app.unmount();
    }
  });
});
