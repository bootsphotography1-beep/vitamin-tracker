/**
 * Log Supplement (phone): the sheet's search -> dose -> log flow, units that need a strength, manual entries,
 * editing and deleting a logged row, Quick Log's in-place log, and Today's Supplements group.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LogSupplementHost, manualNameFrom, parseDoseAmount } from "../src/components/supplements/LogSupplementSheet";
import { SupplementsSection } from "../src/components/supplements/SupplementsSection";
import { closeSupplementSheet, openSupplementSheet, resetSupplementSheet } from "../src/lib/supplements/sheetStore";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import type { DiaryEntry } from "../src/lib/storage";

type AppState = ReturnType<typeof useAppState>["state"];
type Dispatch = ReturnType<typeof useAppState>["dispatch"];

let host: HTMLDivElement;
let root: Root;
let latest: AppState;
let dispatchRef: Dispatch;

function Probe() {
  const { state, dispatch } = useAppState();
  latest = state;
  dispatchRef = dispatch;
  return null;
}

function TodaySupplements() {
  const { state } = useAppState();
  return <SupplementsSection entries={state.diary.filter((e) => e.foodId.startsWith("supp-"))} />;
}

function render() {
  act(() => {
    root.render(
      <AppStateProvider>
        <Probe />
        <TodaySupplements />
        <LogSupplementHost />
      </AppStateProvider>,
    );
  });
}

const q = <T extends Element = HTMLElement>(selector: string) => document.body.querySelector<T>(selector);
const byTestId = <T extends Element = HTMLElement>(id: string) => q<T>(`[data-testid="${id}"]`);

function click(el: Element | null) {
  expect(el).not.toBeNull();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function type(el: HTMLInputElement | null, value: string) {
  expect(el).not.toBeNull();
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(el, value);
    el!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function open(request: Parameters<typeof openSupplementSheet>[0]) {
  act(() => openSupplementSheet(request));
}

const supplements = () => latest.diary.filter((e) => e.foodId.startsWith("supp-"));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  resetSupplementSheet();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  render();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  resetSupplementSheet();
  vi.unstubAllGlobals();
});

describe("Log Supplement sheet", () => {
  it("finds a supplement as you type, prefills a sensible dose and logs it as its own row", () => {
    open({ source: "today" });
    expect(byTestId("log-supplement-sheet")).not.toBeNull();
    type(byTestId<HTMLInputElement>("supp-search-input"), "vit d");
    click(byTestId("supp-result-vitamin-d3"));

    expect(byTestId("supp-picked-name")?.textContent).toBe("Vitamin D3");
    const amount = byTestId<HTMLInputElement>("supp-amount-input")!;
    expect(amount.value).toBe("2000");
    expect(byTestId("supp-unit")?.textContent).toContain("IU");
    // 2000 IU = 50 mcg vitamin D, shown before logging.
    expect(byTestId("supp-adds")?.textContent).toContain("50 mcg");

    type(amount, "5,000");
    expect(byTestId("supp-adds")?.textContent).toContain("125 mcg");
    click(byTestId("supp-save"));

    const rows = supplements();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ foodId: "supp-vitamin-d3", name: "Vitamin D3", amount: 5000, unit: "IU", grams: 125, meal: "snacks" });
    // A new log from Today goes back to Today with the log motion, like a food.
    expect(latest.view).toBe("diary");
    expect(latest.pendingLogMotion?.entry.id).toBe(rows[0].id);
  });

  it("takes a dose typed with the name", () => {
    open({ source: "today" });
    type(byTestId<HTMLInputElement>("supp-search-input"), "magnesium glycinate 400mg");
    click(byTestId("supp-result-magnesium-glycinate"));
    expect(byTestId<HTMLInputElement>("supp-amount-input")!.value).toBe("400");
    click(byTestId("supp-save"));
    expect(supplements()[0]).toMatchObject({ amount: 400, unit: "mg", grams: 400 });
  });

  it("counts capsules with the strength of one, which opens under the dose", () => {
    open({ source: "today" });
    type(byTestId<HTMLInputElement>("supp-search-input"), "vitamin d3");
    click(byTestId("supp-result-vitamin-d3"));
    expect(byTestId("supp-strength-input")).toBeNull();

    click(byTestId("supp-unit"));
    click(byTestId("supp-unit-softgel"));
    const strength = byTestId<HTMLInputElement>("supp-strength-input")!;
    expect(strength.value).toBe("2000");
    expect(byTestId("supp-strength-unit")?.textContent).toContain("IU");

    type(byTestId<HTMLInputElement>("supp-amount-input"), "2");
    type(strength, "5000");
    click(byTestId("supp-save"));
    // 2 softgels x 5000 IU x 0.025 = 250 mcg.
    expect(supplements()[0]).toMatchObject({ amount: 2, unit: "softgel", grams: 250 });
  });

  it("keeps a typed strength across count units, while an untouched default follows the unit", () => {
    open({ source: "today" });
    type(byTestId<HTMLInputElement>("supp-search-input"), "vitamin d3");
    click(byTestId("supp-result-vitamin-d3"));
    click(byTestId("supp-unit"));
    click(byTestId("supp-unit-softgel"));
    expect(byTestId<HTMLInputElement>("supp-strength-input")!.value).toBe("2000");
    // Untouched: drops take the catalog's drop strength.
    click(byTestId("supp-unit"));
    click(byTestId("supp-unit-drop"));
    expect(byTestId<HTMLInputElement>("supp-strength-input")!.value).toBe("1000");
    // Typed: it stays with the bottle when the count unit changes.
    type(byTestId<HTMLInputElement>("supp-strength-input"), "5000");
    click(byTestId("supp-unit"));
    click(byTestId("supp-unit-capsule"));
    expect(byTestId<HTMLInputElement>("supp-strength-input")!.value).toBe("5000");
  });

  it("asks for the strength of 1 mL when it is unknown, or logs it without nutrients", () => {
    open({ source: "today" });
    type(byTestId<HTMLInputElement>("supp-search-input"), "magnesium glycinate");
    click(byTestId("supp-result-magnesium-glycinate"));
    click(byTestId("supp-unit"));
    click(byTestId("supp-unit-ml"));
    type(byTestId<HTMLInputElement>("supp-amount-input"), "5");

    expect(byTestId("supp-strength-input")).not.toBeNull();
    expect(byTestId<HTMLInputElement>("supp-strength-input")!.value).toBe("");
    expect(byTestId("supp-save")?.getAttribute("aria-disabled")).toBe("true");
    expect(byTestId("supp-adds")?.textContent).toContain("1 mL");

    // Save is refused until the label's amount is in.
    click(byTestId("supp-save"));
    expect(supplements()).toHaveLength(0);

    click(byTestId("supp-log-without"));
    expect(supplements()[0]).toMatchObject({ foodId: "supp-other", name: "Magnesium glycinate", amount: 5, unit: "ml" });
  });

  it("logs a supplement Mike does not know under its own name, counted toward a picked nutrient", () => {
    open({ source: "today" });
    type(byTestId<HTMLInputElement>("supp-search-input"), "Bone Builder Plus 600 mg");
    click(byTestId("supp-add-manual"));
    expect(byTestId<HTMLInputElement>("supp-name-input")!.value).toBe("Bone Builder Plus");
    expect(byTestId<HTMLInputElement>("supp-amount-input")!.value).toBe("600");

    click(byTestId("supp-nutrient"));
    click(byTestId("supp-nutrient-calcium"));
    click(byTestId("supp-save"));
    expect(supplements()[0]).toMatchObject({ foodId: "supp-n-calcium", name: "Bone Builder Plus", amount: 600, unit: "mg", grams: 600 });
  });

  it("ranks what this person logs most to the top as they type", () => {
    for (let i = 0; i < 3; i++) {
      open({ source: "today" });
      type(byTestId<HTMLInputElement>("supp-search-input"), "vitamin d3 5000 iu");
      click(byTestId("supp-result-vitamin-d3"));
      click(byTestId("supp-save"));
    }
    open({ source: "today" });
    type(byTestId<HTMLInputElement>("supp-search-input"), "vit");
    const first = q("[data-testid='supp-results'] [data-testid^='supp-result-']");
    expect(first?.getAttribute("data-testid")).toBe("supp-result-vitamin-d3");
    expect(first?.textContent).toContain("Your usual · 5,000 IU · logged 3×");
    // Picking it again reopens on the usual dose.
    click(first);
    expect(byTestId<HTMLInputElement>("supp-amount-input")!.value).toBe("5000");
  });

  it("edits a logged row in place and deletes it with the undo toast", () => {
    open({ source: "today" });
    type(byTestId<HTMLInputElement>("supp-search-input"), "vitamin d3");
    click(byTestId("supp-result-vitamin-d3"));
    click(byTestId("supp-save"));
    const [row] = supplements();

    open({ source: "today", entryId: row.id });
    expect(byTestId("supp-save")?.textContent).toBe("Save changes");
    type(byTestId<HTMLInputElement>("supp-amount-input"), "1000");
    click(byTestId("supp-save"));
    expect(supplements()).toHaveLength(1);
    expect(supplements()[0]).toMatchObject({ id: row.id, amount: 1000, unit: "IU", grams: 25, addedAt: row.addedAt });

    open({ source: "today", entryId: row.id });
    click(byTestId("supp-delete"));
    expect(supplements()).toHaveLength(0);
    expect(latest.toast?.removal?.detail).toBe("Vitamin D3 · 1,000 IU · Supplements");
  });

  it("logs from Quick Log without leaving it and hands back the row", () => {
    const onLogged = vi.fn();
    act(() => dispatchRef({ type: "navigate", view: "recommendations", immediate: true }));
    open({ source: "quick-log", query: "zinc 25 mg", pickKey: "zinc", onLogged });
    // Opened from a suggestion: straight to the dose, typed dose filled in.
    expect(byTestId("supp-picked-name")?.textContent).toBe("Zinc");
    expect(byTestId<HTMLInputElement>("supp-amount-input")!.value).toBe("25");
    click(byTestId("supp-save"));
    expect(supplements()[0]).toMatchObject({ foodId: "supp-zinc", amount: 25, unit: "mg" });
    expect(onLogged).toHaveBeenCalledTimes(1);
    expect(onLogged.mock.calls[0][0].id).toBe(supplements()[0].id);
    expect(latest.view).toBe("recommendations");
  });

  it("closes without logging", () => {
    open({ source: "today" });
    type(byTestId<HTMLInputElement>("supp-search-input"), "zinc");
    act(() => closeSupplementSheet());
    expect(supplements()).toHaveLength(0);
  });
});

describe("Today's Supplements group", () => {
  it("stays hidden until something is logged, then lists each row with its dose and what it adds", () => {
    expect(byTestId("today-supplements")).toBeNull();
    const entry: DiaryEntry = {
      id: "s1", date: latest.selectedDate, foodId: "supp-vitamin-d3", grams: 125, amount: 5000, unit: "IU",
      name: "Vitamin D3", meal: "snacks", addedAt: Date.now(),
    };
    act(() => dispatchRef({ type: "saveEntries", entries: [entry] }));
    const group = byTestId("today-supplements");
    expect(group).not.toBeNull();
    const row = byTestId("supplement-row-s1");
    expect(row?.textContent).toContain("5,000 IU");
    expect(row?.textContent).toContain("125 mcg vitamin d");
    click(row);
    expect(byTestId("supp-save")?.textContent).toBe("Save changes");
  });
});

describe("Clearing Snacks on the phone", () => {
  it("keeps supplement rows when asked, and clears everything as before otherwise", () => {
    const date = latest.selectedDate;
    const supp: DiaryEntry = { id: "s1", date, foodId: "supp-zinc", grams: 25, amount: 25, unit: "mg", name: "Zinc", meal: "snacks", addedAt: 1 };
    const food: DiaryEntry = { id: "f1", date, foodId: "usda-173944", grams: 120, name: "Banana", meal: "snacks", addedAt: 2 };
    act(() => dispatchRef({ type: "saveEntries", entries: [supp, food] }));
    act(() => dispatchRef({ type: "clearMealEntries", date, meal: "snacks", keepSupplements: true }));
    expect(latest.diary.map((e) => e.id)).toEqual(["s1"]);
    act(() => dispatchRef({ type: "saveEntries", entries: [food] }));
    act(() => dispatchRef({ type: "clearMealEntries", date, meal: "snacks" }));
    expect(latest.diary).toHaveLength(0);
  });
});

describe("dose text", () => {
  it("reads grouped thousands and decimal commas", () => {
    expect(parseDoseAmount("5000")).toBe(5000);
    expect(parseDoseAmount("5,000")).toBe(5000);
    expect(parseDoseAmount("2,5")).toBe(2.5);
    expect(parseDoseAmount("0.5")).toBe(0.5);
    expect(parseDoseAmount(".5")).toBe(0.5);
    expect(parseDoseAmount("0")).toBeNull();
    expect(parseDoseAmount("")).toBeNull();
    expect(parseDoseAmount("abc")).toBeNull();
    expect(parseDoseAmount("-2")).toBeNull();
  });

  it("names a manual entry without the dose typed after it", () => {
    expect(manualNameFrom("bone builder plus 600 mg")).toBe("Bone builder plus");
    expect(manualNameFrom("Super greens 2 scoops")).toBe("Super greens");
    expect(manualNameFrom("2 caps sleep blend")).toBe("Sleep blend");
    expect(manualNameFrom("ag1")).toBe("Ag1");
  });
});
