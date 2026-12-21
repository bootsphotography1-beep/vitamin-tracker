import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nudgeAmount } from "../src/lib/portionStep";
import { AmountCard, type UnitGroup } from "../src/components/v7/AmountCard";
import { WhenControl } from "../src/components/v7/WhenControl";
import { AppStateProvider } from "../src/state/AppStateContext";
import { todayKey } from "../src/lib/dates";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement;
function mount(node: React.ReactElement) {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root!.render(node));
}
const click = (el: Element | null) => act(() => { el!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const byLabel = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ""; localStorage.clear(); });

const GRAMS = "__grams__";
const groups: UnitGroup[] = [
  { label: "Serving", options: [{ id: "Serving (234 g)", label: "Serving (234 g)", grams: "" }] },
  { label: "Weight", options: [{ id: GRAMS, label: "g", grams: "1 g", name: "grams" }] },
];

describe("nudgeAmount", () => {
  it.each([
    ["240", GRAMS, 1, "250"], ["240", GRAMS, -1, "230"],
    ["185", GRAMS, 1, "190"], ["185", GRAMS, -1, "180"],
    ["10", GRAMS, -1, "9"], ["9", GRAMS, 1, "10"], ["1", GRAMS, -1, null],
    ["", GRAMS, 1, "1"], ["", GRAMS, -1, null], ["abc", GRAMS, 1, "1"],
    ["3000", GRAMS, 1, null], ["8.3", "__unit:oz__", 1, "8.5"], ["8.3", "__unit:oz__", -1, "8"],
    ["1", "__unit:cup__", 1, "1.25"], ["1", "Serving (234 g)", -1, "0.5"], ["0.5", "Serving (234 g)", -1, null],
  ] as const)("%s %s %i gives %s", (raw, unit, direction, expected) => {
    expect(nudgeAmount(raw, unit, direction, 3000)).toBe(expected);
  });
});

describe("the food details bar", () => {
  function Amount({ start = "240", unit = GRAMS }: { start?: string; unit?: string }) {
    const [value, setValue] = useState(start);
    return createElement(AmountCard, { layout: "dock", value, onValueChange: setValue, unitId: unit, groups, onUnitChange: vi.fn(), perLabel: "", maxAmount: 3000, unitTestId: "unit" });
  }

  it("keeps the amount typed, with − and + moving it in round steps and stopping at the ends", () => {
    mount(createElement(Amount));
    const input = host.querySelector<HTMLInputElement>('[data-testid="portion-amount-input"]')!;
    expect(input.readOnly).toBe(false);
    expect(input.inputMode).toBe("decimal");
    click(byLabel("Increase amount"));
    expect(input.value).toBe("250");
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "1");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.value).toBe("1");
    expect(byLabel("Decrease amount").disabled).toBe(true);
  });

  it("names a serving briefly in the bar and in full in the menu", () => {
    mount(createElement(Amount, { start: "1", unit: "Serving (234 g)" }));
    expect(host.querySelector('[data-testid="unit"]')?.textContent).toBe("Serving");
    expect(host.querySelector('[role="menuitemradio"]')?.textContent).toContain("Serving (234 g)");
  });

  it("greys the page with a scrim that closes the menu", () => {
    mount(createElement(Amount));
    const unit = host.querySelector('[data-testid="unit"]')!;
    const scrim = host.querySelector(".ins-dock-scrim")!;
    expect(scrim.getAttribute("data-open")).toBe("false");
    click(unit);
    expect(scrim.getAttribute("data-open")).toBe("true");
    click(scrim);
    expect(unit.getAttribute("aria-expanded")).toBe("false");
  });

  it("opens the meals from the meal and the sheet from the time", () => {
    const onChange = vi.fn();
    mount(createElement(AppStateProvider, null, createElement(WhenControl, { variant: "dock", value: { meal: "lunch", date: todayKey(), time: "" }, onChange })));
    const meal = host.querySelector('[data-testid="ql-context-pill"]')!;
    const menu = host.querySelector('[role="listbox"]')!;
    click(meal);
    expect(menu.getAttribute("data-open")).toBe("true");
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(menu.getAttribute("data-open")).toBe("false");
    click(meal);
    click(menu.querySelector('[data-meal="dinner"]'));
    expect(onChange).toHaveBeenCalledWith({ meal: "dinner" });
    expect(menu.getAttribute("data-open")).toBe("false");
    expect(document.querySelector('[data-testid="when-sheet"]')).toBeNull();
    click(host.querySelector('[data-testid="ql-time"]'));
    expect(document.querySelector('[data-testid="when-sheet"]')).not.toBeNull();
  });
});
