/* Feedback 150 · logging and Today UI.
 * 4 calories with grams · 5 meal and time control · 6 land on the diary · 8 no "Changes saved." toast ·
 * 9 no dot under the days · 10 gutters · 11 leaving a search / a custom food. */
import { act, createElement, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FoodRow } from "../src/components/v7/FoodRow";
import { AmountCard, type UnitGroup } from "../src/components/v7/AmountCard";
import { WhenControl } from "../src/components/v7/WhenControl";
import { WeekStrip } from "../src/components/DateNav";
import { DiaryScreen } from "../src/components/DiaryScreen";
import { CustomFoodScreen, customDraftHasTypedFields } from "../src/components/CustomFoodScreen";
import { PortionScreen } from "../src/components/PortionScreen";
import { QuickLogScreen } from "../src/components/QuickLogScreen";
import { SearchScreen } from "../src/components/SearchScreen";
import { Toast } from "../src/components/Toast";
import { UndoRow } from "../src/components/StickyActions";
import { clockLabel, dayName, whenLabel, whenTimestamp, type LogWhen } from "../src/lib/logWhen";
import { addDays, todayKey } from "../src/lib/dates";
import { AppStateProvider, initialAppState, reducer, useAppState } from "../src/state/AppStateContext";
import { loadState, type CustomFood, type DiaryEntry } from "../src/lib/storage";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
beforeEach(() => window.localStorage.clear());
afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.host.remove();
    mounted = undefined;
  }
  document.body.innerHTML = "";
});

const entry = (over: Partial<DiaryEntry> = {}): DiaryEntry => ({
  id: "e1", date: todayKey(), foodId: "usda-173904", grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 1000, ...over,
});

describe("4 · calories with grams", () => {
  const micros = [{ short: "Mn", pct: 39, tone: "mineral" as const }];

  it("a Log food row shows kcal over grams in a right column, and no serving text", () => {
    const host = mount(createElement(FoodRow, { name: "Rolled oats", micros, amount: { grams: 250, kcal: 130.4 } }));
    expect(host.querySelector(".v7-food-kcal")?.textContent).toBe("130 kcal");
    expect(host.querySelector(".v7-food-grams")?.textContent).toBe("250 g");
    expect(host.querySelector(".v7-serving")).toBeNull();
  });

  it("a row with unknown calories keeps the grams and shows a dash", () => {
    const host = mount(createElement(FoodRow, { name: "Mystery", micros, amount: { grams: 80, kcal: null } }));
    expect(host.querySelector(".v7-food-kcal")?.textContent).toBe("—");
    expect(host.querySelector(".v7-food-grams")?.textContent).toBe("80 g");
  });

  const groups: UnitGroup[] = [{ label: "Weight", options: [{ id: "g", label: "g", grams: "1 g", name: "grams" }] }];
  const card = (props: Partial<Parameters<typeof AmountCard>[0]>) =>
    createElement(AmountCard, { value: "250", unitId: "g", groups, onUnitChange: () => {}, perLabel: "Per 250 g", ...props });

  it("the amount card shows the live grams · kcal line, dimmed with dashes when the amount is not valid", () => {
    let host = mount(card({ summary: { grams: "250", kcal: "130" } }));
    // The visible text is "250 g · 130 kcal"; a screen-reader-only comma separates the two for VoiceOver.
    expect(host.querySelector('[data-testid="portion-amount-summary"]')?.textContent?.replace(", ", "")).toBe("250 g · 130 kcal");
    expect(host.querySelector(".v7-amount-sum.is-empty")).toBeNull();
    act(() => mounted!.root.unmount());
    mounted!.host.remove();
    host = mount(card({ value: "", summary: { grams: null, kcal: null } }));
    expect(host.querySelector('[data-testid="portion-amount-summary"]')?.textContent?.replace(", ", "")).toBe("— g · — kcal");
    expect(host.querySelector(".v7-amount-sum.is-empty")).not.toBeNull();
  });

  it("the amount error is a sibling after the card, in the scroll content, never inside it", () => {
    const host = mount(card({ value: "", summary: { grams: null, kcal: null }, error: "Enter an amount greater than 0." }));
    const err = host.querySelector(".v7-error");
    expect(err?.textContent).toBe("Enter an amount greater than 0.");
    expect(err?.getAttribute("role")).toBe("alert");
    expect(err?.closest(".v7-card")).toBeNull();
    expect(host.querySelector(".v7-card")?.nextElementSibling).toBe(err);
  });

  it("the portion stylesheet keeps scrolled-to content clear of the floating Log Foods bar", () => {
    const css = readFileSync(resolve(process.cwd(), "src/styles/v7/portion-v7.css"), "utf8");
    expect(css).toMatch(/\.mike-add-sheet-scroll\.scroll-viewport\s*{\s*scroll-padding-bottom:\s*calc\(96px/);
  });
});

describe("5 · the When control", () => {
  const base: LogWhen = { meal: "breakfast", date: todayKey(), time: "" };

  function Harness({ initial = base, dateLocked = false, onChangeSpy }: { initial?: LogWhen; dateLocked?: boolean; onChangeSpy?: (n: Partial<LogWhen>) => void }) {
    const [value, setValue] = useState(initial);
    return createElement(WhenControl, {
      value, dateLocked,
      onChange: (next: Partial<LogWhen>) => { onChangeSpy?.(next); setValue((v) => ({ ...v, ...next })); },
    });
  }

  it("shows the meal and the day and time as two pills", () => {
    const host = mount(createElement(Harness, { initial: { meal: "lunch", date: todayKey(), time: "13:05" } }));
    expect(host.querySelector('[data-testid="ql-context-pill"]')?.textContent).toContain("Lunch");
    expect(host.querySelector('[data-testid="ql-time"]')?.textContent).toBe("Today, 1:05 PM");
  });

  it("opens one sheet with the meal, day and time, and changes the meal and time", () => {
    const spy = vi.fn();
    const host = mount(createElement(Harness, { onChangeSpy: spy }));
    click(host.querySelector('[data-testid="ql-time"]'));
    const sheet = document.querySelector('[data-testid="when-sheet"]')!;
    expect(sheet.querySelector("h2")?.textContent).toBe("Meal and time");
    expect([...sheet.querySelectorAll('[role="radio"]')].map((r) => r.textContent)).toEqual(["Breakfast", "Lunch", "Dinner", "Snacks"]);
    click(sheet.querySelector('[role="radio"][data-meal="dinner"]'));
    expect(spy).toHaveBeenCalledWith({ meal: "dinner" });
    expect(host.querySelector('[data-testid="ql-context-pill"]')?.textContent).toContain("Dinner");
    const input = sheet.querySelector<HTMLInputElement>('[data-testid="when-time-input"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, "18:45");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.querySelector('[data-testid="ql-time"]')?.textContent).toBe("Today, 6:45 PM");
    click(sheet.querySelector('[data-testid="when-now"]'));
    expect(spy).toHaveBeenLastCalledWith({ time: "" });
  });

  it("steps the day back, never into the future, and hides the day for a logged entry", () => {
    const host = mount(createElement(Harness));
    click(host.querySelector('[data-testid="ql-time"]'));
    const sheet = document.querySelector('[data-testid="when-sheet"]')!;
    expect(sheet.querySelector<HTMLButtonElement>('[aria-label="Next day"]')!.disabled).toBe(true);
    click(sheet.querySelector('[aria-label="Previous day"]'));
    expect(host.querySelector('[data-testid="ql-time"]')?.textContent).toMatch(/^Yesterday, /);
    act(() => mounted!.root.unmount());
    mounted!.host.remove();
    const locked = mount(createElement(Harness, { dateLocked: true }));
    click(locked.querySelector('[data-testid="ql-time"]'));
    expect(document.querySelector('[data-testid="when-sheet"] [aria-label="Day"]')).toBeNull();
  });

  it("stamps a new log with the chosen time on the chosen day, or the clock when the time is untouched", () => {
    const day = addDays(todayKey(), -1);
    const at = new Date(whenTimestamp(day, "07:30", Date.now()));
    expect(at.getHours()).toBe(7);
    expect(at.getMinutes()).toBe(30);
    expect(`${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`).toBe(day);
    const now = new Date(2026, 11, 11, 9, 41, 25).getTime();
    const stamped = new Date(whenTimestamp("2026-12-11", "", now));
    expect(stamped.getHours()).toBe(9);
    expect(stamped.getMinutes()).toBe(41);
    expect(clockLabel("", now)).toBe("9:41 AM");
    expect(whenLabel(todayKey(), "", now)).toBe(`Today, 9:41 AM`);
    expect(dayName(addDays(todayKey(), -1))).toBe("Yesterday");
  });

  it("the Log food batch carries the time (setQuickLogTime) and opens at 'now'", () => {
    const opened = reducer(initialAppState(), { type: "openQuickLog" });
    expect(opened.quickLog.time).toBe("");
    const set = reducer(opened, { type: "setQuickLogTime", time: "08:12" });
    expect(set.quickLog.time).toBe("08:12");
    expect(reducer(set, { type: "openQuickLog" }).quickLog.time).toBe("");
  });
});

describe("6 · landing on the diary", () => {
  it("a new single log lands on Today with a landing for its row", () => {
    const state = initialAppState();
    const next = reducer(state, { type: "saveEntry", entry: entry({ id: "n1" }) });
    expect(next.view).toBe("diary");
    expect(next.logLanding).toEqual({ id: "landing-n1", entryIds: ["n1"], date: entry().date });
  });

  it("a batch from a log screen (land) returns to Today on its day and lands on the first new row", () => {
    const yesterday = addDays(todayKey(), -1);
    const state = { ...initialAppState(), view: "trends" as const };
    const next = reducer(state, { type: "saveEntries", land: true, entries: [entry({ id: "a", date: yesterday }), entry({ id: "b", date: yesterday, addedAt: 1001 })] });
    expect(next.view).toBe("diary");
    expect(next.selectedDate).toBe(yesterday);
    expect(next.logLanding?.entryIds).toEqual(["a", "b"]);
    expect(next.logLanding?.date).toBe(yesterday);
  });

  it("a batch from chat or voice (no land flag) does not move the person", () => {
    const state = { ...initialAppState(), view: "mike" as const };
    const next = reducer(state, { type: "saveEntries", entries: [entry({ id: "c" })] });
    expect(next.view).toBe("mike");
    expect(next.logLanding).toBeNull();
  });

  it("the landing is consumed once, and only by its own id", () => {
    const landed = reducer(initialAppState(), { type: "saveEntry", entry: entry({ id: "d" }) });
    expect(reducer(landed, { type: "consumeLogLanding", id: "other" }).logLanding).not.toBeNull();
    expect(reducer(landed, { type: "consumeLogLanding", id: "landing-d" }).logLanding).toBeNull();
  });
});

describe("8 · no Changes saved. toast", () => {
  it("editing a logged amount shows no toast", () => {
    const base = initialAppState();
    const first = reducer(base, { type: "saveEntry", entry: entry({ id: "t1" }) });
    const edited = reducer(first, { type: "saveEntry", entry: entry({ id: "t1", grams: 55 }) });
    expect(edited.toast).toBeNull();
    expect(JSON.stringify(edited)).not.toContain("Changes saved");
  });

  it("no source string says Changes saved.", () => {
    const src = readFileSync(resolve(process.cwd(), "src/state/AppStateContext.tsx"), "utf8");
    expect(src).not.toMatch(/message:\s*"Changes saved\."/);
  });
});

describe("9 · no dot under the days", () => {
  it("the week strip draws no dot, and still says in each day's name whether food was logged", () => {
    window.localStorage.clear();
    function Strip() {
      const { dispatch } = useAppState();
      void dispatch;
      return createElement(WeekStrip);
    }
    const host = mount(createElement(AppStateProvider, null, createElement(Strip)));
    expect(host.querySelector(".mike-week-dot")).toBeNull();
    expect(host.querySelectorAll(".mike-week-day")).toHaveLength(7);
    expect(host.querySelector(".mike-week-day")?.getAttribute("aria-label")).toMatch(/food logged/);
  });
});

describe("10 · Create a food gutters", () => {
  it("the 20 pt gutter sits inside the panel that clips sideways, so a focus ring is never cut off", () => {
    const css = readFileSync(resolve(process.cwd(), "src/styles/v7/log-food.css"), "utf8");
    // The body has no side padding; the panel inside it (overflow-x: clip) carries the 20 pt gutter.
    expect(css).toMatch(/\.mike-add-sheet\[data-sheet-route\] \.mike-add-sheet-body\s*{\s*padding-left:\s*0;\s*padding-right:\s*0;/);
    expect(css).toMatch(/\.mike-add-sheet-body > \.tab-panel\s*{\s*padding-left:\s*20px;\s*padding-right:\s*20px;/);
    const app = readFileSync(resolve(process.cwd(), "src/styles/app.css"), "utf8");
    // A 2 pt outline with a 1 pt offset is 3 pt: well inside 20 pt.
    expect(app).toMatch(/\.field-input:focus-visible\s*{[^}]*outline:\s*2px[^}]*outline-offset:\s*1px/);
  });
});

describe("11 · leaving a search, and a custom food with typed fields", () => {
  it("confirms saving to My foods, then logs the chosen food with a diary landing and no toast", () => {
    function Harness() {
      const { state, dispatch } = useAppState();
      return <>
        <button onClick={() => dispatch({ type: "openCustom", draft: {
          name: "Homemade oat bar", servingGrams: "45", values: { energy: "180" },
        } })}>Create a food</button>
        {state.customOpen ? <CustomFoodScreen /> : state.portion ? <PortionScreen /> : state.search.open ? <SearchScreen /> : null}
        <output>{state.logLanding?.entryIds[0]}</output>
        <Toast />
      </>;
    }
    const host = mount(<AppStateProvider><Harness /></AppStateProvider>);
    const button = (label: string) => [...host.querySelectorAll("button")].find((item) => item.textContent === label);
    click(button("Create a food"));
    click(button("Save custom food"));
    expect(host.textContent).toContain("Saved to My foods");
    const [food] = loadState().state.customFoods;
    click(host.querySelector(`[data-result-row="${food.id}"]`));
    click(host.querySelector('[data-testid="portion-commit-lane"] button'));
    const [logged] = loadState().state.diary;
    expect(logged).toMatchObject({ foodId: food.id, name: food.name });
    expect(host.querySelector("output")?.textContent).toBe(logged.id);
    expect(host.querySelector('.toast')).toBeNull();
    expect(host.textContent).not.toMatch(/Logged to|Saved to My foods/);
  });

  it("carries Quick Log meal and time through Quick Add -> Save -> My foods -> Log with diary confirmation and no Logged-to toast", () => {
    function Harness() {
      const { state, dispatch } = useAppState();
      return <>
        <button data-testid="open-ql" onClick={() => dispatch({ type: "openQuickLog", meal: "dinner" })}>Open</button>
        <button data-testid="set-time" onClick={() => dispatch({ type: "setQuickLogTime", time: "19:15" })}>Time</button>
        <button data-testid="fill-custom" onClick={() => dispatch({ type: "setCustomDraft", draft: {
          name: "Evening shake", servingGrams: "250", values: { energy: "220" },
        } })}>Fill</button>
        {state.customOpen ? <CustomFoodScreen />
          : state.portion ? <PortionScreen />
          : state.search.open ? <SearchScreen />
          : state.quickLog.open ? <QuickLogScreen /> : null}
        <UndoRow />
        <Toast />
      </>;
    }
    const host = mount(<AppStateProvider><Harness /></AppStateProvider>);
    // Even if an earlier Search visited breakfast, opening Quick Log clears that stale meal.
    click(host.querySelector('[data-testid="open-ql"]'));
    click(host.querySelector('[data-testid="set-time"]'));
    click(host.querySelector('[data-testid="ql-tab-quick-add"]'));
    click(host.querySelector('[data-testid="fill-custom"]'));
    const saveBtn = [...host.querySelectorAll("button")].find((b) => b.textContent === "Save custom food");
    click(saveBtn);
    expect(host.textContent).toContain("Saved to My foods");
    const [food] = loadState().state.customFoods;
    click(host.querySelector(`[data-result-row="${food.id}"]`));
    expect(host.querySelector('[data-testid="portion-when"] [data-testid="ql-context-pill"]')?.textContent).toContain("Dinner");
    expect(host.querySelector('[data-testid="portion-when"] [data-testid="ql-time"]')?.textContent).toContain("7:15 PM");
    click(host.querySelector('[data-testid="portion-commit-lane"] button'));
    const [logged] = loadState().state.diary;
    expect(logged).toMatchObject({ foodId: food.id, meal: "dinner" });
    expect(new Date(logged.addedAt).getHours()).toBe(19);
    expect(new Date(logged.addedAt).getMinutes()).toBe(15);
    expect(host.querySelector('.toast')).toBeNull();
    expect(host.textContent).toContain("Added to Dinner");
    expect(host.textContent).not.toMatch(/Logged to|Saved to My foods/);
  });

  it("uses the same diary confirmation for a new quick macro food", () => {
    const food: CustomFood = {
      id: "quick-oat-bar", name: "Oat bar", servingGrams: 100, servingLabel: "1 serving",
      createdAt: 1, perServing: { energy: 180 }, quickMacro: true,
    };
    const logged = entry({ foodId: food.id, name: food.name });
    const next = reducer(initialAppState(), { type: "saveQuickMacroEntry", food, entry: logged, land: true });
    expect(next.customFoods).toContainEqual(food);
    expect(next.diary).toContainEqual(logged);
    expect(next.toast).toBeNull();
    expect(next.logLanding?.entryIds).toEqual([logged.id]);
    expect(next.logReward?.entryIds).toEqual([logged.id]);
  });

  it("no source offers Save for later or the Leave this search sheet in the search flow", () => {
    const search = readFileSync(resolve(process.cwd(), "src/components/SearchScreen.tsx"), "utf8");
    expect(search).not.toContain("Leave this search");
    expect(search).not.toContain("DirtyExitDialog");
    const dialog = readFileSync(resolve(process.cwd(), "src/components/FoodLogDraft.tsx"), "utf8");
    expect(dialog).not.toContain(">\n          Save for later");
    expect(dialog).not.toContain("foodlog-save-later");
  });

  it("a scanned barcode alone is not typing; any typed field is", () => {
    expect(customDraftHasTypedFields({ name: "", servingGrams: "", values: {} })).toBe(false);
    expect(customDraftHasTypedFields({ name: "  ", brand: " ", servingGrams: "", values: { energy: " " } })).toBe(false);
    expect(customDraftHasTypedFields({ name: "Sprouts mct", servingGrams: "", values: {} })).toBe(true);
    expect(customDraftHasTypedFields({ name: "", brand: "Sprouts", servingGrams: "", values: {} })).toBe(true);
    expect(customDraftHasTypedFields({ name: "", servingGrams: "15", values: {} })).toBe(true);
    expect(customDraftHasTypedFields({ name: "", servingGrams: "", values: { energy: "120" } })).toBe(true);
  });

  it("closing an empty Create a food just closes; with typed fields it asks Keep editing or Discard only", () => {
    function Harness() {
      const { state, dispatch } = useAppState();
      return createElement(
        "div",
        null,
        createElement("button", { "data-testid": "open", onClick: () => dispatch({ type: "openCustom" }) }, "open"),
        createElement("button", { "data-testid": "type", onClick: () => dispatch({ type: "setCustomDraft", draft: { name: "Sprouts mct", servingGrams: "15", values: {} } }) }, "type"),
        createElement("p", { "data-testid": "open-state" }, String(state.customOpen)),
        state.customOpen ? createElement(CustomFoodScreen) : null,
      );
    }
    const host = mount(createElement(AppStateProvider, null, createElement(Harness)));
    const close = () => host.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
    click(host.querySelector('[data-testid="open"]'));
    expect(host.querySelector('[data-testid="open-state"]')?.textContent).toBe("true");
    // Nothing typed: it just closes, with no dialog.
    click(close());
    expect(host.querySelector('[data-testid="open-state"]')?.textContent).toBe("false");
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    // Typed: it asks.
    click(host.querySelector('[data-testid="open"]'));
    click(host.querySelector('[data-testid="type"]'));
    click(close());
    const dialog = document.querySelector('[data-testid="custom-food-discard"]');
    expect(dialog?.querySelector("h2")?.textContent).toBe("Discard this food?");
    expect([...dialog!.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["Keep editing", "Discard"]);
    expect(dialog?.textContent).not.toContain("Save for later");
    expect(host.querySelector('[data-testid="open-state"]')?.textContent).toBe("true");
    click(dialog!.querySelector('[data-testid="foodlog-discard"]'));
    expect(host.querySelector('[data-testid="open-state"]')?.textContent).toBe("false");
  });

  it("does not leave a Last addition card at the bottom of Today after logging or dismissing", () => {
    function Harness() {
      const { dispatch } = useAppState();
      return createElement(
        "div",
        null,
        createElement("button", {
          "data-testid": "log-banana",
          onClick: () => dispatch({
            type: "saveEntry",
            entry: entry({ id: "e-today-1", date: todayKey(), meal: "breakfast", name: "Banana", addedAt: Date.now() }),
          }),
        }, "log"),
        createElement(DiaryScreen),
        createElement(UndoRow),
      );
    }
    const host = mount(createElement(AppStateProvider, null, createElement(Harness)));
    click(host.querySelector('[data-testid="log-banana"]'));
    expect(host.querySelector('[data-testid="undo-confirmation"]')?.textContent).toContain("Added to Breakfast");
    expect(host.querySelector('[data-testid="inline-last-addition"]')).toBeNull();
    expect(host.textContent).not.toContain("Last addition");

    click(host.querySelector('button[aria-label="Dismiss confirmation"]'));
    expect(host.querySelector('[data-testid="undo-confirmation"]')).toBeNull();
    expect(host.querySelector('[data-testid="inline-last-addition"]')).toBeNull();
    expect(host.textContent).not.toContain("Last addition");
    expect(host.textContent).not.toContain("Undo last add");
  });
});
