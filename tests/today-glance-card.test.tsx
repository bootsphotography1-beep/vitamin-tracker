import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeTotals } from "../src/lib/nutrition";
import { DiaryNutrientPreview, type DiaryNutrientPreviewProps } from "../src/components/DiaryNutrientPreview";
import {
  buildCaloriesLeft,
  buildMacroColumns,
  buildMicronutrientScore,
  selectDiaryTargets,
  type MacroColumnModel,
} from "../src/components/diaryNutrientPreviewModel";
import { glanceFamilyRows, proteinCueText } from "../src/components/todayGlanceModel";
import {
  GAUGE_SHAPE,
  RING_SHAPE,
  DEFAULT_GAUGE_GROUPS,
  gaugeLayout,
  gaugeShapeOf,
} from "../src/components/micronutrientGaugeGeometry";
import { flatSegmentTargetPoint } from "../src/components/ScoreRing3D";
import { formatWebRoute, parseWebPath, routeForState, type RouteStateSlice } from "../src/lib/webRoutes";
import { AppStateProvider, applyWebRoute, initialAppState, reducer, useAppState } from "../src/state/AppStateContext";
import { AuthProvider } from "../src/state/AuthContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { NutrientsScreen } from "../src/components/NutrientsScreen";

/* Today "one glance" (Direction A, Figma 308:7070): calories, the three families as
 * one segment per target, the 78 pt ring with Mike's score, grams with bars, and the
 * protein line in protein focus. Tapping the ring expands the card in place. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { root: Root; host: HTMLElement } | undefined;
function mount(node: ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted = { root, host };
  return host;
}
beforeEach(() => window.localStorage.clear());
afterEach(() => {
  if (mounted) act(() => mounted!.root.unmount());
  mounted = undefined;
  document.body.innerHTML = "";
});

const macro = (over: Partial<MacroColumnModel>): MacroColumnModel => ({
  id: "protein",
  label: "Protein",
  valueText: "63",
  targetText: "100 g",
  fill: 0.63,
  personalized: true,
  grams: 63,
  targetGrams: 100,
  ...over,
});

function cardProps(over: Partial<DiaryNutrientPreviewProps> = {}, energy = 0): DiaryNutrientPreviewProps {
  const { totals } = computeTotals([], () => undefined);
  const targets = selectDiaryTargets({});
  const withEnergy = { ...totals, energy: { ...totals.energy, sum: energy, complete: true } };
  const hasEntries = energy > 0;
  return {
    score: buildMicronutrientScore(totals, {}, false),
    deltaText: "—",
    calories: buildCaloriesLeft(withEnergy, targets.energy, hasEntries),
    macros: buildMacroColumns(totals, targets, false, false, true),
    hasEntries,
    pages: [],
    ...over,
  };
}

describe("one glance model", () => {
  it("gives each family its real count and one segment per target, met ones first", () => {
    const rows = glanceFamilyRows({
      vitamins: { covered: 7, total: 14 },
      minerals: { covered: 5, total: 12 },
      electrolytes: { covered: 1, total: 2 },
    });
    expect(rows.map((r) => [r.label, r.met, r.total])).toEqual([
      ["Vitamins", 7, 14],
      ["Minerals", 5, 12],
      ["Electrolytes", 1, 2],
    ]);
    expect(rows[0].segments).toHaveLength(14);
    expect(rows[0].segments.filter(Boolean)).toHaveLength(7);
    expect(rows[0].segments.indexOf(false)).toBe(7);
    expect(rows[2].segments).toEqual([true, false]);
  });

  it("never draws more met segments than targets", () => {
    const [row] = glanceFamilyRows({
      vitamins: { covered: 20, total: 14 },
      minerals: { covered: -1, total: 12 },
      electrolytes: { covered: 0, total: 2 },
    });
    expect(row.met).toBe(14);
  });

  it("says how many grams of protein are left, or that the target is met", () => {
    expect(proteinCueText([macro({ grams: 63 })])).toBe("37 g to your protein target");
    expect(proteinCueText([macro({ grams: 0 })])).toBe("100 g to your protein target");
    expect(proteinCueText([macro({ grams: null })])).toBe("100 g to your protein target");
    expect(proteinCueText([macro({ grams: 100 })])).toBe("Protein target met");
    expect(proteinCueText([macro({ grams: 140 })])).toBe("Protein target met");
  });

  it("says nothing about protein without the person's own target", () => {
    expect(proteinCueText([macro({ personalized: false })])).toBeNull();
    expect(proteinCueText([macro({ targetGrams: null })])).toBeNull();
    expect(proteinCueText([])).toBeNull();
  });
});

describe("one glance ring geometry", () => {
  it("is a full 78 pt ring from 12 o'clock: vitamins, minerals, electrolytes, each sized by its targets", () => {
    const arcs = gaugeLayout(DEFAULT_GAUGE_GROUPS, RING_SHAPE);
    expect(arcs.map((a) => a.group)).toEqual(["vitamin", "mineral", "electrolyte"]);
    // Starts just past the top and comes back round to just before it, with three gaps.
    expect(arcs[0].startDeg).toBeCloseTo(-90 + RING_SHAPE.gapDeg / 2, 5);
    expect(arcs[2].endDeg + RING_SHAPE.gapDeg / 2).toBeCloseTo(270, 5);
    const drawn = arcs.reduce((sum, a) => sum + (a.endDeg - a.startDeg), 0);
    expect(drawn + 3 * RING_SHAPE.gapDeg).toBeCloseTo(360, 5);
    const perTarget = arcs.map((a) => (a.endDeg - a.startDeg) / a.members.length);
    expect(perTarget[1]).toBeCloseTo(perTarget[0], 5);
    expect(perTarget[2]).toBeCloseTo(perTarget[0], 5);
  });

  it("leaves the v7 270 degree gauge as it was", () => {
    const arcs = gaugeLayout(DEFAULT_GAUGE_GROUPS);
    expect(arcs[0].startDeg).toBe(135);
    expect(arcs[2].endDeg).toBeCloseTo(405, 5);
  });

  it("aims the log and map motion at the ring the stage draws", () => {
    const stage = document.createElement("div");
    expect(gaugeShapeOf(stage)).toBe(GAUGE_SHAPE);
    stage.setAttribute("data-gauge-shape", "ring");
    expect(gaugeShapeOf(stage)).toBe(RING_SHAPE);
    // The first vitamin sits just right of 12 o'clock on the ring.
    const rect = { left: 0, top: 0, width: 78, height: 78 };
    const point = flatSegmentTargetPoint(rect, 0, DEFAULT_GAUGE_GROUPS.length, RING_SHAPE);
    expect(point.x).toBeGreaterThan(39);
    expect(point.y).toBeLessThan(10);
  });
});

describe("the one glance card", () => {
  it("renders calories, the three families and the ring in a single row, then the macros", () => {
    const host = mount(createElement(DiaryNutrientPreview, cardProps({}, 1037)));
    const card = host.querySelector('[data-testid="score-page-ring"]')!;
    expect(card.classList.contains("is-glance")).toBe(true);
    expect(card.querySelector('[data-testid="kcal-eaten"]')?.textContent).toBe("1,037");
    expect(card.querySelector(".today-kcal-sub")?.textContent).toBe("of 2,000 kcal");
    expect(card.querySelector(".today-kcal-left")?.textContent).toBe("963 left");
    const counts = [...card.querySelectorAll('[data-testid="score-groups"] li')].map((li) => li.querySelector(".glance-count")?.textContent);
    expect(counts).toEqual(["0/14", "0/12", "0/2"]);
    const stage = card.querySelector('[data-testid="score-stage"]')!;
    expect(stage.getAttribute("data-gauge-shape")).toBe("ring");
    expect(stage.querySelector('[data-testid="score-gauge"]')?.getAttribute("viewBox")).toBe("0 0 78 78");
    // Mike's score stays in the middle (Fin's rule), not the mock's "% Micros".
    expect(stage.querySelector(".mike-score-of")?.textContent).toBe("of 100");
    expect(stage.textContent).not.toContain("%");
    expect(card.querySelector('[data-testid="today-macros"]')).not.toBeNull();
    expect(card.querySelector('[data-testid="today-protein-cue"]')).toBeNull();
  });

  it("over the calorie target says how far over, in the same ink", () => {
    const host = mount(createElement(DiaryNutrientPreview, cardProps({}, 2136)));
    expect(host.querySelector(".today-kcal-left")?.textContent).toBe("136 over");
    expect(host.querySelector(".today-kcal")?.getAttribute("data-over")).toBe("true");
  });

  it("keeps grams visible above a macro goal and caps the bar", () => {
    const macros = [
      macro({ grams: 140, fill: 1 }),
      macro({ id: "carbohydrates", label: "Carbs", grams: 113, targetGrams: 250, fill: 0.452 }),
      macro({ id: "totalFat", label: "Fat", grams: 37, targetGrams: 67, fill: 0.552 }),
    ];
    const host = mount(createElement(DiaryNutrientPreview, cardProps({ macros })));
    const protein = host.querySelector('[data-macro="protein"]')!;
    expect(protein.querySelector(".today-macro-num")?.textContent).toBe("140 g");
    expect(protein.querySelector(".today-macro-goal")?.textContent).toBe("/ 100 g");
    expect(host.querySelector<HTMLElement>('[data-testid="today-macro-fill-protein"]')!.style.width).toBe("100%");
  });

  it("in protein focus shows kcal logged, an ink Protein label and the protein line", () => {
    const macros = [macro({ grams: 63 })];
    const host = mount(createElement(DiaryNutrientPreview, cardProps({ macros, proteinFocus: true }, 1037)));
    const kcal = host.querySelector('[data-testid="today-kcal"]')!;
    expect(kcal.textContent).toBe("1,037kcal logged");
    expect(kcal.getAttribute("data-logged")).toBe("true");
    expect(host.querySelector('[data-testid="kcal-left"]')).toBeNull();
    expect(host.querySelector('[data-macro="protein"]')?.getAttribute("data-focus")).toBe("true");
    expect(host.querySelector('[data-testid="today-protein-cue"]')?.textContent).toBe("37 g to your protein target");
  });

  it("in protein focus says the target is met once it is", () => {
    const host = mount(createElement(DiaryNutrientPreview, cardProps({ macros: [macro({ grams: 120, fill: 1 })], proteinFocus: true }, 900)));
    expect(host.querySelector('[data-testid="today-protein-cue"]')?.textContent).toBe("Protein target met");
  });

  it("has no all-caps labels, no '+N micros' and never says deficient", () => {
    const host = mount(createElement(DiaryNutrientPreview, cardProps({ macros: [macro({})], proteinFocus: true }, 500)));
    const words = (host.textContent ?? "").match(/[A-Za-z]{2,}/g) ?? [];
    expect(words.filter((w) => w === w.toUpperCase())).toEqual([]);
    expect(host.textContent).not.toMatch(/\+\s*\d+\s*micros/i);
    expect(host.textContent).not.toMatch(/deficien/i);
  });

  it("expands in place from the card and the ring and ranks the selected macro's foods", () => {
    const macroSources = vi.fn((id: MacroColumnModel["id"]): [string, number][] => id === "protein"
      ? [["Almonds", 4], ["Greek yogurt", 16], ["Kefir", 0]]
      : [["Beans", 25], ["Rice", 50]]);
    const macros = [
      macro({}),
      macro({ id: "carbohydrates", label: "Carbs", grams: 113, targetGrams: 250, fill: 0.452 }),
      macro({ id: "totalFat", label: "Fat", grams: 37, targetGrams: 67, fill: 0.552 }),
    ];
    const host = mount(createElement(DiaryNutrientPreview, cardProps({ macroSources, macros }, 1037)));
    const card = host.querySelector<HTMLElement>('[data-testid="score-page-ring"]')!;
    const stage = card.querySelector<HTMLElement>('[data-testid="score-stage"]')!;
    act(() => card.querySelector<HTMLElement>('[data-testid="today-kcal"]')!.click());
    expect(stage.getAttribute("aria-expanded")).toBe("true");
    expect(card.querySelectorAll(".macro-hit")).toHaveLength(3);
    expect(card.querySelectorAll(".today-macro-goal")).toHaveLength(0);
    act(() => card.querySelector<HTMLButtonElement>('[data-macro="protein"] .macro-hit')!.click());
    expect(macroSources).toHaveBeenCalledWith("protein");
    expect(card.querySelector(".today-sources")?.textContent).toContain("Greek yogurt16 gAlmonds4 gKefir0 g");
    const proteinFills = [...card.querySelectorAll<HTMLElement>(".today-source-fill")];
    expect(proteinFills.map((fill) => fill.style.getPropertyValue("--source-share"))).toEqual(["1", "0.25", "0"]);
    expect(proteinFills[0].style.background).toBe("#5DBB3F");
    expect(card.querySelector('[data-testid="score-groups"]')).toBeTruthy();
    act(() => card.querySelector<HTMLButtonElement>('[data-macro="carbohydrates"] .macro-hit')!.click());
    expect(macroSources).toHaveBeenCalledWith("carbohydrates");
    expect(card.querySelector('[data-macro="carbohydrates"] .macro-hit')?.getAttribute("aria-pressed")).toBe("true");
    expect(card.querySelector('[data-macro="protein"] .macro-hit')?.getAttribute("aria-pressed")).toBe("false");
    expect(card.querySelector(".today-sources")?.textContent).toContain("Rice50 gBeans25 g");
    const carbFills = [...card.querySelectorAll<HTMLElement>(".today-source-fill")];
    expect(carbFills.map((fill) => fill.style.getPropertyValue("--source-share"))).toEqual(["1", "0.5"]);
    expect(carbFills[0].style.background).toBe("#4C7DF0");
    act(() => stage.click());
    expect(stage.getAttribute("aria-expanded")).toBe("false");
    expect(card.querySelector(".today-sources")).toBeNull();
    expect(card.querySelectorAll(".macro-hit")).toHaveLength(0);
    expect(card.querySelectorAll(".today-macro-goal")).toHaveLength(3);
    act(() => stage.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(stage.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector('[data-testid="nutrient-map"]')).toBeNull();
  });

  it("for someone without their own targets keeps the grams and draws no bar or goal, collapsed or expanded", () => {
    const macros = [
      macro({ personalized: false, targetGrams: null, targetText: "", grams: 41, fill: 0 }),
      macro({ id: "carbohydrates", label: "Carbs", personalized: false, targetGrams: null, targetText: "", grams: 120, fill: 0 }),
      macro({ id: "totalFat", label: "Fat", personalized: false, targetGrams: null, targetText: "", grams: 30, fill: 0 }),
    ];
    const macroSources = vi.fn((): [string, number][] => [["Chicken", 20]]);
    const host = mount(createElement(DiaryNutrientPreview, cardProps({ macros, macroSources }, 900)));
    const nums = () => [...host.querySelectorAll('[data-testid="today-macros"] .today-macro-num')].map((n) => n.textContent);
    expect(nums()).toEqual(["41 g", "120 g", "30 g"]);
    expect(host.querySelector(".today-macro-goal")).toBeNull();
    expect(host.querySelector(".today-macro-track")).toBeNull();
    expect(host.querySelector(".mike-score-of")?.textContent).toBe("of 100");
    act(() => host.querySelector<HTMLElement>('[data-testid="today-kcal"]')!.click());
    expect(host.querySelectorAll(".macro-hit")).toHaveLength(3);
    expect(nums()).toEqual(["41 g", "120 g", "30 g"]);
    expect(host.querySelector(".today-macro-goal")).toBeNull();
    expect(host.querySelector(".today-macro-track")).toBeNull();
    act(() => host.querySelector<HTMLButtonElement>('[data-macro="protein"] .macro-hit')!.click());
    expect(host.querySelector(".today-sources")?.textContent).toContain("Chicken20 g");
  });

  it("never reads the GLP-1 answer itself or reports anything to analytics", () => {
    const root = join(__dirname, "..");
    for (const file of ["src/components/DiaryNutrientPreview.tsx", "src/components/todayGlanceModel.ts", "src/components/DiaryScreen.tsx"]) {
      const source = readFileSync(join(root, file), "utf8");
      expect(source, file).not.toMatch(/glp-?1/i);
    }
    for (const file of ["src/components/DiaryNutrientPreview.tsx", "src/components/todayGlanceModel.ts"]) {
      const source = readFileSync(join(root, file), "utf8");
      expect(source, file).not.toMatch(/lib\/analytics|trackEvent|superwall/i);
    }
  });
});

describe("the /trends/micros route", () => {
  const slice = (over: Partial<RouteStateSlice>): RouteStateSlice => ({
    view: "nutrients",
    selectedDate: "2026-12-15",
    searchOpen: false,
    customOpen: false,
    quickLogOpen: false,
    portion: null,
    nutrientDetail: null,
    mealIdeaKey: null,
    signinMode: "signup",
    ...over,
  });

  it("parses, formats and round-trips", () => {
    expect(parseWebPath("/trends/micros", "2026-12-15")).toEqual({ route: { kind: "micros" }, valid: true });
    expect(parseWebPath("/trends/MICROS", "2026-12-15").route).toEqual({ kind: "micros" });
    expect(parseWebPath("/trends/micros/extra", "2026-12-15")).toEqual({ route: { kind: "trends" }, valid: false });
    expect(formatWebRoute({ kind: "micros" })).toBe("/trends/micros");
    // Nutrient slugs still win their own paths.
    expect(parseWebPath("/trends/vitamin-c", "2026-12-15").route).toEqual({ kind: "nutrient", nutrient: "vitaminC" });
  });

  it("is the URL while Trends shows the Micros page, and a nutrient on top of it keeps its own", () => {
    expect(routeForState(slice({ trendsPage: "micros" }))).toEqual({ kind: "micros" });
    expect(routeForState(slice({ trendsPage: null }))).toEqual({ kind: "trends" });
    expect(routeForState(slice({ trendsPage: "micros", nutrientDetail: "fiber" }))).toEqual({ kind: "nutrient", nutrient: "fiber" });
  });

  it("the ring's action lands on Trends with the Micros page, and leaving clears it", () => {
    let s = initialAppState();
    s = reducer(s, { type: "openTrendsMicros" });
    expect(s.view).toBe("nutrients");
    expect(s.trendsPage).toBe("micros");
    expect(reducer(s, { type: "closeTrendsPage" }).trendsPage).toBeNull();
    expect(reducer(s, { type: "navigate", view: "diary" }).trendsPage).toBeNull();
    expect(applyWebRoute(initialAppState(), { kind: "micros" }).trendsPage).toBe("micros");
    expect(applyWebRoute(s, { kind: "trends" }).trendsPage).toBeNull();
  });

  it("Trends opens with the Micros page already pushed, and Back returns to Trends", async () => {
    let dispatchRef: ReturnType<typeof useAppState>["dispatch"] | null = null;
    let stateRef: ReturnType<typeof useAppState>["state"] | null = null;
    function Probe() {
      const { state, dispatch } = useAppState();
      dispatchRef = dispatch;
      stateRef = state;
      return state.view === "nutrients" ? createElement(NutrientsScreen) : null;
    }
    mount(createElement(AuthProvider, null, createElement(AppStateProvider, null, createElement(ReminderProvider, null, createElement(Probe)))));
    act(() => dispatchRef!({ type: "openTrendsMicros" }));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
    expect(document.querySelector('[data-testid="micros-detail-page"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="nutrient-table"]')).not.toBeNull();

    act(() => document.querySelector<HTMLButtonElement>('[data-testid="micros-detail-page"] .chart-detail-back')!.click());
    expect(stateRef!.trendsPage).toBeNull();
    expect(stateRef!.view).toBe("nutrients");
  });
});
