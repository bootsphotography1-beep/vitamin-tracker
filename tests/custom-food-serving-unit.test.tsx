import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { CustomFoodScreen } from "../src/components/CustomFoodScreen";
import { loadState } from "../src/lib/storage";
import { setFoodVerifyEnabledForTests } from "../src/lib/foodVerification/config";

/* The serving size unit is a real dropdown on Create a food: g, oz, lb, ml, fl oz, tsp, tbsp, cup. The trigger shows the
 * short unit with a chevron and sits inside the card (it used to spill past the border and crowd the amount field). */

type Draft = NonNullable<ReturnType<typeof useAppState>["state"]["customDraft"]>;
let mounted: { root: Root; host: HTMLElement } | undefined;

function mountForm(draft?: Draft) {
  mounted?.root.unmount();
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  function Harness() {
    const { dispatch } = useAppState();
    useEffect(() => {
      dispatch({ type: "openCustom", ...(draft ? { draft } : {}) });
    }, [dispatch]);
    return createElement(CustomFoodScreen);
  }
  act(() => root.render(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(Harness)))));
  mounted = { root, host };
  return host;
}

const trigger = (host: HTMLElement) => host.querySelector<HTMLButtonElement>(".cf-unit-select .mike-dropdown-trigger")!;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  setFoodVerifyEnabledForTests(false);
});
afterEach(() => {
  mounted?.root.unmount();
  mounted = undefined;
  setFoodVerifyEnabledForTests(null);
});

describe("serving size unit", () => {
  it("shows the short unit with a chevron in the serving row, not the long 'g (grams)' text", () => {
    const host = mountForm();
    const button = trigger(host);
    expect(button).not.toBeNull();
    expect(button.querySelector(".mike-dropdown-label")?.textContent).toBe("g");
    expect(button.querySelector(".mike-dropdown-chevron")).not.toBeNull();
    expect(host.querySelector('[data-serving="true"]')?.contains(button)).toBe(true);
  });

  it("lists every unit and names it in the menu", () => {
    const host = mountForm();
    act(() => trigger(host).dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const options = [...document.body.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? "");
    for (const unit of ["g", "oz", "lb", "ml", "fl oz", "tsp", "tbsp", "cup"]) {
      expect(options.some((text) => text.startsWith(unit)), unit).toBe(true);
    }
    expect(options.some((text) => /ounces/.test(text))).toBe(true);
    expect(options.some((text) => /fluid ounces/.test(text))).toBe(true);
  });

  it("a chosen unit converts the serving to grams when saved (4 oz is about 113.4 g)", () => {
    const host = mountForm({ name: "Oats", servingGrams: "4", servingUnitId: "oz", values: { energy: "150" } });
    expect(trigger(host).querySelector(".mike-dropdown-label")?.textContent).toBe("oz");
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="custom-food-save"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const saved = loadState().state.customFoods.at(-1);
    expect(saved?.name).toBe("Oats");
    expect(saved?.servingGrams).toBeCloseTo(113.4, 1);
    expect(saved?.servingLabel).toBe("4 oz");
  });

  it("fits inside the card: the unit column is wide enough and the compact dropdown's 132 px minimum is overridden", () => {
    const css = readFileSync("src/styles/custom-food-form.css", "utf8");
    expect(css).toMatch(/\.cf-row\[data-serving="true"\]\s*\{[^}]*grid-template-columns:[^}]*92px/);
    expect(css).toMatch(/\.cf-unit-select \.mike-dropdown\s*\{[^}]*min-width:\s*0/);
  });
});
