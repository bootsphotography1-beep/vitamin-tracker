import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { LEVEL_LABELS, levelFor, muscleMap, muscleMapFor, recentWorkouts } from "../src/lib/train/muscleMap";
import { figureBodyFor, figureShapes } from "../src/components/train/muscleFigure";
import { MuscleFigures, MuscleMapCard, WorkoutMuscleMap } from "../src/components/train/MuscleMap";
import type { LoggedSet, MuscleGroup, WorkoutSession } from "../src/lib/train/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const set = (kind: LoggedSet["kind"] = "working", reps = 8): LoggedSet =>
  ({ id: crypto.randomUUID(), kind, load: { amount: 60, unit: "kg" }, reps, completedAt: "2026-12-16T10:00:00Z" });
const sets = (n: number) => Array.from({ length: n }, () => set());

function session(date: string, exercises: [string, LoggedSet[]][], extra: Partial<WorkoutSession> = {}): WorkoutSession {
  return {
    id: crypto.randomUUID(), startedAt: date + "T09:00:00Z", endedAt: date + "T10:00:00Z", date,
    exercises: exercises.map(([exerciseId, s]) => ({ exerciseId, sets: s })),
    deload: false, updatedAt: date + "T10:00:00Z", editVersion: 1, deletedAt: null, ...extra,
  };
}

describe("muscle map data", () => {
  it.each([
    ["workout", 2, 4, 6],
    ["week", 4, 8, 12],
    ["month", 16, 32, 48],
  ] as const)("levels half sets consistently for %s", (scope, moderate, strong, max) => {
    expect(levelFor(0, scope)).toBe(0);
    [moderate, strong, max].forEach((threshold, index) => {
      expect(levelFor(threshold - 0.5, scope)).toBe(index + 1);
      expect(levelFor(threshold, scope)).toBe(index + 2);
    });
  });

  it("credits secondary movers at half weight without capping their level", () => {
    const map = muscleMap([session("2026-12-15", [["barbell-bench-press", sets(10)]])], "workout");
    expect(map.muscles.chest).toEqual({ sets: 10, primary: true, level: 4 });
    expect(map.muscles.triceps).toEqual({ sets: 5, primary: false, level: 3 });
    expect(map.ranking[0]).toBe("chest");
  });

  it("counts only finished, live sessions and real sets, inside the period", () => {
    const today = "2026-12-16";
    const all = [
      session("2026-12-15", [["barbell-back-squat", [set(), set("warmup")]]]),
      session("2026-12-14", [["barbell-back-squat", sets(3)]], { deletedAt: "2026-12-14T11:00:00Z" }),
      session("2026-12-16", [["barbell-back-squat", sets(3)]], { endedAt: null }),
      session("2026-12-02", [["barbell-back-squat", sets(4)]]),
    ];
    const week = muscleMapFor(all, "week", today);
    expect(week.workouts).toBe(1);
    expect(week.muscles.quads?.sets).toBe(1);
    const month = muscleMapFor(all, "month", today);
    expect(month.workouts).toBe(2);
    expect(month.muscles.quads?.sets).toBe(5);
  });

  it("picks one workout by id, newest first in the picker", () => {
    const older = session("2026-12-10", [["barbell-bench-press", sets(3)]], { name: "Push" });
    const newer = session("2026-12-15", [["barbell-back-squat", sets(3)]], { name: "Legs" });
    const empty = session("2026-12-16", [["barbell-back-squat", [set("warmup")]]]);
    expect(recentWorkouts([older, newer, empty]).map((s) => s.name)).toEqual(["Legs", "Push"]);
    const map = muscleMapFor([older, newer], "workout", "2026-12-16", older.id);
    expect(map.muscles.chest?.level).toBe(2);
    expect(map.muscles.quads).toBeUndefined();
    expect(muscleMapFor([older], "workout", "2026-12-16", "missing").ranking).toEqual([]);
  });

  it("has the five legend steps in sentence case", () => {
    expect(LEVEL_LABELS).toEqual(["Not worked", "Light", "Moderate", "Strong", "Max"]);
  });
});

describe("muscle map figures", () => {
  it("draws every muscle group as its own shapes, front and back", () => {
    const shapes = figureShapes("male");
    const groups = new Set(shapes.map((s) => s.muscle).filter(Boolean) as MuscleGroup[]);
    for (const m of ["chest", "shoulders", "biceps", "forearms", "core", "quads", "adductors", "calves",
      "upper-back", "rear-delts", "lats", "triceps", "glutes", "hamstrings"] as MuscleGroup[]) {
      expect(groups.has(m), m).toBe(true);
    }
    expect(shapes.filter((s) => s.body)).toHaveLength(4);
    // The abs layer is split into one shape per block.
    expect(shapes.filter((s) => s.side === 0 && s.muscle === "core").length).toBeGreaterThanOrEqual(6);
    for (const s of shapes) expect(s.d).toMatch(/^M[\d.\- MLCZ]+$/);
  });

  it("matches the profile's sex, with men's proportions as the fallback", () => {
    expect(figureBodyFor("female")).toBe("female");
    expect(figureBodyFor("male")).toBe("male");
    expect(figureBodyFor(undefined)).toBe("male");
    const male = figureShapes("male"), female = figureShapes("female");
    expect(female).toHaveLength(male.length);
    const width = (list: typeof male, side: 0 | 1, from: number, to: number) => {
      const xs = list.filter((s) => s.side === side && s.body).flatMap((s) =>
        [...s.d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const)
          .filter(([, y]) => y >= from && y <= to).map(([x]) => x));
      return Math.max(...xs) - Math.min(...xs);
    };
    // Narrower shoulders, wider hips.
    expect(width(female, 0, 40, 50)).toBeLessThan(width(male, 0, 40, 50));
    expect(width(female, 0, 118, 128)).toBeGreaterThan(width(male, 0, 118, 128) - 0.01);
  });
});

describe("muscle map rendering", () => {
  let root: Root | null = null;
  let host: HTMLElement | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
  });

  it("switches fills by toggling one level layer per muscle, so a switch retargets", () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    const push = muscleMap([session("2026-12-15", [["barbell-bench-press", sets(10)]])], "workout");
    const legs = muscleMap([session("2026-12-16", [["barbell-back-squat", sets(4)]])], "workout");
    act(() => root!.render(createElement(MuscleFigures, { data: push, body: "male", reduced: false })));
    const chestOn = () => host!.querySelectorAll("[data-muscle='chest'] .tr-mmap-fill[data-on='true']");
    expect(chestOn().length).toBeGreaterThan(0);
    expect((chestOn()[0] as Element).getAttribute("data-fill")).toBe("4");
    const before = host.querySelectorAll(".tr-mmap-fill").length;
    act(() => root!.render(createElement(MuscleFigures, { data: legs, body: "male", reduced: false })));
    // Same nodes, new targets: nothing remounts mid-animation.
    expect(host.querySelectorAll(".tr-mmap-fill").length).toBe(before);
    expect(chestOn()).toHaveLength(0);
    expect(host.querySelector("[data-muscle='quads'] .tr-mmap-fill[data-on='true']")?.getAttribute("data-fill")).toBe("3");
    expect(host.querySelector("[role='img']")?.getAttribute("aria-label")).toContain("Quads strong");
  });
});

describe("muscle map selection", () => {
  let root: Root | null = null;
  let host: HTMLElement | null = null;

  /** The card mounts its figures on idle and fills them once on screen; both
   *  gates fire straight away here so the real map is what the tests tap. */
  function openGates() {
    vi.stubGlobal("requestIdleCallback", (cb: () => void) => { cb(); return 1; });
    vi.stubGlobal("cancelIdleCallback", () => {});
    vi.stubGlobal("IntersectionObserver", undefined);
  }

  function render(sessions: readonly WorkoutSession[], today = "2026-12-16") {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(createElement(MuscleMapCard, { sessions, today })));
  }

  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    root = null;
    host = null;
    vi.unstubAllGlobals();
  });

  const tap = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  const key = (el: Element, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
  const muscleGs = (m: string) => Array.from(host!.querySelectorAll(`g[data-muscle='${m}']`));
  const selectedGs = () => Array.from(host!.querySelectorAll("g[data-selected='true']"));
  const inspectorName = () => host!.querySelector(".tr-inspector-panel strong")?.textContent;

  it("selects any mapped muscle by tap, worked or not, and marks all of its shapes", () => {
    openGates();
    render([session("2026-12-15", [["barbell-bench-press", sets(10)]])]);
    expect(host!.querySelector(".tr-mmap-figures svg")).not.toBeNull();
    expect(host!.querySelector(".tr-inspector-hint")).not.toBeNull();

    const chest = muscleGs("chest");
    expect(chest.length).toBeGreaterThan(0);
    expect(chest[0].getAttribute("role")).toBe("button");
    tap(chest[0]);
    // Every shape of the muscle is marked, and nothing else is.
    expect(muscleGs("chest").every((g) => g.getAttribute("data-selected") === "true")).toBe(true);
    expect(selectedGs().every((g) => g.getAttribute("data-muscle") === "chest")).toBe(true);
    expect(chest[0].getAttribute("aria-pressed")).toBe("true");
    expect(inspectorName()).toBe("Chest");
    expect(host!.querySelectorAll("g[role=button]")).toHaveLength(14);
    expect(host!.querySelectorAll("g[data-muscle=chest][tabindex]")).toHaveLength(1);

    // An unworked muscle selects too.
    const quads = muscleGs("quads");
    expect(quads.length).toBeGreaterThan(0);
    expect(quads[0].getAttribute("data-level")).toBe("0");
    tap(quads[0]);
    expect(muscleGs("quads").every((g) => g.getAttribute("data-selected") === "true")).toBe(true);
    expect(muscleGs("chest").every((g) => g.getAttribute("data-selected") === null)).toBe(true);
    expect(inspectorName()).toBe("Quads");
  });

  it("computes each period independently, including half credit for secondary muscles", () => {
    openGates();
    render([
      session("2026-12-15", [["barbell-bench-press", sets(4)]]),
      session("2026-12-02", [["barbell-back-squat", sets(4)]]),
    ]);
    tap(muscleGs("triceps")[0]);
    const periods = Array.from(host!.querySelectorAll(".tr-inspector-period"));
    expect(periods.map(el => el.querySelector("small")?.textContent)).toEqual(["2 sets", "2 sets"]);
    // Bench: 8 credits. Squats add 16 (2 primary + 4 secondary per set).
    expect(periods.map(el => el.querySelector("b")?.textContent)).toEqual(["25%", "8%"]);
  });

  it("selects by keyboard, toggles off on a second tap, and closes from the inspector", () => {
    openGates();
    render([session("2026-12-15", [["barbell-bench-press", sets(10)]])]);

    key(muscleGs("hamstrings")[0], "Enter");
    expect(muscleGs("hamstrings").every((g) => g.getAttribute("data-selected") === "true")).toBe(true);
    expect(inspectorName()).toBe("Hamstrings");

    key(muscleGs("lats")[0], " ");
    expect(muscleGs("lats").every((g) => g.getAttribute("data-selected") === "true")).toBe(true);
    expect(muscleGs("hamstrings").every((g) => g.getAttribute("data-selected") === null)).toBe(true);

    // A second tap on the selected muscle clears it.
    tap(muscleGs("lats")[0]);
    expect(selectedGs()).toHaveLength(0);
    expect(host!.querySelector(".tr-inspector-hint")).not.toBeNull();

    // Select again, then close from the inspector's own button.
    tap(muscleGs("lats")[0]);
    expect(selectedGs().length).toBeGreaterThan(0);
    tap(host!.querySelector(".tr-inspector-head button")!);
    expect(selectedGs()).toHaveLength(0);
    expect(host!.querySelector(".tr-inspector-hint")).not.toBeNull();
  });

  it("keeps the workout summary map a plain image with no selection wiring", () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(createElement(WorkoutMuscleMap, { session: session("2026-12-15", [["barbell-bench-press", sets(10)]]) })));
    expect(host!.querySelector(".tr-mmap-figures")?.getAttribute("role")).toBe("img");
    expect(host!.querySelectorAll("[role='button']")).toHaveLength(0);
    expect(host!.querySelectorAll("[data-selected]")).toHaveLength(0);
    expect(host!.querySelector(".tr-inspector")).toBeNull();
  });

  it("refreshes the pick, map and inspector when a workout finishes while mounted, and handles deletions", () => {
    openGates();
    const today = "2026-12-16";
    const bench = session("2026-12-15", [["barbell-bench-press", sets(10)]], { name: "Push" });
    render([bench], today);

    expect(host!.querySelectorAll("[data-testid='train-muscle-map-workouts'] button")).toHaveLength(1);
    expect(host!.querySelector("g[data-muscle='chest'] .tr-mmap-fill[data-on='true']")).not.toBeNull();

    // Pick an unworked muscle: no share of the week or month yet.
    tap(muscleGs("quads")[0]);
    const shares = () => Array.from(host!.querySelectorAll(".tr-inspector-period b")).map((b) => b.textContent);
    expect(shares()).toEqual(["0%", "0%"]);

    // A workout finishes today while the card stays mounted.
    const squats = session(today, [["barbell-back-squat", sets(4)]], { name: "Legs" });
    act(() => root!.render(createElement(MuscleMapCard, { sessions: [bench, squats], today })));

    // The pick follows the new workout and the map redraws for it.
    const buttons = host!.querySelectorAll("[data-testid='train-muscle-map-workouts'] button");
    expect(buttons).toHaveLength(2);
    expect(buttons[0].getAttribute("aria-pressed")).toBe("true");
    expect(buttons[0].textContent).toContain("Legs");
    expect(host!.querySelector("g[data-muscle='quads'] .tr-mmap-fill[data-on='true']")).not.toBeNull();
    expect(host!.querySelector("g[data-muscle='chest'] .tr-mmap-fill[data-on='true']")).toBeNull();

    // The muscle selection survives and the inspector's shares refresh.
    expect(muscleGs("quads").every((g) => g.getAttribute("data-selected") === "true")).toBe(true);
    expect(inspectorName()).toBe("Quads");
    expect(shares().every((s) => s !== "0%")).toBe(true);

    // Deleting the picked workout falls back to the remaining one, cleanly.
    const deleted = { ...squats, deletedAt: today + "T11:00:00Z" };
    act(() => root!.render(createElement(MuscleMapCard, { sessions: [bench, deleted], today })));
    const remaining = host!.querySelectorAll("[data-testid='train-muscle-map-workouts'] button");
    expect(remaining).toHaveLength(1);
    expect(remaining[0].getAttribute("aria-pressed")).toBe("true");
    expect(remaining[0].textContent).toContain("Push");
    expect(host!.querySelector("g[data-muscle='chest'] .tr-mmap-fill[data-on='true']")).not.toBeNull();
    expect(host!.querySelector("g[data-muscle='quads'] .tr-mmap-fill[data-on='true']")).toBeNull();
  });
});
