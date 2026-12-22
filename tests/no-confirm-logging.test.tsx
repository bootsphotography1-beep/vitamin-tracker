import { beforeEach, describe, expect, it } from "vitest";
import { act, createElement, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { AppStateProvider, useAppState, type AppState } from "../src/state/AppStateContext";
import { PortionScreen } from "../src/components/PortionScreen";
import { UndoSavedMeal } from "../src/components/UndoSavedMeal";
import { readFileSync } from "node:fs";
import { defaultState, STORAGE_KEY } from "../src/lib/storage";
import { todayKey } from "../src/lib/dates";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* Mike never confirms a delete or a discard: X goes back, Delete entry deletes, Undo undoes. */

const ENTRY = { id: "e1", date: todayKey(), foodId: "usda-173904", grams: 80, name: "Oats", meal: "breakfast" as const, addedAt: 1 };

let latest: AppState | null = null;

function Harness({ entryId }: { entryId: string }) {
  const { state, dispatch } = useAppState();
  latest = state;
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    dispatch({ type: "openPortion", target: { foodId: ENTRY.foodId, meal: "breakfast", entryId } });
  }, [dispatch, entryId]);
  return state.portion ? createElement(PortionScreen, {}) : createElement("p", { "data-testid": "closed" }, "closed");
}

function mount() {
  window.localStorage.clear();
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...defaultState(), diary: [ENTRY] }));
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(createElement(AppStateProvider, null, createElement(Harness, { entryId: ENTRY.id }))));
  return { container, unmount: () => { act(() => root.unmount()); container.remove(); } };
}

const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); });

describe("logging asks no questions", () => {
  beforeEach(() => { latest = null; });

  it("X on an edited entry closes at once, with no dialog, and leaves the entry as it was", () => {
    const app = mount();
    try {
      const close = app.container.querySelector('button[aria-label="Close"]');
      expect(close).toBeTruthy();
      click(close!);
      expect(document.querySelector('dialog, [role="alertdialog"]')).toBeNull();
      expect(app.container.querySelector('[data-testid="closed"]')).toBeTruthy();
      expect(latest!.diary.map((e) => e.grams)).toEqual([80]);
    } finally {
      app.unmount();
    }
  });

  it("Delete entry deletes immediately, with no dialog", () => {
    const app = mount();
    try {
      const remove = app.container.querySelector('[data-testid="portion-remove-entry"]');
      expect(remove).toBeTruthy();
      click(remove!);
      expect(document.querySelector('dialog, [role="alertdialog"]')).toBeNull();
      expect(latest!.diary).toHaveLength(0);
      expect(latest!.portion).toBeNull();
    } finally {
      app.unmount();
    }
  });

  it("Edit entry (Figma v9.1 I) is calm: a title, one 'Logged to' line, one bar with the meal, time and typed amount, no pills or capsules", () => {
    const app = mount();
    try {
      expect(app.container.querySelector('[data-testid="portion-title"]')?.textContent).toBe("Edit entry");
      expect(app.container.querySelector('[data-testid="portion-logged-line"]')?.textContent).toMatch(/^Logged to Breakfast · /);
      expect(app.container.querySelector('[data-testid="portion-rows"] [data-testid="ql-context-pill"]')?.textContent).toBe("Breakfast");
      // The amount is typed between − and +, beside its unit.
      expect(app.container.querySelector('[data-testid="portion-amount-input"]')).not.toBeNull();
      expect(app.container.querySelector('[data-testid="portion-unit-select"]')).not.toBeNull();
      expect(app.container.querySelector(".ins-micro-row")).toBeTruthy();
      const full = app.container.querySelector('[data-testid="portion-full-nutrition-toggle"]')!;
      expect(full.getAttribute("aria-expanded")).toBe("true");
      expect(app.container.querySelector(".ins-full-body")?.textContent).toContain("Total fat");
      click(full);
      expect(full.getAttribute("aria-expanded")).toBe("false");
      expect(app.container.querySelector('[data-testid="portion-summary-caption"]')?.textContent).toMatch(/^For 80\sg$/);
      expect(app.container.querySelector('[data-testid="ql-micros"]')).toBeNull();
      expect(app.container.querySelector(".v7-when-pill")).toBeNull();
      expect(app.container.querySelector('[data-testid="portion-delete-note"]')?.textContent).toBe("Deletes right away. Undo shows on Today for a few seconds.");
      expect(app.container.querySelector('[data-testid="portion-commit-lane"] button')?.textContent?.trim()).toBe("Save");
      expect(app.container.querySelector('[data-testid="verification-chip"], .mike-vchip, .mike-vstatus')).toBeNull();
    } finally {
      app.unmount();
    }
  });

  it("Undo acts at once, with no dialog", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let undone = 0;
    act(() => root.render(createElement(UndoSavedMeal, {
      meal: "Breakfast", entries: [{ name: "Oats", grams: 80 }], onUndo: () => { undone += 1; },
      label: "Undo meal", className: "x", testId: "undo",
    })));
    click(container.querySelector('[data-testid="undo"]')!);
    expect(undone).toBe(1);
    expect(container.querySelector("dialog")).toBeNull();
    act(() => root.unmount());
    container.remove();
  });

  it("no Unfinished food log card renders, even when an old draft is on disk", () => {
    window.localStorage.clear();
    const legacy = { step: "search", query: "oats", tab: "all", food: null, amount: "", mode: "grams", servingLabel: "", servingGrams: 0, meal: "lunch", date: todayKey(), quickLog: false, updatedAt: 1 };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...defaultState(), foodLogDraft: legacy, foodLogDrafts: [legacy] }));
    // The resume card, its dialog and the draft machinery are gone from the source.
    expect(() => readFileSync("src/components/FoodLogDraft.tsx", "utf8")).toThrow();
    expect(readFileSync("src/components/DiaryScreen.tsx", "utf8")).not.toMatch(/FoodLogResumeCard|Unfinished food log/);
  });
});
