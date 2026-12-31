import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { SearchScreen } from "../src/components/SearchScreen";
import { applyRemoteBatch, emptyShadow, observeLocal, type AdapterContext, type LocalSnapshot } from "../src/lib/sync/adapter";
import type { RemoteBatch } from "../src/lib/sync/engine";
import { getFoodResolver } from "../src/lib/foods";
import { defaultState, STORAGE_KEY, type CustomFood, type DiaryEntry, type PersistedState } from "../src/lib/storage";

/** Custom foods and meals delete from their hold menu in one tap: the row folds away, a toast offers Undo, and Undo puts
 *  back the exact record. A food the diary still uses is archived (hidden, entries keep their nutrients), and that
 *  archive reaches other devices as a delete. */

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode) {
  mounted?.root.unmount();
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(node);
  });
  mounted = { root, host };
  return host;
}

function click(el: Element | null | undefined) {
  expect(el).toBeTruthy();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

const OATS: CustomFood = {
  id: "custom-oats",
  name: "Overnight oats",
  servingGrams: 240,
  servingLabel: "1 serving",
  perServing: { energy: 240, protein: 8, carbohydrates: 34, totalFat: 6 },
  createdAt: 1,
};
const BOWL: CustomFood = {
  id: "quick-bowl",
  name: "Chicken rice bowl",
  servingGrams: 100,
  servingLabel: "1 serving",
  quickMacro: true,
  perServing: { energy: 520, protein: 32, carbohydrates: 48, totalFat: 18 },
  createdAt: 2,
};

function seed(customFoods: CustomFood[], diary: DiaryEntry[] = []) {
  const state: PersistedState = {
    ...defaultState(),
    customFoods,
    diary,
    firstMeal: { onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 }, draft: null, receipt: null },
  };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

let latest: ReturnType<typeof useAppState>["state"] | null = null;
function Probe() {
  latest = useAppState().state;
  return null;
}

function renderSearch() {
  return mount(
    createElement(
      UndoToastProvider,
      null,
      createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(SearchScreen), createElement(Probe))),
    ),
  );
}

function pickTab(host: HTMLElement, id: "all" | "favorites" | "my" | "meals") {
  click(host.querySelector(`[data-testid="search-chip-${id}"]`));
}

/** Delete sits in the row's hold menu (press and hold, right-click or the menu key). */
function hold(host: HTMLElement, id: string) {
  const row = host.querySelector(`[data-result-row="${id}"]`);
  expect(row).toBeTruthy();
  act(() => { row!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
  return document.querySelector<HTMLElement>('[data-testid="search-hold-delete"]');
}
const rowNames = (host: HTMLElement) => [...host.querySelectorAll(".afs-name b")].map((el) => el.textContent);
const undoButton = () => [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Undo");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  latest = null;
});

afterEach(() => {
  act(() => {
    mounted?.root.unmount();
  });
  mounted = undefined;
  window.localStorage.clear();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Custom foods: delete with Undo", () => {
  it("offers delete in the hold menu of the person's own food, never on a food from the databases", () => {
    seed([OATS], [{ id: "e1", date: "2026-12-16", foodId: "usda-173944", grams: 118, name: "Banana", meal: "breakfast", addedAt: 5 }]);
    const host = renderSearch();
    expect(hold(host, "usda-173944")).toBeNull();
    expect(document.querySelector('[data-testid="search-hold-star"]')).toBeTruthy();
    pickTab(host, "my");
    expect(hold(host, OATS.id)?.textContent).toBe("Delete food");
    expect(document.querySelector(".afs-menu")?.getAttribute("aria-label")).toBe("Overnight oats");
  });

  it("deletes in one tap with no confirm, says Custom food deleted, and Undo restores the exact record", async () => {
    seed([OATS]);
    const host = renderSearch();
    pickTab(host, "my");
    const confirmSpy = vi.spyOn(window, "confirm");
    click(hold(host, OATS.id));
    await flush();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(latest?.customFoods.find((f) => f.id === OATS.id)).toBeUndefined();
    expect(rowNames(host)).not.toContain("Overnight oats");
    // The emptied tab says so plainly, not "No foods match this search."
    expect(host.querySelector('[data-testid="search-empty"]')?.textContent).toContain("No custom foods yet");
    expect(document.body.textContent).toContain("Custom food deleted");

    click(undoButton());
    await flush();
    expect(latest?.customFoods.find((f) => f.id === OATS.id)).toEqual(OATS);
    expect(rowNames(host)).toContain("Overnight oats");
  });

  it("a custom meal says Custom meal deleted", async () => {
    seed([BOWL]);
    const host = renderSearch();
    pickTab(host, "meals");
    const del = hold(host, BOWL.id);
    expect(del?.textContent).toBe("Delete meal");
    click(del);
    await flush();
    expect(document.body.textContent).toContain("Custom meal deleted");
    expect(latest?.customFoods).toHaveLength(0);
  });

  it("a food the diary uses is archived: hidden from the tab, kept for its entries", async () => {
    const entry: DiaryEntry = { id: "e1", date: "2026-12-16", foodId: OATS.id, grams: 240, name: OATS.name, meal: "breakfast", addedAt: 5 };
    seed([OATS], [entry]);
    const host = renderSearch();
    pickTab(host, "my");
    click(hold(host, OATS.id));
    await flush();
    expect(latest?.customFoods.find((f) => f.id === OATS.id)?.archived).toBe(true);
    expect(latest?.diary.map((e) => e.foodId)).toEqual([OATS.id]);
    expect(rowNames(host)).not.toContain("Overnight oats");
    expect(host.querySelector(`[data-result-row="${OATS.id}"]`)).toBeNull();
  });
});

describe("Custom food delete through sync", () => {
  const NOW = Date.parse("2026-12-16T12:00:00.000Z");
  const ctx: AdapterContext = { lookupFor: getFoodResolver, now: NOW };
  const snap = (customFoods: CustomFood[], diary: DiaryEntry[] = []): LocalSnapshot => ({ diary, customFoods });

  it("delete sends a tombstone and Undo in the same session sends the food back", () => {
    const shadow = emptyShadow();
    const one = snap([OATS]);
    const [created] = observeLocal(shadow, null, one, ctx).customFoods;
    expect(created.deletedAt).toBeNull();
    const none = snap([]);
    const [gone] = observeLocal(shadow, one, none, { ...ctx, now: NOW + 1 }).customFoods;
    expect(gone.deletedAt).not.toBeNull();
    const [back] = observeLocal(shadow, none, one, { ...ctx, now: NOW + 2 }).customFoods;
    expect(back.deletedAt).toBeNull();
    expect(back.editVersion).toBe(gone.editVersion + 1);
    expect(back.name).toBe("Overnight oats");
  });

  it("archiving a used food is a delete on the account, and its Undo is a restore", () => {
    const shadow = emptyShadow();
    const live = snap([OATS]);
    observeLocal(shadow, null, live, ctx);
    const archived = snap([{ ...OATS, archived: true }]);
    const [tomb] = observeLocal(shadow, live, archived, { ...ctx, now: NOW + 1 }).customFoods;
    expect(tomb.deletedAt).not.toBeNull();
    // Nothing more is sent while it stays archived.
    expect(observeLocal(shadow, archived, snap([{ ...OATS, archived: true, name: "Oats" }]), { ...ctx, now: NOW + 2 }).customFoods).toEqual([]);
    const [restored] = observeLocal(shadow, archived, live, { ...ctx, now: NOW + 3 }).customFoods;
    expect(restored.deletedAt).toBeNull();
  });

  it("an archived food never seen by the account is not created there", () => {
    const shadow = emptyShadow();
    expect(observeLocal(shadow, null, snap([{ ...OATS, archived: true }]), ctx).customFoods).toEqual([]);
  });

  it("a remote delete of a food the diary uses keeps it here, archived", () => {
    const shadow = emptyShadow();
    const entry: DiaryEntry = { id: "e1", date: "2026-12-16", foodId: OATS.id, grams: 240, name: OATS.name, meal: "breakfast", addedAt: 5 };
    const local = snap([OATS], [entry]);
    const [created] = observeLocal(shadow, null, local, ctx).customFoods;
    const remote = { ...created, deletedAt: "2026-12-16T13:00:00.000Z", updatedAt: "2026-12-16T13:00:00.000Z", editVersion: created.editVersion + 1 };
    const batch: RemoteBatch = { customFoods: [remote], days: [], entries: [] };
    const result = applyRemoteBatch(shadow, local, batch, ctx);
    expect(result.local.customFoods.find((f) => f.id === OATS.id)?.archived).toBe(true);
  });
});
