import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { computeTotals } from "../src/lib/nutrition";
import { DiaryNutrientPreview } from "../src/components/DiaryNutrientPreview";
import { TODAY_SUMMARY_ORDER } from "../src/components/todaySummaryOrder";
import {
  buildCaloriesLeft,
  buildMacroColumns,
  buildMicronutrientScore,
  selectDiaryTargets,
} from "../src/components/diaryNutrientPreviewModel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mountCard() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const { totals } = computeTotals([], () => undefined);
  const targets = selectDiaryTargets({});
  act(() =>
    root.render(
      createElement(DiaryNutrientPreview, {
        score: buildMicronutrientScore(totals, {}, false),
        deltaText: "—",
        calories: buildCaloriesLeft(totals, targets.energy, false),
        macros: buildMacroColumns(totals, targets, false),
        hasEntries: false,
        pages: [],
      }),
    ),
  );
  return { host, unmount: () => { act(() => root.unmount()); host.remove(); } };
}

function slotOf(el: Element): string {
  if (el.matches('[data-testid="today-kcal"]')) return "calories";
  if (el.matches('[data-slot="micros"]')) return "micros";
  if (el.classList.contains("mike-score-stage")) return "score";
  return `unknown:${el.className}`;
}

describe("Today summary slot order", () => {
  it("defaults to calories left, micros middle, score right", () => {
    expect(TODAY_SUMMARY_ORDER).toEqual(["calories", "micros", "score"]);
    expect(new Set(TODAY_SUMMARY_ORDER).size).toBe(3);
  });

  it("renders the top row in TODAY_SUMMARY_ORDER", () => {
    const { host, unmount } = mountCard();
    const body = host.querySelector(".mike-score-body");
    expect(body).not.toBeNull();
    // The score slot also carries a visually hidden status line; it is not a visible slot.
    const visible = Array.from(body!.children).filter((el) => !el.classList.contains("ms-sr-only"));
    expect(visible.map(slotOf)).toEqual([...TODAY_SUMMARY_ORDER]);
    unmount();
  });

  it("keeps the micros as one at-target count per group", () => {
    const { host, unmount } = mountCard();
    const rows = Array.from(host.querySelectorAll('[data-testid="score-groups"] li'));
    expect(rows.map((li) => li.getAttribute("data-group"))).toEqual(["vitamins", "minerals", "electrolytes"]);
    for (const li of rows) {
      const [met, total] = (li.querySelector(".glance-count")?.textContent ?? "").split("/").map(Number);
      expect(Number.isInteger(met) && Number.isInteger(total)).toBe(true);
      // One segment per target, the met ones coloured.
      expect(li.querySelectorAll(".glance-segments > i")).toHaveLength(total);
      expect(li.querySelectorAll(".glance-segments > i.is-met")).toHaveLength(met);
    }
    unmount();
  });
});
