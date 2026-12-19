import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SlideStackView } from "../src/components/motion/SlideStackView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class TestAnimation extends EventTarget {
  playState: AnimationPlayState = "running";
  cancel = vi.fn(() => {
    this.playState = "idle";
    this.dispatchEvent(new Event("cancel"));
  });
  finish() {
    this.playState = "finished";
    this.dispatchEvent(new Event("finish"));
  }
}

function makeTouchEvent(
  type: "touchstart" | "touchmove" | "touchend" | "touchcancel",
  touches: Array<{ id: number; x: number; y: number }>,
  changedTouches = touches,
) {
  const toList = (items: Array<{ id: number; x: number; y: number }>) =>
    items.map((t) => ({ identifier: t.id, clientX: t.x, clientY: t.y }));
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, {
    touches: toList(touches),
    changedTouches: toList(changedTouches),
  });
  return event;
}

describe("SlideStackView swipe-back continuity", () => {
  let root: Root | undefined;
  let host: HTMLDivElement;
  let animate: ReturnType<typeof vi.fn>;
  let animations: TestAnimation[];
  let previousAnimate: PropertyDescriptor | undefined;
  const originalMatchMedia = window.matchMedia;

  const setReducedMotion = (matches: boolean) => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: matches && query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  };

  beforeEach(() => {
    setReducedMotion(false);
    window.innerWidth = 400;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    animations = [];
    animate = vi.fn(function (this: HTMLElement, _frames: Keyframe[], _options: KeyframeAnimationOptions) {
      const animation = new TestAnimation();
      animations.push(animation);
      return animation;
    });
    previousAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");
    Object.defineProperty(HTMLElement.prototype, "animate", { value: animate, configurable: true });
  });

  afterEach(() => {
    act(() => root?.unmount());
    host.remove();
    if (previousAnimate) Object.defineProperty(HTMLElement.prototype, "animate", previousAnimate);
    else Reflect.deleteProperty(HTMLElement.prototype, "animate");
    window.matchMedia = originalMatchMedia;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("continues outgoing pane rightward on commit instead of jumping back to 16%", () => {
    const onBack = vi.fn();
    const renderView = (viewKey: string, isChild: boolean) =>
      act(() =>
        root!.render(
          <SlideStackView viewKey={viewKey} isChild={isChild} onBack={onBack}>
            <div>{viewKey}</div>
          </SlideStackView>,
        ),
      );

    renderView("child", true);
    const pane = host.querySelector<HTMLElement>(".mike-slide-pane")!;

    act(() => {
      pane.dispatchEvent(makeTouchEvent("touchstart", [{ id: 1, x: 10, y: 120 }]));
      pane.dispatchEvent(makeTouchEvent("touchmove", [{ id: 1, x: 190, y: 120 }])); // dx = 180px
    });
    expect(pane.style.transform).toBe("translate3d(180.0px, 0, 0)");

    act(() => {
      pane.dispatchEvent(makeTouchEvent("touchend", [], [{ id: 1, x: 190, y: 120 }]));
    });
    expect(onBack).toHaveBeenCalledTimes(1);

    renderView("root", false);
    const outgoing = host.querySelector<HTMLElement>(".mike-blend-outgoing")!;
    expect(animate).toHaveBeenCalledTimes(2);
    expect(animate.mock.contexts).toEqual([pane, outgoing]);

    const [incomingFrames] = animate.mock.calls[0] as [Keyframe[]];
    const [outgoingFrames] = animate.mock.calls[1] as [Keyframe[]];
    expect(outgoingFrames[0].transform).toBe("translate3d(180.0px, 0, 0) scale(1)");
    expect(outgoingFrames[1].transform).toBe("translate3d(244.0px, 0, 0) scale(0.985)");
    expect(incomingFrames[0].transform).toBe("translate3d(-35.2px, 0, 0) scale(0.985)");
    expect(incomingFrames[1].transform).toBe("translate3d(0, 0, 0) scale(1)");
  });

  it("resumes from computed transform when grabbed mid-settle and settles back on cancel", () => {
    const onBack = vi.fn();
    let clock = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    act(() =>
      root!.render(
        <SlideStackView viewKey="child" isChild onBack={onBack}>
          <div>child</div>
        </SlideStackView>,
      ),
    );
    const pane = host.querySelector<HTMLElement>(".mike-slide-pane")!;

    // First drag below commit threshold triggers settle animation.
    act(() => {
      pane.dispatchEvent(makeTouchEvent("touchstart", [{ id: 1, x: 10, y: 120 }]));
      clock = 1_400;
      pane.dispatchEvent(makeTouchEvent("touchmove", [{ id: 1, x: 90, y: 120 }]));
      pane.dispatchEvent(makeTouchEvent("touchend", [], [{ id: 1, x: 90, y: 120 }]));
    });
    expect(onBack).not.toHaveBeenCalled();
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animations[0].playState).toBe("running");

    // Simulate browser reporting the pane mid-settle at tx = 50px.
    const origGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((target, pseudo) => {
      const style = origGetComputedStyle(target, pseudo);
      if (target === pane) {
        return new Proxy(style, {
          get(obj, prop) {
            if (prop === "transform") return "matrix(1, 0, 0, 1, 50, 0)";
            const value = Reflect.get(obj, prop);
            return typeof value === "function" ? value.bind(obj) : value;
          },
        });
      }
      return style;
    });

    act(() => {
      clock = 1_500;
      pane.dispatchEvent(makeTouchEvent("touchstart", [{ id: 2, x: 10, y: 120 }]));
    });
    expect(animations[0].cancel).toHaveBeenCalledTimes(1);
    expect(pane.style.transform).toBe("translate3d(50.0px, 0, 0)");

    // Non-matching finger lift is ignored.
    act(() => {
      pane.dispatchEvent(makeTouchEvent("touchend", [{ id: 2, x: 10, y: 120 }], [{ id: 9, x: 10, y: 120 }]));
    });
    expect(animate).toHaveBeenCalledTimes(1);

    act(() => {
      clock = 1_900;
      pane.dispatchEvent(makeTouchEvent("touchmove", [{ id: 2, x: 40, y: 120 }]));
    });
    expect(pane.style.transform).toBe("translate3d(80.0px, 0, 0)");

    act(() => {
      pane.dispatchEvent(makeTouchEvent("touchcancel", [], [{ id: 2, x: 40, y: 120 }]));
    });
    expect(animate).toHaveBeenCalledTimes(2);
    const [settleFrames] = animate.mock.calls[1] as [Keyframe[]];
    expect(settleFrames[0].transform).toBe("translate3d(80.0px, 0, 0) scale(1)");
    expect(settleFrames[1].transform).toBe("translate3d(0, 0, 0) scale(1)");
  });

  it("settles back cleanly if onBack does not change viewKey", () => {
    vi.useFakeTimers();
    const onBack = vi.fn();
    act(() =>
      root!.render(
        <SlideStackView viewKey="child" isChild onBack={onBack}>
          <div>child</div>
        </SlideStackView>,
      ),
    );
    const pane = host.querySelector<HTMLElement>(".mike-slide-pane")!;

    act(() => {
      pane.dispatchEvent(makeTouchEvent("touchstart", [{ id: 1, x: 10, y: 120 }]));
      pane.dispatchEvent(makeTouchEvent("touchmove", [{ id: 1, x: 190, y: 120 }]));
      pane.dispatchEvent(makeTouchEvent("touchend", [], [{ id: 1, x: 190, y: 120 }]));
    });
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(pane.style.transform).toBe("translate3d(180.0px, 0, 0)");

    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(pane.style.transform).toBe("");
    expect(animate).toHaveBeenCalledTimes(1);
    const [settleFrames] = animate.mock.calls[0] as [Keyframe[]];
    expect(settleFrames[0].transform).toBe("translate3d(180.0px, 0, 0) scale(1)");
  });

  it("disables edge drag and skips settle animation under reduced motion", () => {
    setReducedMotion(true);
    const onBack = vi.fn();
    act(() =>
      root!.render(
        <SlideStackView viewKey="child" isChild onBack={onBack}>
          <div>child</div>
        </SlideStackView>,
      ),
    );
    const pane = host.querySelector<HTMLElement>(".mike-slide-pane")!;

    act(() => {
      pane.dispatchEvent(makeTouchEvent("touchstart", [{ id: 1, x: 10, y: 120 }]));
      pane.dispatchEvent(makeTouchEvent("touchmove", [{ id: 1, x: 200, y: 120 }]));
      pane.dispatchEvent(makeTouchEvent("touchend", [], [{ id: 1, x: 200, y: 120 }]));
    });
    expect(pane.style.transform).toBe("");
    expect(onBack).not.toHaveBeenCalled();
    expect(animate).not.toHaveBeenCalled();
  });
});
