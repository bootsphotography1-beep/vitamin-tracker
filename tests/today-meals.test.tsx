import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiaryScreen } from "../src/components/DiaryScreen";
import { DesktopTodayTable } from "../src/components/desktop/DesktopTodayTable";
import { DayCompletion } from "../src/components/DayCompletion";
import { CopyMealSheet } from "../src/components/CopyMealSheet";
import { DiaryMealDrag, DiaryMoveActions } from "../src/components/DiaryMealDrag";
import { NUTRIENT_MAP } from "../src/data/nutrients";
import { AddFoodSheet } from "../src/components/AddFoodSheet";
import { QuickAddProvider } from "../src/components/QuickAddContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { MEAL_CONFIG_KEY, resetMealConfigForTests } from "../src/lib/diaryMeals";
import { readDisclosureState } from "../src/lib/disclosureState";
import { todayKey } from "../src/lib/dates";

/* Every Today surface follows the person's own meals (src/lib/diaryMeals.ts): visible meals in their order, archived meals
 * that still have food today (tagged, not a log target), and an "Other meal" group for ids this device does not know. */

const EXTRA_A = "11111111-1111-4111-8111-111111111111";
const EXTRA_B = "22222222-2222-4222-8222-222222222222";
const EXTRA_REMOVED = "33333333-3333-4333-8333-333333333333";
const EXTRA_EMPTY_REMOVED = "55555555-5555-4555-8555-555555555555";
const UNKNOWN = "44444444-4444-4444-8444-444444444444";
/* Meal names are capped at 24 characters by the model, so the longest real name is 24 characters. */
const T = "2026-01-01T00:00:00.000Z";

type Rec = { id: string; name: string | null; order: number; archivedAt: string | null };
const rec = (id: string, name: string | null, order: number, archived = false): Rec & { updatedAt: string } =>
  ({ id, name, order, archivedAt: archived ? T : null, updatedAt: T });

function setConfig(meals: ReturnType<typeof rec>[]) {
  localStorage.setItem(MEAL_CONFIG_KEY, JSON.stringify({ v: 1, meals }));
  resetMealConfigForTests();
}

function entry(id: string, meal: string, foodId = "usda-173944", name = "Banana", addedAt = 1) {
  return { id, date: todayKey(), foodId, name, grams: 118, meal, addedAt };
}

function seed(entries: ReturnType<typeof entry>[]) {
  localStorage.setItem("bloom:v1", JSON.stringify({
    version: 1,
    diary: entries,
    customFoods: [],
    preferences: { diet: "none", exclusions: [] },
    demo: false,
    savedPortions: [],
    firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
  }));
}

/** A person with 6 visible meals, a hidden default with food, a removed meal with food, an empty removed meal and an
 *  entry in a meal this device does not know. */
function seedPersonalMeals() {
  setConfig([
    rec("breakfast", null, 0),
    rec("lunch", null, 1),
    rec("dinner", null, 2),
    rec(EXTRA_A, "Meal 5", 3),
    rec(EXTRA_B, "Afternoon protein shake", 4),
    rec("snacks", null, 5, true),
    rec(EXTRA_REMOVED, "Pre-workout", 6, true),
    rec(EXTRA_EMPTY_REMOVED, "Old meal", 7, true),
  ]);
  seed([
    entry("b1", "breakfast"),
    entry("x1", EXTRA_B),
    entry("s1", "snacks"),
    entry("r1", EXTRA_REMOVED),
    entry("u1", UNKNOWN),
  ]);
}

let host: HTMLDivElement;
let root: Root;

async function mount(ui: React.ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<AppStateProvider>{ui}</AppStateProvider>));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  resetMealConfigForTests();
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  resetMealConfigForTests();
});

const sections = () => [...host.querySelectorAll<HTMLElement>("section[data-diary-meal]")];
const sectionIds = () => sections().map((s) => s.dataset.diaryMeal);
const section = (id: string) => host.querySelector<HTMLElement>(`section[data-diary-meal="${id}"]`)!;
const titleOf = (id: string) => section(id).querySelector(".mike-meal-title")?.textContent;

describe("Today (phone) follows the person's meals", () => {
  it.each(["C1", "C2", "C3"])("keeps a renamed meal through quick add %s and search", async variant => {
    seedPersonalMeals();
    function Sheet() {
      return <AddFoodSheet open={useAppState().state.search.open} />;
    }
    history.replaceState(null, "", "/?quickAdd=" + variant);
    try {
      await mount(<QuickAddProvider><DiaryScreen /><Sheet /></QuickAddProvider>);
      const card = section(EXTRA_B);
      act(() => card.querySelector<HTMLButtonElement>(".mike-meal-add")!.click());
      const panel = host.querySelector(".qa-panel")!;
      expect(panel.querySelector(".qa-content")?.getAttribute("data-variant")).toBe(variant);
      expect(panel.querySelector("select")).toBeNull();
      expect(panel.querySelectorAll(".qa-head button")).toHaveLength(1);
      expect(panel.querySelectorAll(".qa-recent")).toHaveLength(variant === "C3" ? 1 : 0);
      act(() => panel.querySelector<HTMLButtonElement>(".qa-search")!.click());
      expect(host.querySelector(".ins-meal-trigger")?.textContent).toContain("Afternoon protein shake");
      expect(host.querySelector(".mike-add-sheet")).toBe(panel);
    } finally {
      history.replaceState(null, "", "/");
    }
  });

  it("shows the four defaults, unchanged, for a person with no meals config", async () => {
    seed([entry("b1", "breakfast")]);
    await mount(<DiaryScreen />);
    expect(sectionIds()).toEqual(["breakfast", "lunch", "dinner", "snacks"]);
    expect(sections().map((s) => s.querySelector(".mike-meal-title")?.textContent)).toEqual(["Breakfast", "Lunch", "Dinner", "Snacks"]);
    expect(sections().every((s) => s.querySelector(".mike-meal-add"))).toBe(true);
    expect(host.querySelector(".mike-meal-tag")).toBeNull();
    expect(section("breakfast").querySelector(".meal-icon")?.getAttribute("data-slot")).toBe("breakfast");
    expect(section("snacks").querySelector(".meal-icon")?.getAttribute("data-slot")).toBe("snacks");
  });

  it("shows 6 visible meals in the person's order, each added meal with the generic plate icon", async () => {
    seedPersonalMeals();
    await mount(<DiaryScreen />);
    // Visible meals in order (even the empty ones), then archived meals that have food, then "Other meal".
    expect(sectionIds()).toEqual(["breakfast", "lunch", "dinner", EXTRA_A, EXTRA_B, "snacks", EXTRA_REMOVED, "other"]);
    expect(titleOf(EXTRA_A)).toBe("Meal 5");
    expect(titleOf(EXTRA_B)).toBe("Afternoon protein shake");
    expect(section(EXTRA_A).querySelector(".meal-icon")?.getAttribute("data-slot")).toBe("extra");
    expect(section(EXTRA_B).querySelector(".meal-icon")?.getAttribute("data-slot")).toBe("extra");
    // The tile carries the generic plate glyph (a ring and a centre), not a default meal's glyph.
    expect(section(EXTRA_A).querySelector(".meal-icon svg")).not.toBeNull();
    // A long name stays one line (ellipsis is CSS); the full name is still in the DOM and in the add button label.
    expect(section(EXTRA_B).querySelector(".mike-meal-add")?.getAttribute("aria-label")).toBe("Add food to Afternoon protein shake");
    // An empty visible meal still has its add button.
    expect(section(EXTRA_A).querySelector(".mike-meal-add")).not.toBeNull();
  });

  it("shows a hidden default with food today with the Hidden tag, expandable, and no add button", async () => {
    seedPersonalMeals();
    await mount(<DiaryScreen />);
    const snacks = section("snacks");
    expect(snacks.querySelector(".mike-meal-tag")?.textContent).toBe("Hidden");
    expect(snacks.querySelector(".mike-meal-add")).toBeNull();
    const lead = snacks.querySelector<HTMLButtonElement>(".mike-meal-lead")!;
    expect(lead.getAttribute("aria-expanded")).toBe("true");
    expect(snacks.querySelector(".mike-food-row, [data-entry-id]")).not.toBeNull();
    // Its more menu has no way to add food to it.
    await act(async () => snacks.querySelector<HTMLButtonElement>(".mike-meal-more")!.click());
    expect(document.body.querySelector('[data-testid="meal-menu-custom-snacks"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="meal-menu-copy-snacks"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="meal-menu-clear-snacks"]')).not.toBeNull();
  });

  it("shows a removed added meal with food as Removed, and leaves out an empty removed meal", async () => {
    seedPersonalMeals();
    await mount(<DiaryScreen />);
    const removed = section(EXTRA_REMOVED);
    expect(removed.querySelector(".mike-meal-tag")?.textContent).toBe("Removed");
    expect(removed.querySelector(".mike-meal-add")).toBeNull();
    expect(removed.querySelector(".meal-icon")?.getAttribute("data-slot")).toBe("extra");
    expect(sectionIds()).not.toContain(EXTRA_EMPTY_REMOVED);
    expect(host.textContent).not.toContain("Old meal");
  });

  it('puts an entry with an unknown meal id in an "Other meal" group at the end: no add button, no tag, never dropped', async () => {
    seedPersonalMeals();
    await mount(<DiaryScreen />);
    expect(sectionIds().at(-1)).toBe("other");
    const other = section("other");
    expect(titleOf("other")).toBe("Other meal");
    expect(other.querySelector(".mike-meal-add")).toBeNull();
    expect(other.querySelector(".mike-meal-tag")).toBeNull();
    expect(other.querySelector("[data-entry-id]")).not.toBeNull();
  });

  it('collapses and expands with the stable key "diary-meal:<id>", for an added meal too', async () => {
    seedPersonalMeals();
    await mount(<DiaryScreen />);
    const lead = () => section(EXTRA_B).querySelector<HTMLButtonElement>(".mike-meal-lead")!;
    expect(lead().getAttribute("aria-expanded")).toBe("true");
    await act(async () => lead().click());
    expect(readDisclosureState(`diary-meal:${EXTRA_B}`, false)).toBe(true);
    expect(localStorage.getItem(`mike:ui:section:diary-meal:${EXTRA_B}`)).toBe("true");
    expect(lead().getAttribute("aria-expanded")).toBe("false");
    // The hidden default keeps its own default key.
    await act(async () => section("snacks").querySelector<HTMLButtonElement>(".mike-meal-lead")!.click());
    expect(localStorage.getItem("mike:ui:section:diary-meal:snacks")).toBe("true");
  });

  it("renames follow through: the section shows the person's name", async () => {
    setConfig([rec("breakfast", "Morning", 0), rec("lunch", null, 1), rec("dinner", null, 2), rec("snacks", null, 3)]);
    seed([]);
    await mount(<DiaryScreen />);
    expect(titleOf("breakfast")).toBe("Morning");
  });
});

describe("desktop Today table follows the same groups", () => {
  it("lists visible meals, tagged archived meals with food, then Other meal, with no add for archived", async () => {
    seedPersonalMeals();
    await mount(<DesktopTodayTable />);
    const bodies = [...host.querySelectorAll<HTMLElement>("tbody[data-meal]")];
    expect(bodies.map((b) => b.dataset.meal)).toEqual(["breakfast", "lunch", "dinner", EXTRA_A, EXTRA_B, "snacks", EXTRA_REMOVED, "other"]);
    const body = (id: string) => bodies.find((b) => b.dataset.meal === id)!;
    expect(body("snacks").querySelector(".dtt-meal-tag")?.textContent).toBe("Hidden");
    expect(body(EXTRA_REMOVED).querySelector(".dtt-meal-tag")?.textContent).toBe("Removed");
    expect(body("snacks").querySelector("[data-add-meal]")).toBeNull();
    expect(body(EXTRA_REMOVED).querySelector("[data-add-meal]")).toBeNull();
    expect(body("other").querySelector("[data-add-meal]")).toBeNull();
    expect(body("other").querySelector(".dtt-meal-tag")).toBeNull();
    expect(body(EXTRA_A).querySelector("[data-add-meal]")).not.toBeNull();
    expect(body(EXTRA_B).querySelector(".dtt-meal-title")?.textContent).toBe("Afternoon protein shake");
    expect(body(EXTRA_A).querySelector(".meal-icon")?.getAttribute("data-slot")).toBe("extra");
    expect(host.textContent).not.toContain("Old meal");
  });

  it('folds with the stable key "desktop-diary-meal:<id>"', async () => {
    seedPersonalMeals();
    await mount(<DesktopTodayTable />);
    const fold = host.querySelector<HTMLButtonElement>(`tbody[data-meal="${EXTRA_B}"] .dtt-fold`)!;
    await act(async () => fold.click());
    expect(localStorage.getItem(`mike:ui:section:desktop-diary-meal:${EXTRA_B}`)).toBe("true");
    expect(host.querySelector(`tbody[data-meal="${EXTRA_B}"]`)?.classList.contains("is-folded")).toBe(true);
  });

  it("keeps the four defaults for a person with no config", async () => {
    seed([entry("b1", "breakfast")]);
    await mount(<DesktopTodayTable />);
    expect([...host.querySelectorAll<HTMLElement>("tbody[data-meal]")].map((b) => b.dataset.meal)).toEqual(["breakfast", "lunch", "dinner", "snacks"]);
  });
});

describe("drag targets and Move to choices", () => {
  it("lets an entry in an archived meal move OUT to a visible meal, with all visible meals offered", async () => {
    seedPersonalMeals();
    await mount(
      <DiaryMealDrag date={todayKey()} enabled entries={[entry("s1", "snacks") as never]}>
        <DiaryMoveActions entry={entry("s1", "snacks") as never} id="row" />
      </DiaryMealDrag>,
    );
    const labels = [...host.querySelectorAll(".diary-move-actions button")].map((b) => b.textContent);
    expect(labels).toEqual(["Move to Breakfast", "Move to Lunch", "Move to Dinner", "Move to Meal 5", "Move to Afternoon protein shake"]);
    expect(labels.join()).not.toMatch(/Hidden|Pre-workout|Snacks|Other/);
  });

  it("marks archived and Other sections as not drop targets", async () => {
    seedPersonalMeals();
    await mount(<DiaryScreen />);
    expect(section("snacks").getAttribute("data-log-target")).toBe("false");
    expect(section(EXTRA_REMOVED).getAttribute("data-log-target")).toBe("false");
    expect(section("other").getAttribute("data-log-target")).toBe("false");
    expect(section(EXTRA_A).getAttribute("data-log-target")).toBeNull();
    expect(section("breakfast").getAttribute("data-log-target")).toBeNull();
  });
});

describe("copy meal sheet", () => {
  it("lists source meals in the person's order, an archived meal with food included, under their names", async () => {
    seedPersonalMeals();
    const yesterday = "2026-01-02";
    const past = (id: string, meal: string) => ({ ...entry(id, meal), date: yesterday });
    seed([past("p1", EXTRA_B), past("p2", "snacks"), past("p3", "breakfast"), past("p4", UNKNOWN)]);
    await mount(<CopyMealSheet open targetDate={todayKey()} targetMeal="lunch" onClose={() => {}} />);
    // "Same meal" shows lunch only; switch to all meals.
    await act(async () => document.body.querySelector<HTMLButtonElement>('[data-testid="copy-meal-filter-all"]')!.click());
    const heads = [...document.body.querySelectorAll(".mike-copy-meal-card-head strong")].map((n) => n.textContent);
    expect(heads).toEqual(["Breakfast", "Afternoon protein shake", "Snacks", "Other meal"]);
  });
});

describe("day completion with a hidden dinner", () => {
  const energy = { ...NUTRIENT_MAP.energy, sum: null, complete: false };
  const draw = (entries: ReturnType<typeof entry>[]) => (
    <AppStateProvider><DayCompletion entries={entries as never} energy={energy} /></AppStateProvider>
  );

  it("keeps the dinner rule for the default four", async () => {
    seed([]);
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => root.render(draw([entry("a", "snacks")])));
    expect(host.querySelector(".day-completion")).toBeNull();
    await act(async () => root.render(draw([entry("d", "dinner")])));
    expect(host.querySelector(".day-completion")).not.toBeNull();
  });

  it("falls back to the LAST visible meal when dinner is hidden", async () => {
    setConfig([rec("breakfast", null, 0), rec("lunch", null, 1), rec("dinner", null, 2, true), rec("snacks", null, 3)]);
    seed([]);
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    // Snacks is now the last visible meal: it closes the day; a hidden dinner no longer does.
    await act(async () => root.render(draw([entry("d", "dinner")])));
    expect(host.querySelector(".day-completion")).toBeNull();
    await act(async () => root.render(draw([entry("s", "snacks")])));
    expect(host.querySelector(".day-completion")).not.toBeNull();
  });

  it("uses an added meal placed last as the closing meal", async () => {
    setConfig([rec("breakfast", null, 0), rec("lunch", null, 1), rec("snacks", null, 2), rec("dinner", null, 3, true), rec(EXTRA_A, "Late meal", 4)]);
    seed([]);
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => root.render(draw([entry("s", "snacks")])));
    expect(host.querySelector(".day-completion")).toBeNull();
    await act(async () => root.render(draw([entry("l", EXTRA_A)])));
    expect(host.querySelector(".day-completion")).not.toBeNull();
  });
});
