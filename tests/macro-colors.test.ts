import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MACRO_COLORS } from "../src/lib/macroColors";

/* One source for the v9.1 macro colours: Today's summary card, Daily targets and the Trends macro ring. */
const read = (path: string) => readFileSync(path, "utf8");

describe("v9.1 macro colours", () => {
  it("are green, blue and coral", () => {
    expect(MACRO_COLORS).toEqual({ protein: "#5DBB3F", carbohydrates: "#4C7DF0", totalFat: "#F0604D" });
  });

  it("the Trends stylesheet carries the same three values on the Trends root, and the ring reads them", () => {
    const css = read("src/styles/phone-trends.css").toLowerCase();
    const block = css.slice(css.indexOf(".mike-trends-v91 {"));
    expect(block).toContain(`--mike-macro-protein: ${MACRO_COLORS.protein.toLowerCase()}`);
    expect(block).toContain(`--mike-macro-carbohydrates: ${MACRO_COLORS.carbohydrates.toLowerCase()}`);
    expect(block).toContain(`--mike-macro-totalfat: ${MACRO_COLORS.totalFat.toLowerCase()}`);
    // The ring arcs and bars read --mike-protein / --mike-carbs / --mike-fat on the Trends screen.
    expect(block).toContain(`--mike-protein: ${MACRO_COLORS.protein.toLowerCase()}`);
    expect(block).toContain(`--mike-carbs: ${MACRO_COLORS.carbohydrates.toLowerCase()}`);
    expect(block).toContain(`--mike-fat: ${MACRO_COLORS.totalFat.toLowerCase()}`);
    // The tick ring takes its colours from those tokens.
    const ring = read("src/components/ChartsRingCards.tsx");
    expect(ring).toContain('protein: "var(--mike-protein)"');
    expect(ring).toContain('carbohydrates: "var(--mike-carbs)"');
    expect(ring).toContain('totalFat: "var(--mike-fat)"');
  });

  it("the search result P, C and F letters carry the same three values", () => {
    const css = read("src/styles/app.css");
    expect(css).toContain(`.search-result .mike-macro-key.is-protein { color: ${MACRO_COLORS.protein}; }`);
    expect(css).toContain(`.search-result .mike-macro-key.is-carbohydrates { color: ${MACRO_COLORS.carbohydrates}; }`);
    expect(css).toContain(`.search-result .mike-macro-key.is-total-fat { color: ${MACRO_COLORS.totalFat}; }`);
  });

  it("Today's summary card and Daily targets read the shared constants, not their own", () => {
    expect(read("src/components/DiaryNutrientPreview.tsx")).toMatch(/MACRO_COLOR[^=]*= MACRO_COLORS;/);
    expect(read("src/components/nutrition-setup/DailyTargetsScreen.tsx")).toMatch(/MACRO_COLOR[^=]*= MACRO_COLORS;/);
  });
});
