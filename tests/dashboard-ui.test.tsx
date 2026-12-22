import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildDashboardInsights } from "../src/lib/dashboardInsights";
import { computeTotals, type NutrientTotal } from "../src/lib/nutrition";
import { BodyTiles, DiaryNutrientPreview, mikeTipText } from "../src/components/DiaryNutrientPreview";
import {
  buildCaloriesLeft,
  buildMacroColumns,
  buildMicronutrientScore,
  MICRONUTRIENT_RING_SEGMENTS,
  SCORE_NUTRIENT_IDS,
  scoreDeltaText,
  selectDiaryTargets,
} from "../src/components/diaryNutrientPreviewModel";
import { DashboardInsights } from "../src/components/DashboardInsights";
import { NUTRIENT_MAP, type NutrientId } from "../src/data/nutrients";
import type { DiaryEntry } from "../src/lib/storage";
import type { Food } from "../src/data/foodTypes";

const date = "2026-11-18";
const entry: DiaryEntry = { id: "real-1", foodId: "food", date, meal: "lunch", grams: 100, name: "Food", addedAt: 0 };
const unknownFood: Food = { id: "food", name: "Food", source: "label", servings: [], per100g: {} };
const reported: Food = { ...unknownFood, per100g: { energy: 656, protein: 42.5, totalFat: 20, carbohydrates: 85 } };
let cleanup: (() => void) | undefined;

function mount(node: ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  cleanup = () => { act(() => root.unmount()); host.remove(); };
  return host;
}

/** The Today hero for a day's entries, built the way DiaryScreen builds it. */
function hero(entries: DiaryEntry[], food: Food, previousWeekScore: number | null = null, onSeeAll = vi.fn(), personalized = true) {
  const { totals } = computeTotals(entries, () => food);
  const profile = {};
  const hasEntries = entries.length > 0;
  const targets = selectDiaryTargets(profile);
  const score = buildMicronutrientScore(totals, profile, hasEntries);
  return (
    <DiaryNutrientPreview
      score={score}
      deltaText={scoreDeltaText(score.score, previousWeekScore)}
      calories={buildCaloriesLeft(totals, targets.energy, hasEntries)}
      macros={buildMacroColumns(totals, targets, hasEntries, false, personalized)}
      hasEntries={hasEntries}
      onSeeAll={onSeeAll}
    />
  );
}

function totalsFor(values: Partial<Record<NutrientId, number>>): Record<NutrientId, NutrientTotal> {
  const out = {} as Record<NutrientId, NutrientTotal>;
  for (const id of Object.keys(NUTRIENT_MAP) as NutrientId[]) {
    const value = values[id];
    out[id] = { id, label: NUTRIENT_MAP[id].label, unit: NUTRIENT_MAP[id].unit, sum: value ?? null, complete: true };
  }
  return out;
}

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.unstubAllGlobals();
});

describe("Today hero and calories block", () => {
  it("shows calories left and the three macro columns inside the summary card, in whole grams", () => {
    const host = mount(hero([entry], reported));
    const card = host.querySelector('[data-testid="score-page-ring"]')!;
    expect(card.querySelector('[data-testid="kcal-eaten"]')?.textContent).toBe("656");
    expect(card.querySelector('[data-testid="kcal-left"]')?.textContent).toBe("1,344");
    expect(card.querySelector(".today-kcal-sub")?.textContent).toBe("of 2,000 kcal");
    const macros = card.querySelector('[data-testid="today-macros"]')!;
    expect(macros.querySelectorAll("[data-macro]")).toHaveLength(3);
    expect(macros.querySelector('[data-macro="protein"]')?.textContent).toContain("43 g/ 100 g");
    expect(macros.querySelector('[data-macro="carbohydrates"]')?.textContent).toContain("85 g/ 247 g");
    expect(macros.querySelector('[data-macro="totalFat"]')?.textContent).toContain("20 g/ 68 g");
    // One VoiceOver-friendly list item per macro; the bars are presentation only.
    expect(macros.querySelector('[data-macro="protein"]')?.getAttribute("aria-label")).toBe("Protein 43 of 100 grams");
    for (const track of macros.querySelectorAll(".today-macro-track")) expect(track.getAttribute("role")).toBe("presentation");
    expect(macros.querySelectorAll(".today-macro-track")).toHaveLength(3);
    // The old separate calories card and scroll strip are gone.
    expect(host.querySelector(".mike-kcal-hero")).toBeNull();
    expect(host.querySelector('[data-testid="calories-macros"]')).toBeNull();
    expect(host.querySelector('[data-testid="pinned-summary"]')).toBeNull();
  });

  it("sizes each bar to the share of the target, and caps an over-target macro at full width in the same colour", () => {
    const host = mount(hero([entry], reported));
    const fill = (id: string) => host.querySelector<HTMLElement>(`[data-testid="today-macro-fill-${id}"]`)!;
    expect(fill("protein").style.width).toBe("43%");
    expect(fill("carbohydrates").style.width).toBe("34%");
    cleanup?.();
    const big = { ...reported, per100g: { ...reported.per100g, protein: 400 } } as Food;
    const over = mount(hero([entry], big));
    const bar = over.querySelector<HTMLElement>('[data-testid="today-macro-fill-protein"]')!;
    expect(bar.style.width).toBe("100%");
    expect(bar.className).not.toMatch(/over/);
    expect(over.querySelector('[data-macro="protein"]')?.className).not.toMatch(/over/);
    expect(over.querySelector('[data-macro="protein"]')?.textContent).toContain("400 g/ 100 g");
  });

  it("with no personalised target shows grams only: no target, no bar, no track, no prompt", () => {
    const host = mount(hero([entry], reported, null, vi.fn(), false));
    const macros = host.querySelector('[data-testid="today-macros"]')!;
    expect(macros.querySelector('[data-macro="protein"]')?.textContent).toBe("Protein43 g");
    expect(macros.querySelector('[data-macro="carbohydrates"]')?.textContent).toBe("Carbs85 g");
    expect(macros.querySelector('[data-macro="protein"]')?.getAttribute("aria-label")).toBe("Protein 43 grams");
    expect(macros.textContent).not.toContain("/");
    expect(macros.querySelector(".today-macro-track")).toBeNull();
    expect(macros.querySelector(".today-macro-fill")).toBeNull();
    expect(host.querySelector('[data-testid="today-macros"] button, [data-testid="today-macros"] a')).toBeNull();
    expect(host.textContent).not.toMatch(/set (your )?targets|add your details|personali[sz]e/i);
    // The kcal block still reads against the general reference.
    expect(host.querySelector(".today-kcal-sub")?.textContent).toBe("of 2,000 kcal");
  });

  it("says over when the day passes the calorie target", () => {
    const host = mount(hero([entry], { ...reported, per100g: { ...reported.per100g, energy: 2140 } }));
    expect(host.querySelector('[data-testid="kcal-left"]')?.textContent).toBe("140");
    expect(host.querySelector(".today-kcal-left")?.textContent).toBe("140 over");
    expect(host.querySelector(".today-kcal")?.getAttribute("data-over")).toBe("true");
  });

  it("keeps unreported energy and macros as an em dash", () => {
    const host = mount(hero([entry], unknownFood));
    expect(host.querySelector('[data-testid="kcal-eaten"]')?.textContent).toBe("—");
    expect(host.querySelector('[data-macro="protein"] .today-macro-num')?.textContent).toBe("—");
    expect(host.querySelector('[data-macro="protein"]')?.getAttribute("aria-label")).toBe("Protein, no amount yet");
  });

  it("starts an empty day at the full calorie target with no score", () => {
    const host = mount(hero([], unknownFood));
    expect(host.querySelector('[data-testid="kcal-left"]')?.textContent).toBe("2,000");
    expect(host.querySelector('[data-macro="protein"]')?.textContent).toContain("0 g/ 100 g");
    expect(host.querySelector('[data-testid="score-number"]')?.textContent).toBe("—");
    expect(host.querySelector('[data-testid="score-delta"]')).toBeNull();
    expect(host.querySelector('[data-testid="score-low"]')).toBeNull();
    expect(host.textContent).not.toContain("Low today");
  });

  it("draws the v7 gauge from the shared score: one flat arc per group over the 28 nutrients", () => {
    const host = mount(hero([entry], reported));
    expect(MICRONUTRIENT_RING_SEGMENTS).toBe(28);
    expect(host.querySelectorAll('[data-testid="score-gauge"]')).toHaveLength(1);
    const groups = [...host.querySelectorAll("[data-testid='score-gauge'] g[data-group]")].map((g) => g.getAttribute("data-group"));
    expect(groups).toEqual(["vitamin", "mineral", "electrolyte"]);
    // Three continuous arcs, not 28 segments.
    expect(host.querySelectorAll(".mike-score-seg")).toHaveLength(0);
    expect(host.querySelectorAll(".mike-gauge-fill")).toHaveLength(3);
  });

  it("shows one number in the centre (the 0 to 100 score) and covered micros as the small line beside it", () => {
    const host = mount(hero([entry], reported));
    const centre = host.querySelector('[data-testid="score-number"]')?.textContent ?? "";
    expect(centre).toMatch(/^\d+$/);
    expect(host.querySelector(".mike-score-of")?.textContent).toBe("of 100");
    expect(host.querySelector(".mike-score-caption")?.textContent).toMatch(/^\d+ of 28 covered$/);
  });

  it("makes each gauge arc show its group's covered count out of its total, the legend's own numbers", () => {
    // A food that covers vitamin C, potassium and a few more, so the arcs are not all empty.
    const rich = { ...reported, per100g: { ...reported.per100g, vitaminC: 5000, potassium: 20000, chloride: 20000, calcium: 20000, vitaminD: 5000 } } as Food;
    const host = mount(hero([entry], rich));
    const legend = new Map<string, [number, number]>();
    for (const li of host.querySelectorAll("[data-testid='score-groups'] li")) {
      const m = /^(\d+)\/(\d+)$/.exec(li.querySelector(".glance-count")?.textContent ?? "")!;
      legend.set(li.getAttribute("data-group")!, [Number(m[1]), Number(m[2])]);
    }
    const arcs = new Map([...host.querySelectorAll("[data-testid='score-gauge'] g[data-group]")].map((g) => [g.getAttribute("data-group")!, Number(g.getAttribute("data-fill"))]));
    const pairs: Array<[string, string]> = [["vitamins", "vitamin"], ["minerals", "mineral"], ["electrolytes", "electrolyte"]];
    let anyCovered = false;
    for (const [legendKey, arcKey] of pairs) {
      const [covered, total] = legend.get(legendKey)!;
      expect(arcs.get(arcKey), `${arcKey} arc`).toBeCloseTo(covered / total, 3);
      if (covered > 0) anyCovered = true;
    }
    expect(anyCovered).toBe(true);
  });

  it("never reports an empty day's arcs as covered", () => {
    const host = mount(hero([], unknownFood));
    const fills = [...host.querySelectorAll("[data-testid='score-gauge'] g[data-fill]")].map((g) => g.getAttribute("data-fill"));
    expect(fills).toEqual(["0.000", "0.000", "0.000"]);
  });

  it("does not invent low nutrients for a food that reports no micronutrients", () => {
    const host = mount(hero([entry], reported));
    expect(host.querySelectorAll('[data-segment="low"]')).toHaveLength(0);
    expect(host.textContent).not.toContain("Low today");
  });

  it("has no Low today row under the score card", () => {
    const host = mount(hero([entry], reported));
    expect(host.querySelector('[data-testid="score-low"]')).toBeNull();
    expect(host.querySelector(".mike-score-low")).toBeNull();
  });
});

describe("micronutrient score", () => {
  it("counts a reached nutrient as covered and a measured zero as low", () => {
    const score = buildMicronutrientScore(totalsFor({ vitaminC: 1000, vitaminD: 0 }), {}, true);
    expect(score.segments.find((s) => s.id === "vitaminC")?.state).toBe("covered");
    expect(score.segments.find((s) => s.id === "vitaminD")?.state).toBe("low");
    expect(score.lowLabels).toContain("Vitamin D");
    expect(score.covered).toBeGreaterThanOrEqual(1);
    expect(score.score).not.toBeNull();
  });

  it("uses the registry's segment count, never sodium", () => {
    const score = buildMicronutrientScore(totalsFor({}), {}, true);
    expect(SCORE_NUTRIENT_IDS).toHaveLength(MICRONUTRIENT_RING_SEGMENTS);
    expect(score.total).toBe(SCORE_NUTRIENT_IDS.length);
    expect(score.segments.some((s) => s.id === "sodium")).toBe(false);
    expect(score.vitamins.total + score.minerals.total + score.electrolytes.total).toBe(score.total);
  });

  it("shows the change against last week only when last week has data", () => {
    expect(scoreDeltaText(72, 66)).toBe("+6 vs last week");
    expect(scoreDeltaText(60, 66)).toBe("−6 vs last week");
    expect(scoreDeltaText(72, null)).toBe("—");
    const host = mount(hero([entry], reported, 66));
    expect(host.querySelector('[data-testid="score-delta"]')?.textContent).toBe("−66 vs last week");
  });
});

describe("Mike tip", () => {
  it("writes Mike's tip from measured lows only", () => {
    const empty = buildMicronutrientScore(totalsFor({}), {}, false);
    expect(mikeTipText(empty, false)).toMatch(/Log a meal/);
    const low = buildMicronutrientScore(totalsFor({ vitaminD: 0 }), {}, true);
    expect(mikeTipText(low, true)).toContain("Still low on Vitamin D");
    const none = buildMicronutrientScore(totalsFor({ vitaminC: 1000 }), {}, true);
    expect(mikeTipText(none, true)).toMatch(/Nothing measured is low/);
  });
});

describe("body tiles", () => {
  it("offers Apple Health once and never shows a fabricated number", () => {
    const onConnect = vi.fn();
    const host = mount(<BodyTiles appleHealthConnected={false} onConnect={onConnect} />);
    expect(host.querySelectorAll(".mike-tile-value")).toHaveLength(0);
    const buttons = host.querySelectorAll<HTMLButtonElement>(".mike-tile-connect");
    expect(buttons).toHaveLength(1);
    act(() => buttons[0].click());
    expect(onConnect).toHaveBeenCalledOnce();
  });

  it("shows a dash, not a number, once connected", () => {
    const host = mount(<BodyTiles appleHealthConnected onConnect={vi.fn()} />);
    const values = [...host.querySelectorAll(".mike-tile-value")].map((node) => node.textContent);
    expect(values).toEqual(["—", "—"]);
  });
});

describe("dashboard insights", () => {
  it("plots a single real point, draws the target, and opens both destinations", () => {
    const navigateNutrients = vi.fn();
    const navigatePreferences = vi.fn();
    const model = buildDashboardInsights([entry], () => reported, date);
    const host = mount(<DashboardInsights model={model} targetKcal={2_000} weightText="Add weight"
      onNavigateNutrients={navigateNutrients} onNavigatePreferences={navigatePreferences} />);
    expect(host.querySelectorAll("circle[data-date]")).toHaveLength(1);
    expect(host.querySelectorAll("rect")).toHaveLength(3);
    expect(host.querySelector('[data-testid="dashboard-energy-target-line"]')?.getAttribute("d")).toBe("M8 10h208");
    const [nutrition, energy] = host.querySelectorAll<HTMLButtonElement>(".mike-insight-card");
    act(() => { nutrition.click(); energy.click(); });
    expect(navigateNutrients).toHaveBeenCalledOnce();
    expect(navigatePreferences).toHaveBeenCalledOnce();
  });
});
