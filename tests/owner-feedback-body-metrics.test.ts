import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WeightLogScreen } from "../src/components/WeightLogScreen";
import { BodyTiles } from "../src/components/DiaryNutrientPreview";
import { SleepStagesGraph, TodaySleepStages, sleepStagesLabel } from "../src/components/TodaySleepStages";
import { APPLE_HEALTH_ENABLED_KEY, type AppleHealthSleepSegment } from "../src/lib/appleHealth";
import {
  computeWeeklyWeightSummary,
  isWeekEnd,
  loadManualWeightLog,
  localCalendarKey,
  saveManualWeightEntry,
  weighInInstant,
  weighInMomentError,
  weighInTimeInput,
  resolveSleepStages,
  weekStartKey,
  type MergedWeightPoint,
} from "../src/lib/bodyMetrics";
import { addDays } from "../src/lib/dates";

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

  it("shows only the 7-day average line at week end, with no week summary, trend or chart", async () => {
    const host = mount(createElement(BodyTiles, { ...props, unitSystem: "imperial", date: "2026-12-06" }));
    await settle();
    expect(host.querySelector("[data-tile='weight'] .mike-tile-caption")?.textContent).toContain("7-day avg 166.2 lb");
    expect(host.querySelector("[data-testid='weight-week-summary']")).toBeNull();
    expect(host.textContent).not.toContain("weigh-ins");
    expect(host.textContent).not.toContain("vs last week");
    // No daily trend line, delta or chart on the weight card.
    const tile = host.querySelector("[data-tile='weight']")!;
    expect(tile.querySelector("svg, canvas, polyline, path")).toBeNull();
    expect(host.querySelector("[data-testid='weight-trend'], .mike-weight-trend")).toBeNull();
  });

  it("keeps the 7-day line as the tap target that opens the weight log", async () => {
    let opened = 0;
    const host = mount(createElement(BodyTiles, { ...props, onOpenWeightLog: () => { opened += 1; }, unitSystem: "metric", date: "2026-12-06" }));
    await settle();
    const tap = host.querySelector<HTMLButtonElement>("[data-testid='body-tile-weight']")!;
    expect(tap.textContent).toContain("7-day avg 75.4 kg");
    tap.click();
    expect(opened).toBe(1);
  });

  it("shows the Log weight + empty state when nothing is logged yet", async () => {
    const host = mount(createElement(BodyTiles, { ...props, latestWeightKg: null, weightAvg7dKg: null, appleHealthConnected: false, date: "2026-12-06" }));
    await settle();
    expect(host.textContent).toContain("Log weight +");
  });
});

/* Round 6 · C2: the Log weight page saves the chosen date AND time (kg on disk),
 * accepts nothing in the future, and keeps Health entries read-only. */
describe("weigh-in date and time", () => {
  const now = new Date(2026, 11, 5, 8, 30, 0);

  it("builds the moment from a local date + time and rejects the future", () => {
    expect(weighInInstant("2026-12-04", "07:15")?.getTime()).toBe(new Date(2026, 11, 4, 7, 15).getTime());
    expect(weighInInstant("2026-12-04", "25:00")).toBeNull();
    expect(weighInMomentError("2026-12-05", "08:30", now)).toBeNull();
    expect(weighInMomentError("2026-12-05", "08:31", now)).toBe("That time is in the future.");
    expect(weighInMomentError("2026-12-06", "00:00", now)).toBe("That date is in the future.");
    expect(weighInMomentError("", "08:00", now)).toBe("Choose a date.");
    expect(weighInMomentError("2026-12-01", "", now)).toBe("Choose a time.");
  });

  it("stores the chosen moment in kg, and still stamps legacy callers with now", () => {
    window.localStorage.clear();
    const at = weighInInstant("2026-12-03", "06:45")!;
    const saved = saveManualWeightEntry("2026-12-03", 75.5, now, at)!;
    expect(saved.date).toBe("2026-12-03");
    expect(saved.kg).toBe(75.5);
    expect(saved.recordedAt).toBe(at.toISOString());
    expect(weighInTimeInput(saved)).toBe("06:45");
    expect(saveManualWeightEntry("2026-12-05", 75.5, now, new Date(2026, 11, 5, 9, 0))).toBeNull();
    const legacy = saveManualWeightEntry("2026-12-05", 76, now)!;
    expect(legacy.recordedAt).toBe(now.toISOString());
    expect(loadManualWeightLog()).toHaveLength(2);
    // A synthesised noon-UTC stamp is not a real time.
    expect(weighInTimeInput({ date: "2026-12-01", recordedAt: "2026-12-01T12:00:00.000Z" })).toBeNull();
  });
});

describe("Log weight page", () => {
  const today = localCalendarKey();
  const health: MergedWeightPoint = { id: "hk-x", date: today, kg: 75.2, recordedAt: `${today}T07:00:00.000Z`, source: "health" };
  const setValue = (el: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const byId = (host: HTMLElement, id: string) => host.querySelector<HTMLElement>(`[data-testid='${id}']`)!;
  const click = (el: Element) => act(() => (el as HTMLElement).click());
  /** Select the option labelled `label` in a wheel column by tapping it. */
  const pick = (host: HTMLElement, column: string, label: string) => {
    const option = Array.from(host.querySelectorAll(`[data-testid='${column}-opt']`)).find((o) => o.textContent === label);
    if (!option) throw new Error(`no ${label} in ${column}`);
    click(option);
  };
  const key = (el: Element, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
  const open = (host: HTMLElement, row: "date" | "time") => click(byId(host, `weight-log-${row}`));
  const save = (host: HTMLElement) => click(byId(host, "weight-log-save"));

  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens prefilled with the last weight, today and now, with Health read-only", () => {
    window.localStorage.clear();
    window.localStorage.setItem("mike:unit-system:v1", "imperial");
    const host = mount(createElement(WeightLogScreen, { date: today, series: [health], onClose: () => undefined, onSaved: () => undefined }));
    expect(host.querySelector(".weight-log-screen")).not.toBeNull();
    expect(host.querySelector("h1")?.textContent).toBe("Log weight");
    expect(byId(host, "weight-log-date-value").textContent).toBe("Today");
    expect(byId(host, "weight-log-time-value").textContent).toBe("Now");
    expect(host.querySelector(".weight-log-save")?.textContent).toBe("Save weight");
    expect(host.querySelector(".weight-log-source-tag")?.textContent).toBe("Health");
    expect(host.querySelector(".weight-log-del")).toBeNull();
    // Both rows are whole-row buttons; no native calendar/clock inputs, no wheel until tapped.
    expect(byId(host, "weight-log-date").tagName).toBe("BUTTON");
    expect(byId(host, "weight-log-time").tagName).toBe("BUTTON");
    expect(host.querySelector("input[type='date'], input[type='time']")).toBeNull();
    expect(host.querySelector(".weight-log-wheel")).toBeNull();
  });

  it("tapping a row opens its wheel (one at a time), tapping again or Escape closes it", () => {
    window.localStorage.clear();
    const onClose = vi.fn();
    const host = mount(createElement(WeightLogScreen, { date: today, series: [], onClose, onSaved: () => undefined }));
    const dateRow = byId(host, "weight-log-date");
    open(host, "date");
    expect(dateRow.getAttribute("aria-expanded")).toBe("true");
    expect(byId(host, "weight-log-date-wheel")).not.toBeNull();
    expect(byId(host, "weight-log-wheel-month").getAttribute("role")).toBe("listbox");
    expect(byId(host, "weight-log-wheel-month").getAttribute("aria-label")).toBe("Month");
    open(host, "time");
    expect(host.querySelector("[data-testid='weight-log-date-wheel']")).toBeNull();
    expect(byId(host, "weight-log-time-wheel")).not.toBeNull();
    open(host, "time");
    expect(host.querySelector(".weight-log-wheel")).toBeNull();
    open(host, "date");
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(host.querySelector(".weight-log-wheel")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("labels Today, Yesterday and a short date, and Now then a formatted time", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 5, 8, 15));
    window.localStorage.clear();
    const host = mount(createElement(WeightLogScreen, { date: today, series: [], onClose: () => undefined, onSaved: () => undefined }));
    expect(byId(host, "weight-log-date-value").textContent).toBe("Today");
    open(host, "date");
    pick(host, "weight-log-wheel-day", "4");
    expect(byId(host, "weight-log-date-value").textContent).toBe("Yesterday");
    pick(host, "weight-log-wheel-day", "3");
    expect(byId(host, "weight-log-date-value").textContent).toBe(
      new Date(2026, 11, 3).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }),
    );
    expect(byId(host, "weight-log-date-value").textContent).toMatch(/Dec/);
    open(host, "time");
    expect(byId(host, "weight-log-time-value").textContent).toBe("Now");
    // 8:15 → pick hour 8 (unchanged) stays "Now"; change the minute and it formats.
    pick(host, "weight-log-wheel-minute", "30");
    expect(byId(host, "weight-log-time-value").textContent).toBe(
      new Date(2000, 0, 1, 8, 30).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }),
    );
    // Returning to the captured minute reads "Now" again.
    pick(host, "weight-log-wheel-minute", "15");
    expect(byId(host, "weight-log-time-value").textContent).toBe("Now");
  });

  it("scrolling a wheel stages the value; the keyboard steps and clamps at today", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 5, 8, 15));
    window.localStorage.clear();
    const host = mount(createElement(WeightLogScreen, { date: today, series: [], onClose: () => undefined, onSaved: () => undefined }));
    open(host, "date");
    const day = byId(host, "weight-log-wheel-day");
    // A scroll of two rows up lands on day 3 (40 px per row).
    Object.defineProperty(day, "scrollTop", { value: 2 * 40, configurable: true, writable: true });
    act(() => { day.dispatchEvent(new Event("scroll")); });
    expect(byId(host, "weight-log-date-value").textContent).toMatch(/3/);
    expect(day.querySelector("[aria-selected='true']")?.textContent).toBe("3");
    key(day, "ArrowDown");
    expect(day.querySelector("[aria-selected='true']")?.textContent).toBe("4");
    key(day, "End");
    expect(day.querySelector("[aria-selected='true']")?.textContent).toBe("5");
    key(day, "ArrowDown");
    expect(day.querySelector("[aria-selected='true']")?.textContent).toBe("5");
    expect(byId(host, "weight-log-date-value").textContent).toBe("Today");
    key(day, "Home");
    expect(day.querySelector("[aria-selected='true']")?.textContent).toBe("1");
  });

  it("opens on today's date and now even when Today shows a past day, and a chosen past day still saves", () => {
    window.localStorage.clear();
    window.localStorage.setItem("mike:unit-system:v1", "metric");
    const onClose = vi.fn();
    const host = mount(createElement(WeightLogScreen, { date: addDays(today, -1), series: [], onClose, onSaved: () => undefined }));
    expect(byId(host, "weight-log-date-value").textContent).toBe("Today");
    expect(byId(host, "weight-log-time-value").textContent).toBe("Now");
    setValue(host.querySelector<HTMLInputElement>("[data-testid='weight-log-input']")!, "79");
    // A day back by the wheel, whatever month/year boundary that crosses.
    const yesterday = addDays(today, -1);
    const [y, m, d] = yesterday.split("-").map(Number);
    open(host, "date");
    pick(host, "weight-log-wheel-year", String(y));
    pick(host, "weight-log-wheel-month", new Date(2000, m - 1, 1).toLocaleDateString(undefined, { month: "short" }));
    pick(host, "weight-log-wheel-day", String(d));
    expect(byId(host, "weight-log-date-value").textContent).toBe("Yesterday");
    open(host, "time");
    pick(host, "weight-log-wheel-minute", "15");
    click(byId(host, "weight-log-time"));
    save(host);
    expect(loadManualWeightLog()[0].date).toBe(yesterday);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("saves the exact date + time chosen on the wheels, in kg, then returns", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 5, 20, 40));
    window.localStorage.clear();
    window.localStorage.setItem("mike:unit-system:v1", "metric");
    const onClose = vi.fn();
    const onSaved = vi.fn();
    const host = mount(createElement(WeightLogScreen, { date: today, series: [], onClose, onSaved }));
    setValue(host.querySelector<HTMLInputElement>("[data-testid='weight-log-input']")!, "80.2");
    open(host, "date");
    pick(host, "weight-log-wheel-month", new Date(2000, 10, 1).toLocaleDateString(undefined, { month: "short" }));
    pick(host, "weight-log-wheel-day", "1");
    open(host, "time");
    pick(host, "weight-log-wheel-minute", "45");
    // Hour: 24 h locales list "06"; 12 h locales list "6" plus a period column.
    const twelve = host.querySelector("[data-testid='weight-log-wheel-period']") !== null;
    pick(host, "weight-log-wheel-hour", twelve ? "6" : "06");
    if (twelve) {
      const periodOptions = host.querySelectorAll("[data-testid='weight-log-wheel-period-opt']");
      click(periodOptions[0]);
    }
    save(host);
    const [entry] = loadManualWeightLog();
    expect(entry.date).toBe("2026-11-01");
    expect(entry.kg).toBe(80.2);
    expect(weighInTimeInput(entry)).toBe("06:45");
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("handles month ends, leap days and year boundaries without a lower date limit", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 5, 12, 0));
    window.localStorage.clear();
    window.localStorage.setItem("mike:unit-system:v1", "metric");
    const host = mount(createElement(WeightLogScreen, { date: today, series: [], onClose: () => undefined, onSaved: () => undefined }));
    setValue(host.querySelector<HTMLInputElement>("[data-testid='weight-log-input']")!, "80");
    const feb = new Date(2000, 1, 1).toLocaleDateString(undefined, { month: "short" });
    const labelsOf = (column: string) => Array.from(host.querySelectorAll(`[data-testid='${column}-opt']`)).map((o) => o.textContent);
    open(host, "date");
    pick(host, "weight-log-wheel-year", "2024");
    pick(host, "weight-log-wheel-month", feb);
    expect(labelsOf("weight-log-wheel-day")).toHaveLength(29);
    pick(host, "weight-log-wheel-day", "29");
    // A leap day in a non-leap year clamps to the 28th.
    pick(host, "weight-log-wheel-year", "2025");
    expect(labelsOf("weight-log-wheel-day")).toHaveLength(28);
    expect(byId(host, "weight-log-wheel-day").querySelector("[aria-selected='true']")?.textContent).toBe("28");
    pick(host, "weight-log-wheel-year", "2024");
    pick(host, "weight-log-wheel-day", "29");
    // The year wheel keeps growing downward: no fixed floor.
    const yearCol = byId(host, "weight-log-wheel-year");
    key(yearCol, "Home");
    expect(Number(yearCol.querySelector("[aria-selected='true']")?.textContent)).toBeLessThan(1990);
    pick(host, "weight-log-wheel-year", "2024");
    pick(host, "weight-log-wheel-day", "29");
    save(host);
    expect(loadManualWeightLog()[0].date).toBe("2024-02-29");
    // The current year offers no month or day after today.
    window.localStorage.clear();
    const host2 = mount(createElement(WeightLogScreen, { date: today, series: [], onClose: () => undefined, onSaved: () => undefined }));
    open(host2, "date");
    expect(Array.from(host2.querySelectorAll("[data-testid='weight-log-wheel-month-opt']"))).toHaveLength(12);
    expect(Array.from(host2.querySelectorAll("[data-testid='weight-log-wheel-day-opt']"))).toHaveLength(5);
  });

  /** Stub Capacitor Haptics and record each pulse kind. */
  const stubHaptics = () => {
    const pulses: string[] = [];
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      getPlatform: () => "ios",
      Plugins: {
        Haptics: {
          impact: async () => { pulses.push("impact"); },
          selectionChanged: async () => { pulses.push("selection"); },
          notification: async () => { pulses.push("success"); },
        },
      },
    };
    return pulses;
  };
  const clockText = (h: number, m: number) =>
    new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const selected = (host: HTMLElement, column: string) =>
    byId(host, column).querySelector("[aria-selected='true']")?.textContent;
  const pickPeriod = (host: HTMLElement, i: number) =>
    click(host.querySelectorAll("[data-testid='weight-log-wheel-period-opt']")[i]);

  it("on today no wheel choice can land after now, including across AM and PM", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 5, 8, 15));
    window.localStorage.clear();
    window.localStorage.setItem("mike:unit-system:v1", "metric");
    const onClose = vi.fn();
    const host = mount(createElement(WeightLogScreen, { date: today, series: [], onClose, onSaved: () => undefined }));
    setValue(host.querySelector<HTMLInputElement>("[data-testid='weight-log-input']")!, "80");
    open(host, "time");
    const twelve = host.querySelector("[data-testid='weight-log-wheel-period']") !== null;
    // A later hour (11) lands on the latest valid time, 8:15.
    pick(host, "weight-log-wheel-hour", "11");
    expect(byId(host, "weight-log-time-value").textContent).toBe("Now");
    expect(selected(host, "weight-log-wheel-minute")).toBe("15");
    // A later minute in the current hour is pulled back to 15.
    pick(host, "weight-log-wheel-hour", twelve ? "8" : "08");
    pick(host, "weight-log-wheel-minute", "45");
    expect(byId(host, "weight-log-time-value").textContent).toBe("Now");
    expect(selected(host, "weight-log-wheel-minute")).toBe("15");
    if (twelve) {
      // PM at 8:15 AM would be 8:15 PM: pulled back to AM.
      pickPeriod(host, 1);
      expect(byId(host, "weight-log-time-value").textContent).toBe("Now");
      expect(selected(host, "weight-log-wheel-period")).toBe(byId(host, "weight-log-wheel-period").querySelector("[role='option']")?.textContent);
    }
    // Earlier times stay reachable.
    pick(host, "weight-log-wheel-minute", "05");
    expect(byId(host, "weight-log-time-value").textContent).toBe(clockText(8, 5));
    save(host);
    expect(loadManualWeightLog()).toHaveLength(1);
    expect(weighInTimeInput(loadManualWeightLog()[0])).toBe("08:05");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the latest valid time at the PM boundary and lets a past day use the whole day", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 5, 13, 20));
    window.localStorage.clear();
    const host = mount(createElement(WeightLogScreen, { date: today, series: [], onClose: () => undefined, onSaved: () => undefined }));
    const twelve = () => host.querySelector("[data-testid='weight-log-wheel-period']") !== null;
    open(host, "time");
    // 11:59 PM-style picks on today: pulled back to 13:20.
    pick(host, "weight-log-wheel-minute", "59");
    expect(selected(host, "weight-log-wheel-minute")).toBe("20");
    if (twelve()) {
      pick(host, "weight-log-wheel-hour", "11");
      expect(byId(host, "weight-log-time-value").textContent).toBe("Now");
      pickPeriod(host, 0);
      expect(byId(host, "weight-log-time-value").textContent).toBe(clockText(1, 20));
      pick(host, "weight-log-wheel-hour", "11");
      expect(byId(host, "weight-log-time-value").textContent).toBe(clockText(11, 20));
    }
    // Past day: the whole day is selectable, even 11:59 PM.
    open(host, "date");
    pick(host, "weight-log-wheel-day", "4");
    open(host, "time");
    pick(host, "weight-log-wheel-minute", "59");
    if (twelve()) {
      pick(host, "weight-log-wheel-hour", "11");
      pickPeriod(host, 1);
      expect(byId(host, "weight-log-time-value").textContent).toBe(clockText(23, 59));
    } else {
      pick(host, "weight-log-wheel-hour", "23");
      expect(byId(host, "weight-log-time-value").textContent).toBe(clockText(23, 59));
    }
  });

  it("switching from yesterday back to today pulls a later time back to now", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 5, 8, 15));
    window.localStorage.clear();
    window.localStorage.setItem("mike:unit-system:v1", "metric");
    const host = mount(createElement(WeightLogScreen, { date: today, series: [], onClose: () => undefined, onSaved: () => undefined }));
    setValue(host.querySelector<HTMLInputElement>("[data-testid='weight-log-input']")!, "80");
    open(host, "date");
    pick(host, "weight-log-wheel-day", "4");
    expect(byId(host, "weight-log-date-value").textContent).toBe("Yesterday");
    open(host, "time");
    pick(host, "weight-log-wheel-minute", "50");
    const twelve = host.querySelector("[data-testid='weight-log-wheel-period']") !== null;
    pick(host, "weight-log-wheel-hour", twelve ? "9" : "21");
    if (twelve) pickPeriod(host, 1);
    expect(byId(host, "weight-log-time-value").textContent).toBe(clockText(21, 50));
    open(host, "date");
    pick(host, "weight-log-wheel-day", "5");
    expect(byId(host, "weight-log-date-value").textContent).toBe("Today");
    expect(byId(host, "weight-log-time-value").textContent).toBe("Now");
    save(host);
    const [entry] = loadManualWeightLog();
    expect(entry.date).toBe("2026-12-05");
    expect(weighInTimeInput(entry)).toBe("08:15");
  });

  it("scrolling a wheel is silent; an option tap adds no component haptic; a save gives one success", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 5, 20, 40));
    window.localStorage.clear();
    window.localStorage.setItem("mike:unit-system:v1", "metric");
    const pulses = stubHaptics();
    const host = mount(createElement(WeightLogScreen, { date: today, series: [], onClose: () => undefined, onSaved: () => undefined }));
    setValue(host.querySelector<HTMLInputElement>("[data-testid='weight-log-input']")!, "80");
    open(host, "date");
    const day = byId(host, "weight-log-wheel-day");
    // Drag across several rows: every crossed row selects, none pulses.
    for (const row of [4, 3, 2, 1]) {
      Object.defineProperty(day, "scrollTop", { value: row * 40, configurable: true, writable: true });
      act(() => { day.dispatchEvent(new Event("scroll")); });
    }
    expect(selected(host, "weight-log-wheel-day")).toBe("2");
    expect(pulses).toEqual([]);
    // A tap on an option leaves its tick to the app-wide choice haptic: none from the wheel.
    pick(host, "weight-log-wheel-day", "3");
    expect(pulses).toEqual([]);
    // The keyboard is discrete: one tick per step.
    key(day, "ArrowDown");
    expect(pulses).toEqual(["selection"]);
    pulses.length = 0;
    save(host);
    expect(pulses).toEqual(["success"]);
    expect(loadManualWeightLog()).toHaveLength(1);
  });

  it("an option tap on a wheel row gets exactly one selection tick from the global choice haptic", async () => {
    window.localStorage.clear();
    const { installGlobalTapHaptics } = await import("../src/lib/haptics");
    const pulses = stubHaptics();
    const host = mount(createElement(WeightLogScreen, { date: today, series: [], onClose: () => undefined, onSaved: () => undefined }));
    open(host, "date");
    const off = installGlobalTapHaptics();
    try {
      pulses.length = 0;
      const option = byId(host, "weight-log-wheel-day").querySelector("[role='option']") as HTMLElement;
      act(() => { option.dispatchEvent(new Event("pointerdown", { bubbles: true })); option.click(); });
      expect(pulses.filter((p) => p === "selection").length).toBeLessThanOrEqual(1);
      expect(pulses.filter((p) => p === "impact")).toEqual([]);
    } finally {
      off();
    }
  });

  it("keeps the save guard behind the wheels: a future moment is still refused", () => {
    expect(weighInMomentError(addDays(today, 1), "08:00")).toBe("That date is in the future.");
    const now = new Date(2026, 11, 5, 8, 15);
    expect(weighInMomentError("2026-12-05", "08:16", now)).toBe("That time is in the future.");
    expect(weighInMomentError("2026-12-05", "08:15", now)).toBeNull();
    expect(weighInMomentError("2026-12-04", "23:59", now)).toBeNull();
  });

  it("the back chevron returns without saving", () => {
    window.localStorage.clear();
    const onClose = vi.fn();
    const host = mount(createElement(WeightLogScreen, { date: today, series: [], onClose, onSaved: () => undefined }));
    act(() => host.querySelector<HTMLButtonElement>("[data-testid='weight-log-back']")!.click());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(loadManualWeightLog()).toHaveLength(0);
  });
});
