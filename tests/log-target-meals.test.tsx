/* Everything that chooses where a log goes follows the person's own visible meals, in their order. */
import { act, createElement, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WhenControl } from "../src/components/v7/WhenControl";
import { SearchScreen } from "../src/components/SearchScreen";
import { PortionScreen } from "../src/components/PortionScreen";
import { AppStateProvider, initialAppState, reducer, useAppState } from "../src/state/AppStateContext";
import { todayKey } from "../src/lib/dates";
import {
  addMeal,
  archiveMeal,
  defaultLogMeal,
  defaultMealConfig,
  getMealConfig,
  renameMeal,
  resetMealConfigForTests,
  saveMealConfig,
  visibleMeals,
  type MealConfig,
} from "../src/lib/diaryMeals";
import { addButtonMeal, deepLinkMeal, type LogWhen } from "../src/lib/logWhen";
import { setMikeClockForTests } from "../src/lib/mikeMealMoment";
import type { DiaryEntry } from "../src/lib/storage";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = "2026-12-12T10:00:00.000Z";
const at = (h: number, m = 0) => new Date(2026, 11, 7, h, m);

let mounted: { root: Root; host: HTMLElement } | undefined;
function mount(node: ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted = { root, host };
  return host;
}
function click(el: Element | null | undefined): void {
  expect(el).toBeTruthy();
  act(() => (el as HTMLElement).click());
}
beforeEach(() => {
  window.localStorage.clear();
  resetMealConfigForTests();
});
afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.host.remove();
    mounted = undefined;
  }
  document.body.innerHTML = "";
  setMikeClockForTests(() => new Date(2026, 11, 7, 17, 30));
  resetMealConfigForTests();
});

/** A config with `count` visible meals: the four defaults, "Meal 5"... and an optional long name for the sixth. */
function withMeals(count: number, longSixth = false): MealConfig {
  let config = defaultMealConfig();
  for (let i = 4; i < count; i += 1) {
    const added = addMeal(config, NOW, `00000000-0000-4000-8000-0000000000${String(i).padStart(2, "0")}`);
    if (!added.ok) throw new Error("add failed");
    config = added.config;
    if (longSixth && i === 5) {
      const renamed = renameMeal(config, added.id!, "Afternoon protein shake", NOW);
      if (!renamed.ok) throw new Error("rename failed");
      config = renamed.config;
    }
  }
  return config;
}

function Harness({ initial, dateLocked = false }: { initial: LogWhen; dateLocked?: boolean }) {
  const [value, setValue] = useState(initial);
  return createElement(WhenControl, { value, dateLocked, onChange: (next: Partial<LogWhen>) => setValue((v) => ({ ...v, ...next })) });
}
const base: LogWhen = { meal: "lunch", date: todayKey(), time: "" };
function openSheet(host: HTMLElement): Element {
  click(host.querySelector('[data-testid="ql-context-pill"]'));
  return document.querySelector('[data-testid="when-sheet"]')!;
}

describe("four defaults: nothing changes", () => {
  it("keeps the segmented control and a Log to Lunch header", () => {
    const host = mount(createElement(Harness, { initial: base }));
    const sheet = openSheet(host);
    expect(sheet.querySelector(".v7-when-seg")).toBeTruthy();
    expect(sheet.querySelector(".v7-when-list")).toBeNull();
    expect([...sheet.querySelectorAll('[role="radio"]')].map((r) => r.textContent)).toEqual(["Breakfast", "Lunch", "Dinner", "Snacks"]);

    function Search() {
      const { state } = useAppState();
      return state.search.open ? createElement(SearchScreen) : null;
    }
    document.body.innerHTML = "";
    const s = mount(createElement(AppStateProvider, null, createElement(OpenSearch, { meal: "lunch" }), createElement(Search)));
    click(s.querySelector('[data-testid="open"]'));
    expect(s.textContent).toContain("Log to Lunch");
  });

  it("a renamed meal stays segmented when it fits and shows the person's name", () => {
    const renamed = renameMeal(defaultMealConfig(), "snacks", "Treats", NOW);
    if (!renamed.ok) throw new Error("rename");
    saveMealConfig(renamed.config);
    const host = mount(createElement(Harness, { initial: { ...base, meal: "snacks" } }));
    expect(host.querySelector('[data-testid="ql-context-pill"]')?.textContent).toContain("Treats");
    const sheet = openSheet(host);
    expect(sheet.querySelector(".v7-when-seg")).toBeTruthy();
    expect([...sheet.querySelectorAll('[role="radio"]')].map((r) => r.textContent)).toEqual(["Breakfast", "Lunch", "Dinner", "Treats"]);
  });

  it("a long name switches to the list so nothing truncates inside a segment", () => {
    const renamed = renameMeal(defaultMealConfig(), "snacks", "Afternoon refuel", NOW);
    if (!renamed.ok) throw new Error("rename");
    saveMealConfig(renamed.config);
    const host = mount(createElement(Harness, { initial: base }));
    expect(openSheet(host).querySelector(".v7-when-list")).toBeTruthy();
  });
});

function OpenSearch({ meal }: { meal?: string }) {
  const { dispatch } = useAppState();
  return createElement("button", { "data-testid": "open", onClick: () => dispatch({ type: "openSearch", meal }) }, "open");
}

describe("six meals: the vertical radio list", () => {
  it("lists the person's meals in their order with names and the generic plate for added ones", () => {
    saveMealConfig(withMeals(6, true));
    const host = mount(createElement(Harness, { initial: { ...base, meal: "dinner" } }));
    const sheet = openSheet(host);
    expect(sheet.querySelector(".v7-when-seg")).toBeNull();
    const list = sheet.querySelector('[role="radiogroup"][aria-label="Meal"]')!;
    expect(list.classList.contains("v7-when-list")).toBe(true);
    const rows = [...list.querySelectorAll<HTMLElement>('[role="radio"]')];
    expect(rows.map((r) => r.querySelector(".v7-when-row-name")?.textContent)).toEqual([
      "Breakfast", "Lunch", "Dinner", "Snacks", "Meal 5", "Afternoon protein shake",
    ]);
    expect(rows.map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "false", "true", "false", "false", "false"]);
    expect(rows[0].querySelector(".meal-icon")?.getAttribute("data-slot")).toBe("breakfast");
    expect(rows[4].querySelector(".meal-icon")?.getAttribute("data-slot")).toBe("extra");
    // One line per row, 44 pt, long names cut with an ellipsis.
    const css = readFileSync(resolve(process.cwd(), "src/styles/meal-picker.css"), "utf8");
    expect(css).toMatch(/\.v7-when-row\s*{[^}]*height:\s*44px/);
    expect(css).toMatch(/\.v7-when-row-name\s*{[^}]*text-overflow:\s*ellipsis[^}]*white-space:\s*nowrap|\.v7-when-row-name\s*{[^}]*white-space:\s*nowrap[^}]*text-overflow:\s*ellipsis/);
  });

  it("picking a row moves the choice and arrow keys walk the list", () => {
    saveMealConfig(withMeals(6));
    const host = mount(createElement(Harness, { initial: base }));
    const sheet = openSheet(host);
    click(sheet.querySelector('[role="radio"][data-meal="00000000-0000-4000-8000-000000000004"]'));
    expect(host.querySelector('[data-testid="ql-context-pill"]')?.textContent).toContain("Meal 5");
    const checked = () => sheet.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')!;
    expect(checked().tabIndex).toBe(0);
    act(() => { checked().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    expect(checked().querySelector(".v7-when-row-name")?.textContent).toBe("Meal 6");
    act(() => { checked().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    expect(checked().querySelector(".v7-when-row-name")?.textContent).toBe("Breakfast");
  });
});

describe("ten meals", () => {
  it("scrolls the list inside the sheet while Done stays in the sheet", () => {
    saveMealConfig(withMeals(10));
    const host = mount(createElement(Harness, { initial: base }));
    const sheet = openSheet(host);
    const list = sheet.querySelector(".v7-when-list")!;
    expect(list.querySelectorAll('[role="radio"]')).toHaveLength(10);
    const css = readFileSync(resolve(process.cwd(), "src/styles/meal-picker.css"), "utf8");
    expect(css).toMatch(/\.v7-when-list\s*{[^}]*max-height:[^;]+;[^}]*overflow-y:\s*auto/);
    const done = [...sheet.querySelectorAll("button")].find((b) => b.textContent === "Done");
    expect(done).toBeTruthy();
    expect(list.contains(done!)).toBe(false);
    expect(done!.parentElement).toBe(list.parentElement);
  });
});

describe("a hidden meal is never a target", () => {
  it("is not offered, and the clock default falls back to the first visible meal", () => {
    const archived = archiveMeal(defaultMealConfig(), "breakfast", NOW);
    if (!archived.ok) throw new Error("archive");
    saveMealConfig(archived.config);
    expect(visibleMeals(getMealConfig()).map((m) => m.id)).toEqual(["lunch", "dinner", "snacks"]);
    setMikeClockForTests(() => at(8, 0));
    expect(defaultLogMeal()).toBe("lunch");
    setMikeClockForTests(() => at(12, 0));
    expect(defaultLogMeal()).toBe("lunch");
    const host = mount(createElement(Harness, { initial: { ...base, meal: "dinner" } }));
    const sheet = openSheet(host);
    expect([...sheet.querySelectorAll('[role="radio"]')].map((r) => r.textContent)).toEqual(["Lunch", "Dinner", "Snacks"]);
  });

  it("the Log sheet opens on the first visible meal by the hidden clock default", () => {
    const archived = archiveMeal(defaultMealConfig(), "breakfast", NOW);
    if (!archived.ok) throw new Error("archive");
    saveMealConfig(archived.config);
    setMikeClockForTests(() => at(8, 0));
    const state = reducer(initialAppState(), { type: "openQuickLog" });
    expect(state.quickLog.meal).toBe("lunch");
    // An explicit meal that was hidden meanwhile resolves too.
    expect(reducer(initialAppState(), { type: "openQuickLog", meal: "breakfast" }).quickLog.meal).toBe("lunch");
  });

  it("the clock picks by mealMoment windows when every default is visible", () => {
    const cases: Array<[number, number, string]> = [[4, 0, "breakfast"], [10, 29, "breakfast"], [10, 30, "lunch"], [14, 29, "lunch"], [14, 30, "snacks"], [16, 59, "snacks"], [17, 0, "dinner"], [20, 29, "dinner"], [20, 30, "snacks"], [3, 59, "snacks"]];
    for (const [h, m, meal] of cases) {
      setMikeClockForTests(() => at(h, m));
      expect(defaultLogMeal()).toBe(meal);
      expect(reducer(initialAppState(), { type: "openQuickLog" }).quickLog.meal).toBe(meal);
    }
  });
});

describe("an entry in a removed meal", () => {
  it("shows one extra row with the Removed tag, selected, with a note; choosing another meal moves the entry", () => {
    const added = addMeal(withMeals(5), NOW, "11111111-1111-4111-8111-111111111111");
    if (!added.ok) throw new Error("add");
    const renamed = renameMeal(added.config, added.id!, "Pre-workout", NOW);
    if (!renamed.ok) throw new Error("rename");
    const removed = archiveMeal(renamed.config, added.id!, NOW);
    if (!removed.ok) throw new Error("archive");
    saveMealConfig(removed.config);
    const host = mount(createElement(Harness, { initial: { ...base, meal: added.id! } }));
    const sheet = openSheet(host);
    const rows = [...sheet.querySelectorAll<HTMLElement>('[role="radio"]')];
    expect(rows).toHaveLength(6);
    const extra = rows[rows.length - 1];
    expect(extra.dataset.extra).toBe("true");
    expect(extra.getAttribute("aria-checked")).toBe("true");
    expect(extra.textContent).toContain("Pre-workout");
    expect(extra.textContent).toContain("Removed");
    expect(rows.slice(0, -1).every((r) => r.getAttribute("aria-checked") === "false")).toBe(true);
    expect(sheet.querySelector('[data-testid="when-removed-note"]')?.textContent).toBe("Pre-workout is removed. Pick another meal to move this entry.");
    click(sheet.querySelector('[role="radio"][data-meal="lunch"]'));
    expect(host.querySelector('[data-testid="ql-context-pill"]')?.textContent).toContain("Lunch");
    expect(sheet.querySelector(".v7-when-row-extra")).toBeNull();
  });

  it("a hidden default carries Hidden", () => {
    const archived = archiveMeal(defaultMealConfig(), "snacks", NOW);
    if (!archived.ok) throw new Error("archive");
    saveMealConfig(archived.config);
    const host = mount(createElement(Harness, { initial: { ...base, meal: "snacks" } }));
    const sheet = openSheet(host);
    expect(sheet.querySelector(".v7-when-row-extra")?.textContent).toContain("Hidden");
  });
});

describe("the Meal dropdown on the amount screen", () => {
  const food = "usda-173904";
  function Portion({ entry, desktop = true }: { entry?: DiaryEntry; desktop?: boolean }) {
    return createElement(
      AppStateProvider,
      null,
      createElement(Boot, { entry, desktop }),
    );
  }
  function Boot({ entry, desktop }: { entry?: DiaryEntry; desktop: boolean }) {
    const { state, dispatch } = useAppState();
    return createElement(
      "div",
      null,
      createElement("button", { "data-testid": "seed", onClick: () => entry && dispatch({ type: "restoredEntry", entry }) }, "seed"),
      createElement("button", { "data-testid": "go", onClick: () => dispatch({ type: "openPortion", target: entry ? { foodId: food, entryId: entry.id } : { foodId: food, meal: "snacks" } }) }, "go"),
      state.portion ? createElement(PortionScreen, { desktop }) : null,
    );
  }

  it("lists the visible meals in order with the person's names (desktop)", () => {
    const config = withMeals(6);
    const archived = archiveMeal(config, "breakfast", NOW);
    if (!archived.ok) throw new Error("archive");
    saveMealConfig(archived.config);
    const host = mount(createElement(Portion, {}));
    click(host.querySelector('[data-testid="go"]'));
    const select = host.querySelector('[data-testid="portion-meal-select"]');
    expect(select).toBeTruthy();
    expect(select!.textContent).toContain("Snacks");
    click(select);
    const names = [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent?.trim());
    expect(names).toEqual(["Lunch", "Dinner", "Snacks", "Meal 5", "Meal 6"]);
  });

  it("an entry in a removed meal keeps it as one tagged option at the end", () => {
    const removed = archiveMeal(withMeals(5), "00000000-0000-4000-8000-000000000004", NOW);
    if (!removed.ok) throw new Error("archive");
    saveMealConfig(removed.config);
    const entry: DiaryEntry = { id: "e1", date: todayKey(), foodId: food, grams: 40, name: "Rolled oats, dry", meal: "00000000-0000-4000-8000-000000000004", addedAt: 1000 };
    const host = mount(createElement(Portion, { entry }));
    click(host.querySelector('[data-testid="seed"]'));
    click(host.querySelector('[data-testid="go"]'));
    const select = host.querySelector('[data-testid="portion-meal-select"]');
    expect(select?.textContent).toContain("Meal 5 (Removed)");
    click(select);
    const names = [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent?.trim());
    expect(names).toEqual(["Breakfast", "Lunch", "Dinner", "Snacks", "Meal 5 (Removed)"]);
  });
});

describe("where a plus or a deep link goes", () => {
  it("a deep link to a default id keeps working and one to a hidden or unknown meal falls back", () => {
    expect(deepLinkMeal(defaultMealConfig(), "lunch")).toBe("lunch");
    expect(deepLinkMeal(defaultMealConfig(), undefined)).toBeUndefined();
    const archived = archiveMeal(defaultMealConfig(), "lunch", NOW);
    if (!archived.ok) throw new Error("archive");
    expect(deepLinkMeal(archived.config, "lunch")).toBe("breakfast");
    expect(deepLinkMeal(archived.config, "nonsense")).toBe("breakfast");
    const extra = withMeals(5);
    expect(deepLinkMeal(extra, "00000000-0000-4000-8000-000000000004")).toBe("00000000-0000-4000-8000-000000000004");
  });

  it("the + button takes a visible data-meal, else the clock (first visible meal when that default is hidden)", () => {
    const extra = withMeals(5);
    expect(addButtonMeal(extra, "00000000-0000-4000-8000-000000000004", at(9))).toBe("00000000-0000-4000-8000-000000000004");
    expect(addButtonMeal(extra, undefined, at(9))).toBe("breakfast");
    expect(addButtonMeal(extra, undefined, at(12))).toBe("lunch");
    const archived = archiveMeal(extra, "breakfast", NOW);
    if (!archived.ok) throw new Error("archive");
    expect(addButtonMeal(archived.config, "breakfast", at(9))).toBe("lunch");
    expect(addButtonMeal(archived.config, undefined, at(9))).toBe("lunch");
  });
});

describe("search header", () => {
  it("names the person's meal, and a hidden one falls back to the first visible", () => {
    const renamed = renameMeal(defaultMealConfig(), "lunch", "Midday", NOW);
    if (!renamed.ok) throw new Error("rename");
    const archived = archiveMeal(renamed.config, "breakfast", NOW);
    if (!archived.ok) throw new Error("archive");
    saveMealConfig(archived.config);
    function Shell() {
      const { state } = useAppState();
      return state.search.open ? createElement(SearchScreen) : null;
    }
    const host = mount(createElement(AppStateProvider, null, createElement(OpenSearch, { meal: "breakfast" }), createElement(Shell)));
    click(host.querySelector('[data-testid="open"]'));
    expect(host.textContent).toContain("Log to Midday");
  });
});
