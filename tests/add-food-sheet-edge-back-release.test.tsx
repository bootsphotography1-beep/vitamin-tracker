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
  });
  act(() => {
    send!({ type: "openPortion", target: { foodId: "banana", meal: "breakfast" } });
  });
  const sheet = host.querySelector("[data-testid='mike-add-sheet']") as HTMLElement;
  // The page that follows the finger is the whole scroller (with the footer beside it).
  const body = host.querySelector(".mike-add-sheet-scroll") as HTMLElement;
  captured.length = 0;
  return { unmount, sheet, body, getApp: () => app!, dispatch: send!, host };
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

  it("uncovers the results while the finger is down, with the footer on the page", () => {
    const { unmount, sheet, body } = setup();
    const footer = sheet.querySelector(".mike-add-sheet-footer") as HTMLElement;
    act(() => {
      fireTouch(sheet, "touchstart", at(12));
      fireTouch(sheet, "touchmove", at(112, 305));
    });
    const under = sheet.querySelector(".mike-sheet-under") as HTMLElement;
    expect(under).not.toBeNull();
    expect(under.getAttribute("data-sheet-route")).toBe("search");
    expect(under.hasAttribute("inert")).toBe(true);
    expect(under.getAttribute("aria-hidden")).toBe("true");
    expect(under.querySelector("[id], [data-testid], [role='dialog']")).toBeNull();
    expect(body.style.transform).toBe("translate3d(100.0px, 0, 0)");
    expect(footer.style.transform).toBe("translate3d(100.0px, 0, 0)");
    // Let go early: everything the drag wrote is gone once the page is back.
    act(() => {
      timeOffset += 200;
      fireTouch(sheet, "touchend", [], at(112, 305));
      bodyAnims(body).pop()!.anim.fire("finish");
    });
    expect(sheet.querySelector(".mike-sheet-under")).toBeNull();
    expect(sheet.hasAttribute("data-swiping")).toBe(false);
    for (const el of [sheet, body, footer]) expect(el.style.transform).toBe("");
    unmount();
  });

  it("carries on from the finger to the edge, then shows the results with nothing left over", () => {
    const { unmount, sheet, body, getApp } = setup();
    act(() => {
      fireTouch(sheet, "touchstart", at(12));
      fireTouch(sheet, "touchmove", at(212, 305)); // dx = 200px, fast fling
      fireTouch(sheet, "touchend", [], at(212, 305)); // fresh velocity -> commit
    });
    const width = sheetWidth(sheet);
    const out = bodyAnims(body).pop()!;
    expect(out.keyframes[0].transform).toBe("translate3d(200.0px, 0, 0)");
    expect(out.keyframes[1].transform).toBe(`translate3d(${width.toFixed(1)}px, 0, 0)`);
    expect(out.options.duration).toBeGreaterThanOrEqual(150);
    expect(out.options.duration).toBeLessThanOrEqual(280);
    // The route changes only when the page has gone, so the old page never blinks back.
    expect(getApp().portion).not.toBeNull();
    captured.length = 0;
    act(() => out.anim.fire("finish"));
    expect(getApp().portion).toBeNull();
    expect(getApp().search).toMatchObject({ open: true, query: "banana", returned: true });
    expect(body.style.transform).toBe("");
    // No second animation on top of the one the finger drove.
    expect(captured.filter((c) => sheet.contains(c.target))).toHaveLength(0);
    expect(body.hasAttribute("data-returned")).toBe(true);
    unmount();
  });

  it("stays closed when a link leaves the sheet while the page is still going", () => {
    const { unmount, sheet, body, getApp, dispatch } = setup();
    act(() => {
      fireTouch(sheet, "touchstart", at(12));
      fireTouch(sheet, "touchmove", at(212, 305));
      fireTouch(sheet, "touchend", [], at(212, 305));
    });
    const out = bodyAnims(body).pop()!;
    act(() => dispatch({ type: "navigate", view: "nutrients", immediate: true }));
    act(() => out.anim.fire("finish"));
    expect(getApp().search.open).toBe(false);
    expect(getApp().portion).toBeNull();
    expect(getApp().view).toBe("nutrients");
    unmount();
  });

  it("drops a drag whose page was replaced under the finger", () => {
    const { unmount, sheet, body, getApp, dispatch } = setup();
    act(() => {
      fireTouch(sheet, "touchstart", at(12));
      fireTouch(sheet, "touchmove", at(112, 305));
    });
    act(() => dispatch({ type: "backToSearch" }));
    act(() => {
      fireTouch(sheet, "touchmove", at(212, 305));
      fireTouch(sheet, "touchend", [], at(212, 305));
    });
    expect(body.style.transform).toBe("");
    expect(getApp().search.open).toBe(true);
    unmount();
  });

  it("swipes the search sheet itself off Today and leaves nothing behind", async () => {
    const { unmount, sheet, getApp, dispatch, host } = setup();
    act(() => dispatch({ type: "backToSearch" }));
    // Let the rise finish: the sheet's own transform belongs to it until then.
    await act(() => new Promise((done) => setTimeout(done, 620)));
    expect(sheet.className).not.toContain("is-entering");
    const scrim = sheet.previousElementSibling as HTMLElement;
    act(() => {
      fireTouch(sheet, "touchstart", at(6));
      fireTouch(sheet, "touchmove", at(206, 305));
    });
    expect(sheet.style.transform).toBe("translate3d(200.0px, 0, 0)");
    expect(Number(scrim.style.opacity)).toBeLessThan(1);
    act(() => fireTouch(sheet, "touchend", [], at(206, 305)));
    act(() => captured.filter((c) => c.target === sheet).pop()!.anim.fire("finish"));
    expect(getApp().search.open).toBe(false);
    expect(host.querySelector("[data-testid='mike-add-sheet']")).toBeNull();
    unmount();
  });

  it("ignores touches that React bubbles from a portal outside the sheet", () => {
    const { unmount, sheet, body, getApp } = setup();
    const outside = document.createElement("div");
    document.body.appendChild(outside);
    act(() => {
      fireTouch(outside, "touchstart", at(6));
      fireTouch(outside, "touchmove", at(206, 305));
    });
    expect(body.style.transform).toBe("");
    expect(sheet.hasAttribute("data-swiping")).toBe(false);
    expect(getApp().portion).not.toBeNull();
    outside.remove();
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
