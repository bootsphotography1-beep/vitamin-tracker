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

/* Round 4 A1 kept the compact-title header opaque. The pinned Calories summary it also
 * covered is gone (Today v9.1): the scrolled page shows the title only. */
describe("Round 4 A1 · compact title header", () => {
  it("keeps the header opaque", () => {
    const css = read("src/styles/today-health-and-macro.css");
    expect(css).toMatch(/\.phone-shell \.ms-header\.app-header \{[^}]*background-color: var\(--mike-canvas\)/);
  });

  it("has no pinned summary left in the app", () => {
    expect(read("src/components/DiaryScreen.tsx")).not.toMatch(/setPinned|PinnedSummary/);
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

  it("has no carousel, dots or Mike page, and holds calories and macros inside the score card", () => {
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
    // Calories and macros are inside the score card now, not a separate section.
    expect(host.querySelector('[data-testid="calories-macros"]')).toBeNull();
    expect(host.querySelector('[data-testid="score-page-ring"] [data-testid="today-macros"]')).not.toBeNull();
    // Empty states: a Connect Apple Health link and "Log weight +".
    expect(host.querySelector('[data-testid="connect-health-disconnected"]')?.textContent).toBe("Connect Apple Health");
    expect(host.querySelector('[data-testid="open-weight-log-disconnected"]')?.textContent).toBe("Log weight +");
    unmount();
  });

  it("without a Trends route (no onOpenMicros) a tap on the card still opens the nutrient map; the legend shows the three groups", () => {
    const { host, unmount } = mountHero([]);
    const compact = host.querySelector('[data-testid="score-groups"]')?.textContent ?? "";
    expect(compact).toMatch(/Vitamins\s*0\/14/);
    expect(compact).toMatch(/Minerals\s*0\/12/);
    expect(compact).toMatch(/Electrolytes\s*0\/2/);
    const card = host.querySelector<HTMLElement>('[data-testid="score-page-ring"]')!;
    act(() => card.click());
    expect(document.querySelector(".nm-root")).not.toBeNull();
    unmount();
  });
});
