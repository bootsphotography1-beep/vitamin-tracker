import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MACRO_COLORS } from "../src/lib/macroColors";

/* One source for the v9.1 macro colours: Today's summary card, Daily targets and the Trends macro donut. */
const read = (path: string) => readFileSync(path, "utf8");

describe("v9.1 macro colours", () => {
  it("are green, blue and coral", () => {
    expect(MACRO_COLORS).toEqual({ protein: "#5DBB3F", carbohydrates: "#4C7DF0", totalFat: "#F0604D" });
  });

  it("the Trends stylesheet carries the same three values on the Trends root (donut, legend dots and labels)", () => {
    const css = read("src/styles/phone-trends.css").toLowerCase();
    const block = css.slice(css.indexOf(".mike-trends-v91 {"));
    expect(block).toContain(`--mike-macro-protein: ${MACRO_COLORS.protein.toLowerCase()}`);
    expect(block).toContain(`--mike-macro-carbohydrates: ${MACRO_COLORS.carbohydrates.toLowerCase()}`);
    expect(block).toContain(`--mike-macro-totalfat: ${MACRO_COLORS.totalFat.toLowerCase()}`);
  });

  it("Today's summary card and Daily targets read the shared constants, not their own", () => {
    expect(read("src/components/DiaryNutrientPreview.tsx")).toMatch(/MACRO_COLOR[^=]*= MACRO_COLORS;/);
    expect(read("src/components/nutrition-setup/DailyTargetsScreen.tsx")).toMatch(/MACRO_COLOR[^=]*= MACRO_COLORS;/);
  });
});
