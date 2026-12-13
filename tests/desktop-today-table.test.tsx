import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopTodayTable } from "../src/components/desktop/DesktopTodayTable";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { Toast } from "../src/components/Toast";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { RemovalUndoBridge } from "../src/components/RemovalUndoBridge";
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
  await act(async () => root.render(<AppStateProvider><Probe /><DesktopTodayTable /><Toast /><UndoToastProvider><RemovalUndoBridge /></UndoToastProvider></AppStateProvider>));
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
    expect(document.querySelector('[data-testid="undo-toast"]')?.textContent).toContain("Entry deleted");
    expect(document.activeElement).toBe(rowOf("chicken")); // focus moves to the row after it

    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="undo-toast-action"]')!.click());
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
    expect(ids()).toEqual(before);
  });

  it("Backspace never deletes a row (DESIGN.md §5 lists only Delete)", async () => {
    await mount();
    const before = ids();
    await act(async () => rowOf("chicken").focus());
    await press(rowOf("chicken"), "Backspace");
    await press(rowOf("chicken"), "Backspace", { repeat: true });
    expect(ids()).toEqual(before);
    expect(observed!.state.toast?.undoEntry).toBeFalsy();
    await press(rowOf("chicken"), "Delete");
    expect(ids()).not.toContain("chicken");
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

  describe("the portion editor opened from a row", () => {
    /** Stands in for the shell: the editor takes the page, as PortionScreen does
     *  (heading, Close button), and the table comes back when it closes. */
    function Shell() {
      const { state, dispatch } = useAppState();
      observed = { state, dispatch } as ReturnType<typeof useAppState>;
      if (state.portion) {
        return (
          <div className="food-detail desktop-portion">
            <button type="button" className="food-detail-close" aria-label="Close" onClick={() => dispatch({ type: "closePortion" })}>x</button>
            <h1 className="heading" tabIndex={-1} data-testid="portion">Portion</h1>
          </div>
        );
      }
      return <DesktopTodayTable />;
    }
    const mountShell = async () => {
      host = document.createElement("div");
      document.body.appendChild(host);
      root = createRoot(host);
      await act(async () => root.render(<AppStateProvider><Shell /></AppStateProvider>));
    };
    const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 120)); });

    for (const how of ["Enter", "e", "double-click"] as const) {
      it(`${how} moves focus into the editor, Escape closes it and focus returns to the row`, async () => {
        await mountShell();
        await act(async () => rowOf("banana").focus());
        if (how === "double-click") {
          await act(async () => rowOf("banana").dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true })));
        } else {
          await press(rowOf("banana"), how);
        }
        expect(observed!.state.portion).toMatchObject({ entryId: "banana" });
        await settle();
        expect(document.activeElement).toBe(host.querySelector('[data-testid="portion"]'));
        // Escape from there closes the editor.
        await press(document.activeElement!, "Escape");
        expect(observed!.state.portion).toBeNull();
        expect(document.activeElement).toBe(rowOf("banana"));
      });
    }

    it("Escape from a plain text or number field closes the editor (through Close, so changes still ask), and an open dialog keeps its own Escape", async () => {
      await mountShell();
      await act(async () => rowOf("banana").focus());
      await press(rowOf("banana"), "e");
      await settle();
      const field = document.createElement("input");
      field.type = "number";
      field.setAttribute("aria-label", "Amount (g)");
      host.querySelector(".food-detail")!.appendChild(field);
      field.focus();
      // The editor's Close button is what Escape presses, so it decides discard-or-close.
      const close = host.querySelector<HTMLButtonElement>(".food-detail-close")!;
      let presses = 0;
      close.addEventListener("click", () => { presses += 1; });
      const dialog = document.createElement("dialog");
      dialog.setAttribute("open", "");
      host.appendChild(dialog);
      await press(field, "Escape");
      expect(presses).toBe(0);
      expect(observed!.state.portion).not.toBeNull();
      dialog.remove();
      await press(field, "Escape");
      expect(presses).toBe(1);
      expect(observed!.state.portion).toBeNull();
      expect(document.activeElement).toBe(rowOf("banana"));
    });

    it("Escape stays with a select, a textarea, and an open combobox or listbox", async () => {
      await mountShell();
      await act(async () => rowOf("banana").focus());
      await press(rowOf("banana"), "e");
      await settle();
      const detail = host.querySelector(".food-detail")!;
      const owners: HTMLElement[] = [
        document.createElement("select"),
        document.createElement("textarea"),
        document.createElement("button"),
        document.createElement("div"),
      ];
      owners[2].setAttribute("role", "combobox");
      owners[2].setAttribute("aria-expanded", "true");
      owners[3].setAttribute("role", "listbox");
      for (const el of owners) {
        el.tabIndex = 0;
        detail.appendChild(el);
        await press(el, "Escape");
        expect(observed!.state.portion).not.toBeNull();
      }
      await press(document.body, "Escape");
      expect(observed!.state.portion).toBeNull();
    });

    it("the Close button returns focus to the row too, and a later Escape elsewhere does nothing", async () => {
      await mountShell();
      await act(async () => rowOf("oats").focus());
      await press(rowOf("oats"), "Enter");
      await settle();
      await act(async () => host.querySelector<HTMLButtonElement>(".food-detail-close")!.click());
      expect(document.activeElement).toBe(rowOf("oats"));
      // The session ended with the table's return: no stray Escape handler is left behind.
      await act(async () => observed!.dispatch({ type: "openSearch", meal: "lunch" }));
      expect(observed!.state.portion).toBeNull();
      await press(document.body, "Escape");
      expect(observed!.state.portion).toBeNull();
    });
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

  it("opening a meal's More menu does not light up the first row as selected", async () => {
    await mount();
    const mealMore = host.querySelector<HTMLButtonElement>('[data-meal="lunch"] button[aria-label^="More options for"]');
    expect(mealMore).not.toBeNull();
    await act(async () => mealMore!.click());
    expect(host.querySelector('[role="menu"]')).not.toBeNull();
    expect(host.querySelector('.dtt-row[data-selected="true"]')).toBeNull();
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
    expect(host.querySelector(".dtt-note")?.textContent).toBe("≥ and ≤ mean some foods don't report that value. — means none do.");
    expect(host.querySelector("tfoot .is-totals")?.textContent).toMatch(/partial/);
  });

  it("past the goal, a partial Remaining says 'over by at least' and never puts ≤ beside a minus", async () => {
    localStorage.clear();
    seed(
      [
        entry("ghost", "usda-not-in-catalogue", "Unknown snack", 30, "snacks", 5),
        entry("feast", "custom-feast", "Feast", 100, "dinner", 6),
      ],
      [{ id: "custom-feast", name: "Feast", servingGrams: 100, servingLabel: "1 plate", perServing: { energy: 9000, protein: 5, carbohydrates: 20 }, createdAt: 1 }],
    );
    await mount();
    const [totals, , remaining] = [...host.querySelectorAll("tfoot tr.dtt-foot-row")];
    const kcalCell = remaining.querySelector("td.dtt-c-kcal")!;
    expect(kcalCell.classList.contains("is-over")).toBe(true);
    expect(kcalCell.textContent?.replace(/\s+/g, " ").trim()).toMatch(/^over by at least [\d,]+$/);
    expect(kcalCell.textContent).not.toMatch(/[≤−-]/);
    expect(remaining.querySelector("td.dtt-c-kcal .dtt-ge")).toBeNull();
    // The Totals cell still marks the partial sum with ≥, and an unknown value is a dash.
    expect(totals.querySelector("td.dtt-c-kcal")?.textContent).toContain("≥");
    expect(remaining.querySelector("td.dtt-c-macro:last-of-type, td.dtt-c-macro")?.textContent).not.toMatch(/≤.*over/);
    // An under-goal partial column keeps the at-most mark. Fat is unknown for the feast, so it stays partial but known.
    const cells = [...remaining.querySelectorAll("td.dtt-num")].map((td) => td.textContent?.replace(/\s+/g, " ").trim() ?? "");
    for (const text of cells) expect(text).not.toMatch(/≤\s*(over|−)/);
    expect(cells.some((text) => text.startsWith("≤"))).toBe(true);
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
