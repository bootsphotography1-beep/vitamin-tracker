// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppStateProvider } from "../src/state/AppStateContext";
import { PremiumProvider } from "../src/state/PremiumContext";
import { TrainingProvider } from "../src/components/train/TrainingContext";
import { TrainNavContext, type TrainNav, type TrainRoute } from "../src/components/train/nav";
import { ExerciseDetail } from "../src/components/train/ExerciseDetail";
import { TrainSettingsPage } from "../src/components/train/TrainSettings";
import { AcknowledgementsPage } from "../src/components/train/Acknowledgements";
import { initialTraining, type Training } from "../src/lib/train/workout";
import type { WorkoutSession } from "../src/lib/train/types";
import { EXERCISE_MEDIA } from "../src/lib/train/exerciseMedia";
import { COACH_STORAGE_KEY } from "../src/lib/coach/types";
import { DEFAULT_INCREMENTS } from "../src/lib/coach/rules";

function session(id: string, date: string, endedAt: string, loads: { amount: number; unit: "kg" | "lb" }[], deletedAt: string | null = null): WorkoutSession {
  return {
    id, startedAt: date + "T17:00:00.000Z", endedAt, date, deload: false,
    updatedAt: endedAt, editVersion: 1, deletedAt,
    exercises: [{
      exerciseId: "incline-dumbbell-press",
      sets: loads.map((load, i) => ({
        id: id + "-set-" + i, kind: "working" as const, load, reps: 10,
        completedAt: endedAt,
      })),
    }],
  };
}

function seed(overrides: Partial<Training>): Training {
  const base = initialTraining();
  const training: Training = {
    ...base,
    ...overrides,
    settings: { ...base.settings, unit: "kg", increments: { ...DEFAULT_INCREMENTS.kg } },
  };
  localStorage.setItem(COACH_STORAGE_KEY, JSON.stringify(training));
  return training;
}

function renderPage(node: React.ReactNode, route: TrainRoute = { name: "home" }) {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prev = env.IS_REACT_ACT_ENVIRONMENT;
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const nav: TrainNav = { route, push: vi.fn(), back: vi.fn(), replace: vi.fn(), home: vi.fn() };
  act(() => {
    root.render(createElement(
      PremiumProvider, null,
      createElement(AppStateProvider, null,
        createElement(TrainingProvider, { suspended: true },
          createElement(TrainNavContext.Provider, { value: nav }, node))),
    ));
  });
  return {
    host, nav, root,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
      env.IS_REACT_ACT_ENVIRONMENT = prev;
    },
  };
}

describe("Train exercise detail, settings and acknowledgements", () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { document.body.innerHTML = ""; localStorage.clear(); });

  it("shows previous sessions newest first, hides deleted ones, and converts lb sets with approx + logged-in note", () => {
    const newer = session("s-new", "2026-12-11", "2026-12-11T18:00:00.000Z", [
      { amount: 30, unit: "kg" }, { amount: 30, unit: "kg" }, { amount: 28, unit: "kg" },
    ]);
    const olderLb = session("s-old", "2026-12-07", "2026-12-07T18:00:00.000Z", [
      { amount: 66, unit: "lb" }, { amount: 66, unit: "lb" }, { amount: 66, unit: "lb" },
    ]);
    const deleted = session("s-del", "2026-12-14", "2026-12-14T18:00:00.000Z", [
      { amount: 99, unit: "kg" },
    ], "2026-12-14T19:00:00.000Z");
    seed({ sessions: [olderLb, deleted, newer] });

    const view = renderPage(createElement(ExerciseDetail, { exerciseId: "incline-dumbbell-press" }));
    try {
      const text = view.host.textContent ?? "";
      expect(text).toContain("Incline dumbbell press");
      expect(text).toContain("30 kg × 10, 30 × 10, 28 × 10");
      expect(text.indexOf("Dec 11")).toBeGreaterThan(-1);
      expect(text.indexOf("Dec 11")).toBeLessThan(text.indexOf("Dec 7"));
      expect(text).not.toContain("99");
      expect(text).not.toContain("Dec 14");
      expect(text).toContain("≈");
      expect(text).toContain("logged in lbs");
      expect(text).not.toMatch(/Last time/i);
      expect(text).not.toMatch(/this iPhone|this device|on this device/i);

      const media = EXERCISE_MEDIA["incline-dumbbell-press"]!;
      const strip = view.host.querySelector<HTMLElement>(".tr-ex-strip");
      expect(strip).toBeTruthy();
      expect(strip!.style.backgroundSize).toBe(`${media.frames * 100}% 100%`);
      expect(strip!.style.animation).toContain(`steps(${media.frames}, jump-none)`);
      expect(view.host.querySelector(".tr-ex-media")).toBeTruthy();
    } finally { view.unmount(); }
  });

  it("uses --tr-media for the demo surface, never a white box rule", () => {
    const css = readFileSync(process.cwd() + "/src/components/train/detail.css", "utf8");
    expect(css).toContain(".tr-ex-media");
    expect(css).toContain("background:var(--tr-media)");
    const mediaRule = css.slice(css.indexOf(".tr-ex-media"), css.indexOf(".tr-ex-strip"));
    expect(mediaRule).not.toMatch(/background:\s*(#fff|#ffffff|white)/i);
  });

  it("shows the empty previous-sessions copy when nothing is logged", () => {
    seed({ sessions: [] });
    const view = renderPage(createElement(ExerciseDetail, { exerciseId: "push-up", embedded: true }));
    try {
      expect(view.host.textContent).toContain(
        "No previous sessions yet",
      );
    } finally { view.unmount(); }
  });

  it("switching the weight unit leaves stored sessions unchanged and moves the workout in progress", () => {
    const s1 = session("s1", "2026-12-07", "2026-12-07T18:00:00.000Z", [{ amount: 66, unit: "lb" }, { amount: 28, unit: "kg" }]);
    const draft = {
      id: "draft-1", name: "Workout", unit: "kg", start: 0,
      lifts: [{
        id: "lift-1",
        slot: { id: "slot-1", exerciseId: "incline-dumbbell-press", role: "secondary", sets: 1, reps: { min: 6, max: 10 }, targetRir: 2, restSeconds: 90, progression: "double" },
        rows: [{ id: "row-1", kind: "working", weight: "30", reps: "10", rest: 90 }],
      }],
    };
    const seeded = seed({ sessions: [s1], draft: draft as unknown as Training["draft"] });

    const view = renderPage(createElement(TrainSettingsPage), { name: "settings" });
    try {
      expect(view.host.textContent).toContain("Region default:");
      const lbs = Array.from(view.host.querySelectorAll<HTMLButtonElement>("button"))
        .find(b => b.textContent?.trim() === "lbs");
      expect(lbs).toBeTruthy();
      act(() => { lbs!.click(); });

      const stored = JSON.parse(localStorage.getItem(COACH_STORAGE_KEY) ?? "{}") as Training;
      expect(stored.settings.unit).toBe("lb");
      expect(stored.settings.increments).toEqual({ ...DEFAULT_INCREMENTS.lb });
      expect(stored.sessions).toEqual(JSON.parse(JSON.stringify(seeded.sessions)));
      // The logger has no switch of its own, so the live workout follows Settings.
      expect(stored.draft!.unit).toBe("lb");
      expect(stored.draft!.lifts[0]!.rows[0]).toMatchObject({ id: "row-1", weight: "66", reps: "10" });
      expect(view.host.textContent).not.toMatch(/this iPhone|this device|on this device/i);
    } finally { view.unmount(); }
  });

  it("shows the dataset credit as linked text and no stored-on-device copy", () => {
    seed({ sessions: [] });
    const view = renderPage(createElement(AcknowledgementsPage), { name: "acknowledgements" });
    try {
      const text = view.host.textContent ?? "";
      expect(text).toContain("Open Exercises Dataset by Laurent Wu, licensed under CC BY 4.0.");
      const credit = view.host.querySelector(".tr-ack-credit")!;
      expect(credit.textContent).not.toMatch(/https?:\/\//);
      const linked = Array.from(credit.querySelectorAll("a")).map(a => [a.textContent, a.getAttribute("href")]);
      expect(linked).toEqual([
        ["Open Exercises Dataset", "https://github.com/laurentwu/open-exercises-dataset"],
        ["CC BY 4.0", "https://creativecommons.org/licenses/by/4.0/"],
      ]);
      const hrefs = Array.from(view.host.querySelectorAll("a")).map(a => a.getAttribute("href"));
      expect(hrefs).toContain("https://github.com/laurentwu/open-exercises-dataset");
      expect(hrefs).toContain("https://creativecommons.org/licenses/by/4.0/");
      for (const a of view.host.querySelectorAll("a")) {
        expect(a.getAttribute("target")).toBe("_blank");
        expect(a.getAttribute("rel")).toContain("noopener");
      }
      // No raw URLs anywhere on the page: every link is readable text.
      expect(text).not.toMatch(/https?:\/\/|github\.com|creativecommons\.org/);
      expect(text).toContain("View the dataset on GitHub");
      expect(text).toContain("Read the CC BY 4.0 license");
      expect(text).toContain("Copyright (c) 2026 Hasan Emir Yıldırım.");
      expect(text).not.toMatch(/this iPhone|this device|on this device/i);
      expect(text).not.toContain("Your lifts stay");
    } finally { view.unmount(); }
  });
});
