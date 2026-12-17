import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MealsScreen } from "../src/components/MealsScreen";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import {
  addMeal,
  archiveMeal,
  defaultMealConfig,
  getMealConfig,
  mealName,
  resetMealConfigForTests,
  saveMealConfig,
  visibleMeals,
  type MealConfig,
} from "../src/lib/diaryMeals";
import { onAnalyticsEvent, resetAnalyticsForTests, type AnalyticsRecord } from "../src/lib/analytics";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const T = (n: number) => new Date(Date.UTC(2026, 11, 12, 12, 0, n)).toISOString();
const uuid = (i: number) => `bbbbbbbb-0000-4000-8000-${String(i).padStart(12, "0")}`;

let host: HTMLElement;
let root: Root;
let events: AnalyticsRecord[];
let offAnalytics: () => void;

function withExtras(count: number): MealConfig {
  let c = defaultMealConfig();
  for (let i = 1; i <= count; i += 1) {
    const r = addMeal(c, T(i), uuid(i));
    if (r.ok) c = r.config;
  }
  return c;
}

async function mount(config: MealConfig = defaultMealConfig()) {
  saveMealConfig(config);
  await act(async () => {
    root.render(createElement(UndoToastProvider, null, createElement(MealsScreen, { onBack: () => {} })));
  });
}
const q = (sel: string) => host.querySelector<HTMLElement>(sel);
const body = () => document.body;
const button = (label: string | RegExp, scope: ParentNode = document.body) =>
  [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => {
    const text = b.getAttribute("aria-label") ?? b.textContent ?? "";
    return typeof label === "string" ? text === label : label.test(text);
  });
const click = async (el: Element | undefined | null) => {
  expect(el).toBeTruthy();
  await act(async () => {
    (el as HTMLElement).click();
  });
};
const rowNames = () => [...host.querySelectorAll('[data-testid="meals-list"] .meals-name')].map((n) => n.textContent);
const type = async (input: HTMLInputElement, value: string) => {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

beforeEach(() => {
  window.localStorage.clear();
  resetMealConfigForTests();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  events = [];
  offAnalytics = onAnalyticsEvent((r) => events.push(r));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  offAnalytics();
  resetAnalyticsForTests();
  vi.useRealTimers();
});

describe("Meals manager", () => {
  it("lists the four default meals with Hide meal, a rename pencil and Move up / Move down", async () => {
    await mount();
    expect(rowNames()).toEqual(["Breakfast", "Lunch", "Dinner", "Snacks"]);
    expect(host.textContent).toContain("Drag to reorder. Changes apply to every day.");
    expect(host.querySelectorAll(".meals-pill")).toHaveLength(4);
    expect([...host.querySelectorAll(".meals-pill")].every((b) => b.textContent === "Hide meal")).toBe(true);
    expect(button("Rename Lunch")).toBeTruthy();
    expect(host.querySelectorAll('button[aria-label="Move up"]')).toHaveLength(4);
    // The first row cannot go up, the last cannot go down.
    expect((q('[data-testid="meals-row-breakfast"] button[aria-label="Move up"]') as HTMLButtonElement).disabled).toBe(true);
    expect((q('[data-testid="meals-row-snacks"] button[aria-label="Move down"]') as HTMLButtonElement).disabled).toBe(true);
    expect(q(".meals-archived")).toBeNull();
    expect(events.map((e) => e.event)).toEqual(["meals_settings_opened"]);
  });

  it("uses the generic plate for an added meal and the meal's own icon for a default", async () => {
    await mount(withExtras(1));
    expect(q('[data-testid="meals-row-breakfast"] .meal-icon')?.getAttribute("data-slot")).toBe("breakfast");
    expect(q(`[data-testid="meals-row-${uuid(1)}"] .meal-icon`)?.getAttribute("data-slot")).toBe("extra");
    expect(q(`[data-testid="meals-row-${uuid(1)}"] .meals-pill`)?.textContent).toBe("Remove meal");
  });

  it("Move down and Move up reorder and persist, and report meals_reordered (no names)", async () => {
    await mount();
    await click(q('[data-testid="meals-row-breakfast"] button[aria-label="Move down"]'));
    expect(rowNames()).toEqual(["Lunch", "Breakfast", "Dinner", "Snacks"]);
    expect(visibleMeals(getMealConfig()).map((m) => m.id)).toEqual(["lunch", "breakfast", "dinner", "snacks"]);
    await click(q('[data-testid="meals-row-breakfast"] button[aria-label="Move up"]'));
    expect(rowNames()).toEqual(["Breakfast", "Lunch", "Dinner", "Snacks"]);
    const reorders = events.filter((e) => e.event === "meals_reordered");
    expect(reorders).toHaveLength(2);
    expect(JSON.stringify(reorders)).not.toMatch(/Breakfast|breakfast/);
  });

  it("Hide meal acts at once (no confirm), shows the Undo toast, and Undo puts the meal back where it was", async () => {
    await mount();
    await click(button("Hide meal, Lunch"));
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(rowNames()).toEqual(["Breakfast", "Dinner", "Snacks"]);
    expect(q(".meals-archived")?.textContent).toContain("Hidden and removed meals");
    expect(q(".meals-archived")?.textContent).toContain("Hidden");
    expect(body().textContent).toContain("Meal hidden");
    const removed = events.find((e) => e.event === "meal_removed");
    expect(removed?.properties.meal_count).toBe(3);

    await click(button("Undo"));
    expect(rowNames()).toEqual(["Breakfast", "Lunch", "Dinner", "Snacks"]);
    expect(q(".meals-archived")).toBeNull();
  });

  it("Remove meal on an added meal says Meal removed, tags it Removed, and Undo restores it in place", async () => {
    await mount(withExtras(2));
    await click(button(/^Remove meal, Meal 5$/));
    expect(body().textContent).toContain("Meal removed");
    expect(rowNames()).toEqual(["Breakfast", "Lunch", "Dinner", "Snacks", "Meal 6"]);
    expect(q(".meals-archived")?.textContent).toContain("Removed");
    await click(button("Undo"));
    expect(rowNames()).toEqual(["Breakfast", "Lunch", "Dinner", "Snacks", "Meal 5", "Meal 6"]);
  });

  it("Restore brings an archived meal back; a restored default returns to its old spot", async () => {
    let c = archiveMeal(defaultMealConfig(), "lunch", T(1));
    expect(c.ok).toBe(true);
    await mount((c as { config: MealConfig }).config);
    await click(button("Restore, Lunch"));
    expect(rowNames()).toEqual(["Breakfast", "Lunch", "Dinner", "Snacks"]);
    expect(q(".meals-archived")).toBeNull();
  });

  it("the last visible meal cannot be hidden and the helper says so", async () => {
    let c = defaultMealConfig();
    for (const id of ["lunch", "dinner", "snacks"]) {
      const r = archiveMeal(c, id, T(1));
      if (r.ok) c = r.config;
    }
    await mount(c);
    expect(rowNames()).toEqual(["Breakfast"]);
    expect((button("Hide meal, Breakfast") as HTMLButtonElement).disabled).toBe(true);
    expect(q('[data-testid="meals-last-visible"]')?.textContent).toBe("At least one meal has to stay visible.");
    expect(host.querySelectorAll(".meals-archived .meals-tag")).toHaveLength(3);
  });

  it("at 10 meals Add meal is disabled with its helper and Restore is paused", async () => {
    let c = withExtras(6);
    const r = archiveMeal(c, "snacks", T(30));
    // 10 visible: 4 defaults + 6 extras, then archive one default and add another extra back up to 10.
    if (r.ok) c = r.config;
    const more = addMeal(c, T(31), uuid(7));
    if (more.ok) c = more.config;
    const more2 = addMeal(c, T(32), uuid(8));
    if (more2.ok) c = more2.config;
    expect(visibleMeals(c)).toHaveLength(10);
    await mount(c);
    expect((button("Add meal") as HTMLButtonElement).disabled).toBe(true);
    expect(q('[data-testid="meals-limit"]')?.textContent).toBe("You can have up to 10 meals.");
    expect((button("Restore, Snacks") as HTMLButtonElement).disabled).toBe(true);
    expect(q('[data-testid="meals-restore-paused"]')?.textContent).toBe("Restore is paused at 10 meals.");
  });

  it("Add meal opens a name sheet with the suggested name fully selected; Save adds it and reports meal_added", async () => {
    await mount();
    await click(button("Add meal"));
    const input = body().querySelector<HTMLInputElement>(".meals-input")!;
    expect(input.value).toBe("Meal 5");
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(6);
    expect(body().querySelector(".meals-sheet-title")?.textContent).toBe("New meal");
    expect(q('[data-testid="meals-draft-row"]')).toBeTruthy();
    // Nothing is saved until Save.
    expect(visibleMeals(getMealConfig())).toHaveLength(4);
    await type(input, "Pre-workout");
    await click(button("Save"));
    expect(rowNames()).toContain("Pre-workout");
    expect(visibleMeals(getMealConfig())).toHaveLength(5);
    const added = events.find((e) => e.event === "meal_added");
    expect(added?.properties.meal_count).toBe(5);
    expect(JSON.stringify(added)).not.toContain("Pre-workout");
  });

  it("Cancel on a new meal drops it with no prompt", async () => {
    await mount();
    await click(button("Add meal"));
    await click(button("Cancel"));
    expect(visibleMeals(getMealConfig())).toHaveLength(4);
    expect(events.some((e) => e.event === "meal_added")).toBe(false);
  });

  it("Rename opens the name selected, shows the three errors and disables Save, then saves", async () => {
    await mount();
    await click(button("Rename Lunch"));
    const input = body().querySelector<HTMLInputElement>(".meals-input")!;
    expect(input.value).toBe("Lunch");
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(5);
    expect(body().querySelector(".meals-counter")?.textContent).toBe("5/24");

    await type(input, "  ");
    expect(body().textContent).toContain("Give this meal a name.");
    expect((button("Save") as HTMLButtonElement).disabled).toBe(true);

    await type(input, "Pre-workout shake before training");
    expect(body().textContent).toContain("Keep the name under 24 characters.");
    expect(body().querySelector(".meals-counter")?.textContent).toBe("33/24");
    expect((button("Save") as HTMLButtonElement).disabled).toBe(true);

    await type(input, "dinner");
    expect(body().textContent).toContain("You already have a meal with this name.");
    expect((button("Save") as HTMLButtonElement).disabled).toBe(true);

    await type(input, "Midday");
    expect(body().textContent).not.toContain("You already have a meal");
    await click(button("Save"));
    expect(mealName(getMealConfig(), "lunch")).toBe("Midday");
    const renamed = events.find((e) => e.event === "meal_renamed");
    expect(renamed?.properties).toMatchObject({ is_default: true });
    expect(JSON.stringify(renamed)).not.toContain("Midday");
  });
});

describe("Meals manager: reorder with an extra meal (phase G sim report)", () => {
  it("Move up on a fifth (extra) meal puts it before Snacks and keeps it there", async () => {
    await mount(withExtras(1));
    const extraId = visibleMeals(getMealConfig())[4].id;
    expect(rowNames()).toEqual(["Breakfast", "Lunch", "Dinner", "Snacks", "Meal 5"]);
    await click(q(`[data-testid="meals-row-${extraId}"] button[aria-label="Move up"]`));
    expect(rowNames()).toEqual(["Breakfast", "Lunch", "Dinner", "Meal 5", "Snacks"]);
    expect(visibleMeals(getMealConfig()).map((m) => mealName(getMealConfig(), m.id))).toEqual(["Breakfast", "Lunch", "Dinner", "Meal 5", "Snacks"]);
  });

  it("Move up and Move down are keyboard and screen-reader controls: a pointer tap on the grip never lands on them", async () => {
    // Touch users drag the grip. The buttons are pointer-events: none until focused, so a coordinate tap
    // cannot hit them; assistive technology activates them directly. A sim tap on them is a no-op by design.
    const { readFileSync } = await import("node:fs");
    const css = readFileSync("src/styles/meals-manager.css", "utf8");
    const rule = css.slice(css.indexOf(".meals-move {"), css.indexOf("}", css.indexOf(".meals-move {")));
    expect(rule).toContain("pointer-events: none");
    expect(rule).toContain("opacity: 0");
  });
});
