import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APPLE_HEALTH_PLUGIN_NAME,
  clearAppleHealthWriteError,
  getLastAppleHealthWriteError,
  isAppleHealthMealWriteEnabled,
  setAppleHealthEnabled,
  setAppleHealthMealWriteEnabled,
} from "../src/lib/appleHealth";
import { STORAGE_KEY, defaultState, type CustomFood, type DiaryEntry } from "../src/lib/storage";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { AppleHealthEnergy } from "../src/components/nutrition-setup/AppleHealthEnergy";
import { AppleHealthPanel } from "../src/components/nutrition-setup/AppleHealthPanel";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface MountedUI {
  container: HTMLDivElement;
  byTestId: (id: string) => HTMLElement;
  queryByTestId: (id: string) => HTMLElement | null;
  findByTestId: (id: string) => Promise<HTMLElement>;
}

const activeRoots: Array<{ root: Root; container: HTMLDivElement }> = [];

function renderUI(element: ReactElement): MountedUI {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  activeRoots.push({ root, container });

  act(() => {
    root.render(element);
  });

  const queryByTestId = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const byTestId = (id: string) => {
    const el = queryByTestId(id);
    if (!el) throw new Error(`Element [data-testid="${id}"] not found`);
    return el;
  };
  const findByTestId = async (id: string): Promise<HTMLElement> => {
    let found: HTMLElement | null = null;
    await waitFor(() => {
      found = queryByTestId(id);
      expect(found).not.toBeNull();
    });
    return found!;
  };

  return { container, byTestId, queryByTestId, findByTestId };
}

async function waitFor(assertion: () => void, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      assertion();
      return;
    } catch (err) {
      lastError = err;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
  }
  throw lastError;
}

function click(el: HTMLElement): void {
  act(() => {
    el.click();
  });
}

interface FakePlugin {
  availability: ReturnType<typeof vi.fn>;
  requestAccess: ReturnType<typeof vi.fn>;
  activeEnergy: ReturnType<typeof vi.fn>;
  restingEnergy: ReturnType<typeof vi.fn>;
  saveFoodEntry: ReturnType<typeof vi.fn>;
  deleteFoodEntry: ReturnType<typeof vi.fn>;
}

function fakePlugin(overrides: Partial<FakePlugin> = {}): FakePlugin {
  return {
    availability: vi.fn(async () => ({ available: true })),
    requestAccess: vi.fn(async () => undefined),
    activeEnergy: vi.fn(async () => ({ kilocalories: 420 })),
    restingEnergy: vi.fn(async () => ({ kilocalories: 1480 })),
    saveFoodEntry: vi.fn(async (opts: { syncIdentifier: string; syncVersion: number }) => ({
      saved: true,
      syncIdentifier: opts.syncIdentifier,
      syncVersion: opts.syncVersion,
    })),
    deleteFoodEntry: vi.fn(async () => ({ deleted: true })),
    ...overrides,
  };
}

function installCapacitor(plugin: FakePlugin): void {
  const w = window as unknown as { Capacitor?: unknown };
  w.Capacitor = {
    getPlatform: () => "ios",
    Plugins: { [APPLE_HEALTH_PLUGIN_NAME]: plugin },
  };
}

function removeCapacitor(): void {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
}

afterEach(() => {
  while (activeRoots.length > 0) {
    const { root, container } = activeRoots.pop()!;
    try {
      act(() => {
        root.unmount();
      });
    } finally {
      container.remove();
    }
  }
  removeCapacitor();
  window.localStorage.clear();
  clearAppleHealthWriteError();
  vi.restoreAllMocks();
});

const customFood: CustomFood = {
  id: "custom-chicken",
  name: "Grilled Chicken",
  servingGrams: 100,
  servingLabel: "100 g",
  perServing: {
    energy: 165,
    protein: 31,
    carbohydrates: 0,
    totalFat: 3.6,
  },
} as CustomFood;

function AppHarness() {
  const { state, dispatch } = useAppState();
  const addedAt = new Date(2026, 10, 18, 12, 30, 0, 0).getTime();

  return (
    <div>
      <span data-testid="diary-count">{state.diary.length}</span>
      <span data-testid="diary-grams">{state.diary[0]?.grams ?? "none"}</span>
      <button
        type="button"
        data-testid="add-custom-food"
        onClick={() => dispatch({ type: "saveCustomFood", food: customFood })}
      />
      <button
        type="button"
        data-testid="add-entry"
        onClick={() =>
          dispatch({
            type: "saveEntry",
            entry: {
              id: "entry-1",
              date: "2026-11-18",
              meal: "lunch",
              foodId: customFood.id,
              name: customFood.name,
              grams: 100,
              addedAt,
            },
          })
        }
      />
      <button
        type="button"
        data-testid="edit-entry"
        onClick={() =>
          dispatch({
            type: "saveEntry",
            entry: {
              id: "entry-1",
              date: "2026-11-18",
              meal: "lunch",
              foodId: customFood.id,
              name: customFood.name,
              grams: 200,
              addedAt,
            },
          })
        }
      />
      <button
        type="button"
        data-testid="remove-entry"
        onClick={() => dispatch({ type: "removeEntry", entryId: "entry-1" })}
      />
      <button
        type="button"
        data-testid="load-demo"
        onClick={() =>
          dispatch({
            type: "loadDemo",
            entries: [
              {
                id: "demo-entry-1",
                date: "2026-11-18",
                meal: "breakfast",
                foodId: customFood.id,
                name: customFood.name,
                grams: 150,
                addedAt,
              },
            ],
          })
        }
      />
    </div>
  );
}

describe("AppStateProvider diary sync integration", () => {
  it("mirrors add (v1), edit (v2), and delete when Save meals to Apple Health is ON", async () => {
    const plugin = fakePlugin();
    installCapacitor(plugin);
    setAppleHealthMealWriteEnabled(true);

    const ui = renderUI(
      <AppStateProvider>
        <AppHarness />
      </AppStateProvider>,
    );

    click(ui.byTestId("add-custom-food"));
    click(ui.byTestId("add-entry"));

    await waitFor(() => expect(plugin.saveFoodEntry).toHaveBeenCalledTimes(1));
    expect(plugin.saveFoodEntry).toHaveBeenLastCalledWith(
      expect.objectContaining({
        syncIdentifier: "mike-diary-entry-1",
        syncVersion: 1,
        foodName: "Grilled Chicken",
        kilocalories: 165,
        proteinGrams: 31,
        carbsGrams: 0,
        fatGrams: 3.6,
      }),
    );

    click(ui.byTestId("edit-entry"));
    await waitFor(() => expect(plugin.saveFoodEntry).toHaveBeenCalledTimes(2));
    expect(plugin.saveFoodEntry).toHaveBeenLastCalledWith(
      expect.objectContaining({
        syncIdentifier: "mike-diary-entry-1",
        syncVersion: 2,
        foodName: "Grilled Chicken",
        kilocalories: 330,
        proteinGrams: 62,
        carbsGrams: 0,
        fatGrams: 7.2,
      }),
    );

    click(ui.byTestId("remove-entry"));
    await waitFor(() => expect(plugin.deleteFoodEntry).toHaveBeenCalledTimes(1));
    expect(plugin.deleteFoodEntry).toHaveBeenCalledWith({ syncIdentifier: "mike-diary-entry-1" });
  });

  it("keeps a later diary delete behind an unresolved native add", async () => {
    let resolveWrite!: (value: { saved: boolean; syncIdentifier: string; syncVersion: number }) => void;
    const plugin = fakePlugin({
      saveFoodEntry: vi.fn(
        (options: { syncIdentifier: string; syncVersion: number }) =>
          new Promise((resolve) => {
            resolveWrite = resolve;
          }),
      ),
    });
    installCapacitor(plugin);
    setAppleHealthMealWriteEnabled(true);

    const ui = renderUI(
      <AppStateProvider>
        <AppHarness />
      </AppStateProvider>,
    );

    click(ui.byTestId("add-custom-food"));
    click(ui.byTestId("add-entry"));
    await waitFor(() => expect(plugin.saveFoodEntry).toHaveBeenCalledTimes(1));

    click(ui.byTestId("remove-entry"));
    expect(ui.byTestId("diary-count").textContent).toBe("0");
    expect(plugin.deleteFoodEntry).not.toHaveBeenCalled();

    resolveWrite({
      saved: true,
      syncIdentifier: "mike-diary-entry-1",
      syncVersion: 1,
    });
    await waitFor(() => expect(plugin.deleteFoodEntry).toHaveBeenCalledTimes(1));
    expect(plugin.deleteFoodEntry).toHaveBeenCalledWith({ syncIdentifier: "mike-diary-entry-1" });
  });

  it("does not retroactively upload pre-existing diary entries on initial mount", async () => {
    const plugin = fakePlugin();
    installCapacitor(plugin);
    setAppleHealthMealWriteEnabled(true);

    const existingEntry: DiaryEntry = {
      id: "existing-1",
      date: "2026-11-18",
      meal: "breakfast",
      foodId: customFood.id,
      name: customFood.name,
      grams: 100,
      addedAt: new Date(2026, 10, 18, 8, 0, 0, 0).getTime(),
    };
    const persisted = {
      ...defaultState(),
      customFoods: [customFood],
      diary: [existingEntry],
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));

    const ui = renderUI(
      <AppStateProvider>
        <AppHarness />
      </AppStateProvider>,
    );

    expect(ui.byTestId("diary-count").textContent).toBe("1");
    await act(async () => {
      await Promise.resolve();
    });
    expect(plugin.saveFoodEntry).not.toHaveBeenCalled();
    expect(plugin.deleteFoodEntry).not.toHaveBeenCalled();
  });

  it("never writes to Apple Health in demo mode even when Save meals to Apple Health is ON", async () => {
    const plugin = fakePlugin();
    installCapacitor(plugin);
    setAppleHealthMealWriteEnabled(true);

    const ui = renderUI(
      <AppStateProvider>
        <AppHarness />
      </AppStateProvider>,
    );

    click(ui.byTestId("add-custom-food"));
    click(ui.byTestId("load-demo"));
    click(ui.byTestId("add-entry"));

    await act(async () => {
      await Promise.resolve();
    });

    expect(plugin.saveFoodEntry).not.toHaveBeenCalled();
    expect(plugin.deleteFoodEntry).not.toHaveBeenCalled();
  });

  it("makes zero plugin calls for diary add/edit/delete when opt-in is OFF", async () => {
    const plugin = fakePlugin();
    installCapacitor(plugin);
    expect(isAppleHealthMealWriteEnabled()).toBe(false);

    const ui = renderUI(
      <AppStateProvider>
        <AppHarness />
      </AppStateProvider>,
    );

    click(ui.byTestId("add-custom-food"));
    click(ui.byTestId("add-entry"));
    click(ui.byTestId("edit-entry"));
    click(ui.byTestId("remove-entry"));

    await act(async () => {
      await Promise.resolve();
    });

    expect(plugin.saveFoodEntry).not.toHaveBeenCalled();
    expect(plugin.deleteFoodEntry).not.toHaveBeenCalled();
  });

  it("does not roll back or prevent the in-app diary save when native write rejects", async () => {
    const plugin = fakePlugin({
      saveFoodEntry: vi.fn(async () => {
        throw new Error("HealthKit write rejected");
      }),
    });
    installCapacitor(plugin);
    setAppleHealthMealWriteEnabled(true);

    const ui = renderUI(
      <AppStateProvider>
        <AppHarness />
      </AppStateProvider>,
    );

    click(ui.byTestId("add-custom-food"));
    click(ui.byTestId("add-entry"));

    await waitFor(() => expect(plugin.saveFoodEntry).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(getLastAppleHealthWriteError()).toMatch(/Apple Health/i));

    expect(ui.byTestId("diary-count").textContent).toBe("1");
    expect(ui.byTestId("diary-grams").textContent).toBe("100");
  });
});

describe("AppleHealthEnergy UI", () => {
  it("renders combined total and breakdown when both active and resting exist", async () => {
    const plugin = fakePlugin({
      activeEnergy: vi.fn(async () => ({ kilocalories: 420 })),
      restingEnergy: vi.fn(async () => ({ kilocalories: 1480 })),
    });
    installCapacitor(plugin);
    setAppleHealthEnabled(true);

    const ui = renderUI(<AppleHealthEnergy date="2026-11-18" />);

    const amount = await ui.findByTestId("apple-health-amount");
    expect(amount.textContent?.replace(/\s+/g, " ").trim()).toBe("1900 kcal");
    expect(ui.byTestId("apple-health-energy-breakdown").textContent).toBe(
      "Active 420 kcal · Resting 1480 kcal",
    );
    expect(ui.byTestId("apple-health-energy").textContent).toContain("Calories out");
  });

  it("renders an honest single readout without breakdown when only active energy exists", async () => {
    const plugin = fakePlugin({
      activeEnergy: vi.fn(async () => ({ kilocalories: 420 })),
      restingEnergy: vi.fn(async () => ({ kilocalories: null })),
    });
    installCapacitor(plugin);
    setAppleHealthEnabled(true);

    const ui = renderUI(<AppleHealthEnergy date="2026-11-18" />);

    const amount = await ui.findByTestId("apple-health-amount");
    expect(amount.textContent?.replace(/\s+/g, " ").trim()).toBe("420 kcal");
    expect(ui.queryByTestId("apple-health-energy-breakdown")).toBeNull();
    expect(ui.byTestId("apple-health-energy").textContent).toContain("Active energy");
  });

  it("renders an honest single readout without breakdown when only resting energy exists", async () => {
    const plugin = fakePlugin({
      activeEnergy: vi.fn(async () => ({ kilocalories: null })),
      restingEnergy: vi.fn(async () => ({ kilocalories: 1520 })),
    });
    installCapacitor(plugin);
    setAppleHealthEnabled(true);

    const ui = renderUI(<AppleHealthEnergy date="2026-11-18" />);

    const amount = await ui.findByTestId("apple-health-amount");
    expect(amount.textContent?.replace(/\s+/g, " ").trim()).toBe("1520 kcal");
    expect(ui.queryByTestId("apple-health-energy-breakdown")).toBeNull();
    expect(ui.byTestId("apple-health-energy").textContent).toContain("Resting energy");
  });
});

describe("AppleHealthPanel Save meals to Apple Health toggle", () => {
  it("renders OFF by default, invokes requestAccess on enable, persists opt-in, and clears on disable without calling requestAccess", async () => {
    const plugin = fakePlugin();
    installCapacitor(plugin);

    const ui = renderUI(<AppleHealthPanel date="2026-11-18" variant="settings" />);

    const toggle = await ui.findByTestId("apple-health-meal-write-toggle");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(isAppleHealthMealWriteEnabled()).toBe(false);

    click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    expect(plugin.requestAccess).toHaveBeenCalledTimes(1);
    expect(isAppleHealthMealWriteEnabled()).toBe(true);

    click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
    expect(plugin.requestAccess).toHaveBeenCalledTimes(1);
    expect(isAppleHealthMealWriteEnabled()).toBe(false);
  });

  it("keeps toggle OFF and displays an error when requestAccess rejects", async () => {
    const plugin = fakePlugin({
      requestAccess: vi.fn(async () => {
        throw new Error("denied");
      }),
    });
    installCapacitor(plugin);

    const ui = renderUI(<AppleHealthPanel date="2026-11-18" variant="settings" />);

    const toggle = await ui.findByTestId("apple-health-meal-write-toggle");
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    click(toggle);
    const errorEl = await ui.findByTestId("apple-health-meal-write-error");
    expect(errorEl.textContent).toMatch(/couldn’t request access/i);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(isAppleHealthMealWriteEnabled()).toBe(false);
  });
});
