import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FoundingRing3D, type FoundingRing3DProps } from "../src/components/premium/FoundingRing3D";
import {
  FOUNDING_RING_BURST_MS,
  FOUNDING_RING_FALLBACK_BURST_MS,
  FOUNDING_RING_FLY_MS,
  FOUNDING_RING_GAP_DEG,
  FOUNDING_RING_GREEN,
  FOUNDING_RING_IDLE_SPIN,
  FOUNDING_RING_INNER,
  FOUNDING_RING_LAND_PULSE_MS,
  FOUNDING_RING_OUTER,
  FOUNDING_RING_SEGMENTS,
  FOUNDING_RING_STAGGER_MS,
  FOUNDING_RING_SUCCESS_DELAY_MS,
  FOUNDING_RING_TEAL,
  computeFoundingCamera,
  createSeededRandom,
  evaluateFoundingBurst,
  evaluateFoundingFly,
  foundingBurstVectors,
  foundingFlySeeds,
  foundingRingLastLandMs,
  foundingRingSuccessAtMs,
  parseFoundingRingFreeze,
  readFoundingRingFreezeParam,
} from "../src/components/premium/foundingRingModel";

/* A recording stand-in for three (the local typings are minimal), plus a mocked
 * haptics module and a hand-cranked requestAnimationFrame, so every number in
 * the flight and the burst can be pinned deterministically. */

const threeMock = vi.hoisted(() => {
  const state = {
    renderers: [] as any[],
    groups: [] as any[],
    meshes: [] as any[],
    geometries: [] as any[],
    materials: [] as any[],
    cameras: [] as any[],
    renders: 0,
    failRenderer: false,
  };

  class Vec {
    x = 0;
    y = 0;
    z = 0;
    set(x: number, y: number, z: number) {
      this.x = x;
      this.y = y;
      this.z = z;
      return this;
    }
  }
  class Obj {
    position = new Vec();
    rotation = new Vec();
    scale = new Vec().set(1, 1, 1);
    children: Obj[] = [];
    add(...items: Obj[]) {
      this.children.push(...items);
      return this;
    }
    remove(...items: Obj[]) {
      this.children = this.children.filter((child) => !items.includes(child));
      return this;
    }
  }
  class Scene extends Obj {}
  class Group extends Obj {
    constructor() {
      super();
      state.groups.push(this);
    }
  }
  class Shape {
    absarc() {
      return this;
    }
  }
  class ExtrudeGeometry {
    disposed = false;
    constructor(public shape: any, public options: any) {
      state.geometries.push(this);
    }
    translate() {
      return this;
    }
    dispose() {
      this.disposed = true;
    }
  }
  class Material {
    opacity = 1;
    transparent = false;
    emissiveIntensity = 0;
    disposed = false;
    constructor(public params: any = {}) {}
    dispose() {
      this.disposed = true;
    }
  }
  class Mesh extends Obj {
    constructor(public geometry: any, public material: any) {
      super();
      state.meshes.push(this);
      if (!state.materials.includes(material)) state.materials.push(material);
    }
  }
  class PerspectiveCamera extends Obj {
    aspect = 1;
    constructor(public fov = 50, public near = 0.1, public far = 2000) {
      super();
      state.cameras.push(this);
    }
    updateProjectionMatrix() {}
  }
  class Light extends Obj {
    constructor(public color: any, public intensity: number) {
      super();
    }
  }
  class WebGLRenderer {
    disposed = false;
    contextLost = false;
    pixelRatio = 1;
    constructor(public params: any = {}) {
      if (state.failRenderer) throw new Error("Error creating WebGL context.");
      state.renderers.push(this);
    }
    setPixelRatio(value: number) {
      this.pixelRatio = value;
    }
    setSize() {}
    setClearColor() {}
    render() {
      state.renders += 1;
    }
    dispose() {
      this.disposed = true;
    }
    forceContextLoss() {
      this.contextLost = true;
    }
  }

  return {
    state,
    module: {
      Scene,
      Group,
      Shape,
      ExtrudeGeometry,
      Mesh,
      PerspectiveCamera,
      MeshStandardMaterial: Material,
      AmbientLight: Light,
      DirectionalLight: Light,
      WebGLRenderer,
    } as unknown as typeof import("three"),
  };
});

const hapticsMock = vi.hoisted(() => ({ haptic: vi.fn(), markHapticFired: vi.fn() }));

vi.mock("three", () => threeMock.module);
vi.mock("../src/lib/haptics", () => hapticsMock);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let rafQueue: Array<(time: number) => void> = [];
let rafNextId = 1;
let clock = { now: 10000 };
let cleanup: (() => void) | undefined;
let originalMatchMedia: typeof window.matchMedia;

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

function element(overrides: Partial<FoundingRing3DProps> = {}) {
  return (
    <FoundingRing3D
      active
      bursting={false}
      probeWebGLFn={() => ({ ok: true })}
      loadThree={() => Promise.resolve(threeMock.module)}
      {...overrides}
    />
  );
}

async function mountRing(overrides: Partial<FoundingRing3DProps> = {}) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const render = async (props: Partial<FoundingRing3DProps>) => {
    await act(async () => {
      root.render(element(props));
    });
    await act(async () => {
      await sleep(0);
    });
  };
  await render(overrides);
  const unmount = () => {
    act(() => root.unmount());
    host.remove();
    cleanup = undefined;
  };
  cleanup = unmount;
  return { host, root, render, unmount };
}

/** Run one rAF frame at `at`, flushing React inside act. */
function frame(at: number) {
  clock.now = at;
  const due = rafQueue;
  rafQueue = [];
  act(() => {
    due.forEach((callback) => callback(at));
  });
}

/** Run frames up to `until` (exclusive of extra work), 16 ms apart. */
function runUntil(until: number, from?: number, step = 16) {
  let t = from ?? clock.now;
  while (t < until) {
    t = Math.min(until, t + step);
    frame(t);
  }
}

const canvasOf = () => document.querySelector("canvas.founding-ring-3d-canvas") as HTMLCanvasElement | null;
const fallbackOf = () => document.querySelector('[data-testid="founding-ring-fallback"]') as HTMLElement | null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  originalMatchMedia = window.matchMedia;
  stubReduceMotion(false);
  Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
  clock = { now: 10000 };
  vi.spyOn(performance, "now").mockImplementation(() => clock.now);
  rafQueue = [];
  rafNextId = 1;
  vi.stubGlobal("requestAnimationFrame", (callback: (time: number) => void) => {
    rafQueue.push(callback);
    return rafNextId++;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    // Queue entries have no ids; clearing everything is enough for these tests.
    void id;
    rafQueue = [];
  });
  threeMock.state.renderers.length = 0;
  threeMock.state.groups.length = 0;
  threeMock.state.meshes.length = 0;
  threeMock.state.geometries.length = 0;
  threeMock.state.materials.length = 0;
  threeMock.state.cameras.length = 0;
  threeMock.state.renders = 0;
  threeMock.state.failRenderer = false;
  hapticsMock.haptic.mockClear();
  hapticsMock.markHapticFired.mockClear();
});

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  window.matchMedia = originalMatchMedia;
  delete (window as Window & { __MIKE_FOUNDING_RING_FREEZE__?: unknown }).__MIKE_FOUNDING_RING_FREEZE__;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("founding ring · spec constants", () => {
  it("pins the prototype's geometry, colour and timing numbers", () => {
    expect(FOUNDING_RING_SEGMENTS).toBe(28);
    expect(FOUNDING_RING_OUTER).toBe(100);
    expect(FOUNDING_RING_INNER).toBe(78);
    expect(FOUNDING_RING_GAP_DEG).toBe(3.2);
    expect(FOUNDING_RING_TEAL).toBe(0x5cc6cc);
    expect(FOUNDING_RING_GREEN).toBe(0x7be495);
    expect(FOUNDING_RING_STAGGER_MS).toBe(38);
    expect(FOUNDING_RING_FLY_MS).toBe(560);
    expect(FOUNDING_RING_LAND_PULSE_MS).toBe(140);
    expect(FOUNDING_RING_SUCCESS_DELAY_MS).toBe(60);
    expect(FOUNDING_RING_BURST_MS).toBe(650);
    expect(FOUNDING_RING_FALLBACK_BURST_MS).toBe(300);
    expect(FOUNDING_RING_IDLE_SPIN).toBe(0.132);
    expect(foundingRingLastLandMs()).toBe(27 * 38 + 560);
    expect(foundingRingSuccessAtMs()).toBe(27 * 38 + 560 + 60);
  });
});

describe("founding ring · camera derivation", () => {
  it("matches the prototype on 393×852 (distance ≈ 1348, camera Y ≈ -141)", () => {
    const camera = computeFoundingCamera(393, 852);
    expect(camera.visW).toBeCloseTo(333.333, 2);
    expect(camera.visH).toBeCloseTo(722.65, 1);
    expect(camera.distance).toBeCloseTo(1348.5, 0);
    expect(camera.cameraY).toBeCloseTo(-140.92, 1);
  });

  it("guards against vertical clipping on wide viewports", () => {
    const wide = computeFoundingCamera(1280, 600);
    const narrowRingHeight = (2 * FOUNDING_RING_OUTER) / 0.52;
    expect(wide.visH).toBeGreaterThanOrEqual(narrowRingHeight);
    expect(wide.distance).toBeGreaterThan(0);
  });

  it("falls back to the prototype viewport for nonsense sizes", () => {
    expect(computeFoundingCamera(0, 0).aspect).toBeCloseTo(393 / 852, 6);
  });
});

describe("founding ring · seeded timeline", () => {
  it("uses the prototype's Lehmer PRNG", () => {
    const random = createSeededRandom(11);
    const first = random();
    expect(first).toBeCloseTo(184877 / 2147483647, 9);
  });

  it("seeds 28 fly-in tiles clockwise from 12 o'clock, in front of the ring", () => {
    const seeds = foundingFlySeeds(-141);
    expect(seeds).toHaveLength(28);
    expect(seeds[0].mid).toBeCloseTo(Math.PI / 2 - (0.5 / 28) * Math.PI * 2, 9);
    expect(seeds[0].home.x).toBeCloseTo(Math.cos(seeds[0].mid) * 89, 6);
    expect(seeds[0].home.y).toBeCloseTo(Math.sin(seeds[0].mid) * 89, 6);
    // "In front of the ring": z is 450–1100 for every tile.
    seeds.forEach((seed) => {
      expect(seed.from.z).toBeGreaterThanOrEqual(450);
      expect(seed.from.z).toBeLessThanOrEqual(1100);
    });
    // Deterministic for the same seed.
    expect(foundingFlySeeds(-141)[5].from).toEqual(seeds[5].from);
  });

  it("reaches full opacity a third of the way through a flight", () => {
    const seeds = foundingFlySeeds(-141);
    const atStart = evaluateFoundingFly(0, seeds);
    expect(atStart.tiles[0].opacity).toBe(0);
    expect(atStart.tiles[0].position).toEqual(seeds[0].from);
    const third = evaluateFoundingFly(FLY_THIRD, seeds);
    expect(third.tiles[0].opacity).toBeCloseTo(1, 6);
    expect(third.tiles[0].landed).toBe(false);
  });

  const FLY_THIRD = Math.ceil(560 / 3) + 1;

  it("lands tiles one by one, 38 ms apart, and pulses each for 140 ms", () => {
    const seeds = foundingFlySeeds(-141);
    const justAfterFirst = evaluateFoundingFly(560, seeds);
    expect(justAfterFirst.tiles[0].landed).toBe(true);
    expect(justAfterFirst.tiles[0].position.x).toBeCloseTo(seeds[0].home.x, 9);
    expect(justAfterFirst.tiles[0].position.y).toBeCloseTo(seeds[0].home.y, 9);
    expect(justAfterFirst.tiles[0].position.z).toBeCloseTo(0, 9);
    expect(justAfterFirst.tiles[1].landed).toBe(false);
    expect(justAfterFirst.landedCount).toBe(1);

    const firstPulse = evaluateFoundingFly(560 + 70, seeds);
    expect(firstPulse.tiles[0].scale).toBeCloseTo(1.08, 2);
    expect(firstPulse.tiles[0].emissive).toBeCloseTo(0.55, 2);
    expect(evaluateFoundingFly(560 + 140, seeds).tiles[0].pulse).toBeCloseTo(0, 6);

    const allLanded = evaluateFoundingFly(foundingRingLastLandMs(), seeds);
    expect(allLanded.allLanded).toBe(true);
    expect(allLanded.landedCount).toBe(28);
    expect(allLanded.tiles[27].landedAtMs).toBe(27 * 38 + 560);
    expect(allLanded.spin).toBe(0);
  });

  it("turns idly at 0.132 rad/s once the ring has settled", () => {
    const seeds = foundingFlySeeds(-141);
    const lastLand = foundingRingLastLandMs();
    const settled = evaluateFoundingFly(lastLand + 2000, seeds);
    expect(settled.spin).toBeCloseTo(0.132 * 2, 6);
    expect(settled.settledForMs).toBe(2000);
  });
});

describe("founding ring · burst model", () => {
  it("seeds the burst with s = 5: radial, with 520–940 toward the camera", () => {
    const seeds = foundingFlySeeds(-141);
    const vectors = foundingBurstVectors(seeds.map((seed) => seed.mid));
    expect(vectors).toHaveLength(28);
    vectors.forEach(({ dp }) => {
      const radial = Math.hypot(dp.x, dp.y);
      expect(radial).toBeGreaterThanOrEqual(480);
      expect(radial).toBeLessThanOrEqual(1240);
      expect(dp.z).toBeGreaterThanOrEqual(520);
      expect(dp.z).toBeLessThanOrEqual(940);
    });
    expect(foundingBurstVectors(seeds.map((seed) => seed.mid))).toEqual(vectors);
  });

  it("flies out over 650 ms and fades from 35% of the way through", () => {
    const bases = [{ position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, opacity: 1 }];
    const vectors = [{ dp: { x: 100, y: 0, z: 520 }, dr: { x: 3, y: 0, z: 0 } }];
    const start = evaluateFoundingBurst(0, bases, vectors);
    expect(start.tiles[0].opacity).toBe(1);
    expect(start.tiles[0].position.z).toBe(0);

    const fadeStart = evaluateFoundingBurst(650 * 0.35, bases, vectors);
    expect(fadeStart.tiles[0].opacity).toBeCloseTo(1, 6);
    expect(fadeStart.tiles[0].position.z).toBeGreaterThan(0);

    const end = evaluateFoundingBurst(650, bases, vectors);
    expect(end.progress).toBe(1);
    expect(end.tiles[0].opacity).toBeCloseTo(0, 6);
    expect(end.tiles[0].emissive).toBe(0);
    expect(end.tiles[0].position.x).toBeCloseTo(100, 6);
    expect(end.tiles[0].rotation.x).toBeCloseTo(3, 6);
    // Clamped past the end.
    expect(evaluateFoundingBurst(5000, bases, vectors).progress).toBe(1);
  });
});

describe("founding ring · frozen-time param", () => {
  it("parses fly and burst specs", () => {
    expect(parseFoundingRingFreeze("fly:700")).toEqual({ phase: "fly", elapsedMs: 700 });
    expect(parseFoundingRingFreeze("fly:3000")).toEqual({ phase: "fly", elapsedMs: 3000 });
    expect(parseFoundingRingFreeze("burst:300")).toEqual({ phase: "burst", elapsedMs: 300 });
    expect(parseFoundingRingFreeze("nope:300")).toBeNull();
    expect(parseFoundingRingFreeze("fly:-5")).toEqual({ phase: "fly", elapsedMs: 0 });
  });

  it("reads the query string and the window global", () => {
    expect(readFoundingRingFreezeParam("?ringFreeze=fly:700", { isDev: true, isNative: false }))
      .toEqual({ phase: "fly", elapsedMs: 700 });
    expect(readFoundingRingFreezeParam("?ringFreeze=burst:300", { isDev: true, isNative: false }))
      .toEqual({ phase: "burst", elapsedMs: 300 });
    expect(readFoundingRingFreezeParam("?ringFreeze=hello", { isDev: true, isNative: false })).toBeNull();

    (window as Window & { __MIKE_FOUNDING_RING_FREEZE__?: unknown }).__MIKE_FOUNDING_RING_FREEZE__ =
      { phase: "burst", elapsedMs: 300 };
    expect(readFoundingRingFreezeParam("", { isDev: true, isNative: false }))
      .toEqual({ phase: "burst", elapsedMs: 300 });
  });

  it("is gated off on native production builds, like getPaywallDevOverride", () => {
    expect(readFoundingRingFreezeParam("?ringFreeze=fly:700", { isDev: false, isNative: true })).toBeNull();
    expect(readFoundingRingFreezeParam("?ringFreeze=fly:700", { isDev: true, isNative: true }))
      .toEqual({ phase: "fly", elapsedMs: 700 });
  });
});

describe("FoundingRing3D · fly-in", () => {
  it("fires 28 light landing haptics and one success, then reports landed once", async () => {
    const onLanded = vi.fn();
    const view = await mountRing({ onLanded });
    expect(canvasOf()).not.toBeNull();
    expect(threeMock.state.meshes).toHaveLength(28);

    runUntil(10000 + foundingRingLastLandMs() + 100);
    // The success haptic is on a 60 ms timer after the last landing.
    await act(async () => {
      await sleep(90);
    });

    const kinds = hapticsMock.haptic.mock.calls.map(([kind]) => kind);
    expect(kinds.filter((kind) => kind === "light")).toHaveLength(28);
    expect(kinds.filter((kind) => kind === "success")).toHaveLength(1);
    expect(kinds.filter((kind) => kind === "medium")).toHaveLength(0);
    expect(onLanded).toHaveBeenCalledTimes(1);
    // The global tap dedupe is never touched between landings.
    expect(hapticsMock.markHapticFired).not.toHaveBeenCalled();
    // Idle turn: the group rotates negatively at ~0.132 rad/s.
    expect(threeMock.state.groups[0].rotation.z).toBeLessThan(0);

    view.unmount();
  });

  it("fires exactly one medium haptic on burst and reports completion at 650 ms", async () => {
    const onBurstComplete = vi.fn();
    const view = await mountRing({ onBurstComplete });
    runUntil(10000 + foundingRingLastLandMs() + 100);
    await act(async () => {
      await sleep(90);
    });
    hapticsMock.haptic.mockClear();

    clock.now = 12000;
    await view.render({ bursting: true, onBurstComplete });
    expect(hapticsMock.haptic.mock.calls.map(([kind]) => kind)).toEqual(["medium"]);

    runUntil(12000 + FOUNDING_RING_BURST_MS);
    expect(onBurstComplete).toHaveBeenCalledTimes(1);
    // Every tile ended up away from its home and fully transparent.
    expect(threeMock.state.meshes.every((mesh) => mesh.material.opacity < 0.01)).toBe(true);
    const homes = foundingFlySeeds(-141).map((seed) => seed.home);
    expect(threeMock.state.meshes.some((mesh, index) => (
      Math.hypot(mesh.position.x - homes[index].x, mesh.position.y - homes[index].y) > 100
    ))).toBe(true);
    view.unmount();
  });

  it("starts the burst from current positions when it interrupts the fly-in", async () => {
    const view = await mountRing();
    runUntil(10000 + 400);
    const before = threeMock.state.meshes.map((mesh) => ({ x: mesh.position.x, y: mesh.position.y, z: mesh.position.z }));

    clock.now = 10400;
    await view.render({ bursting: true });
    // The burst's first frame must not snap the tiles home.
    frame(10400);
    threeMock.state.meshes.forEach((mesh, index) => {
      expect(Math.hypot(mesh.position.x - before[index].x, mesh.position.y - before[index].y)).toBeLessThan(60);
    });
    // Tiles already on screen stay visible when the burst takes over.
    expect(threeMock.state.meshes[0].material.opacity).toBeGreaterThan(0);
    view.unmount();
  });
});

describe("FoundingRing3D · frozen frames", () => {
  it("renders one fly frame at 700 ms with no rAF and no haptics", async () => {
    const onLanded = vi.fn();
    const view = await mountRing({ freeze: { phase: "fly", elapsedMs: 700 }, onLanded });
    expect(threeMock.state.renders).toBe(1);
    expect(rafQueue).toHaveLength(0);
    expect(hapticsMock.haptic).not.toHaveBeenCalled();
    expect(onLanded).not.toHaveBeenCalled();
    // Tile 0 has landed by 700 ms; tile 1 is still in the air.
    expect(threeMock.state.meshes[0].material.emissiveIntensity).toBeGreaterThanOrEqual(0);
    expect(threeMock.state.meshes[27].material.opacity).toBeLessThan(1);
    view.unmount();
  });

  it("renders the settled ring with the idle spin and reports landed at 3000 ms", async () => {
    const onLanded = vi.fn();
    const view = await mountRing({ freeze: { phase: "fly", elapsedMs: 3000 }, onLanded });
    expect(threeMock.state.renders).toBe(1);
    expect(onLanded).toHaveBeenCalledTimes(1);
    const expectedSpin = 0.132 * ((3000 - foundingRingLastLandMs()) / 1000);
    expect(threeMock.state.groups[0].rotation.z).toBeCloseTo(-expectedSpin, 6);
    expect(threeMock.state.meshes.every((mesh) => mesh.material.opacity === 1)).toBe(true);
    view.unmount();
  });

  it("renders a frozen mid-burst frame at 300 ms", async () => {
    const view = await mountRing({ freeze: { phase: "burst", elapsedMs: 300 } });
    expect(threeMock.state.renders).toBe(1);
    expect(rafQueue).toHaveLength(0);
    const homes = foundingFlySeeds(-141).map((seed) => seed.home);
    expect(threeMock.state.meshes.some((mesh, index) => (
      Math.hypot(mesh.position.x - homes[index].x, mesh.position.y - homes[index].y) > 50
    ))).toBe(true);
    expect(threeMock.state.meshes[0].material.opacity).toBeGreaterThan(0.5);
    expect(threeMock.state.meshes[0].material.opacity).toBeLessThan(1);
    view.unmount();
  });
});

describe("FoundingRing3D · fallbacks", () => {
  it("shows the 2D SegmentedRing when WebGL is unavailable", async () => {
    const onFallbackChange = vi.fn();
    const view = await mountRing({
      probeWebGLFn: () => ({ ok: false, detail: "no webgl" }),
      onFallbackChange,
    });
    expect(canvasOf()).toBeNull();
    expect(fallbackOf()).not.toBeNull();
    expect(fallbackOf()!.querySelectorAll("path")).toHaveLength(28);
    expect(onFallbackChange).toHaveBeenCalledWith(true);
    expect(threeMock.state.renderers).toHaveLength(0);
    view.unmount();
  });

  it("reveals at once with no haptic under reduced motion, and still fills 28 segments", async () => {
    stubReduceMotion(true);
    const onLanded = vi.fn();
    const view = await mountRing({ onLanded });
    expect(canvasOf()).toBeNull();
    expect(fallbackOf()).not.toBeNull();
    expect(fallbackOf()!.querySelectorAll("path")).toHaveLength(28);
    expect(onLanded).toHaveBeenCalledTimes(1);
    expect(hapticsMock.haptic).not.toHaveBeenCalled();
    view.unmount();
  });

  it("fires the success haptic after the 2D fill and lands once", async () => {
    const onLanded = vi.fn();
    const view = await mountRing({
      probeWebGLFn: () => ({ ok: false }),
      onLanded,
    });
    expect(onLanded).not.toHaveBeenCalled();
    await act(async () => {
      await sleep(28 * 38 + 60 + 80);
    });
    expect(onLanded).toHaveBeenCalledTimes(1);
    expect(hapticsMock.haptic.mock.calls.map(([kind]) => kind)).toEqual(["success"]);
    view.unmount();
  });

  it("completes a 2D burst after 300 ms", async () => {
    const onBurstComplete = vi.fn();
    const view = await mountRing({
      probeWebGLFn: () => ({ ok: false }),
      onBurstComplete,
    });
    await view.render({ bursting: true, probeWebGLFn: () => ({ ok: false }), onBurstComplete });
    expect(fallbackOf()!.style.opacity).toBe("0");
    await act(async () => {
      await sleep(FOUNDING_RING_FALLBACK_BURST_MS + 60);
    });
    expect(onBurstComplete).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it("falls back on WebGL context loss without throwing, and disposes three", async () => {
    const onFallbackChange = vi.fn();
    const view = await mountRing({ onFallbackChange });
    const canvas = canvasOf()!;
    const renderer = threeMock.state.renderers[0];
    const event = new Event("webglcontextlost", { cancelable: true });
    act(() => {
      canvas.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(renderer.disposed).toBe(true);
    expect(renderer.contextLost).toBe(true);
    expect(fallbackOf()).not.toBeNull();
    expect(onFallbackChange).toHaveBeenCalledWith(true);
    expect(threeMock.state.geometries.every((geometry) => geometry.disposed)).toBe(true);
    view.unmount();
  });

  it("shows the flat ring when the renderer cannot start at all", async () => {
    threeMock.state.failRenderer = true;
    const view = await mountRing();
    expect(fallbackOf()).not.toBeNull();
    view.unmount();
  });
});

describe("FoundingRing3D · dispose", () => {
  it("disposes every geometry, material and the renderer on unmount", async () => {
    const view = await mountRing();
    expect(threeMock.state.geometries).toHaveLength(28);
    const renderer = threeMock.state.renderers[0];
    const materials = threeMock.state.materials.slice();

    view.unmount();

    expect(renderer.disposed).toBe(true);
    expect(renderer.contextLost).toBe(true);
    expect(threeMock.state.geometries.every((geometry) => geometry.disposed)).toBe(true);
    expect(materials.every((material) => material.disposed)).toBe(true);
    expect(canvasOf()).toBeNull();
  });

  it("caps the pixel ratio at 2", async () => {
    const view = await mountRing();
    expect(threeMock.state.renderers[0].pixelRatio).toBeLessThanOrEqual(2);
    view.unmount();
  });
});
