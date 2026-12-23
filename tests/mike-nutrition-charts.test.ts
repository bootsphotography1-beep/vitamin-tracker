import { describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { NUTRIENT_MAP, type NutrientId } from "../src/data/nutrients";
import type { NutrientTotal } from "../src/lib/nutrition";
import type { NutritionProfile } from "../src/lib/nutrientReference";
import { macroEnergyShares } from "../src/lib/nutritionTargets";
import {
  buildMacroSplit,
  EM_DASH,
  MACRO_EMPTY_MESSAGE,
  MACRO_PARTIAL_MESSAGE,
  renderPercent,
  type MacroTargets,
} from "../src/components/macroTotalsModel";
import {
  buildProgressRow,
  buildProgressRows,
  MICRONUTRIENT_PROGRESS_IDS,
} from "../src/components/nutrientProgressModel";
import {
  activeTableLabel,
  resolveReference,
  usesDriTable,
} from "../src/components/reference/referenceState";
import { MacroChart } from "../src/components/MacroChart";
import { microColumns, NutrientTable } from "../src/components/NutrientTable";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* The chart and the micronutrient progress list
 * (docs/design/mike-personalized-nutrition/README.md).
 *
 *  The load-bearing rules, all pinned here:
 *   - the macro share comes from the REPORTED GRAMS (4/4/9), never from the
 *     energy total the diary reports;
 *   - an amount no food reported is an em dash, never a zero;
 *   - the BELOW / REACHED decision uses the exact comparison, so a rounded
 *     percentage can never read as reached ("Below · 100%" is impossible);
 *   - the bar geometry uses the exact ratio, capped at 100%;
 *   - a different chemical form and a missing reference are their own
 *     neutral states, never a guessed percentage. */

function total(id: NutrientId, sum: number | null, complete = true): NutrientTotal {
  return { id, label: NUTRIENT_MAP[id].label, unit: NUTRIENT_MAP[id].unit, sum, complete };
}

function totalsFor(
  values: Partial<Record<NutrientId, number | null>>,
  incomplete: NutrientId[] = [],
): Record<NutrientId, NutrientTotal> {
  const out = {} as Record<NutrientId, NutrientTotal>;
  for (const id of Object.keys(NUTRIENT_MAP) as NutrientId[]) {
    const value = id in values ? values[id] ?? null : null;
    out[id] = total(id, value, !incomplete.includes(id));
  }
  return out;
}

/** The board's example day: 86 g protein, 181 g carbs, 46 g fat. */
const BOARD_MACROS = { protein: 86, carbohydrates: 181, totalFat: 46 };

/** The board's suggestion: 2,250 kcal at 20/50/30. */
const BOARD_TARGETS: MacroTargets = { energy: 2250, protein: 112.5, carbohydrates: 281.25, totalFat: 75 };

/** The published male 31–50 table. */
const MALE_TABLE: NutritionProfile = { ageBand: "31-50", sex: "male" };

describe("the macro split chart", () => {
  it("computes the share from the reported grams, not from the diary's energy total", () => {
    // The diary reports 2,000 kcal; the macro grams add up to 1,482. The
    // share belongs to the grams.
    const totals = totalsFor({ energy: 2000, ...BOARD_MACROS });
    const split = buildMacroSplit(totals, macroEnergyShares(totals), null);
    expect(split.rows.map((row) => row.shareText)).toEqual(["23%", "49%", "28%"]);
    expect(split.energyLoggedText).toBe("2,000");
    expect(split.energyLoggedText).not.toBe("1,482");
  });

  it("keeps the share and the bar on the same exact ratio", () => {
    const totals = totalsFor({ energy: 2000, ...BOARD_MACROS });
    const split = buildMacroSplit(totals, macroEnergyShares(totals), null);
    const protein = split.rows[0];
    expect(protein.sharePercent).toBeCloseTo(23.2119, 3);
    expect(protein.shareFillPercent).toBeCloseTo(23.2119, 3);
  });

  it("leaves the share blank when a complete split is not available", () => {
    const totals = totalsFor({ energy: 2000, protein: 86, carbohydrates: 181, totalFat: 46 }, ["totalFat"]);
    expect(macroEnergyShares(totals)).toBeNull();
    const split = buildMacroSplit(totals, null, null);
    expect(split.rows.map((row) => row.shareText)).toEqual([EM_DASH, EM_DASH, EM_DASH]);
    expect(split.message).toBe(MACRO_PARTIAL_MESSAGE);
  });

  it("says so when nothing at all was reported", () => {
    const split = buildMacroSplit(totalsFor({}), null, null);
    expect(split.empty).toBe(true);
    expect(split.message).toBe(MACRO_EMPTY_MESSAGE);
    expect(split.rows.map((row) => row.loggedText)).toEqual([EM_DASH, EM_DASH, EM_DASH]);
  });

  it("shows the suggested grams, and a dash when there is no suggestion", () => {
    const totals = totalsFor({ energy: 1482, ...BOARD_MACROS });
    const withTargets = buildMacroSplit(totals, macroEnergyShares(totals), BOARD_TARGETS);
    expect(withTargets.rows.map((row) => row.suggestedText)).toEqual(["113 g", "281 g", "75 g"]);
    expect(withTargets.energySuggestedText).toBe("2,250 kcal");

    const without = buildMacroSplit(totals, macroEnergyShares(totals), null);
    expect(without.rows.map((row) => row.suggestedText)).toEqual([EM_DASH, EM_DASH, EM_DASH]);
    expect(without.energySuggestedText).toBe(EM_DASH);
  });

  it("keeps a measured zero at zero", () => {
    const totals = totalsFor({ protein: 0, carbohydrates: 0, totalFat: 0 });
    const split = buildMacroSplit(totals, macroEnergyShares(totals), null);
    expect(split.rows.map((row) => row.loggedText)).toEqual(["0 g", "0 g", "0 g"]);
  });
});

describe("the micronutrient progress", () => {
  it("reads the amount against its reference", () => {
    const row = buildProgressRow("vitaminA", total("vitaminA", 612), {});
    expect(row.amountText).toBe("612 of 900 mcg RAE");
    expect(row.statusText).toBe("Below · 68%");
    expect(row.status).toBe("below");
    expect(row.fill).toBeCloseTo(0.68, 5);
  });

  it("reaches the reference and caps the bar at 100%", () => {
    const row = buildProgressRow("vitaminC", total("vitaminC", 105), {});
    expect(row.amountText).toBe("105 of 90 mg");
    expect(row.statusText).toBe("Reached · 117%");
    expect(row.status).toBe("reached");
    expect(row.fill).toBe(1);
  });

  /* The boundary regression: rounding must never show an amount below its
   * reference as reached, and "Below · 100%" is impossible. */
  it("never rounds an unreached amount up to reached", () => {
    const just = buildProgressRow("vitaminC", total("vitaminC", 89.99), {});
    expect(just.status).toBe("below");
    expect(just.statusText).toBe("Below · 99%");
    expect(just.percentText).toBe("99%");
    expect(just.statusText).not.toContain("100%");
    expect(just.percent!).toBeLessThan(100);
    // The bar still shows the exact ratio, capped at 100%.
    expect(just.fill).toBeLessThan(1);

    const exact = buildProgressRow("vitaminC", total("vitaminC", 90), {});
    expect(exact.status).toBe("reached");
    expect(exact.statusText).toBe("Reached · 100%");

    const over = buildProgressRow("vitaminC", total("vitaminC", 90.01), {});
    expect(over.status).toBe("reached");
    expect(over.statusText).toBe("Reached · 100%");
  });

  it("rounds to the nearest percentage point without showing 100 below the reference", () => {
    expect(renderPercent(99.9)).toBe(99);
    expect(renderPercent(99.999)).toBe(99);
    expect(renderPercent(68)).toBe(68);
    expect(renderPercent(68.9)).toBe(69);
    expect(renderPercent(116.67)).toBe(117);
    expect(renderPercent(100)).toBe(100);
  });

  it("draws no bar for a measured zero and reads Below · 0%", () => {
    const row = buildProgressRow("vitaminD", total("vitaminD", 0), MALE_TABLE);
    expect(row.amountText).toBe("0 of 15 mcg");
    expect(row.statusText).toBe("Below · 0%");
    expect(row.fill).toBe(0);
  });

  it("distinguishes trace quantities and percentages from a measured zero", () => {
    const row = buildProgressRow("thiamin", total("thiamin", 0.04), {});
    expect(row.amountText).toBe("0.04 of 1.2 mg");
    expect(row.statusText).toBe("Below · 3%");
    expect(buildProgressRow("thiamin", total("thiamin", 0.01), {}).statusText).toBe("Below · <1%");
  });

  it("says No food data when no food reported an amount", () => {
    const row = buildProgressRow("iodine", total("iodine", null), {});
    expect(row.amountText).toBe("— of 150 mcg");
    expect(row.status).toBe("no-data");
    expect(row.statusText).toBe("No food data");
    expect(row.fill).toBe(0);
  });

  it("refuses a percentage for a different chemical form", () => {
    const row = buildProgressRow("niacin", total("niacin", 9.1), MALE_TABLE);
    expect(row.amountText).toBe("9.1 mg · reference 16 mg NE");
    expect(row.status).toBe("different-forms");
    expect(row.statusText).toBe("Different forms");
    expect(row.percent).toBeNull();
  });

  it("refuses a percentage for a different chemical form on the general table too", () => {
    const row = buildProgressRow("niacin", total("niacin", 9.1), {});
    expect(row.status).toBe("different-forms");
  });

  it("has its own state when the table publishes no value", () => {
    const row = buildProgressRow("fluoride", total("fluoride", 1200), {});
    expect(row.amountText).toBe("1200 mcg");
    expect(row.status).toBe("no-reference");
    expect(row.statusText).toBe("No published reference");
    expect(row.percent).toBeNull();
  });

  it("shows the amount with its unit when the table publishes no value", () => {
    const row = buildProgressRow("fluoride", total("fluoride", 2.6), {});
    expect(row.amountText).toBe("2.6 mcg");
    expect(row.status).toBe("no-reference");
    expect(row.statusText).toBe("No published reference");
    expect(row.percent).toBeNull();
  });

  it("keeps the no-data state when neither an amount nor a reference exists", () => {
    const row = buildProgressRow("fluoride", total("fluoride", null), {});
    expect(row.amountText).toBe(EM_DASH);
    expect(row.status).toBe("no-data");
    expect(row.statusText).toBe("No food data");
  });

  it("treats sodium as a limit, not a goal", () => {
    const below = buildProgressRow("sodium", total("sodium", 1670), {});
    expect(below.amountText).toBe("1,670 of 2,300 mg");
    expect(below.status).toBe("sodium-below");
    expect(below.statusText).toBe("Below benchmark");
    expect(below.percentText).toBe(EM_DASH);
    expect(below.fill).toBeCloseTo(1670 / 2300, 6);

    const at = buildProgressRow("sodium", total("sodium", 2300), {});
    expect(at.statusText).toBe("At benchmark");

    const above = buildProgressRow("sodium", total("sodium", 2400), {});
    expect(above.status).toBe("sodium-above");
    expect(above.statusText).toBe("Above benchmark");
  });

  it("marks a sum that covers only some of the logged foods", () => {
    const row = buildProgressRow("vitaminC", total("vitaminC", 59.1, false), {});
    expect(row.partial).toBe(true);
    expect(row.amountText).toBe("59.1 of 90 mg");
  });

  it("covers the separate fiber row and all 29 micronutrients", () => {
    expect(MICRONUTRIENT_PROGRESS_IDS).toHaveLength(29);
    expect(MICRONUTRIENT_PROGRESS_IDS).not.toContain("fiber");
    const rows = buildProgressRows(totalsFor({}), {});
    expect(rows).toHaveLength(30);
    expect(rows[0].id).toBe("fiber");
    expect(new Set(rows.map((row) => row.id)).size).toBe(30);
  });
});

describe("the reference mode", () => {
  it("keeps the general Daily Values even when an age band is stored", () => {
    const profile: NutritionProfile = { ageBand: "31-50", sex: "male", referenceMode: "general" };
    expect(usesDriTable(profile)).toBe(false);
    expect(activeTableLabel(profile)).toBe("General FDA Daily Values");
    // The male 31–50 RDA for iron is 8 mg; the general Daily Value is 18 mg.
    expect(resolveReference("iron", profile).value).toBe(18);
    expect(resolveReference("iron", MALE_TABLE).value).toBe(8);
  });

  it("uses the published table when the mode says nothing", () => {
    expect(usesDriTable(MALE_TABLE)).toBe(true);
    expect(activeTableLabel(MALE_TABLE)).toBe("Ages 31–50 years · Male table");
  });

  it("says the FDA has no Daily Value when the general table has none", () => {
    const fluoride = resolveReference("fluoride", {});
    expect(fluoride.value).toBeNull();
    expect(fluoride.kind).toBeNull();
    expect(fluoride.note).toBe("FDA has no Daily Value for this nutrient.");
    // A missing DRI profile is a different table's message; it must not leak.
    expect(fluoride.note).not.toContain("age band");
  });

  it("keeps the sodium Daily Value as a limit", () => {
    const sodium = resolveReference("sodium", {});
    expect(sodium.value).toBe(2300);
    expect(sodium.unit).toBe("mg");
    expect(sodium.kind).toBe("DV");
    const row = buildProgressRow("sodium", total("sodium", 2400), {});
    expect(row.status).toBe("sodium-above");
    expect(row.statusText).toBe("Above benchmark");
  });

  it("keeps a genuine DRI reference and its honest absent reason", () => {
    const vitaminA = resolveReference("vitaminA", MALE_TABLE);
    expect(vitaminA.value).toBe(900);
    expect(vitaminA.unit).toBe("mcg RAE");
    expect(vitaminA.kind).toBe("RDA");
    const energy = resolveReference("energy", MALE_TABLE);
    expect(energy.value).toBeNull();
    expect(energy.note).toBe("Energy needs are individualized; no general reference value is applied.");
  });
});

/* ---------- the rendered chart ---------- */

function mountChart(model: ReturnType<typeof buildMacroSplit>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(createElement(MacroChart, { model }));
  });
  return {
    container,
    view: () => container.querySelector("[data-testid='macro-chart']")?.getAttribute("data-view") ?? null,
    /** A control of the chart, found by its ACCESSIBLE name. */
    button: (label: string) => {
      const found = Array.from(container.querySelectorAll("button")).find(
        (b) => b.getAttribute("aria-label") === label,
      );
      if (!found) throw new Error(`button not found: ${label}`);
      return found;
    },
    click: (label: string) => {
      act(() => {
        container.querySelectorAll("button").forEach((b) => {
          if (b.getAttribute("aria-label") === label) b.click();
        });
      });
    },
    touch: (type: string, x: number, y: number) => {
      const event = new Event(type, { bubbles: true });
      const changedTouches = [{ clientX: x, clientY: y }];
      Object.defineProperties(event, {
        changedTouches: { value: changedTouches },
        touches: { value: type === "touchstart" ? changedTouches : [] },
      });
      act(() => {
        container.querySelector("[data-testid='macro-chart']")?.dispatchEvent(event);
      });
    },
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe("the chart surface", () => {
  it("opens on the ring and moves to the bars with the pagination dots", () => {
    const totals = totalsFor({ energy: 1482, ...BOARD_MACROS });
    const chart = mountChart(buildMacroSplit(totals, macroEnergyShares(totals), BOARD_TARGETS));
    expect(chart.view()).toBe("ring");
    chart.click("Bars view");
    expect(chart.view()).toBe("bars");
    chart.click("Ring view");
    expect(chart.view()).toBe("ring");
    chart.unmount();
  });

  it("names both pages for a screen reader and marks the current one", () => {
    const totals = totalsFor({ energy: 1482, ...BOARD_MACROS });
    const chart = mountChart(buildMacroSplit(totals, macroEnergyShares(totals), BOARD_TARGETS));
    expect(chart.button("Ring view")).toBeTruthy();
    expect(chart.button("Bars view")).toBeTruthy();
    expect(chart.button("Ring view").getAttribute("aria-current")).toBe("true");
    expect(chart.button("Bars view").getAttribute("aria-current")).toBeNull();
    chart.click("Bars view");
    expect(chart.button("Bars view").getAttribute("aria-current")).toBe("true");
    expect(chart.button("Ring view").getAttribute("aria-current")).toBeNull();
    chart.unmount();
  });

  it("replaces the Ring / Bars text toggle with two page dots", () => {
    const totals = totalsFor({ energy: 1482, ...BOARD_MACROS });
    const chart = mountChart(buildMacroSplit(totals, macroEnergyShares(totals), BOARD_TARGETS));
    expect(chart.container.querySelector(".mike-chart-views")).toBeNull();
    expect(chart.container.querySelector(".mike-segmented")).toBeNull();
    const dots = chart.container.querySelector("[data-testid='macro-chart-dots']");
    expect(dots?.getAttribute("role")).toBe("group");
    expect(dots?.getAttribute("aria-label")).toBe("Macro chart pages");
    const buttons = Array.from(dots?.querySelectorAll("button") ?? []);
    expect(buttons).toHaveLength(2);
    // A dot is a mark, not a word: the accessible name is the only text.
    expect(buttons.map((b) => b.textContent)).toEqual(["", ""]);
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(["Ring view", "Bars view"]);
    chart.unmount();
  });

  it("moves between the pages with the arrow keys on the dots", () => {
    const totals = totalsFor({ energy: 1482, ...BOARD_MACROS });
    const chart = mountChart(buildMacroSplit(totals, macroEnergyShares(totals), BOARD_TARGETS));
    const group = chart.container.querySelector("[data-testid='macro-chart-dots']")!;
    act(() => {
      group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(chart.view()).toBe("bars");
    act(() => {
      group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(chart.view()).toBe("ring");
    chart.unmount();
  });

  it("keeps a swipe inside the panel: tab swipes ignore the chart and a vertical drag is left to the page", () => {
    const totals = totalsFor({ energy: 1482, ...BOARD_MACROS });
    const chart = mountChart(buildMacroSplit(totals, macroEnergyShares(totals), BOARD_TARGETS));
    // Only the chart's own pages keep a sideways drag; the table below swipes tabs like the page.
    expect(chart.container.querySelector(".mike-chart-pages")?.hasAttribute("data-chart-scrub")).toBe(true);
    chart.unmount();
  });

  it("keeps small slice labels in readable table rows", () => {
    const totals = totalsFor({ energy: 105, protein: 1.29, carbohydrates: 26.95, totalFat: 0.39 });
    const chart = mountChart(buildMacroSplit(totals, macroEnergyShares(totals), BOARD_TARGETS));
    const image = chart.container.querySelector(".mike-ring-svg");
    expect(image?.getAttribute("aria-label")).toBe("Share of macro calories: Protein 4%, Carbs 93%, Fat 3%");
    expect(image?.querySelector("text")).toBeNull();
    const rows = chart.container.querySelectorAll(".mike-macro-row");
    expect(Array.from(rows).map((row) => row.querySelector(".mike-macro-share")?.textContent)).toEqual(["4%", "93%", "3%"]);
    chart.unmount();
  });

  it("moves between the pages on a horizontal swipe and leaves a vertical drag alone", () => {
    const totals = totalsFor({ energy: 1482, ...BOARD_MACROS });
    const chart = mountChart(buildMacroSplit(totals, macroEnergyShares(totals), BOARD_TARGETS));
    chart.touch("touchstart", 200, 300);
    chart.touch("touchend", 100, 305);
    expect(chart.view()).toBe("bars");
    chart.touch("touchstart", 100, 300);
    chart.touch("touchend", 200, 295);
    expect(chart.view()).toBe("ring");
    // A vertical drag belongs to the page.
    chart.touch("touchstart", 200, 300);
    chart.touch("touchend", 205, 420);
    expect(chart.view()).toBe("ring");
    chart.touch("touchstart", 200, 300);
    chart.touch("touchcancel", 150, 300);
    chart.touch("touchend", 100, 300);
    expect(chart.view()).toBe("ring");
    chart.unmount();
  });

  it("draws no chart when the day reports no split", () => {
    const chart = mountChart(buildMacroSplit(totalsFor({}), null, null));
    expect(chart.container.querySelector("[data-testid='macro-chart']")).toBeNull();
    expect(chart.container.textContent).toContain(MACRO_EMPTY_MESSAGE);
    chart.unmount();
  });
});

/* ---------- what fits in and under a ring ---------- */

describe("the ring's short texts", () => {
  const row = (id: NutrientId, sum: number | null) =>
    buildProgressRow(id, total(id, sum), {});

  it("shortens the amounts and the unit, never the meaning", () => {
    expect(row("vitaminA", 236.6).tileText).toBe("237/900 mcg");
    expect(row("potassium", 2333.4).tileText).toBe("2,333/4,700 mg");
    expect(row("thiamin", 0.884).tileText).toBe("0.88/1.2 mg");
  });

  it("keeps unknown as a dash, and an amount without a comparable target alone", () => {
    expect(row("biotin", null)).toMatchObject({ ringText: EM_DASH, tileText: `${EM_DASH}/30 mcg` });
    expect(row("niacin", 24.6)).toMatchObject({ ringText: EM_DASH, tileText: "24.6 mg", status: "different-forms" });
    expect(row("fluoride", 188)).toMatchObject({ ringText: EM_DASH, tileText: "188 mcg", status: "no-reference" });
  });

  it("shows sodium's share of its benchmark without calling it progress", () => {
    expect(row("sodium", 1150)).toMatchObject({ ringText: "50%", percent: null, percentText: EM_DASH, status: "sodium-below" });
    expect(row("sodium", 4600)).toMatchObject({ ringText: "200%", status: "sodium-above" });
  });

  it("marks partial data on the ring and explains it", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => root.render(createElement(NutrientTable, { totals: totalsFor({ fiber: 6.1, iron: 4 }, ["iron"]), profile: {}, onOpen: () => undefined })));
    const iron = container.querySelector('button[data-nutrient="iron"]')!;
    expect(iron.querySelector(".micro-partial-dot")).not.toBeNull();
    expect(document.getElementById(iron.getAttribute("aria-describedby")!)?.textContent).toBe("Partial food data");
    expect(container.querySelector('button[data-nutrient="fiber"] .micro-partial-dot')).toBeNull();
    act(() => root.unmount());
    container.remove();
  });

  it("puts four rings across a 390 px phone and three across a 320 px one", () => {
    expect(microColumns(354)).toBe(4);
    expect(microColumns(284)).toBe(3);
    expect(microColumns(0)).toBe(4);
  });
});

/* ---------- the rendered grid of rings ---------- */

describe("the micronutrient rings", () => {
  it("shows every nutrient's percentage and unfolds one detail at a time, which links to its page", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const opened: NutrientId[] = [];
    act(() => {
      root.render(
        createElement(NutrientTable, {
          totals: totalsFor({ fiber: 6.1, vitaminC: 105, sodium: 1670 }),
          profile: {},
          onOpen: (id: NutrientId) => opened.push(id),
        }),
      );
    });
    const rows = container.querySelectorAll("button[data-nutrient]");
    expect(rows).toHaveLength(30);
    const fiber = container.querySelector<HTMLButtonElement>('button[data-nutrient="fiber"]');
    expect(fiber?.querySelector(".sr-only")?.textContent).toMatch(/^Fiber: /);
    const vitaminC = container.querySelector<HTMLButtonElement>('button[data-nutrient="vitaminC"]');
    expect(vitaminC?.querySelector(".micro-percent")?.textContent).toBe("117%");
    expect(vitaminC?.querySelector(".micro-amount")?.textContent).toBe("105/90 mg");
    expect(vitaminC?.querySelector(".sr-only")?.textContent).toContain("Reached · 117%");
    // Every ring controls a detail that exists.
    for (const row of rows) expect(document.getElementById(row.getAttribute("aria-controls")!)).not.toBeNull();

    const open = () => Array.from(container.querySelectorAll('.micro-unfold[data-open="true"]')).map((el) => el.getAttribute("data-detail"));
    expect(open()).toEqual([]);
    act(() => fiber?.click());
    expect(open()).toEqual(["fiber"]);
    expect(fiber?.getAttribute("aria-expanded")).toBe("true");
    expect(opened).toEqual([]);
    act(() => vitaminC?.click());
    expect(open()).toEqual(["vitaminC"]);
    const detail = container.querySelector('[data-detail="vitaminC"]')!;
    expect(detail.textContent).toContain("Reached · 117%");
    expect(detail.textContent).toContain("Logged amount105 mg");
    expect(detail.textContent).toContain("90 mg");
    act(() => detail.querySelector("button")!.click());
    expect(opened).toEqual(["vitaminC"]);
    act(() => vitaminC?.click());
    expect(open()).toEqual([]);
    act(() => root.unmount());
    container.remove();
  });
});
