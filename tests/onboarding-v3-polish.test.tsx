import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { FirstMealFlow } from "../src/components/firstmeal/FirstMealFlow";
import { mealChipLabel } from "../src/components/firstmeal/firstMealFormat";
import { FoodGlyph } from "../src/components/firstmeal/foodGlyphs";
import { searchSubtitleText } from "../src/components/SearchScreen";
import type { MealSlot } from "../src/lib/nutrition";

/* Onboarding v3 polish, from the gallery review:
 * - the meal chip never wraps and is one singular white chip in every food view;
 * - search result subtitles keep "per 100 g" on one line (non-breaking spaces);
 * - the photo status label ellipsizes instead of running under Replay/Retake;
 * - the welcome food badges read in dark mode;
 * - the recipe detail's programmatic focus shows no ring;
 * - the targets mini ring has enough contrast in dark mode. */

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

function withProviders(node: ReactNode) {
  return createElement(
    AuthProvider,
    null,
    createElement(AppStateProvider, null, createElement(ReminderProvider, null, node)),
  );
}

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
  act(() => node!.click());
}

/** The declarations of the stylesheet rule that starts with `selector`. */
function declarations(file: string, selector: string): string {
  const css = readFileSync(join(process.cwd(), file), "utf8");
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  return match?.[2] ?? "";
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  window.localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("meal chip: singular, one line, the same in every food view", () => {
  it("names the meal in the singular, never the plural kicker", () => {
    const meals: MealSlot[] = ["breakfast", "lunch", "dinner", "snacks"];
    expect(meals.map((meal) => mealChipLabel(meal, "Tue, Dec 8"))).toEqual([
      "Breakfast · Tue, Dec 8",
      "Lunch · Tue, Dec 8",
      "Dinner · Tue, Dec 8",
      "Snack · Tue, Dec 8",
    ]);
  });

  it("the chip never wraps: nowrap, and its text ellipsizes when the row is narrow", () => {
    const chip = declarations("src/styles/food-logging-v3.css", ".food-v3-meal-chip");
    expect(chip).toMatch(/white-space:\s*nowrap/);
    expect(chip).toMatch(/max-width:\s*100%/);
    const text = declarations("src/styles/food-logging-v3.css", ".food-v3-meal-chip-text");
    expect(text).toMatch(/text-overflow:\s*ellipsis/);
    expect(text).toMatch(/white-space:\s*nowrap/);
  });

  it("search shows the same white chip with the singular meal, not the old kicker", async () => {
    const { host } = mount(withProviders(createElement(FirstMealFlow, {})));
    await settle();
    click(host, "fm-get-started");
    await settle();
    expect(host.querySelector('[data-testid="fm-add-food"]')).not.toBeNull();

    const foodChip = host.querySelector(".food-v3-meal-chip")?.textContent;
    expect(foodChip).toMatch(/^(Breakfast|Lunch|Dinner|Snack) · /);

    click(host, "fm-add-another-food");
    const search = host.querySelector<HTMLElement>('[data-testid="fm-search"]');
    expect(search).not.toBeNull();
    const chip = search!.querySelector(".food-v3-meal-chip");
    expect(chip).not.toBeNull();
    expect(chip?.querySelector(".food-v3-meal-dot")).not.toBeNull();
    expect(chip?.textContent).toBe(foodChip);
    expect(search!.querySelector(".fm-chip")).toBeNull();
    expect(search!.textContent).not.toMatch(/\b(BREAKFASTS|LUNCHES|DINNERS|SNACKS)\b/);
    expect(search!.textContent).not.toMatch(/\b(Breakfasts|Lunches|Dinners|Snacks) ·/);
  });
});

describe("search result subtitles keep units together", () => {
  it("joins 'per 100 g' with non-breaking spaces", () => {
    const text = searchSubtitleText("USDA · SR Legacy");
    expect(text).toBe("USDA · SR Legacy · per\u00A0100\u00A0g");
    expect(text).not.toMatch(/per 100 g/);
  });

  it("the rendered result subtitle uses the non-breaking units", async () => {
    const { host } = mount(withProviders(createElement(FirstMealFlow, {})));
    await settle();
    click(host, "fm-get-started");
    await settle();
    click(host, "fm-add-another-food");
    setInputValue(host.querySelector<HTMLInputElement>('input[placeholder="Search foods"]')!, "oat");
    await settle();
    const row = host.querySelector<HTMLElement>(".food-row.search-result");
    // Phone rows show a bold short name over "Variant · Source" (no "per 100 g" caption while a serving basis is in force).
    expect(row?.querySelector(".ins-result-name")?.textContent).toBe("Rolled oats");
    expect(row?.querySelector(".ins-result-sub")?.textContent).toMatch(/^Dry · USDA (Legacy|Foundation)$/);
    // The basis the kcal and macros are for ("for 1.4 oz") and every macro amount keep number and unit together.
    const basis = row?.querySelector(".ins-result-kcal .sr-only")?.textContent ?? "";
    expect(basis).toMatch(/^ for [\d.]+\u00A0(oz|g|lb)$/);
    expect(basis).not.toMatch(/\d (oz|g|lb)/);
    const macros = [...(row?.querySelectorAll(".ins-macro-val") ?? [])].map((e) => e.textContent ?? "");
    expect(macros).toHaveLength(3);
    for (const m of macros) {
      expect(m).toMatch(/\u00A0g$/);
      expect(m).not.toMatch(/ g/);
    }
    expect(row?.querySelector('[data-testid="search-result-source"]')?.textContent).toMatch(/^(USDA (SR|FDC)|Open Food Facts)/);
  });
});

describe("photo estimate label and actions", () => {
  it("the label takes the row's width and ellipsizes; the actions never shrink or overlap it", () => {
    const hud = declarations("src/styles/app.css", ".food-particle-hud");
    expect(hud).toMatch(/flex-wrap:\s*wrap/);
    const status = declarations("src/styles/app.css", ".food-particle-status");
    expect(status).toMatch(/flex:\s*1 1 auto/);
    expect(status).toMatch(/min-width:\s*0/);
    expect(status).toMatch(/text-overflow:\s*ellipsis/);
    const actions = declarations("src/styles/app.css", ".food-particle-actions");
    expect(actions).toMatch(/flex:\s*0 0 auto/);
    expect(actions).toMatch(/margin-left:\s*auto/);
  });
});

describe("welcome food badges in dark mode", () => {
  it("the dark badge is a light paper disc, so the glyph's real colours contrast", () => {
    const css = readFileSync(join(process.cwd(), "src/styles/welcome-nutrient-ring.css"), "utf8");
    expect(css).toMatch(/--lf-feed-paper:\s*rgb\(244, 239, 230\)/);
    expect(css).toMatch(/@media \(prefers-color-scheme: dark\)[\s\S]*?\.lf-feed-food \{ background: var\(--lf-feed-paper\); \}/);
    expect(css).toMatch(/:root\[data-theme="dark"\] \.lf-feed-food \{ background: var\(--lf-feed-paper\); \}/);
  });

  it("no stroke-only glyph path falls back to the default black fill", () => {
    for (const glyph of ["banana", "egg", "strawberry", "avocado"] as const) {
      const markup = renderToStaticMarkup(createElement(FoodGlyph, { glyph }));
      const paths = markup.match(/<(path|circle|ellipse)[^>]*>/g) ?? [];
      const strokeOnly = paths.filter((tag) => /stroke="/.test(tag) && !/fill=/.test(tag));
      expect(strokeOnly, `${glyph} has a stroke with no fill attribute`).toEqual([]);
    }
  });
});

describe("recipe detail focus and the targets mini ring", () => {
  it("the programmatic focus on open shows no ring; keyboard focus keeps the normal ring", () => {
    const rule = declarations("src/styles/mike-chat.css", ".mc-icon-btn[data-programmatic-focus]:focus-visible");
    expect(rule).toMatch(/outline:\s*none/);
  });

  it("the dark mini ring lifts its unlit track and pale segments", () => {
    const css = readFileSync(join(process.cwd(), "src/styles/first-meal-ring.css"), "utf8");
    expect(css).toMatch(/@media \(prefers-color-scheme: dark\)[\s\S]*?\.fm-targets-micros \.fmr \{ --fmr-track: rgba\(241, 243, 244, 0\.26\)/);
    expect(css).toMatch(/:root\[data-theme="dark"\] \.fm-targets-micros \.fmr \{ --fmr-track: rgba\(241, 243, 244, 0\.26\)/);
  });
});
