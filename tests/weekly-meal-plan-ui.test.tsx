import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RecommendationsScreen } from "../src/components/RecommendationsScreen";
import { Toast } from "../src/components/Toast";
import { addDays } from "../src/lib/dates";
import { loadState, saveState } from "../src/lib/storage";
import { getWeekStartKey, loadWeeklyMealPlanState } from "../src/lib/weeklyMealPlan";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { AuthProvider } from "../src/state/AuthContext";
import { writeStoredSession } from "../src/lib/supabaseAuth";
import { MikeCustomizationProvider } from "../src/state/MikeCustomizationContext";
import { WeeklyMealPlanProvider } from "../src/state/WeeklyMealPlanContext";
import { setMikeMealPlanEnabled, setMikeRecipesEnabled } from "../src/lib/mikeFeatures";

import { afterEach as __logOnlyAfterEach, beforeEach as __logOnlyBeforeEach } from "vitest";
import { setMikeAnswersEnabled as __setMikeAnswers, setMikeRecipesEnabled as __setMikeRecipes } from "../src/lib/mikeFeatures";

// Mike's AI answers and recipe ideas are switched off in the app (logging only,
// owner 2026-12-09). This suite covers that dormant capability, so it turns
// both on for its own tests and back off afterwards.
__logOnlyBeforeEach(() => { __setMikeAnswers(true); __setMikeRecipes(true); });
__logOnlyAfterEach(() => { __setMikeAnswers(false); __setMikeRecipes(false); });


// The recipe pipeline ships switched off; these tests exercise it.
beforeEach(() => { setMikeRecipesEnabled(true); setMikeMealPlanEnabled(true); });
afterEach(() => { setMikeRecipesEnabled(true); setMikeMealPlanEnabled(false); });

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let dispose: (() => void) | undefined;

function mount(content: ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(
    <AuthProvider>
      <AppStateProvider>
        <MikeCustomizationProvider>
          <WeeklyMealPlanProvider>
            {content}
            <div data-testid="diary-feedback"><Toast /></div>
          </WeeklyMealPlanProvider>
        </MikeCustomizationProvider>
      </AppStateProvider>
    </AuthProvider>,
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
  // The planner chat talks to Mike, which needs an account.
  writeStoredSession({ accessToken: "local-test-session", refreshToken: "local-test-refresh", expiresAt: Date.now() + 86_400_000, user: { id: "user-test", email: "tester@example.com" } });
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("Plan chat must stay local"))));
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.unstubAllGlobals();
});

// Meal ideas are off by default. These tests cover the feature itself, so it is switched on here.
import { setMealIdeasEnabled as __setMealIdeas } from "../src/lib/mikeFeatures";
__setMealIdeas(true);

describe("Weekly Meal Plan", () => {
  it("keeps Ask Mike first, omits any shopping cart control, and generates This Week and Next Week independently", () => {
    const host = mount(<RecommendationsScreen />);
    expect(host.querySelector('[data-testid="eat-better-tab-chat"]')?.getAttribute("aria-selected")).toBe("true");
    expect(host.querySelector('[data-testid="weekly-meal-plan"]')).toBeNull();
    click("eat-better-tab-plan", host);
    expect(host.querySelector('[data-testid="meal-plan-grocery-btn"]')).toBeNull();
    click("meal-plan-generate-btn", host);
    const thisWeek = loadWeeklyMealPlanState().weeks[getWeekStartKey(0)] ?? [];
    expect(thisWeek.some((day) => day.meals.length > 0)).toBe(true);

    click("meal-plan-next-week", host);
    click("meal-plan-generate-btn", host);
    const nextWeek = loadWeeklyMealPlanState().weeks[getWeekStartKey(1)] ?? [];
    expect(nextWeek.some((day) => day.meals.length > 0)).toBe(true);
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
    expect(host.querySelector('[data-testid="diary-feedback"] [role="status"]')).toBeNull();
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
