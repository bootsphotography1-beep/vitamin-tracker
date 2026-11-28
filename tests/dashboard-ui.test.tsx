import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildDashboardHabits, buildDashboardInsights } from "../src/lib/dashboardInsights";
import { computeTotals } from "../src/lib/nutrition";
import { DiaryNutrientPreview } from "../src/components/DiaryNutrientPreview";
import { buildDiaryNutrientPreview, selectDiaryTargets } from "../src/components/diaryNutrientPreviewModel";
import { DashboardInsights } from "../src/components/DashboardInsights";
import type { DiaryEntry } from "../src/lib/storage";
import type { Food } from "../src/data/foodTypes";

const date = "2026-11-18";
const today = new Date(2026, 10, 18, 12);
const entry: DiaryEntry = { id: "real-1", foodId: "food", date, meal: "lunch", grams: 100, name: "Food", addedAt: 0 };
const unknownFood: Food = { id: "food", name: "Food", source: "label", servings: [], per100g: {} };
const reported: Food = { ...unknownFood, per100g: { energy: 656, protein: 42.5, totalFat: 20, carbohydrates: 85 } };
let cleanup: (() => void) | undefined;

function mount(node: ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  cleanup = () => { act(() => root.unmount()); host.remove(); };
  return host;
}

function click(host: HTMLElement, selector: string) {
  const button = host.querySelector<HTMLButtonElement>(selector);
  expect(button).not.toBeNull();
  act(() => button?.click());
}

function preview(entries: DiaryEntry[], food: Food, onSelect = vi.fn()) {
  const { totals } = computeTotals(entries, () => food);
  return <DiaryNutrientPreview
    model={buildDiaryNutrientPreview(totals, {})}
    totals={totals}
    targets={selectDiaryTargets({})}
    hasEntries={entries.length > 0}
    referenceLabel="FDA Daily Values"
    habits={buildDashboardHabits(entries, today)}
    selectedDate={date}
    onHabitSelect={onSelect}
    onSeeAll={vi.fn()}
  />;
}

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.unstubAllGlobals();
});

describe("Diary dashboard", () => {
  it("switches real calories and decimal macros between consumed and remaining", () => {
    const host = mount(preview([entry], reported));
    const center = host.querySelector(".mike-arc-inner");
    expect(center?.textContent).toBe("656Consumed");
    expect(host.querySelector('[data-macro="protein"]')?.textContent).toContain("42.5 / 50 g");
    click(host, '[data-testid="dashboard-mode-remaining"]');
    expect(center?.textContent).toBe("1,344Remaining");
    expect(host.querySelector('[data-macro="protein"]')?.textContent).toContain("7.5 g left");
    expect(host.querySelector('[data-testid="dashboard-mode-remaining"]')?.getAttribute("aria-pressed")).toBe("true");
  });

  it("handles going over target without a negative remaining value", () => {
    const host = mount(preview([entry], { ...reported, per100g: { ...reported.per100g, energy: 2140 } }));
    click(host, '[data-testid="dashboard-mode-remaining"]');
    expect(host.querySelector(".mike-arc-inner")?.textContent).toBe("140Over target");
    expect(host.querySelector('[data-testid="diary-total-logged-badge"]')?.textContent).toBe("2,140 kcal");
  });

  it("keeps unreported energy and macros unknown", () => {
    const host = mount(preview([entry], unknownFood));
    expect(host.querySelector('[data-testid="diary-total-logged-badge"]')?.textContent).toBe("— kcal");
    click(host, '[data-testid="dashboard-mode-remaining"]');
    expect(host.querySelector(".mike-arc-inner")?.textContent).toBe("—Remaining");
    expect(host.querySelector('[data-macro="protein"] .mike-macro-readout')?.textContent).toBe("—");
  });

  it("distinguishes an empty day from a food with missing energy", () => {
    const host = mount(preview([], unknownFood));
    expect(host.querySelector('[data-testid="diary-total-logged-badge"]')?.textContent).toBe("No calories logged");
  });

  it("pages through a 21-day selectable habits calendar and six micronutrients", () => {
    const select = vi.fn();
    const host = mount(preview([entry], reported, select));
    click(host, '[aria-label="Next summary view"]');
    expect(host.querySelectorAll('[data-testid="diary-slide-habits"] button[data-date]')).toHaveLength(21);
    expect(host.querySelector(`[data-date="${date}"]`)?.getAttribute("aria-current")).toBe("date");
    click(host, `[data-date="${date}"]`);
    expect(select).toHaveBeenCalledWith(date);
    click(host, '[aria-label="Next summary view"]');
    expect(host.querySelectorAll('[data-testid="diary-slide-micros"] [data-nutrient]')).toHaveLength(6);
    expect(host.querySelector('[aria-label="Next summary view"]')?.hasAttribute("disabled")).toBe(true);
    click(host, '[aria-label="Food Log Focus"]');
    expect(host.querySelector('[data-testid="diary-slide-macros"]')).not.toBeNull();
  });

  it("plots a single real point, draws the target, and opens both destinations", () => {
    const navigateNutrients = vi.fn();
    const navigatePreferences = vi.fn();
    const model = buildDashboardInsights([entry], () => reported, date);
    const host = mount(<DashboardInsights model={model} targetKcal={2_000} weightText="Add weight"
      onNavigateNutrients={navigateNutrients} onNavigatePreferences={navigatePreferences} />);
    expect(host.querySelectorAll("circle[data-date]")).toHaveLength(1);
    expect(host.querySelectorAll("rect")).toHaveLength(3);
    expect(host.querySelector('[data-testid="dashboard-energy-target-line"]')?.getAttribute("d")).toBe("M4 4h104");
    const [nutrition, energy] = host.querySelectorAll<HTMLButtonElement>(".mike-insight-card");
    act(() => { nutrition.click(); energy.click(); });
    expect(navigateNutrients).toHaveBeenCalledOnce();
    expect(navigatePreferences).toHaveBeenCalledOnce();
  });
});
