import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { BodyTiles } from "../src/components/DiaryNutrientPreview";
import { SleepStagesGraph, TodaySleepStages, sleepStagesLabel } from "../src/components/TodaySleepStages";
import { APPLE_HEALTH_ENABLED_KEY, type AppleHealthSleepSegment } from "../src/lib/appleHealth";
import {
  computeWeeklyWeightSummary,
  isWeekEnd,
  resolveSleepStages,
  weekStartKey,
  type MergedWeightPoint,
} from "../src/lib/bodyMetrics";

/* Owner feedback 2026-12-04, ticket F: sleep stages graph, week-end weight
 * summary, no daily weight trend. These run on real models and the real
 * components with a stand-in bridge: they prove the web side, not HealthKit. */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const min = (n: number) => n * 60_000;
const T0 = Date.parse("2026-12-04T06:00:00.000Z");
const seg = (stage: AppleHealthSleepSegment["stage"], fromMin: number, toMin: number): AppleHealthSleepSegment => ({
  stage,
  startMs: T0 + min(fromMin),
  endMs: T0 + min(toMin),
});

const point = (date: string, kg: number): MergedWeightPoint => ({
  id: `m-${date}`,
  date,
  kg,
  recordedAt: `${date}T08:00:00.000Z`,
  source: "manual",
});

let mounted: { root: Root; host: HTMLElement } | undefined;
function mount(node: ReturnType<typeof createElement>) {
  document.body.innerHTML = "";
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted = { root, host };
  return host;
}

afterEach(() => {
  if (mounted) act(() => mounted!.root.unmount());
  mounted = undefined;
  document.body.innerHTML = "";
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  window.localStorage.clear();
});

describe("sleep stage resolution", () => {
  it("totals each stage in whole minutes and flags a staged night", () => {
    const summary = resolveSleepStages([seg("core", 0, 90), seg("deep", 90, 150), seg("rem", 150, 180), seg("awake", 180, 190)])!;
    expect(summary.minutes).toEqual({ deep: 60, rem: 30, core: 90, awake: 10, unspecified: 0 });
    expect(summary.staged).toBe(true);
    expect(summary.startMs).toBe(T0);
    expect(summary.endMs).toBe(T0 + min(190));
  });

  it("never double counts overlapping sources: the staged sample beats the unstaged one", () => {
    // iPhone says "asleep" for the whole night; the Watch has the stages.
    const summary = resolveSleepStages([
      seg("unspecified", 0, 200),
      seg("core", 10, 100),
      seg("deep", 100, 160),
    ])!;
    expect(summary.minutes).toEqual({ deep: 60, rem: 0, core: 90, awake: 0, unspecified: 50 });
    const total = Object.values(summary.minutes).reduce((a, b) => a + b, 0);
    expect(total).toBe(200);
    // Segments are ordered and never overlap.
    for (let i = 1; i < summary.segments.length; i += 1) {
      expect(summary.segments[i].startMs).toBeGreaterThanOrEqual(summary.segments[i - 1].endMs);
    }
  });

  it("breaks a tie between two staged sources deterministically (deep over REM over core over awake)", () => {
    const a = resolveSleepStages([seg("core", 0, 60), seg("deep", 0, 60)])!;
    expect(a.minutes.deep).toBe(60);
    expect(a.minutes.core).toBe(0);
    const b = resolveSleepStages([seg("awake", 0, 30), seg("rem", 0, 30)])!;
    expect(b.minutes.rem).toBe(30);
  });

  it("keeps a gap between samples as a gap, and reports an unstaged night as not staged", () => {
    const gap = resolveSleepStages([seg("core", 0, 30), seg("core", 60, 90)])!;
    expect(gap.minutes.core).toBe(60);
    expect(gap.segments).toHaveLength(2);
    const unstaged = resolveSleepStages([seg("unspecified", 0, 420)])!;
    expect(unstaged.staged).toBe(false);
    expect(resolveSleepStages([])).toBeNull();
  });
});

describe("sleep stages graph", () => {
  it("draws a lane per stage and names every stage with its time", () => {
    const summary = resolveSleepStages([seg("core", 0, 90), seg("deep", 90, 150), seg("rem", 150, 180), seg("awake", 180, 190)])!;
    const host = mount(createElement(SleepStagesGraph, { summary }));
    const graph = host.querySelector("[data-testid='sleep-stages-graph']")!;
    expect(graph.getAttribute("role")).toBe("img");
    expect(graph.getAttribute("aria-label")).toBe(sleepStagesLabel(summary));
    expect(graph.getAttribute("aria-label")).toContain("Deep 1h 0m");
    expect(graph.getAttribute("aria-label")).toContain("REM 30m");
    expect(graph.getAttribute("aria-label")).toContain("Core 1h 30m");
    expect(graph.getAttribute("aria-label")).toContain("Awake 10m");
    expect(Array.from(host.querySelectorAll(".mike-sleep-legend-item")).map((li) => li.getAttribute("data-stage"))).toEqual([
      "awake", "rem", "core", "deep",
    ]);
    expect(graph.querySelectorAll(".mike-sleep-seg")).toHaveLength(4);
  });
});

function installHealth(plugin: Record<string, unknown>) {
  window.localStorage.setItem(APPLE_HEALTH_ENABLED_KEY, "true");
  (window as unknown as { Capacitor?: unknown }).Capacitor = { getPlatform: () => "ios", Plugins: { MikeHealth: plugin } };
}

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });
}

describe("TodaySleepStages states", () => {
  it("shows the graph for a staged night read through the bridge", async () => {
    installHealth({
      sleepStages: async () => ({
        status: "ready",
        segments: [
          { stage: "core", startIso: "2026-12-04T06:00:00Z", endIso: "2026-12-04T07:30:00Z" },
          { stage: "deep", startIso: "2026-12-04T07:30:00Z", endIso: "2026-12-04T08:30:00Z" },
        ],
      }),
    });
    const host = mount(createElement(TodaySleepStages, { date: "2026-12-04", connected: true }));
    await settle();
    expect(host.querySelector("[data-testid='sleep-stages-graph']")).not.toBeNull();
  });

  it("says stages are unavailable on an older native build, and draws nothing", async () => {
    installHealth({ sleepDuration: async () => ({ minutes: 444 }) });
    const host = mount(createElement(TodaySleepStages, { date: "2026-12-04", connected: true }));
    await settle();
    expect(host.querySelector("[data-testid='sleep-stages-graph']")).toBeNull();
    expect(host.querySelector("[data-testid='sleep-stages-unavailable']")).not.toBeNull();
  });

  it("says the source reported no stages when only unstaged sleep exists", async () => {
    installHealth({
      sleepStages: async () => ({
        status: "ready",
        segments: [{ stage: "unspecified", startIso: "2026-12-04T06:00:00Z", endIso: "2026-12-04T13:00:00Z" }],
      }),
    });
    const host = mount(createElement(TodaySleepStages, { date: "2026-12-04", connected: true }));
    await settle();
    expect(host.querySelector("[data-testid='sleep-stages-graph']")).toBeNull();
    expect(host.querySelector("[data-testid='sleep-stages-unstaged']")).not.toBeNull();
  });

  it("draws nothing for an empty night or when Health is not connected", async () => {
    installHealth({ sleepStages: async () => ({ status: "no_data", segments: [] }) });
    const empty = mount(createElement(TodaySleepStages, { date: "2026-12-04", connected: true }));
    await settle();
    expect(empty.innerHTML).toBe("");
    const off = mount(createElement(TodaySleepStages, { date: "2026-12-04", connected: false }));
    await settle();
    expect(off.innerHTML).toBe("");
  });
});

describe("Monday-based weeks", () => {
  it("finds Monday for every day of the week, Sunday last", () => {
    // 2026-11-30 is a Monday, 2026-12-06 the Sunday that ends that week.
    for (const day of ["2026-11-30", "2026-12-01", "2026-12-03", "2026-12-05", "2026-12-06"]) {
      expect(weekStartKey(day)).toBe("2026-11-30");
    }
    expect(weekStartKey("2026-12-07")).toBe("2026-12-07");
    expect(isWeekEnd("2026-12-06")).toBe(true);
    expect(isWeekEnd("2026-12-05")).toBe(false);
    expect(isWeekEnd("2026-12-07")).toBe(false);
  });
});

describe("weekly weight summary", () => {
  const series = [
    point("2026-12-06", 75.0),
    point("2026-12-04", 75.4),
    point("2026-11-30", 75.8),
    point("2026-11-29", 77.0), // Sunday of the previous week
    point("2026-11-25", 76.6),
  ];

  it("appears on the week's last day, from that week's readings only", () => {
    const summary = computeWeeklyWeightSummary(series, "2026-12-06")!;
    expect(summary.weekStart).toBe("2026-11-30");
    expect(summary.weekEnd).toBe("2026-12-06");
    expect(summary.readings).toBe(3);
    expect(summary.avgKg).toBe(75.4);
    // Last week: (77.0 + 76.6) / 2 = 76.8
    expect(summary.deltaVsPriorWeekKg).toBe(-1.4);
  });

  it("is absent on every other day of the week", () => {
    for (const day of ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]) {
      expect(computeWeeklyWeightSummary(series, day)).toBeNull();
    }
  });

  it("is absent without readings in the week, and has no comparison without a prior week", () => {
    expect(computeWeeklyWeightSummary([point("2026-12-01", 80)], "2026-12-13")).toBeNull();
    expect(computeWeeklyWeightSummary([], "2026-12-06")).toBeNull();
    const first = computeWeeklyWeightSummary([point("2026-12-02", 80)], "2026-12-06")!;
    expect(first.readings).toBe(1);
    expect(first.deltaVsPriorWeekKg).toBeNull();
  });
});

describe("weight card on Today", () => {
  const props = {
    appleHealthConnected: true,
    onConnect: () => undefined,
    latestWeightKg: 75.0,
    weightAvg7dKg: 75.4,
    onOpenWeightLog: () => undefined,
    weightSeries: [point("2026-12-06", 75.0), point("2026-12-04", 75.4), point("2026-11-30", 75.8), point("2026-11-29", 77.0), point("2026-11-25", 76.6)],
  };

  it("keeps the 7-day average, shows the week summary at week end in pounds, and no daily trend", async () => {
    const host = mount(createElement(BodyTiles, { ...props, unitSystem: "imperial", date: "2026-12-06" }));
    await settle();
    expect(host.querySelector("[data-tile='weight'] .mike-tile-caption")?.textContent).toContain("7-day avg 166.2 lb");
    const week = host.querySelector("[data-testid='weight-week-summary']")!;
    expect(week.textContent).toContain("Week summary");
    expect(week.textContent).toContain("Avg 166.2 lb from 3 weigh-ins");
    expect(week.textContent).toContain("−3.1 lb vs last week");
    // No daily trend line, delta or chart on the weight card.
    const tile = host.querySelector("[data-tile='weight']")!;
    expect(tile.querySelector("svg, canvas, polyline, path")).toBeNull();
    expect(host.querySelector("[data-testid='weight-trend'], .mike-weight-trend")).toBeNull();
  });

  it("follows the metric preference", async () => {
    const host = mount(createElement(BodyTiles, { ...props, unitSystem: "metric", date: "2026-12-06" }));
    await settle();
    const week = host.querySelector("[data-testid='weight-week-summary']")!;
    expect(week.textContent).toContain("Avg 75.4 kg from 3 weigh-ins");
    expect(week.textContent).toContain("−1.4 kg vs last week");
  });

  it("shows no summary mid-week or without a selected day", async () => {
    const midWeek = mount(createElement(BodyTiles, { ...props, unitSystem: "metric", date: "2026-12-04" }));
    await settle();
    expect(midWeek.querySelector("[data-testid='weight-week-summary']")).toBeNull();
    const noDate = mount(createElement(BodyTiles, { ...props, unitSystem: "metric" }));
    await settle();
    expect(noDate.querySelector("[data-testid='weight-week-summary']")).toBeNull();
  });

  it("shows no summary when the week has no readings", async () => {
    const host = mount(createElement(BodyTiles, { ...props, weightSeries: [point("2026-11-20", 80)], unitSystem: "metric", date: "2026-12-06" }));
    await settle();
    expect(host.querySelector("[data-testid='weight-week-summary']")).toBeNull();
  });
});
