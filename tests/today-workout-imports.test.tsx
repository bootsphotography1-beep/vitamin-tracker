// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TodayWidgetGrid } from "../src/components/today/TodayWidgetGrid";
import { TodayWorkoutImports } from "../src/components/today/TodayWorkoutImports";
import { WorkoutWidget } from "../src/components/today/TodayWidgets";
import { parseHealthWorkouts } from "../src/lib/train/healthWorkouts";
import { DEFAULT_WIDGET_LAYOUT, type TodayWidgetLayout } from "../src/lib/todayWidgets";

const trainingMock = vi.hoisted(() => ({ current: null as any }));
vi.mock("../src/components/train/TrainingContext", () => ({
  useTrainingOptional: () => trainingMock.current,
  useTraining: () => trainingMock.current,
}));

const samples = [
  {
    id: "983A53C8-0000-4000-8000-000000000001", type: "Walk", source: "Google Health",
    start: "2026-11-10T12:00:00Z", end: "2026-11-10T12:30:00Z",
    seconds: 1800, averageBpm: 96, activeKcal: 120,
  },
  {
    id: "983A53C8-0000-4000-8000-000000000002", type: "Strength training", source: "WHOOP",
    start: "2026-11-10T13:00:00Z", end: "2026-11-10T14:00:00Z",
    seconds: 3300, averageBpm: 128.2, activeKcal: 310.7,
  },
  {
    id: "983A53C8-0000-4000-8000-000000000003", type: "Run", source: "Garmin",
    start: "2026-11-12T12:00:00Z", end: "2026-11-12T12:20:00Z",
    seconds: 1200, averageBpm: 150, activeKcal: 240,
  },
];
const rows = parseHealthWorkouts({ workouts: samples }, true, Date.parse("2026-11-13T00:00:00Z"));
const firstDate = rows.find((row) => row.session.name === "Walk")!.session.date;
const otherDate = rows.find((row) => row.session.name === "Run")!.session.date;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  trainingMock.current = {
    health: {
      byId: new Map(rows.map((row) => [row.session.id, row])),
      sessions: rows.map((row) => row.session),
    },
    data: { sessions: [], draft: null },
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  trainingMock.current = null;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function render(node: ReactNode) {
  await act(async () => root.render(node));
}

async function click(element: Element | null) {
  expect(element).not.toBeNull();
  await act(async () => (element as HTMLButtonElement).click());
}

const imports = (date = firstDate, onOpen = vi.fn()) => (
  <TodayWorkoutImports date={date} rows={rows} onOpen={onOpen} />
);

describe("Today workout imports", () => {
  it("keeps only the selected date's rows and preserves their source and metrics", async () => {
    await render(imports());
    expect(document.querySelectorAll(".today-workout-import-row")).toHaveLength(2);
    expect(document.querySelector(".today-workout-imports")?.getAttribute("data-date")).toBe(firstDate);
    expect(document.body.textContent).toContain("Walk · Google Health");
    expect(document.body.textContent).toContain("Strength training · WHOOP");
    expect(document.body.textContent).toContain("30 min · 120 active kcal · 96 bpm avg");
    expect(document.body.textContent).toContain("55 min · 311 active kcal · 128 bpm avg");
    expect(document.body.textContent).not.toContain("Run · Garmin");

    await render(imports(otherDate));
    expect(document.querySelectorAll(".today-workout-import-row")).toHaveLength(1);
    expect(document.body.textContent).toContain("Run · Garmin");
    expect(document.body.textContent).not.toContain("Walk · Google Health");

    await render(imports("2026-11-09"));
    expect(document.querySelector(".today-workout-imports")).toBeNull();
  });

  it("expands accessibly, keeps row and card access, and shows imports by default on a date change", async () => {
    const onOpen = vi.fn();
    await render(imports(firstDate, onOpen));
    const toggle = document.querySelector("[data-testid='widget-workout-imports-toggle']");
    const panel = document.querySelector("[data-testid='widget-workout-imports-panel']");
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    await click(toggle);
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(panel?.getAttribute("aria-hidden")).toBe("true");
    expect(panel?.hasAttribute("inert")).toBe(true);
    expect(document.querySelector(".today-workout-import-row")?.getAttribute("tabindex")).toBe("-1");

    await click(toggle);
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(panel?.getAttribute("aria-hidden")).toBe("false");
    expect(panel?.hasAttribute("inert")).toBe(false);
    await click(document.querySelector(".today-workout-import-row"));
    expect(onOpen).toHaveBeenCalledTimes(1);

    await click(toggle);
    await render(imports(otherDate, onOpen));
    expect(document.querySelector("[data-testid='widget-workout-imports-panel']")?.getAttribute("data-expanded")).toBe("true");
    expect(document.querySelector("[data-testid='widget-workout-imports-toggle']")?.getAttribute("aria-expanded")).toBe("true");
  });

  it("stays inside the Workout cell in custom order and size layouts, without a floating lead row", async () => {
    const onOpen = vi.fn();
    const layout: TodayWidgetLayout = {
      ...DEFAULT_WIDGET_LAYOUT,
      order: ["streak", "workout"],
      hidden: [],
      sizes: { workout: "small" },
    };
    const grid = (current: TodayWidgetLayout) => (
      <TodayWidgetGrid
        layout={current}
        editing={false}
        render={(id, size) => id === "workout"
          ? <WorkoutWidget size={size} today={firstDate} date={firstDate} onOpen={onOpen} />
          : <div data-testid="other-widget" />}
        onRemove={vi.fn()}
        onReorder={vi.fn()}
      />
    );
    await render(grid(layout));
    const cell = document.querySelector("[data-widget='workout']");
    expect(cell?.getAttribute("data-size")).toBe("small");
    expect(cell?.querySelector("[data-testid='widget-workout-imports']")).not.toBeNull();
    expect(document.querySelector(".tw-lead .tr-health-today")).toBeNull();
    expect(Array.from(document.querySelectorAll(".tw-cell")).map((node) => node.getAttribute("data-widget"))).toEqual(["streak", "workout"]);

    await click(document.querySelector("[data-testid='widget-card-workout']"));
    expect(onOpen).toHaveBeenCalledTimes(1);

    await render(grid({ ...layout, sizes: { workout: "medium" } }));
    expect(document.querySelector("[data-widget='workout']")?.getAttribute("data-size")).toBe("medium");
    expect(document.querySelector("[data-widget='workout'] [data-testid='widget-workout-imports']")).not.toBeNull();
  });

  it("lists lifts logged in Mike that Apple Health has no row for", async () => {
    const lift = {
      id: "local-1", name: "Upper push", date: firstDate, exercises: [],
      startedAt: "2026-11-10T18:00:00Z", endedAt: "2026-11-10T18:45:00Z",
    };
    const deleted = { ...lift, id: "local-2", name: "Old lift", deletedAt: "2026-11-10T19:00:00Z" };
    const card = () => <WorkoutWidget size="small" today={firstDate} date={firstDate} onOpen={vi.fn()} />;
    trainingMock.current.health.sessions = [...rows.map((row) => row.session), lift, deleted];
    await render(card());
    expect(Array.from(document.querySelectorAll(".today-workout-import-row strong")).map((node) => node.textContent))
      .toEqual(["Walk · Google Health", "Strength training · WHOOP", "Upper push · Mike"]);

    // No Health connection at all.
    trainingMock.current = { health: undefined, data: { sessions: [lift, deleted], draft: null } };
    await render(card());
    expect(document.querySelectorAll(".today-workout-import-row")).toHaveLength(1);
    expect(document.body.textContent).toContain("45 min");
    expect(document.querySelector(".today-workout")?.getAttribute("data-has-imports")).toBe("true");
  });

  it("leaves imports out of non-interactive widget previews", async () => {
    await render(<WorkoutWidget size="small" today={firstDate} date={firstDate} showImports={false} onOpen={vi.fn()} />);
    expect(document.querySelector("[data-testid='widget-card-workout']")).not.toBeNull();
    expect(document.querySelector(".today-workout-imports")).toBeNull();
    expect(document.querySelector(".today-workout")?.getAttribute("data-has-imports")).toBe("false");
  });

  it("marks reduced motion and scopes the requested easing and reduced-motion CSS", async () => {
    vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    })));
    await render(imports());
    expect(document.querySelector(".today-workout-imports")?.getAttribute("data-reduced")).toBe("true");
    const css = readFileSync("src/styles/today-workout-imports.css", "utf8");
    expect(css).toMatch(/cubic-bezier\(0\.65,\s*0,\s*0\.35,\s*1\)/);
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain(".mike-today .today-workout");
  });
});
