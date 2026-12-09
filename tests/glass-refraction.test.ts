import { describe, expect, it, vi } from "vitest";
import {
  GLASS_CHROME_SELECTOR,
  LENS_NUDGE_PX,
  LENS_SCALE,
  PAGE_FIELD_SCALE,
  computeRefraction,
  createGlassRefractionSync,
  type GlassRefractionEnv,
} from "../src/lib/useGlassRefraction";

/* The refraction layer of the fixed glass chrome (dock, "+", avatar, edit pills) is aligned to the page's
 * glow field by CSS vars written from JS. The cost rules: chrome is fixed so nothing runs on scroll; any
 * number of requests in a frame collapse to one rAF pass; reads are batched before writes; an element
 * is only written when a value moved by more than half a pixel. */

const VIEWPORT = { width: 390, height: 844 };

function fakeEnv(rects: Map<HTMLElement, { left: number; top: number; width: number; height: number }>) {
  const frames: Array<() => void> = [];
  const log: string[] = [];
  const env: GlassRefractionEnv = {
    raf: (cb) => {
      frames.push(cb);
      log.push("raf");
      return frames.length;
    },
    cancelRaf: vi.fn(),
    viewport: () => VIEWPORT,
    query: () => rects.keys(),
  };
  for (const el of rects.keys()) {
    el.getBoundingClientRect = () => {
      log.push("read");
      const r = rects.get(el)!;
      return { ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON: () => ({}) } as DOMRect;
    };
    const set = el.style.setProperty.bind(el.style);
    el.style.setProperty = (name: string, value: string) => {
      log.push("write");
      set(name, value);
    };
  }
  return { env, frames, log };
}

describe("computeRefraction", () => {
  it("scales the field copy by the page scale times the lens and sizes it from the viewport", () => {
    const v = computeRefraction({ left: 18, top: 752, width: 276, height: 66 }, VIEWPORT);
    expect(v.bw).toBeCloseTo(VIEWPORT.width * PAGE_FIELD_SCALE * LENS_SCALE, 5);
    expect(v.bh).toBeCloseTo(VIEWPORT.height * PAGE_FIELD_SCALE * LENS_SCALE, 5);
  });

  it("samples the page field at the element's own centre (no lens nudge at the screen centre)", () => {
    // An element centred in the viewport: the page shows the field's own centre there, and the copy
    // keeps the same point under the element's centre regardless of the lens scale.
    const w = 200;
    const h = 60;
    const rect = { left: VIEWPORT.width / 2 - w / 2, top: VIEWPORT.height / 2 - h / 2, width: w, height: h };
    const v = computeRefraction(rect, VIEWPORT);
    const scale = PAGE_FIELD_SCALE * LENS_SCALE;
    // The viewport's centre maps to the element centre (w/2, h/2) inside the box.
    expect(v.px + (VIEWPORT.width / 2) * scale).toBeCloseTo(w / 2, 5);
    expect(v.py + (VIEWPORT.height / 2) * scale).toBeCloseTo(h / 2, 5);
  });

  it("nudges toward the screen centre, at most LENS_NUDGE_PX", () => {
    const left = computeRefraction({ left: 0, top: 400, width: 40, height: 40 }, VIEWPORT);
    const right = computeRefraction({ left: VIEWPORT.width - 40, top: 400, width: 40, height: 40 }, VIEWPORT);
    const mid = computeRefraction({ left: VIEWPORT.width / 2 - 20, top: 400, width: 40, height: 40 }, VIEWPORT);
    const scale = PAGE_FIELD_SCALE * LENS_SCALE;
    const base = (l: number) => 20 - ((l + 20 - VIEWPORT.width / 2) / PAGE_FIELD_SCALE + VIEWPORT.width / 2) * scale;
    expect(left.px - base(0)).toBeGreaterThan(0);
    expect(left.px - base(0)).toBeLessThanOrEqual(LENS_NUDGE_PX + 1e-9);
    expect(right.px - base(VIEWPORT.width - 40)).toBeLessThan(0);
    expect(Math.abs(right.px - base(VIEWPORT.width - 40))).toBeLessThanOrEqual(LENS_NUDGE_PX + 1e-9);
    expect(mid.px - base(VIEWPORT.width / 2 - 20)).toBeCloseTo(0, 5);
  });
});

describe("createGlassRefractionSync", () => {
  it("collapses any number of schedule() calls in one frame into a single rAF", () => {
    const el = document.createElement("div");
    const { env, frames } = fakeEnv(new Map([[el, { left: 18, top: 752, width: 276, height: 66 }]]));
    const sync = createGlassRefractionSync(env);
    for (let i = 0; i < 50; i += 1) sync.schedule();
    expect(frames).toHaveLength(1);
    frames[0]();
    // After the frame ran, the next schedule asks for a new frame.
    sync.schedule();
    expect(frames).toHaveLength(2);
  });

  it("does all layout reads before any style write", () => {
    const a = document.createElement("div");
    const b = document.createElement("div");
    const { env, log } = fakeEnv(
      new Map([
        [a, { left: 18, top: 752, width: 276, height: 66 }],
        [b, { left: 312, top: 752, width: 66, height: 66 }],
      ]),
    );
    createGlassRefractionSync(env).flush();
    const firstWrite = log.indexOf("write");
    const lastRead = log.lastIndexOf("read");
    expect(firstWrite).toBeGreaterThan(-1);
    expect(lastRead).toBeLessThan(firstWrite);
  });

  it("publishes the four custom properties, and only rewrites an element that actually moved", () => {
    const el = document.createElement("div");
    const rects = new Map([[el, { left: 18, top: 752, width: 276, height: 66 }]]);
    const { env } = fakeEnv(rects);
    const sync = createGlassRefractionSync(env);
    expect(sync.flush()).toBe(1);
    for (const name of ["--gr-px", "--gr-py", "--gr-bw", "--gr-bh"]) {
      expect(el.style.getPropertyValue(name)).toMatch(/^-?\d+(\.\d)?px$/);
    }
    // Nothing moved: no write.
    expect(sync.flush()).toBe(0);
    // A sub-half-pixel move is ignored (rubber-banding, fractional safe areas).
    rects.set(el, { left: 18.2, top: 752.2, width: 276, height: 66 });
    expect(sync.flush()).toBe(0);
    // A real move (keyboard open, rotation) writes once.
    rects.set(el, { left: 18, top: 500, width: 276, height: 66 });
    expect(sync.flush()).toBe(1);
  });

  it("skips elements with no box and does nothing without a viewport", () => {
    const hidden = document.createElement("div");
    const { env } = fakeEnv(new Map([[hidden, { left: 0, top: 0, width: 0, height: 0 }]]));
    const sync = createGlassRefractionSync(env);
    expect(sync.flush()).toBe(0);
    const empty = createGlassRefractionSync({ ...env, viewport: () => ({ width: 0, height: 0 }) });
    expect(empty.flush()).toBe(0);
  });

  it("dispose() cancels the pending frame and ignores later requests", () => {
    const el = document.createElement("div");
    const { env, frames } = fakeEnv(new Map([[el, { left: 18, top: 752, width: 276, height: 66 }]]));
    const sync = createGlassRefractionSync(env);
    sync.schedule();
    sync.dispose();
    expect(env.cancelRaf).toHaveBeenCalledTimes(1);
    sync.schedule();
    expect(frames).toHaveLength(1);
  });
});

describe("GLASS_CHROME_SELECTOR", () => {
  it("lists exactly the chrome app-depth.css gives an aligned refraction layer", () => {
    expect(GLASS_CHROME_SELECTOR.split(",").map((s) => s.trim())).toEqual([
      ".phone-bottom .bottom-nav.ms-dock",
      ".phone-bottom .ms-add-button",
      ".phone-shell .mike-header-avatar",
      ".tle-pill",
    ]);
  });
});
