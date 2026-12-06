import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* Shadow-food rows in Mike's meal card (Blood Buddy sync). The hook and app state are doubles; the component is real. */

const shell = vi.hoisted(() => ({
  dispatch: vi.fn(),
  markAdded: vi.fn(async () => undefined),
  dismiss: vi.fn(async () => undefined),
  lunch: [] as unknown[],
  unassigned: [] as unknown[],
}));

vi.mock("../src/state/AppStateContext", () => ({ useAppState: () => ({ state: {}, dispatch: shell.dispatch }) }));
vi.mock("../src/lib/haptics", () => ({ haptic: () => undefined }));
vi.mock("../src/state/useShadowFoods", () => ({
  useShadowFoods: () => ({
    byMeal: { breakfast: [], lunch: shell.lunch, dinner: [], snacks: [] },
    unassigned: shell.unassigned,
    all: [...shell.lunch, ...shell.unassigned],
    count: shell.lunch.length + shell.unassigned.length,
    isLoading: false,
    markAdded: shell.markAdded,
    dismiss: shell.dismiss,
  }),
}));

import { matchesSuggestion, ShadowFoodRows, ShadowFoodsUnassigned } from "../src/components/ShadowFoods";

const turkey = {
  id: "00000000-0000-4000-8000-000000000001",
  forDate: "2026-12-05",
  meal: "lunch",
  foodName: "Ground turkey",
  searchTerm: "ground turkey",
  fdcId: null,
  replacesFoodName: "chicken breast",
  reason: "Instead of chicken breast",
  status: "pending",
  createdAt: "2026-12-05T08:00:00Z",
  updatedAt: "2026-12-05T08:00:00Z",
};

const entry = (id: string, name: string) => ({ id, date: "2026-12-05", foodId: "f", grams: 120, name, meal: "lunch", addedAt: 1 });

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  shell.dispatch.mockClear();
  shell.markAdded.mockClear();
  shell.dismiss.mockClear();
  shell.lunch = [turkey];
  shell.unassigned = [];
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function render(entries: ReturnType<typeof entry>[]) {
  act(() => {
    root.render(createElement(ShadowFoodRows, { meal: "lunch", mealLabel: "Lunch", date: "2026-12-05", entries } as never));
  });
}

describe("ShadowFoodRows", () => {
  it("shows the food and why, never a portion, grams or calories", () => {
    render([]);
    const text = host.textContent ?? "";
    expect(text).toContain("Ground turkey");
    expect(text).toContain("Blood Buddy · instead of chicken breast");
    expect(text).not.toMatch(/\d+\s*(g|kcal|serving|oz)\b/i);
  });

  it("+ opens Mike's search for that meal, prefilled with the food", () => {
    render([]);
    const add = host.querySelector('[aria-label="Add Ground turkey to Lunch"]') as HTMLButtonElement;
    act(() => add.click());
    expect(shell.dispatch).toHaveBeenCalledWith({ type: "openSearch", meal: "lunch" });
    expect(shell.dispatch).toHaveBeenCalledWith({ type: "setSearchQuery", query: "ground turkey" });
  });

  it("logging the suggested food to that meal marks it added; a different food does not", () => {
    render([entry("e1", "Chicken breast")]);
    act(() => (host.querySelector('[aria-label="Add Ground turkey to Lunch"]') as HTMLButtonElement).click());
    render([entry("e1", "Chicken breast"), entry("e2", "Rice, white")]);
    expect(shell.markAdded).not.toHaveBeenCalled();
    render([entry("e1", "Chicken breast"), entry("e2", "Rice, white"), entry("e3", "Turkey, ground, cooked")]);
    expect(shell.markAdded).toHaveBeenCalledWith(turkey.id);
  });

  it("× dismisses", () => {
    render([]);
    act(() => (host.querySelector('[aria-label="Dismiss suggestion: Ground turkey"]') as HTMLButtonElement).click());
    expect(shell.dismiss).toHaveBeenCalledWith(turkey.id);
  });

  it("renders nothing when there are no suggestions", () => {
    shell.lunch = [];
    render([]);
    expect(host.innerHTML).toBe("");
  });

  it("unassigned suggestions get a Suggested group; + opens search without a meal", () => {
    shell.lunch = [];
    shell.unassigned = [{ ...turkey, meal: null }];
    act(() => root.render(createElement(ShadowFoodsUnassigned, { date: "2026-12-05", entries: [] } as never)));
    expect(host.textContent).toContain("Suggested");
    act(() => (host.querySelector('[aria-label="Add Ground turkey"]') as HTMLButtonElement).click());
    expect(shell.dispatch).toHaveBeenCalledWith({ type: "openSearch" });
  });
});

describe("matchesSuggestion", () => {
  it("needs every meaningful word of the search term", () => {
    expect(matchesSuggestion("Turkey, ground, raw", { searchTerm: "ground turkey", foodName: "Ground turkey" })).toBe(true);
    expect(matchesSuggestion("Turkey breast", { searchTerm: "ground turkey", foodName: "Ground turkey" })).toBe(false);
    expect(matchesSuggestion("Kidney beans, canned", { searchTerm: "", foodName: "Kidney beans" })).toBe(true);
  });
});
