import { afterEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { LEVEL_LABELS, levelFor, muscleMap, muscleMapFor, recentWorkouts } from "../src/lib/train/muscleMap";
import { figureBodyFor, figureShapes } from "../src/components/train/muscleFigure";
import { MuscleFigures } from "../src/components/train/MuscleMap";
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
  it("levels by weighted sets against per-scope bands", () => {
    expect(levelFor(0, true, "workout")).toBe(0);
    expect(levelFor(2, true, "workout")).toBe(1);
    expect(levelFor(3, true, "workout")).toBe(2);
    expect(levelFor(6, true, "workout")).toBe(3);
    expect(levelFor(9, true, "workout")).toBe(4);
    expect(levelFor(9, true, "week")).toBe(2);
    expect(levelFor(16, true, "week")).toBe(4);
    expect(levelFor(16, true, "month")).toBe(2);
  });

  it("a muscle only ever worked as a secondary mover stays Light (the yellow)", () => {
    expect(levelFor(20, false, "workout")).toBe(1);
    const map = muscleMap([session("2026-12-15", [["barbell-bench-press", sets(10)]])], "workout");
    expect(map.muscles.chest).toEqual({ sets: 10, primary: true, level: 4 });
    expect(map.muscles.triceps?.primary).toBe(false);
    expect(map.muscles.triceps?.level).toBe(1);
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
    expect(host.querySelector("[data-muscle='quads'] .tr-mmap-fill[data-on='true']")?.getAttribute("data-fill")).toBe("2");
    expect(host.querySelector("[role='img']")?.getAttribute("aria-label")).toContain("Quads moderate");
  });
});
