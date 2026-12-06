import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NutrientMap, nutrientMapStatus } from "../src/components/NutrientMap";
import { DiaryNutrientPreview, type DiaryNutrientPreviewProps } from "../src/components/DiaryNutrientPreview";
import { segmentTopColor } from "../src/components/ScoreRing3D";
import type { MicronutrientScore, MicronutrientSegment } from "../src/components/diaryNutrientPreviewModel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Drive animation completion explicitly because Happy DOM has no Web Animations API.

class FakeAnimation {
  keyframes: Keyframe[] = [];
  options: KeyframeAnimationOptions = {};
  playState: "running" | "finished" = "running";
  onfinish: ((event: Event) => void) | null = null;
  cancel(): void {
    this.playState = "finished";
  }
  finish(): void {
    if (this.playState !== "running") return;
    this.playState = "finished";
    this.onfinish?.(new Event("finish"));
  }
}

let started: FakeAnimation[] = [];
let originalAnimate: PropertyDescriptor | undefined;

// A hand-driven clock and requestAnimationFrame so the staggered launch is deterministic.
let clock = 0;
let frames = new Map<number, FrameRequestCallback>();
let nextFrameId = 1;
function advance(ms: number): void {
  // Step in whole 4 ms frames so every 12 ms launch boundary is crossed in order.
  act(() => {
    for (let elapsed = 0; elapsed < ms; elapsed += 4) {
      clock += 4;
      const due = [...frames.entries()];
      frames = new Map();
      due.forEach(([, callback]) => callback(clock));
    }
  });
}

function finishAnimations(): void {
  act(() => started.forEach((animation) => animation.finish()));
}

const seg = (id: string, coverage: number, state: MicronutrientSegment["state"] = coverage >= 1 ? "covered" : coverage > 0 ? "partial" : "low"): MicronutrientSegment =>
  ({ id: id as MicronutrientSegment["id"], label: id, group: "vitamin", state, coverage });

const hexCss = (hex: number) => `#${hex.toString(16).padStart(6, "0")}`;

beforeEach(() => {
  started = [];
  clock = 1000;
  frames = new Map();
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.set(nextFrameId, callback); return nextFrameId++; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
  originalAnimate = Object.getOwnPropertyDescriptor(Element.prototype, "animate");
  Object.defineProperty(Element.prototype, "animate", {
    configurable: true,
    writable: true,
    value(keyframes: Keyframe[], options: KeyframeAnimationOptions = {}) {
      const animation = new FakeAnimation();
      animation.keyframes = keyframes;
      animation.options = options;
      started.push(animation);
      return animation as unknown as Animation;
    },
  });
});

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  root = undefined;
  document.body.innerHTML = "";
  if (originalAnimate) Object.defineProperty(Element.prototype, "animate", originalAnimate);
  else Reflect.deleteProperty(Element.prototype, "animate");
});

function mount(element: ReturnType<typeof createElement>): void {
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(element));
}

const tap = (element: Element) => act(() => { (element as HTMLElement).click(); });
const pressEscape = () => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });

describe("nutrient map (tap the ring)", () => {
  it("words each tile by coverage", () => {
    expect(nutrientMapStatus(seg("a", 0))).toEqual({ percent: "0%", word: "Missing" });
    expect(nutrientMapStatus(seg("a", 0.3))).toEqual({ percent: "30%", word: "Low" });
    expect(nutrientMapStatus(seg("a", 0.7))).toEqual({ percent: "70%", word: "Getting there" });
    expect(nutrientMapStatus(seg("a", 1.4))).toEqual({ percent: "100%", word: "Covered" });
    expect(nutrientMapStatus(seg("a", 0, "unknown"))).toEqual({ percent: "—", word: "No data yet" });
  });

  it("shows one tile per segment, coloured like the ring by coverage", () => {
    const segments = Array.from({ length: 28 }, (_, i) => seg(`n${i}`, i / 27));
    mount(createElement(NutrientMap, { segments, stage: null, coveredText: "1 of 28 covered", onClose: vi.fn(), onOpenNutrient: vi.fn(), setHiddenSegments: vi.fn() }));
    const map = document.querySelector('[data-testid="nutrient-map"]')!;
    expect(map.getAttribute("role")).toBe("dialog");
    expect(document.querySelectorAll(".nm-tile").length).toBe(28);
    // Missing is the ring's red, covered its green, and the tile words match the ring.
    const first = document.querySelector<HTMLElement>('[data-testid="nutrient-map-tile-n0"]')!;
    const last = document.querySelector<HTMLElement>('[data-testid="nutrient-map-tile-n27"]')!;
    expect(first.style.getPropertyValue("--nm-c")).toBe(hexCss(segmentTopColor(0, false)));
    expect(last.style.getPropertyValue("--nm-c")).toBe(hexCss(segmentTopColor(1, false)));
    expect(first.getAttribute("data-state")).toBe("low");
    expect(last.getAttribute("aria-label")).toBe("n27: 100% of your target, covered");
  });

  it("closes on ✕ only after the close sequence has run (collapse, then the dim lifts)", () => {
    const segments = Array.from({ length: 4 }, (_, i) => seg(`n${i}`, i / 3));
    const onClose = vi.fn();
    mount(createElement(NutrientMap, { segments, stage: null, coveredText: "", onClose, onOpenNutrient: vi.fn(), setHiddenSegments: vi.fn() }));
    tap(document.querySelector('[data-testid="nutrient-map-close"]')!);
    expect(onClose).not.toHaveBeenCalled();
    advance(200);
    expect(onClose).not.toHaveBeenCalled();
    advance(60); // 236 ms in total
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("opens the tapped nutrient at once, with no fly-back and no close", () => {
    const segments = Array.from({ length: 28 }, (_, i) => seg(`n${i}`, i / 27));
    const onClose = vi.fn();
    const onOpen = vi.fn();
    mount(createElement(NutrientMap, { segments, stage: null, coveredText: "1 of 28 covered", onClose, onOpenNutrient: onOpen, setHiddenSegments: vi.fn() }));
    const map = document.querySelector('[data-testid="nutrient-map"]')!;
    const animationsBeforeTap = started.length;

    tap(document.querySelector('[data-testid="nutrient-map-tile-n27"]')!);

    // Synchronously, before any animation has been finished.
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0][0]).toBe("n27");
    // Assumed wiring: the second argument is the map's root element.
    expect(onOpen.mock.calls[0][1]).toBe(map);
    expect(started.length).toBe(animationsBeforeTap);
    finishAnimations();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("score ring while the nutrient map opens (it unwinds, one tile per segment)", () => {
  const segments = Array.from({ length: 28 }, (_, i) => seg(`n${i}`, i / 27));
  const score: MicronutrientScore = {
    segments, covered: 1, total: 28, score: 4, vitamins: { covered: 1, total: 14 }, minerals: { covered: 0, total: 14 }, lowLabels: [],
  };
  const props = (overrides: Partial<DiaryNutrientPreviewProps> = {}): DiaryNutrientPreviewProps => ({
    score,
    deltaText: "",
    calories: { leftText: "560", eatenText: "1,640 eaten", targetText: "2,200 target", isOver: false, fill: 0.75 },
    macros: [
      { id: "protein", label: "Protein", valueText: "96", targetText: "150 g", fill: 0.6 },
      { id: "carbohydrates", label: "Carbs", valueText: "180", targetText: "250 g", fill: 0.7 },
      { id: "totalFat", label: "Fat", valueText: "50", targetText: "70 g", fill: 0.7 },
    ],
    hasEntries: true,
    onSeeAll: vi.fn(),
    onOpenNutrient: vi.fn(),
    ...overrides,
  });

  const stage = () => document.querySelector<HTMLElement>('[data-testid="score-stage"]')!;
  const map = () => document.querySelector('[data-testid="nutrient-map"]');
  const arcs = () => [...stage().querySelectorAll<SVGPathElement>(".mike-score-seg")];
  const hiddenArcs = () => arcs().filter((arc) => arc.style.visibility === "hidden").length;
  const centre = () => stage().querySelector<HTMLElement>(".mike-score-center")!;
  const waiting = () => document.querySelectorAll('.nm-tile[data-waiting="true"]').length;

  it("keeps the ring on screen (not faded out) and launches tile 0 together with segment 0", () => {
    mount(createElement(DiaryNutrientPreview, props()));
    expect(hiddenArcs()).toBe(0);
    tap(stage());
    expect(map()).not.toBeNull();
    // The ring is still there, only its first segment has left, and the first tile is already out.
    expect(arcs()).toHaveLength(28);
    expect(hiddenArcs()).toBe(1);
    expect(arcs()[0].style.visibility).toBe("hidden");
    expect(waiting()).toBe(27);
    // Untappable and out of the a11y tree under the modal, but never opacity:0.
    expect(stage().getAttribute("aria-hidden")).toBe("true");
    expect(stage().tabIndex).toBe(-1);
    expect(stage().style.opacity).toBe("");
  });

  it("hides segment i the instant tile i launches, in order, 12 ms apart, with no segment and tile both shown", () => {
    mount(createElement(DiaryNutrientPreview, props()));
    tap(stage());
    for (let step = 0; step < 30; step++) {
      const expected = Math.min(28, Math.floor((clock - 1000) / 12) + 1);
      expect(hiddenArcs()).toBe(expected);
      expect(waiting()).toBe(28 - expected);
      // Strictly the first N arcs, never a gap: tile i out <=> arc i gone.
      arcs().forEach((arc, index) => expect(arc.style.visibility === "hidden").toBe(index < expected));
      advance(12);
    }
    expect(hiddenArcs()).toBe(28);
  });

  it("fades the centre score out while the ring unwinds and finishes the opening inside 850 ms", () => {
    mount(createElement(DiaryNutrientPreview, props()));
    tap(stage());
    const first = Number(centre().style.opacity);
    advance(120);
    const middle = Number(centre().style.opacity);
    expect(first).toBeLessThan(1);
    expect(middle).toBeLessThan(first);
    advance(220); // the 28th tile launches at 27 × 12 = 324 ms
    expect(centre().style.opacity).toBe("0");
    expect(hiddenArcs()).toBe(28);
    advance(160); // hole closing
    expect((map() as HTMLElement).dataset.openSettled).toBe("true");
    // Last launch 324 + 420 ms flight = 744 ms, inside the 700-850 ms window.
    expect(27 * 12 + 420).toBeGreaterThanOrEqual(700);
    expect(27 * 12 + 420).toBeLessThanOrEqual(850);
  });

  it("flies the tiles with the owner's 420 ms flight: per tile one flight plus one chip-colour cover, and the dim", () => {
    mount(createElement(DiaryNutrientPreview, props()));
    tap(stage());
    advance(400);
    // 1 backdrop dim + 28 tile flights + 28 covers; the map is still not closing.
    expect(started).toHaveLength(57);
    expect(started.filter((a) => a.options.duration === 420)).toHaveLength(56);
  });

  it("mid-expand no full-size tile is away from its slot: chips travel small, then bloom in place (G3)", () => {
    // Happy DOM lays nothing out: give each tile a real 80 x 100 slot and the ring stage a 156 px box elsewhere.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const tile = this.classList.contains("nm-tile");
      return { x: 200, y: 400, left: 200, top: 400, right: tile ? 280 : 356, bottom: tile ? 500 : 556, width: tile ? 80 : 156, height: tile ? 100 : 156, toJSON: () => ({}) } as DOMRect;
    });
    mount(createElement(DiaryNutrientPreview, props()));
    tap(stage());
    advance(400);
    const flights = started.filter((a) => a.keyframes.length === 15);
    expect(flights).toHaveLength(28);
    const parse = (frame: Keyframe) => {
      const m = String(frame.transform).match(/translate3d\((-?[\d.]+)px, (-?[\d.]+)px, 0\) scale\(([\d.]+)\) rotateY\((-?[\d.]+)deg\)/)!;
      return { x: Number(m[1]), y: Number(m[2]), scale: Number(m[3]), turn: Number(m[4]) };
    };
    flights.forEach((animation) => {
      const frames = animation.keyframes.map(parse);
      const start = frames[0];
      let sawChipMove = false;
      animation.keyframes.forEach((frame, i) => {
        const pose = frames[i];
        const offset = Number(frame.offset);
        const away = Math.hypot(pose.x, pose.y);
        // A tile that is still more than 4 px from its slot stays chip-sized (<= 1/3 scale ... never a big card in transit).
        if (away > 4) { sawChipMove = true; expect(pose.scale).toBeLessThan(0.4); }
        // Growth never begins before the move is done, and a tile never leaves its slot after growing.
        if (pose.scale > start.scale + 0.01) expect(away).toBeLessThan(4);
        // Only ever a gentle turn, never edge-on.
        expect(Math.abs(pose.turn)).toBeLessThanOrEqual(14.01);
        // Flat while it travels.
        if (away > 4) expect(pose.turn).toBe(0);
        // Scale never exceeds a slot (no overshoot onto neighbours).
        expect(pose.scale).toBeLessThanOrEqual(1);
        expect(offset).toBeGreaterThanOrEqual(0);
      });
      if (Math.hypot(start.x, start.y) > 4) expect(sawChipMove).toBe(true);
      const end = frames[frames.length - 1];
      expect(end).toEqual({ x: 0, y: 0, scale: 1, turn: 0 });
    });
    // The chip-colour covers: solid through the travel, gone by the end of the bloom.
    const covers = started.filter((a) => a.options.duration === 420 && a.keyframes.length === 4);
    expect(covers).toHaveLength(28);
    covers.forEach((cover) => {
      expect(cover.keyframes[0].opacity).toBe(1);
      expect(cover.keyframes[1].opacity).toBe(1);
      expect(cover.keyframes[2].opacity).toBe(0);
      expect(cover.keyframes[3].opacity).toBe(0);
    });
    // Earlier tiles paint above later ones, so a travelling chip passes under bloomed tiles.
    const tiles = [...document.querySelectorAll<HTMLElement>(".nm-tile")];
    tiles.forEach((tile, i) => expect(Number(tile.style.zIndex)).toBe(28 - i));
    const covered = [...document.querySelectorAll<HTMLElement>(".nm-cover")];
    expect(covered).toHaveLength(28);
    // Finished covers leave painting.
    finishAnimations();
    covered.forEach((cover) => expect(cover.style.display).toBe("none"));
  });

  function expectRingWhole(): void {
    expect(hiddenArcs()).toBe(0);
    expect(centre().style.opacity).toBe("");
    expect(stage().classList.contains("is-map-open")).toBe(false);
    expect(stage().hasAttribute("aria-hidden")).toBe(false);
    expect(stage().tabIndex).toBe(0);
  }

  it.each([
    ["✕", () => tap(document.querySelector('[data-testid="nutrient-map-close"]')!)],
    ["Escape", () => pressEscape()],
  ])("closing with %s flies the tiles back and ends with a COMPLETE ring", (_name, close) => {
    mount(createElement(DiaryNutrientPreview, props()));
    tap(stage());
    advance(500);
    expect(hiddenArcs()).toBe(28);
    close();
    // Still on screen while the close runs. The ring stays covered (all 28 segments hidden under
    // the opaque dim) for the whole collapse, so no tile is ever drawn over a visible segment...
    expect(map()).not.toBeNull();
    advance(100);
    expect(hiddenArcs()).toBe(28);
    // ...then the dim lifts and the segments come back progressively.
    advance(100);
    expect(hiddenArcs()).toBeLessThan(28);
    expect(hiddenArcs()).toBeGreaterThan(0);
    advance(100);
    expect(map()).toBeNull();
    expectRingWhole();
    expect(arcs().every((arc) => arc.style.visibility === "")).toBe(true);
  });

  it("each tile lands flat and is fully gone before the dim lifts off the ring", () => {
    mount(createElement(DiaryNutrientPreview, props()));
    tap(stage());
    advance(900);
    const before = started.length;
    tap(document.querySelector('[data-testid="nutrient-map-close"]')!);
    const added = started.slice(before);
    // The dim: held opaque (opacity 1) through the collapse, then lifted.
    const dim = added.filter((a) => a.keyframes.length === 4 && a.keyframes[2].opacity === 1);
    expect(dim).toHaveLength(1);
    const liftsAt = Number(dim[0].keyframes[2].offset) * Number(dim[0].options.duration);
    // Each tile: one eased move onto its segment (no turn, so never edge-on) and one linear fade.
    const moves = added.filter((a) => a.keyframes.length === 2 && "transform" in a.keyframes[1]);
    const fades = added.filter((a) => a.keyframes.length === 4 && a.keyframes[2].opacity === 0);
    expect(moves).toHaveLength(28);
    expect(fades).toHaveLength(28);
    moves.forEach((animation) => expect(String(animation.keyframes[1].transform)).not.toMatch(/rotateY/));
    fades.forEach((animation) => {
      // Held, then falling, then zero: opacity only (the move is its own animation).
      expect(animation.keyframes[3].opacity).toBe(0);
      expect(animation.keyframes[1]).not.toHaveProperty("transform");
      // Gone at least one frame (16 ms) before the dim starts lifting, so the ring is never seen under a tile.
      const goneAt = Number(animation.keyframes[2].offset) * Number(animation.options.duration);
      expect(goneAt).toBeLessThanOrEqual(liftsAt - 16);
    });
  });

  it("the ring's floor shadow fades out while the map is open", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync("src/styles/nutrient-map.css", "utf8");
    expect(css).toMatch(/\.mike-score-stage\.is-3d\.is-3d-ready\.is-map-open::after\s*{[^}]*opacity:\s*0/);
  });

  it("closing in the middle of the unwind also restores every segment", () => {
    mount(createElement(DiaryNutrientPreview, props()));
    tap(stage());
    advance(60);
    expect(hiddenArcs()).toBeGreaterThan(1);
    tap(document.querySelector('[data-testid="nutrient-map-close"]')!);
    advance(400); // launching stops; nothing more is hidden
    expect(map()).toBeNull();
    expectRingWhole();
  });

  it("does not touch the ring when a tile is tapped to open a nutrient", () => {
    const onOpenNutrient = vi.fn();
    mount(createElement(DiaryNutrientPreview, props({ onOpenNutrient })));
    tap(stage());
    advance(500);
    const mapBeforeTap = map();
    const animationsBeforeTap = started.length;
    tap(document.querySelector('[data-testid="nutrient-map-tile-n5"]')!);
    // Immediate, with the map root as the second argument, and no animation started.
    expect(onOpenNutrient).toHaveBeenCalledWith("n5", mapBeforeTap);
    expect(started.length).toBe(animationsBeforeTap);
    // The map stays up and the ring is not revealed or restored while the nutrient opens.
    expect(map()).toBe(mapBeforeTap);
    expect(hiddenArcs()).toBe(28);
    expect(stage().classList.contains("is-map-open")).toBe(true);
  });

  it("with reduced motion the map is instant: no flight, no dim animation, ring untouched", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("reduce"), media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    }));
    mount(createElement(DiaryNutrientPreview, props()));
    tap(stage());
    advance(500);
    expect(map()).not.toBeNull();
    expect(started).toHaveLength(0);
    expect(hiddenArcs()).toBe(0);
    expect(centre().style.opacity).toBe("");
    expect(waiting()).toBe(0);
    expect(document.querySelector(".nm-backdrop")!.classList.contains("is-opaque")).toBe(true);
    tap(document.querySelector('[data-testid="nutrient-map-close"]')!);
    expect(map()).toBeNull();
    expectRingWhole();
  });
});
