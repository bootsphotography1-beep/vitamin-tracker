import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { arrived, isOn, REVEAL_MS, sCurve, stepTone } from "../src/components/dither/bayer";
import { BlankWorkout } from "../src/components/dither/BlankWorkout";
import { StepFill } from "../src/components/dither/StepFill";
import { StepRows } from "../src/components/dither/StepRows";
import { TodayCard, MealStatus } from "../src/components/today/TodayCard";
import * as sync from "../src/state/SyncContext";
import * as app from "../src/state/AppStateContext";
import type { TodayCardCanvas } from "../src/components/canvas/slot";
import { evenPoints, lineHeightAt, smoothPath, StockLine } from "../src/components/trends/StockLine";

const read = (path: string) => readFileSync(path, "utf8");

/** A canvas that remembers what was put on it: happy-dom has none. */
let frames: number[] = [];
let queue: FrameRequestCallback[] = [];
let reduce = false;
let mounted: { root: Root; host: HTMLElement } | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  frames = []; queue = []; reduce = false;
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => queue.push(run));
  vi.stubGlobal("cancelAnimationFrame", () => { queue = []; });
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ matches: reduce && query.includes("reduced-motion"), media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(80);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ({
    fillRect() {}, getImageData: () => ({ data: [200, 200, 200, 255] }),
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: (image: { data: Uint8ClampedArray }) => { let on = 0; for (let i = 3; i < image.data.length; i += 4) if (image.data[i]) on++; frames.push(on); },
  })) as never);
});
afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted = { root, host };
  return host;
}
/** Runs scheduled frames at these times until none is left. */
function play(...times: number[]) { for (const now of times) { const due = queue; queue = []; due.forEach((run) => run(now)); } }
const LINE = evenPoints([80, 81, 79, 82, 84, 83]);

describe("where it is used", () => {
  const imports = (path: string) => [...read(path).matchAll(/from "[^"]*dither\/([^"]+)"/g)].map((found) => found[1]);

  it("is one style per place, with nothing left that switches", () => {
    expect(readdirSync("src/components/dither").sort()).toEqual(["BlankWorkout.tsx", "StepFill.tsx", "StepRows.tsx", "bayer.ts", "dither.css", "useCells.ts"]);
    expect(readdirSync("src/assets/dither")).toHaveLength(12);
    expect(imports("src/components/ChartsBodyCards.tsx")).toEqual(["StepFill"]);
    expect(imports("src/components/SearchScreen.tsx")).toEqual(["StepRows"]);
    expect(imports("src/components/train/Workout.tsx")).toEqual(["BlankWorkout"]);
    expect(read("src/main.tsx")).not.toMatch(/dither/i);
  });

  it("is on the weight chart alone: every other line keeps its soft fill", () => {
    const host = render(<StockLine points={LINE}/>);
    expect(host.querySelector(".sl-fill")).toBeTruthy();
    expect(host.querySelector("canvas")).toBeNull();
    for (const file of ["src/components/GlucoseCharts.tsx", "src/components/train/TrendsTraining.tsx", "src/components/canvas/Ledger.tsx", "src/components/canvas/Plain.tsx"]) expect(read(file), file).not.toMatch(/StepFill/);
    expect(read("src/components/ChartsBodyCards.tsx").match(/Fill=\{StepFill\}/g)).toHaveLength(1);
  });

  it("waits only on the phone's search, and leaves the 3D exercises alone", () => {
    expect(read("src/components/SearchScreen.tsx")).toMatch(/\{isPhone \? <StepRows\/> : null\}/);
    for (const name of readdirSync("src/components/dither")) expect(read(`src/components/dither/${name}`), name).not.toMatch(/from "[^"]*(desktop|three|exercise)/i);
  });
});

describe("the pattern", () => {
  it("turns on the share of cells a tone asks for", () => {
    for (let level = 0; level <= 16; level++) {
      let on = 0;
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) if (isOn(level / 16, x, y)) on++;
      expect(on).toBe(level);
    }
  });

  it("falls in five steps from the line and never gains on the way down", () => {
    const tones = Array.from({ length: 101 }, (_, i) => stepTone(i / 100));
    expect(new Set(tones).size).toBe(5);
    expect([...tones].sort((a, b) => b - a)).toEqual(tones);
  });

  it("arrives once, from nothing to the still, on the S-curve in 300 to 450 ms", () => {
    expect(REVEAL_MS).toBeGreaterThanOrEqual(300);
    expect(REVEAL_MS).toBeLessThanOrEqual(450);
    expect([sCurve(0), sCurve(1)]).toEqual([0, 1]);
    expect(sCurve(0.5)).toBeCloseTo(0.5, 5);
    expect(sCurve(0.2)).toBeLessThan(0.1);
    expect([arrived(0, 0), arrived(1, 1), arrived(0, 1)]).toEqual([0, 1, 1]);
  });
});

describe("the chart fill", () => {
  it("follows the same curve the line draws", () => {
    const line = [{ x: 0, y: 40 }, { x: 30, y: 10 }, { x: 55, y: 60 }, { x: 100, y: 20 }], path = smoothPath(line);
    const [a, b, c, d] = [line[0], ...[...path.matchAll(/C([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+)/g)].slice(0, 1).flatMap((m) => [{ x: +m[1]!, y: +m[2]! }, { x: +m[3]!, y: +m[4]! }, { x: +m[5]!, y: +m[6]! }])] as { x: number; y: number }[];
    for (const t of [0, 0.25, 0.5, 0.8, 1]) {
      const at = (k: "x" | "y") => (1 - t) ** 3 * a![k] + 3 * (1 - t) ** 2 * t * b![k] + 3 * (1 - t) * t * t * c![k] + t ** 3 * d![k];
      expect(lineHeightAt(line, at("x"))).toBeCloseTo(at("y"), 1);
    }
  });

  it("replaces the gradient, hides from VoiceOver, arrives once and then asks for no more frames", () => {
    const host = render(<StockLine points={LINE} label="Weight" Fill={StepFill}/>);
    expect(host.querySelector(".sl-fill")).toBeNull();
    expect(host.querySelector(".sl-line")).toBeTruthy();
    expect(host.querySelector(".dth-fill")!.getAttribute("aria-hidden")).toBe("true");
    expect(host.querySelector("[role=img]")!.getAttribute("aria-label")).toBe("Weight");
    expect(frames).toEqual([0]);
    play(0, REVEAL_MS / 2, REVEAL_MS);
    expect(frames.at(-2)).toBeGreaterThan(0);
    expect(frames.at(-1)).toBeGreaterThan(frames.at(-2)!);
    expect(queue).toHaveLength(0);
    const drawn = frames.length;
    act(() => mounted!.root.render(<StockLine points={LINE} label="Weight" picked={2} Fill={StepFill}/>));
    expect(frames).toHaveLength(drawn);
  });

  it("arrives again when the range changes", () => {
    render(<StockLine points={LINE} drawKey="3M" Fill={StepFill}/>);
    play(0, REVEAL_MS);
    act(() => mounted!.root.render(<StockLine points={LINE} drawKey="1Y" Fill={StepFill}/>));
    expect(frames.at(-1)).toBe(0);
    play(1000, 1000 + REVEAL_MS);
    expect(frames.at(-1)).toBeGreaterThan(0);
  });

  it("shows the still at once with Reduce Motion", () => {
    reduce = true;
    render(<StockLine points={LINE} Fill={StepFill}/>);
    expect(queue).toHaveLength(0);
    expect(frames.at(-1)).toBeGreaterThan(0);
  });
});

describe("the blank workout", () => {
  const at = (...rolls: number[]) => { const roll = vi.spyOn(Math, "random"); rolls.forEach((value) => roll.mockReturnValueOnce(value)); return roll; };
  const shown = () => mounted!.host.querySelector<HTMLElement>("[data-testid=workout-blank]")!.dataset.picture;
  const again = (open: boolean) => act(() => mounted!.root.render(<BlankWorkout open={open}/>));

  it.each([[0, "dumbbell"], [0.34, "kettlebell"], [0.99, "barbell"]])("a roll of %f is the %s, decoration over real text", (roll, id) => {
    at(roll);
    const host = render(<BlankWorkout open/>);
    expect(shown()).toBe(id);
    const art = [...host.querySelectorAll("img")];
    expect(art.map((img) => [img.alt, img.dataset.for])).toEqual([["", "light"], ["", "dark"]]);
    expect(host.querySelector(".dth-art")!.getAttribute("aria-hidden")).toBe("true");
    expect(host.querySelector("h2")!.textContent).toBe("No exercises yet");
  });

  it("keeps its picture through every re-render and while it closes, and rolls again when it opens", () => {
    const roll = at(0, 0.5, 0.99), host = render(<BlankWorkout open/>), art = host.querySelector(".dth-art");
    for (let i = 0; i < 20; i++) again(true);
    again(false);
    again(false);
    expect(shown()).toBe("dumbbell");
    expect(host.querySelector(".dth-art")).toBe(art);
    expect(roll).toHaveBeenCalledTimes(1);
    again(true);
    expect(shown()).toBe("kettlebell");
    again(true);
    expect(roll).toHaveBeenCalledTimes(2);
  });

  it("rolls again when the last exercise is taken out", () => {
    at(0, 0.99);
    render(<BlankWorkout open/>);
    act(() => mounted!.root.render(null));
    again(true);
    expect(shown()).toBe("barbell");
  });
});

describe("the food search's wait", () => {
  it("is hidden from VoiceOver and stops after its one arrival", () => {
    const host = render(<StepRows/>);
    expect(host.firstElementChild!.getAttribute("aria-hidden")).toBe("true");
    play(0, 200, REVEAL_MS);
    expect(frames.at(-1)).toBeGreaterThan(0);
    expect(queue).toHaveLength(0);
  });

  it("has no looping animation in the styles", () => {
    expect(read("src/components/dither/dither.css")).not.toMatch(/infinite|alternate/);
  });
});

describe("Phone Today", () => {
  const day: TodayCardCanvas = {
    date: "2027-01-01", eaten: 400, goal: 2000, micros: { covered: 2, total: 28 }, openMicros: vi.fn(),
    calories: { leftText: "1,600", eatenAmount: "400", targetAmount: "2,000", eatenText: "400 eaten",
      targetText: "2,000 target", isOver: false, fill: 0.2 },
    macros: [{ id: "protein", label: "Protein", grams: 33, targetGrams: 100,
      personalized: true, valueText: "33.3", targetText: "100 g", fill: 1 / 3 }],
  };
  it("keeps ink inside the calorie ring and macro bars, with the fill clipped at the logged fraction", () => {
    reduce = true;
    const host = render(<TodayCard {...day}/>);
    expect(host.querySelector(".td-figure")?.textContent).toContain("1,600 kcal left");
    expect(host.querySelector(".td-figure canvas, button canvas, b canvas")).toBeNull();
    expect(host.querySelectorAll("canvas")).toHaveLength(2);
    expect(host.querySelectorAll(".td-orbit canvas, .td-bar canvas")).toHaveLength(2);
    expect(queue).toHaveLength(0);
    const clip = host.querySelector<HTMLElement>(".td-bar .dth-fill")!.style.clipPath;
    expect(parseFloat(clip.split(" ")[1])).toBeCloseTo(200 / 3, 6);
  });
  it("continues from the last painted fraction and comes to rest", () => {
    const host = render(<TodayCard {...day}/>);
    const fraction = () => parseFloat(host.querySelector<HTMLCanvasElement>(".td-orbit canvas")!.style.maskImage.split("black ")[1]);
    play(0, REVEAL_MS / 2);
    expect(fraction()).toBeCloseTo(0.1);
    act(() => mounted!.root.render(<TodayCard {...day} calories={{ ...day.calories, fill: 0.6 }}/>));
    expect(fraction()).toBeCloseTo(0.1);
    play(300, 300 + REVEAL_MS);
    expect(fraction()).toBe(0.6);
    expect(queue).toHaveLength(0);
  });
  it("keeps a track-only diary free of budgets", () => {
    const host = render(<TodayCard {...day} goal={null} macros={[{ ...day.macros[0], trackOnly: true, personalized: false }]}/>);
    expect(host.textContent).toContain("400 kcal logged");
    expect(host.querySelector(".td-orbit, .td-bar")).toBeNull();
  });
  it("shows one still during initial sync and no looping skeleton", () => {
    reduce = true;
    vi.spyOn(sync, "useSyncStatus").mockReturnValue({ phase: "syncing", roundTripConfirmed: false } as sync.SyncStatusApi);
    const host = render(<MealStatus/>);
    expect(host.querySelectorAll('[role="status"] .dth-row')).toHaveLength(4);
    expect(host.querySelector(".td-empty")).toBeNull();
    expect(queue).toHaveLength(0);
  });
  it("keeps the same food illustration and add action during background sync", () => {
    const dispatch = vi.fn();
    vi.spyOn(app, "useAppState").mockReturnValue({ dispatch } as unknown as ReturnType<typeof app.useAppState>);
    const host = render(<MealStatus/>);
    const picture = host.querySelector<HTMLElement>(".td-empty")!.dataset.picture;
    expect(["apple", "pear", "cherries"]).toContain(picture);
    vi.spyOn(sync, "useSyncStatus").mockReturnValue({ phase: "syncing", roundTripConfirmed: true } as sync.SyncStatusApi);
    act(() => mounted!.root.render(<MealStatus/>));
    expect(host.querySelector<HTMLElement>(".td-empty")!.dataset.picture).toBe(picture);
    expect(host.querySelectorAll(".dth-art img")).toHaveLength(2);
    expect(host.querySelector(".dth-rows, button canvas")).toBeNull();
    host.querySelector("button")!.click();
    expect(dispatch).toHaveBeenCalledWith({ type: "openSearch" });
  });
});
