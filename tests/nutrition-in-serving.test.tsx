import { act, createElement, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NutritionInServing } from "../src/components/NutritionInServing";
import { PortionScreen } from "../src/components/PortionScreen";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import type { CustomFood } from "../src/lib/storage";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { container: HTMLDivElement; root: Root } | undefined;
function render(node: ReturnType<typeof createElement>): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(node));
  mounted = { container, root };
  return container;
}
beforeEach(() => window.localStorage.clear());
afterEach(() => {
  if (mounted) { act(() => mounted!.root.unmount()); mounted.container.remove(); mounted = undefined; }
});

const rows = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>("li.nis-row")];
const text = (el: Element) => el.textContent!.replace(/\s+/g, " ").trim();

describe("NutritionInServing", () => {
  const full = {
    totalFat: 6, saturatedFat: 1.2, monounsaturatedFat: 2.1, polyunsaturatedFat: 1.8, transFat: 0,
    carbohydrates: 34, fiber: 5, sugar: 6, netCarbs: 29, cholesterol: 0, sodium: 85,
  };

  it("lists the rows in design order with units and list semantics", () => {
    const c = render(createElement(NutritionInServing, { scaled: full }));
    expect(c.querySelector("ul")?.getAttribute("role")).toBe("list");
    expect(c.textContent).toContain("Nutrition in this serving");
    expect(rows(c).map(text)).toEqual([
      "Total fat 6 g", "Saturated 1.2 g", "Monounsaturated 2.1 g", "Polyunsaturated 1.8 g", "Trans 0 g",
      "Total carbs 34 g", "Fiber 5 g", "Sugar 6 g", "Net carbs 29 g", "Cholesterol 0 mg", "Sodium 85 mg",
    ]);
  });

  it("indents the children and puts the dots on the two parents only", () => {
    const c = render(createElement(NutritionInServing, { scaled: full }));
    const indented = rows(c).filter((r) => r.classList.contains("is-child")).map((r) => r.getAttribute("data-testid"));
    expect(indented).toEqual([
      "nis-saturatedFat", "nis-monounsaturatedFat", "nis-polyunsaturatedFat", "nis-transFat",
      "nis-fiber", "nis-sugar", "nis-netCarbs",
    ]);
    expect(c.querySelectorAll(".nis-dot")).toHaveLength(2);
    expect(c.querySelector('[data-testid="nis-totalFat"] .nis-dot')?.getAttribute("data-macro")).toBe("fat");
    expect(c.querySelector('[data-testid="nis-carbohydrates"] .nis-dot')?.getAttribute("data-macro")).toBe("carbs");
  });

  it("shows an em dash for unknown amounts and 0 for a known zero", () => {
    const c = render(createElement(NutritionInServing, { scaled: { totalFat: 6, saturatedFat: null, transFat: 0, sugar: undefined } }));
    const by = (id: string) => text(c.querySelector(`[data-testid="nis-${id}"]`)!);
    expect(by("saturatedFat")).toBe("Saturated —");
    expect(by("sugar")).toBe("Sugar —");
    expect(by("cholesterol")).toBe("Cholesterol —");
    expect(by("transFat")).toBe("Trans 0 g");
  });
});

describe("NutritionInServing on the food detail screen", () => {
  const oatsBowl = {
    id: "custom-oats-nis", name: "Overnight oats", servingGrams: 240, servingLabel: "1 bowl",
    perServing: {
      energy: 240, protein: 8, carbohydrates: 34, totalFat: 6, fiber: 5, sodium: 85,
      saturatedFat: 1.2, sugar: 6, netCarbs: 29,
    },
  } as unknown as CustomFood;

  function Harness({ desktop }: { desktop: boolean }) {
    const { state, dispatch } = useAppState();
    const opened = useRef(false);
    useEffect(() => {
      if (opened.current) return;
      opened.current = true;
      dispatch({ type: "saveCustomFood", food: oatsBowl });
      dispatch({ type: "openPortion", target: { foodId: oatsBowl.id, meal: "snacks" } });
    }, [dispatch]);
    return state.portion ? createElement(PortionScreen, { desktop }) : null;
  }

  it.each([false, true])("renders the card for a custom food (desktop=%s)", (desktop) => {
    window.localStorage.clear();
    const c = render(createElement(AppStateProvider, null, createElement(Harness, { desktop })));
    if (!desktop) {
      // On the phone the card sits inside the "Full nutrition" disclosure, closed by default.
      expect(c.querySelector('[data-testid="nutrition-in-serving"]')?.closest('[aria-hidden="true"]')).toBeTruthy();
      const toggle = c.querySelector<HTMLButtonElement>('[data-testid="portion-full-nutrition-toggle"]')!;
      act(() => { toggle.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    }
    expect(c.querySelectorAll('[data-testid="nutrition-in-serving"]')).toHaveLength(1);
    const by = (id: string) => text(c.querySelector(`[data-testid="nis-${id}"]`)!);
    expect(by("fiber")).toBe("Fiber 5 g");
    expect(by("sodium")).toBe("Sodium 85 mg");
    expect(by("transFat")).toBe("Trans —");
  });

  it("keeps the micronutrient count out of the seven new nutrients", () => {
    const c = render(createElement(AppStateProvider, null, createElement(Harness, { desktop: true })));
    const meta = c.querySelector(".food-micros-meta")?.textContent;
    expect(meta).toMatch(/ of 34 found$/);
  });
});
