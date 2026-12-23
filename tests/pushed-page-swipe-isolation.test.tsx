import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useInteractiveTabSwipe } from "../src/components/motion/useInteractiveTabSwipe";
import { PushedPage } from "../src/components/ui/PushedPage";

/* A pushed page is a portal, and React bubbles events through portals: a swipe on it must never reach the
 * tab pager behind it (which used to change tab, dropping a swipe back from Sleep Details on Today). */

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

const commit = vi.fn();
const edgeBack = vi.fn();
const dragStart = vi.fn();
const peek = vi.fn();

function Pager({ edge }: { edge: boolean }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<HTMLDivElement>(null);
  const neighborRef = useRef<HTMLDivElement>(null);
  const dockWrapRef = useRef<HTMLDivElement>(null);
  const swipe = useInteractiveTabSwipe({
    enabled: !edge, edgeBackEnabled: edge, canGoPrevious: true, canGoNext: true, reduced: false,
    stageRef, currentRef, neighborRef, dockWrapRef,
    onDragStart: dragStart, onNeighborPeek: peek, onCommitSwipe: commit, onCommitEdgeBack: edgeBack,
  });
  return createElement("div", swipe,
    createElement("div", { ref: stageRef }, createElement("div", { ref: currentRef }, "tab")),
    createElement(PushedPage, { open: true, onClose: () => undefined, children: createElement("p", { "data-testid": "page" }, "page") }));
}

function touch(el: Element, type: string, x: number) {
  const point = { identifier: 1, clientX: x, clientY: 300 };
  act(() => {
    el.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
      touches: type === "touchend" ? [] : [point], changedTouches: [point],
    }));
  });
}

describe("swiping on a pushed page", () => {
  for (const [name, edge, from] of [["from the left edge", false, 12], ["across the page", false, 120], ["with edge back on", true, 12]] as const) {
    it(`leaves the screen behind alone (${name})`, () => {
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
      vi.clearAllMocks();
      const host = document.createElement("div");
      document.body.appendChild(host);
      root = createRoot(host);
      act(() => root!.render(createElement(Pager, { edge })));
      const page = document.body.querySelector('[data-testid="page"]')!;
      touch(page, "touchstart", from);
      touch(page, "touchmove", from + 40);
      touch(page, "touchmove", from + 220);
      touch(page, "touchend", from + 220);
      expect(dragStart).not.toHaveBeenCalled();
      expect(peek).not.toHaveBeenCalledWith("previous");
      expect(commit).not.toHaveBeenCalled();
      expect(edgeBack).not.toHaveBeenCalled();
    });
  }
});

describe("PushedPage touch isolation", () => {
  it("keeps touches from any ancestor handler, not only the tab pager", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const heard = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(createElement("div", { onTouchStart: heard, onTouchMove: heard, onTouchEnd: heard, onTouchCancel: heard },
      createElement(PushedPage, { open: true, onClose: () => undefined, children: createElement("p", { "data-testid": "page" }, "page") }))));
    const page = document.body.querySelector('[data-testid="page"]')!;
    for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"]) touch(page, type, 12);
    expect(heard).not.toHaveBeenCalled();
  });
});

describe("PushedPage edge swipe under real touch", () => {
  const move = (from: number, dx: number, dy: number) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(createElement(PushedPage, { open: true, onClose: () => undefined, children: createElement("p", { "data-testid": "page" }, "page") })));
    const page = document.body.querySelector('[data-testid="page"]')!;
    const fire = (type: string, x: number, y: number) => {
      const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches: [{ identifier: 1, clientX: x, clientY: y }] });
      act(() => { page.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    fire("touchstart", from, 300);
    return fire("touchmove", from + dx, 300 + dy);
  };

  // Without this the page's scroller takes the pan, the browser cancels the pointer and the swipe dies.
  it("keeps a rightward pan from the edge", () => expect(move(12, 20, 4)).toBe(true));
  it("leaves a vertical scroll from the edge", () => expect(move(12, 4, 20)).toBe(false));
  it("leaves a pan that starts inside the page", () => expect(move(120, 20, 4)).toBe(false));
});

