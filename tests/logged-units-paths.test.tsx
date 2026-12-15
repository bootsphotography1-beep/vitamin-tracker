import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { DiaryScreen, portionText } from "../src/components/DiaryScreen";
import { FOOD_MAP } from "../src/data/foods";
import { addDays, todayKey } from "../src/lib/dates";
import { buildDiaryCsv } from "../src/lib/dataExport";
import {
  addDraftRow,
  beginWalkthrough,
  buildFirstMealCommit,
  computeFirstMealResult,
  startDraft,
  type DraftRowSnapshot,
} from "../src/lib/firstMeal";
import { formatRowAmount, loggedAmountFromQuantity, shortUnitFor } from "../src/lib/loggedAmount";
import {
  buildLogEntries,
  recentShortcuts,
  type QuickLogPick,
} from "../src/lib/quickLog";
import { STORAGE_KEY, defaultState, loadState, type DiaryEntry, type PersistedState, type SavedPortion } from "../src/lib/storage";
import { applyRemoteBatch, emptyShadow, observeLocal, type AdapterContext, type LocalSnapshot } from "../src/lib/sync/adapter";
import type { RemoteBatch } from "../src/lib/sync/engine";
import type { SyncEntry } from "../src/lib/sync/types";
import { portionLabel } from "../src/components/firstmeal/firstMealFormat";
import { defaultIngredient } from "../src/components/CustomMealSheet";

/* Fin's rule: every food keeps the unit it was logged in. oz stays oz, cups stay cups, and grams are only a nutrient
 * amount. These tests walk each creation, copy and display path. */

const OATS = "usda-173904";
const NBSP = " ";
const getFood = (id: string) => FOOD_MAP[id];

function entry(over: Partial<DiaryEntry> & { id: string }): DiaryEntry {
  return { date: "2026-11-16", foodId: OATS, grams: 156, amount: 5.5, unit: "oz", name: "Rolled oats, dry", meal: "breakfast", addedAt: 1, ...over };
}

describe("quick log carries the logged unit", () => {
  const build = (selection: QuickLogPick[], diary: DiaryEntry[], savedPortions: SavedPortion[] = []) => {
    let n = 0;
    return buildLogEntries({ selection, date: "2026-11-17", meal: "lunch", now: 100, makeId: () => `new-${++n}`, diary, savedPortions, getFood });
  };

  it("a recent pick keeps oz as oz", () => {
    const result = build([{ kind: "recent", foodId: OATS, grams: 156 }], [entry({ id: "a" })]);
    expect(result.ok && result.entries[0]).toMatchObject({ grams: 156, amount: 5.5, unit: "oz" });
  });

  it("a saved portion keeps its cup", () => {
    const portion: SavedPortion = { id: "s1", foodId: OATS, grams: 80, amount: 1, unit: "cup", name: "Rolled oats, dry", savedAt: 5 };
    const result = build([{ kind: "saved", savedId: "s1" }], [], [portion]);
    expect(result.ok && result.entries[0]).toMatchObject({ grams: 80, amount: 1, unit: "cup" });
  });

  it("a repeated meal keeps each row's own unit", () => {
    const diary = [entry({ id: "a" }), entry({ id: "b", foodId: "usda-173944", name: "Banana", grams: 118, amount: 1, unit: "1 medium", addedAt: 2 })];
    const result = build([{ kind: "meal", date: "2026-11-16", meal: "breakfast" }], diary);
    expect(result.ok && result.entries.map((e) => [e.amount, e.unit])).toEqual([[5.5, "oz"], [1, "1 medium"]]);
  });

  it("two rows of equal grams in different units each log in their own unit (newest wins a recent shortcut)", () => {
    const diary = [entry({ id: "old", amount: 156, unit: "g", addedAt: 1 }), entry({ id: "new", addedAt: 2 })];
    const recents = recentShortcuts(diary, getFood);
    expect(recents).toHaveLength(1);
    expect(recents[0]).toMatchObject({ amount: 5.5, unit: "oz" });
  });

  it("a legacy row (grams only) logs again in grams", () => {
    const legacy: DiaryEntry = { id: "l", date: "2026-11-16", foodId: OATS, grams: 40, name: "Rolled oats, dry", meal: "breakfast", addedAt: 1 };
    const result = build([{ kind: "recent", foodId: OATS, grams: 40 }], [legacy]);
    expect(result.ok && result.entries[0]).toMatchObject({ grams: 40, amount: 40, unit: "g" });
  });
});

describe("Today row display", () => {
  it("shows the logged amount, never the grams", () => {
    expect(portionText(entry({ id: "a" }))).toBe(`5.5${NBSP}oz`);
    expect(portionText(entry({ id: "b", amount: 0.5, unit: "cup", grams: 40 }))).toBe(`½${NBSP}cup`);
    expect(portionText(entry({ id: "c", amount: 2, unit: "1 medium", grams: 236 }))).toBe(`2 × 1 medium`);
  });

  it("a legacy row still reads as grams", () => {
    const legacy: DiaryEntry = { id: "l", date: "2026-11-16", foodId: OATS, grams: 40, name: "x", meal: "breakfast", addedAt: 1 };
    expect(portionText(legacy)).toBe(`40${NBSP}g`);
    expect(formatRowAmount(legacy)).toBe(`40${NBSP}g`);
  });
});

describe("spoken units are stored short", () => {
  it("maps aliases and keeps a food's own serving word", () => {
    expect(shortUnitFor("ounces")).toBe("oz");
    expect(shortUnitFor("cups")).toBe("cup");
    expect(shortUnitFor("grams")).toBe("g");
    expect(shortUnitFor("tablespoons")).toBe("tbsp");
    expect(shortUnitFor("1 large egg")).toBe("1 large egg");
    expect(loggedAmountFromQuantity(2, "ounces")).toEqual({ amount: 2, unit: "oz" });
    expect(loggedAmountFromQuantity(0, "g")).toBeNull();
  });
});

describe("custom meal ingredients", () => {
  it("start at the food's first serving in its own label, else 100 g", () => {
    const withServing = { ...FOOD_MAP["usda-173944"], servings: [{ label: "1 medium", grams: 118 }, { label: "100 g", grams: 100 }] };
    expect(defaultIngredient(withServing)).toMatchObject({ grams: 118, amount: 1, unit: "1 medium" });
    const gramsOnly = { ...FOOD_MAP[OATS], servings: [] };
    expect(defaultIngredient(gramsOnly)).toMatchObject({ grams: 100, amount: 100, unit: "g" });
    const gramLabel = { ...FOOD_MAP[OATS], servings: [{ label: "100 g", grams: 100 }] };
    expect(defaultIngredient(gramLabel)).toMatchObject({ grams: 100, amount: 100, unit: "g" });
  });
});

describe("first meal commit", () => {
  const snap = (foodId: string): DraftRowSnapshot => {
    const food = FOOD_MAP[foodId];
    return { foodId, name: food.name, qualifier: food.qualifier, per100g: { ...food.per100g } };
  };
  const NOW = 1_760_000_000_000;
  const TODAY = "2026-11-18";

  function commit() {
    let fm = startDraft(beginWalkthrough(null, NOW), { meal: "lunch", today: TODAY, draftId: "d1", now: NOW });
    fm = addDraftRow(fm, { rowId: "r1", amount: 150, basis: { kind: "grams" }, food: snap(OATS), now: NOW });
    fm = addDraftRow(fm, { rowId: "r2", amount: 2, basis: { kind: "serving", label: "1 medium", grams: 118 }, food: snap("usda-173944"), now: NOW });
    fm = addDraftRow(fm, { rowId: "r3", amount: 1, basis: { kind: "serving", label: "oz (ounces)", grams: 28.3495 }, food: snap("usda-169704"), now: NOW });
    const result = buildFirstMealCommit({ ...defaultState(), firstMeal: fm }, { today: TODAY, now: NOW });
    if (!result.ok || result.plan.kind !== "write") throw new Error("expected write");
    return result.plan;
  }

  it("puts the typed amount and unit on every diary entry", () => {
    const { entries } = commit();
    expect(entries.map((e) => [e.amount, e.unit])).toEqual([[150, "g"], [2, "1 medium"], [1, "oz"]]);
    expect(entries[1].grams).toBe(236);
  });

  it("the result keeps the entry's own unit after an edit (oz stays oz)", () => {
    const plan = commit();
    const edited = plan.entries.map((e) => (e.id === plan.entries[2].id ? { ...e, grams: 56.699, amount: 2, unit: "oz" } : e));
    const result = computeFirstMealResult(edited, plan.receipt);
    const row = result.rows.find((r) => r.rowId === "r3")!;
    expect(portionLabel(row.amount, row.basis)).toBe(`2${NBSP}oz`);
  });

  it("portionLabel never appends a gram conversion", () => {
    expect(portionLabel(2, { kind: "serving", label: "1 medium", grams: 118 })).toBe("2 × 1 medium");
    expect(portionLabel(1, { kind: "serving", label: "1 medium", grams: 118 })).toBe("1 medium");
    expect(portionLabel(5.5, { kind: "serving", label: "oz", grams: 28.3495 })).toBe(`5.5${NBSP}oz`);
  });
});

describe("sync pull keeps the local unit", () => {
  const now = Date.parse("2026-12-08T14:00:00.000Z");
  const ctx: AdapterContext = { lookupFor: () => getFood, now };
  const remote = (over: Partial<SyncEntry> = {}): SyncEntry => ({
    clientEntryId: "e1", date: "2026-12-08", refType: "catalogue", customFoodClientId: null, name: "Rolled oats, dry", qualifier: null,
    source: "usda", fdcId: 173904, catalogueVersion: null, per100gSnapshot: { energy: 379 }, servingsSnapshot: null, grams: 100,
    meal: "breakfast", addedAt: "2026-12-08T13:00:00.000Z", updatedAt: "2026-12-08T13:00:00.000Z", editVersion: 1, deletedAt: null, ...over,
  });
  const batch = (entries: SyncEntry[]): RemoteBatch => ({ customFoods: [], days: [], entries });
  const local = (over: Partial<DiaryEntry> = {}): LocalSnapshot => ({
    diary: [{ id: "e1", date: "2026-12-08", foodId: OATS, grams: 100, amount: 4, unit: "oz", name: "Rolled oats, dry", meal: "breakfast", addedAt: Date.parse("2026-12-08T13:00:00.000Z"), ...over }],
    customFoods: [],
  });

  it("a pull with unchanged grams leaves the entry identical", () => {
    const before = local();
    const result = applyRemoteBatch(emptyShadow(), before, batch([remote()]), ctx);
    expect(result.local.diary[0]).toEqual(before.diary[0]);
    expect(result.changed).toBe(false);
  });

  it("changed grams elsewhere keep the unit and rescale the amount", () => {
    const result = applyRemoteBatch(emptyShadow(), local(), batch([remote({ grams: 150 })]), ctx);
    expect(result.local.diary[0]).toMatchObject({ grams: 150, unit: "oz", amount: 6 });
  });

  it("a row first seen from another device reads as grams", () => {
    const result = applyRemoteBatch(emptyShadow(), { diary: [], customFoods: [] }, batch([remote()]), ctx);
    expect(result.local.diary[0]).toMatchObject({ grams: 100, amount: 100, unit: "g" });
  });

  it("a unit-only local change is not pushed to the server", () => {
    const shadow = emptyShadow();
    const first = local();
    observeLocal(shadow, null, first, ctx);
    const next = local({ amount: 3.5274, unit: "oz" });
    const changes = observeLocal(shadow, first, next, { ...ctx, now: now + 1000 });
    expect(changes.entries).toEqual([]);
  });
});

describe("data export", () => {
  it("keeps grams and adds amount and unit columns", () => {
    const csv = buildDiaryCsv([entry({ id: "a", date: "2026-11-16", foodId: "usda-173944", name: "Banana" })], getFood, { today: "2026-11-16" });
    const [header, row] = csv.trim().split("\r\n");
    const cols = header.split(",");
    const cells = row.split(",");
    expect(cols.slice(cols.indexOf("grams"), cols.indexOf("grams") + 3)).toEqual(["grams", "amount", "unit"]);
    expect(cells[cols.indexOf("grams")]).toBe("156");
    expect(cells[cols.indexOf("amount")]).toBe("5.5");
    expect(cells[cols.indexOf("unit")]).toBe("oz");
  });

  it("exports a legacy row as grams", () => {
    const legacy: DiaryEntry = { id: "l", date: "2026-11-16", foodId: "usda-173944", grams: 40, name: "Banana", meal: "breakfast", addedAt: 1 };
    const [header, row] = buildDiaryCsv([legacy], getFood, { today: "2026-11-16" }).trim().split("\r\n");
    const cols = header.split(",");
    expect(row.split(",")[cols.indexOf("amount")]).toBe("40");
    expect(row.split(",")[cols.indexOf("unit")]).toBe("g");
  });
});

/* ---------------------------------------------------------------- component paths */

let mounted: { root: Root; host: HTMLElement } | undefined;
function mount(node: ReactNode) {
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted = { root, host };
  return host;
}
function click(el: Element | null) {
  expect(el).not.toBeNull();
  act(() => { el!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
}
function finished(over: Partial<PersistedState>): PersistedState {
  return {
    ...defaultState(),
    firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
    ...over,
  };
}
const Providers = ({ children }: { children: ReactNode }) => createElement(AuthProvider, null, createElement(AppStateProvider, null, children));

describe("repeat and copy carry the unit", () => {
  const today = todayKey();
  const yesterday = addDays(today, -1);
  const source = { id: "y-1", date: yesterday, foodId: OATS, grams: 156, amount: 5.5, unit: "oz", name: "Rolled oats, dry", meal: "breakfast", addedAt: Date.now() - 86_400_000 };

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    window.localStorage.clear();
    window.matchMedia = vi.fn().mockImplementation((q: string) => ({
      matches: q.includes("prefers-reduced-motion"), media: q, onchange: null,
      addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
    }));
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(finished({ diary: [source] })));
  });
  afterEach(() => {
    act(() => mounted?.root.unmount());
    mounted = undefined;
    document.body.innerHTML = "";
    window.localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("Repeat yesterday logs 5.5 oz again, not 156 g", () => {
    mount(createElement(Providers, null, createElement(DiaryScreen)));
    click(document.body.querySelector('[data-testid="meal-more-breakfast"]'));
    click(document.body.querySelector('[data-testid="meal-menu-repeat-breakfast"]'));
    const copied = loadState().state.diary.find((e) => e.date === today && e.meal === "breakfast")!;
    expect(copied).toMatchObject({ grams: 156, amount: 5.5, unit: "oz" });
    const amountText = document.body.querySelector(`[data-testid="diary-amount-${copied.id}"]`)?.textContent ?? "";
    expect(amountText).toContain("5.5");
    expect(amountText).toContain("oz");
    expect(amountText).not.toContain("156");
  });

  it("Copy meal keeps the unit and shows it in the picker", () => {
    mount(createElement(Providers, null, createElement(DiaryScreen)));
    click(document.body.querySelector('[data-testid="meal-more-lunch"]'));
    click(document.body.querySelector('[data-testid="meal-menu-copy-lunch"]'));
    click(document.body.querySelector('[data-testid="copy-meal-filter-all"]'));
    const row = document.body.querySelector('[data-testid="copy-item-y-1"]')!;
    expect(row.textContent).toContain(`5.5${NBSP}oz`);
    expect(row.getAttribute("aria-checked")).toBe("true");
    click(document.body.querySelector('[data-testid="copy-meal-confirm"]'));
    const copied = loadState().state.diary.find((e) => e.date === today && e.meal === "lunch");
    expect(copied).toMatchObject({ grams: 156, amount: 5.5, unit: "oz" });
  });
});
