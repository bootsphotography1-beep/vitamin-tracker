import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppStateProvider, useAppState, type AppState } from "../src/state/AppStateContext";
import { AddFoodSheet } from "../src/components/AddFoodSheet";

/* Focused regressions for the AddFoodSheet left-edge swipe-back release:
 * the pane must release from the finger position on commit and cancel, a running
 * push/pop or settle animation must not override an active drag, and a velocity
 * sampled before the finger rested must not commit the swipe. */

interface FakeAnimation {
  cancel: ReturnType<typeof vi.fn>;
  listeners: Map<string, Set<() => void>>;
  addEventListener: (type: string, cb: () => void) => void;
  fire: (type: string) => void;
}

interface CapturedAnim {
  target: HTMLElement;
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
  anim: FakeAnimation;
}

function makeFakeAnimation(): FakeAnimation {
  const listeners = new Map<string, Set<() => void>>();
  return {
    cancel: vi.fn(),
    listeners,
    addEventListener: (type, cb) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(cb);
    },
    fire: (type) => {
      listeners.get(type)?.forEach((cb) => cb());
    },
  };
}

function renderInto(node: React.ReactNode): { host: HTMLElement; root: Root; unmount: () => void } {
  const env = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prev = env.IS_REACT_ACT_ENVIRONMENT;
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  return {
    host,
    root,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
      env.IS_REACT_ACT_ENVIRONMENT = prev;
    },
  };
}

const captured: CapturedAnim[] = [];
const origAnimate = HTMLElement.prototype.animate;
let timeOffset = 0;

beforeEach(() => {
  captured.length = 0;
  timeOffset = 0;
  const realNow = performance.now.bind(performance);
  vi.spyOn(performance, "now").mockImplementation(() => realNow() + timeOffset);
  HTMLElement.prototype.animate = function (this: HTMLElement, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) {
    const anim = makeFakeAnimation();
    captured.push({
      target: this,
      keyframes: (keyframes ?? []) as Keyframe[],
      options: (typeof options === "object" && options !== null ? options : {}) as KeyframeAnimationOptions,
      anim,
    });
    return anim as unknown as Animation;
  } as unknown as typeof HTMLElement.prototype.animate;
});

afterEach(() => {
  vi.restoreAllMocks();
  if (origAnimate) HTMLElement.prototype.animate = origAnimate;
  else delete (HTMLElement.prototype as { animate?: unknown }).animate;
});

type TouchPoint = { identifier: number; clientX: number; clientY: number };

function fireTouch(target: HTMLElement, type: string, touches: TouchPoint[], changedTouches: TouchPoint[] = touches) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as unknown as Record<string, unknown>;
  event.touches = touches;
  event.changedTouches = changedTouches;
  target.dispatchEvent(event as unknown as Event);
}

const at = (x: number, y = 300): TouchPoint[] => [{ identifier: 1, clientX: x, clientY: y }];

function setup() {
  let app: AppState | undefined;
  let send: ReturnType<typeof useAppState>["dispatch"] | undefined;
  function Harness() {
    const ctx = useAppState();
    app = ctx.state;
    send = ctx.dispatch;
    const open = ctx.state.search.open || ctx.state.customOpen || (ctx.state.portion != null && !ctx.state.portion.entryId);
    return createElement(AddFoodSheet, { open });
  }
  const { host, unmount } = renderInto(createElement(AppStateProvider, null, createElement(Harness)));
  act(() => {
    send!({ type: "openSearch", meal: "breakfast" });
    send!({ type: "setSearchQuery", query: "banana" });
    send!({ type: "openPortion", target: { foodId: "banana", meal: "breakfast" } });
  });
  const sheet = host.querySelector("[data-testid='mike-add-sheet']") as HTMLElement;
  const body = host.querySelector(".mike-add-sheet-body") as HTMLElement;
  captured.length = 0;
  return { unmount, sheet, body, getApp: () => app! };
}

const bodyAnims = (body: HTMLElement) => captured.filter((c) => c.target === body);
const sheetWidth = (sheet: HTMLElement) => sheet.clientWidth || window.innerWidth || 390;

describe("AddFoodSheet edge-back release", () => {
  it("settles an interrupted drag even when the second finger never moves", () => {
    const { unmount, sheet, body, getApp } = setup();
    act(() => {
      fireTouch(sheet, "touchstart", at(5));
      fireTouch(sheet, "touchmove", at(78));
      fireTouch(sheet, "touchstart", [...at(78), { identifier: 2, clientX: 110, clientY: 330 }]);
      fireTouch(sheet, "touchend", [], at(78));
    });
    expect(getApp().portion).not.toBeNull();
    expect(body.style.transform).toBe("");
    expect(bodyAnims(body).pop()?.keyframes[0].transform).toBe("translate3d(73.0px, 0, 0)");
    unmount();
  });

  it("settles back from the finger position when released below the commit threshold", () => {
    const { unmount, sheet, body, getApp } = setup();
    act(() => {
      fireTouch(sheet, "touchstart", at(12));
      fireTouch(sheet, "touchmove", at(112, 305)); // dx = 100px
      timeOffset += 200; // finger rested: the sampled velocity is stale
      fireTouch(sheet, "touchend", [], at(112, 305));
    });

    expect(getApp().portion).not.toBeNull();
    expect(getApp().search.open).toBe(false);

    const settle = bodyAnims(body).pop();
    expect(settle).toBeDefined();
    expect(settle!.keyframes[0].transform).toBe("translate3d(100.0px, 0, 0)");
    expect(settle!.keyframes[1].transform).toBe("translate3d(0, 0, 0)");
    expect(settle!.options.duration).toBe(240);
    expect(body.style.transform).toBe("");
    expect(body.style.opacity).toBe("");
    unmount();
  });

  it("commits with the pop animation releasing from the finger position, not a fixed offset", () => {
    const { unmount, sheet, body, getApp } = setup();
    act(() => {
      fireTouch(sheet, "touchstart", at(12));
      fireTouch(sheet, "touchmove", at(212, 305)); // dx = 200px, fast fling
      fireTouch(sheet, "touchend", [], at(212, 305)); // fresh velocity -> commit
    });

    expect(getApp().portion).toBeNull();
    expect(getApp().search.open).toBe(true);
    expect(getApp().search.query).toBe("banana");

    const pop = bodyAnims(body).pop();
    expect(pop).toBeDefined();
    const width = sheetWidth(sheet);
    const expectedX = -0.18 * width * (1 - 200 / width);
    const match = /translate3d\((-?[\d.]+)px/.exec(String(pop!.keyframes[0].transform));
    expect(match).not.toBeNull();
    expect(Number(match![1])).toBeCloseTo(expectedX, 1);
    expect(String(pop!.keyframes[0].transform)).not.toContain("-18%");
    expect(pop!.options.duration).toBeGreaterThanOrEqual(150);
    expect(pop!.options.duration).toBeLessThanOrEqual(280);
    unmount();
  });

  it("does not commit on a stale velocity when the finger rested before release", () => {
    const { unmount, sheet, body, getApp } = setup();
    act(() => {
      fireTouch(sheet, "touchstart", at(12));
      fireTouch(sheet, "touchmove", at(212, 305)); // same fast fling as the commit test
      timeOffset += 200; // ...but the finger rested >120ms before the release
      fireTouch(sheet, "touchend", [], at(212, 305));
    });

    expect(getApp().portion).not.toBeNull();
    expect(getApp().search.open).toBe(false);

    const settle = bodyAnims(body).pop();
    expect(settle).toBeDefined();
    expect(settle!.keyframes[0].transform).toBe("translate3d(200.0px, 0, 0)");
    unmount();
  });

  it("cancels a running settle when a new drag starts and the drag keeps the pane", () => {
    const { unmount, sheet, body } = setup();
    // First drag: released below threshold -> settle animation A starts.
    act(() => {
      fireTouch(sheet, "touchstart", at(12));
      fireTouch(sheet, "touchmove", at(112, 305));
      timeOffset += 200;
      fireTouch(sheet, "touchend", [], at(112, 305));
    });
    const settleA = bodyAnims(body).pop();
    expect(settleA).toBeDefined();

    // Second drag starts while A is still running: A must be cancelled so it
    // cannot override the drag's inline transform.
    act(() => {
      fireTouch(sheet, "touchstart", at(12));
      fireTouch(sheet, "touchmove", at(52, 305)); // dx = 40px -> activates
    });
    expect(settleA!.anim.cancel).toHaveBeenCalled();
    expect(body.style.transform).toBe("translate3d(40.0px, 0, 0)");

    // A late cancel event from A must not wipe the new drag's inline transform.
    act(() => {
      settleA!.anim.fire("cancel");
    });
    expect(body.style.transform).toBe("translate3d(40.0px, 0, 0)");
    unmount();
  });
});
