/* More/You pass (Figma 297:5706): More's groups and identity card, You's typed weight, Apple Health's read
 * switches, and the top bar's Back once the large title has scrolled away. */
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PreferencesScreen } from "../src/components/PreferencesScreen";
import { AppleHealthSettings } from "../src/components/more/AppleHealthSettings";
import { MoPageHead } from "../src/components/more/MoreUi";
import { AppHeader } from "../src/components/AppShell";
import { UndoToastProvider } from "../src/components/motion/UndoToast";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { loadProfile, saveProfile } from "../src/lib/nutrientReference";
import { loadManualWeightLog } from "../src/lib/bodyMetrics";
import { loadUnitSystem, saveUnitSystem } from "../src/components/nutrition-setup/units";
import { APPLE_HEALTH_ENABLED_KEY, APPLE_HEALTH_PLUGIN_NAME } from "../src/lib/appleHealth";
import { isAppleHealthReadOn } from "../src/lib/appleHealthReads";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

beforeEach(() => {
  localStorage.clear();
  saveProfile({ firstName: "Alex", calorieMode: "manual", manualCalories: 2000, weightKg: 78.02 });
  saveUnitSystem("imperial");
});
afterEach(() => {
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.host.remove();
    mounted = undefined;
  }
  document.body.innerHTML = "";
});

describe("More", () => {
  it("Profile is minimal: the identity card, six groups in order, and none of the removed rows", () => {
    mount(createElement(PreferencesScreen));
    expect(document.querySelector("h1")?.textContent).toBe("Profile");
    expect(q("more-identity-name")?.textContent).toBe("Alex");
    // The stats strip (streak, kcal goal, weight) repeated the header streak, Daily targets and You: gone.
    expect(q("more-stat-kcal")).toBeNull();
    expect(q("more-stat-weight")).toBeNull();
    const labels = Array.from(document.querySelectorAll(".mo-label")).map((n) => n.textContent);
    expect(labels).toEqual(["Goals and health", "Reminders and streaks", "App", "Mike Premium", "Account and data", "Help"]);
    const titles = Array.from(document.querySelectorAll(".mo-row-title")).map((n) => n.textContent);
    for (const removed of ["Today page", "Intro tour", "Nutrient references"]) expect(titles).not.toContain(removed);
    expect(q("more-other-settings")).toBeNull();
    expect(q("open-today-layout")).toBeNull();
    expect(document.body.textContent).not.toContain("Foods to avoid");
    expect(document.body.textContent).not.toMatch(/\bDiet\b/);
    // Macro colours stay Mike's: protein, carbs, fat.
    expect(Array.from(document.querySelectorAll(".mo-dot")).map((d) => d.getAttribute("data-macro"))).toEqual(["protein", "carbs", "fat"]);
    expect(q("more-version")?.textContent).toMatch(/^Mike/);
    expect(q("more-footer")?.textContent).not.toContain("Thanks for logging with Mike.");
    // No all-caps labels.
    for (const label of labels) expect(label).not.toBe(label?.toUpperCase());
  });

  it("toggles are switches, and the Day resets at sheet chooses in one tap", () => {
    mount(createElement(PreferencesScreen));
    const sound = q("sound-effects-toggle")!;
    expect(sound.getAttribute("role")).toBe("switch");
    const before = sound.getAttribute("aria-checked");
    click(sound);
    expect(q("sound-effects-toggle")?.getAttribute("aria-checked")).not.toBe(before);

    click(q("pref-day-cutoff-row"));
    expect(q("pref-day-cutoff-sheet")).not.toBeNull();
    click(q("mo-choice-2"));
    expect(q("pref-day-cutoff-sheet")).toBeNull();
    expect(q("pref-day-cutoff-row")?.textContent).toContain("2 AM");
  });

  it("the identity card opens You; You's Back returns to More", () => {
    mount(createElement(PreferencesScreen));
    click(q("more-identity"));
    expect(q("you-screen")).not.toBeNull();
    expect(q("you-food")?.textContent).toContain("Foods to avoid");
    click(q("you-screen")!.querySelector('[data-testid="mo-back"]'));
    expect(q("more-screen")).not.toBeNull();
  });

  it("a pushed page opens at its top, and Back returns More to where it was scrolled", () => {
    mount(createElement("div", { className: "scroll-viewport" }, createElement(PreferencesScreen)));
    const scroller = document.querySelector<HTMLElement>(".scroll-viewport")!;
    scroller.scrollTop = 480;
    click(q("open-data-export"));
    expect(q("data-export-panel")).not.toBeNull();
    expect(scroller.scrollTop).toBe(0);
    click(q("data-export-panel")!.querySelector('[data-testid="mo-back"]'));
    expect(q("more-screen")).not.toBeNull();
    expect(scroller.scrollTop).toBe(480);
  });
});

describe("You: typed weight", () => {
  it("saves a typed weight to the weight log and the profile, and switching to kg converts the number", () => {
    mount(createElement(PreferencesScreen));
    click(q("more-identity"));
    click(q("you-weight-row"));
    expect(q("you-weight-sheet")).not.toBeNull();
    type("mo-field-input", "170.0");
    click(q("mo-sheet-save"));
    expect(q("you-weight-sheet")).toBeNull();
    expect(q("you-weight-row")?.textContent).toContain("170.0 lb");
    expect(loadManualWeightLog()[0]?.kg).toBeCloseTo(77.11, 1);
    expect(loadProfile().profile.weightKg).toBeCloseTo(77.11, 1);

    click(q("you-weight-row"));
    const select = q("mo-unit-select") as HTMLSelectElement;
    act(() => {
      select.value = "kg";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect((q("mo-field-input") as HTMLInputElement).value).toBe("77.1");
    click(q("mo-sheet-save"));
    expect(loadUnitSystem()).toBe("metric");
  });

  it("an out-of-range weight is refused in place, with no confirm prompt", () => {
    mount(createElement(PreferencesScreen));
    click(q("more-identity"));
    click(q("you-weight-row"));
    type("mo-field-input", "4000");
    click(q("mo-sheet-save"));
    expect(q("mo-sheet-error")).not.toBeNull();
    expect(q("you-weight-sheet")).not.toBeNull();
    expect(loadManualWeightLog()).toHaveLength(0);
  });
});

describe("Apple Health settings", () => {
  it("lists Weight, Height, Active energy and Sleep as reads, in the Figma order (303:6815)", () => {
    mount(createElement(AppleHealthSettings, { onBack: () => undefined }));
    const ids = [...document.querySelectorAll('[data-testid^="health-read-"]')].map((el) => el.getAttribute("data-testid"));
    expect(ids).toEqual(["health-read-weight", "health-read-height", "health-read-energy", "health-read-sleep"]);
    expect(q("health-read-height")?.querySelector('[data-icon="user"]')).not.toBeNull();
    expect(q("health-read-weight")?.querySelector('[data-icon="weight"]')).not.toBeNull();
  });

  it("offers the workout switch only with the new iOS bridge", async () => {
    const cap = window as unknown as { Capacitor?: unknown };
    cap.Capacitor = { getPlatform: () => "ios", Plugins: { MikeHealth: { availability: async () => ({ available: true }), recentWorkouts: vi.fn() } } };
    try {
      localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
      await act(async () => { mount(createElement(AppleHealthSettings, { onBack: () => undefined })); });
      click(q("health-read-workouts"));
      expect(isAppleHealthReadOn("workouts")).toBe(false);
    } finally { delete cap.Capacitor; }
  });

  it("You fills in a missing height from Apple Health", async () => {
    const latestHeight = vi.fn(async () => ({ cm: 177.8, recordedAtIso: "2026-12-01T08:00:00.000Z" }));
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      getPlatform: () => "ios",
      Plugins: { [APPLE_HEALTH_PLUGIN_NAME]: { latestHeight, availability: async () => ({ available: true }) } },
    };
    try {
      localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
      mount(createElement(PreferencesScreen));
      click(q("more-identity"));
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      expect(latestHeight).toHaveBeenCalledTimes(1);
      expect(q("you-height-row")?.textContent).not.toContain("Add");
    } finally {
      delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    }
  });

  it("read switches are off and disabled until Apple Health is connected", () => {
    mount(createElement(AppleHealthSettings, { onBack: () => undefined }));
    const weight = q("health-read-weight") as HTMLButtonElement;
    expect(weight.getAttribute("aria-checked")).toBe("false");
    expect(weight.disabled).toBe(true);
  });

  it("when connected, turning Weight off stops Mike reading weight", async () => {
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      getPlatform: () => "ios",
      Plugins: { [APPLE_HEALTH_PLUGIN_NAME]: { availability: async () => ({ available: true }) } },
    };
    try {
      localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
      mount(createElement(AppleHealthSettings, { onBack: () => undefined }));
      await act(async () => { await Promise.resolve(); });
      expect(q("apple-health-connected")).not.toBeNull();
      const weight = q("health-read-weight") as HTMLButtonElement;
      expect(weight.disabled).toBe(false);
      expect(weight.getAttribute("aria-checked")).toBe("true");
      click(weight);
      expect(isAppleHealthReadOn("weight")).toBe(false);
      expect(q("health-read-weight")?.getAttribute("aria-checked")).toBe("false");
      expect(isAppleHealthReadOn("sleep")).toBe(true);
    } finally {
      delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    }
  });
});

describe("Top bar Back on More pages", () => {
  it("takes the avatar's place from the start, and the bar's title waits for the large one to scroll away", () => {
    let backs = 0;
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const scroller = () => host.querySelector<HTMLElement>(".scroll-viewport")!;
    act(() => root.render(
      createElement(AppStateProvider, null,
        createElement(AppHeader, { minimal: true }),
        createElement("div", { className: "scroll-viewport" },
          createElement(MoPageHead, { title: "More", onBack: () => { backs += 1; } }),
        ),
      ),
    ));
    expect(host.querySelector('[data-testid="header-profile-avatar"]')).toBeNull();
    expect(host.querySelector("header.ms-header")?.getAttribute("data-compact-back")).toBe("true");
    const back = host.querySelector<HTMLButtonElement>('[data-testid="header-back"]')!;
    expect(back.getAttribute("aria-label")).toBe("Back");
    expect(back.hasAttribute("tabindex")).toBe(false);
    const bar = host.querySelector("header.ms-header")!;
    expect(bar.getAttribute("data-title-scrolled") ?? bar.getAttribute("data-compact")).not.toBe("true");

    // The title's bottom edge passes the scroller's top edge.
    const title = host.querySelector("h1")!;
    title.getBoundingClientRect = () => ({ top: -60, bottom: -6, left: 0, right: 0, width: 0, height: 54, x: 0, y: -60, toJSON: () => ({}) });
    act(() => scroller().dispatchEvent(new Event("scroll")));
    expect(host.querySelector('[data-testid="header-compact-title"]')?.textContent).toBe("More");
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="header-back"]')!.click());
    expect(backs).toBe(1);

    // Leaving the page gives the avatar back.
    act(() => root.render(createElement(AppStateProvider, null, createElement(AppHeader, { minimal: true }))));
    expect(host.querySelector('[data-testid="header-profile-avatar"]')).not.toBeNull();
    expect(host.querySelector("header.ms-header")?.hasAttribute("data-compact-back")).toBe(false);
    act(() => root.unmount());
    host.remove();
  });
});
