import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WeightLogSheet } from "../src/components/WeightLogSheet";
import { lbToKg } from "../src/components/nutrition-setup/units";
import {
  WEIGHT_BOUNDS_KG,
  WEIGHT_BOUNDS_LB,
  WEIGHT_LOG_STORAGE_KEY,
  loadManualWeightLog,
  localCalendarKey,
  saveManualWeightEntry,
  weighInReadingInRange,
} from "../src/lib/bodyMetrics";

/* Weight bounds are inclusive and identical everywhere: 35 to 990 lb, or
 * 15 to 450 kg, checked in the unit typed. The store refuses kg outside 15 to 450. */

const UNIT_KEY = "mike:unit-system:v1";
const LB_COPY = "Enter a weight between 35 and 990 lb.";
const KG_COPY = "Enter a weight between 15 and 450 kg.";
let mounted: { root: Root } | undefined;

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(node: ReactNode) {
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted = { root };
  return host;
}

const click = (el: Element | null) => {
  expect(el).not.toBeNull();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
};

const setValue = (el: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
});

afterEach(() => {
  act(() => {
    mounted?.root.unmount();
  });
  mounted = undefined;
  window.localStorage.clear();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("weight bounds constants", () => {
  it("are 35 to 990 lb and 15 to 450 kg", () => {
    expect(WEIGHT_BOUNDS_LB).toEqual({ min: 35, max: 990 });
    expect(WEIGHT_BOUNDS_KG).toEqual({ min: 15, max: 450 });
  });

  it("accept the inclusive ends and reject just outside them, in each unit", () => {
    expect(weighInReadingInRange(35, "imperial")).toBe(true);
    expect(weighInReadingInRange(34.9, "imperial")).toBe(false);
    expect(weighInReadingInRange(990, "imperial")).toBe(true);
    expect(weighInReadingInRange(990.1, "imperial")).toBe(false);
    expect(weighInReadingInRange(15, "metric")).toBe(true);
    expect(weighInReadingInRange(14.99, "metric")).toBe(false);
    expect(weighInReadingInRange(450, "metric")).toBe(true);
    expect(weighInReadingInRange(450.01, "metric")).toBe(false);
    expect(weighInReadingInRange(Number.NaN, "metric")).toBe(false);
  });
});

describe("saveManualWeightEntry kg bounds (inclusive 15 to 450)", () => {
  const date = localCalendarKey();

  it.each([
    [15, true],
    [14.99, false],
    [450, true],
    [450.01, false],
  ])("%s kg saved: %s", (kg, saved) => {
    const entry = saveManualWeightEntry(date, kg);
    expect(entry !== null).toBe(saved);
    expect(loadManualWeightLog().length).toBe(saved ? 1 : 0);
  });

  it("keeps 35 lb (about 15.88 kg) and 990 lb (about 449.06 kg) as stored kg", () => {
    expect(saveManualWeightEntry(date, lbToKg("35")!)).not.toBeNull();
    expect(saveManualWeightEntry(date, lbToKg("990")!)).not.toBeNull();
    const kgs = loadManualWeightLog().map((e) => e.kg).sort((a, b) => a - b);
    expect(kgs).toEqual([15.88, 449.06]);
  });

  it("drops stored entries outside 15 to 450 kg when the log is read", () => {
    window.localStorage.setItem(
      WEIGHT_LOG_STORAGE_KEY,
      JSON.stringify([
        { id: "a", date, kg: 15, recordedAt: `${date}T08:00:00.000Z` },
        { id: "b", date, kg: 14.99, recordedAt: `${date}T08:00:00.000Z` },
        { id: "c", date, kg: 450, recordedAt: `${date}T08:00:00.000Z` },
        { id: "d", date, kg: 450.01, recordedAt: `${date}T08:00:00.000Z` },
      ]),
    );
    expect(loadManualWeightLog().map((e) => e.id).sort()).toEqual(["a", "c"]);
  });
});

describe("WeightLogSheet bounds (imperial, inclusive 35 to 990 lb)", () => {
  const submit = (value: string) => {
    window.localStorage.setItem(UNIT_KEY, "imperial");
    const onSaved = vi.fn();
    mount(
      createElement(WeightLogSheet, {
        open: true,
        date: localCalendarKey(),
        series: [],
        onClose: () => undefined,
        onSaved,
      }),
    );
    setValue(document.body.querySelector<HTMLInputElement>("[data-testid='weight-log-input']")!, value);
    click(document.body.querySelector('[data-testid="weight-log-save"]'));
    return { onSaved, error: document.body.querySelector(".field-error")?.textContent ?? null };
  };

  it.each([
    ["34.9", false],
    ["35", true],
    ["990", true],
    ["990.1", false],
  ])("%s lb accepted: %s", (value, accepted) => {
    const { onSaved, error } = submit(value);
    if (accepted) {
      expect(error).toBeNull();
      expect(onSaved).toHaveBeenCalledTimes(1);
      expect(loadManualWeightLog().length).toBe(1);
    } else {
      expect(error).toBe(LB_COPY);
      expect(onSaved).not.toHaveBeenCalled();
      expect(loadManualWeightLog().length).toBe(0);
    }
  });
});

describe("WeightLogSheet bounds (metric, inclusive 15 to 450 kg)", () => {
  const submit = (value: string) => {
    window.localStorage.setItem(UNIT_KEY, "metric");
    const onSaved = vi.fn();
    mount(
      createElement(WeightLogSheet, {
        open: true,
        date: localCalendarKey(),
        series: [],
        onClose: () => undefined,
        onSaved,
      }),
    );
    setValue(document.body.querySelector<HTMLInputElement>("[data-testid='weight-log-input']")!, value);
    click(document.body.querySelector('[data-testid="weight-log-save"]'));
    return { onSaved, error: document.body.querySelector(".field-error")?.textContent ?? null };
  };

  it.each([
    ["14.99", false],
    ["15", true],
    ["450", true],
    ["450.01", false],
  ])("%s kg accepted: %s", (value, accepted) => {
    const { onSaved, error } = submit(value);
    if (accepted) {
      expect(error).toBeNull();
      expect(onSaved).toHaveBeenCalledTimes(1);
    } else {
      expect(error).toBe(KG_COPY);
      expect(onSaved).not.toHaveBeenCalled();
    }
  });
});
