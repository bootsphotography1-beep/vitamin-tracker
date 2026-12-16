// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Training } from "../src/lib/train/workout";
import { initialTraining } from "../src/lib/train/workout";
import type { LoggedSet, WeightUnit, WorkoutSession } from "../src/lib/train/types";
import { TrainNavContext, type TrainNav } from "../src/components/train/nav";
import { layoutWeeklyChart, type ChartBox } from "../src/lib/train/chartLayout";

const training = vi.hoisted(() => ({ current: null as unknown as {
  data: Training; setData: (u: Training | ((o: Training) => Training)) => void;
  today: string; show: (p: string) => void; page: null;
} }));

vi.mock("../src/components/train/TrainingContext", () => ({
  useTraining: () => training.current,
}));

import { WeeklyStatsPage } from "../src/components/train/WeeklyStats";

let setCount = 0;
function loggedSet(amount: number | null, unit: WeightUnit, reps: number, at: string): LoggedSet {
  setCount += 1;
  return {
    id: "set-" + setCount + "-" + at,
    kind: "working",
    load: amount === null ? null : { amount, unit },
    reps,
    completedAt: at,
  };
}

function session(over: Partial<WorkoutSession> & { id: string; date: string }): WorkoutSession {
  const endedAt = over.date + "T10:00:00.000Z";
  return {
    startedAt: over.date + "T09:00:00.000Z",
    endedAt,
    deload: false,
    updatedAt: endedAt,
    editVersion: 1,
    deletedAt: null,
    exercises: over.exercises ?? [],
    ...over,
  };
}

/**
 * Prior week (Mon Dec 7 – Sun Dec 13, 2026): leg press 90 kg × 6, RDL 22 → 20 kg × 10 (740 kg).
 * Current week (Mon Dec 14 – Sun Dec 20): Mon leg press 95/90 kg × 6, Tue RDL 22 kg × 10,
 * Wed leg press 210 lb × 6 twice (logged in lb while display is kg).
 */
function fixtures(): WorkoutSession[] {
  return [
    session({ id: "prior-leg", date: "2026-12-08", exercises: [
      { exerciseId: "leg-press", sets: [loggedSet(90, "kg", 6, "2026-12-08T09:30:00.000Z")] },
    ] }),
    session({ id: "prior-rdl", date: "2026-12-09", exercises: [
      { exerciseId: "dumbbell-rdl", sets: [loggedSet(20, "kg", 10, "2026-12-09T09:30:00.000Z")] },
    ] }),
    session({ id: "mon-leg", date: "2026-12-14", exercises: [
      { exerciseId: "leg-press", sets: [
        loggedSet(95, "kg", 6, "2026-12-14T09:30:00.000Z"),
        loggedSet(90, "kg", 6, "2026-12-14T09:40:00.000Z"),
      ] },
    ] }),
    session({ id: "tue-rdl", date: "2026-12-15", exercises: [
      { exerciseId: "dumbbell-rdl", sets: [loggedSet(22, "kg", 10, "2026-12-15T09:30:00.000Z")] },
    ] }),
    session({ id: "wed-leg-lb", date: "2026-12-16", exercises: [
      { exerciseId: "leg-press", sets: [
        loggedSet(210, "lb", 6, "2026-12-16T09:30:00.000Z"),
        loggedSet(210, "lb", 6, "2026-12-16T09:40:00.000Z"),
      ] },
    ] }),
  ];
}

function dataWith(sessions: WorkoutSession[], unit: WeightUnit = "kg"): Training {
  const base = initialTraining();
  return { ...base, sessions, settings: { ...base.settings, unit } };
}

const nav: TrainNav = {
  route: { name: "stats" },
  push: vi.fn(), back: vi.fn(), replace: vi.fn(), home: vi.fn(),
};

function renderPage(
  initial: Training,
  route: TrainNav["route"] = { name: "stats" },
  today = "2026-12-16",
  pageNav: TrainNav = nav,
): { host: HTMLElement; unmount: () => void } {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prev = env.IS_REACT_ACT_ENVIRONMENT;
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  const fullNav: TrainNav = { ...pageNav, route };

  function Harness() {
    const [data, setData] = useState(initial);
    training.current = {
      data,
      setData: (u) => setData(u as Training | ((o: Training) => Training)),
      today,
      show: vi.fn(),
      page: null,
    };
    const page: ReactNode = <WeeklyStatsPage />;
    return <TrainNavContext.Provider value={fullNav}>{page}</TrainNavContext.Provider>;
  }

  act(() => { root.render(<Harness />); });
  return {
    host,
    unmount: () => { act(() => root.unmount()); host.remove(); env.IS_REACT_ACT_ENVIRONMENT = prev; },
  };
}

function buttonByLabel(host: HTMLElement, label: string): HTMLButtonElement {
  const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!button) throw new Error("No button labelled: " + label);
  return button;
}

function buttonByText(host: HTMLElement, text: string): HTMLButtonElement {
  const button = [...host.querySelectorAll("button")].find(b => b.textContent?.includes(text));
  if (!button) throw new Error("No button containing: " + text);
  return button;
}

async function flush(ms = 0) {
  await act(async () => { await new Promise(r => setTimeout(r, ms)); });
}

describe("Weekly stats page", () => {
  beforeEach(() => { setCount = 0; vi.clearAllMocks(); });
  afterEach(() => { document.body.innerHTML = ""; });

  it("renders a filled week: volume, delta, chart labels, muscles and PRs", async () => {
    const view = renderPage(dataWith(fixtures()));
    try {
      await flush();
      const text = view.host.textContent ?? "";
      expect(text).toContain("Weekly stats");
      expect(text).toContain("Dec 14 – 20");
      expect(text).toContain("This week");
      // 1110 (Mon) + 220 (Tue) + 210 lb × 6 × 2 ≈ 1143 kg (Wed) = 2473 kg; prior week 740 kg.
      expect(text).toContain("2,473 kg");
      expect(text).toContain("+1,733 kg vs prior");
      expect(text).toContain("3 lifts · 5 sets · 3h 00m");
      // Average of the 3 active days: (1110 + 220 + 1143.05…) / 3 ≈ 824 kg.
      expect(text).toContain("824 kg avg");
      // Tallest bar (Wednesday, ≈1,143 kg) compact value label.
      expect(text).toContain("1.1k");
      // Muscles worked: every counted set is legs & glutes.
      expect(text).toContain("Muscles worked");
      expect(text).toContain("Legs & glutes");
      expect(text).toContain("5 sets");
      expect(text).toContain("Front");
      expect(text).toContain("Back");
      // PRs, one row per exercise: Wednesday's 210 lb (95.25 kg) leg press replaces
      // Monday's 95 kg record, shown in kg rounded to 0.5.
      expect(text).toContain("Personal records");
      expect(text).toContain("this week");
      expect(text).toContain("Leg press");
      expect(text).toContain("≈95.5 kg");
      expect(text).toContain("+0.5 kg");
      expect(text.match(/Leg press/g)?.length).toBe(1);
      expect(text).toContain("Heaviest weight · 6 reps");
      // Wednesday's leg press was logged in lb while display is kg.
      expect(text).toContain("logged in lbs");
      expect(text).toContain("≈");
      expect(text).not.toMatch(/on this device/i);
      expect(text).not.toContain("No lifts logged this week yet.");
    } finally { view.unmount(); }
  });

  it("defaults to the route week when one is given", async () => {
    const view = renderPage(dataWith(fixtures()), { name: "stats", week: "2026-12-07" });
    try {
      await flush();
      const text = view.host.textContent ?? "";
      expect(text).toContain("Dec 7 – 13");
      expect(text).toContain("Last week");
      expect(text).toContain("740 kg");
    } finally { view.unmount(); }
  });

  it("steps between weeks with the chevrons and disables Next on the current week", async () => {
    const view = renderPage(dataWith(fixtures()));
    try {
      await flush();
      const next = buttonByLabel(view.host, "Next week");
      expect(next.disabled).toBe(true);
      expect(view.host.textContent).toContain("Dec 14 – 20");

      act(() => { buttonByLabel(view.host, "Previous week").click(); });
      await flush();
      expect(view.host.textContent).toContain("Dec 7 – 13");
      expect(view.host.textContent).toContain("Last week");
      expect(buttonByLabel(view.host, "Next week").disabled).toBe(false);

      act(() => { buttonByLabel(view.host, "Next week").click(); });
      await flush();
      expect(view.host.textContent).toContain("Dec 14 – 20");
      expect(buttonByLabel(view.host, "Next week").disabled).toBe(true);
    } finally { view.unmount(); }
  });

  it("renders the empty week (frame 07) with Start workout and a last-week link", async () => {
    const priorOnly = fixtures().filter(s => s.date < "2026-12-14");
    const view = renderPage(dataWith(priorOnly));
    try {
      await flush();
      const text = view.host.textContent ?? "";
      expect(text).toContain("0 kg");
      expect(text).toContain("0 lifts · 0 sets · 0m");
      expect(text).toContain("No lifts logged this week yet.");
      expect(text).toContain("Finish a workout to see your weekly volume, worked muscles and PRs here.");
      expect(text).not.toContain("Personal records");
      expect(buttonByLabel(view.host, "Next week").disabled).toBe(true);

      const start = buttonByText(view.host, "Start workout");
      act(() => { start.click(); });
      expect(nav.home).toHaveBeenCalledTimes(1);

      const link = buttonByText(view.host, "View last week (Dec 7 – 13)");
      act(() => { link.click(); });
      await flush();
      expect(view.host.textContent).toContain("Dec 7 – 13");
      expect(view.host.textContent).toContain("Last week");
      expect(view.host.textContent).toContain("740 kg");
    } finally { view.unmount(); }
  });

  it("back button goes back and a PR row pushes the exercise page", async () => {
    const view = renderPage(dataWith(fixtures()));
    try {
      await flush();
      act(() => { buttonByText(view.host, "Train").click(); });
      expect(nav.back).toHaveBeenCalledTimes(1);

      const row = [...view.host.querySelectorAll("button")].find(b => b.textContent?.includes("Leg press"));
      expect(row).toBeTruthy();
      act(() => { row!.click(); });
      expect(nav.push).toHaveBeenCalledWith({ name: "exercise", id: "leg-press" });
    } finally { view.unmount(); }
  });

  it("has no device-storage phrasing anywhere", async () => {
    const view = renderPage(dataWith([]));
    try {
      await flush();
      expect(view.host.textContent ?? "").not.toMatch(/on this device|on this iPhone|stored on this device/i);
    } finally { view.unmount(); }
  });
});

describe("layoutWeeklyChart (Fin's change 2: the avg label never covers a bar)", () => {
  const WIDTH = 1000;
  function px(box: ChartBox) {
    return { x: box.x * WIDTH, y: box.y, width: box.width * WIDTH, height: box.height };
  }
  function intersects(a: ChartBox, b: ChartBox): boolean {
    const p = px(a), q = px(b);
    return p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height;
  }
  function expectLabelClear(days: number[], average: number) {
    const layout = layoutWeeklyChart(days, average);
    expect(layout.averageLabel).not.toBeNull();
    const label = layout.averageLabel!;
    expect(label.x).toBe(0); // left-aligned
    expect(label.y).toBeGreaterThanOrEqual(0); // inside the chart
    for (const bar of layout.bars) expect(intersects(label, bar)).toBe(false);
    // Above the tallest bar and the average line (Fin's change 2).
    expect(label.y + label.height).toBeLessThanOrEqual(layout.bars[layout.tallestIndex]!.y);
    expect(label.y + label.height).toBeLessThanOrEqual(layout.averageLineY!);
    if (layout.valueLabel) {
      expect(intersects(label, layout.valueLabel)).toBe(false);
      // The value label sits above the tallest bar.
      expect(layout.valueLabel.y + layout.valueLabel.height)
        .toBeLessThanOrEqual(layout.bars[layout.tallestIndex]!.y);
    }
    return layout;
  }

  it("average ≈ max: the label still clears the tallest bar and its value label", () => {
    const layout = expectLabelClear([4900, 4800, 0, 4600, 0, 0, 4700], 4605);
    // Tallest bar uses 70% of the 118px plot.
    expect(layout.bars[layout.tallestIndex]!.height).toBeCloseTo(0.7 * 118, 6);
    expect(layout.tallestIndex).toBe(0);
  });

  it("a huge outlier: the label stays above the outlier's value label", () => {
    const layout = expectLabelClear([100, 120, 0, 10000, 110, 0, 90], 3440);
    expect(layout.tallestIndex).toBe(3);
  });

  it("one bar only", () => {
    const layout = expectLabelClear([500], 500);
    expect(layout.tallestIndex).toBe(0);
    expect(layout.bars).toHaveLength(1);
  });

  it("all equal: the average line runs along the bar tops, the label floats above", () => {
    const layout = expectLabelClear([400, 400, 400, 400, 400, 400, 400], 400);
    expect(layout.averageLineY).toBeCloseTo(layout.bars[0]!.y, 6);
  });

  it("all zero: stubs only, no value or average label", () => {
    const layout = layoutWeeklyChart([0, 0, 0, 0, 0, 0, 0], 0);
    expect(layout.tallestIndex).toBe(-1);
    expect(layout.valueLabel).toBeNull();
    expect(layout.averageLabel).toBeNull();
    expect(layout.averageLineY).toBeNull();
    expect(layout.bars.every(b => b.height === 6)).toBe(true);
  });

  it("average above the max (defensive): still clear of every bar", () => {
    expectLabelClear([100, 200, 150], 9999);
  });
});
