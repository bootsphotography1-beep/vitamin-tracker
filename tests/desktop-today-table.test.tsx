import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopTodayTable } from "../src/components/desktop/DesktopTodayTable";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { Toast } from "../src/components/Toast";
import { todayKey } from "../src/lib/dates";

/* W-05: the desktop Today table. Real reducer, real storage (happy-dom), no
 * mocks of the table's own logic. */

let host: HTMLDivElement;
let root: Root;

function entry(id: string, foodId: string, name: string, grams: number, meal: string, addedAt: number) {
  return { id, date: todayKey(), foodId, name, grams, meal, addedAt };
}

function seed(extra: unknown[] = [], customFoods: unknown[] = []) {
  localStorage.setItem("bloom:v1", JSON.stringify({
    version: 1,
    diary: [
      entry("oats", "usda-173904", "Rolled oats, dry", 60, "breakfast", 1),
      entry("banana", "usda-173944", "Banana", 120, "breakfast", 2),
      entry("chicken", "usda-171477", "Chicken breast, roasted", 85, "lunch", 3),
      ...extra,
    ],
    customFoods,
    preferences: { diet: "none", exclusions: [] },
    demo: false,
    savedPortions: [],
    firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
  }));
}

let observed: ReturnType<typeof useAppState> | null = null;
function Probe() {
  observed = useAppState();
  return null;
}

async function mount() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<AppStateProvider><Probe /><DesktopTodayTable /><Toast /></AppStateProvider>));
}

const rows = () => [...host.querySelectorAll<HTMLElement>("tr.dtt-row")];
const rowOf = (id: string) => host.querySelector<HTMLElement>(`tr[data-entry-id="${id}"]`)!;
const ids = () => (JSON.parse(localStorage.getItem("bloom:v1") ?? "{}").diary as { id: string }[]).map((e) => e.id).sort();

async function press(target: Element, key: string, init: KeyboardEventInit = {}) {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  seed();
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  observed = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("DesktopTodayTable", () => {
  it("renders a grouped semantic table with a Totals / Goal / Remaining footer", async () => {
    await mount();
    const table = host.querySelector<HTMLTableElement>('[data-testid="today-meals"] table')!;
    expect(table).not.toBeNull();
    expect([...table.querySelectorAll("thead th")].map((th) => th.getAttribute("scope"))).toEqual(Array(7).fill("col"));
    expect([...table.querySelectorAll("tbody[data-meal]")].map((tbody) => (tbody as HTMLElement).dataset.meal))
      .toEqual(["breakfast", "lunch", "dinner", "snacks"]);
    for (const meal of ["Breakfast", "Lunch", "Dinner", "Snacks"]) {
      expect(host.querySelector(`[data-meal] button[aria-label="Add food to ${meal}"]`)).not.toBeNull();
    }
    expect([...table.querySelectorAll("tfoot th")].map((th) => th.textContent?.replace(/\s+/g, " ").trim().split(" ")[0]))
      .toEqual(["Totals", "Goal", "Remaining"]);
    // Meals state their share of the energy goal, and the empty meal is one compact slot.
    expect(host.querySelector('[data-meal="breakfast"] .dtt-meal-pct')?.textContent).toMatch(/^\d+% of goal$/);
    expect(host.querySelectorAll('[data-meal="dinner"] tr:not(.dtt-gap)')).toHaveLength(1);
    expect(host.querySelector('[data-meal="dinner"]')?.textContent).toContain("Nothing logged");
    // The title and region contracts other tickets rely on.
    expect(host.querySelector('[data-testid="today-screen"]')).not.toBeNull();
    expect(host.querySelector(".mike-today-title")?.textContent).toBe("Today");
    expect(host.querySelector('[data-testid="today-meals"]')?.getAttribute("tabindex")).toBe("-1");
  });

  it("uses a roving tabindex and moves between rows with the arrow keys", async () => {
    await mount();
    expect(rows().filter((row) => row.tabIndex === 0)).toHaveLength(1);
    expect(rowOf("oats").tabIndex).toBe(0);
    // Only the roving row exposes its buttons to Tab.
    expect([...rowOf("banana").querySelectorAll("button")].every((button) => button.tabIndex === -1)).toBe(true);
    expect([...rowOf("oats").querySelectorAll("button")].every((button) => button.tabIndex === 0)).toBe(true);

    await act(async () => rowOf("oats").focus());
    await press(rowOf("oats"), "ArrowDown");
    expect(document.activeElement).toBe(rowOf("banana"));
    expect(rowOf("banana").tabIndex).toBe(0);
    expect(rowOf("oats").tabIndex).toBe(-1);
    await press(rowOf("banana"), "ArrowDown");
    expect(document.activeElement).toBe(rowOf("chicken")); // crosses the meal boundary
    await press(rowOf("chicken"), "ArrowUp");
    expect(document.activeElement).toBe(rowOf("banana"));
    expect(rows().filter((row) => row.tabIndex === 0)).toHaveLength(1);
  });

  it("D copies once, Delete removes exactly that row, and Undo restores the same entry", async () => {
    await mount();
    const before = ids();
    await act(async () => rowOf("banana").focus());
    await press(rowOf("banana"), "d");
    const afterCopy = ids();
    expect(afterCopy).toHaveLength(before.length + 1);
    const copyId = afterCopy.find((id) => !before.includes(id))!;
    expect(document.activeElement).toBe(rowOf(copyId));

    await press(rowOf(copyId), "Delete");
    expect(ids()).toEqual(before);
    expect(rowOf("banana")).not.toBeNull();
    expect(host.querySelector('[data-testid="toast-entry-removal"]')).not.toBeNull();
    expect(document.activeElement).toBe(rowOf("chicken")); // focus moves to the row after it

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="toast-restore"]')!.click());
    expect(ids()).toEqual(afterCopy);
    expect(rowOf(copyId)).not.toBeNull();
  });

  it("a held key repeats keydown, and repeats never copy or delete a second food", async () => {
    await mount();
    const before = ids();
    await act(async () => rowOf("banana").focus());
    await press(rowOf("banana"), "d");
    await press(rowOf("banana"), "d", { repeat: true });
    await press(rowOf("banana"), "d", { repeat: true });
    expect(ids()).toHaveLength(before.length + 1);
    const copyId = ids().find((id) => !before.includes(id))!;
    await press(rowOf(copyId), "Delete");
    expect(ids()).toEqual(before);
    // The next row now holds focus; a repeated Delete from the same held key must not remove it.
    await press(rowOf("chicken"), "Delete", { repeat: true });
    await press(rowOf("chicken"), "Backspace", { repeat: true });
    expect(ids()).toEqual(before);
  });

  it("Ctrl+Z restores the last deleted entry from the keyboard", async () => {
    await mount();
    const before = ids();
    await act(async () => rowOf("chicken").focus());
    await press(rowOf("chicken"), "Delete");
    expect(ids()).not.toContain("chicken");
    await press(host.querySelector('[data-testid="today-meals"]')!, "z", { ctrlKey: true });
    expect(ids()).toEqual(before);
    expect(document.activeElement).toBe(rowOf("chicken"));
  });

  it("Enter and E open the portion editor for exactly that entry", async () => {
    await mount();
    await act(async () => rowOf("banana").focus());
    await press(rowOf("banana"), "Enter");
    expect(observed!.state.portion).toMatchObject({ foodId: "usda-173944", entryId: "banana", meal: "breakfast" });
    await act(async () => observed!.dispatch({ type: "closePortion" }));
    await press(rowOf("oats"), "e");
    expect(observed!.state.portion).toMatchObject({ entryId: "oats" });
  });

  it("the meal Add control opens search for that meal, and More actions menu works from the keyboard", async () => {
    await mount();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-meal="lunch"] button[aria-label="Add food to Lunch"]')!.click());
    expect(observed!.state.search.open).toBe(true);
    expect(observed!.state.search.meal).toBe("lunch");
    await act(async () => observed!.dispatch({ type: "closeSearch" }));

    const more = rowOf("banana").querySelector<HTMLButtonElement>('button[aria-label="More actions for Banana"]')!;
    expect(more.getAttribute("aria-haspopup")).toBe("menu");
    await act(async () => more.click());
    const menu = host.querySelector('[role="menu"]')!;
    expect([...menu.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toEqual(["Edit", "Copy", "Delete"]);
    await press(menu, "Escape");
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it("shows — for unknown values and marks partial sums honestly", async () => {
    localStorage.clear();
    seed(
      [
        entry("ghost", "usda-not-in-catalogue", "Unknown snack", 30, "snacks", 5),
        entry("bar", "custom-bar", "Mystery bar", 50, "lunch", 4),
      ],
      [{ id: "custom-bar", name: "Mystery bar", servingGrams: 50, servingLabel: "1 bar", perServing: { energy: 200, protein: 5, carbohydrates: 20 }, createdAt: 1 }],
    );
    await mount();
    const ghost = [...rowOf("ghost").querySelectorAll("td")].map((td) => td.textContent?.trim());
    expect(ghost.filter((text) => text === "—").length).toBeGreaterThanOrEqual(4);
    expect([...rowOf("bar").querySelectorAll("td.dtt-c-macro")].map((td) => td.textContent)).toEqual(["5", "20", "—"]);
    // Totals read "at least", Remaining "at most", and a shared note explains it.
    expect(host.querySelector("tfoot .is-totals")?.textContent).toContain("≥");
    expect(host.querySelector("tfoot")?.textContent).toContain("≤");
    expect(host.querySelector(".dtt-note")?.textContent).toMatch(/partial/i);
    expect(host.querySelector("tfoot .is-totals")?.textContent).toMatch(/partial/);
  });

  it("folding a meal removes its rows from the roving order", async () => {
    await mount();
    const fold = host.querySelector<HTMLButtonElement>('[data-meal="breakfast"] button.dtt-fold')!;
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    await act(async () => fold.click());
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(rowOf("oats").hidden).toBe(true);
    expect(rows().filter((row) => !row.hidden && row.tabIndex === 0)).toHaveLength(1);
    expect(rowOf("chicken").tabIndex).toBe(0);
  });
});
