import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, Fragment, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider, useAppState } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { MikeCustomizationProvider } from "../src/state/MikeCustomizationContext";
import { FirstMealFlow } from "../src/components/firstmeal/FirstMealFlow";
import { FirstMealNameStep, cleanFirstName } from "../src/components/firstmeal/FirstMealNameStep";
import { FirstMealCustomizeMike } from "../src/components/firstmeal/FirstMealCustomizeMike";
import { JourneyStartsMoment } from "../src/components/firstmeal/JourneyStartsMoment";
import { MIKE_STARTER_THEMES } from "../src/lib/mikeCustomization";
import { loadProfile, saveProfile } from "../src/lib/nutrientReference";
import { defaultState, saveState, STORAGE_KEY } from "../src/lib/storage";
import { todayKey } from "../src/lib/dates";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CUSTOMIZATION_KEY = "mike:customization:v1";
const AUTH_SESSION_KEY = "mike:auth-session:v1";
/** A control character, written without embedding it in the source. */
const BEL = String.fromCharCode(7);

let mounted: { host: HTMLElement; unmount: () => void } | undefined;

function mount(node: ReactNode): { host: HTMLElement; unmount: () => void } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => root.render(node));
  const handle = {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
  mounted = handle;
  return handle;
}

function withProviders(node: ReactNode, withCustomization = false) {
  const inner = withCustomization
    ? createElement(MikeCustomizationProvider, null, node)
    : node;
  return createElement(
    AuthProvider,
    null,
    createElement(AppStateProvider, null, createElement(ReminderProvider, null, inner)),
  );
}

/** Puts the app on the You tab, so the walkthrough is a replay. */
function NavigateToPreferences() {
  const { dispatch } = useAppState();
  useEffect(() => {
    dispatch({ type: "navigate", view: "preferences" });
  }, [dispatch]);
  return null;
}

/** Let the lazily loaded screens finish arriving. */
async function settle(): Promise<void> {
  await act(async () => {
    await vi.dynamicImportSettled();
  });
}

function setInputValue(el: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function click(host: HTMLElement, testId: string): void {
  const node = host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  expect(node, `missing ${testId}`).not.toBeNull();
  act(() => (node as HTMLElement).click());
}

function buttonWithText(host: HTMLElement, text: string): HTMLButtonElement {
  const button = Array.from(host.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
  expect(button, `missing button "${text}"`).toBeDefined();
  return button as HTMLButtonElement;
}

function readCustomization(): Record<string, unknown> {
  const raw = window.localStorage.getItem(CUSTOMIZATION_KEY);
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

/** A local session, so the walkthrough treats the person as signed in. */function seedSession(): void {
  window.localStorage.setItem(
    AUTH_SESSION_KEY,
    JSON.stringify({
      accessToken: "local-test-token",
      refreshToken: "local-test-refresh",
      expiresAt: Date.now() + 3_600_000,
      user: { id: "user-phase2", email: "sam@example.com" },
    }),
  );
}

/** A finished first meal, so the flow opens on the saved result. */
function seedSavedMeal(): void {
  const date = todayKey();
  saveState({
    ...defaultState(),
    diary: [
      {
        id: "entry-phase2",
        date,
        foodId: "apple",
        grams: 100,
        name: "Apple",
        meal: "lunch",
        addedAt: Date.now(),
      },
    ],
    firstMeal: {
      onboarding: { step: "result", deferred: false, finished: true, startedAt: Date.now() },
      draft: null,
      receipt: {
        draftId: "fmd-phase2",
        date,
        meal: "lunch",
        entryIds: ["entry-phase2"],
        rows: [
          {
            rowId: "fmr-phase2",
            entryId: "entry-phase2",
            foodId: "apple",
            name: "Apple",
            amount: 100,
            basis: { kind: "grams" },
            grams: 100,
            per100g: { energy: 52, protein: 0.3 },
          },
        ],
        savedAt: Date.now(),
        staleChoice: null,
        undone: false,
        undoneAt: null,
      },
    },
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

describe("Phase 2 · Doji-style name step", () => {
  it("asks one question and saves the name into the local profile", () => {
    const onNext = vi.fn();
    const { host } = mount(createElement(FirstMealNameStep, { onBack: vi.fn(), onNext }));

    expect(host.querySelector('[data-testid="fm-name-step"]')).not.toBeNull();
    expect(host.querySelector("h1")?.textContent).toBe("What’s your first name?");

    const input = host.querySelector<HTMLInputElement>('[data-testid="fm-first-name-input"]')!;
    expect(input.getAttribute("aria-label")).toBe("First name");
    expect(input.getAttribute("autocomplete")).toBe("given-name");
    expect(input.getAttribute("autocapitalize")).toBe("words");
    expect(input.maxLength).toBe(40);

    setInputValue(input, "  Sam  ");
    click(host, "fm-name-continue");

    expect(onNext).toHaveBeenCalledTimes(1);
    expect(loadProfile().profile.firstName).toBe("Sam");
  });

  it("lets the person skip the name without ever saving one", () => {
    const onNext = vi.fn();
    const { host } = mount(createElement(FirstMealNameStep, { onBack: vi.fn(), onNext }));

    click(host, "fm-name-skip");

    expect(onNext).toHaveBeenCalledTimes(1);
    expect(loadProfile().profile.firstName).toBeUndefined();
  });

  it("submits on Enter and never stores control characters or more than 40 characters", () => {
    const onNext = vi.fn();
    const { host } = mount(createElement(FirstMealNameStep, { onBack: vi.fn(), onNext }));
    const input = host.querySelector<HTMLInputElement>('[data-testid="fm-first-name-input"]')!;

    setInputValue(input, `Sam${BEL}Lee`);
    const form = host.querySelector("form")!;
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(onNext).toHaveBeenCalledTimes(1);
    expect(loadProfile().profile.firstName).toBe("SamLee");
  });

  it("cleans a name: control characters out, trimmed, capped at 40", () => {
    expect(cleanFirstName("  Sam  ")).toBe("Sam");
    expect(cleanFirstName(`Sam${BEL}Lee`)).toBe("SamLee");
    expect(cleanFirstName("a".repeat(64))).toHaveLength(40);
    expect(cleanFirstName("   ")).toBe("");
  });
});

describe("Phase 2 · Abode-style Mike look picker", () => {
  it("offers only the free starter themes and marks the chosen one", () => {
    const onNext = vi.fn();
    const { host } = mount(createElement(FirstMealCustomizeMike, { onBack: vi.fn(), onNext }));

    const pills = host.querySelectorAll('[data-testid^="mike-theme-pill-"]');
    expect(pills).toHaveLength(MIKE_STARTER_THEMES.length);
    expect(MIKE_STARTER_THEMES.length).toBe(5);

    for (const theme of MIKE_STARTER_THEMES) {
      const pill = host.querySelector(`[data-testid="mike-theme-pill-${theme.id}"]`);
      expect(pill?.getAttribute("role")).toBe("radio");
    }
    // A gem-unlockable theme is never offered before there are any gems.
    expect(host.querySelector('[data-testid="mike-theme-pill-citrus"]')).toBeNull();
    expect(host.querySelector('[data-testid="mike-theme-pill-slate"]')).toBeNull();

    const checked = host.querySelectorAll('[role="radio"][aria-checked="true"]');
    expect(checked).toHaveLength(1);
    expect(checked[0].getAttribute("data-testid")).toBe("mike-theme-pill-classic");

    const ember = host.querySelector<HTMLButtonElement>('[data-testid="mike-theme-pill-ember"]')!;
    act(() => ember.click());
    expect(ember.getAttribute("aria-checked")).toBe("true");
    expect(ember.getAttribute("data-mike-pop")).toBe("true");
    expect(host.querySelector('[data-testid="mike-theme-pill-classic"]')?.getAttribute("aria-checked")).toBe("false");

    click(host, "fm-customize-next");
    expect(onNext).toHaveBeenCalledTimes(1);

    const stored = readCustomization();
    expect((stored.appearance as Record<string, unknown>).themeId).toBe("ember");
    expect(stored.onboardingCustomized).toBe(true);
  });

  it("persists through the provider when the app mounts one", () => {
    const onNext = vi.fn();
    mount(
      createElement(
        MikeCustomizationProvider,
        null,
        createElement(FirstMealCustomizeMike, { onBack: vi.fn(), onNext }),
      ),
    );

    click(mounted!.host, "mike-theme-pill-harvest");
    click(mounted!.host, "fm-customize-next");

    expect(onNext).toHaveBeenCalledTimes(1);
    const stored = readCustomization();
    expect((stored.appearance as Record<string, unknown>).themeId).toBe("harvest");
    expect(stored.onboardingCustomized).toBe(true);
  });
});

describe("Phase 2 · Headspace-style journey moment", () => {
  it("greets the person by the name they gave", () => {
    const { host } = mount(
      createElement(JourneyStartsMoment, { firstName: "Sam", themeId: "ember", onBegin: vi.fn() }),
    );
    expect(host.querySelector('[data-testid="fm-journey-starts"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="fm-journey-title"]')?.textContent).toBe(
      "Your journey starts now, Sam.",
    );
  });

  it("greets without a name too", () => {
    const { host } = mount(
      createElement(JourneyStartsMoment, { firstName: null, themeId: null, onBegin: vi.fn() }),
    );
    expect(host.querySelector('[data-testid="fm-journey-title"]')?.textContent).toBe(
      "Your journey starts now.",
    );
  });

  it("starts the diary from its one button", () => {
    const onBegin = vi.fn();
    const { host } = mount(
      createElement(JourneyStartsMoment, { firstName: "Sam", themeId: "classic", onBegin }),
    );
    click(host, "fm-journey-begin");
    expect(onBegin).toHaveBeenCalledTimes(1);
  });
});

describe("Phase 2 · the first-run route", () => {
  it("opens a fresh first run on the name question", () => {
    const { host } = mount(
      withProviders(createElement(FirstMealFlow, { initialWelcomeAction: "get-started" })),
    );
    expect(host.querySelector('[data-testid="fm-name-step"]')).not.toBeNull();
  });

  it("still reaches name and Mike look customizer on relaunch when only firstName was saved", () => {
    saveProfile({ firstName: "Sam" });
    const { host } = mount(
      withProviders(createElement(FirstMealFlow, { initialWelcomeAction: "get-started" })),
    );
    const input = host.querySelector<HTMLInputElement>('[data-testid="fm-first-name-input"]');
    expect(input?.value).toBe("Sam");
    click(host, "fm-name-continue");
    expect(host.querySelector('[data-testid="fm-customize-mike"]')).not.toBeNull();
  });

  it("still opens straight on the nutrition setup when a profile is already saved (r67 compatibility)", async () => {
    saveProfile({ age: 30, sex: "female", heightCm: 165, weightKg: 62 });
    const { host } = mount(
      withProviders(createElement(FirstMealFlow, { initialWelcomeAction: "get-started" })),
    );
    await settle();
    expect(host.querySelector('[data-testid="fm-name-step"]')).toBeNull();
    expect(host.querySelector('[data-testid="nutrition-setup"]')).not.toBeNull();
  });

  it("runs name → look → nutrition on a first run", async () => {
    const { host } = mount(
      withProviders(createElement(FirstMealFlow, { initialWelcomeAction: "get-started" })),
    );

    expect(host.querySelector('[data-testid="fm-name-step"]')).not.toBeNull();
    click(host, "fm-name-continue");
    expect(host.querySelector('[data-testid="fm-customize-mike"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="fm-name-step"]')).toBeNull();

    click(host, "fm-customize-next");
    await settle();
    expect(host.querySelector('[data-testid="nutrition-setup"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="nutrition-setup"]')?.getAttribute("data-step")).toBe("profile");
  });

  it("closes the first run with the journey moment, and shows it only once", async () => {
    seedSession();
    seedSavedMeal();

    const { host } = mount(withProviders(createElement(FirstMealFlow, {})));
    await settle();
    expect(host.querySelector('[data-testid="fm-result"]')).not.toBeNull();

    act(() => buttonWithText(host, "Open diary").click());
    expect(host.querySelector('[data-testid="fm-journey-starts"]')).not.toBeNull();

    click(host, "fm-journey-begin");
    expect(readCustomization().journeySeen).toBe(true);

    // A second first run never shows the moment again.
    mounted?.unmount();
    mounted = undefined;
    seedSavedMeal();
    const again = mount(withProviders(createElement(FirstMealFlow, {})));
    await settle();
    expect(again.host.querySelector('[data-testid="fm-result"]')).not.toBeNull();
    act(() => buttonWithText(again.host, "Open diary").click());
    expect(again.host.querySelector('[data-testid="fm-journey-starts"]')).toBeNull();
  });

  it("never shows the journey moment on a replay opened from You", async () => {
    seedSession();
    seedSavedMeal();

    const { host } = mount(
      withProviders(
        createElement(
          Fragment,
          null,
          createElement(NavigateToPreferences, null),
          createElement(FirstMealFlow, {}),
        ),
      ),
    );
    await settle();
    expect(host.querySelector('[data-testid="fm-result"]')).not.toBeNull();

    act(() => buttonWithText(host, "Open diary").click());
    expect(host.querySelector('[data-testid="fm-journey-starts"]')).toBeNull();
  });
});

describe("Phase 2 · the house rules", () => {
  const PHASE2_FILES = [
    "src/components/firstmeal/FirstMealNameStep.tsx",
    "src/components/firstmeal/FirstMealCustomizeMike.tsx",
    "src/components/firstmeal/JourneyStartsMoment.tsx",
    "src/components/firstmeal/mikeCustomizationStore.ts",
    "src/components/firstmeal/mike-phase2-onboarding.css",
  ];

  function read(file: string): string {
    return readFileSync(resolve(process.cwd(), file), "utf8");
  }

  /** Hue and saturation of a six-digit hex colour. */
  function hueSaturation(hex: string): { hue: number; saturation: number } {
    const int = parseInt(hex.slice(1), 16);
    const r = ((int >> 16) & 255) / 255;
    const g = ((int >> 8) & 255) / 255;
    const b = (int & 255) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const lightness = (max + min) / 2;
    const delta = max - min;
    if (delta === 0) return { hue: 0, saturation: 0 };
    const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    let hue = 0;
    if (max === r) hue = ((g - b) / delta + (g < b ? 6 : 0)) * 60;
    else if (max === g) hue = ((b - r) / delta + 2) * 60;
    else hue = ((r - g) / delta + 4) * 60;
    return { hue, saturation };
  }

  it("ships no violet, purple, lavender or magenta", () => {
    const offenders: string[] = [];
    for (const file of PHASE2_FILES) {
      const source = read(file);
      for (const match of source.matchAll(/#[0-9a-fA-F]{6}\b/g)) {
        const { hue, saturation } = hueSaturation(match[0]);
        if (hue >= 250 && hue <= 315 && saturation > 0.12) {
          offenders.push(`${file}: ${match[0]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("follows the 4px / 8px spatial grid", () => {
    const css = read("src/components/firstmeal/mike-phase2-onboarding.css");
    const forbidden = css.match(/\b(2|3|5|6|10|14|18|22|30)px\b/g) ?? [];
    // 2px is allowed as a hairline border, never as spacing or a radius.
    const spacing = forbidden.filter((value) => value !== "2px");
    expect(spacing).toEqual([]);
    expect(css).not.toMatch(/border-radius:\s*2px/);
  });

  it("animates transform and opacity only, and stands still under Reduce Motion", () => {
    const css = read("src/components/firstmeal/mike-phase2-onboarding.css");
    const animated = [...css.matchAll(/animation:\s*([^;]+);/g)].map((match) => match[1]);
    expect(animated.length).toBeGreaterThan(0);
    for (const declaration of animated) {
      expect(declaration).not.toMatch(/width|height|top|left|right|bottom|margin|padding/);
    }
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toContain(".fm2-dome");
    expect(reduced).toMatch(/animation:\s*none/);
  });

  it("asks for no notification permission and registers no service worker", () => {
    for (const file of PHASE2_FILES) {
      const source = read(file);
      expect(source).not.toContain("requestPermission");
      expect(source).not.toContain("new Notification(");
      expect(source).not.toContain("showNotification");
      expect(source).not.toContain("serviceWorker.register");
    }
  });

  it("keeps every interactive control at a 44px hit target", () => {
    const css = read("src/components/firstmeal/mike-phase2-onboarding.css");
    expect(css).toMatch(/\.fm2-back\s*\{[^}]*min-height:\s*44px|\.fm2-back\s*\{[^}]*height:\s*44px/);
    expect(css).toMatch(/\.fm2-primary\s*\{[^}]*min-height:\s*48px/);
    expect(css).toMatch(/\.fm2-skip\s*\{[^}]*min-height:\s*44px/);
    expect(css).toMatch(/\.fm2-pill\s*\{[^}]*min-height:\s*56px/);
    expect(css).toMatch(/\.fm2-journey-btn\s*\{[^}]*min-height:\s*52px/);
  });
});
