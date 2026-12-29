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

const dots = (host: HTMLElement) => Array.from(host.querySelectorAll<SVGGElement>(".tr-graph-dot"));
const readout = (host: HTMLElement) => {
  const box = host.querySelector(".tr-graph-readout")!;
  return box.textContent ?? "";
};
const click = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const metricButton = (host: HTMLElement, label: string) =>
  Array.from(host.querySelectorAll<HTMLButtonElement>("[data-testid=session-metric] button")).find(b => b.textContent === label);
const key = (el: Element, name: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })); });
const pointer = (el: Element, type: string, init: PointerEventInit) =>
  act(() => { el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, ...init })); });

/** Matches reduced motion, so the graph's values land at once. */
function reduceMotion() {
  vi.spyOn(window, "matchMedia").mockImplementation(query => ({
    matches: query.includes("reduced-motion"), media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
    dispatchEvent: () => false,
  }) as MediaQueryList);
}

function threeSessions() {
  seed({ sessions: [
    session("a", "2026-12-01", "2026-12-01T18:00:00.000Z", [{ amount: 20, unit: "kg" }]),
    session("b", "2026-12-05", "2026-12-05T18:00:00.000Z", [{ amount: 40, unit: "kg" }, { amount: 40, unit: "kg" }]),
    session("c", "2026-12-11", "2026-12-11T18:00:00.000Z", [{ amount: 30, unit: "kg" }]),
  ] });
}

const detail = () => renderPage(createElement(ExerciseDetail, { exerciseId: "incline-dumbbell-press" }));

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
  afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ""; localStorage.clear(); });

  it("graphs previous sessions oldest first, hides deleted ones, and converts lb sets with approx + logged-in note", () => {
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
      expect(view.host.textContent).toContain("Incline dumbbell press");
      // The newest session is picked on arrival; the dots run oldest to newest.
      expect(readout(view.host)).toContain("Dec 11");
      expect(readout(view.host)).toContain("30 kg × 10, 30 × 10, 28 × 10");
      expect(dots(view.host).map(d => d.getAttribute("aria-label")!.slice(0, 11))).toEqual(["Mon, Dec 7:", "Fri, Dec 11"]);
      click(dots(view.host)[0]!);
      expect(readout(view.host)).toContain("≈");
      expect(readout(view.host)).toContain("logged in lbs");
      const all = view.host.innerHTML;
      expect(all).not.toContain("99 kg");
      expect(all).not.toContain("Dec 14");
      expect(all).not.toMatch(/Last time/i);
      expect(all).not.toMatch(/this iPhone|this device|on this device/i);

      const loop = view.host.querySelector<HTMLVideoElement>(".tr-ex-media video")!;
      expect(loop.getAttribute("src")).toBe("/exercises/loops/incline-dumbbell-press-light.mp4");
      expect(view.host.querySelector(".tr-ex-media .tr-ex-still img")).toBeTruthy();
    } finally { view.unmount(); }
  });

  it("has no time bar under the demo; a tap on the loop pauses and plays it", () => {
    seed({ sessions: [] });
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    const view = detail();
    try {
      expect(view.host.querySelector("[role=slider], .tr-ex-scrub, .tr-ex-controls, .tr-ex-time")).toBeNull();
      const media = view.host.querySelector<HTMLButtonElement>("button.tr-ex-media")!;
      const loop = media.querySelector("video")!;
      expect([loop.muted, loop.loop, loop.hasAttribute("playsinline"), loop.controls]).toEqual([true, true, true, false]);
      expect(play).toHaveBeenCalled();
      expect(media.getAttribute("aria-label")).toBe("Pause demo");
      pause.mockClear();
      click(media);
      expect(pause).toHaveBeenCalled();
      expect(media.getAttribute("aria-label")).toBe("Play demo");
      play.mockClear();
      click(media);
      expect(play).toHaveBeenCalled();
      expect(media.getAttribute("aria-label")).toBe("Pause demo");
    } finally { view.unmount(); }
  });

  it("shows the still until the loop moves", () => {
    seed({ sessions: [] });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const view = detail();
    try {
      const media = view.host.querySelector<HTMLElement>(".tr-ex-media")!;
      expect(media.dataset.moving).toBe("false");
      act(() => { media.querySelector("video")!.dispatchEvent(new Event("playing")); });
      expect(media.dataset.moving).toBe("true");
      act(() => { media.querySelector("video")!.dispatchEvent(new Event("error")); });
      expect(view.host.querySelector("video")).toBeNull();
      expect(view.host.querySelector(".tr-ex-still img")).toBeTruthy();
    } finally { view.unmount(); }
  });

  it("offers a tap when the phone refuses to play by itself (Low Power Mode)", async () => {
    seed({ sessions: [] });
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockRejectedValue(new DOMException("no", "NotAllowedError"));
    const view = detail();
    try {
      await act(async () => {});
      const media = view.host.querySelector<HTMLButtonElement>("button.tr-ex-media")!;
      expect(media.getAttribute("aria-label")).toBe("Play demo");
      play.mockResolvedValue(undefined);
      click(media);
      await act(async () => {});
      expect(media.getAttribute("aria-label")).toBe("Pause demo");
    } finally { view.unmount(); }
  });

  it("changes the loop with the theme, and plays only while it can be seen", () => {
    seed({ sessions: [] });
    let report: (entries: { isIntersecting: boolean }[]) => void = () => {};
    vi.stubGlobal("IntersectionObserver", class { constructor(cb: typeof report) { report = cb; } observe() {} disconnect() {} });
    document.documentElement.dataset.theme = "dark";
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    const view = detail();
    try {
      expect(view.host.querySelector("video")!.getAttribute("src")).toBe("/exercises/loops/incline-dumbbell-press-dark.mp4");
      pause.mockClear();
      act(() => report([{ isIntersecting: false }]));
      expect(pause).toHaveBeenCalled();
      expect(view.host.querySelector("button.tr-ex-media")!.getAttribute("aria-label")).toBe("Pause demo");
    } finally { view.unmount(); delete document.documentElement.dataset.theme; vi.unstubAllGlobals(); }
  });

  it("rests the demo under Reduce Motion until it is tapped", () => {
    reduceMotion();
    seed({ sessions: [] });
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const view = detail();
    try {
      const media = view.host.querySelector<HTMLElement>("button.tr-ex-media")!;
      expect(play).not.toHaveBeenCalled();
      expect(media.dataset.playing).toBe("false");
      click(media);
      expect(play).toHaveBeenCalled();
      expect(media.dataset.playing).toBe("true");
    } finally { view.unmount(); }
  });

  it("draws one dot per session and a metric switch moves them and the value", () => {
    reduceMotion();
    threeSessions();
    const view = detail();
    try {
      expect(dots(view.host)).toHaveLength(3);
      expect(view.host.querySelector(".tr-graph-line")).toBeTruthy();
      const heights = () => dots(view.host).map(d => Number(d.querySelector(".tr-graph-point")!.getAttribute("cy")));
      const value = () => view.host.querySelector(".tr-graph-value")!.textContent;
      expect(value()).toBe("300 kg");
      const volume = heights();
      expect(volume[1]).toBeLessThan(volume[0]!);
      for (const [label, expected] of [["Top weight", "30 kg"], ["Est. 1RM", "40 kg"], ["Sets", "1 set"], ["Reps", "10 reps"]]) {
        click(metricButton(view.host, label!)!);
        expect(metricButton(view.host, label!)!.getAttribute("aria-pressed")).toBe("true");
        expect(value()).toBe(expected);
      }
      expect(heights()).not.toEqual(volume);
    } finally { view.unmount(); }
  });

  it("reads out the picked session from a tap, a drag or the arrow keys", () => {
    reduceMotion();
    threeSessions();
    const view = detail();
    try {
      const svg = view.host.querySelector(".tr-graph-plot svg")!;
      const x = (i: number) => Number(dots(view.host)[i]!.querySelector(".tr-graph-point")!.getAttribute("cx"));
      expect(view.host.querySelector(".tr-graph-readout")!.getAttribute("aria-live")).toBe("polite");

      pointer(svg, "pointerdown", { pointerType: "touch", clientX: x(0) + 3, clientY: 50 });
      pointer(svg, "pointerup", { pointerType: "touch", clientX: x(0) + 3, clientY: 50 });
      expect(readout(view.host)).toContain("Dec 1");
      expect(readout(view.host)).toContain("20 kg × 10");
      expect(Number(view.host.querySelector(".tr-graph-halo")!.getAttribute("cx"))).toBeCloseTo(x(0));

      // A vertical swipe is a scroll: it leaves the pick alone.
      pointer(svg, "pointerdown", { pointerType: "touch", clientX: x(2), clientY: 50 });
      pointer(svg, "pointermove", { pointerType: "touch", clientX: x(2), clientY: 90 });
      pointer(svg, "pointercancel", { pointerType: "touch" });
      expect(readout(view.host)).toContain("20 kg × 10");

      pointer(svg, "pointerdown", { pointerType: "touch", clientX: x(0), clientY: 50 });
      pointer(svg, "pointermove", { pointerType: "touch", clientX: x(1), clientY: 52 });
      expect(readout(view.host)).toContain("40 kg × 10, 40 × 10");
      pointer(svg, "pointerup", { pointerType: "touch", clientX: x(1), clientY: 52 });

      expect(dots(view.host).map(d => d.getAttribute("tabindex"))).toEqual(["-1", "0", "-1"]);
      key(dots(view.host)[1]!, "ArrowRight");
      expect(readout(view.host)).toContain("Dec 11");
      expect(document.activeElement).toBe(dots(view.host)[2]);
      key(dots(view.host)[2]!, "Home");
      expect(readout(view.host)).toContain("Dec 1");
    } finally { view.unmount(); }
  });

  it("centres a single session with no line", () => {
    seed({ sessions: [session("a", "2026-12-01", "2026-12-01T18:00:00.000Z", [{ amount: 20, unit: "kg" }])] });
    const view = detail();
    try {
      expect(dots(view.host)).toHaveLength(1);
      expect(view.host.querySelector(".tr-graph-line")).toBeNull();
      // Default width 320: the plot runs 44..308.
      expect(dots(view.host)[0]!.querySelector(".tr-graph-point")!.getAttribute("cx")).toBe("176");
    } finally { view.unmount(); }
  });

  it("offers only sets and reps for bodyweight work, and caps a long history", () => {
    const sessions = Array.from({ length: 20 }, (_, i) => {
      const day = "2026-11-" + String(i + 1).padStart(2, "0");
      const s = session("p" + i, day, day + "T18:00:00.000Z", [{ amount: 1, unit: "kg" }]);
      s.exercises[0]!.exerciseId = "push-up";
      s.exercises[0]!.sets[0]!.load = null;
      return s;
    });
    seed({ sessions });
    const view = renderPage(createElement(ExerciseDetail, { exerciseId: "push-up" }));
    try {
      const labels = Array.from(view.host.querySelectorAll("[data-testid=session-metric] button")).map(b => b.textContent);
      expect(labels).toEqual(["Sets", "Reps"]);
      expect(dots(view.host)).toHaveLength(16);
      expect(view.host.textContent).toContain("Last 16 sessions");
    } finally { view.unmount(); }
  });

  it("uses --tr-media for the demo surface, never a white box rule", () => {
    const css = readFileSync(process.cwd() + "/src/components/train/detail.css", "utf8");
    expect(css).toContain(".tr-ex-media");
    expect(css).toContain("background:var(--tr-media)");
    const mediaRule = css.slice(css.indexOf(".tr-ex-media"), css.indexOf(".tr-ex-paused {"));
    expect(mediaRule).not.toMatch(/background:\s*(#fff|#ffffff|white)/i);
  });

  it("shows the empty previous-sessions copy when nothing is logged", () => {
    seed({ sessions: [] });
    const view = renderPage(createElement(ExerciseDetail, { exerciseId: "push-up", embedded: true }));
    try {
      expect(view.host.textContent).toContain(
        "No previous sessions yet",
      );
      expect(view.host.querySelector(".tr-graph")).toBeNull();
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
