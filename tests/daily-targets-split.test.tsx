/* Daily targets (More > Daily targets): the calorie goal and the macro split.
 * profile.macroSplit stays the single source; Today reads it through estimateNutritionTargets. */
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DailyTargetsScreen } from "../src/components/nutrition-setup/DailyTargetsScreen";
import { PreferencesScreen } from "../src/components/PreferencesScreen";
import { DiaryScreen } from "../src/components/DiaryScreen";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { loadProfile, saveProfile, type NutritionProfile } from "../src/lib/nutrientReference";
import { estimateNutritionTargets } from "../src/lib/nutritionTargets";
import {
  convertDraft,
  draftFromShares,
  evaluateEditor,
  presetIdFor,
  settleFat,
} from "../src/components/nutrition-setup/dailyTargetsModel";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MANUAL_2000: NutritionProfile = { calorieMode: "manual", manualCalories: 2000 };

let mounted: { root: Root; host: HTMLElement } | undefined;
function mount(node: ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(createElement(UndoToastProvider, null, createElement(AuthProvider, null, createElement(AppStateProvider, null, node)))));
  mounted = { root, host };
  return host;
}

const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const click = (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  act(() => (el as HTMLElement).click());
};
function type(testId: string, value: string) {
  const input = q(testId) as HTMLInputElement;
  expect(input).toBeTruthy();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const storedSplit = () => loadProfile().profile.macroSplit;
const gramsText = () => ["protein", "carbohydrates", "totalFat"].map((key) => q(`dt-macro-${key}`)?.textContent ?? "");
function screen(props: Partial<{ onClose: () => void; onOpenGoals: () => void }> = {}) {
  return mount(createElement(DailyTargetsScreen, { onClose: props.onClose ?? (() => undefined), onOpenGoals: props.onOpenGoals ?? (() => undefined) }));
}
function openCustom() {
  click(q("dt-open-presets"));
  click(q("dt-preset-custom"));
}

beforeEach(() => {
  window.localStorage.clear();
  saveProfile(MANUAL_2000);
});
afterEach(() => {
  vi.useRealTimers();
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.host.remove();
    mounted = undefined;
  }
  document.body.innerHTML = "";
});

describe("More rows", () => {
  it("Daily targets opens the new screen; Nutrient references is no longer on Profile", () => {
    mount(createElement(PreferencesScreen));
    const rows = Array.from(document.querySelectorAll("button.mo-row"));
    const titles = rows.map((row) => row.querySelector(".mo-row-title")?.textContent);
    expect(titles).toContain("Daily targets");
    // The old-UI Nutrient references page stays reachable from Nutrients and Charts, not from Profile.
    expect(titles).not.toContain("Nutrient references");
    expect(q("open-reference-settings")).toBeNull();
    expect(titles).not.toContain("Daily Targets");
    // More's Daily targets row shows the macro split with its colour dots and the calorie goal.
    expect(q("more-targets-line")?.textContent).toContain("· 2,000 kcal");

    click(q("open-daily-targets"));
    expect(document.querySelector("h1")?.textContent).toBe("Daily targets");
    expect(q("dt-calorie-goal")?.textContent).toContain("2,000 kcal");
  });
});

describe("summary and presets", () => {
  it("shows the calorie goal and the default split as grams and percents", () => {
    screen();
    expect(q("dt-calorie-goal")?.textContent).toContain("Your own goal");
    expect(gramsText()).toEqual(["Protein100 g20%", "Carbs247 g50%", "Fat68 g30%"]);
    expect(q("dt-open-presets")?.textContent).toContain("Balanced");
    expect((q("dt-reset") as HTMLButtonElement).disabled).toBe(true);
  });

  it("with no profile the split works against the general 2,000 kcal reference", () => {
    window.localStorage.clear();
    screen();
    expect(q("dt-calorie-goal")?.textContent).toContain("General reference");
    expect(q("dt-calorie-goal")?.textContent).toContain("2,000 kcal");
    expect(gramsText()[0]).toContain("100 g");
  });

  it("selecting a preset applies it right away; the default is stored as no split", () => {
    screen();
    click(q("dt-open-presets"));
    expect(q("dt-preset-balanced")?.getAttribute("aria-checked")).toBe("true");
    expect(q("dt-preset-balanced")?.textContent).toContain("Default");

    click(q("dt-preset-higher-protein"));
    expect(q("dt-preset-higher-protein")?.getAttribute("aria-checked")).toBe("true");
    expect(q("dt-preset-balanced")?.getAttribute("aria-checked")).toBe("false");
    expect(storedSplit()).toEqual({ protein: 0.25, carbohydrates: 0.45, totalFat: 0.3 });

    click(q("dt-preset-lower-fat"));
    expect(storedSplit()).toEqual({ protein: 0.25, carbohydrates: 0.5, totalFat: 0.25 });

    // Balanced equals the goal's own split (maintain), so nothing is stored.
    click(q("dt-preset-balanced"));
    expect(storedSplit()).toBeUndefined();
    expect(q("dt-preset-balanced")?.getAttribute("aria-checked")).toBe("true");
  });

  it("detects the current preset from the effective split; anything else is Custom", () => {
    expect(presetIdFor({ protein: 25, carbohydrates: 45, totalFat: 30 })).toBe("higher-protein");
    expect(presetIdFor({ protein: 28, carbohydrates: 45, totalFat: 27 })).toBe("custom");

    saveProfile({ ...MANUAL_2000, macroSplit: { protein: 0.25, carbohydrates: 0.5, totalFat: 0.25 } });
    screen();
    expect(q("dt-open-presets")?.textContent).toContain("Lower fat");
    act(() => mounted!.root.unmount());
    mounted!.host.remove();
    saveProfile({ ...MANUAL_2000, macroSplit: { protein: 0.28, carbohydrates: 0.45, totalFat: 0.27 } });
    screen();
    expect(q("dt-open-presets")?.textContent).toContain("Custom");
    click(q("dt-open-presets"));
    expect(q("dt-preset-custom")?.getAttribute("aria-checked")).toBe("true");
    expect(q("dt-preset-custom")?.textContent).toContain("28%");
  });
});

describe("custom editor", () => {
  it("round-trips 28/45/27 as 140/225/60 g at 2,000 kcal", () => {
    const grams = draftFromShares({ protein: 0.28, carbohydrates: 0.45, totalFat: 0.27 }, "g", 2000);
    expect(grams).toEqual({ protein: "140", carbohydrates: "225", totalFat: "60" });
    expect(convertDraft(grams, "g", "pct", 2000)).toEqual({ protein: "28", carbohydrates: "45", totalFat: "27" });
    const state = evaluateEditor(grams, "g", 2000);
    expect(state.canSave).toBe(true);
    expect(state.shares).toEqual({ protein: 0.28, carbohydrates: 0.45, totalFat: 0.27 });
  });

  it("opens in grams that already add up to the goal, and an untouched default stays the default", () => {
    screen();
    openCustom();
    expect(q("dt-unit-g")?.getAttribute("aria-checked")).toBe("true");
    expect(q("dt-sub-protein")?.textContent).toBe("100 g × 4 kcal = 400 kcal");
    expect(q("dt-sub-carbohydrates")?.textContent).toBe("247 g × 4 kcal = 988 kcal");
    expect(q("dt-sub-totalFat")?.textContent).toBe("68 g × 9 kcal = 612 kcal");
    expect(q("dt-total-value")?.textContent).toBe("2,000 of 2,000 kcal");
    // Switching units keeps 20/50/30, not the 20/49/31 the whole grams come to.
    click(q("dt-unit-pct"));
    expect(["protein", "carbohydrates", "totalFat"].map((k) => (q(`dt-input-${k}`) as HTMLInputElement).value)).toEqual(["20", "50", "30"]);
    expect(q("dt-sub-totalFat")?.textContent).toBe("68 g · 612 kcal");
    click(q("dt-unit-g"));
    click(q("dt-save"));
    expect(storedSplit()).toBeUndefined();
  });

  it("fat settles on an amount the other two can balance when the entry is finished", () => {
    expect(settleFat("67", 2000)).toBe("68");
    expect(settleFat("66", 2000)).toBe("68");
    expect(settleFat("60", 2000)).toBe("60");
    expect(settleFat("5", 2000)).toBe("5"); // out of range: left for the message
    expect(settleFat("", 2000)).toBe("");
    screen();
    openCustom();
    const input = q("dt-input-totalFat") as HTMLInputElement;
    act(() => input.focus());
    type("dt-input-totalFat", "71");
    act(() => input.blur());
    expect(input.value).toBe("72");
    type("dt-input-carbohydrates", "238");
    expect(q("dt-total-value")?.textContent).toBe("2,000 of 2,000 kcal");
    click(q("dt-save"));
    expect(gramsText().map((text) => text.match(/\d+ g/)?.[0])).toEqual(["100 g", "238 g", "72 g"]);
    const today = estimateNutritionTargets(loadProfile().profile)!;
    expect([today.protein, today.carbohydrates, today.totalFat]).toEqual([100, 238, 72]);
  });

  it("free entry in % mode: other fields stay as typed, 92% shows the chip, Save stays disabled until 100%", () => {
    saveProfile({ ...MANUAL_2000, macroSplit: { protein: 0.28, carbohydrates: 0.45, totalFat: 0.27 } });
    screen();
    openCustom();
    expect(q("dt-unit-g")?.getAttribute("aria-checked")).toBe("true");
    expect(q("dt-total-value")?.textContent).toBe("2,000 of 2,000 kcal");
    expect(q("dt-match")?.textContent).toBe("Matches your 2,000 kcal goal");
    expect((q("dt-save") as HTMLButtonElement).disabled).toBe(false);

    click(q("dt-unit-pct"));
    expect((q("dt-input-protein") as HTMLInputElement).value).toBe("28");
    expect(q("dt-sub-protein")?.textContent).toBe("140 g · 560 kcal");
    type("dt-input-carbohydrates", "37");
    // No auto-rebalance: protein and fat are untouched.
    expect((q("dt-input-protein") as HTMLInputElement).value).toBe("28");
    expect((q("dt-input-totalFat") as HTMLInputElement).value).toBe("27");
    expect(q("dt-chip")?.textContent).toBe("Adds up to 92%, 8% left");
    expect(q("dt-total-value")?.textContent).toBe("92% · 1,840 kcal");
    expect((q("dt-save") as HTMLButtonElement).disabled).toBe(true);
    expect(q("dt-chip")?.closest("[aria-live]")?.getAttribute("aria-live")).toBe("polite");

    type("dt-input-carbohydrates", "45");
    expect(q("dt-chip")).toBeNull();
    expect((q("dt-save") as HTMLButtonElement).disabled).toBe(false);
    type("dt-input-carbohydrates", "50");
    expect(q("dt-chip")?.textContent).toBe("Adds up to 105%, 5% over");
  });

  it("free entry in g mode: 1,840 kcal shows the kcal chip", () => {
    saveProfile({ ...MANUAL_2000, macroSplit: { protein: 0.28, carbohydrates: 0.45, totalFat: 0.27 } });
    screen();
    openCustom();
    type("dt-input-carbohydrates", "185");
    expect((q("dt-input-protein") as HTMLInputElement).value).toBe("140");
    expect(q("dt-sub-carbohydrates")?.textContent).toBe("185 g × 4 kcal = 740 kcal");
    expect(q("dt-chip")?.textContent).toBe("Adds up to 1,840 kcal, 160 kcal left");
    expect(q("dt-total-value")?.textContent).toBe("1,840 of 2,000 kcal");
    expect((q("dt-save") as HTMLButtonElement).disabled).toBe(true);
  });

  it("each macro stays within 5 to 90%, with an inline message and Save disabled", () => {
    saveProfile({ ...MANUAL_2000, macroSplit: { protein: 0.28, carbohydrates: 0.45, totalFat: 0.27 } });
    screen();
    openCustom();
    click(q("dt-unit-pct"));
    type("dt-input-protein", "3");
    type("dt-input-carbohydrates", "70");
    expect(q("dt-error-protein")?.textContent).toBe("Protein can be 5 to 90%.");
    expect(q("dt-total-value")?.textContent).toContain("100%");
    expect((q("dt-save") as HTMLButtonElement).disabled).toBe(true);
    type("dt-input-protein", "95");
    expect(q("dt-error-protein")?.textContent).toBe("Protein can be 5 to 90%.");
    type("dt-input-protein", "28");
    type("dt-input-carbohydrates", "45");
    expect(q("dt-error-protein")).toBeNull();
    expect((q("dt-save") as HTMLButtonElement).disabled).toBe(false);

    click(q("dt-unit-g"));
    type("dt-input-totalFat", "5");
    expect(q("dt-error-totalFat")?.textContent).toBe("Fat can be 12 to 200 g.");
    expect(document.querySelector('[aria-label="Fat grams"]')).toBeTruthy();
    expect(document.querySelector('[aria-label="Protein grams"]')).toBeTruthy();
  });

  it("Save stores the split on profile.macroSplit; a split equal to the goal's own is stored as none", () => {
    screen();
    openCustom();
    click(q("dt-unit-pct"));
    type("dt-input-protein", "28");
    type("dt-input-carbohydrates", "45");
    type("dt-input-totalFat", "27");
    expect((q("dt-save") as HTMLButtonElement).disabled).toBe(false);
    click(q("dt-save"));
    expect(storedSplit()).toEqual({ protein: 0.28, carbohydrates: 0.45, totalFat: 0.27 });
    expect(q("dt-open-presets")?.textContent).toContain("Custom");
    expect(gramsText()).toEqual(["Protein140 g28%", "Carbs225 g45%", "Fat60 g27%"]);

    // Typing the goal's own split (20/50/30) and saving stores nothing.
    openCustom();
    click(q("dt-unit-pct"));
    type("dt-input-protein", "20");
    type("dt-input-carbohydrates", "50");
    type("dt-input-totalFat", "30");
    click(q("dt-save"));
    expect(storedSplit()).toBeUndefined();
    expect(q("dt-open-presets")?.textContent).toContain("Balanced");
  });

  it("the toggle is a radiogroup and the fields are labelled", () => {
    saveProfile({ ...MANUAL_2000, macroSplit: { protein: 0.28, carbohydrates: 0.45, totalFat: 0.27 } });
    screen();
    openCustom();
    expect(document.querySelector('[role="radiogroup"][aria-label="Enter macros as"]')).toBeTruthy();
    click(q("dt-unit-pct"));
    expect(document.querySelector('[aria-label="Protein percent"]')).toBeTruthy();
    expect(document.querySelector('[aria-label="Carbs percent"]')).toBeTruthy();
    expect(document.querySelector('[aria-label="Fat percent"]')).toBeTruthy();
  });
});

describe("reset with Undo", () => {
  it("clears the override with no confirm, shows Targets reset for 5 s, and Undo restores it exactly", () => {
    vi.useFakeTimers();
    saveProfile({ ...MANUAL_2000, macroSplit: { protein: 0.28, carbohydrates: 0.45, totalFat: 0.27 } });
    screen();
    const reset = q("dt-reset") as HTMLButtonElement;
    expect(reset.disabled).toBe(false);
    click(reset);
    expect(storedSplit()).toBeUndefined();
    expect(gramsText()).toEqual(["Protein100 g20%", "Carbs247 g50%", "Fat68 g30%"]);
    expect((q("dt-reset") as HTMLButtonElement).disabled).toBe(true);
    expect(document.body.textContent).toContain("Targets reset");

    const undo = Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "Undo");
    expect(undo).toBeTruthy();
    act(() => { vi.advanceTimersByTime(4000); });
    expect(document.body.textContent).toContain("Targets reset");
    click(undo);
    expect(storedSplit()).toEqual({ protein: 0.28, carbohydrates: 0.45, totalFat: 0.27 });
    expect(gramsText()).toEqual(["Protein140 g28%", "Carbs225 g45%", "Fat60 g27%"]);
  });

  it("after 5 s the toast is gone and the reset is final", () => {
    vi.useFakeTimers();
    saveProfile({ ...MANUAL_2000, macroSplit: { protein: 0.25, carbohydrates: 0.45, totalFat: 0.3 } });
    screen();
    click(q("dt-reset"));
    act(() => { vi.advanceTimersByTime(6000); });
    expect(Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "Undo")).toBeUndefined();
    expect(storedSplit()).toBeUndefined();
  });
});

describe("phase G regressions: what the sim pass reported", () => {
  it("a saved custom split is still there after leaving the screen and reopening it", () => {
    screen();
    openCustom();
    click(q("dt-unit-pct"));
    type("dt-input-protein", "30");
    type("dt-input-carbohydrates", "40");
    type("dt-input-totalFat", "30");
    click(q("dt-save"));
    expect(storedSplit()).toEqual({ protein: 0.3, carbohydrates: 0.4, totalFat: 0.3 });
    act(() => mounted!.root.unmount());
    mounted!.host.remove();
    mounted = undefined;
    screen();
    expect(q("dt-open-presets")?.textContent).toContain("Custom");
    expect(gramsText()).toEqual(["Protein150 g30%", "Carbs197 g40%", "Fat68 g30%"]);
  });

  it("Reset then Undo restores a preset split (Higher protein), not the default", () => {
    vi.useFakeTimers();
    screen();
    click(q("dt-open-presets"));
    click(q("dt-preset-higher-protein"));
    const higher = storedSplit();
    expect(higher).toBeTruthy();
    click(Array.from(document.querySelectorAll("button.mo-back")).find((b) => b.textContent === "Daily targets"));
    click(q("dt-reset"));
    expect(storedSplit()).toBeUndefined();
    click(Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "Undo"));
    expect(storedSplit()).toEqual(higher);
  });
});

describe("Today follows the one stored split", () => {
  it("changing the split on the screen changes the targets Today shows", () => {
    mount(createElement("div", null, createElement(DiaryScreen), createElement(DailyTargetsScreen, { onClose: () => undefined, onOpenGoals: () => undefined })));
    const goals = () => Array.from(document.querySelectorAll(".today-macro-goal")).map((el) => el.textContent?.trim());
    expect(goals()).toEqual(["/ 100 g", "/ 247 g", "/ 68 g"]);

    openCustom();
    click(q("dt-unit-pct"));
    type("dt-input-protein", "28");
    type("dt-input-carbohydrates", "45");
    type("dt-input-totalFat", "27");
    click(q("dt-save"));
    expect(goals()).toEqual(["/ 140 g", "/ 225 g", "/ 60 g"]);

    // One source: the estimate every surface reads gives the same grams.
    const targets = estimateNutritionTargets(loadProfile().profile)!;
    expect([targets.protein, targets.carbohydrates, targets.totalFat].map(Math.round)).toEqual([140, 225, 60]);

    click(q("dt-reset"));
    expect(goals()).toEqual(["/ 100 g", "/ 247 g", "/ 68 g"]);
  });

  it("a profile-less person's split also reaches Today (general 2,000 kcal reference)", () => {
    window.localStorage.clear();
    mount(createElement("div", null, createElement(DiaryScreen), createElement(DailyTargetsScreen, { onClose: () => undefined, onOpenGoals: () => undefined })));
    click(q("dt-open-presets"));
    click(q("dt-preset-higher-protein"));
    expect(loadProfile().profile.macroSplit).toEqual({ protein: 0.25, carbohydrates: 0.45, totalFat: 0.3 });
    const goals = Array.from(document.querySelectorAll(".today-macro-goal")).map((el) => el.textContent?.trim());
    expect(goals).toEqual(["/ 125 g", "/ 222 g", "/ 68 g"]);
  });
});
