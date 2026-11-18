import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FOOD_MAP } from "../src/data/foods";
import { NUTRIENT_MAP } from "../src/data/nutrients";
import { computeTotals } from "../src/lib/nutrition";
import { coverageLabel } from "../src/lib/format";
import { computeRecommendations, matchesPreferences } from "../src/lib/recommendations";
import { customToFood } from "../src/lib/foods";
import { computeKeyboardGeometry, KB_INSET, VV_PAN, VV_VISIBLE } from "../src/lib/keyboardViewport";
import type { DietPattern } from "../src/data/foodTypes";

const getFood = (id: string) => FOOD_MAP[id];
const emptyCustom: ReturnType<typeof customToFood>[] = [];

/* --- helpers for the geometry guards (they read the shipped sources) --- */

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readRepoFile(relative: string): string {
  return readFileSync(path.join(repoRoot, relative), "utf8");
}

/** The body of one CSS rule, comments stripped. */
function cssRule(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`CSS rule not found: ${selector}`);
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  if (close < 0) throw new Error(`CSS rule not closed: ${selector}`);
  return css.slice(open + 1, close).replace(/\/\*[\s\S]*?\*\//g, "");
}

/** The value of one declaration inside a rule body. */
function cssDeclaration(rule: string, property: string): string {
  for (const part of rule.split(";")) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    if (part.slice(0, colon).trim() === property) return part.slice(colon + 1).trim();
  }
  throw new Error(`CSS declaration not found: ${property}`);
}

/** Resolve a CSS length against the published custom properties. Handles the
 *  forms the shell rule uses: `var(--x, fallback)`, `calc(a - b - c)`, px and
 *  vh/dvh units. */
function resolveLength(expr: string, vars: Record<string, number>, layoutHeight: number): number {
  let value = expr.trim();
  const calc = /^calc\((.*)\)$/.exec(value);
  if (calc) value = calc[1];
  value = value.replace(
    /var\(\s*(--[\w-]+)\s*(?:,\s*([^)]*))?\)/g,
    (_match, name: string, fallback?: string) =>
      name in vars ? String(vars[name]) : (fallback ?? "0").trim(),
  );
  value = value.replace(
    /(\d*\.?\d+)d?vh/g,
    (_match, n: string) => String((Number(n) / 100) * layoutHeight),
  );
  value = value.replace(/px/g, "");
  return sumLengths(value);
}

/** Left-to-right sum/difference of the numbers left in a CSS expression. */
function sumLengths(expr: string): number {
  const tokens = expr.match(/[+-]|\d*\.?\d+/g) ?? [];
  let total = 0;
  let sign = 1;
  let seen = false;
  for (const token of tokens) {
    if (token === "+" || token === "-") {
      sign = token === "-" ? -1 : 1;
      continue;
    }
    total = seen ? total + sign * Number(token) : Number(token);
    seen = true;
    sign = 1;
  }
  return total;
}

describe("partial-coverage label", () => {
  it("marks a known partial sum as Partial data", () => {
    const totals = computeTotals(
      [
        { foodId: "usda-171986", grams: 100, meal: "lunch" }, // tuna: vitaminD unknown
        { foodId: "usda-173904", grams: 100, meal: "breakfast" }, // oats: vitaminD 0
      ],
      getFood,
    );
    const t = totals.totals.vitaminD;
    expect(t.sum).toBe(0);
    expect(t.complete).toBe(false);
    expect(coverageLabel(t)).toBe("Partial data");
  });

  it("returns Incomplete data when nothing is known", () => {
    const totals = computeTotals([{ foodId: "usda-171986", grams: 100, meal: "lunch" }], getFood);
    const t = totals.totals.vitaminC; // tuna vitaminC? check not needed; use a nutrient with no known contribution
    // force unknown by checking a nutrient whose sum is null
    const anyUnknown = Object.values(totals.totals).find((x) => x.sum == null)!;
    expect(coverageLabel(anyUnknown)).toBe("Incomplete data");
  });

  it("returns null for a complete total", () => {
    const totals = computeTotals([{ foodId: "usda-173904", grams: 100, meal: "breakfast" }], getFood);
    const t = totals.totals.energy;
    expect(t.complete).toBe(true);
    expect(coverageLabel(t)).toBeNull();
  });
});

describe("folate unit display", () => {
  it("folate is stored and displayed as mcg DFE", () => {
    expect(NUTRIENT_MAP.folateDfe.unit).toBe("mcg DFE");
  });
});

describe("data-driven swaps", () => {
  it("empty diary produces no swaps", () => {
    const recs = computeRecommendations([], getFood, emptyCustom, "none", []);
    expect(recs.swaps).toEqual([]);
  });

  it("derives swaps from the catalogue instead of static pairs", () => {
    const entries = [{ foodId: "usda-169704", grams: 158, meal: "lunch" as const }];
    const recs = computeRecommendations(entries, getFood, emptyCustom, "none", []);
    // A swap should reference a real alternative food, not a hardcoded id pair.
    for (const s of recs.swaps) {
      expect(s.from.id).not.toBe(s.to.id);
      expect(s.focusNutrients.length).toBeGreaterThan(0);
    }
  });

  it("exclusion filtering removes tagged alternatives", () => {
    const entries = [{ foodId: "usda-169704", grams: 158, meal: "lunch" as const }];
    const recs = computeRecommendations(entries, getFood, emptyCustom, "vegan", ["peanuts"]);
    for (const s of recs.swaps) {
      expect(matchesPreferences(s.to, "vegan", ["peanuts"])).toBe(true);
    }
  });
});

/* Keyboard / visual-viewport geometry (iOS keyboard fix, 2026-11-17).
   The shell must occupy exactly the visible band of the layout viewport:
   its top at the pan (visualViewport.offsetTop) and its height equal to the
   visible height, so the wordmark can never slide behind the status bar /
   Dynamic Island and the shell's bottom edge lands exactly on the keyboard's
   top edge.
   The guards below read the SHIPPED stylesheet, so they test the CSS that
   actually ships, not a copy of it. */
describe("keyboard viewport geometry", () => {
  const LAYOUT = 874; // iPhone 18 Pro layout viewport height (100dvh)

  it("reports no inset and no pan at rest", () => {
    const g = computeKeyboardGeometry({
      innerHeight: LAYOUT,
      visualHeight: LAYOUT,
      offsetTop: 0,
    });
    expect(g.inset).toBe(0);
    expect(g.pan).toBe(0);
    expect(g.visibleHeight).toBe(LAYOUT);
  });

  it("separates the keyboard inset from the visual-viewport pan", () => {
    // Keyboard open, and WebKit has panned the visual viewport 90px down
    // inside the layout viewport to reveal the focused field. WebKit reports
    // innerHeight as the layout height minus that pan: 874 − 90 = 784.
    const g = computeKeyboardGeometry({
      innerHeight: 784,
      visualHeight: 538,
      offsetTop: 90,
    });
    // The band the keyboard covers is the layout height minus the pan and
    // the visible band: 874 − 90 − 538 = 246. Subtracting the pan a second
    // time would report 156 — short by exactly the pan.
    expect(g.inset).toBe(246);
    expect(g.pan).toBe(90);
    expect(g.visibleHeight).toBe(538);
  });

  it("reports the measured device state exactly", () => {
    // Measured on the iPhone 18 Pro with the numeric keyboard open:
    // innerHeight 771, visualViewport.height 504, visualViewport.offsetTop
    // 103. WebKit's innerHeight is the layout height minus the pan:
    // 874 − 103 = 771.
    const g = computeKeyboardGeometry({
      innerHeight: 771,
      visualHeight: 504,
      offsetTop: 103,
    });
    expect(g.pan).toBe(103);
    expect(g.visibleHeight).toBe(504);
    // The keyboard band: 874 − (103 + 504) = 267.
    expect(g.inset).toBe(267);
    // The shell's box is the visible band, so its bottom edge is the
    // keyboard's top edge.
    expect(g.pan + g.visibleHeight).toBe(607);
  });

  it("keeps the shell inside the visible band when the viewport is panned", () => {
    // The measured device state, not a synthetic one: iOS cannot produce
    // innerHeight === 100dvh while a pan is active, because the pan is
    // exactly the difference between the two.
    const g = computeKeyboardGeometry({
      innerHeight: 771,
      visualHeight: 504,
      offsetTop: 103,
    });
    // The shell is placed at `top: var(--vv-pan)` and sized
    // `var(--vv-visible)`, i.e. the height of the visible band itself.
    const shellTop = g.pan;
    const shellHeight = g.visibleHeight;
    expect(shellTop).toBe(g.pan);
    expect(shellHeight).toBe(g.visibleHeight);
    // The shell bottom lands exactly on the top of the keyboard — it is NOT
    // one pan (103px) behind it.
    expect(shellTop + shellHeight).toBe(g.pan + g.visibleHeight);
    expect(shellTop + shellHeight).toBe(607);
  });

  it("sizes the shipped shell from the published visible height", () => {
    const g = computeKeyboardGeometry({
      innerHeight: 771,
      visualHeight: 504,
      offsetTop: 103,
    });
    const vars: Record<string, number> = {
      [VV_PAN]: g.pan,
      [VV_VISIBLE]: g.visibleHeight,
      [KB_INSET]: g.inset,
    };
    const rule = cssRule(readRepoFile("src/styles/global.css"), ".phone-shell");
    const top = resolveLength(cssDeclaration(rule, "top"), vars, LAYOUT);
    const height = resolveLength(cssDeclaration(rule, "height"), vars, LAYOUT);
    // The top is the pan, so the wordmark clears the Dynamic Island.
    expect(top).toBe(103);
    // The height is the visible band. A height re-derived from the layout
    // viewport (100dvh − kb-inset − vv-pan) is 607 here — 103px too tall —
    // and would put the dock behind the keyboard.
    expect(height).toBe(504);
    expect(top + height).toBe(607);

    // The app publishes exactly the properties the rule consumes.
    const app = readRepoFile("src/App.tsx");
    expect(app).toContain("setProperty(VV_PAN,");
    expect(app).toContain("setProperty(VV_VISIBLE,");
    // The rule consumes the very names those constants carry.
    expect(rule).toContain(`var(${VV_VISIBLE}`);
    expect(rule).toContain(`var(${VV_PAN}`);
  });

  it("reports a pan even when no keyboard covers the viewport", () => {
    const g = computeKeyboardGeometry({
      innerHeight: LAYOUT - 120,
      visualHeight: LAYOUT,
      offsetTop: 120,
    });
    expect(g.inset).toBe(0);
    expect(g.pan).toBe(120);
    expect(g.visibleHeight).toBe(LAYOUT);
  });

  it("never reports a negative inset or pan", () => {
    const g = computeKeyboardGeometry({
      innerHeight: LAYOUT,
      visualHeight: LAYOUT + 40,
      offsetTop: -30,
    });
    expect(g.inset).toBe(0);
    expect(g.pan).toBe(0);
    expect(g.visibleHeight).toBeGreaterThanOrEqual(0);
  });
});
