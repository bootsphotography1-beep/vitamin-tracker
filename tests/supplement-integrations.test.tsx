/**
 * Log Supplement beyond its sheet: Quick Log offers a typed supplement to the sheet and takes it out of the note
 * once logged; a supplement row never makes a day "logged" for low-nutrient nudges; a supplement without energy
 * or macros is not written to Apple Health as a 0 kcal food.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const training = vi.hoisted(() => ({ current: null as null | (() => unknown) }));
vi.mock("../src/components/train/TrainingContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/components/train/TrainingContext")>();
  return { ...actual, useTraining: () => training.current!() };
});

const appState = vi.hoisted(() => ({ state: { customFoods: [] as unknown[], diary: [] as unknown[] }, dispatch: () => undefined }));
vi.mock("../src/state/AppStateContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/state/AppStateContext")>();
  return { ...actual, useAppState: () => appState };
});

import { LocalLog } from "../src/components/train/LocalLog";
import { buildAppleHealthFoodPayload } from "../src/lib/appleHealth";
import { getFoodResolver } from "../src/lib/foods";
import { isLoggedDay, loggedDaysInWindow } from "../src/lib/lowNutrients";
import { getSupplementSheetState, resetSupplementSheet } from "../src/lib/supplements/sheetStore";
import { initialTraining } from "../src/lib/train/workout";
import type { DiaryEntry } from "../src/lib/storage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Quick Log", () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    resetSupplementSheet();
    const base = initialTraining();
    training.current = () => ({
      data: { ...base, settings: { ...base.settings, unit: "kg" } },
      saveSession: () => true,
      backLabel: "Today",
      show: () => undefined,
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<LocalLog workout={false} />));
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    training.current = null;
    resetSupplementSheet();
  });

  const flush = async () => {
    for (let i = 0; i < 10; i += 1) await act(async () => { await Promise.resolve(); });
  };

  async function typeNote(text: string) {
    const textarea = host.querySelector("textarea")!;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(textarea, text);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flush();
  }

  async function click(el: Element | null) {
    expect(el).not.toBeNull();
    await act(async () => { el!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flush();
  }

  it("offers a typed supplement to Log Supplement and takes it out of the note once logged", async () => {
    await typeNote("2 eggs, vitamin d3 5000 iu");
    const offer = host.querySelector('[data-testid="quick-log-supplement-vitamin-d3"]');
    expect(offer?.textContent).toContain("Log Vitamin D3 as a supplement");
    expect(offer?.textContent).toContain("5,000 IU");

    await click(offer);
    const sheet = getSupplementSheetState();
    expect(sheet.open).toBe(true);
    expect(sheet.request).toMatchObject({ source: "quick-log", query: "vitamin d3 5000 iu", pickKey: "vitamin-d3" });

    const entry = {
      id: "s1", date: "2026-12-21", foodId: "supp-vitamin-d3", grams: 125, amount: 5000, unit: "IU",
      name: "Vitamin D3", meal: "snacks", addedAt: 1,
    } as DiaryEntry;
    await act(async () => sheet.request!.onLogged!(entry));
    await flush();
    expect(host.querySelector("textarea")!.value).toBe("2 eggs");
    expect(host.querySelector('[data-testid="quick-log-supplement-logged"]')?.textContent).toContain("Logged Vitamin D3 · 5,000 IU");
  });

  it("does not offer food as a supplement", async () => {
    await typeNote("chicken breast");
    expect(host.querySelector('[data-testid^="quick-log-supplement-"]:not([data-testid="quick-log-supplement"])')).toBeNull();
  });

  it("opens Log Supplement from the note's pill button", async () => {
    await click(host.querySelector('[data-testid="quick-log-supplement"]'));
    expect(getSupplementSheetState()).toMatchObject({ open: true, request: { source: "quick-log", query: "" } });
    expect(getSupplementSheetState().request?.pickKey).toBeUndefined();
  });
});

describe("low-nutrient logged days", () => {
  const row = (meal: string, foodId: string, date = "2026-12-20") => ({ meal, foodId, grams: 1, date });

  it("never counts a supplement row as a second meal slot", () => {
    expect(isLoggedDay([row("breakfast", "usda-173944"), row("snacks", "supp-vitamin-d3")])).toBe(false);
    expect(isLoggedDay([row("breakfast", "usda-173944"), row("snacks", "usda-173944")])).toBe(true);
    expect(loggedDaysInWindow([row("breakfast", "usda-173944"), row("snacks", "supp-zinc")], "2026-12-21")).toEqual([]);
  });
});

describe("Apple Health", () => {
  const resolve = getFoodResolver([]);
  const entry = (foodId: string, grams: number) => ({ id: "e1", date: "2026-12-21", meal: "snacks", grams, name: "x", addedAt: 1, foodId });

  it("skips a supplement with no energy or macros", () => {
    expect(buildAppleHealthFoodPayload(entry("supp-vitamin-d3", 125), resolve("supp-vitamin-d3"), 1)).toBeNull();
  });

  it("still writes a supplement that carries energy (fish oil)", () => {
    const payload = buildAppleHealthFoodPayload(entry("supp-fish-oil", 2), resolve("supp-fish-oil"), 1);
    expect(payload?.kilocalories).toBeGreaterThan(0);
    expect(payload?.fatGrams).toBeCloseTo(2, 5);
  });
});
