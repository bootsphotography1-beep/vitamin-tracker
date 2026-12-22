/* Tab swipe tracking, settling and canvas.
 *  - A swipe let go short of the threshold settles back on Mike's S-curve
 *    (cubic-bezier(0.65, 0, 0.35, 1)) with a distance/velocity-scaled duration.
 *  - A second finger that grabs the page mid-settle resumes from the painted
 *    frame and tracks the finger 1:1 — no snap back to rest, no dead zone,
 *    and no commit from a grab that never dragged.
 *  - With no tab in reach the dock wrap is not rewritten every move.
 *  - The pager canvas stylesheet keeps the neighbor on the shared ground. */
import { act, createElement, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  freezePaintedFrame,
  readTranslateX,
  resumedDragX,
  settleBackDurationMs,
  SWIPE_SETTLE_EASING,
} from "../src/components/motion/swipeMotion";
import { useInteractiveTabSwipe, type SwipeDirection } from "../src/components/motion/useInteractiveTabSwipe";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class TestAnimation extends EventTarget {
  playState: AnimationPlayState = "running";
  onfinish: (() => void) | null = null;
  cancel = vi.fn(() => {
    this.playState = "idle";
    this.dispatchEvent(new Event("cancel"));
  });
  finish() {
    this.playState = "finished";
    this.onfinish?.();
    this.dispatchEvent(new Event("finish"));
  }
}

interface CapturedAnimation {
  target: HTMLElement;
  frames: Keyframe[];
  options: KeyframeAnimationOptions;
  animation: TestAnimation;
}

function touchEvent(el: Element, type: "touchstart" | "touchmove" | "touchend" | "touchcancel", x: number, y: number) {
  const touch = { identifier: 1, target: el, clientX: x, clientY: y } as unknown as Touch;
  const event = new Event(type, { bubbles: true, cancelable: true }) as unknown as TouchEvent;
  Object.defineProperty(event, "touches", { value: type === "touchend" || type === "touchcancel" ? [] : [touch] });
  Object.defineProperty(event, "changedTouches", { value: [touch] });
  act(() => {
    el.dispatchEvent(event);
  });
}

/* ---------- pure motion helpers ---------- */

describe("swipeMotion settling helpers", () => {
  it("settles on Mike's S-curve, cubic-bezier(0.65, 0, 0.35, 1)", () => {
    expect(SWIPE_SETTLE_EASING).toBe("cubic-bezier(0.65, 0, 0.35, 1)");
  });

  it("scales the settle-back duration by remaining distance and flick, clamped to 150–280 ms", () => {
    const far = settleBackDurationMs(380, 400, 0);
    const near = settleBackDurationMs(40, 400, 0);
    expect(far).toBeGreaterThan(near);
    expect(settleBackDurationMs(200, 400, 3)).toBeLessThan(settleBackDurationMs(200, 400, 0));
    for (const ms of [far, near, settleBackDurationMs(0, 400, 0), settleBackDurationMs(400, 400, 99)]) {
      expect(ms).toBeGreaterThanOrEqual(150);
      expect(ms).toBeLessThanOrEqual(280);
    }
  });

  it("resumes a drag from the painted offset plus finger travel, clamped to the page width", () => {
    expect(resumedDragX(0, -100, 400, false)).toBe(-100);
    expect(resumedDragX(-60, 30, 400, false)).toBe(-30);
    expect(resumedDragX(-60, -1000, 400, false)).toBe(-400);
    expect(resumedDragX(60, 1000, 400, false)).toBe(400);
  });

  it("rubber-bands the travel delta of a resumed drag with no neighbor in reach", () => {
    const x = resumedDragX(-60, 100, 400, true);
    expect(x).toBeGreaterThan(-60);
    expect(x).toBeLessThan(40);
    expect(resumedDragX(0, 100, 400, true)).toBeCloseTo((100 * 0.24) / (1 + 100 / 280), 5);
  });

  it("reads a painted translate3d back out of an element", () => {
    const el = document.createElement("div");
    el.style.transform = "translate3d(-60px, 0, 0) scale(0.99)";
    expect(readTranslateX(el, 400)).toBe(-60);
  });

  it("freezes the painted frame into inline styles and returns its translateX", () => {
    const el = document.createElement("div");
    el.style.transform = "translate3d(-30px, 0, 0) scale(1)";
    el.style.opacity = "0.9";
    expect(freezePaintedFrame(el, 400)).toBe(-30);
    expect(el.style.transform).toContain("-30px");
  });
});

/* ---------- the hook end to end ---------- */

function Harness({
  onCommit,
  onPeek,
  canGoNext = true,
  canGoPrevious = false,
}: {
  onCommit: (direction: SwipeDirection, release?: { durationMs?: number }) => void;
  onPeek: (direction: SwipeDirection | null) => void;
  canGoNext?: boolean;
  canGoPrevious?: boolean;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<HTMLDivElement>(null);
  const neighborRef = useRef<HTMLDivElement | null>(null);
  const dockWrapRef = useRef<HTMLDivElement>(null);
  const [peek, setPeek] = useState<SwipeDirection | null>(null);
  const swipe = useInteractiveTabSwipe({
    enabled: true,
    edgeBackEnabled: false,
    canGoPrevious,
    canGoNext,
    reduced: false,
    stageRef,
    currentRef,
    neighborRef,
    dockWrapRef,
    onDragStart: () => undefined,
    onNeighborPeek: (direction) => {
      onPeek(direction);
      setPeek(direction);
    },
    onCommitSwipe: (direction, release) => onCommit(direction, release),
    onCommitEdgeBack: () => undefined,
  });
  return createElement(
    "div",
    null,
    createElement(
      "div",
      { ref: stageRef, "data-testid": "stage", ...swipe },
      createElement("div", { ref: currentRef, "data-testid": "current" }, "page"),
      peek
        ? createElement("div", {
            ref: neighborRef,
            "data-testid": "neighbor",
            "data-side": peek === "next" ? "right" : "left",
          })
        : null,
    ),
    createElement("div", { ref: dockWrapRef, "data-testid": "dock-wrap" }),
  );
}

describe("tab swipe tracking and settling", () => {
  let root: Root | undefined;
  let host: HTMLDivElement;
  let captured: CapturedAnimation[];
  let previousAnimate: PropertyDescriptor | undefined;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    captured = [];
    const spy = vi.fn(function (this: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) {
      const animation = new TestAnimation();
      captured.push({ target: this, frames, options, animation });
      return animation;
    });
    previousAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");
    Object.defineProperty(HTMLElement.prototype, "animate", { value: spy, configurable: true });
  });

  afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    host.remove();
    if (previousAnimate) Object.defineProperty(HTMLElement.prototype, "animate", previousAnimate);
    else Reflect.deleteProperty(HTMLElement.prototype, "animate");
    vi.restoreAllMocks();
  });

  function setup(options: { canGoNext?: boolean; canGoPrevious?: boolean } = {}) {
    const onCommit = vi.fn();
    const onPeek = vi.fn();
    act(() => {
      root!.render(createElement(Harness, { onCommit, onPeek, ...options }));
    });
    const stage = host.querySelector<HTMLElement>('[data-testid="stage"]')!;
    const current = host.querySelector<HTMLElement>('[data-testid="current"]')!;
    const dockWrap = host.querySelector<HTMLElement>('[data-testid="dock-wrap"]')!;
    Object.defineProperty(stage, "clientWidth", { value: 400, configurable: true });
    const neighbor = () => host.querySelector<HTMLElement>('[data-testid="neighbor"]');
    return { onCommit, onPeek, stage, current, dockWrap, neighbor };
  }

  it("settles a short swipe back on the S-curve with a scaled duration, neighbor included", () => {
    const { onCommit, stage, current, neighbor } = setup();
    touchEvent(stage, "touchstart", 300, 200);
    // 20 px of 400: past the 8 px lock, short of both commit thresholds
    // (56 px, or a 24 px flick — synthetic moves are too fast to flick).
    touchEvent(stage, "touchmove", 280, 200);
    expect(stage.hasAttribute("data-tab-swipe-active")).toBe(true);
    expect(neighbor()).not.toBeNull();
    touchEvent(stage, "touchend", 280, 200);

    expect(onCommit).not.toHaveBeenCalled();
    expect(stage.hasAttribute("data-tab-swipe-active")).toBe(false);
    const currentSettle = captured.find((c) => c.target === current);
    expect(currentSettle).toBeDefined();
    expect(currentSettle!.options.easing).toBe(SWIPE_SETTLE_EASING);
    expect(currentSettle!.options.duration).toBeGreaterThanOrEqual(150);
    expect(currentSettle!.options.duration).toBeLessThanOrEqual(280);
    expect(String(currentSettle!.frames[0].transform)).toContain("-20px");
    expect(String(currentSettle!.frames[1].transform)).toBe("translate3d(0, 0, 0) scale(1)");
    // The peeking neighbor settles out on the same curve.
    const neighborSettle = captured.find((c) => c.target === neighbor());
    expect(neighborSettle).toBeDefined();
    expect(neighborSettle!.options.easing).toBe(SWIPE_SETTLE_EASING);
  });

  it("commits past the threshold and hands the painted frame to the route blend", () => {
    const { onCommit, stage, current } = setup();
    touchEvent(stage, "touchstart", 300, 200);
    touchEvent(stage, "touchmove", 200, 200);
    touchEvent(stage, "touchend", 200, 200);
    expect(onCommit).toHaveBeenCalledWith("next", expect.objectContaining({ durationMs: expect.any(Number) }));
    // The released page stays exactly where the finger left it.
    expect(current.style.transform).toContain("-100px");
    expect(stage.hasAttribute("data-tab-swipe-active")).toBe(false);
  });

  it("resumes from the painted frame when a second finger grabs the page mid-settle", () => {
    const { onCommit, onPeek, stage, current, neighbor } = setup();
    touchEvent(stage, "touchstart", 300, 200);
    touchEvent(stage, "touchmove", 280, 200); // 20 px: locks, but settles back
    touchEvent(stage, "touchend", 280, 200);
    const firstSettle = captured.find((c) => c.target === current)!;
    expect(firstSettle).toBeDefined();

    // Simulate the settle having progressed: the painted frame is mid-flight.
    current.style.transform = "translate3d(-30px, 0, 0) scale(1)";
    current.style.opacity = "0.9";
    const neighborEl = neighbor()!;
    neighborEl.style.transform = "translate3d(350px, 0, 0) scale(0.99)";
    onPeek.mockClear();

    // A second finger grabs the page: freeze, cancel, keep the peek mounted.
    touchEvent(stage, "touchstart", 280, 200);
    expect(firstSettle.animation.cancel).toHaveBeenCalled();
    expect(current.style.transform).toContain("-30px"); // no snap back to rest
    expect(onPeek).not.toHaveBeenCalledWith(null);

    // The page tracks the finger 1:1 from the frozen position.
    touchEvent(stage, "touchmove", 290, 200); // +10 px of travel
    expect(current.style.transform).toContain("-20px");
    expect(neighborEl.style.transform).toContain("360px"); // 350 + 10, 1:1 too

    // Letting go short settles back on the S-curve; no commit from the grab.
    touchEvent(stage, "touchend", 290, 200);
    expect(onCommit).not.toHaveBeenCalled();
    const resettle = captured.filter((c) => c.target === current).pop()!;
    expect(resettle.options.easing).toBe(SWIPE_SETTLE_EASING);
  });

  it("does not commit when a mid-settle grab is released without dragging", () => {
    const { onCommit, stage, current } = setup();
    touchEvent(stage, "touchstart", 300, 200);
    touchEvent(stage, "touchmove", 280, 200);
    touchEvent(stage, "touchend", 280, 200);
    expect(captured.some((c) => c.target === current)).toBe(true);

    current.style.transform = "translate3d(-30px, 0, 0) scale(1)";
    touchEvent(stage, "touchstart", 280, 200);
    touchEvent(stage, "touchend", 280, 200); // no move at all

    expect(onCommit).not.toHaveBeenCalled();
    const resettle = captured.filter((c) => c.target === current).pop()!;
    expect(resettle.options.easing).toBe(SWIPE_SETTLE_EASING);
    expect(String(resettle.frames[0].transform)).toContain("-30px"); // from the frozen frame
  });

  it("does not commit when a grabbed page is dragged back toward rest", () => {
    const { onCommit, stage, current } = setup({ canGoPrevious: true });
    touchEvent(stage, "touchstart", 300, 200);
    touchEvent(stage, "touchmove", 280, 200);
    touchEvent(stage, "touchend", 280, 200);
    current.style.transform = "translate3d(-120px, 0, 0) scale(1)";
    touchEvent(stage, "touchstart", 200, 200);
    touchEvent(stage, "touchmove", 270, 200); // 70 px back; the page still sits at -50
    touchEvent(stage, "touchend", 270, 200);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("clears a frozen page when the next gesture scrolls vertically", () => {
    const { stage, current } = setup();
    touchEvent(stage, "touchstart", 300, 200);
    touchEvent(stage, "touchmove", 280, 200);
    touchEvent(stage, "touchend", 280, 200);
    current.style.transform = "translate3d(-16px, 0, 0) scale(1)";
    touchEvent(stage, "touchstart", 280, 200);
    touchEvent(stage, "touchmove", 281, 240);
    touchEvent(stage, "touchend", 281, 240);
    expect(current.style.transform).toBe("");
  });

  it("leaves the dock wrap untouched when no tab is in reach", () => {
    // Count transform/opacity writes on an element's inline style, synchronously.
    const countStyleWrites = (el: HTMLElement) => {
      const real = el.style;
      const writes: string[] = [];
      const proxy = new Proxy(real, {
        get(target, prop) {
          const value = Reflect.get(target, prop);
          return typeof value === "function" ? value.bind(target) : value;
        },
        set(target, prop, value) {
          if (prop === "transform" || prop === "opacity") writes.push(String(prop));
          return Reflect.set(target, prop, value);
        },
      });
      Object.defineProperty(el, "style", { configurable: true, get: () => proxy });
      return writes;
    };

    const { stage, dockWrap } = setup({ canGoNext: false, canGoPrevious: false });
    const writes = countStyleWrites(dockWrap);
    touchEvent(stage, "touchstart", 300, 200);
    touchEvent(stage, "touchmove", 280, 200);
    touchEvent(stage, "touchmove", 260, 200);
    touchEvent(stage, "touchmove", 240, 200);
    expect(writes).toEqual([]);

    // Positive control: with a tab in reach the dip is painted.
    const reach = setup();
    const reachWrites = countStyleWrites(reach.dockWrap);
    touchEvent(reach.stage, "touchstart", 300, 200);
    touchEvent(reach.stage, "touchmove", 280, 200);
    expect(reachWrites.length).toBeGreaterThan(0);
  });
});

/* ---------- the pager canvas stylesheet ---------- */

describe("tab swipe canvas stylesheet", () => {
  const css = readFileSync(resolve(__dirname, "../src/components/motion/tabSwipeCanvas.css"), "utf8");
  const hook = readFileSync(resolve(__dirname, "../src/components/motion/useInteractiveTabSwipe.ts"), "utf8");

  it("is imported by the hook", () => {
    expect(hook).toMatch(/import\s+"\.\/tabSwipeCanvas\.css"/);
  });

  it("keeps the peeking neighbor on the shared ground instead of an opaque canvas slab", () => {
    const rule = /\.mike-pager-neighbor\s*\{([^}]+)\}/.exec(css)?.[1] ?? "";
    expect(rule).toContain("background: transparent");
    expect(rule).not.toContain("var(--mike-canvas)");
  });

  it("unifies the tab roots inside the neighbor and promotes the moving pages only during a drag", () => {
    expect(css).toMatch(/\.mike-pager-neighbor :is\([^)]*\.mike-today[^)]*\)\s*\{[^}]*background: transparent/);
    expect(css).toMatch(/\.mike-pager-stage\[data-tab-swipe-active\] \.mike-pager-current,[\s\S]*?will-change: transform, opacity/);
  });
});
