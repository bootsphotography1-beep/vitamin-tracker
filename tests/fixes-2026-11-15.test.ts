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
import {
  computeKeyboardGeometry,
  focusedResultsFit,
  initialRowTapState,
  keyboardIsVisible,
  newerViewportReading,
  releaseClickSuppression,
  revealScrollDelta,
  rowClick,
  rowPointerCancel,
  rowPointerDown,
  rowPointerUp,
  TAP_SLOP_PX,
  visibleBandEdge,
  KB_INSET,
  VV_PAN,
  VV_VISIBLE,
} from "../src/lib/keyboardViewport";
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

/* Round 8 · the reveal step uses the latest rects at the instant the error
 * appears. Pin the sign convention (positive = scrollTop increases = content
 * moves up) and the CSS-pixel unit independence from the visual-viewport pan. */
describe("keyboard reveal scroll delta", () => {
  it("scrolls down (positive) when the inline error hangs below the accessory band", () => {
    const delta = revealScrollDelta({ groupTop: 300, groupBottom: 360, bandTop: 72, bandBottom: 340 });
    expect(delta).toBe(20);
  });

  it("scrolls up (negative) when a reflow puts the field above the header", () => {
    const delta = revealScrollDelta({ groupTop: 50, groupBottom: 110, bandTop: 72, bandBottom: 466 });
    expect(delta).toBe(-22);
  });

  it("leaves a group already inside the band exactly where it is", () => {
    expect(revealScrollDelta({ groupTop: 120, groupBottom: 180, bandTop: 72, bandBottom: 466 })).toBe(0);
  });

  it("prioritises the error when the group is taller than the band", () => {
    // The top is also above the band (by 12), but the bottom is below it by
    // 34: the whole error must clear the keyboard, so bottom wins.
    expect(revealScrollDelta({ groupTop: 60, groupBottom: 500, bandTop: 72, bandBottom: 466 })).toBe(34);
  });

  it("is invariant to the coordinate system's origin (pan)", () => {
    const unshifted = revealScrollDelta({ groupTop: 300, groupBottom: 360, bandTop: 72, bandBottom: 340 });
    const panned = revealScrollDelta({ groupTop: 403, groupBottom: 463, bandTop: 175, bandBottom: 443 });
    expect(panned).toBe(unshifted);
  });

  it("the shipped shell uses the helper and moves only its own scroller", () => {
    const app = readRepoFile("src/App.tsx");
    expect(app).toContain("revealScrollDelta(");
    expect(app).toMatch(/vp\.scrollTop \+= delta/);
    expect(app).not.toMatch(/\.scrollIntoView\(/);
  });
});

describe("round 8 accessibility layout (shipped CSS)", () => {
  it("stacks Amount, Serving and Meal and lets long serving values wrap", () => {
    const css = readRepoFile("src/styles/mike-ios-redesign.css");
    expect(css).toMatch(/html\[data-mike-large-text\] \.amount-grid \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
    expect(css).toMatch(/html\[data-mike-large-text\] \.field-select \{[^}]*overflow-wrap: anywhere/);
  });

  it("keeps search full-width beside a compact symbol-only barcode trigger at large text sizes", () => {
    const css = readRepoFile("src/styles/mike-ios-redesign.css");
    expect(css).toMatch(/html\[data-mike-large-text\] \.search-row \{[^}]*flex-direction: row/);
    expect(css).toMatch(/\.search-row \.barcode-open \{[^}]*width: 52px/);
  });
});

/* ------------------------------------------------------------------ */
/* Round 8 · focused food search and the amount keypad                  */
/* ------------------------------------------------------------------ */

describe("round 8 obstruction edge and out-of-order viewport events", () => {
  it("reads the obstruction edge from the pan and the CURRENT visible height", () => {
    // The iPhone 17 measurement: the pan (103) and visible band (504) put the
    // accessory bar at 607 even when the resize event arrives before the pan.
    const edge = visibleBandEdge({ pan: 103, visibleHeight: 504 });
    expect(edge).toBe(607);
    // No model-specific keyboard height is involved: a different keyboard
    // only changes visibleHeight, which is read from the live viewport.
    expect(visibleBandEdge({ pan: 103, visibleHeight: 460 })).toBe(563);
    expect(visibleBandEdge({ pan: 0, visibleHeight: 844 })).toBe(844);
  });

  it("never promotes a stale measurement delivered after a newer one", () => {
    const newer = { sequence: 20, innerHeight: 784, visualHeight: 538, offsetTop: 90 };
    const stale = { sequence: 12, innerHeight: 771, visualHeight: 504, offsetTop: 103 };
    expect(newerViewportReading(null, stale)).toEqual(stale);
    expect(newerViewportReading(stale, newer)).toEqual(newer);
    // A stale resize delivered last cannot undo the newer reading.
    expect(newerViewportReading(newer, stale)).toEqual(newer);
    const g = computeKeyboardGeometry(newerViewportReading(newer, stale)!);
    expect(visibleBandEdge(g)).toBe(628);
  });

  it("keeps the first complete result above the accessory bar in the compact layout", () => {
    // Figma 155:453 / 155:527 (402x874, Accessibility Extra Large): the query
    // sits at y 250..311 and the first result ends at y 456, above the native
    // accessory bar reference at y 482.
    const bandTop = 72;
    const bandBottom = 482 - 12;
    expect(focusedResultsFit({
      queryTop: 250,
      firstResultBottom: 456,
      bandTop,
      bandBottom,
    })).toBe(true);
    // The pre-compaction layout put the first result below the bar; the
    // compact heading and demoted scanner/filters recover exactly this room.
    expect(focusedResultsFit({
      queryTop: 250,
      firstResultBottom: 560,
      bandTop,
      bandBottom,
    })).toBe(false);
  });

  it("reveals the compact query + result group with the existing scroll helper", () => {
    const delta = revealScrollDelta({ groupTop: 250, groupBottom: 560, bandTop: 72, bandBottom: 470 });
    expect(delta).toBe(90); // brings the first result to y 470
    // A late pan shifts both band and rects by the same amount: the delta is
    // unchanged because every number is read in one coordinate system.
    const panned = revealScrollDelta({ groupTop: 353, groupBottom: 663, bandTop: 175, bandBottom: 573 });
    expect(panned).toBe(delta);
  });
});

describe("round 8 row identity vs. click-through on keyboard dismissal", () => {
  const sample = (pointerId = 1, x = 100, y = 100) => ({ pointerId, x, y, pointerType: "touch" });

  it("opens exactly the row the finger touched when WebKit swallows the click", () => {
    let state = initialRowTapState();
    state = rowPointerDown(state, { ...sample(), rowId: "banana" });
    // The keyboard dismissal reflows/retargets the synthesized click onto the
    // adjacent yogurt row; pointerup still commits Banana, once.
    const up = rowPointerUp(state, sample(), TAP_SLOP_PX);
    expect(up.rowId).toBe("banana");
    state = up.state;
    const click = rowClick(state, { rowId: "yogurt" });
    expect(click.rowId).toBeNull();
    // Suppression stays armed until a fresh touch or the safety timeout.
    expect(click.state.swallowClick).toBe(true);
  });

  it("a click retargeted at the next editor cannot raise its keyboard", () => {
    let state = rowPointerDown(initialRowTapState(), { ...sample(), rowId: "banana" });
    state = rowPointerUp(state, sample(), TAP_SLOP_PX).state;
    // rowId null: the click landed outside any result row (e.g. the query).
    const click = rowClick(state, { rowId: null });
    expect(click.rowId).toBeNull();
    expect(click.state.swallowClick).toBe(true);
  });

  it("a swallowed pointerup still resolves to the captured row, never the clicked one", () => {
    let state = rowPointerDown(initialRowTapState(), { ...sample(), rowId: "banana" });
    // No pointerup reached the app, but a synthesized click did on yogurt.
    const click = rowClick(state, { rowId: "yogurt" });
    expect(click.rowId).toBe("banana");
    // And the click that follows that commit is swallowed in turn.
    expect(rowClick(click.state, { rowId: "yogurt" }).rowId).toBeNull();
  });

  it("commits at most once when both pointerup and click are delivered", () => {
    let state = rowPointerDown(initialRowTapState(), { ...sample(), rowId: "banana" });
    const committed: string[] = [];
    const up = rowPointerUp(state, sample(), TAP_SLOP_PX);
    if (up.rowId) committed.push(up.rowId);
    state = up.state;
    for (const target of ["banana", "yogurt", "next-editor"]) {
      const click = rowClick(state, { rowId: target === "next-editor" ? null : target });
      if (click.rowId) committed.push(click.rowId);
      state = click.state;
    }
    expect(committed).toEqual(["banana"]);
  });

  it("a drag or a cancelled touch selects nothing", () => {
    let state = rowPointerDown(initialRowTapState(), { ...sample(2, 100, 100), rowId: "banana" });
    expect(rowPointerUp(state, sample(2, 100, 140), TAP_SLOP_PX).rowId).toBeNull();
    state = rowPointerDown(initialRowTapState(), { ...sample(3), rowId: "banana" });
    state = rowPointerCancel(state);
    expect(rowClick(state, { rowId: "yogurt" }).rowId).toBe("yogurt");
  });

  it("keeps mouse, hardware keyboard and assistive clicks on their own target", () => {
    let state = initialRowTapState();
    // A mouse pointerdown carries no touch intent.
    state = rowPointerDown(state, { ...sample(), pointerType: "mouse", rowId: "" });
    expect(rowClick(state, { rowId: "oats" }).rowId).toBe("oats");
  });

  it("gives up suppression when no synthesized click ever arrives", () => {
    let state = rowPointerDown(initialRowTapState(), { ...sample(), rowId: "banana" });
    state = rowPointerUp(state, sample(), TAP_SLOP_PX).state;
    expect(state.swallowClick).toBe(true);
    state = releaseClickSuppression(state);
    expect(rowClick(state, { rowId: "oats" }).rowId).toBe("oats");
  });
});

describe("round 8 shipped focused-state wiring", () => {
  it("demotes scanner, filters and custom-food actions only in the focused state", () => {
    const css = readRepoFile("src/styles/mike-food-search.css");
    expect(css).toContain("html.mike-search-focused .search-secondary { display: none; }");
    expect(css).toContain("html.mike-search-focused .food-search-empty .btn { display: none; }");
    const redesign = readRepoFile("src/styles/mike-ios-redesign.css");
    expect(redesign).toMatch(/html\.mike-search-focused \.screen-head > \.heading \{[^}]*font-size: 26px/);
    const walkthrough = readRepoFile("src/styles/mike-m1.css");
    expect(walkthrough).toMatch(/html\.mike-search-focused \.fm-search-view \.fm-title \{[^}]*font-size: 26px/);
  });

  it("marks the first result and resolves taps by captured row identity", () => {
    const search = readRepoFile("src/components/SearchScreen.tsx");
    expect(search).toContain("data-mike-focus-result");
    expect(search).toContain("rowPointerDown(");
    expect(search).toContain("rowPointerUp(");
    expect(search).toContain("rowClick(");
    expect(search).toContain("SEARCH_FOCUSED_CLASS");
    expect(search).toContain("REVEAL_EVENT");
    // No second search field and no per-row click handler that could choose a
    // different food after the keyboard transition.
    expect(search).not.toContain("onResultClick");
  });

  it("reveals the visible label, keeps the editor region marked, and re-reveals on a late pan", () => {
    const app = readRepoFile("src/App.tsx");
    expect(app).toContain("active.labels");
    expect(app).toContain("data-mike-focus-result");
    expect(app).toContain("visibleBandEdge(");
    expect(app).toContain("newerViewportReading(");
    expect(app).toContain('document.addEventListener("focusin", onFocusIn)');
    expect(app).toMatch(/vv\.addEventListener\("scroll", onViewportScroll\)/);
    expect(app).toMatch(/document\.addEventListener\(revealEvent, onRevealRequest\)/);
    const portion = readRepoFile("src/components/PortionScreen.tsx");
    expect(portion).toContain("data-mike-amount-editor");
  });
});

/* ------------------------------------------------------------------ */
/* Round 9 · keyboard visibility when layout/visual heights converge  */
/* ------------------------------------------------------------------ */

describe("round 9 software-keyboard visibility", () => {
  const rest = 874;

  it("keeps the keyboard open when the layout and visual heights converge after a pan", () => {
    // The iPhone 18 Pro repro: WebKit has shortened AND panned the viewport,
    // so innerHeight === visualViewport.height === 538. The old
    // `innerHeight - visualHeight > 80` predicate reported closed.
    const collapsed = { restingHeight: rest, visualHeight: 538, editing: true };
    expect(keyboardIsVisible({ native: null, ...collapsed })).toBe(true);
    // The native lifecycle is authoritative with the same converged heights.
    expect(keyboardIsVisible({ native: true, ...collapsed })).toBe(true);
  });

  it("never hides the footer for a hardware keyboard", () => {
    expect(keyboardIsVisible({ native: false, restingHeight: rest, visualHeight: rest, editing: true })).toBe(false);
    // No native bridge and no shrink: a hardware keyboard leaves the band intact.
    expect(keyboardIsVisible({ native: null, restingHeight: rest, visualHeight: rest, editing: true })).toBe(false);
  });

  it("restores the resting state on dismissal and keeps the fallback time-independent", () => {
    expect(keyboardIsVisible({ native: null, restingHeight: rest, visualHeight: 538, editing: false })).toBe(false);
    expect(keyboardIsVisible({ native: false, restingHeight: rest, visualHeight: 538, editing: true })).toBe(false);
    // The fallback uses the stable resting baseline, not a live layout height.
    expect(keyboardIsVisible({ native: null, restingHeight: 874, visualHeight: 794, editing: true })).toBe(false);
    expect(keyboardIsVisible({ native: null, restingHeight: 874, visualHeight: 793, editing: true })).toBe(true);
  });

  it("keeps the open state when focus moves to a non-editable control while the band is still short", () => {
    // Clear search / the accessory Done takes focus off the input without
    // dropping the keyboard. The shell must stay in its editing geometry.
    expect(keyboardIsVisible({
      native: null, restingHeight: 874, visualHeight: 478, editing: false, wasOpen: true,
    })).toBe(true);
    // Once the resting band is back, the keyboard is gone and the dock returns.
    expect(keyboardIsVisible({
      native: null, restingHeight: 874, visualHeight: 874, editing: false, wasOpen: true,
    })).toBe(false);
  });
});
