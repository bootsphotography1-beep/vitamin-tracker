import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { computeTotals } from "../src/lib/nutrition";
import { BodyTiles, DiaryNutrientPreview } from "../src/components/DiaryNutrientPreview";
import {
  buildCaloriesLeft,
  buildMacroColumns,
  buildMicronutrientScore,
  selectDiaryTargets,
} from "../src/components/diaryNutrientPreviewModel";

const read = (path: string) => readFileSync(resolve(__dirname, "..", path), "utf8");

/* Round 4 A1: the pinned Calories summary pins only once the card has scrolled above the
 * scroller top, never while it is below the fold. The live crossing is proved in
 * tests/e2e/mike-v4-phase-a.spec.ts; these pin the source contract. */
describe("Round 4 A1 · pinned Calories summary", () => {
  it("reads the card's top against the scroller's top, not isIntersecting", () => {
    const diary = read("src/components/DiaryScreen.tsx");
    // The live card is measured each time (Edit Today remounts it).
    expect(diary).toMatch(/setPinned\(live \? live\.getBoundingClientRect\(\)\.top < rootTop : false\)/);
    expect(diary).toMatch(/\}, \[sectionsKey, editing\]\);/);
    expect(diary).not.toMatch(/setPinned\(!change\.isIntersecting\)/);
    expect(diary).toMatch(/rootMargin: "0px 0px -100% 0px"/);
    expect(diary).toMatch(/change\.rootBounds\?\.top/);
  });

  it("re-reads the position on scroll so a fast jump back never leaves the bar stuck", () => {
    const diary = read("src/components/DiaryScreen.tsx");
    expect(diary).toMatch(/addEventListener\("scroll", onScroll, \{ passive: true \}\)/);
    expect(diary).toMatch(/removeEventListener\("scroll", onScroll\)/);
  });

  it("keeps the header opaque and the bar content on the shell gutter", () => {
    const css = read("src/styles/today-health-and-macro.css");
    expect(css).toMatch(/\.phone-shell \.ms-header\.app-header \{[^}]*background-color: var\(--mike-canvas\)/);
    expect(css).toMatch(/\.mike-today \.mike-today-pin-bar \{[^}]*padding-inline: 16px/);
  });
});

/* Today bento: the hero is a grid, not a carousel. Pinned behaviour keys off the
 * Calories card, which stays its own section after the bento. */
describe("Today bento · hero render", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  function mountHero(pages: { id: string; label: string; node: ReturnType<typeof createElement> }[]) {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const { totals } = computeTotals([], () => undefined);
    const targets = selectDiaryTargets({});
    const score = buildMicronutrientScore(totals, {}, false);
    act(() => root.render(createElement(DiaryNutrientPreview, {
      score,
      deltaText: "—",
      calories: buildCaloriesLeft(totals, targets.energy, false),
      macros: buildMacroColumns(totals, targets, false),
      hasEntries: false,
      pages,
    })));
    return { host, unmount: () => { act(() => root.unmount()); host.remove(); } };
  }

  it("has no carousel, dots or Mike page, and keeps the Calories card its own section", () => {
    const body = createElement(BodyTiles, { appleHealthConnected: false, onConnect: vi.fn(), onOpenWeightLog: vi.fn() });
    const { host, unmount } = mountHero([
      { id: "mike", label: "Mike's tip", node: createElement("p", { "data-testid": "mike-tip-probe" }, "tip") },
      { id: "body", label: "Sleep and weight", node: body },
    ]);
    expect(host.querySelector(".is-bento")).not.toBeNull();
    expect(host.querySelector('[data-testid="score-carousel"]')).toBeNull();
    expect(host.querySelector(".mike-hero-dots")).toBeNull();
    expect(host.querySelector('[data-testid="score-page-mike"]')).toBeNull();
    expect(host.querySelector('[data-testid="mike-tip-probe"]')).toBeNull();
    expect(host.querySelector('[data-testid="score-page-body"] [data-testid="body-tiles-disconnected"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="calories-macros"]')?.closest(".is-bento")).toBeNull();
    // Empty states: a Connect Apple Health link and "Log weight +".
    expect(host.querySelector('[data-testid="connect-health-disconnected"]')?.textContent).toBe("Connect Apple Health");
    expect(host.querySelector('[data-testid="open-weight-log-disconnected"]')?.textContent).toBe("Log weight +");
    unmount();
  });

  it("tapping the ring or anywhere on the score card opens the nutrient map; the legend shows the three groups", () => {
    const { host, unmount } = mountHero([]);
    const compact = host.querySelector('[data-testid="score-groups"]')?.textContent ?? "";
    expect(compact).toMatch(/Vitamins\s*0 of 14/);
    expect(compact).toMatch(/Minerals\s*0 of 12/);
    expect(compact).toMatch(/Electrolytes\s*0 of 2/);
    const card = host.querySelector<HTMLElement>('[data-testid="score-page-ring"]')!;
    act(() => card.click());
    expect(document.querySelector(".nm-root")).not.toBeNull();
    unmount();
  });
});
