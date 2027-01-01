import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { arrived, bayer, edgeTone, EDGE, fadeTone, REVEAL_MS, sCurve, stepTone } from "../src/components/dither/bayer";
import { EmptyA, EmptyB, EmptyC } from "../src/components/dither/Empty";
import { FillA, FillB, FillC } from "../src/components/dither/Fill";
import { LoaderA, LoaderB, LoaderC } from "../src/components/dither/Loader";
import { showDitherPreview, type DitherVariant } from "../src/components/dither/slot";
import { evenPoints, lineHeightAt, smoothPath, StockLine } from "../src/components/trends/StockLine";

const read = (path: string) => readFileSync(path, "utf8");
const VARIANTS = ["a", "b", "c"] as const;
const PARTS = { a: { Fill: FillA, Loader: LoaderA, Empty: EmptyA }, b: { Fill: FillB, Loader: LoaderB, Empty: EmptyB }, c: { Fill: FillC, Loader: LoaderC, Empty: EmptyC } };
const use = (id: DitherVariant | null) => act(() => showDitherPreview(id && { id, ...PARTS[id] }));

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
  showDitherPreview(null);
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

describe("release builds", () => {
  it("draw the shipped gradient and no canvas while nothing is registered", () => {
    const host = render(<StockLine points={LINE}/>);
    expect(host.querySelector(".sl-fill")).toBeTruthy();
    expect(host.querySelector("canvas")).toBeNull();
  });

  it("import the directions only behind the development and preview-build check", () => {
    const main = read("src/main.tsx");
    expect(main.match(/ditherPreview/g)).toHaveLength(1);
    expect(main).toMatch(/if \(import\.meta\.env\.MODE === "dither-preview" \|\|\s*\(import\.meta\.env\.DEV && [^\n]+\) \{\s*\(await import\("\.\/lib\/ditherPreview"\)\)/);
    for (const file of ["src/components/trends/StockLine.tsx", "src/components/SearchScreen.tsx", "src/components/train/Workout.tsx"]) {
      expect([...read(file).matchAll(/from "[^"]*dither\/([^"]+)"/g)].map((found) => found[1]), file).toEqual(["slot"]);
    }
  });

  it("leave desktop and the 3D exercise files alone", () => {
    for (const name of readdirSync("src/components/dither")) expect([...read(`src/components/dither/${name}`).matchAll(/from "([^"]+)"/g)].map((found) => found[1]).join(), name).not.toMatch(/desktop|three|exercise/i);
    expect(read("src/components/SearchScreen.tsx")).toMatch(/isPhone && Waiting \?/);
  });
});

describe("the pattern", () => {
  it.each([2, 4, 8] as const)("gives a %i x %i matrix every threshold once, so a tone turns on that share of cells", (size) => {
    const m = bayer(size), cells = size * size;
    expect(new Set(m).size).toBe(cells);
    expect([...m].filter((t) => 0.5 > t)).toHaveLength(cells / 2);
  });

  it("is densest at the line and never gains on the way down", () => {
    for (const tone of [fadeTone, stepTone, edgeTone]) {
      let last = 1;
      for (let i = 0; i <= 100; i++) { const now = tone(i / 100, i * 1.5); expect(now).toBeLessThanOrEqual(last); last = now; }
    }
    expect(fadeTone(1, 150)).toBe(0);
    expect(edgeTone(0.3, EDGE)).toBe(0);
    expect(new Set(Array.from({ length: 101 }, (_, i) => stepTone(i / 100, 0))).size).toBe(5);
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

  it.each(VARIANTS)("%s: replaces the gradient, hides from VoiceOver, arrives once and then asks for no more frames", (id) => {
    use(id);
    const host = render(<StockLine points={LINE} label="Weight"/>);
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
    act(() => mounted!.root.render(<StockLine points={LINE} label="Weight" picked={2}/>));
    expect(frames).toHaveLength(drawn);
  });

  it.each(VARIANTS)("%s: shows the still at once with Reduce Motion", (id) => {
    reduce = true;
    use(id);
    render(<StockLine points={LINE}/>);
    expect(queue).toHaveLength(0);
    expect(frames.at(-1)).toBeGreaterThan(0);
  });
});

describe("the blank workout and the wait", () => {
  it.each(VARIANTS)("%s: the picture is decoration over real text", (id) => {
    const { Empty } = PARTS[id], host = render(<Empty/>);
    expect([...host.querySelectorAll("img")].map((img) => img.alt)).toEqual(["", ""]);
    expect(host.querySelector(".dth-art")!.getAttribute("aria-hidden")).toBe("true");
    expect(host.querySelector("h2")!.textContent).toBe("No exercises yet");
  });

  it.each(VARIANTS)("%s: the loader stops after its one arrival", (id) => {
    const { Loader } = PARTS[id], host = render(<Loader/>);
    expect(host.firstElementChild!.getAttribute("aria-hidden")).toBe("true");
    play(0, 200, REVEAL_MS);
    expect(frames.at(-1)).toBeGreaterThan(0);
    expect(queue).toHaveLength(0);
  });

  it("has no looping animation in its styles", () => {
    expect(read("src/styles/dither-preview.css")).not.toMatch(/infinite|alternate/);
  });
});
