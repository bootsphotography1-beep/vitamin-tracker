import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RecommendationsScreen } from "../src/components/RecommendationsScreen";
import { addDays } from "../src/lib/dates";
import { loadState, saveState } from "../src/lib/storage";
import { getWeekStartKey, loadWeeklyMealPlanState } from "../src/lib/weeklyMealPlan";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { MikeCustomizationProvider } from "../src/state/MikeCustomizationContext";
import { WeeklyMealPlanProvider } from "../src/state/WeeklyMealPlanContext";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let dispose: (() => void) | undefined;

function mount(content: ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(
    <AppStateProvider>
      <MikeCustomizationProvider>
        <WeeklyMealPlanProvider>{content}</WeeklyMealPlanProvider>
      </MikeCustomizationProvider>
    </AppStateProvider>,
  ));
  dispose = () => {
    act(() => root.unmount());
    host.remove();
  };
  return host;
}

function click(id: string, scope: ParentNode = document) {
  const element = scope.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
  expect(element).not.toBeNull();
  act(() => element!.click());
}

function changeInput(element: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function PreferencesToggle() {
  const { dispatch } = useAppState();
  return <button type="button" data-testid="test-vegan" onClick={() => dispatch({
    type: "setPreferences",
    preferences: { diet: "vegan", exclusions: ["gluten"] },
  })}>Change preferences</button>;
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("Plan chat must stay local"))));
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.unstubAllGlobals();
});

describe("Weekly Meal Plan", () => {
  it("keeps Ask Mike first and persists grocery checks separately for each week", () => {
    const host = mount(<RecommendationsScreen />);
    expect(host.querySelector('[data-testid="eat-better-tab-chat"]')?.getAttribute("aria-selected")).toBe("true");
    expect(host.querySelector('[data-testid="weekly-meal-plan"]')).toBeNull();
    click("eat-better-tab-plan", host);
    click("meal-plan-generate-btn", host);
    click("meal-plan-grocery-btn", host);
    const dialog = document.querySelector<HTMLDialogElement>("dialog.mmp-sheet")!;
    expect(dialog.open).toBe(true);
    const first = dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    act(() => first.click());
    expect(first.checked).toBe(true);
    expect(Object.keys(loadWeeklyMealPlanState().checkedGroceries).every((key) => key.startsWith(getWeekStartKey(0)))).toBe(true);

    act(() => dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
    click("meal-plan-next-week", host);
    click("meal-plan-generate-btn", host);
    click("meal-plan-grocery-btn", host);
    expect(document.querySelector('dialog.mmp-sheet input:checked')).toBeNull();
  });

  it("keeps planner chat in a chosen day, swaps a verified meal, and logs it with Undo", async () => {
    const host = mount(<RecommendationsScreen />);
    click("eat-better-tab-plan", host);
    click("meal-plan-generate-btn", host);
    const week = getWeekStartKey(0);
    const date = addDays(week, 1);
    const selector = `[data-testid="meal-plan-day-${date}"]`;
    const original = loadWeeklyMealPlanState().weeks[week][1];
    const dinner = original.meals.find(({ meal }) => meal === "dinner")!;
    const card = [...host.querySelectorAll(`${selector} .mmp-meal`)].find((meal) => meal.textContent?.includes(dinner.title))!;
    const swap = [...card.querySelectorAll("button")].find((button) => button.textContent === "Swap with Mike")!;
    act(() => swap.click());

    const chat = document.querySelector<HTMLElement>('[data-testid="mike-chat-fullscreen"]')!;
    expect(chat.querySelector('[data-testid="mike-chat-plan-banner"]')?.textContent).toContain("Adapting Tuesday");
    changeInput(chat.querySelector("textarea")!, "Another dinner idea");
    await act(async () => chat.querySelector<HTMLButtonElement>(".mike-ask-submit")!.click());
    expect(globalThis.fetch).not.toHaveBeenCalled();
    const addButton = chat.querySelector<HTMLButtonElement>('[data-testid^="suggestion-add-to-plan-"]')!;
    expect(addButton.textContent).toContain("Swap into Tuesday");
    const replacementId = addButton.dataset.testid!.replace("suggestion-add-to-plan-", "");
    act(() => addButton.click());

    const replaced = loadWeeklyMealPlanState().weeks[week][1];
    expect(replaced.meals).toHaveLength(original.meals.length);
    expect(replaced.meals.find(({ meal }) => meal === "dinner")?.recipeId).toBe(replacementId);
    expect(replaced.meals.reduce((sum, meal) => sum + meal.kcal, 0)).toBeLessThanOrEqual(2000);
    click(`suggestion-log-${replacementId}`, chat);
    expect(loadState().state.diary.length).toBeGreaterThan(0);
    expect(loadState().state.diary.every((entry) => entry.date === date && entry.meal === "dinner")).toBe(true);
    const undo = [...chat.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Undo")!;
    act(() => undo.click());
    expect(loadState().state.diary).toHaveLength(0);
    act(() => chat.querySelector<HTMLButtonElement>('[data-testid="mike-chat-plan-banner"] button')!.click());
    expect(host.querySelector('[data-testid="eat-better-tab-plan"]')?.getAttribute("aria-selected")).toBe("true");
  });

  it("removes stored meals that violate newly saved preferences", () => {
    const baseline = loadState().state;
    saveState({ ...baseline, preferences: { diet: "none", exclusions: [] } });
    const host = mount(<><RecommendationsScreen /><PreferencesToggle /></>);
    click("eat-better-tab-plan", host);
    click("meal-plan-generate-btn", host);
    const week = getWeekStartKey(0);
    const count = () => loadWeeklyMealPlanState().weeks[week].reduce((sum, day) => sum + day.meals.length, 0);
    const original = count();
    expect(original).toBeGreaterThan(0);
    click("test-vegan", host);
    expect(count()).toBeLessThan(original);
    expect(host.textContent).not.toMatch(/salmon|chicken|yogurt/i);
  });
});
