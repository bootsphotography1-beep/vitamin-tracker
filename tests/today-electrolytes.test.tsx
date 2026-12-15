import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { computeTotals } from "../src/lib/nutrition";
import type { NutrientTotal } from "../src/lib/nutrition";
import { DiaryNutrientPreview } from "../src/components/DiaryNutrientPreview";
import {
  buildCaloriesLeft,
  buildMacroColumns,
  buildMicronutrientScore,
  SCORE_NUTRIENT_IDS,
  selectDiaryTargets,
} from "../src/components/diaryNutrientPreviewModel";
import { groupAccent, segmentTopColor } from "../src/components/ScoreRing3D";
import { NUTRIENT_MAP, type NutrientId } from "../src/data/nutrients";

const read = (path: string) => readFileSync(resolve(__dirname, "..", path), "utf8");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const totalsFor = (values: Partial<Record<NutrientId, number>> = {}) => {
  const out = {} as Record<NutrientId, NutrientTotal>;
  for (const id of Object.keys(NUTRIENT_MAP) as NutrientId[]) {
    out[id] = { id, label: NUTRIENT_MAP[id].label, unit: NUTRIENT_MAP[id].unit, sum: values[id] ?? null, complete: true };
  }
  return out;
};

describe("Today summary electrolytes: one group, counted once", () => {
  it("partitions the scored nutrients: 14 vitamins, 12 minerals, 2 electrolytes, no id twice", () => {
    const score = buildMicronutrientScore(totalsFor(), {}, true);
    expect(new Set(SCORE_NUTRIENT_IDS).size).toBe(SCORE_NUTRIENT_IDS.length);
    expect(score.segments.map((s) => s.id)).toEqual(SCORE_NUTRIENT_IDS);
    expect(score.vitamins.total).toBe(14);
    expect(score.minerals.total).toBe(12);
    expect(score.electrolytes.total).toBe(2);
    expect(score.vitamins.total + score.minerals.total + score.electrolytes.total).toBe(score.total);
    expect(score.electrolytes.total).toBe(
      score.vitamins.total + score.minerals.total + score.electrolytes.total - score.vitamins.total - score.minerals.total,
    );
    // Sodium is a limit, never a scored segment; electrolytes are potassium and chloride.
    expect(score.segments.some((s) => s.id === "sodium")).toBe(false);
    expect(score.segments.filter((s) => s.group === "electrolyte").map((s) => s.id)).toEqual(["potassium", "chloride"]);
    // Each segment names exactly one group, and the group totals rebuild the day's total.
    for (const segment of score.segments) expect(["vitamin", "mineral", "electrolyte"]).toContain(segment.group);
    expect(score.segments.filter((s) => s.group === "vitamin")).toHaveLength(score.vitamins.total);
    expect(score.segments.filter((s) => s.group === "mineral")).toHaveLength(score.minerals.total);
    expect(score.segments.filter((s) => s.group === "electrolyte")).toHaveLength(score.electrolytes.total);
  });

  it("counts a covered electrolyte once, in electrolytes only, and minerals separately", () => {
    const score = buildMicronutrientScore(
      totalsFor({ potassium: 5000, chloride: 4000, calcium: 2000, magnesium: 500 }),
      {},
      true,
    );
    expect(score.electrolytes.covered).toBe(2);
    expect(score.minerals.covered).toBe(2);
    expect(score.vitamins.total + score.minerals.total + score.electrolytes.total).toBe(score.total);
    expect(score.vitamins.covered + score.minerals.covered + score.electrolytes.covered).toBe(score.covered);
    expect(score.covered).toBe(4);
    // Calcium and magnesium stay minerals: covering them must not move the electrolyte count.
    const mineralsOnly = buildMicronutrientScore(totalsFor({ calcium: 2000, magnesium: 500 }), {}, true);
    expect(mineralsOnly.electrolytes.covered).toBe(0);
    expect(mineralsOnly.minerals.covered).toBe(2);
  });
});

describe("Today summary electrolytes: colours match the design in both themes", () => {
  it("uses green #1F9254 in light mode and lime #AFF36A in dark mode on the ring", () => {
    expect(groupAccent(false, "electrolyte")).toBe(0x1f9254);
    expect(groupAccent(true, "electrolyte")).toBe(0xaff36a);
    expect(segmentTopColor(1, false, "electrolyte")).toBe(0x1f9254);
    expect(segmentTopColor(1, true, "electrolyte")).toBe(0xaff36a);
    // Vitamins and minerals keep their own colours beside it.
    expect(groupAccent(false, "vitamin")).toBe(0xff8a3d);
    expect(groupAccent(false, "mineral")).toBe(0x1e7fe8);
    expect(groupAccent(true, "mineral")).toBe(0x4da3ff);
  });

  it("scoped --gauge-electrolyte on the summary card carries the same two colours to the dot and arc", () => {
    const css = read("src/styles/today-summary.css");
    expect(css).toMatch(/\.mike-bento-score \{[^}]*--gauge-electrolyte: #1f9254;/);
    expect(css).toMatch(/:root:not\(\[data-theme="light"\]\) \.mike-bento-score \{[^}]*--gauge-electrolyte: #aff36a;/);
    expect(css).toMatch(/:root\[data-theme="dark"\] \.mike-bento-score \{[^}]*--gauge-electrolyte: #aff36a;/);
  });
});

describe("Today summary electrolytes: the card row and the third arc", () => {
  function mountCard() {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const { totals } = computeTotals([], () => undefined);
    const targets = selectDiaryTargets({});
    const score = buildMicronutrientScore(
      totalsFor({ potassium: 5000, chloride: 4000, calcium: 2000 }),
      {},
      true,
    );
    act(() =>
      root.render(
        createElement(DiaryNutrientPreview, {
          score,
          deltaText: "—",
          calories: buildCaloriesLeft(totals, targets.energy, false),
          macros: buildMacroColumns(totals, targets, false),
          hasEntries: true,
          pages: [],
        }),
      ),
    );
    return { host, unmount: () => { act(() => root.unmount()); host.remove(); } };
  }

  it("renders the Electrolytes row last, styled like the other rows, with its own count", () => {
    const { host, unmount } = mountCard();
    const rows = Array.from(host.querySelectorAll('[data-testid="score-groups"] li'));
    expect(rows.map((li) => li.getAttribute("data-group"))).toEqual(["vitamins", "minerals", "electrolytes"]);
    for (const li of rows) {
      expect(li.querySelector(".glance-segments")).not.toBeNull();
      expect(li.querySelector(".mike-group-label")).not.toBeNull();
      expect(li.querySelector(".glance-count strong")).not.toBeNull();
    }
    const byGroup = new Map(rows.map((li) => [li.getAttribute("data-group"), li.querySelector(".glance-count")?.textContent]));
    expect(byGroup.get("vitamins")).toBe("0/14");
    expect(byGroup.get("minerals")).toBe("1/12");
    expect(byGroup.get("electrolytes")).toBe("2/2");
    unmount();
  });

  it("shows a third gauge arc for electrolytes, filled by its covered share and green through the card token", () => {
    const { host, unmount } = mountCard();
    const arcs = Array.from(host.querySelectorAll("[data-testid='score-gauge'] g[data-group]"));
    expect(arcs.map((g) => g.getAttribute("data-group"))).toEqual(["vitamin", "mineral", "electrolyte"]);
    const electrolyte = arcs.find((g) => g.getAttribute("data-group") === "electrolyte")!;
    expect(electrolyte.getAttribute("data-fill")).toBe("1.000");
    const fill = electrolyte.querySelector(".mike-gauge-fill");
    expect(fill?.getAttribute("style") ?? "").toContain("var(--gauge-electrolyte)");
    unmount();
  });
});
