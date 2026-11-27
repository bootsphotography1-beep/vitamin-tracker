import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RouteBlend } from "../src/components/motion/RouteBlend";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class TestAnimation extends EventTarget {
  playState = "idle";

  cancel() {
    this.dispatchEvent(new Event("cancel"));
  }
}

function mountBlend(deferred = false) {
  const host = document.createElement("div");
  const root = createRoot(host);
  const paneRef = createRef<HTMLDivElement>();
  const blend = createRef<RouteBlend>();
  const animations: TestAnimation[] = [];
  const animate = vi.fn(function (this: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) {
    const animation = new TestAnimation();
    animations.push(animation);
    return animation;
  });
  const previous = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");
  Object.defineProperty(HTMLElement.prototype, "animate", { value: animate, configurable: true });
  document.body.append(host);

  return {
    host,
    blend,
    animate,
    animations,
    show: (name: string, enabled = true) => act(() => root.render(
      <RouteBlend ref={blend} className="page-motion-clip" routeKey={name} direction={deferred ? undefined : 1} enabled={enabled} paneRef={paneRef}>
        <div ref={paneRef} className="page-content" id="route" data-testid="route" role="group" aria-label={name}>
          <h1 id="route-heading" data-testid="route-heading">{name}</h1>
          <button aria-labelledby="route-heading">Continue</button>
        </div>
      </RouteBlend>,
    )),
    close: () => {
      act(() => root.unmount());
      host.remove();
      if (previous) Object.defineProperty(HTMLElement.prototype, "animate", previous);
      else Reflect.deleteProperty(HTMLElement.prototype, "animate");
    },
  };
}

let mounted: ReturnType<typeof mountBlend> | undefined;

afterEach(() => mounted?.close());

describe("Mike route cross-blend", () => {
  it("snapshots the real outgoing route without duplicate selectors and removes it on finish", () => {
    mounted = mountBlend();
    mounted.show("Diary");
    mounted.show("Eat better");

    const outgoing = mounted.host.querySelector(".mike-blend-outgoing")!;
    const incoming = mounted.host.querySelector("#route")!;
    expect(outgoing.hasAttribute("inert")).toBe(true);
    expect(outgoing.getAttribute("aria-hidden")).toBe("true");
    expect(outgoing.querySelector("[id], [data-testid], [role], [aria-label], [aria-labelledby]")).toBeNull();
    expect(outgoing.querySelector("h1")?.textContent).toBe("Diary");
    expect(incoming.querySelector("h1")?.textContent).toBe("Eat better");
    expect(mounted.animate.mock.contexts).toEqual([incoming, outgoing]);
    expect(mounted.animate.mock.calls.map(([frames, options]) => [frames.map((frame) => frame.opacity), options.duration])).toEqual([
      [[0, 1], 340], [[1, 0], 320],
    ]);

    mounted.animations[1].dispatchEvent(new Event("finish"));
    expect(mounted.host.querySelector(".mike-blend-outgoing")).toBeNull();
  });

  it("drops obsolete snapshots on cancellation and skips motion with the preference set", () => {
    mounted = mountBlend();
    mounted.show("Diary");
    mounted.show("Nutrients");
    mounted.animations[1].cancel();
    expect(mounted.host.querySelector(".mike-blend-outgoing")).toBeNull();
    mounted.show("You");
    expect(mounted.host.querySelector(".mike-blend-outgoing h1")?.textContent).toBe("Nutrients");
    mounted.show("You", false);
    mounted.show("Diary", false);
    expect(mounted.animate).toHaveBeenCalledTimes(4);
    expect(mounted.host.querySelector(".mike-blend-outgoing")).toBeNull();
  });

  it("keeps the old page visible while a lazy route mounts", () => {
    mounted = mountBlend(true);
    mounted.show("Diary");
    mounted.show("Nutrients");
    const outgoing = mounted.host.querySelector(".mike-blend-outgoing")!;
    expect(outgoing.querySelector("h1")?.textContent).toBe("Diary");
    expect(mounted.animate).not.toHaveBeenCalled();
    act(() => mounted?.blend.current?.play(1));
    expect(mounted.animate).toHaveBeenCalledTimes(2);
    expect(mounted.host.querySelector(".mike-blend-outgoing")).toBe(outgoing);
  });
});
