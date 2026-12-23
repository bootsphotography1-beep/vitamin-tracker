// @vitest-environment happy-dom
/* Dragging on an interactive chart scrubs it: it never swipes tabs or pages.
 * Every interactive chart on the phone is listed here. Add new ones. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { useInteractiveTabSwipe } from "../src/components/motion/useInteractiveTabSwipe";
import { TrendChart } from "../src/components/charts/TrendChart";
import { StockLine } from "../src/components/trends/StockLine";
import { SessionGraph } from "../src/components/train/SessionGraph";
import { MacroChart } from "../src/components/MacroChart";
import { GlucoseDayChart } from "../src/components/GlucoseCharts";
import { SleepLandscape } from "../src/components/SleepLandscape";
import { SleepHero } from "../src/components/sleep/SleepHero";
import { SleepStagesGraph } from "../src/components/TodaySleepStages";
import { WeeklyStatsPage } from "../src/components/train/WeeklyStats";
import { TrainNavContext } from "../src/components/train/nav";
import { initialTraining } from "../src/lib/train/workout";
import { macroEnergyShares } from "../src/lib/nutritionTargets";
import { buildMacroSplit } from "../src/components/macroTotalsModel";
import { NUTRIENT_MAP, type NutrientId } from "../src/data/nutrients";
import { analyzeSleepNight } from "../src/lib/sleepAnalysis";
import { FIXTURE_DATE, FIXTURE_FULL } from "./fixtures/sleepAnalysisFixtures";

vi.mock("../src/components/train/TrainingContext", () => ({
  useTraining: () => ({ data: initialTraining(), setData: vi.fn(), today: "2026-12-16", show: vi.fn(), page: null }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const commit = vi.fn();
let root: Root;
let host: HTMLElement;

function Pager({ children }: { children: ReactNode }) {
  const stage = useRef<HTMLDivElement>(null), current = useRef<HTMLDivElement>(null);
  const neighbor = useRef<HTMLDivElement>(null), dock = useRef<HTMLDivElement>(null);
  const swipe = useInteractiveTabSwipe({
    enabled: true, edgeBackEnabled: true, canGoPrevious: true, canGoNext: true, reduced: false,
    stageRef: stage, currentRef: current, neighborRef: neighbor, dockWrapRef: dock,
    onDragStart: () => {}, onNeighborPeek: () => {}, onCommitSwipe: commit, onCommitEdgeBack: commit,
  });
  return <div {...swipe}><div ref={stage}><div ref={current}>{children}<p data-testid="plain">Plain</p></div></div></div>;
}

function mount(node: ReactNode) {
  act(() => root.render(<Pager>{node}</Pager>));
}

function touch(el: Element, type: string, x: number, y: number) {
  const point = { identifier: 1, target: el, clientX: x, clientY: y };
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : [point] });
  Object.defineProperty(event, "changedTouches", { value: [point] });
  act(() => { el.dispatchEvent(event); });
}

/** Whether a sideways finger starting on `el` swiped to another tab. */
function swipes(el: Element, from = 300): boolean {
  commit.mockClear();
  touch(el, "touchstart", from, 300);
  touch(el, "touchmove", from - 60, 302);
  touch(el, "touchmove", from - 120, 303);
  touch(el, "touchend", from - 120, 303);
  return commit.mock.calls.length > 0;
}

const find = (selector: string) => {
  const el = document.body.querySelector(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el;
};

const days = [1, 2, 3, 4, 5].map((d) => ({ date: `2026-12-0${d}`, value: 100 + d }));
const session = (id: string, date: string) => ({
  id, date, sets: [], approx: false, values: { volume: 100, top: 50, e1rm: 60, sets: 3, reps: 8 },
});
const line = [{ x: 0, y: 1 }, { x: 0.5, y: 3 }, { x: 1, y: 2 }];
const samples = [0, 1, 2, 3, 4].map((h) => ({ tMs: new Date(2026, 11, 5, 8 + h).getTime(), mgDl: 100 + h }));
const macro = (values: Partial<Record<NutrientId, number>>) => {
  const totals = Object.fromEntries((Object.keys(NUTRIENT_MAP) as NutrientId[]).map((id) =>
    [id, { id, label: NUTRIENT_MAP[id].label, unit: NUTRIENT_MAP[id].unit, sum: values[id] ?? null, complete: true }])) as never;
  return buildMacroSplit(totals, macroEnergyShares(totals), null);
};
const eaten = { energy: 1482, protein: 86, carbohydrates: 181, totalFat: 46 };

/** [name, the chart, the element a finger lands on] */
const CHARTS: [string, () => ReactNode, string][] = [
  ["TrendChart (detail pages)", () => <TrendChart label="Calories" unit="kcal" points={days} />, ".mike-trend__svg"],
  ["StockLine (Trends cards, lifts, sleep, glucose)", () => <StockLine points={line} onPick={() => {}} />, ".sl-line"],
  ["SessionGraph (exercise detail)", () => <SessionGraph points={[session("a", "2026-12-01"), session("b", "2026-12-08")]} total={2} unit="kg" />, ".tr-graph-point"],
  ["MacroChart pages", () => <MacroChart model={macro(eaten)} />, "[data-testid='macro-chart'] .mike-chart-page"],
  ["GlucoseDayChart (Today and detail)", () => <GlucoseDayChart samples={samples} dateKey="2026-12-05" unit="mg/dL" />, ".glu-day__plot svg"],
  ["SleepLandscape (full night)", () => {
    const night = analyzeSleepNight(FIXTURE_FULL);
    if (night.kind !== "ready") throw new Error(night.kind);
    return <SleepLandscape analysis={night} date={FIXTURE_DATE} onClose={() => {}} />;
  }, ".sl-svg"],
  ["SleepHero (Sleep Details)", () => {
    const night = analyzeSleepNight(FIXTURE_FULL);
    if (night.kind !== "ready") throw new Error(night.kind);
    return <SleepHero a={night} onFullNight={() => {}} />;
  }, "[data-testid='sa-surface']"],
  ["WeeklyStats volume (swipes between weeks)", () => (
    <TrainNavContext.Provider value={{ route: { name: "stats" }, push: vi.fn(), back: vi.fn(), replace: vi.fn(), home: vi.fn() }}>
      <WeeklyStatsPage />
    </TrainNavContext.Provider>
  ), ".tr-stats-chart"],
];

beforeEach(() => {
  commit.mockClear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

describe("interactive charts keep their own sideways drags", () => {
  it.each(CHARTS)("%s does not swipe the tab; the area beside it does", (_name, chart, target) => {
    mount(chart());
    const el = find(target);
    expect(el.closest("[data-chart-scrub]")).not.toBeNull();
    expect(swipes(el)).toBe(false);
    // Nor edge back, for a scrub that starts at the left edge.
    expect(swipes(el, 20)).toBe(false);
    expect(swipes(find("[data-testid='plain']"))).toBe(true);
  });

  it.each(CHARTS)("%s keeps an edge press from the page holding it", (_name, chart, target) => {
    const down = vi.fn(), start = vi.fn();
    act(() => root.render(<div onPointerDown={down} onTouchStart={start}>{chart()}</div>));
    const press = (x: number) => {
      act(() => { find(target).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: x, clientY: 100, pointerId: 1 })); });
      touch(find(target), "touchstart", x, 100);
    };
    press(12);
    expect(down).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    press(200);
    expect(down).toHaveBeenCalled();
    expect(start).toHaveBeenCalled();
  });
});

describe("charts that cannot be scrubbed leave swiping alone", () => {
  const STILL: [string, () => ReactNode, string][] = [
    ["a trend chart with no entries", () => <TrendChart label="Calories" unit="kcal" points={[]} />, ".mike-trend__note"],
    ["a stock line drawn on a square", () => <StockLine points={line} />, ".sl-line"],
    ["a stock line with one reading", () => <StockLine points={line.slice(0, 1)} onPick={() => {}} />, ".sl"],
    ["a session graph with one workout", () => <SessionGraph points={[session("a", "2026-12-01")]} total={1} unit="kg" />, ".tr-graph-point"],
    ["a glucose day with no readings", () => <GlucoseDayChart samples={[]} dateKey="2026-12-05" unit="mg/dL" />, ".glu-day__plot"],
    ["a macro card with nothing logged", () => <MacroChart model={macro({})} />, ".mike-macro-message"],
    ["the macro card's table", () => <MacroChart model={macro(eaten)} />, ".mike-macro-table td"],
    ["the static sleep stage graph", () => <SleepStagesGraph summary={{ startMs: 0, endMs: 3_600_000, staged: true, segments: [], minutes: { awake: 0, rem: 0, core: 60, deep: 0 } } as never} />, ".mike-sleep-graph"],
  ];
  it.each(STILL)("%s", (_name, chart, target) => {
    mount(chart());
    expect(swipes(find(target))).toBe(true);
  });
});

describe("portals", () => {
  it("never drive the tab swipe behind them", () => {
    mount(createPortal(<div data-testid="portaled">Sheet</div>, document.body));
    expect(swipes(find("[data-testid='portaled']"))).toBe(false);
  });
});
