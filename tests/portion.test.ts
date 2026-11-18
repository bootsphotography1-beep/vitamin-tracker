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

function Harness({ target }: { target: PortionTarget }) {
  const { dispatch } = useAppState();
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    dispatch({ type: "openPortion", target });
  }, [dispatch, target]);
  return createElement(PortionScreen);
}

interface Mounted {
  container: HTMLDivElement;
  clickButton: (label: string) => void;
  input: () => HTMLInputElement;
  panel: () => string;
  setAmount: (value: string) => void;
  addToBreakfast: () => void;
  persisted: () => PersistedState;
  unmount: () => void;
}

function mountPortion(target: PortionTarget): Mounted {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  act(() => {
    root.render(createElement(AppStateProvider, null, createElement(Harness, { target })));
  });

  const button = (label: string): HTMLButtonElement => {
    const found = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === label,
    );
    if (!found) throw new Error(`button not found: ${label}`);
    return found;
  };
  const input = (): HTMLInputElement => {
    const found = container.querySelector<HTMLInputElement>("input.field-input");
    if (!found) throw new Error("amount input not found");
    return found;
  };
  const panel = (): string => container.querySelector(".portion-nutrition")?.textContent ?? "";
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
    input,
    panel,
    setAmount,
    addToBreakfast: () => click(button("Add to breakfast")),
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

  it("0.5 servings is converted with the serving weight and persists 20 g", () => {
    const app = mountPortion(target);
    try {
      app.clickButton("Servings");
      app.setAmount("0.5");
      // The app shows the conversion it will save: 0.5 × 40 g = 20 g.
      expect(app.panel()).toContain("0.5 × 40 g = 20 g");

      app.addToBreakfast();

      const state = app.persisted();
      expect(state.diary).toHaveLength(1);
      expect(state.diary[0].grams).toBe(20);
      expect(state.diary[0].foodId).toBe("usda-173904");
      expect(state.diary[0].meal).toBe("breakfast");
    } finally {
      app.unmount();
    }
  });

  it("2 servings is converted with the serving weight and persists 80 g", () => {
    const app = mountPortion(target);
    try {
      app.clickButton("Servings");
      app.setAmount("2");
      expect(app.panel()).toContain("2 × 40 g = 80 g");

      app.addToBreakfast();

      const state = app.persisted();
      expect(state.diary).toHaveLength(1);
      expect(state.diary[0].grams).toBe(80);
    } finally {
      app.unmount();
    }
  });

  it("a direct gram entry persists exactly those grams", () => {
    const app = mountPortion(target);
    try {
      app.setAmount("40");
      expect(app.panel()).toContain("40 g");

      app.addToBreakfast();

      const state = app.persisted();
      expect(state.diary).toHaveLength(1);
      expect(state.diary[0].grams).toBe(40);
    } finally {
      app.unmount();
    }
  });

  it("an invalid amount is rejected and nothing is persisted", () => {
    const app = mountPortion(target);
    try {
      app.setAmount("0");
      expect(app.container.textContent).toContain("Enter an amount greater than 0.");
      app.addToBreakfast();
      expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    } finally {
      app.unmount();
    }
  });
});
