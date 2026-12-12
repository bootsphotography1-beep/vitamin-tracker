import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FOODS } from "../src/data/foods";
import type { Food } from "../src/data/foodTypes";
import type { DiaryEntry } from "../src/lib/storage";
import { computeTotals } from "../src/lib/nutrition";
import { loadProfile } from "../src/lib/nutrientReference";
import {
  buildMicronutrientScore,
  MICRONUTRIENT_RING_SEGMENTS,
  SCORE_NUTRIENT_IDS,
} from "../src/components/diaryNutrientPreviewModel";
import { isGramLabel, servingText } from "../src/components/QuickLogScreen";

/* One micronutrient count for the whole app. Today, Nutrients, the desktop score and the Log food
 * header all read buildMicronutrientScore, so the count can't drift between screens. */

const diary = vi.hoisted(() => ({ entries: [] as unknown[] }));
vi.mock("../src/state/AppStateContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/state/AppStateContext")>()),
  useAppState: () => ({ state: { diary: diary.entries }, dispatch: () => undefined }),
}));

const { HeadPills } = await import("../src/components/v7/HeadPills");
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DATE = "2026-12-10";
const getFood = (id: string) => FOODS.find((food) => food.id === id);

let mounted: { root: Root; host: HTMLElement } | undefined;
afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.host.remove();
    mounted = undefined;
  }
});

function entry(food: Food, grams: number, id: string): DiaryEntry {
  return { id, date: DATE, foodId: food.id, grams, name: food.name, meal: "lunch", addedAt: 1 };
}

describe("one micronutrient count", () => {
  it("Today's count is out of 28 scored micronutrients: niacin, choline and fluoride in, sodium out", () => {
    expect(MICRONUTRIENT_RING_SEGMENTS).toBe(28);
    expect(SCORE_NUTRIENT_IDS).toHaveLength(28);
    expect(SCORE_NUTRIENT_IDS).toEqual(expect.arrayContaining(["niacin", "choline", "fluoride"]));
    expect(SCORE_NUTRIENT_IDS).not.toContain("sodium");
    expect(SCORE_NUTRIENT_IDS).not.toContain("fiber");
  });

  it("the Log food header shows the same covered count and total as Today for the same day", () => {
    const foods = FOODS.slice(0, 4);
    diary.entries = foods.map((food, i) => entry(food, 250, `e${i}`));
    const profile = loadProfile().profile;
    const expected = buildMicronutrientScore(
      computeTotals(diary.entries as DiaryEntry[], getFood).totals,
      profile,
      true,
    );

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    mounted = { root, host };
    act(() => root.render(createElement(HeadPills, { date: DATE, getFood, onClose: () => undefined, meal: "lunch" })));

    const pill = host.querySelector('[data-testid="ql-micros"]')!;
    expect(pill.getAttribute("aria-label")).toBe(`${expected.covered} of ${expected.total} micronutrients at their daily value`);
    expect(expected.total).toBe(28);
  });

  it("an empty day reads 0 of 28 in the header, as Today does", () => {
    diary.entries = [];
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    mounted = { root, host };
    act(() => root.render(createElement(HeadPills, { date: DATE, getFood, onClose: () => undefined, meal: "lunch" })));
    expect(host.querySelector('[data-testid="ql-micros"]')!.getAttribute("aria-label")).toBe("0 of 28 micronutrients at their daily value");
  });

  it("the micros count is a plain line (a dot and '0 of 28 micros'), not a capsule", () => {
    diary.entries = [];
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    mounted = { root, host };
    act(() => root.render(createElement(HeadPills, { date: DATE, getFood, onClose: () => undefined, meal: "lunch" })));
    const line = host.querySelector('[data-testid="ql-micros"]')!;
    expect(line.textContent?.replace(/\s+/g, " ").trim()).toBe("0 of 28 micros");
    expect(line.classList.contains("v7-pill")).toBe(false);
    expect(line.querySelector(".v7-micros-dot")).not.toBeNull();
    expect(line.querySelector("svg")).toBeNull();
  });
});

describe("the agent-logged row's serving label", () => {
  const base = FOODS[0];
  const withServing = (label: string, grams: number): Food => ({ ...base, servings: [{ label, grams }] } as Food);

  it("shows a gram serving once, never '100 g (100 g)'", () => {
    expect(servingText(withServing("100 g", 100), 100)).toBe("100 g");
    expect(servingText(withServing("28g", 28), 28)).toBe("28 g");
    expect(servingText(withServing("1 g", 1), 1)).toBe("1 g");
  });

  it("keeps the gram weight for a serving with a unit that is not grams", () => {
    expect(servingText(withServing("1 cup", 240), 240)).toBe("1 cup (240 g)");
    expect(servingText(withServing("1 large (50 g)", 50), 50)).toBe("1 large (50 g)");
    expect(servingText(withServing("2 slices", 56), 56)).toBe("2 slices (56 g)");
  });

  it("shows plain grams when no serving matches", () => {
    expect(servingText(withServing("1 cup", 240), 37)).toBe("37 g");
    expect(servingText(undefined, 37)).toBe("37 g");
  });

  it("recognises gram-only labels", () => {
    for (const label of ["100 g", "28g", "1 g", "100 grams", "0.5 g"]) expect(isGramLabel(label), label).toBe(true);
    for (const label of ["1 cup", "1 large egg", "2 slices", "1 serving (28 g)"]) expect(isGramLabel(label), label).toBe(false);
  });
});
