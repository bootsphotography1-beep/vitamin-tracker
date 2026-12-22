import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { FirstMealFlow } from "../src/components/firstmeal/FirstMealFlow";
import { CustomFoodScreen } from "../src/components/CustomFoodScreen";
import { DiaryScreen } from "../src/components/DiaryScreen";
import { SearchScreen } from "../src/components/SearchScreen";
import { QuickLogScreen } from "../src/components/QuickLogScreen";
import { PortionScreen } from "../src/components/PortionScreen";
import { PreferencesScreen } from "../src/components/PreferencesScreen";
import { AppHeader } from "../src/components/AppShell";
import { TrackingStreaks } from "../src/components/TrackingStreaks";
import { buildCompactMacros, formatCompactMacroValue } from "../src/components/macroTotalsModel";
import {
  applyTimeInputToDate,
  formatLogTime,
  timestampToTimeInput,
} from "../src/lib/format";
import {
  isStreakPopupsEnabled,
  isStreaksVisible,
  setStreakPopupsEnabled,
  setStreaksVisible,
} from "../src/lib/streakPreferences";
import { markSkippedAccount, sanitizeFirstMeal, beginWalkthrough } from "../src/lib/firstMeal";
import { addDays, todayKey } from "../src/lib/dates";
import { STORAGE_KEY, defaultState, loadState, type DiaryEntry, type PersistedState } from "../src/lib/storage";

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

function Providers({ children }: { children: ReactNode }) {
  return createElement(AuthProvider, null, createElement(AppStateProvider, null, children));
}

function finishedState(overrides: Partial<PersistedState> = {}): PersistedState {
  return {
    ...defaultState(),
    firstMeal: {
      onboarding: { step: "result", deferred: true, finished: true, startedAt: 1 },
      draft: null,
      receipt: null,
    },
    ...overrides,
  };
}

function click(el: Element | null) {
  expect(el).not.toBeNull();
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function changeInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function settle() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({
    matches: q.includes("prefers-reduced-motion"),
    media: q,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }));
});

afterEach(() => {
  act(() => {
    mounted?.root.unmount();
  });
  mounted = undefined;
  setStreaksVisible(true);
  setStreakPopupsEnabled(true);
  window.localStorage.clear();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Phase 1 WS 1: Optional sign-up and guest custom foods", () => {
  it("preserves skippedAccount in sanitizeFirstMeal while leaving legacy payloads intact", () => {
    const legacy = sanitizeFirstMeal({
      onboarding: { step: "result", deferred: true, finished: true, startedAt: 10 },
      draft: null,
      receipt: null,
    });
    expect(legacy?.onboarding.skippedAccount).toBeUndefined();

    const skipped = markSkippedAccount(beginWalkthrough(null, 100));
    expect(skipped.onboarding.skippedAccount).toBe(true);
    expect(sanitizeFirstMeal(skipped)?.onboarding.skippedAccount).toBe(true);
  });

  it("offers Set my targets + Skip for now on FirstMealResult, skips targets and the account, and saves custom foods as guest", async () => {
    const date = todayKey();
    const entry: DiaryEntry = {
      id: "fm-1",
      date,
      foodId: "apple",
      grams: 100,
      name: "Apple",
      meal: "lunch",
      addedAt: new Date(2026, 11, 2, 12, 15).getTime(),
    };
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...defaultState(),
        diary: [entry],
        firstMeal: {
          onboarding: { step: "result", deferred: false, finished: true, startedAt: 1 },
          draft: null,
          receipt: {
            draftId: "d1",
            date,
            meal: "lunch",
            entryIds: ["fm-1"],
            rows: [
              {
                rowId: "r1",
                entryId: "fm-1",
                foodId: "apple",
                name: "Apple",
                amount: 100,
                basis: { kind: "grams" },
                grams: 100,
                per100g: { energy: 52, protein: 0.3 },
              },
            ],
            savedAt: 2,
            staleChoice: null,
            undone: false,
            undoneAt: null,
          },
        },
      }),
    );

    const host = mount(createElement(Providers, null, createElement(FirstMealFlow)));
    await settle();
    // Under load the result step can mount a few ticks late.
    for (let i = 0; i < 40 && !host.querySelector('[data-testid="fm-set-targets"]'); i++) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
    }
    expect(host.querySelector('[data-testid="fm-set-targets"]')?.textContent).toContain("Set my targets");
    const skipBtn = host.querySelector('[data-testid="fm-skip-account"]');
    expect(skipBtn?.textContent).toContain("Skip for now");
    expect(host.querySelector('[data-testid="fm-jump-to-meal"]')).toBeNull();

    click(skipBtn);
    await settle();
    // The step change runs through the onboarding transition, which can finish after a few ticks.
    for (let i = 0; i < 40 && host.querySelector("h1")?.textContent !== "Create your account"; i++) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
    }
    expect(host.querySelector('[data-testid="nutrition-setup"]')).toBeNull();
    // The account title is "Create your account" (Figma "Type + onboarding", slide 12). The helper subtitle is gone; the saved-meal card stays.
    expect(host.querySelector("h1")?.textContent).toBe("Create your account");
    expect(host.textContent).not.toContain("Keep your lunch");
    expect(host.textContent).toContain("Lunch · 1 food saved");
    click(host.querySelector('[data-testid="signin-skip-account"]'));
    await settle();
    const saved = loadState().state;
    expect(saved.firstMeal?.onboarding.skippedAccount).toBe(true);
    expect(saved.firstMeal?.onboarding.deferred).toBe(true);

    // Guest can also create and save custom foods directly without an auth gate.
    mount(createElement(Providers, null, createElement(CustomFoodScreen)));
    changeInput(document.querySelector<HTMLInputElement>('#custom-name')!, "Local Granola");
    changeInput(document.querySelector<HTMLInputElement>('#custom-serving')!, "50");
    changeInput(document.querySelector<HTMLInputElement>("#custom-protein")!, "6");
    click([...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Save custom food")) ?? null);

    expect(loadState().state.customFoods.some((f) => f.name === "Local Granola")).toBe(true);
  });
});

describe("Phase 1 WS 2 & 3: Compact P/C/F macros and editable timestamps", () => {
  it("formats compact macros accurately and keeps unknown values as em-dash", () => {
    expect(formatCompactMacroValue(7.04)).toBe("7g");
    expect(formatCompactMacroValue(6.44)).toBe("6.4g");
    expect(formatCompactMacroValue(12.4)).toBe("12g");
    expect(formatCompactMacroValue(0)).toBe("0g");
    expect(formatCompactMacroValue(null)).toBe("—");
    expect(formatCompactMacroValue(undefined)).toBe("—");

    const built = buildCompactMacros({ protein: 3.5, carbohydrates: 0, totalFat: null }, 200);
    expect(built.map((s) => `${s.letter} ${s.valueText}`)).toEqual(["P 7g", "C 0g", "F —"]);
  });

  it("formats and applies log time cleanly without inventing invalid times", () => {
    expect(formatLogTime(null)).toBe("");
    expect(formatLogTime(0)).toBe("");
    const ts = new Date(2026, 11, 2, 8, 14, 0, 0).getTime();
    expect(formatLogTime(ts)).toContain("8:14");
    expect(timestampToTimeInput(ts)).toBe("08:14");
    const updated = applyTimeInputToDate(ts, "2026-12-02", "19:45");
    expect(new Date(updated).getHours()).toBe(19);
    expect(new Date(updated).getMinutes()).toBe(45);
  });

  it("renders timestamp, compact macros, and edits Time logged in PortionScreen", async () => {
    const date = todayKey();
    const addedAt = new Date(2026, 11, 2, 8, 14, 0, 0).getTime();
    const customFood = {
      id: "custom-yogurt",
      name: "Plain yogurt",
      servingGrams: 100,
      perServing: { energy: 63, protein: 3.5, carbohydrates: 4.5, totalFat: 3.2 },
    };
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(
        finishedState({
          customFoods: [customFood],
          diary: [
            {
              id: "yogurt-1",
              date,
              foodId: "custom-yogurt",
              grams: 200,
              name: "Plain yogurt",
              meal: "breakfast",
              addedAt,
            },
          ],
          portion: { foodId: "custom-yogurt", meal: "breakfast", entryId: "yogurt-1", presetGrams: 200 },
        }),
      ),
    );

    const host = mount(createElement(Providers, null, createElement(DiaryScreen)));
    const row = host.querySelector(".mike-food-row");
    // The logged time is no longer its own element on the row: it lives in the row's accessible name.
    expect(host.querySelector(".mike-food-time")).toBeNull();
    expect(row?.getAttribute("aria-label")).toContain("logged at");
    expect(row?.getAttribute("aria-label")).toContain("8:14");
    // Whole grams for the logged amount, each under its macro's initial.
    expect([...host.querySelectorAll(".mike-food-row .halo-grams")].map((c) => c.textContent)).toEqual(["7\u00A0g", "9\u00A0g", "6\u00A0g"]);

    // Verify Time logged input in PortionScreen updates addedAt
    function PortionHarness() {
      const { state, dispatch } = useAppState();
      if (!state.portion) {
        return createElement(
          "button",
          {
            type: "button",
            "data-testid": "open-portion-btn",
            onClick: () =>
              dispatch({
                type: "openPortion",
                target: { foodId: "custom-yogurt", meal: "breakfast", entryId: "yogurt-1", presetGrams: 200 },
              }),
          },
          "Open",
        );
      }
      return createElement(PortionScreen);
    }
    mount(createElement(Providers, null, createElement(PortionHarness)));
    click(document.querySelector('[data-testid="open-portion-btn"]'));
    await settle();
    // The time pill opens the Meal and time sheet; its time input carries the logged time.
    click(document.querySelector('[data-testid="ql-time"]'));
    const timeInput = document.querySelector<HTMLInputElement>('[data-testid="portion-when-time-input"]');
    expect(timeInput?.value).toBe("08:14");
    changeInput(timeInput!, "10:30");
    click([...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save") ?? null);
    const savedEntry = loadState().state.diary.find((e) => e.id === "yogurt-1")!;
    expect(new Date(savedEntry.addedAt).getHours()).toBe(10);
    expect(new Date(savedEntry.addedAt).getMinutes()).toBe(30);
  });

  it("keeps QuickLogScreen rows to two lines: name, then amount and kcal (no P/C/F line)", () => {
    const date = todayKey();
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(
        finishedState({
          customFoods: [
            {
              id: "custom-eggs",
              name: "Eggs",
              servingGrams: 100,
              perServing: { energy: 143, protein: 12.6, carbohydrates: 0.7, totalFat: 9.5 },
            },
          ],
          diary: [
            {
              id: "egg-1",
              date,
              foodId: "custom-eggs",
              grams: 100,
              name: "Eggs",
              meal: "breakfast",
              addedAt: Date.now(),
            },
          ],
          quickLog: { open: true, date, meal: "lunch", selection: { kind: "none" } },
        }),
      ),
    );

    const host = mount(createElement(Providers, null, createElement(QuickLogScreen)));
    // v7 Log food row: a name and one meta line (nutrient shares, then the serving); no P/C/F macros line.
    const row = host.querySelector('[data-testid="v7-food-row"]');
    expect(row).not.toBeNull();
    expect(row?.querySelector(".v7-food-name")?.textContent).toBe("Eggs");
    expect(row?.querySelector(".mike-food-macros-line")).toBeNull();
    // The grams logged and the calories for them sit right of the text: "143 kcal" over "100 g".
    expect(row?.querySelector(".v7-food-kcal")?.textContent).toMatch(/143\s?kcal/);
    expect(row?.querySelector(".v7-food-grams")?.textContent).toMatch(/100\s?g/);
    expect(row?.querySelector('button.v7-add[aria-label="Add Eggs"]')).not.toBeNull();
    // Barcode / Search / Quick Add tabs replace the old search door with an inset scan button;
    // "Ask Mike instead" and the Photo button are gone.
    expect([...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent?.trim())).toEqual(["Barcode", "Search", "Quick Add"]);
    expect(host.querySelector('button.qla-scan[aria-label="Scan barcode"]')).toBeNull();
    expect(host.querySelector('[data-testid="ql-ask-mike"]')).toBeNull();
    expect(host.querySelector('[data-testid="ql-ask-mike-locked"]')).toBeNull();
    expect([...host.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Photo")).toBe(false);
  });
});

describe("Phase 1 WS 4 & 5: Streak opt-outs and photo removal", () => {
  it("never shows streaks in the header, and still hides the child pop-up setting when Daily streaks is switched off", () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(finishedState()));
    const host = mount(
      createElement(
        Providers,
        null,
        createElement("div", null, createElement(AppHeader, { minimal: true }), createElement(PreferencesScreen)),
      ),
    );

    // The header streak counter was removed on owner feedback: absent whatever the setting says.
    expect(host.querySelector('[data-testid="tracking-streaks"]')).toBeNull();
    // The Settings toggles still drive the child pop-up setting.
    const popupSwitch = host.querySelector('[data-testid="streak-popups-toggle"]')!;
    expect(popupSwitch.getAttribute("aria-checked")).toBe("true");
    click(popupSwitch);
    expect(isStreakPopupsEnabled()).toBe(false);

    click(host.querySelector('[data-testid="streaks-visible-toggle"]'));
    expect(isStreaksVisible()).toBe(false);
    expect(host.querySelector('[data-testid="tracking-streaks"]')).toBeNull();
    expect(host.querySelector('[data-testid="streak-popups-toggle"]')).toBeNull();

    click(host.querySelector('[data-testid="streaks-visible-toggle"]'));
    expect(isStreaksVisible()).toBe(true);
    expect(host.querySelector('[data-testid="tracking-streaks"]')).toBeNull();
    expect(host.querySelector('[data-testid="streak-popups-toggle"]')?.getAttribute("aria-checked")).toBe("false");
  });

  it("does not auto-open the commitment modal when streak pop-ups are disabled", () => {
    setStreakPopupsEnabled(false);
    expect(isStreakPopupsEnabled()).toBe(false);

    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(
        finishedState({
          diary: [{ id: "y1", date: addDays(todayKey(), -1), foodId: "apple", grams: 100, name: "Apple", meal: "breakfast", addedAt: 1 }],
        }),
      ),
    );

    let dispatchFn!: ReturnType<typeof useAppState>["dispatch"];
    function Harness() {
      dispatchFn = useAppState().dispatch;
      return createElement(TrackingStreaks);
    }

    mount(createElement(Providers, null, createElement(Harness)));
    act(() => {
      dispatchFn({
        type: "saveEntry",
        entry: { id: "t1", date: todayKey(), foodId: "apple", grams: 100, name: "Apple", meal: "breakfast", addedAt: Date.now() },
      });
    });
    expect(document.querySelector('[data-testid="streak-commitment-modal"]')).toBeNull();
  });

  it("removes Snap meal photo from SearchScreen while keeping Scan barcode button", () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(
        finishedState({
          search: { open: true, query: "apple", tab: "all", meal: "breakfast" },
        }),
      ),
    );

    const host = mount(createElement(Providers, null, createElement(SearchScreen)));
    expect(host.querySelector('[data-testid="search-photo-estimate"]')).toBeNull();
    expect(host.textContent).not.toContain("Snap meal photo");
    expect(host.querySelector('[aria-label="Scan barcode"]')).not.toBeNull();
  });
});
