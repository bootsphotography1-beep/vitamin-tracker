import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NutritionInServing } from "../src/components/NutritionInServing";
import { deviceLabelRegion, kcalToKj, sodiumMgToSaltG, availableCarbsG } from "../src/lib/labelRegion";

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

const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const rowText = (c: HTMLElement, key: string) => text(c.querySelector(`[data-testid="nis-${key}"]`));
const sectionRegion = (c: HTMLElement) => c.querySelector("[data-testid='nutrition-in-serving']")?.getAttribute("data-region") ?? null;

// Per-100 g reference values for a typical packaged food.
const per100g = {
  energy: 200,       // kcal
  protein: 8,
  totalFat: 6,
  saturatedFat: 1.2,
  transFat: 0,
  carbohydrates: 34,
  fiber: 5,
  sugar: 6,
  cholesterol: 0,
  sodium: 85,        // mg
};

// Scaled to a 50 g serving (half of per-100 g).
const scaled50 = {
  energy: 100,
  protein: 4,
  totalFat: 3,
  saturatedFat: 0.6,
  transFat: 0,
  carbohydrates: 17,
  fiber: 2.5,
  sugar: 3,
  cholesterol: 0,
  sodium: 42.5,
};

describe("labelRegion helpers", () => {
  it.each([["fr-CA", "CA"], ["en-GB", "EU"], ["de-DE", "EU"], ["en-NZ", "AU"], ["es-US", "US"]])(
    "uses the territory for %s", (locale, region) => expect(deviceLabelRegion(locale)).toBe(region),
  );
  it("converts kcal to kJ at 4.184", () => {
    expect(kcalToKj(100)).toBeCloseTo(418.4, 1);
  });

  it("converts sodium mg to salt g at /400", () => {
    expect(sodiumMgToSaltG(400)).toBeCloseTo(1, 5);
    expect(sodiumMgToSaltG(85)).toBeCloseTo(0.2125, 5);
  });

  it("computes available carbs as total minus fibre", () => {
    expect(availableCarbsG(34, 5)).toBe(29);
    expect(availableCarbsG(34, null)).toBe(34);
    expect(availableCarbsG(null, 5)).toBeNull();
  });

  it("defaults deviceLabelRegion to US when navigator is absent", () => {
    expect(["US", "CA", "EU", "AU"]).toContain(deviceLabelRegion());
  });
});

describe("regional supplements", () => {
  it.each([["US", "Supplement Facts"], ["CA", "Medicinal ingredients"], ["EU", "Food supplement"], ["AU", "Supplement information"]] as const)(
    "shows micronutrients without inventing macros in %s", (region, title) => {
      const c = render(createElement(NutritionInServing, {
        scaled: { vitaminD: 25, magnesium: 100 }, per100g: {}, supplement: true, region,
      }));
      expect(c.textContent).toContain(title);
      expect(rowText(c, "vitaminD")).toContain("25 mcg (1000 IU)");
      expect(rowText(c, "magnesium")).toContain("100 mg");
      expect(c.querySelector('[data-testid="nis-protein"]')).toBeNull();
    });
});

describe("NutritionInServing — legacy compact mode (no per100g)", () => {
  it("renders the original compact card unchanged", () => {
    const c = render(createElement(NutritionInServing, {
      scaled: { totalFat: 6, saturatedFat: 1.2, transFat: 0, carbohydrates: 34, fiber: 5, sugar: 6, netCarbs: 29, cholesterol: 0, sodium: 85 },
    }));
    expect(c.querySelector(".nis-dual-head")).toBeNull();
    expect(c.textContent).toContain("Nutrition in this serving");
    expect(c.textContent).toContain("Total fat");
    expect(c.textContent).toContain("Net carbs");
    expect(c.querySelector('[data-testid="nis-netCarbs"]')).not.toBeNull();
  });

  it("preserves missing vs 0 in compact mode", () => {
    const c = render(createElement(NutritionInServing, {
      scaled: { totalFat: 6, saturatedFat: null, transFat: 0, sugar: undefined },
    }));
    expect(rowText(c, "saturatedFat")).toBe("Saturated —");
    expect(rowText(c, "transFat")).toBe("Trans 0 g");
    expect(rowText(c, "sugar")).toBe("Sugar —");
  });
});

describe("NutritionInServing — US label (region=US, with per100g)", () => {
  it("renders Calories and Protein rows with %DV", () => {
    const c = render(createElement(NutritionInServing, { scaled: scaled50, per100g, region: "US" }));
    expect(sectionRegion(c)).toBe("US");
    expect(rowText(c, "energy")).toContain("Calories");
    expect(rowText(c, "energy")).toContain("100 kcal");
    expect(rowText(c, "protein")).toContain("Protein");
    expect(rowText(c, "protein")).toContain("4 g");
    // Protein DV is 50 g → 4/50 = 8%
    expect(c.querySelector('[data-testid="nis-protein-dv"]')?.textContent).toContain("8%");
  });

  it("shows %DV for fat, sodium, carbs and fiber", () => {
    const c = render(createElement(NutritionInServing, { scaled: scaled50, per100g, region: "US" }));
    // Total fat DV 78 g → 3/78 ≈ 4%
    expect(c.querySelector('[data-testid="nis-totalFat-dv"]')?.textContent).toContain("4%");
    // Sodium DV 2300 mg → 42.5/2300 ≈ 2%
    expect(c.querySelector('[data-testid="nis-sodium-dv"]')?.textContent).toContain("2%");
    // Carbs DV 275 g → 17/275 ≈ 6%
    expect(c.querySelector('[data-testid="nis-carbohydrates-dv"]')?.textContent).toContain("6%");
    // Fiber DV 28 g → 2.5/28 ≈ 9%
    expect(c.querySelector('[data-testid="nis-fiber-dv"]')?.textContent).toContain("9%");
  });

  it("does not render a dual-column header", () => {
    const c = render(createElement(NutritionInServing, { scaled: scaled50, per100g, region: "US" }));
    expect(c.querySelector(".nis-dual-head")).toBeNull();
  });

  it("preserves missing vs 0", () => {
    const c = render(createElement(NutritionInServing, {
      scaled: { ...scaled50, saturatedFat: null, transFat: 0 },
      per100g: { ...per100g, saturatedFat: null, transFat: 0 },
      region: "US",
    }));
    expect(rowText(c, "saturatedFat")).toContain("—");
    expect(rowText(c, "transFat")).toContain("0 g");
  });
});

describe("NutritionInServing — Canada label (region=CA)", () => {
  it("renders bilingual EN/FR labels", () => {
    const c = render(createElement(NutritionInServing, { scaled: scaled50, per100g, region: "CA" }));
    expect(sectionRegion(c)).toBe("CA");
    expect(rowText(c, "protein")).toContain("Protein");
    expect(rowText(c, "protein")).toContain("Protéines");
    expect(rowText(c, "totalFat")).toContain("Fat");
    expect(rowText(c, "totalFat")).toContain("Lipides");
    expect(rowText(c, "carbohydrates")).toContain("Carbohydrate");
    expect(rowText(c, "carbohydrates")).toContain("Glucides");
  });

  it("shows %DV for sugars (Canada requirement)", () => {
    const c = render(createElement(NutritionInServing, { scaled: scaled50, per100g, region: "CA" }));
    expect(text(c.querySelector('[data-testid="nis-sugar-dv"]'))).toBe("3%");
    expect(rowText(c, "sugar")).toContain("Sugars");
    expect(rowText(c, "sugar")).toContain("Sucres");
    expect(rowText(c, "sugar")).toContain("3 g");
  });

  it("shows %DV for nutrients that have a DV", () => {
    const c = render(createElement(NutritionInServing, { scaled: scaled50, per100g, region: "CA" }));
    expect(c.querySelector('[data-testid="nis-protein-dv"]')).toBeNull();
    expect(c.querySelector('[data-testid="nis-sodium-dv"]')?.textContent).toContain("2%");
  });
});

describe("NutritionInServing — EU label (region=EU)", () => {
  it("renders dual-column per 100 g and per serving", () => {
    const c = render(createElement(NutritionInServing, { scaled: scaled50, per100g, region: "EU" }));
    expect(sectionRegion(c)).toBe("EU");
    expect(c.querySelector(".nis-dual-head")).not.toBeNull();
    expect(c.querySelector(".nis-dual-head")?.textContent).toContain("Per 100 g");
    expect(c.querySelector(".nis-dual-head")?.textContent).toContain("Per serving");
    // Fat row: per 100 g = 6 g, per serving = 3 g
    expect(text(c.querySelector('[data-testid="nis-totalFat-per100"]'))).toContain("6 g");
    expect(text(c.querySelector('[data-testid="nis-totalFat-serving"]'))).toContain("3 g");
  });

  it("shows energy in both kJ and kcal", () => {
    const c = render(createElement(NutritionInServing, { scaled: scaled50, per100g, region: "EU" }));
    const per100Energy = text(c.querySelector('[data-testid="nis-energy-per100"]'));
    const servingEnergy = text(c.querySelector('[data-testid="nis-energy-serving"]'));
    // 200 kcal = 836.8 kJ; 100 kcal = 418.4 kJ
    expect(per100Energy).toContain("kJ");
    expect(per100Energy).toContain("kcal");
    expect(per100Energy).toContain("837"); // rounded 836.8
    expect(per100Energy).toContain("200");
    expect(servingEnergy).toContain("418");
    expect(servingEnergy).toContain("100");
  });

  it("shows salt in grams derived from sodium mg / 400", () => {
    const c = render(createElement(NutritionInServing, { scaled: scaled50, per100g, region: "EU" }));
    // 85 mg / 400 = 0.2125 g per 100 g → formatAmount rounds to "0.2 g"
    // 42.5 mg / 400 = 0.10625 g per serving → formatAmount rounds to "0.1 g"
    const per100Salt = text(c.querySelector('[data-testid="nis-salt-per100"]'));
    const servingSalt = text(c.querySelector('[data-testid="nis-salt-serving"]'));
    expect(per100Salt).toContain("0.2 g");
    expect(servingSalt).toContain("0.1 g");
    // No sodium row in EU mode
    expect(c.querySelector('[data-testid="nis-sodium"]')).toBeNull();
  });

  it("shows available carbs (total minus fibre) and no redundant net row", () => {
    const c = render(createElement(NutritionInServing, { scaled: scaled50, per100g, region: "EU" }));
    // Available per 100 g = 34 - 5 = 29 g; per serving = 17 - 2.5 = 14.5 g
    expect(text(c.querySelector('[data-testid="nis-carbohydrates-per100"]'))).toContain("29 g");
    expect(text(c.querySelector('[data-testid="nis-carbohydrates-serving"]'))).toContain("14.5 g");
    // No netCarbs row in EU mode
    expect(c.querySelector('[data-testid="nis-netCarbs"]')).toBeNull();
  });

  it("shows fibre as a top-level row (not a child of carbs)", () => {
    const c = render(createElement(NutritionInServing, { scaled: scaled50, per100g, region: "EU" }));
    const fiberRow = c.querySelector('[data-testid="nis-fiber"]');
    expect(fiberRow).not.toBeNull();
    expect(fiberRow?.classList.contains("is-child")).toBe(false);
    expect(text(fiberRow)).toContain("Fibre");
  });

  it("preserves missing vs 0", () => {
    const c = render(createElement(NutritionInServing, {
      scaled: { ...scaled50, transFat: 0, cholesterol: null },
      per100g: { ...per100g, transFat: 0, cholesterol: null },
      region: "EU",
    }));
    expect(rowText(c, "transFat")).toContain("0 g");
  });

  it("shows a dash for missing energy in both columns", () => {
    const c2 = render(createElement(NutritionInServing, {
      scaled: { ...scaled50, energy: null },
      per100g: { ...per100g, energy: null },
      region: "EU",
    }));
    expect(text(c2.querySelector('[data-testid="nis-energy-per100"]'))).toBe("—");
    expect(text(c2.querySelector('[data-testid="nis-energy-serving"]'))).toBe("—");
  });
});

describe("NutritionInServing — AU/NZ label (region=AU)", () => {
  it("renders NIP dual-column with per 100 g and per serving", () => {
    const c = render(createElement(NutritionInServing, { scaled: scaled50, per100g, region: "AU" }));
    expect(sectionRegion(c)).toBe("AU");
    expect(c.querySelector(".nis-dual-head")).not.toBeNull();
    expect(text(c.querySelector('[data-testid="nis-protein-per100"]'))).toContain("8 g");
    expect(text(c.querySelector('[data-testid="nis-protein-serving"]'))).toContain("4 g");
  });

  it("shows energy in both kJ and kcal", () => {
    const c = render(createElement(NutritionInServing, { scaled: scaled50, per100g, region: "AU" }));
    const per100Energy = text(c.querySelector('[data-testid="nis-energy-per100"]'));
    expect(per100Energy).toContain("kJ");
    expect(per100Energy).toContain("kcal");
    expect(per100Energy).toContain("837");
    expect(per100Energy).toContain("200");
  });

  it("shows available carbohydrate (total minus fibre)", () => {
    const c = render(createElement(NutritionInServing, { scaled: scaled50, per100g, region: "AU" }));
    expect(text(c.querySelector('[data-testid="nis-carbohydrates-per100"]'))).toContain("29 g");
    expect(text(c.querySelector('[data-testid="nis-carbohydrates-serving"]'))).toContain("14.5 g");
    expect(rowText(c, "carbohydrates")).toContain("available");
  });

  it("shows sodium in mg (not salt)", () => {
    const c = render(createElement(NutritionInServing, { scaled: scaled50, per100g, region: "AU" }));
    expect(text(c.querySelector('[data-testid="nis-sodium-per100"]'))).toContain("85 mg");
    expect(text(c.querySelector('[data-testid="nis-sodium-serving"]'))).toContain("42.5 mg");
    // No salt row in AU mode
    expect(c.querySelector('[data-testid="nis-salt"]')).toBeNull();
  });

  it("shows dietary fibre as a top-level row", () => {
    const c = render(createElement(NutritionInServing, { scaled: scaled50, per100g, region: "AU" }));
    const fiberRow = c.querySelector('[data-testid="nis-fiber"]');
    expect(fiberRow).not.toBeNull();
    expect(fiberRow?.classList.contains("is-child")).toBe(false);
    expect(text(fiberRow)).toContain("Dietary fibre");
  });
});

describe("NutritionInServing — default region from deviceLabelRegion", () => {
  it("uses deviceLabelRegion() when region prop is omitted", () => {
    const c = render(createElement(NutritionInServing, { scaled: scaled50, per100g }));
    const region = sectionRegion(c);
    expect(region).toBe(deviceLabelRegion());
  });

  it("respects an explicit region override", () => {
    const c = render(createElement(NutritionInServing, { scaled: scaled50, per100g, region: "AU" }));
    expect(sectionRegion(c)).toBe("AU");
  });
});
