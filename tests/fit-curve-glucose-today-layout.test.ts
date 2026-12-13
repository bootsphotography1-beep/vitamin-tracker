import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defaultSpan, fitCurves, fitSeries, loessRun, splitRuns } from "../src/components/charts/fitCurve";
import {
  GLUCOSE_RANGE_MG_DL,
  defaultGlucoseUnit,
  formatGlucose,
  formatGlucoseChange,
  formatRange,
  mealGlucose,
  mealMarkers,
  summarizeGlucose,
} from "../src/lib/glucose";
import { sanitizeAppleHealthGlucoseDaily, sanitizeAppleHealthGlucoseReadings } from "../src/lib/appleHealth";
import {
  DEFAULT_TODAY_LAYOUT,
  TODAY_LAYOUT_KEY,
  loadTodayLayout,
  consumeTodayEditRequest,
  moveTodaySection,
  normalizeTodayLayout,
  reorderVisibleTodaySections,
  requestTodayEdit,
  saveTodayLayout,
  setTodaySectionVisible,
  visibleTodaySections,
  TODAY_SECTION_IDS,
  TODAY_SECTIONS,
} from "../src/lib/todayLayout";
import { renderTodaySections } from "../src/components/DiaryScreen";
import type { DiaryEntry } from "../src/lib/storage";

const read = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");

describe("best-fit curve (LOESS)", () => {
  it("recovers a straight line exactly and never extrapolates", () => {
    const pts = Array.from({ length: 12 }, (_, i) => ({ x: i, y: 3 * i + 5 }));
    const [curve] = fitCurves(pts);
    expect(curve[0].x).toBe(0);
    expect(curve[curve.length - 1].x).toBe(11);
    for (const p of curve) expect(p.y).toBeCloseTo(3 * p.x + 5, 6);
  });

  it("smooths noise: the fit is closer to the underlying curve than the points are", () => {
    const truth = (x: number) => 50 + 10 * Math.sin(x / 5);
    const noise = [3, -4, 2, -3, 4, -2, 3, -4, 1, -3, 4, -2, 3, -1, 2, -4, 3, -2, 4, -3, 2, -1, 3, -4, 2, -3, 1, -2, 4, -3];
    const pts = noise.map((n, i) => ({ x: i, y: truth(i) + n }));
    const [curve] = fitCurves(pts, { samples: 30 });
    const fitErr = curve.reduce((s, p) => s + Math.abs(p.y - truth(p.x)), 0) / curve.length;
    const rawErr = noise.reduce((s, n) => s + Math.abs(n), 0) / noise.length;
    expect(fitErr).toBeLessThan(rawErr * 0.6);
  });

  it("stays within the run's own lowest and highest values", () => {
    const pts = [0, 10, 0, 10, 0, 10, 0].map((y, x) => ({ x, y }));
    for (const curve of fitCurves(pts)) for (const p of curve) {
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(10);
    }
  });

  it("breaks across wide gaps and leaves short runs as points", () => {
    const pts = [0, 1, 2, 3, 20, 21].map((x) => ({ x, y: x }));
    expect(splitRuns(pts, 7).map((r) => r.length)).toEqual([4, 2]);
    const curves = fitCurves(pts, { maxGap: 7 });
    expect(curves).toHaveLength(1);
    expect(curves[0][curves[0].length - 1].x).toBe(3);
    expect(loessRun(pts.slice(0, 2))).toEqual([]);
  });

  it("index series skip nulls and a fixed bandwidth breaks where no reading is near", () => {
    expect(fitSeries([1, null, 3, 4, null, null, 7])).toHaveLength(1);
    const far = [0, 10, 20, 30, 200, 210, 220, 230].map((x) => ({ x, y: x / 10 }));
    expect(fitCurves(far, { bandwidth: 25 }).length).toBe(2);
    expect(defaultSpan(5)).toBe(1);
    expect(defaultSpan(100)).toBeCloseTo(0.3);
  });
});

describe("glucose model", () => {
  const at = (h: number, m = 0) => new Date(2026, 11, 8, h, m).getTime();
  const reading = (h: number, m: number, mgDl: number) => ({ tMs: at(h, m), mgDl });

  it("formats both units and the reference range", () => {
    expect(formatGlucose(112, "mg/dL")).toBe("112");
    expect(formatGlucose(112, "mmol/L")).toBe("6.2");
    expect(formatRange("mg/dL")).toBe("70–180 mg/dL");
    expect(formatRange("mmol/L")).toBe("3.9–10.0 mmol/L");
    expect(formatGlucoseChange(38, "mg/dL")).toBe("+38");
    expect(formatGlucoseChange(-18, "mmol/L")).toBe("−1.0");
    expect(defaultGlucoseUnit("US")).toBe("mg/dL");
    expect(defaultGlucoseUnit("GB")).toBe("mmol/L");
    expect(defaultGlucoseUnit(null)).toBe("mg/dL");
  });

  it("summarises readings: average, variability and time in range", () => {
    const s = summarizeGlucose([reading(8, 0, 60), reading(9, 0, 100), reading(10, 0, 140), reading(11, 0, 200)]);
    expect(s.count).toBe(4);
    expect(s.averageMgDl).toBe(125);
    expect(s.below).toBe(0.25);
    expect(s.inRange).toBe(0.5);
    expect(s.above).toBe(0.25);
    expect(s.cvPercent).toBeGreaterThan(0);
    expect(summarizeGlucose([]).averageMgDl).toBeNull();
    expect(GLUCOSE_RANGE_MG_DL).toEqual({ low: 70, high: 180 });
  });

  it("places one marker per meal at its earliest entry, and skips entries timed on another day", () => {
    const entry = (id: string, meal: DiaryEntry["meal"], addedAt: number): DiaryEntry => ({
      id, date: "2026-12-08", foodId: "f", grams: 100, name: "x", meal, addedAt,
    });
    const markers = mealMarkers(
      [entry("a", "lunch", at(12, 40)), entry("b", "lunch", at(12, 30)), entry("c", "dinner", at(19)), entry("d", "breakfast", new Date(2026, 11, 9, 8).getTime())],
      "2026-12-08",
      () => 30,
    );
    expect(markers.map((m) => m.meal)).toEqual(["lunch", "dinner"]);
    expect(markers[0]).toMatchObject({ timeMs: at(12, 30), carbsG: 60 });
  });

  it("reports the rise after a meal only with enough readings, never guessing", () => {
    const meal = [{ meal: "lunch" as const, timeMs: at(12, 30), carbsG: 60 }];
    const samples = [reading(12, 20, 100), reading(12, 50, 130), reading(13, 20, 150), reading(13, 50, 120)];
    const [m] = mealGlucose(meal, samples);
    expect(m).toMatchObject({ baselineMgDl: 100, peakMgDl: 150, riseMgDl: 50, readingsAfter: 3 });
    const [sparse] = mealGlucose(meal, samples.slice(0, 2));
    expect(sparse.riseMgDl).toBeNull();
    expect(sparse.peakMgDl).toBeNull();
  });

  it("sanitises bridge payloads: bad readings and days are dropped", () => {
    const r = sanitizeAppleHealthGlucoseReadings({
      status: "ok",
      samples: [
        { t: "2026-12-08T12:00:00Z", mgDl: 110, mealTime: "after", source: "Dexcom G7", userEntered: false },
        { t: "2026-12-08T11:00:00Z", mgDl: 95 },
        { t: "nope", mgDl: 90 },
        { t: "2026-12-08T13:00:00Z", mgDl: 5000 },
        { t: "2026-12-08T13:00:00Z", mgDl: Number.NaN },
      ],
    });
    expect(r.status).toBe("ok");
    expect(r.samples.map((s) => s.mgDl)).toEqual([95, 110]);
    expect(r.samples[1]).toMatchObject({ mealTime: "after", source: "Dexcom G7", userEntered: false });
    expect(sanitizeAppleHealthGlucoseReadings({ status: "denied" }).status).toBe("denied");
    expect(sanitizeAppleHealthGlucoseReadings(null).status).toBe("unavailable");
    const d = sanitizeAppleHealthGlucoseDaily({ status: "ok", days: [{ date: "2026-12-08", avgMgDl: 120, minMgDl: 80 }, { date: "bad", avgMgDl: 1 }] });
    expect(d.days).toEqual([{ date: "2026-12-08", avgMgDl: 120, minMgDl: 80 }]);
  });

  it("keeps glucose out of analytics and the AI coach", () => {
    for (const file of ["src/lib/mikeChat.ts", "src/lib/mikeConversation.ts", "src/lib/mikeRecipeAssistant.ts", "src/lib/analytics.ts"]) {
      expect(read(file)).not.toMatch(/glucose/i);
    }
    const ui = read("src/components/GlucoseCharts.tsx");
    expect(ui).not.toContain("trackEvent");
    expect(ui).not.toContain("localStorage");
  });
});

describe("configurable Today layout", () => {
  afterEach(() => window.localStorage.removeItem(TODAY_LAYOUT_KEY));

  it("starts on the default order with Glucose off", () => {
    expect(visibleTodaySections(DEFAULT_TODAY_LAYOUT)).toEqual(["week", "score", "meals", "summary"]);
    expect(loadTodayLayout()).toEqual(DEFAULT_TODAY_LAYOUT);
  });

  it("moves, hides and saves; Meals can move but not hide", () => {
    let layout = moveTodaySection(DEFAULT_TODAY_LAYOUT, "score", -1);
    expect(layout.order.slice(0, 3)).toEqual(["score", "week", "meals"]);
    expect(moveTodaySection(layout, "score", -1)).toBe(layout);
    layout = setTodaySectionVisible(layout, "summary", false);
    layout = setTodaySectionVisible(layout, "glucose", true);
    layout = setTodaySectionVisible(layout, "meals", false);
    expect(visibleTodaySections(layout)).toEqual(["score", "week", "meals", "glucose"]);
    saveTodayLayout(layout);
    expect(loadTodayLayout()).toEqual(layout);
  });

  it("repairs stored layouts: unknown ids dropped, new sections added in place and in their default state", () => {
    const fixed = normalizeTodayLayout({ order: ["meals", "bogus", "week", "meals"], hidden: ["meals", "week", "nope"] });
    expect(fixed.order[0]).toBe("meals");
    expect(fixed.order).toHaveLength(5);
    expect(new Set(fixed.order).size).toBe(5);
    expect(fixed.hidden).toContain("week");
    expect(fixed.hidden).not.toContain("meals");
    expect(fixed.hidden).toContain("glucose");
  });

  it("drops a stored calories id (the separate Calories card is gone, macros live in the summary card)", () => {
    expect(TODAY_SECTION_IDS as readonly string[]).not.toContain("calories");
    const fixed = normalizeTodayLayout({
      order: ["week", "calories", "score", "meals", "body", "glucose", "summary"],
      hidden: ["calories", "glucose"],
      known: ["week", "calories", "score", "meals", "body", "glucose", "summary"],
    });
    expect(fixed.order as readonly string[]).not.toContain("calories");
    expect(fixed.hidden as readonly string[]).not.toContain("calories");
    expect(fixed.order).toEqual(["week", "score", "meals", "glucose", "summary"]);
    expect(fixed.hidden).toEqual(["glucose"]);
    window.localStorage.setItem(TODAY_LAYOUT_KEY, JSON.stringify({ order: ["calories", "score"], hidden: [] }));
    expect(loadTodayLayout().order as readonly string[]).not.toContain("calories");
  });

  it("drops a stored body id (Sleep & weight came off Today, owner Dec 12) without error", () => {
    expect(TODAY_SECTION_IDS as readonly string[]).not.toContain("body");
    expect(TODAY_SECTIONS.map((s) => s.label)).not.toContain("Sleep & weight");
    const fixed = normalizeTodayLayout({
      order: ["week", "score", "body", "meals", "glucose", "summary"],
      hidden: ["body", "glucose"],
      known: ["week", "score", "body", "meals", "glucose", "summary"],
    });
    expect(fixed.order as readonly string[]).not.toContain("body");
    expect(fixed.hidden as readonly string[]).not.toContain("body");
    expect(fixed.order).toEqual(["week", "score", "meals", "glucose", "summary"]);
    expect(fixed.hidden).toEqual(["glucose"]);
    window.localStorage.setItem(TODAY_LAYOUT_KEY, JSON.stringify({ order: ["body", "score"], hidden: ["body"] }));
    expect(loadTodayLayout().order as readonly string[]).not.toContain("body");
  });

  it("reorders only the shown sections; hidden ones keep their slots", () => {
    const layout = setTodaySectionVisible(DEFAULT_TODAY_LAYOUT, "summary", false);
    const next = reorderVisibleTodaySections(layout, ["meals", "week", "score"]);
    expect(next.order).toEqual(["meals", "week", "score", "glucose", "summary"]);
    expect(next.hidden).toEqual(layout.hidden);
    expect(reorderVisibleTodaySections(layout, ["week"])).toBe(layout);
  });

  it("an edit request from Preferences is consumed exactly once", () => {
    expect(consumeTodayEditRequest()).toBe(false);
    requestTodayEdit();
    expect(consumeTodayEditRequest()).toBe(true);
    expect(consumeTodayEditRequest()).toBe(false);
  });

  it("draws the score once, on its own row", () => {
    const calls: string[] = [];
    const r = {
      week: () => (calls.push("week"), null),
      lead: () => (calls.push("lead"), null),
      hero: () => (calls.push("hero"), null),
      glucose: () => (calls.push("glucose"), null),
      meals: () => (calls.push("meals"), null),
      summary: () => (calls.push("summary"), null),
    };
    renderTodaySections(["week", "score", "meals"], r);
    expect(calls).toEqual(["week", "lead", "hero", "meals"]);
  });
});
