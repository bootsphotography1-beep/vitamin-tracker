import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiaryNutrientPreview } from "../src/components/DiaryNutrientPreview";
import {
  buildCaloriesLeft,
  buildMacroColumns,
  type MicronutrientScore,
  SCORE_NUTRIENT_IDS,
  selectDiaryTargets,
} from "../src/components/diaryNutrientPreviewModel";
import { ringFollowsInput, SCORE_RING_TILT_DEG, setScoreRing3DEnabled } from "../src/components/ScoreRing3D";
import { NUTRIENT_MAP, type NutrientId } from "../src/data/nutrients";
import type { NutrientTotal } from "../src/lib/nutrition";

/* A recording stand-in for three (the real library needs a GPU). It only has to
 * build the ring and count frames; the tests read the group's pose and the
 * listeners the ring adds to the page. */
const three = vi.hoisted(() => {
  const state = { groups: [] as any[], renderCalls: 0 };
  const vec = () => ({ x: 0, y: 0, z: 0, set(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; return this; } });
  class Obj {
    position = vec();
    rotation = vec();
    scale = vec();
    visible = true;
    renderOrder = 0;
    children: Obj[] = [];
    add(...items: Obj[]) { this.children.push(...items); return this; }
  }
  class Color {
    hex = 0;
    setHex(hex: number) { this.hex = hex; return this; }
  }
  class Material {
    color = new Color();
    emissive = new Color();
    opacity = 1;
    emissiveIntensity = 0;
    blending = 1;
    constructor(params: any = {}) {
      if (typeof params.color === "number") this.color.hex = params.color;
      if (typeof params.emissive === "number") this.emissive.hex = params.emissive;
      this.opacity = params.opacity ?? 1;
    }
    dispose() {}
  }
  class Group extends Obj { constructor() { super(); state.groups.push(this); } }
  class Mesh extends Obj { constructor(public geometry: unknown, public material: unknown) { super(); } }
  class Sprite extends Obj { constructor(public material: unknown) { super(); } }
  class Shape { moveTo() { return this; } lineTo() { return this; } absarc() { return this; } closePath() { return this; } }
  class ExtrudeGeometry {
    constructor(public shape: unknown, public options: unknown) {}
    translate() { return this; }
    dispose() {}
  }
  class CanvasTexture { dispose() {} }
  class PerspectiveCamera extends Obj {
    aspect = 1;
    constructor(public fov: number) { super(); }
    updateProjectionMatrix() {}
    lookAt() {}
  }
  class Scene extends Obj {}
  class Light extends Obj { constructor(..._args: unknown[]) { super(); } }
  class WebGLRenderer {
    constructor(_options: unknown) {}
    setPixelRatio() {}
    setSize() {}
    setClearColor() {}
    render() { state.renderCalls += 1; }
    dispose() {}
    forceContextLoss() {}
  }
  return {
    state,
    module: {
      NormalBlending: 1,
      AdditiveBlending: 2,
      Scene,
      Group,
      Mesh,
      Sprite,
      Shape,
      ExtrudeGeometry,
      CanvasTexture,
      PerspectiveCamera,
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
const originalMatchMedia = window.matchMedia;
let cleanup: (() => void) | undefined;

function mount(node: ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  cleanup = () => { act(() => root.unmount()); host.remove(); };
  return host;
}

async function advance(ms: number) {
  await act(async () => { await sleep(ms); });
}

function stubWebGL() {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((type: string) => {
    if (type === "2d") {
      return { createRadialGradient: () => ({ addColorStop: () => undefined }), fillRect: () => undefined, fillStyle: "" };
    }
    return { createShader: () => ({}), getExtension: () => null };
  }) as never);
}

function stubReduceMotionOff() {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

/** Pretend to be the Capacitor shell (iOS or Android) for the next mount. */
function stubNativeShell(platform: "ios" | "android" = "ios") {
  vi.stubGlobal("Capacitor", {
    isNativePlatform: () => true,
    getPlatform: () => platform,
  });
}

/** Record every listener the ring adds to the window, the page root and the canvas.
 *  The spies sit on those objects themselves: jsdom's window does not route
 *  addEventListener through EventTarget.prototype, so a prototype spy sees nothing. */
function recordListeners() {
  const added: Array<{ target: EventTarget; type: string }> = [];
  const watch = (target: EventTarget) => {
    const original = target.addEventListener;
    vi.spyOn(target, "addEventListener").mockImplementation(((type: string, listener: unknown, options?: unknown) => {
      added.push({ target, type });
      return original.call(target, type, listener as EventListener, options as boolean);
    }) as never);
  };
  watch(window);
  watch(document.documentElement);
  const canvasProto = HTMLCanvasElement.prototype;
  const originalCanvas = canvasProto.addEventListener;
  vi.spyOn(canvasProto, "addEventListener").mockImplementation(function (this: HTMLCanvasElement, type: string, listener: unknown, options?: unknown) {
    added.push({ target: this, type });
    return originalCanvas.call(this, type, listener as EventListener, options as boolean);
  } as never);
  return added;
}

/** The ring's input listeners: window pointer/scroll, the page's mouseleave and the canvas press. */
function ringInputListeners(added: Array<{ target: EventTarget; type: string }>) {
  const windowTypes = ["pointerdown", "pointermove", "pointerup", "pointercancel", "scroll"];
  return added.filter(({ target, type }) =>
    (target === window && windowTypes.includes(type))
    || (target === document.documentElement && type === "mouseleave")
    || (target instanceof HTMLCanvasElement && type === "pointerdown"),
  );
}

function pointer(target: EventTarget, type: string, x: number, y: number) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as Event & Record<string, number>;
  event.clientX = x;
  event.clientY = y;
  event.pointerId = 1;
  act(() => { target.dispatchEvent(event); });
}

function totalsFor(values: Partial<Record<NutrientId, number>>): Record<NutrientId, NutrientTotal> {
  const out = {} as Record<NutrientId, NutrientTotal>;
  for (const id of Object.keys(NUTRIENT_MAP) as NutrientId[]) {
    out[id] = { id, label: NUTRIENT_MAP[id].label, unit: NUTRIENT_MAP[id].unit, sum: values[id] ?? null, complete: true };
  }
  return out;
}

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

function hero() {
  const totals = totalsFor({ energy: 654, protein: 40, carbohydrates: 80, totalFat: 20 });
  const targets = selectDiaryTargets({});
  return (
    <DiaryNutrientPreview
      score={exampleScore()}
      deltaText="—"
      calories={buildCaloriesLeft(totals, targets.energy, true)}
      macros={buildMacroColumns(totals, targets, true)}
      hasEntries
      onSeeAll={() => undefined}
    />
  );
}

const stageOf = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-testid="score-stage"]')!;
const mapOf = () => document.querySelector('[data-testid="nutrient-map"]');

beforeEach(() => {
  // Today draws the flat v7 ring by default; these tests are about the WebGL ring, so turn it on.
  setScoreRing3DEnabled(true);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.documentElement.setAttribute("data-theme", "dark");
  three.state.groups.length = 0;
  three.state.renderCalls = 0;
  stubWebGL();
  stubReduceMotionOff();
});

afterEach(async () => {
  setScoreRing3DEnabled(false);
  if (cleanup) await act(async () => { cleanup?.(); });
  cleanup = undefined;
  window.matchMedia = originalMatchMedia;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("score ring · which shell it runs in", () => {
  it("follows input on the web, and in the native shell only when it is the web view", () => {
    expect(ringFollowsInput()).toBe(true);

    vi.stubGlobal("Capacitor", { isNativePlatform: () => false, getPlatform: () => "web" });
    expect(ringFollowsInput()).toBe(true);

    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, getPlatform: () => "web" });
    expect(ringFollowsInput()).toBe(false);

    vi.stubGlobal("Capacitor", { getPlatform: () => "ios" });
    expect(ringFollowsInput()).toBe(false);

    vi.stubGlobal("Capacitor", { getPlatform: () => "android" });
    expect(ringFollowsInput()).toBe(false);
  });
});

describe("score ring · native shell keeps the ring still", () => {
  it("adds no gaze, scroll, drag or mouseleave listeners on the native shell", async () => {
    stubNativeShell("ios");
    const added = recordListeners();
    const host = mount(hero());
    await advance(80);
    expect(stageOf(host).dataset.ring).toBe("3d"); // the 3D ring is really running
    expect(ringInputListeners(added)).toEqual([]);
  });

  it("rests at the static 24° pose and does not move for pointer, drag or scroll input", async () => {
    stubNativeShell("android");
    const host = mount(hero());
    await advance(80);
    const group = three.state.groups[0];
    expect(group.rotation.x).toBeCloseTo(-SCORE_RING_TILT_DEG * RAD, 9);
    expect(group.rotation.y).toBe(0);

    const canvas = host.querySelector("canvas")!;
    pointer(canvas, "pointerdown", 100, 100);
    pointer(window, "pointermove", 4000, -4000);
    pointer(window, "pointerup", 4000, -4000);
    window.dispatchEvent(new Event("scroll"));
    document.documentElement.dispatchEvent(new Event("mouseleave"));
    await advance(200);
    expect(group.rotation.x).toBeCloseTo(-SCORE_RING_TILT_DEG * RAD, 9);
    expect(group.rotation.y).toBe(0);

    // Nothing animates, so the frame loop stays idle.
    const settled = three.state.renderCalls;
    await advance(160);
    expect(three.state.renderCalls).toBe(settled);
  });

  it("keeps the tap on the score stage: a tap still opens the nutrient grid", async () => {
    stubNativeShell("ios");
    const host = mount(hero());
    await advance(80);
    expect(mapOf()).toBeNull();

    // A real tap: press and release at the same spot, so the stage does not read it as a drag.
    const stage = stageOf(host);
    pointer(stage, "pointerdown", 120, 120);
    act(() => { stage.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 120, clientY: 120 })); });
    expect(mapOf()).not.toBeNull();
    expect(three.state.groups[0].rotation.y).toBe(0);
  });
});

describe("score ring · web keeps cursor and scroll following", () => {
  it("adds the gaze, scroll, drag and mouseleave listeners on the web", async () => {
    const added = recordListeners();
    mount(hero());
    await advance(80);
    const types = ringInputListeners(added).map(({ target, type }) => {
      if (target === window) return `window:${type}`;
      if (target === document.documentElement) return `root:${type}`;
      return `canvas:${type}`;
    });
    expect(types).toEqual(expect.arrayContaining([
      "window:pointerdown",
      "window:pointermove",
      "window:pointerup",
      "window:scroll",
      "root:mouseleave",
      "canvas:pointerdown",
    ]));
  });

  it("still tilts with a drag on the web", async () => {
    const host = mount(hero());
    await advance(80);
    pointer(host.querySelector("canvas")!, "pointerdown", 100, 100);
    pointer(window, "pointermove", 160, 100);
    await advance(60);
    expect(three.state.groups[0].rotation.y).not.toBe(0);
    pointer(window, "pointerup", 160, 100);
  });
});
