import { readFileSync } from "node:fs";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiaryNutrientPreview, segmentTargetPoint } from "../src/components/DiaryNutrientPreview";
import {
  applySegmentCoverage,
  buildCaloriesLeft,
  buildMacroColumns,
  buildMicronutrientScore,
  MICRONUTRIENT_RING_SEGMENTS,
  SCORE_NUTRIENT_IDS,
  selectDiaryTargets,
  type MicronutrientScore,
} from "../src/components/diaryNutrientPreviewModel";
import {
  cubicBezier,
  landingEase,
  mixHex,
  probeWebGL,
  projectRingPoint,
  ringCameraDistance,
  SCORE_RING_BEVEL,
  SCORE_RING_DAMPING,
  SCORE_RING_DRAG_MAX_DEG,
  SCORE_RING_FOV_DEG,
  SCORE_RING_GAP_DEG,
  SCORE_RING_INNER_RADIUS,
  SCORE_RING_MAX_DEPTH,
  SCORE_RING_MIN_DEPTH,
  SCORE_RING_OUTER_RADIUS,
  SCORE_RING_PULSE_MS,
  SCORE_RING_STIFFNESS,
  SCORE_RING_TILT_DEG,
  segmentBloom,
  segmentDepth,
  segmentEmissive,
  segmentSideColor,
  segmentTopColor,
  setScoreRing3DEnabled,
  groupAccent,
  ringTargetPoint,
  flatSegmentTargetPoint,
} from "../src/components/ScoreRing3D";
import { NUTRIENT_MAP, type NutrientId } from "../src/data/nutrients";
import type { NutrientTotal } from "../src/lib/nutrition";

/* A recording stand-in for three: the real library needs a GPU, so these tests
 * pin the ring's behaviour (what it builds, when it renders, how it falls back)
 * rather than its pixels. */
const three = vi.hoisted(() => {
  const state = {
    renderers: [] as any[],
    groups: [] as any[],
    meshes: [] as any[],
    sprites: [] as any[],
    geometries: [] as any[],
    renderCalls: 0,
    failRenderer: false,
    /** Fail this many renderer constructions, then start working. */
    failRendererTimes: 0,
    rendererParams: [] as any[],
    onRender: null as null | (() => void),
  };

  class Vec {
    x = 0; y = 0; z = 0;
    set(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; return this; }
  }
  class Obj {
    position = new Vec();
    rotation = new Vec();
    scale = new Vec().set(1, 1, 1);
    visible = true;
    renderOrder = 0;
    children: Obj[] = [];
    add(...objects: Obj[]) { this.children.push(...objects); return this; }
    remove() { return this; }
  }
  class Color {
    constructor(public hex = 0) {}
    setHex(hex: number) { this.hex = hex; return this; }
    getHex() { return this.hex; }
    copy(color: Color) { this.hex = color.hex; return this; }
    clone() { return new Color(this.hex); }
  }
  class Material {
    color: Color;
    emissive: Color;
    opacity: number;
    emissiveIntensity: number;
    blending = 1;
    disposed = false;
    constructor(params: any = {}) {
      this.color = new Color(typeof params.color === "number" ? params.color : 0xffffff);
      this.emissive = new Color(typeof params.emissive === "number" ? params.emissive : 0);
      this.opacity = params.opacity ?? 1;
      this.emissiveIntensity = params.emissiveIntensity ?? 1;
      if (params.blending != null) this.blending = params.blending;
    }
    dispose() { this.disposed = true; }
  }
  class Group extends Obj { constructor() { super(); state.groups.push(this); } }
  class Scene extends Obj {}
  class Mesh extends Obj {
    constructor(public geometry: any, public material: any) { super(); state.meshes.push(this); }
  }
  class Sprite extends Obj {
    constructor(public material: any) { super(); state.sprites.push(this); }
  }
  class Shape {
    moveTo() { return this; }
    lineTo() { return this; }
    absarc() { return this; }
    closePath() { return this; }
  }
  class ExtrudeGeometry {
    disposed = false;
    translated = 0;
    constructor(public shape: any, public options: any) { state.geometries.push(this); }
    translate(_x: number, _y: number, z: number) { this.translated = z; return this; }
    dispose() { this.disposed = true; }
  }
  class CanvasTexture {
    disposed = false;
    dispose() { this.disposed = true; }
  }
  class PerspectiveCamera extends Obj {
    aspect = 1;
    constructor(public fov: number) { super(); }
    updateProjectionMatrix() {}
    lookAt() {}
  }
  class Light extends Obj { constructor(public color: number, public intensity: number) { super(); } }
  class WebGLRenderer {
    domElement: HTMLCanvasElement;
    disposed = false;
    contextLost = false;
    pixelRatio = 1;
    constructor(params: { canvas: HTMLCanvasElement }) {
      state.rendererParams.push(params);
      if (state.failRendererTimes > 0) {
        state.failRendererTimes -= 1;
        throw new Error("Error creating WebGL context.");
      }
      if (state.failRenderer) throw new Error("Error creating WebGL context.");
      this.domElement = params.canvas;
      state.renderers.push(this);
    }
    setPixelRatio(value: number) { this.pixelRatio = value; }
    setSize() {}
    setClearColor() {}
    render() { state.renderCalls += 1; state.onRender?.(); }
    dispose() { this.disposed = true; }
    forceContextLoss() { this.contextLost = true; }
  }

  return {
    state,
    module: {
      NormalBlending: 1,
      AdditiveBlending: 2,
      Scene, Group, Mesh, Sprite, Shape, ExtrudeGeometry, CanvasTexture, PerspectiveCamera,
      MeshStandardMaterial: Material,
      SpriteMaterial: Material,
      AmbientLight: Light,
      DirectionalLight: Light,
      WebGLRenderer,
    },
  };
});
vi.mock("three", () => three.module);

const RAD = Math.PI / 180;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let cleanup: (() => void) | undefined;
let originalMatchMedia: typeof window.matchMedia;

function mount(node: ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  const rerender = (next: ReactNode) => act(() => root.render(next));
  cleanup = () => { act(() => root.unmount()); host.remove(); };
  return { host, rerender, unmount: () => { act(() => root.unmount()); host.remove(); cleanup = undefined; } };
}

/** Let timers, rAF frames, the lazy three import and React updates run. */
async function advance(ms: number) {
  await act(async () => { await sleep(ms); });
}

/** A WebGL context that is good enough to pass the capability probe. */
function stubWebGL(available: boolean) {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((type: string) => {
    if (type === "2d") {
      return {
        createRadialGradient: () => ({ addColorStop: () => undefined }),
        fillRect: () => undefined,
        fillStyle: "",
      };
    }
    return available ? { createShader: () => ({}), getExtension: () => null } : null;
  }) as never);
}

function stubReduceMotion(reduced: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: reduced && query.includes("prefers-reduced-motion"),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

function totalsFor(values: Partial<Record<NutrientId, number>>): Record<NutrientId, NutrientTotal> {
  const out = {} as Record<NutrientId, NutrientTotal>;
  for (const id of Object.keys(NUTRIENT_MAP) as NutrientId[]) {
    out[id] = { id, label: NUTRIENT_MAP[id].label, unit: NUTRIENT_MAP[id].unit, sum: values[id] ?? null, complete: true };
  }
  return out;
}

/** The handoff's example day: 62 of 100, 17 of 28 nutrients covered. */
function exampleScore(covered = 17, score: number | null = 62): MicronutrientScore {
  const segments = SCORE_NUTRIENT_IDS.map((id, index) => ({
    id,
    label: NUTRIENT_MAP[id].label,
    group: "mineral" as const,
    state: index < covered ? ("covered" as const) : ("low" as const),
    coverage: index < covered ? 1 : 0.2,
  }));
  return {
    segments,
    covered,
    total: segments.length,
    score,
    vitamins: { covered: 9, total: 14 },
    minerals: { covered: 8, total: 12 },
    electrolytes: { covered: 0, total: 2 },
    lowLabels: [],
  };
}

function hero(
  score: MicronutrientScore,
  extra: Partial<Parameters<typeof DiaryNutrientPreview>[0]> = {},
) {
  const totals = totalsFor({ energy: 654, protein: 40, carbohydrates: 80, totalFat: 20 });
  const targets = selectDiaryTargets({});
  return (
    <DiaryNutrientPreview
      score={score}
      deltaText="—"
      calories={buildCaloriesLeft(totals, targets.energy, true)}
      macros={buildMacroColumns(totals, targets, true)}
      hasEntries
      onSeeAll={() => undefined}
      {...extra}
    />
  );
}

const stageOf = (host: HTMLElement) => host.querySelector(".mike-score-stage") as HTMLElement;
const canvasOf = () => document.querySelector("canvas.score-ring-3d-canvas") as HTMLCanvasElement | null;

function pointer(target: EventTarget, type: string, x: number, y: number) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as Event & Record<string, number>;
  event.clientX = x;
  event.clientY = y;
  event.pointerId = 1;
  act(() => { target.dispatchEvent(event); });
}

beforeEach(() => {
  // Today draws the flat v7 ring by default; these tests are about the WebGL ring, so turn it on.
  setScoreRing3DEnabled(true);
  // The ring logs why it is flat; keep the run quiet unless a test inspects it.
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  originalMatchMedia = window.matchMedia;
  three.state.renderers.length = 0;
  three.state.groups.length = 0;
  three.state.meshes.length = 0;
  three.state.sprites.length = 0;
  three.state.geometries.length = 0;
  three.state.renderCalls = 0;
  three.state.failRenderer = false;
  three.state.failRendererTimes = 0;
  three.state.rendererParams.length = 0;
  three.state.onRender = null;
});

afterEach(() => {
  setScoreRing3DEnabled(false);
  cleanup?.();
  cleanup = undefined;
  window.matchMedia = originalMatchMedia;
  document.documentElement.removeAttribute("data-theme");
  Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("3D score ring · spec constants", () => {
  it("pins the geometry, camera and motion numbers from the design handoff", () => {
    expect(SCORE_RING_OUTER_RADIUS).toBe(124);
    expect(SCORE_RING_INNER_RADIUS).toBe(96);
    expect(SCORE_RING_GAP_DEG).toBe(3.2);
    expect(SCORE_RING_BEVEL).toBe(1.5);
    expect(SCORE_RING_MIN_DEPTH).toBe(8);
    expect(SCORE_RING_MAX_DEPTH).toBe(14);
    expect(SCORE_RING_TILT_DEG).toBe(24);
    expect(SCORE_RING_FOV_DEG).toBe(30);
    expect(SCORE_RING_DRAG_MAX_DEG).toBe(18);
    expect(SCORE_RING_STIFFNESS).toBe(220);
    expect(SCORE_RING_DAMPING).toBe(22);
    expect(SCORE_RING_PULSE_MS).toBe(260);
  });

  it("has one segment per scored micronutrient, in the model's order (28, no sodium or fiber)", () => {
    expect(MICRONUTRIENT_RING_SEGMENTS).toBe(28);
    expect(SCORE_NUTRIENT_IDS).toHaveLength(28);
    expect(new Set(SCORE_NUTRIENT_IDS).size).toBe(28);
    expect(SCORE_NUTRIENT_IDS).not.toContain("sodium");
    expect(SCORE_NUTRIENT_IDS).not.toContain("fiber");
  });

  it("extrudes 8 pt when empty and 14 pt at full coverage, clamping out-of-range input", () => {
    expect(segmentDepth(0)).toBe(8);
    expect(segmentDepth(0.5)).toBe(11);
    expect(segmentDepth(1)).toBe(14);
    expect(segmentDepth(-3)).toBe(8);
    expect(segmentDepth(7)).toBe(14);
  });

  it("colours each segment by coverage: grey track when missing, its group colour when covered (Mike v7)", () => {
    // Vitamins orange #FF8A3D in both themes (gold is for outlines only), minerals blue; the track is --v7-radio. No clay, no peach.
    expect(segmentTopColor(0, true)).toBe(0x3a3a3a);
    expect(segmentTopColor(1, true)).toBe(0xff8a3d);
    expect(segmentTopColor(1, true, "mineral")).toBe(0x4da3ff);
    expect(segmentTopColor(0, false)).toBe(0xdadada);
    expect(segmentTopColor(1, false)).toBe(0xff8a3d);
    expect(segmentTopColor(1, false, "mineral")).toBe(0x1e7fe8);
    expect(groupAccent(false)).toBe(0xff8a3d);
    expect(groupAccent(true, "mineral")).toBe(0x4da3ff);
    expect(mixHex(0x000000, 0xffffff, 0.5)).toBe(0x808080);
    // In between is a straight mix of the track and the group colour.
    expect(segmentTopColor(0.5, true)).toBe(mixHex(0x3a3a3a, 0xff8a3d, 0.5));
    expect(segmentTopColor(0.25, false, "mineral")).toBe(mixHex(0xdadada, 0x1e7fe8, 0.25));
    // No warm bone or clay anywhere: the old Bone Mono values are gone.
    for (const dark of [true, false]) {
      for (const coverage of [0, 0.25, 0.5, 0.75, 1]) {
        expect([0xa4572c, 0xe8a87c, 0xc8a187, 0x80614b, 0xe6ded2, 0x2a2622]).not.toContain(segmentTopColor(coverage, dark));
      }
    }
  });

  it("flies a landing particle to the flat ring's segment when 3D is off, and to the 3D face when it is on", () => {
    const rect = { left: 10, top: 20, width: 88, height: 88, right: 98, bottom: 108, x: 10, y: 20, toJSON() { return {}; } } as DOMRect;
    // The gauge starts at bottom left and runs clockwise: segment 0 (a vitamin) sits low on the left.
    const flat = flatSegmentTargetPoint(rect, 0, 28);
    expect(flat.x).toBeLessThan(rect.left + 44);
    expect(flat.y).toBeGreaterThan(rect.top + 44);
    setScoreRing3DEnabled(false);
    expect(ringTargetPoint(rect, 3, 28, 1)).toEqual(flatSegmentTargetPoint(rect, 3, 28));
    setScoreRing3DEnabled(true);
    expect(ringTargetPoint(rect, 3, 28, 1)).toEqual(segmentTargetPoint(rect, 3, 28, 1));
  });

  it("puts the side walls at 55% of the face brightness", () => {
    const top = segmentTopColor(1, true);
    const side = segmentSideColor(1, true);
    for (const shift of [16, 8, 0]) {
      expect((side >> shift) & 0xff).toBe(Math.round(((top >> shift) & 0xff) * 0.55));
    }
  });

  it("gives emissive 0.25 and a bloom only at 100% coverage", () => {
    expect(segmentEmissive(1)).toBe(0.25);
    expect(segmentEmissive(0.99)).toBe(0);
    expect(segmentEmissive(0)).toBe(0);
    expect(segmentBloom(1)).toBe(1);
    expect(segmentBloom(0.99)).toBe(0);
  });

  it("eases a landing hit with cubic-bezier(.2,.8,.2,1)", () => {
    expect(landingEase(0)).toBe(0);
    expect(landingEase(1)).toBe(1);
    // x(t=.5) = .275 and y(t=.5) = .8 on this curve: fast start, long settle.
    expect(landingEase(0.275)).toBeCloseTo(0.8, 3);
    expect(landingEase(0.5)).toBeGreaterThan(0.9);
    let previous = 0;
    for (let x = 0.05; x <= 1; x += 0.05) {
      const y = landingEase(x);
      expect(y).toBeGreaterThanOrEqual(previous);
      previous = y;
    }
    const linear = cubicBezier(0, 0, 1, 1);
    expect(linear(0.3)).toBeCloseTo(0.3, 4);
  });
});

describe("3D score ring · buildMicronutrientScore coverage", () => {
  it("is 0 for every segment on an empty day, and never reports it as low", () => {
    const score = buildMicronutrientScore(totalsFor({}), {}, false);
    expect(score.segments).toHaveLength(28);
    expect(score.score).toBeNull();
    for (const segment of score.segments) {
      expect(segment.coverage).toBe(0);
      expect(segment.state).toBe("unknown");
    }
  });

  it("keeps unmeasured nutrients at 0, partial ones fractional and covered ones at 1", () => {
    const score = buildMicronutrientScore(
      totalsFor({ vitaminC: 900, iron: 9, calcium: 0 }),
      {},
      true,
    );
    const byId = Object.fromEntries(score.segments.map((s) => [s.id, s]));
    expect(byId.vitaminC.coverage).toBe(1);
    expect(byId.vitaminC.state).toBe("covered");
    expect(byId.iron.coverage).toBeGreaterThan(0);
    expect(byId.iron.coverage).toBeLessThan(1);
    expect(byId.calcium.coverage).toBe(0); // measured zero
    // Nothing reported zinc: it is unmeasured, so it never looks covered.
    expect(byId.zinc.coverage).toBe(0);
    expect(byId.zinc.state).toBe("unknown");
    expect(score.covered).toBe(1);
  });

  it("applies an external coverage and keeps the flat ring's state in step", () => {
    const base = buildMicronutrientScore(totalsFor({}), {}, false).segments[0];
    expect(applySegmentCoverage(base, 1)).toMatchObject({ coverage: 1, state: "covered" });
    expect(applySegmentCoverage(base, 0.6)).toMatchObject({ coverage: 0.6, state: "partial" });
    expect(applySegmentCoverage(base, 0.2)).toMatchObject({ coverage: 0.2, state: "low" });
    expect(applySegmentCoverage(base, 5).coverage).toBe(1);
    expect(applySegmentCoverage(base, Number.NaN)).toBe(base);
    // Back to zero: an unmeasured nutrient does not turn into a "low" one.
    expect(applySegmentCoverage({ ...base, coverage: 1, state: "covered" }, 0).state).toBe("unknown");
  });
});

describe("3D score ring · segmentTargetPoint", () => {
  const rect = { left: 0, top: 0, width: 264, height: 264, right: 264, bottom: 264, x: 0, y: 0 } as DOMRect;
  const cx = 132;
  const cy = 132;

  it("maps the ring's centre to the stage centre and honours the stage's position", () => {
    expect(projectRingPoint(rect, 0, 0, 0)).toEqual({ x: cx, y: cy });
    const moved = { ...rect, left: 100, top: 50 } as DOMRect;
    const point = segmentTargetPoint(moved, 3);
    const base = segmentTargetPoint(rect, 3);
    expect(point.x - base.x).toBeCloseTo(100, 6);
    expect(point.y - base.y).toBeCloseTo(50, 6);
  });

  it("scales points on the ring's plane by the 30° perspective", () => {
    // At z = 0 on the horizontal axis nothing is tilted: scale = height / (2 × (R + margin)).
    const distance = ringCameraDistance(1);
    const scale = 264 / (2 * Math.tan(15 * RAD) * distance);
    expect(projectRingPoint(rect, 100, 0, 0).x).toBeCloseTo(cx + 100 * scale, 6);
    expect(scale).toBeCloseTo(264 / (2 * (SCORE_RING_OUTER_RADIUS + 24)), 6);
  });

  it("puts segment 0 just right of 12 o'clock and the last segment just left, above centre", () => {
    const first = segmentTargetPoint(rect, 0);
    const last = segmentTargetPoint(rect, 27);
    expect(first.y).toBeLessThan(cy);
    expect(last.y).toBeLessThan(cy);
    expect(first.x).toBeGreaterThan(cx);
    expect(last.x).toBeLessThan(cx);
    // 12 o'clock is the boundary between them: they mirror each other.
    expect(first.x - cx).toBeCloseTo(cx - last.x, 6);
    expect(first.y).toBeCloseTo(last.y, 6);
  });

  it("progresses clockwise: right at 3 o'clock, bottom at 6, left at 9", () => {
    const point = (index: number) => segmentTargetPoint(rect, index);
    expect(point(7).x).toBeGreaterThan(point(0).x);
    expect(point(6).x).toBeGreaterThan(cx + 60);
    expect(Math.abs(point(6).y - cy)).toBeLessThan(40);
    expect(point(13).y).toBeGreaterThan(cy + 60);
    expect(point(14).y).toBeGreaterThan(cy + 60);
    expect(point(13).x).toBeGreaterThan(point(14).x);
    expect(point(20).x).toBeLessThan(cx - 60);
    expect(point(21).x).toBeLessThan(cx - 60);
    // Strictly clockwise on screen: x rises through the first quarter, falls through the second.
    for (let i = 0; i < 6; i += 1) expect(point(i + 1).x).toBeGreaterThan(point(i).x);
    for (let i = 7; i < 13; i += 1) expect(point(i + 1).x).toBeLessThan(point(i).x);
    // The right half descends, the left half climbs back up.
    for (let i = 0; i < 13; i += 1) expect(point(i + 1).y).toBeGreaterThan(point(i).y);
    for (let i = 14; i < 27; i += 1) expect(point(i + 1).y).toBeLessThan(point(i).y);
  });

  it("foreshortens the vertical axis by the 24° tilt", () => {
    // The ring's top and bottom, versus its left and right, at the mid-segment radius.
    const r = (SCORE_RING_OUTER_RADIUS + SCORE_RING_INNER_RADIUS) / 2;
    const z = segmentDepth(1);
    const top = projectRingPoint(rect, 0, r, z);
    const bottom = projectRingPoint(rect, 0, -r, z);
    const left = projectRingPoint(rect, -r, 0, z);
    const right = projectRingPoint(rect, r, 0, z);
    const vertical = bottom.y - top.y;
    const horizontal = right.x - left.x;
    expect(vertical).toBeLessThan(horizontal);
    expect(vertical / horizontal).toBeGreaterThan(0.86);
    expect(vertical / horizontal).toBeLessThan(0.95);
    expect(vertical / horizontal).toBeCloseTo(Math.cos(SCORE_RING_TILT_DEG * RAD), 1);
    // Tilted back: the far (top) edge is smaller than the near (bottom) edge.
    expect(cy - top.y).toBeLessThan(bottom.y - cy);
  });

  it("lands on the risen top face: a taller segment's target sits higher on screen", () => {
    const empty = segmentTargetPoint(rect, 0, 28, 0);
    const full = segmentTargetPoint(rect, 0, 28, 1);
    expect(full.y).toBeLessThan(empty.y);
    expect(segmentTargetPoint(rect, 0)).toEqual(full);
  });

  it("is re-exported by DiaryNutrientPreview and defaults to 28 segments", () => {
    expect(segmentTargetPoint(rect, 5)).toEqual(segmentTargetPoint(rect, 5, MICRONUTRIENT_RING_SEGMENTS));
  });
});

describe("3D score ring · centre text and VoiceOver", () => {
  it("reads 'Micronutrient score 62 of 100, 17 of 28 nutrients covered' and shows 62 / of 100 as DOM text", () => {
    stubWebGL(false);
    const { host } = mount(hero(exampleScore(17, 62)));
    const stage = stageOf(host);
    // Tappable: it opens the full-screen nutrient map.
    expect(stage.getAttribute("role")).toBe("button");
    expect(stage.getAttribute("aria-label")).toBe("Micronutrient score 62 of 100, 17 of 28 nutrients covered");
    expect(host.querySelector('[data-testid="score-number"]')?.textContent).toBe("62");
    expect(host.querySelector(".mike-score-of")?.textContent).toBe("of 100");
    // The centre sits in the DOM overlay, never inside the WebGL canvas.
    expect(stage.querySelector(".mike-score-center")?.contains(host.querySelector('[data-testid="score-number"]'))).toBe(true);
  });

  it("has an accessible label for an empty day and shows the em dash", () => {
    stubWebGL(false);
    const { host } = mount(hero(buildMicronutrientScore(totalsFor({}), {}, false), { hasEntries: false }));
    expect(stageOf(host).getAttribute("aria-label")).toBe("Micronutrient score — of 100. Log food to see your score.");
    expect(host.querySelector('[data-testid="score-number"]')?.textContent).toBe("—");
  });

  it("lets Ticket 5 drive the score and coverage, and the label follows", () => {
    stubWebGL(false);
    const { host, rerender } = mount(hero(exampleScore(17, 62), { displayScoreOverride: 41 }));
    expect(host.querySelector('[data-testid="score-number"]')?.textContent).toBe("41");
    expect(stageOf(host).getAttribute("aria-label")).toBe("Micronutrient score 41 of 100, 17 of 28 nutrients covered");

    const lowest = SCORE_NUTRIENT_IDS[20];
    rerender(hero(exampleScore(17, 62), {
      displayScoreOverride: 43.6,
      segmentCoverageOverrides: { [lowest]: 1 },
    }));
    expect(host.querySelector('[data-testid="score-number"]')?.textContent).toBe("44");
    expect(stageOf(host).getAttribute("aria-label")).toBe("Micronutrient score 44 of 100, 18 of 28 nutrients covered");
    // Ticket 5 drives coverage: the gauge arc fills from it.
    const fills = [...host.querySelectorAll("g[data-fill]")].map((g) => Number(g.getAttribute("data-fill")));
    expect(fills).toHaveLength(1);
    expect(fills[0]).toBeGreaterThan(0);
  });

  it("styles the centre as Bold 58/64 tabular and Medium 15/20 ink-3, with no rules or borders", () => {
    const css = readFileSync("src/styles/score-ring-3d.css", "utf8");
    expect(css).not.toContain("--mike-rule");
    expect(css).not.toMatch(/border/i);
    expect(css).not.toMatch(/outline/i);
    expect(css).not.toMatch(/\b1px\b/);
    const number = /\.mike-score-stage \.mike-score-number\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(number).toMatch(/font-size:\s*58px/);
    expect(number).toMatch(/line-height:\s*64px/);
    expect(number).toMatch(/font-weight:\s*700/);
    expect(number).toMatch(/tabular-nums/);
    const of = /\.mike-score-stage \.mike-score-of\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(of).toMatch(/font-size:\s*15px/);
    expect(of).toMatch(/line-height:\s*20px/);
    expect(of).toMatch(/font-weight:\s*500/);
    expect(of).toMatch(/color:\s*var\(--mike-ink-3\)/);
    expect(css).toContain(".mike-score-stage.is-3d::after"); // the contact shadow ellipse
  });
});

describe("3D score ring · fallbacks to the flat SVG ring", () => {
  it("Reduce Motion renders the flat ring and never loads three or a canvas", async () => {
    stubWebGL(true);
    stubReduceMotion(true);
    const { host } = mount(hero(exampleScore()));
    await advance(40);
    // The fixture marks every segment a mineral, so the flat gauge draws its one mineral arc.
    expect(host.querySelectorAll(".mike-gauge-fill")).toHaveLength(1);
    expect(host.querySelector('[data-testid="score-ring-3d"]')).toBeNull();
    expect(canvasOf()).toBeNull();
    expect(three.state.renderers).toHaveLength(0);
    expect(stageOf(host).classList.contains("is-3d")).toBe(false);
    expect(stageOf(host).dataset.ring).toBe("flat");
  });

  it("no WebGL renders the flat ring and never loads three or a canvas", async () => {
    stubWebGL(false);
    stubReduceMotion(false);
    const { host } = mount(hero(exampleScore()));
    await advance(40);
    // The fixture marks every segment a mineral, so the flat gauge draws its one mineral arc.
    expect(host.querySelectorAll(".mike-gauge-fill")).toHaveLength(1);
    expect(host.querySelector('[data-testid="score-ring-3d"]')).toBeNull();
    expect(canvasOf()).toBeNull();
    expect(three.state.renderers).toHaveLength(0);
    expect(stageOf(host).classList.contains("is-3d")).toBe(false);
  });

  it("falls back to the flat ring when the renderer cannot start", async () => {
    stubWebGL(true);
    stubReduceMotion(false);
    three.state.failRenderer = true;
    const { host } = mount(hero(exampleScore()));
    await advance(60);
    expect(host.querySelector('[data-testid="score-ring-3d"]')).toBeNull();
    expect(canvasOf()).toBeNull();
    // The fixture marks every segment a mineral, so the flat gauge draws its one mineral arc.
    expect(host.querySelectorAll(".mike-gauge-fill")).toHaveLength(1);
    expect(stageOf(host).classList.contains("is-3d")).toBe(false);
  });

  it("a webglcontextlost event swaps the canvas for the flat ring and releases the renderer", async () => {
    stubWebGL(true);
    stubReduceMotion(false);
    const { host } = mount(hero(exampleScore()));
    await advance(80);

    // 3D is live: canvas up, stage sized for it, the flat ring still in the DOM underneath.
    const canvas = canvasOf();
    expect(canvas).not.toBeNull();
    expect(three.state.renderers).toHaveLength(1);
    expect(stageOf(host).classList.contains("is-3d")).toBe(true);
    expect(stageOf(host).classList.contains("is-3d-ready")).toBe(true);
    expect(stageOf(host).dataset.ring).toBe("3d");
    // The fixture marks every segment a mineral, so the flat gauge draws its one mineral arc.
    expect(host.querySelectorAll(".mike-gauge-fill")).toHaveLength(1);

    const lost = new Event("webglcontextlost", { cancelable: true });
    act(() => { canvas!.dispatchEvent(lost); });
    await advance(40);

    expect(lost.defaultPrevented).toBe(true); // lets the browser know we handle it
    expect(host.querySelector('[data-testid="score-ring-3d"]')).toBeNull();
    expect(canvasOf()).toBeNull();
    expect(stageOf(host).classList.contains("is-3d")).toBe(false);
    expect(stageOf(host).classList.contains("is-3d-ready")).toBe(false);
    expect(stageOf(host).dataset.ring).toBe("flat");
    // The fixture marks every segment a mineral, so the flat gauge draws its one mineral arc.
    expect(host.querySelectorAll(".mike-gauge-fill")).toHaveLength(1);
    expect(three.state.renderers[0].disposed).toBe(true);
    // The centre text and label survive the swap.
    expect(host.querySelector('[data-testid="score-number"]')?.textContent).toBe("62");
    expect(stageOf(host).getAttribute("aria-label")).toBe("Micronutrient score 62 of 100, 17 of 28 nutrients covered");
  });

  it("switches to the flat ring when Reduce Motion is turned on while the 3D ring is live", async () => {
    stubWebGL(true);
    const flag = { reduced: false };
    let notify: (() => void) | undefined;
    window.matchMedia = ((query: string) => ({
      get matches() { return flag.reduced && query.includes("prefers-reduced-motion"); },
      media: query,
      onchange: null,
      addEventListener: (_: string, fn: () => void) => {
        if (query.includes("prefers-reduced-motion")) notify = fn;
      },
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    const { host } = mount(hero(exampleScore()));
    await advance(80);
    expect(canvasOf()).not.toBeNull();

    flag.reduced = true;
    await act(async () => { notify?.(); await sleep(20); });
    expect(canvasOf()).toBeNull();
    // The fixture marks every segment a mineral, so the flat gauge draws its one mineral arc.
    expect(host.querySelectorAll(".mike-gauge-fill")).toHaveLength(1);
    expect(stageOf(host).classList.contains("is-3d")).toBe(false);
    expect(three.state.renderers[0].disposed).toBe(true);
  });
});

describe("3D score ring · why the flat ring is showing", () => {
  const reasonOf = (host: HTMLElement) => stageOf(host).getAttribute("data-ring-reason");
  const ringWarnings = (warn: { mock: { calls: unknown[][] } }) =>
    warn.mock.calls.filter((call) => call[0] === "[score-ring] fallback:");

  it("says `loading` until the first 3D frame, then drops the attribute", async () => {
    stubWebGL(true);
    stubReduceMotion(false);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { host } = mount(hero(exampleScore()));
    expect(stageOf(host).dataset.ring).toBe("flat");
    expect(reasonOf(host)).toBe("loading");
    await advance(80);
    expect(stageOf(host).dataset.ring).toBe("3d");
    expect(reasonOf(host)).toBeNull();
    // Loading is not a fallback: nothing is logged for a ring that works.
    expect(ringWarnings(warn)).toHaveLength(0);
  });

  it("says `reduced-motion` and logs it once", async () => {
    stubWebGL(true);
    stubReduceMotion(true);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { host } = mount(hero(exampleScore()));
    await advance(40);
    expect(stageOf(host).dataset.ring).toBe("flat");
    expect(reasonOf(host)).toBe("reduced-motion");
    expect(ringWarnings(warn)).toEqual([["[score-ring] fallback:", "reduced-motion", undefined]]);
  });

  it("says `no-webgl` and logs why the probe said no", async () => {
    stubWebGL(false);
    stubReduceMotion(false);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { host } = mount(hero(exampleScore()));
    await advance(40);
    expect(reasonOf(host)).toBe("no-webgl");
    expect(ringWarnings(warn)).toEqual([["[score-ring] fallback:", "no-webgl", "getContext returned null"]]);
  });

  it("says `unavailable` with the renderer's error message when three cannot start", async () => {
    stubWebGL(true);
    stubReduceMotion(false);
    three.state.failRenderer = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { host } = mount(hero(exampleScore()));
    await advance(60);
    expect(stageOf(host).dataset.ring).toBe("flat");
    expect(reasonOf(host)).toBe("unavailable");
    expect(ringWarnings(warn)).toEqual([["[score-ring] fallback:", "unavailable", "Error creating WebGL context."]]);
  });

  it("says `context-lost` when the GPU context is taken away", async () => {
    stubWebGL(true);
    stubReduceMotion(false);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { host } = mount(hero(exampleScore()));
    await advance(80);
    expect(reasonOf(host)).toBeNull();
    act(() => { canvasOf()!.dispatchEvent(new Event("webglcontextlost", { cancelable: true })); });
    await advance(40);
    expect(reasonOf(host)).toBe("context-lost");
    expect(ringWarnings(warn)).toEqual([["[score-ring] fallback:", "context-lost", "webglcontextlost"]]);
  });

  it("keeps the first reason when a second failure follows", async () => {
    stubWebGL(true);
    stubReduceMotion(false);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { host } = mount(hero(exampleScore()));
    await advance(80);
    act(() => { canvasOf()!.dispatchEvent(new Event("webglcontextlost", { cancelable: true })); });
    await advance(40);
    expect(reasonOf(host)).toBe("context-lost");
    expect(host.querySelector('[data-testid="score-ring-3d"]')).toBeNull();
  });

  it("reports the probe's detail without breaking `supportsWebGL`", () => {
    stubWebGL(false);
    expect(probeWebGL()).toEqual({ ok: false, detail: "getContext returned null" });
    stubWebGL(true);
    expect(probeWebGL()).toEqual({ ok: true });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => {
      throw new Error("blocked by policy");
    }) as never);
    expect(probeWebGL()).toEqual({ ok: false, detail: "blocked by policy" });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ({})) as never);
    expect(probeWebGL()).toEqual({ ok: false, detail: "context cannot create shaders" });
  });
});

describe("3D score ring · context creation retry", () => {
  it("retries once on a fresh canvas with basic attributes, then renders in 3D", async () => {
    stubWebGL(true);
    stubReduceMotion(false);
    three.state.failRendererTimes = 1;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { host } = mount(hero(exampleScore()));
    await advance(80);

    expect(three.state.rendererParams).toHaveLength(2);
    expect(three.state.rendererParams[0]).toMatchObject({ antialias: true, alpha: true, powerPreference: "high-performance" });
    expect(three.state.rendererParams[1].alpha).toBe(true);
    expect(three.state.rendererParams[1].antialias).toBeUndefined();
    expect(three.state.rendererParams[1].powerPreference).toBeUndefined();
    // The first attempt used its own canvas and left nothing behind.
    expect(three.state.rendererParams[0].canvas).not.toBe(three.state.rendererParams[1].canvas);
    expect(document.querySelectorAll("canvas.score-ring-3d-canvas")).toHaveLength(1);
    expect(stageOf(host).dataset.ring).toBe("3d");
    expect(stageOf(host).getAttribute("data-ring-reason")).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      "[score-ring] full WebGL context failed, running with basic attributes:",
      "Error creating WebGL context.",
    );
    expect(warn.mock.calls.some((call) => call[0] === "[score-ring] fallback:")).toBe(false);
  });

  it("does not retry when the first attempt works", async () => {
    stubWebGL(true);
    stubReduceMotion(false);
    const { host } = mount(hero(exampleScore()));
    await advance(80);
    expect(three.state.rendererParams).toHaveLength(1);
    expect(stageOf(host).dataset.ring).toBe("3d");
  });

  it("falls back to the flat ring when both attempts fail, with no canvas left behind", async () => {
    stubWebGL(true);
    stubReduceMotion(false);
    three.state.failRenderer = true;
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { host } = mount(hero(exampleScore()));
    await advance(80);
    expect(three.state.rendererParams).toHaveLength(2);
    expect(canvasOf()).toBeNull();
    expect(stageOf(host).getAttribute("data-ring-reason")).toBe("unavailable");
    // The fixture marks every segment a mineral, so the flat gauge draws its one mineral arc.
    expect(host.querySelectorAll(".mike-gauge-fill")).toHaveLength(1);
  });
});

describe("3D score ring · the live ring", () => {
  async function mount3D(extra: Partial<Parameters<typeof DiaryNutrientPreview>[0]> = {}, score = exampleScore(2, 10)) {
    stubWebGL(true);
    stubReduceMotion(false);
    document.documentElement.setAttribute("data-theme", "dark");
    const view = mount(hero(score, extra));
    await advance(80);
    return view;
  }

  it("builds 28 segments from one shared geometry, with per-segment materials and halos", async () => {
    const { host } = await mount3D();
    expect(canvasOf()?.getAttribute("aria-hidden")).toBe("true");
    expect(host.querySelector('[data-testid="score-ring-3d"]')?.getAttribute("aria-hidden")).toBe("true");
    expect(three.state.meshes).toHaveLength(28);
    expect(three.state.geometries).toHaveLength(1);
    expect(new Set(three.state.meshes.map((m) => m.geometry)).size).toBe(1);
    expect(three.state.meshes.every((m) => Array.isArray(m.material) && m.material.length === 2)).toBe(true);
    expect(new Set(three.state.meshes.map((m) => m.material[0])).size).toBe(28);
    expect(three.state.sprites).toHaveLength(28);

    const options = three.state.geometries[0].options;
    expect(options.bevelEnabled).toBe(true);
    expect(options.bevelSize).toBe(1.5);
    // The wall stays on the 124 / 96 pt outline; only the lid is rounded in.
    expect(options.bevelOffset).toBe(-1.5);
    expect(three.state.geometries[0].translated).toBeGreaterThan(0);
  });

  it("lays the segments clockwise from 12 o'clock and tilts the ring back 24°", async () => {
    await mount3D();
    const step = (Math.PI * 2) / 28;
    three.state.meshes.forEach((mesh, index) => {
      expect(mesh.rotation.z).toBeCloseTo(-index * step, 9);
    });
    // Idle: tilted back 24° about X, no spin about Y.
    const group = three.state.groups[0];
    expect(group.rotation.x).toBeCloseTo(-24 * RAD, 9);
    expect(group.rotation.y).toBe(0);
  });

  it("colours and raises each segment from its coverage (covered = tall + bright)", async () => {
    await mount3D();
    const covered = three.state.meshes[0];
    const empty = three.state.meshes[27];
    expect(covered.scale.z / empty.scale.z).toBeCloseTo(segmentDepth(1) / segmentDepth(0.2), 6);
    expect(covered.material[0].color.hex).toBe(segmentTopColor(1, true, "mineral"));
    expect(empty.material[0].color.hex).toBe(segmentTopColor(0.2, true, "mineral"));
    expect(covered.material[1].color.hex).toBe(segmentSideColor(1, true, "mineral"));
    expect(covered.material[0].emissiveIntensity).toBe(0.25);
    expect(empty.material[0].emissiveIntensity).toBe(0);
    expect(three.state.sprites[0].visible).toBe(true); // bloom on a full segment
    expect(three.state.sprites[27].visible).toBe(false);
  });

  it("uses the light palette (amber vitamins, blue minerals) under the light theme", async () => {
    stubWebGL(true);
    stubReduceMotion(false);
    document.documentElement.setAttribute("data-theme", "light");
    mount(hero(exampleScore(2, 10)));
    await advance(80);
    expect(three.state.meshes[0].material[0].color.hex).toBe(segmentTopColor(1, false, "mineral"));
    expect(three.state.meshes[27].material[0].color.hex).toBe(segmentTopColor(0.2, false, "mineral"));
  });

  it("renders on demand: a frame to start, then nothing while idle", async () => {
    await mount3D();
    expect(three.state.renderCalls).toBeGreaterThan(0);
    const settled = three.state.renderCalls;
    await advance(160);
    expect(three.state.renderCalls).toBe(settled);
  });

  it("caps the pixel ratio at 2", async () => {
    vi.stubGlobal("devicePixelRatio", 3);
    await mount3D();
    expect(three.state.renderers[0].pixelRatio).toBe(2);
  });

  it("drags up to ±18°, then springs back to the 24° tilt", async () => {
    await mount3D();
    const canvas = canvasOf()!;
    pointer(canvas, "pointerdown", 100, 100);
    pointer(window, "pointermove", 100 + 5000, 100 - 5000); // far beyond the limit
    await advance(60);
    const group = three.state.groups[0];
    expect(group.rotation.y).toBeCloseTo(SCORE_RING_DRAG_MAX_DEG * RAD, 6);
    expect(group.rotation.x).toBeCloseTo((-24 - 18) * RAD, 6);
    expect(canvas.classList.contains("is-dragging")).toBe(true);

    pointer(window, "pointerup", 0, 0);
    expect(canvas.classList.contains("is-dragging")).toBe(false);
    await advance(1500);
    expect(group.rotation.y).toBeCloseTo(0, 6);
    expect(group.rotation.x).toBeCloseTo(-24 * RAD, 6);
    // Back at rest: the frame loop has stopped again.
    const idle = three.state.renderCalls;
    await advance(120);
    expect(three.state.renderCalls).toBe(idle);
  });

  it("plays a landing hit when a segment's pulse timestamp changes: rises, glows 1 → 1.25 → 1, settles", async () => {
    const id = SCORE_NUTRIENT_IDS[20];
    const base = exampleScore(2, 10);
    const view = await mount3D({ segmentPulseTimestamps: { [id]: 1 } }, base);
    const mesh = three.state.meshes[20];
    const halo = three.state.sprites[20];
    const before = mesh.scale.z;
    const restingSize = halo.scale.x;
    expect(halo.visible).toBe(false);

    const sizes: number[] = [];
    three.state.onRender = () => sizes.push(halo.scale.x);
    vi.useFakeTimers({ toFake: ["performance", "requestAnimationFrame", "cancelAnimationFrame"] });
    try {
      view.rerender(hero(base, {
        segmentCoverageOverrides: { [id]: 1 },
        segmentPulseTimestamps: { [id]: 2 },
      }));
      act(() => vi.advanceTimersByTime(520));

      expect(mesh.scale.z / before).toBeCloseTo(segmentDepth(1) / segmentDepth(0.2), 6);
      expect(mesh.material[0].color.hex).toBe(segmentTopColor(1, true, "mineral"));
      expect(mesh.material[0].emissiveIntensity).toBe(0.25);
      expect(halo.visible).toBe(true);
      expect(halo.scale.x).toBe(restingSize);
      expect(Math.max(...sizes)).toBeGreaterThan(restingSize * 1.15);
      expect(Math.max(...sizes)).toBeLessThanOrEqual(restingSize * 1.25 + 1e-6);
      expect(three.state.meshes[21].scale.z).toBeCloseTo(before, 9);

      const idle = three.state.renderCalls;
      act(() => vi.advanceTimersByTime(120));
      expect(three.state.renderCalls).toBe(idle);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not replay a hit for an unchanged timestamp, and does not pulse on first mount", async () => {
    const id = SCORE_NUTRIENT_IDS[3];
    const base = exampleScore(2, 10);
    const view = await mount3D({ segmentPulseTimestamps: { [id]: 7 } }, base);
    const settled = three.state.renderCalls;
    view.rerender(hero(base, { segmentPulseTimestamps: { [id]: 7 } }));
    await advance(120);
    expect(three.state.renderCalls).toBe(settled);
  });

  it("tweens a coverage change that has no timestamp over the same 260 ms, without a glow", async () => {
    const id = SCORE_NUTRIENT_IDS[20];
    const base = exampleScore(2, 10);
    const view = await mount3D({}, base);
    const mesh = three.state.meshes[20];
    const halo = three.state.sprites[20];
    const restingSize = halo.scale.x;
    // The test DOM can deliver more frames than the engine allows as function arguments.
    let maxSize = -Infinity;
    three.state.onRender = () => { maxSize = Math.max(maxSize, halo.scale.x); };
    view.rerender(hero(base, { segmentCoverageOverrides: { [id]: 1 } }));
    await advance(520);
    expect(mesh.material[0].color.hex).toBe(segmentTopColor(1, true, "mineral"));
    expect(mesh.scale.z).toBeGreaterThan(three.state.meshes[21].scale.z);
    expect(maxSize).toBe(restingSize);
  });

  it("pauses while the document is hidden and resumes when it is visible again", async () => {
    const id = SCORE_NUTRIENT_IDS[20];
    const base = exampleScore(2, 10);
    const view = await mount3D({}, base);
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    const frozen = three.state.renderCalls;
    view.rerender(hero(base, { segmentCoverageOverrides: { [id]: 1 }, segmentPulseTimestamps: { [id]: 5 } }));
    await advance(160);
    expect(three.state.renderCalls).toBe(frozen);

    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await advance(420);
    expect(three.state.renderCalls).toBeGreaterThan(frozen);
    expect(three.state.meshes[20].material[0].color.hex).toBe(segmentTopColor(1, true, "mineral"));
  });

  it("disposes everything on unmount", async () => {
    const view = await mount3D();
    const renderer = three.state.renderers[0];
    const materials = three.state.meshes.flatMap((m) => m.material);
    view.unmount();
    expect(renderer.disposed).toBe(true);
    expect(renderer.contextLost).toBe(true);
    expect(three.state.geometries[0].disposed).toBe(true);
    expect(materials.every((m) => m.disposed)).toBe(true);
    expect(canvasOf()).toBeNull();
    // No frames after the ring is gone, and a late drag event is ignored.
    const frames = three.state.renderCalls;
    pointer(window, "pointermove", 10, 10);
    await advance(80);
    expect(three.state.renderCalls).toBe(frames);
  });

  it("exposes the stage element for Ticket 5 through stageRef", async () => {
    stubWebGL(false);
    let node: HTMLDivElement | null = null;
    const { host } = mount(hero(exampleScore(), { stageRef: (el) => { node = el; } }));
    expect(node).toBe(stageOf(host));
    expect((node as HTMLDivElement | null)?.classList.contains("mike-score-stage")).toBe(true);
  });
});
