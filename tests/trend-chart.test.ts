import { describe, expect, it } from "vitest";
import {
  EMA_ALPHA,
  INSIGHT_PERIODS,
  MARKER_LIMIT,
  buildDaily,
  buildInsights,
  dayNumber,
  formatNumber,
  formatRangeCaption,
  formatSigned,
  historyStatus,
  keyFromDay,
  knownRuns,
  layoutTrend,
  monotonePath,
  niceScale,
  rangeAvailability,
  resolveRange,
  stepIndex,
  summarize,
  windowDaily,
  type TrendPoint,
} from "../src/components/charts/trendChartModel";

/** `count` consecutive days ending 2026-11-30, value = f(day index). */
function series(count: number, f: (i: number) => number | null, end = "2026-11-30"): TrendPoint[] {
  const endDay = dayNumber(end);
  return Array.from({ length: count }, (_, i) => ({ date: keyFromDay(endDay - (count - 1 - i)), value: f(i) }));
}

describe("day arithmetic", () => {
  it("round-trips keys and steps one calendar day across DST changes", () => {
    for (const key of ["2026-03-08", "2026-11-01", "2024-02-29", "2026-12-31"]) {
      expect(keyFromDay(dayNumber(key))).toBe(key);
      expect(keyFromDay(dayNumber(key) + 1)).not.toBe(key);
    }
    expect(keyFromDay(dayNumber("2026-03-08") + 1)).toBe("2026-03-09");
    expect(keyFromDay(dayNumber("2026-02-28") + 1)).toBe("2026-03-01");
  });

  it("captions a range with the year once, or twice across a year change", () => {
    expect(formatRangeCaption("2025-08-11", "2025-09-09")).toBe("Aug 11 – Sep 9, 2025");
    expect(formatRangeCaption("2025-12-28", "2026-01-03")).toBe("Dec 28, 2025 – Jan 3, 2026");
    expect(formatRangeCaption("2025-09-09", "2025-09-09")).toBe("Sep 9, 2025");
  });
});

describe("number formatting", () => {
  it("uses a true minus, thousands separators and never prints -0", () => {
    expect(formatNumber(2894, 0)).toBe("2,894");
    expect(formatSigned(-3.5, 1)).toBe("−3.5");
    expect(formatSigned(78, 0)).toBe("+78");
    expect(formatSigned(-0.04, 1)).toBe("0.0");
    expect(formatSigned(0, 0)).toBe("0");
  });
});

describe("buildDaily", () => {
  it("sorts, fills missing days with null (never 0), drops invalid dates and non-finite values", () => {
    const daily = buildDaily([
      { date: "2026-11-05", value: 3 },
      { date: "2026-11-01", value: 1 },
      { date: "2026-02-31", value: 99 },
      { date: "not-a-date", value: 5 },
      { date: "2026-11-03", value: Number.NaN },
      { date: "2026-11-04", value: Infinity },
    ]);
    expect(daily.map((d) => d.date)).toEqual(["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"]);
    expect(daily.map((d) => d.raw)).toEqual([1, null, null, null, 3]);
    expect(daily.every((d) => d.raw !== 0)).toBe(true);
  });

  it("lets a known value beat a null for the same date", () => {
    const daily = buildDaily([
      { date: "2026-11-01", value: 7 },
      { date: "2026-11-01", value: null },
    ]);
    expect(daily[0].raw).toBe(7);
  });

  it("returns nothing for empty input", () => {
    expect(buildDaily([])).toEqual([]);
  });

  it("computes a 7-day EMA (alpha 0.25) only on days that have a value", () => {
    const daily = buildDaily(series(3, (i) => [100, 108, 100][i]));
    expect(EMA_ALPHA).toBe(0.25);
    expect(daily[0].trend).toBe(100);
    expect(daily[1].trend).toBeCloseTo(102, 10);
    expect(daily[2].trend).toBeCloseTo(101.5, 10);
  });

  it("weighs a value after a gap like several daily steps, and leaves gap days without a trend", () => {
    const daily = buildDaily([
      { date: "2026-11-01", value: 100 },
      { date: "2026-11-03", value: 200 },
    ]);
    expect(daily[1].trend).toBeNull();
    // two days apart: 1 - 0.75^2 = 0.4375
    expect(daily[2].trend).toBeCloseTo(100 + 0.4375 * 100, 10);
  });

  it("uses the values themselves when smoothing is off", () => {
    const daily = buildDaily(series(3, (i) => [5, 9, 1][i]), "none");
    expect(daily.map((d) => d.trend)).toEqual([5, 9, 1]);
  });
});

describe("ranges", () => {
  it("disables ranges longer than the history, with an honest reason", () => {
    const daily = buildDaily(series(10, (i) => i));
    const byId = Object.fromEntries(rangeAvailability(daily).map((r) => [r.id, r]));
    expect(byId["1W"].enabled).toBe(true);
    expect(byId["1M"].enabled).toBe(false);
    expect(byId["1M"].reason).toBe("Only 10 days logged");
    expect(byId["1Y"].enabled).toBe(false);
    expect(byId.All.enabled).toBe(true);
  });

  it("says '1 day' in the singular and disables everything for an empty history", () => {
    const one = rangeAvailability(buildDaily(series(1, () => 5)));
    expect(one.find((r) => r.id === "1W")?.reason).toBe("Only 1 day logged");
    expect(rangeAvailability([]).every((r) => !r.enabled)).toBe(true);
  });

  it("enables a range exactly as long as the history", () => {
    const daily = buildDaily(series(30, (i) => i));
    expect(rangeAvailability(daily).find((r) => r.id === "1M")?.enabled).toBe(true);
    expect(rangeAvailability(buildDaily(series(29, (i) => i))).find((r) => r.id === "1M")?.enabled).toBe(false);
  });

  it("falls back to All when the requested range is unavailable", () => {
    const daily = buildDaily(series(12, (i) => i));
    expect(resolveRange(daily, "1M")).toBe("All");
    expect(resolveRange(daily, "1W")).toBe("1W");
  });

  it("windows to the newest N days, and All starts at the first logged value", () => {
    const pts = [{ date: "2026-10-01", value: null }, ...series(40, (i) => i)];
    const daily = buildDaily(pts);
    expect(windowDaily(daily, "1W")).toHaveLength(7);
    expect(windowDaily(daily, "1M")).toHaveLength(30);
    const all = windowDaily(daily, "All");
    expect(all[0].raw).not.toBeNull();
    expect(all[all.length - 1].date).toBe("2026-11-30");
  });
});

describe("summary", () => {
  it("averages logged days only and reports the trend change", () => {
    const daily = buildDaily(series(5, (i) => [10, null, 20, null, 30][i]));
    const s = summarize(windowDaily(daily, "All"));
    expect(s.average).toBe(20);
    expect(s.loggedDays).toBe(3);
    expect(s.difference).not.toBeNull();
    expect(s.difference as number).toBeGreaterThan(0);
  });

  it("has no difference with fewer than two trend points", () => {
    const s = summarize(windowDaily(buildDaily(series(1, () => 4)), "All"));
    expect(s.average).toBe(4);
    expect(s.difference).toBeNull();
    expect(summarize([]).average).toBeNull();
  });

  it("classifies history length honestly", () => {
    expect(historyStatus(0)).toBe("empty");
    expect(historyStatus(1)).toBe("single");
    expect(historyStatus(6)).toBe("short");
    expect(historyStatus(7)).toBe("ok");
  });
});

describe("monotonePath", () => {
  /** Sample every cubic segment of a path built with `C` commands. */
  function sampleY(d: string): number[] {
    const nums = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
    const ys: number[] = [];
    let px = nums[0];
    let py = nums[1];
    ys.push(py);
    for (let i = 2; i + 5 < nums.length + 1; i += 6) {
      const [x1, y1, x2, y2, x, y] = nums.slice(i, i + 6);
      void x1; void x2; void px;
      for (let t = 0.05; t <= 1.0001; t += 0.05) {
        const u = 1 - t;
        ys.push(u ** 3 * py + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y);
      }
      px = x;
      py = y;
    }
    return ys;
  }

  it("never overshoots the data on a step", () => {
    const d = monotonePath([
      { x: 0, y: 100 },
      { x: 10, y: 100 },
      { x: 20, y: 0 },
      { x: 30, y: 0 },
    ]);
    const ys = sampleY(d);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(-0.01);
    expect(Math.max(...ys)).toBeLessThanOrEqual(100.01);
  });

  it("keeps a monotone run monotone", () => {
    const d = monotonePath([0, 1, 2, 3, 4].map((i) => ({ x: i * 10, y: 50 - i * i * 2 })));
    const ys = sampleY(d);
    for (let i = 1; i < ys.length; i += 1) expect(ys[i]).toBeLessThanOrEqual(ys[i - 1] + 0.01);
  });

  it("handles one, two and zero points", () => {
    expect(monotonePath([])).toBe("");
    expect(monotonePath([{ x: 1, y: 2 }])).toBe("M1 2");
    expect(monotonePath([{ x: 1, y: 2 }, { x: 3, y: 4 }])).toBe("M1 2L3 4");
  });
});

describe("niceScale", () => {
  it("gives round ticks covering the data with at most five gridlines", () => {
    for (const [lo, hi] of [[2850, 2990], [255, 265], [0, 1.3], [-4, 11], [0, 100000]] as const) {
      const s = niceScale(lo, hi);
      expect(s.min).toBeLessThanOrEqual(lo);
      expect(s.max).toBeGreaterThanOrEqual(hi);
      expect(s.ticks.length).toBeGreaterThanOrEqual(3);
      expect(s.ticks.length).toBeLessThanOrEqual(5);
    }
    expect(niceScale(2850, 3000).ticks).toEqual([2850, 2900, 2950, 3000]);
  });

  it("still makes a scale for flat data", () => {
    const s = niceScale(70, 70);
    expect(s.max).toBeGreaterThan(s.min);
  });
});

describe("layoutTrend", () => {
  const base = { width: 640, height: 240, smoothing: "ema" as const };

  it("returns null with nothing to draw", () => {
    expect(layoutTrend({ ...base, window: [] })).toBeNull();
    expect(layoutTrend({ ...base, window: buildDaily([{ date: "2026-11-01", value: null }]) })).toBeNull();
  });

  it("puts higher values higher on screen and keeps every number finite", () => {
    const win = windowDaily(buildDaily(series(20, (i) => 100 + i * 5)), "All");
    const l = layoutTrend({ ...base, window: win })!;
    expect(l.yOf(190)).toBeLessThan(l.yOf(100));
    for (const d of [...l.trendPaths, ...l.rawPaths]) expect(d).not.toMatch(/NaN|Infinity/);
    expect(l.xOf(0)).toBeLessThan(l.xOf(19));
    expect(l.xOf(19)).toBeLessThanOrEqual(l.plot.right);
  });

  it("shows markers for 45 points or fewer, and none beyond", () => {
    const at = (n: number) => layoutTrend({ ...base, window: windowDaily(buildDaily(series(n, (i) => 50 + (i % 9))), "All") })!;
    expect(MARKER_LIMIT).toBe(45);
    expect(at(45).showMarkers).toBe(true);
    expect(at(45).markers).toHaveLength(45);
    expect(at(46).showMarkers).toBe(false);
  });

  it("breaks both the raw line and the trend line at every gap", () => {
    const pts = series(40, (i) => (i >= 10 && i <= 12 ? null : i >= 20 && i <= 29 ? null : 100 + i));
    const win = windowDaily(buildDaily(pts), "All");
    const l = layoutTrend({ ...base, window: win })!;
    expect(l.rawPaths).toHaveLength(3);
    expect(l.trendPaths).toHaveLength(3);
    expect(knownRuns(win, "trend").map((r) => [r[0], r[r.length - 1]])).toEqual([[0, 9], [13, 19], [30, 39]]);
  });

  it("draws an isolated logged day as a dot instead of losing it", () => {
    const pts = series(5, (i) => (i === 2 ? 50 : null));
    pts[0] = { ...pts[0], value: 10 };
    pts[4] = { ...pts[4], value: 90 };
    const l = layoutTrend({ ...base, window: windowDaily(buildDaily(pts), "All") })!;
    expect(l.rawDots).toHaveLength(3);
    expect(l.rawPaths).toHaveLength(0);
  });

  it("with smoothing off draws only the value line and breaks it at every gap", () => {
    const pts = series(6, (i) => (i === 2 ? null : 10 + i));
    const l = layoutTrend({ ...base, smoothing: "none", window: windowDaily(buildDaily(pts, "none"), "All") })!;
    expect(l.rawPaths).toHaveLength(0);
    expect(l.trendPaths).toHaveLength(2);
  });

  it("includes target and band in the scale and positions them", () => {
    const win = windowDaily(buildDaily(series(10, () => 100)), "All");
    const l = layoutTrend({ ...base, window: win, target: 500, band: { min: 400, max: 600 } })!;
    expect(l.yTicks[l.yTicks.length - 1].value).toBeGreaterThanOrEqual(600);
    expect(l.targetY).not.toBeNull();
    expect(l.bandRect!.height).toBeGreaterThan(0);
    expect(l.targetY!).toBeGreaterThan(l.bandRect!.y);
  });

  it("makes 4–5 dashed gridlines and 5–6 date ticks on a normal chart", () => {
    const win = windowDaily(buildDaily(series(60, (i) => 2800 + i * 3)), "All");
    const l = layoutTrend({ ...base, window: win })!;
    expect(l.yTicks.length).toBeGreaterThanOrEqual(4);
    expect(l.yTicks.length).toBeLessThanOrEqual(5);
    expect(l.xTicks.length).toBe(6);
    expect(layoutTrend({ ...base, width: 360, window: win })!.xTicks.length).toBe(5);
    expect(l.xTicks[0].anchor).toBe("start");
    expect(l.xTicks[l.xTicks.length - 1].anchor).toBe("end");
  });

  it("maps pointer x to the nearest day and clamps", () => {
    const win = windowDaily(buildDaily(series(30, (i) => i)), "All");
    const l = layoutTrend({ ...base, window: win })!;
    expect(l.indexAtX(-50)).toBe(0);
    expect(l.indexAtX(10_000)).toBe(29);
    expect(l.indexAtX(l.xOf(12))).toBe(12);
  });
});

describe("insights", () => {
  it("reports signed change over 3, 7, 14 and 30 days from the trend, with a direction", () => {
    const daily = buildDaily(series(60, (i) => 100 + i * 2), "ema");
    const m = buildInsights(daily, 0);
    expect(m.anchorDate).toBe("2026-11-30");
    expect(m.rows.map((r) => r.days)).toEqual([...INSIGHT_PERIODS]);
    for (const row of m.rows) {
      expect(row.change).toBeGreaterThan(0);
      expect(row.direction).toBe("up");
      expect(row.spark).toHaveLength(row.days + 1);
    }
    const down = buildInsights(buildDaily(series(60, (i) => 300 - i * 2)), 0);
    expect(down.rows.every((r) => r.direction === "down" && (r.change as number) < 0)).toBe(true);
  });

  it("calls a change that rounds to nothing Steady, not Up or Down", () => {
    const m = buildInsights(buildDaily(series(40, () => 80)), 1);
    expect(m.rows.every((r) => r.direction === "steady")).toBe(true);
    const custom = buildInsights(buildDaily(series(40, (i) => 80 + i * 0.01)), 1, 5);
    expect(custom.rows.every((r) => r.direction === "steady")).toBe(true);
  });

  it("says nothing instead of guessing when the history is shorter than the period", () => {
    const m = buildInsights(buildDaily(series(10, (i) => i)), 0);
    expect(m.rows.find((r) => r.days === 7)?.change).not.toBeNull();
    expect(m.rows.find((r) => r.days === 14)?.change).toBeNull();
    expect(m.rows.find((r) => r.days === 14)?.direction).toBeNull();
    expect(m.rows.find((r) => r.days === 30)?.change).toBeNull();
  });

  it("anchors on the newest logged day when today is missing", () => {
    const pts = series(40, (i) => (i >= 37 ? null : 100 + i));
    const m = buildInsights(buildDaily(pts), 0);
    expect(m.anchorDate).toBe("2026-11-27");
    expect(m.rows[0].change).not.toBeNull();
  });

  it("leaves insight gaps blank, including a missing comparison endpoint", () => {
    const points = series(12, (index) => index === 8 ? null : 100 + index);
    const { rows } = buildInsights(buildDaily(points), 0);
    expect(rows[0].spark[0]).toBeNull();
    expect(rows[0].change).toBeNull();
    expect(rows[1].spark[4]).toBeNull();
    expect(rows[1].change).not.toBeNull();
  });

  it("returns empty rows for no data", () => {
    const m = buildInsights([], 0);
    expect(m.anchorDate).toBeNull();
    expect(m.rows.every((r) => r.change === null)).toBe(true);
  });
});

describe("keyboard stepping", () => {
  it("steps by day, week and month and clamps at the ends", () => {
    expect(stepIndex(10, 30, "ArrowLeft", false)).toBe(9);
    expect(stepIndex(10, 30, "ArrowRight", true)).toBe(17);
    expect(stepIndex(0, 30, "ArrowLeft", false)).toBe(0);
    expect(stepIndex(25, 30, "PageDown", false)).toBe(29);
    expect(stepIndex(10, 30, "Home", false)).toBe(0);
    expect(stepIndex(10, 30, "End", false)).toBe(29);
    expect(stepIndex(10, 30, "a", false)).toBeNull();
    expect(stepIndex(0, 0, "ArrowLeft", false)).toBeNull();
  });
});
