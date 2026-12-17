import { act, createElement, type ReactNode } from "react";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { RemovalUndoBridge } from "../src/components/RemovalUndoBridge";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { DiaryScreen } from "../src/components/DiaryScreen";
import { Toast } from "../src/components/Toast";
import { GoalPacePanel } from "../src/components/nutrition-setup/GoalPacePanel";
import { WeightGoalWheel } from "../src/components/nutrition-setup/WeightGoalWheel";
import { buildCaloriesLeft, buildMacroColumns } from "../src/components/diaryNutrientPreviewModel";
import { estimateNutritionTargets, WEIGHT_GOALS } from "../src/lib/nutritionTargets";
import { cleanProfile, saveProfile } from "../src/lib/nutrientReference";
import * as haptics from "../src/lib/haptics";
import * as sfx from "../src/lib/sfx";
import { addDays, todayKey } from "../src/lib/dates";
import { computeTotals } from "../src/lib/nutrition";
import { getFoodResolver } from "../src/lib/foods";
import { STORAGE_KEY, defaultState, loadState, sanitizeCustomRecipes, type PersistedState } from "../src/lib/storage";

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode) {
  mounted?.root.unmount();
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(node);
  });
  mounted = { root, host };
  return host;
}

function Providers({ children }: { children: ReactNode }) {
  return createElement(AuthProvider, null, createElement(AppStateProvider, null, children));
}

function finishedState(overrides: Partial<PersistedState> = {}): PersistedState {
  return {
    ...defaultState(),
    firstMeal: {
      onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
      draft: null,
      receipt: null,
    },
    ...overrides,
  };
}

function click(el: Element | null) {
  expect(el).not.toBeNull();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function changeInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({
    matches: q.includes("prefers-reduced-motion"),
    media: q,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }));
});

afterEach(() => {
  act(() => {
    mounted?.root.unmount();
  });
  mounted = undefined;
  window.localStorage.clear();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Phase 2 WS 6: Meal ••• menu, Repeat yesterday, CopyMealSheet, CustomMealSheet, and Clear Undo", () => {
  it("sanitizes CustomRecipe safely while keeping legacy bloom:v1 payloads compatible", () => {
    expect(sanitizeCustomRecipes(undefined)).toEqual([]);
    const recipes = sanitizeCustomRecipes([
      { id: "r1", name: "Power bowl", servings: 2, ingredients: [{ foodId: "apple", grams: 150, name: "Apple" }], createdAt: 10 },
      { id: "", name: "Bad", servings: 1, ingredients: [{ foodId: "apple", grams: 10, name: "Apple" }] },
    ]);
    expect(recipes).toHaveLength(1);
    expect(recipes[0].name).toBe("Power bowl");
  });

  it("repeats yesterday's meal and clears meal with batch Undo", () => {
    const today = todayKey();
    const yesterday = addDays(today, -1);
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(
        finishedState({
          customFoods: [
            {
              id: "c-oats",
              name: "Rolled oats",
              servingGrams: 100,
              servingLabel: "100 g",
              perServing: { energy: 380, protein: 13, carbohydrates: 68, totalFat: 6.5 },
            },
          ],
          diary: [
            {
              id: "y-1",
              date: yesterday,
              foodId: "c-oats",
              grams: 50,
              name: "Rolled oats",
              meal: "breakfast",
              addedAt: Date.now() - 86_400_000,
            },
          ],
        }),
      ),
    );

    const host = mount(createElement(Providers, null, createElement("div", null, createElement(DiaryScreen), createElement(Toast), createElement(UndoToastProvider, null, createElement(RemovalUndoBridge)))));
    click(document.body.querySelector('[data-testid="meal-more-breakfast"]'));
    const repeatBtn = document.body.querySelector('[data-testid="meal-menu-repeat-breakfast"]');
    expect(repeatBtn?.textContent).toContain("Repeat yesterday");
    expect(repeatBtn?.textContent).toContain("1 item · 190 kcal");

    click(repeatBtn);
    expect(loadState().state.diary.filter((e) => e.date === today && e.meal === "breakfast")).toHaveLength(1);

    // Now clear breakfast and verify Undo restores the entry
    click(document.body.querySelector('[data-testid="meal-more-breakfast"]'));
    click(document.body.querySelector('[data-testid="meal-menu-clear-breakfast"]'));
    expect(loadState().state.diary.filter((e) => e.date === today && e.meal === "breakfast")).toHaveLength(0);

    click(document.body.querySelector('[data-testid="undo-toast-action"]'));
    expect(loadState().state.diary.filter((e) => e.date === today && e.meal === "breakfast")).toHaveLength(1);
  });

  it("copies checked items from another day via CopyMealSheet", () => {
    const today = todayKey();
    const older = addDays(today, -3);
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(
        finishedState({
          diary: [
            { id: "old-1", date: older, foodId: "usda-173944", grams: 118, name: "Banana", meal: "lunch", addedAt: 100 },
            { id: "old-2", date: older, foodId: "apple", grams: 150, name: "Apple", meal: "lunch", addedAt: 101 },
          ],
        }),
      ),
    );

    const host = mount(createElement(Providers, null, createElement(DiaryScreen)));
    click(document.body.querySelector('[data-testid="meal-more-lunch"]'));
    click(document.body.querySelector('[data-testid="meal-menu-copy-lunch"]'));

    expect(document.body.querySelector('[data-testid="copy-meal-sheet"]')).not.toBeNull();
    expect(document.body.querySelector('[data-testid="copy-meal-confirm"]')?.textContent).toContain("Copy 2 items to Lunch");

    // Uncheck Apple -> confirm drops to 1 item
    click(document.body.querySelector('[data-testid="copy-item-old-2"]'));
    expect(document.body.querySelector('[data-testid="copy-meal-confirm"]')?.textContent).toContain("Copy 1 item to Lunch");

    click(document.body.querySelector('[data-testid="copy-meal-confirm"]'));
    const copiedToday = loadState().state.diary.filter((e) => e.date === today && e.meal === "lunch");
    expect(copiedToday).toHaveLength(1);
    expect(copiedToday[0].name).toBe("Banana");
  });

  it("pre-selects only the most recent meal when several past days are listed", () => {
    const today = todayKey();
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(
        finishedState({
          diary: [
            { id: "d1", date: addDays(today, -1), foodId: "usda-173944", grams: 118, name: "Banana", meal: "lunch", addedAt: 300 },
            { id: "d2a", date: addDays(today, -2), foodId: "apple", grams: 150, name: "Apple", meal: "lunch", addedAt: 200 },
            { id: "d2b", date: addDays(today, -2), foodId: "usda-173944", grams: 118, name: "Banana", meal: "lunch", addedAt: 201 },
          ],
        }),
      ),
    );

    mount(createElement(Providers, null, createElement(DiaryScreen)));
    click(document.body.querySelector('[data-testid="meal-more-lunch"]'));
    click(document.body.querySelector('[data-testid="meal-menu-copy-lunch"]'));

    // Yesterday's lunch is ticked; the older day waits to be picked.
    expect(document.body.querySelector('[data-testid="copy-item-d1"]')?.getAttribute("aria-checked")).toBe("true");
    expect(document.body.querySelector('[data-testid="copy-item-d2a"]')?.getAttribute("aria-checked")).toBe("false");
    expect(document.body.querySelector('[data-testid="copy-meal-confirm"]')?.textContent).toContain("Copy 1 item to Lunch");

    click(document.body.querySelector('[data-testid="copy-item-d2a"]'));
    expect(document.body.querySelector('[data-testid="copy-meal-confirm"]')?.textContent).toContain("Copy 2 items to Lunch");
  });

  it("logs and edits Quick P/C/F with auto calories (4P + 4C + 9F) and honest null micros", () => {
    const today = todayKey();
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(finishedState()));

    const host = mount(createElement(Providers, null, createElement(DiaryScreen), createElement(Toast)));
    click(document.body.querySelector('[data-testid="meal-more-dinner"]'));
    click(document.body.querySelector('[data-testid="meal-menu-custom-dinner"]'));
    click(document.body.querySelector('[data-testid="custom-meal-choose-quick"]'));

    changeInput(document.body.querySelector('[data-testid="quick-macro-protein"]')!, "30");
    changeInput(document.body.querySelector('[data-testid="quick-macro-carbs"]')!, "40");
    changeInput(document.body.querySelector('[data-testid="quick-macro-fat"]')!, "10");

    // 4*30 + 4*40 + 9*10 = 120 + 160 + 90 = 370
    const kcalInput = document.body.querySelector<HTMLInputElement>('[data-testid="quick-macro-kcal"]')!;
    expect(kcalInput.value).toBe("370");
    expect(document.body.querySelector('[data-testid="quick-macro-auto-chip"]')).not.toBeNull();
    expect(document.body.textContent).toContain("Vitamins and minerals stay unrecorded (—).");

    click(document.body.querySelector('[data-testid="quick-macro-submit"]'));
    expect(document.body.querySelector(".toast")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Logged .* to /);
    const savedState = loadState().state;
    const dinnerEntry = savedState.diary.find((e) => e.date === today && e.meal === "dinner")!;
    expect(dinnerEntry).toBeTruthy();
    const quickFood = savedState.customFoods.find((c) => c.id === dinnerEntry.foodId)!;
    expect(quickFood.quickMacro).toBe(true);
    expect(quickFood.perServing.energy).toBe(370);
    expect(quickFood.perServing.vitaminC ?? null).toBeNull();

    // Tapping the custom meal row in Diary reopens Step 2B and updates in place.
    // The row reads plain "Custom meal"; there is no "Quick" tag and no chip.
    expect(document.body.querySelector(".mike-quick-tag")).toBeNull();
    expect(document.body.querySelector('[data-meal="dinner"] .mike-food-portion-sub')?.textContent).toContain("Custom meal");
    expect(document.body.querySelector('[data-meal="dinner"] [data-testid="verification-chip"]')).toBeNull();
    // Custom meal rows carry the bolt from the approved design.
    expect(document.body.querySelector('[data-meal="dinner"] .mike-food-thumb')?.getAttribute("data-food-icon")).toBe("customMeal");
    click(document.body.querySelector('[data-meal="dinner"] .mike-food-row'));
    const editKcal = document.body.querySelector<HTMLInputElement>('[data-testid="quick-macro-kcal"]')!;
    expect(editKcal.value).toBe("370");
    changeInput(editKcal, "420");
    expect(document.body.querySelector('[data-testid="quick-macro-auto-chip"]')).toBeNull();
    click(document.body.querySelector('[data-testid="quick-macro-submit"]'));
    expect(loadState().state.customFoods.find((c) => c.id === quickFood.id)?.perServing.energy).toBe(420);
  });

  it("builds a multi-ingredient custom meal divided by servings and optionally saves recipe", () => {
    const today = todayKey();
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(finishedState()));

    const host = mount(createElement(Providers, null, createElement(DiaryScreen), createElement(Toast)));
    click(document.body.querySelector('[data-testid="meal-more-snacks"]'));
    click(document.body.querySelector('[data-testid="meal-menu-custom-snacks"]'));
    click(document.body.querySelector('[data-testid="custom-meal-choose-ingredients"]'));

    changeInput(document.body.querySelector<HTMLInputElement>('input[placeholder="e.g. Oats & berries bowl"]')!, "Trail Mix");
    click(document.body.querySelector('[data-testid="custom-meal-add-ingredient"]'));
    changeInput(document.body.querySelector<HTMLInputElement>('[aria-label="Search ingredient"]')!, "banana");
    const pickBtn = document.body.querySelector<HTMLButtonElement>('[data-testid^="ing-pick-"]');
    expect(pickBtn).not.toBeNull();
    click(pickBtn);

    // Type 2 servings (a typed amount, no +/- steppers) and toggle Save as custom meal
    expect(document.body.querySelector('[aria-label="More servings"]')).toBeNull();
    changeInput(document.body.querySelector<HTMLInputElement>('[data-testid="custom-meal-servings"]')!, "2");
    expect(document.body.querySelector<HTMLInputElement>('[data-testid="custom-meal-servings"]')?.value).toBe("2");
    click(document.body.querySelector('[data-testid="custom-meal-save-recipe"]'));
    click(document.body.querySelector('[data-testid="custom-meal-log-ingredients"]'));

    expect(document.body.querySelector(".toast")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Logged .* to /);

    const saved = loadState().state;
    expect(saved.customRecipes).toHaveLength(1);
    expect(saved.customRecipes?.[0].name).toBe("Trail Mix");
    const snackEntries = saved.diary.filter((e) => e.date === today && e.meal === "snacks");
    expect(snackEntries).toHaveLength(1);
  });
});

describe("Phase 2 WS 7: Track-only goal and slider haptic ticks", () => {
  it("supports track-only in WEIGHT_GOALS, cleanProfile, estimateNutritionTargets, and Today hero", () => {
    expect(WEIGHT_GOALS.some((g) => g.id === "track-only")).toBe(true);
    const cleaned = cleanProfile({
      version: 1,
      goal: "track-only",
      age: 30,
      sex: "female",
      heightCm: 165,
      weightKg: 62,
      activity: "moderate",
      goalDeltaKg: -5,
      goalPaceKgPerWeek: 0.5,
    });
    expect(cleaned.goal).toBe("track-only");
    expect(cleaned.goalDeltaKg).toBeUndefined();
    expect(cleaned.goalPaceKgPerWeek).toBeUndefined();
    expect(estimateNutritionTargets(cleaned)).toBeNull();

    const getFood = getFoodResolver([]);
    const entries = [{ id: "e1", date: todayKey(), foodId: "usda-173944", grams: 118, name: "Banana", meal: "breakfast" as const, addedAt: 1 }];
    const totals = computeTotals(entries, getFood).totals;
    const calories = buildCaloriesLeft(totals, 2000, true, true);
    expect(calories.trackOnly).toBe(true);
    expect(calories.targetText).toBe("");

    saveProfile({ version: 1, goal: "track-only" });
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(finishedState({ diary: entries })));
    const host = mount(createElement(Providers, null, createElement(DiaryScreen)));
    expect(document.body.querySelector(".today-kcal .today-kcal-sub")?.textContent).toBe("kcal logged");
    expect(document.body.querySelector(".mike-kcal-track")).toBeNull();
    // Track-only: grams only, no target, no bar.
    expect(document.body.querySelector('[data-testid="today-macros"]')).not.toBeNull();
    expect(document.body.querySelector(".today-macro-track")).toBeNull();
    expect(document.body.querySelector('[data-testid="today-macros"]')?.textContent).not.toContain("/");
  });

  it("fires distinct haptic ticks on GoalPacePanel and WeightGoalWheel without double-firing", () => {
    const hapticSpy = vi.spyOn(haptics, "haptic").mockImplementation(() => {});
    const cueSpy = vi.spyOn(sfx, "cue").mockImplementation(() => {});

    const onPaceChange = vi.fn();
    const host = mount(
      createElement(GoalPacePanel, {
        goal: "cut",
        units: "metric",
        magnitudeKg: 5,
        paceKgPerWeek: 0.5,
        onPaceChange,
        calories: 1800,
      }),
    );

    const slider = document.body.querySelector<HTMLInputElement>('[data-testid="ns-goal-pace-slider"]')!;
    changeInput(slider, "0.55");
    expect(hapticSpy).toHaveBeenCalledWith("selection");
    expect(cueSpy).toHaveBeenCalledWith("tick", { haptics: false });

    const callsAfterFirst = hapticSpy.mock.calls.length;
    changeInput(slider, "0.55");
    expect(hapticSpy.mock.calls.length).toBe(callsAfterFirst);

    // WeightGoalWheel ticks directly via haptic("selection") + cue("tick", { haptics: false })
    hapticSpy.mockClear();
    const wheelHost = mount(
      createElement(WeightGoalWheel, {
        goal: "cut",
        units: "metric",
        magnitudeKg: 5,
        currentWeightKg: 75,
        onChange: vi.fn(),
        calories: 1800,
      }),
    );
    const ruler = wheelHost.querySelector('[role="slider"]')!;
    act(() => {
      ruler.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(hapticSpy).toHaveBeenCalledWith("selection");
  });
});
