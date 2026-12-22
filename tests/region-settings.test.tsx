/* Settings › Region: the row on Profile, the searchable sheet, persistence,
 * cross-tab storage events, the override reaching the label rendering, and
 * Train's unit follow rule through the real TrainingProvider. */
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PreferencesScreen } from "../src/components/PreferencesScreen";
import { NutritionInServing } from "../src/components/NutritionInServing";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { TrainingProvider } from "../src/components/train/TrainingContext";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import { DEFAULT_INCREMENTS } from "../src/lib/coach/rules";
import { initialTraining } from "../src/lib/train/workout";
import { REGION_STORAGE_KEY, regionOverride, setRegionOverride } from "../src/lib/region";
import { appLabelRegion } from "../src/lib/labelRegion";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { root: Root; host: HTMLElement } | undefined;

function mount(node: ReactNode, withTraining = false): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const tree = withTraining
    ? createElement(AuthProvider, null,
        createElement(PremiumProvider, null,
          createElement(AppStateProvider, null,
            createElement(TrainingProvider, { suspended: true }, node))))
    : createElement(UndoToastProvider, null,
        createElement(AuthProvider, null,
          createElement(AppStateProvider, null, node)));
  act(() => root.render(tree));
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

function mockLanguage(language: string) {
  Object.defineProperty(navigator, "language", { value: language, configurable: true });
  Object.defineProperty(navigator, "languages", { value: language ? [language] : [], configurable: true });
}

/** Store a training state whose settings carry the given unit. */
function storeTraining(unit: "kg" | "lb") {
  const base = initialTraining();
  window.localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify({
    ...base,
    settings: { ...base.settings, unit, increments: DEFAULT_INCREMENTS[unit] },
  }));
}

const storedTraining = () => JSON.parse(window.localStorage.getItem(COACH_STORAGE_KEY)!);

beforeEach(() => {
  window.localStorage.clear();
  mockLanguage("en-GB");
});

afterEach(() => {
  vi.restoreAllMocks();
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.host.remove();
    mounted = undefined;
  }
  document.body.innerHTML = "";
  window.localStorage.clear();
});

describe("the Region row", () => {
  it("shows the detected country name with an Automatic detail", () => {
    mount(createElement(PreferencesScreen));
    const row = q("open-region");
    expect(row).toBeTruthy();
    expect(row!.textContent).toContain("Region");
    expect(row!.textContent).toContain("United Kingdom");
    expect(row!.textContent).toContain("Automatic");
  });

  it("shows the override country once one is stored", () => {
    setRegionOverride("FR");
    mount(createElement(PreferencesScreen));
    const row = q("open-region")!;
    expect(row.textContent).toContain("France");
    expect(row.textContent).not.toContain("Automatic");
  });

  it("ignores an invalid stored value", () => {
    window.localStorage.setItem(REGION_STORAGE_KEY, "XX");
    mount(createElement(PreferencesScreen));
    expect(regionOverride()).toBeNull();
    expect(q("open-region")!.textContent).toContain("United Kingdom");
    expect(q("open-region")!.textContent).toContain("Automatic");
  });

  it("updates when another tab changes the override (storage event)", () => {
    mount(createElement(PreferencesScreen));
    expect(q("open-region")!.textContent).toContain("United Kingdom");
    act(() => {
      window.localStorage.setItem(REGION_STORAGE_KEY, "DE");
      const event = new Event("storage");
      Object.defineProperty(event, "key", { value: REGION_STORAGE_KEY });
      window.dispatchEvent(event);
    });
    expect(q("open-region")!.textContent).toContain("Germany");
  });
});

describe("the region sheet", () => {
  it("opens with Automatic first, then a searchable list of countries", () => {
    mount(createElement(PreferencesScreen));
    click(q("open-region"));
    expect(q("pref-region-sheet")).toBeTruthy();
    const automatic = q("mo-region-auto")!;
    expect(automatic.textContent).toContain("Automatic (Detected: United Kingdom)");
    expect(q("mo-region-DE")).toBeTruthy();
    expect(q("mo-region-FR")).toBeTruthy();
    // Searching filters the list by localized name.
    type("mo-region-search", "germ");
    expect(q("mo-region-DE")).toBeTruthy();
    expect(q("mo-region-FR")).toBeNull();
    type("mo-region-search", "");
    expect(q("mo-region-FR")).toBeTruthy();
  });

  it("checks the current choice", () => {
    setRegionOverride("DE");
    mount(createElement(PreferencesScreen));
    click(q("open-region"));
    expect(q("mo-region-DE")!.getAttribute("aria-pressed")).toBe("true");
    expect(q("mo-region-auto")!.getAttribute("aria-pressed")).toBe("false");
  });

  it("stores the chosen country, closes the sheet and updates the row", () => {
    mount(createElement(PreferencesScreen));
    click(q("open-region"));
    click(q("mo-region-DE"));
    expect(window.localStorage.getItem(REGION_STORAGE_KEY)).toBe("DE");
    expect(q("pref-region-sheet")).toBeNull();
    expect(q("open-region")!.textContent).toContain("Germany");
    expect(appLabelRegion()).toBe("EU");
  });

  it("returns to Automatic, clearing the override", () => {
    setRegionOverride("DE");
    mount(createElement(PreferencesScreen));
    click(q("open-region"));
    click(q("mo-region-auto"));
    expect(window.localStorage.getItem(REGION_STORAGE_KEY)).toBeNull();
    expect(regionOverride()).toBeNull();
    expect(q("open-region")!.textContent).toContain("Automatic");
  });

  it("explains what the region changes and that Mike never uses location", () => {
    mount(createElement(PreferencesScreen));
    click(q("open-region"));
    expect(q("pref-region-sheet")!.textContent).toContain("Mike never uses your location.");
  });
});

describe("the override reaches the label rendering", () => {
  const scaled = { energy: 100, protein: 4, carbohydrates: 17, totalFat: 3, fiber: 2.5, sugar: 3, sodium: 42.5 };
  const per100g = { energy: 200, protein: 8, carbohydrates: 34, totalFat: 6, fiber: 5, sugar: 6, sodium: 85 };

  it("NutritionInServing follows the device with no override and the override when set", () => {
    mockLanguage("en-US");
    let host = mount(createElement(NutritionInServing, { scaled, per100g }));
    expect(host.querySelector("[data-testid='nutrition-in-serving']")!.getAttribute("data-region")).toBe("US");
    act(() => mounted!.root.unmount());
    mounted.host.remove();
    mounted = undefined;

    setRegionOverride("DE");
    host = mount(createElement(NutritionInServing, { scaled, per100g }));
    expect(host.querySelector("[data-testid='nutrition-in-serving']")!.getAttribute("data-region")).toBe("EU");
  });

  it("keeps an explicit region prop winning over the override", () => {
    setRegionOverride("DE");
    const host = mount(createElement(NutritionInServing, { scaled, per100g, region: "US" }));
    expect(host.querySelector("[data-testid='nutrition-in-serving']")!.getAttribute("data-region")).toBe("US");
  });
});

describe("Train's unit follow rule", () => {
  it("moves a first-run unit to the new region's default with its increments", () => {
    mockLanguage("en-US");
    storeTraining("lb");
    mount(createElement(PreferencesScreen), true);
    const before = storedTraining();
    click(q("open-region"));
    click(q("mo-region-DE"));
    const after = storedTraining();
    expect(after.settings.unit).toBe("kg");
    expect(after.settings.increments).toEqual(DEFAULT_INCREMENTS.kg);
    // Nothing but the settings moved: sessions and plans are untouched.
    expect(after.sessions).toEqual(before.sessions);
    expect(after.plans).toEqual(before.plans);
  });

  it("keeps a stored unit that differs from the old region's default (an explicit choice)", () => {
    mockLanguage("en-US");
    storeTraining("kg");
    mount(createElement(PreferencesScreen), true);
    click(q("open-region"));
    click(q("mo-region-DE"));
    expect(storedTraining().settings.unit).toBe("kg");
  });

  it("moves the unit back when the override returns to Automatic", () => {
    mockLanguage("en-US");
    storeTraining("lb");
    mount(createElement(PreferencesScreen), true);
    click(q("open-region"));
    click(q("mo-region-DE"));
    expect(storedTraining().settings.unit).toBe("kg");
    click(q("open-region"));
    click(q("mo-region-auto"));
    expect(storedTraining().settings.unit).toBe("lb");
    expect(storedTraining().settings.increments).toEqual(DEFAULT_INCREMENTS.lb);
  });
});
