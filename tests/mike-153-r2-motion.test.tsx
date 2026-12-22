/* Build 153 round 2 · motion polish.
 *  1. The diary row's Delete button fades and scales in and out with the swipe instead of popping in.
 *  2. A page swipe between tabs moves the dock's pill, icons and labels part way to the next tab, and the two labels
 *     crossfade in proportion to the swipe (target: the iOS 26 Liquid Glass tab bar reference). */
import { act, createElement, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REVEAL_SETTLE_MS, SwipeableFoodRow, deleteRevealProgress, deleteRevealStyle, revealSettleEase } from "../src/components/SwipeableFoodRow";
import {
  beginDockSwipe,
  clearDockSwipe,
  dockSwipeFrame,
  isDockSwiping,
  paintDockSwipe,
  planDockSwipe,
  type DockTabMetrics,
} from "../src/components/motion/dockSwipeFollow";
import { useInteractiveTabSwipe } from "../src/components/motion/useInteractiveTabSwipe";
import { appCss } from "./cssSection";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const chromeCss = readFileSync(resolve(__dirname, "../src/styles/bone-mono/chrome.css"), "utf8");

function touchEvent(el: Element, type: "touchstart" | "touchmove" | "touchend" | "touchcancel", x: number, y: number) {
  const touch = { identifier: 1, target: el, clientX: x, clientY: y } as unknown as Touch;
  const event = new Event(type, { bubbles: true, cancelable: true }) as unknown as TouchEvent;
  Object.defineProperty(event, "touches", { value: type === "touchend" || type === "touchcancel" ? [] : [touch] });
  Object.defineProperty(event, "changedTouches", { value: [touch] });
  act(() => {
    el.dispatchEvent(event);
  });
}

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
  vi.useRealTimers();
});

function mount(element: ReturnType<typeof createElement>) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(element));
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  return host;
}

/* ---------- 1 · the Delete button follows the swipe ---------- */

describe("swipe to delete: the Delete button fades and scales with the swipe", () => {
  it("maps the row offset to a 0–1 reveal, capped at the reveal width", () => {
    expect(deleteRevealProgress(0)).toBe(0);
    expect(deleteRevealProgress(-44)).toBe(0.5);
    expect(deleteRevealProgress(-88)).toBe(1);
    expect(deleteRevealProgress(-200)).toBe(1);
    expect(deleteRevealProgress(Number.NaN)).toBe(0);
  });

  it("is hidden and small when closed, full when revealed, and grows steadily in between", () => {
    expect(deleteRevealStyle(0)).toEqual({ opacity: 0, scale: 0.6 });
    expect(deleteRevealStyle(1)).toEqual({ opacity: 1, scale: 1 });
    // Nothing shows in the first few pixels of a drag, so it can't pop in.
    expect(deleteRevealStyle(0.1).opacity).toBe(0);
    const steps = [0.2, 0.4, 0.6, 0.8].map(deleteRevealStyle);
    for (let i = 1; i < steps.length; i += 1) {
      expect(steps[i].opacity).toBeGreaterThan(steps[i - 1].opacity);
      expect(steps[i].scale).toBeGreaterThan(steps[i - 1].scale);
    }
  });

  it("settles on the row's S-curve: soft at both ends, symmetric, and lands exactly inside the 300 ms settle", () => {
    expect(revealSettleEase(0)).toBe(0);
    expect(revealSettleEase(1)).toBe(1);
    expect(revealSettleEase(2)).toBe(1);
    // A cubic in-out, not an ease-out: the first quarter barely moves and the last quarter lands soft.
    expect(revealSettleEase(0.25)).toBeLessThan(0.25);
    expect(revealSettleEase(0.75)).toBeGreaterThan(0.75);
    expect(revealSettleEase(0.25)).toBeCloseTo(1 - revealSettleEase(0.75), 10);
    const xs = [0.1, 0.3, 0.5, 0.7, 0.9].map(revealSettleEase);
    for (let i = 1; i < xs.length; i += 1) expect(xs[i]).toBeGreaterThan(xs[i - 1]);
    expect(REVEAL_SETTLE_MS).toBeLessThan(300);
  });

  function Row() {
    const [open, setOpen] = useState(false);
    return createElement(
      SwipeableFoodRow,
      { entryId: "e1", entryName: "Oats", isOpen: open, onOpenChange: setOpen, onDelete: () => undefined },
      createElement("div", null, "Oats"),
    );
  }

  it("paints the button from the finger every move, then settles it open (or closed) on the row's curve", () => {
    vi.useFakeTimers();
    const host = mount(createElement(Row));
    const row = host.querySelector<HTMLElement>('[data-testid="diary-swipe-row-e1"]')!;
    const button = row.querySelector<HTMLElement>(".mike-food-swipe-delete")!;
    const opacity = () => Number(button.style.opacity);
    const scale = () => Number(/scale\(([\d.]+)\)/.exec(button.style.transform)?.[1] ?? Number.NaN);
    // Painted on the button itself, never through custom properties inherited from the row.
    expect(row.style.getPropertyValue("--mike-delete-opacity")).toBe("");

    touchEvent(row, "touchstart", 300, 200);
    touchEvent(row, "touchmove", 280, 200); // locks horizontal
    touchEvent(row, "touchmove", 270, 200); // 30 px
    const early = { opacity: opacity(), scale: scale() };
    touchEvent(row, "touchmove", 236, 200); // 64 px
    const later = { opacity: opacity(), scale: scale() };
    expect(early.opacity).toBeGreaterThan(0);
    expect(early.opacity).toBeLessThan(later.opacity);
    expect(early.scale).toBeLessThan(later.scale);
    expect(later.opacity).toBeLessThan(1);

    touchEvent(row, "touchend", 236, 200);
    expect(row.getAttribute("data-swipe-open")).toBe("true");
    expect(row.classList.contains("is-settling")).toBe(true);
    // The release does not snap the button: it eases on from where the finger left it.
    expect(opacity()).toBeGreaterThanOrEqual(later.opacity);
    expect(opacity()).toBeLessThan(1);
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(opacity()).toBe(1);
    expect(scale()).toBe(1);

    // A tap on the row closes it: the button eases back out and lands at exactly 0 (no faint leftover).
    act(() => {
      row.querySelector<HTMLElement>(".mike-food-swipe-fg")!.click();
    });
    expect(row.getAttribute("data-swipe-open")).toBeNull();
    expect(opacity()).toBeGreaterThan(0);
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(opacity()).toBe(0);
    expect(scale()).toBe(0.6);
  });

  it("the stylesheet draws the button from those values with no opacity or scale transition, and hides it at rest", () => {
    const css = appCss();
    const button = css.slice(css.indexOf(".mike-food-swipe-delete {"), css.indexOf("}", css.indexOf(".mike-food-swipe-delete {")));
    expect(button).toContain("opacity: 0;");
    expect(button).toContain("transform: scale(0.6);");
    expect(button).toContain("will-change: transform, opacity;");
    // No `scale` property driven by the swipe: iOS WebKit left a ring of the old, larger box on screen.
    expect(button).not.toMatch(/\n\s*scale:/);
    // The settle is eased in JS. A CSS opacity transition that got cancelled (settle window ending, a drag
    // starting) left a stale, faint button on a closed row on iOS (build 153 round 2 simulator check).
    expect(button).toContain("transition: background-color 140ms ease;");
    expect(button).not.toMatch(/transition:[^;]*(opacity|scale)/);
    expect(css).not.toMatch(/\.mike-food-swipe[^{]*\.mike-food-swipe-delete \{[^}]*transition:[^;}]*(opacity|scale)/);
    expect(css).toMatch(
      /\.mike-food-swipe:not\(\.is-open\):not\(\.is-dragging\):not\(\.is-settling\):not\(\.is-commit\):not\(\.is-removing\) \.mike-food-swipe-delete \{\s*display: none;/,
    );
    // The tray no longer switches its whole opacity on at the start of a drag (that was the pop).
    const tray = css.slice(css.indexOf(".mike-food-swipe-tray {"), css.indexOf("}", css.indexOf(".mike-food-swipe-tray {")));
    expect(tray).not.toMatch(/opacity:\s*0/);
    expect(css).not.toMatch(/\.mike-food-swipe\.is-dragging \.mike-food-swipe-tray/);
    // Reduce Motion: no eased settle.
    expect(css).toMatch(/\n  \.mike-food-swipe-delete,[\s\S]{0,200}transition: none !important/);
  });
});

/* ---------- 2 · the dock follows a page swipe ---------- */

// The Bone Mono dock at 390 pt: Today active (pill with label), Trends and Mike icon-only.
const TODAY_ACTIVE: DockTabMetrics[] = [
  { left: 6, width: 118, iconLeft: 22, labelLeft: 54, labelWidth: 50 },
  { left: 124, width: 52, iconLeft: 138, labelLeft: 170, labelWidth: 52 },
  { left: 176, width: 52, iconLeft: 190, labelLeft: 222, labelWidth: 38 },
];
const PILL = { left: 6, right: 124 };

describe("dock follows a page swipe: geometry", () => {
  it("plans the move to the next tab: the pill lands where Trends' pill will be, Trends' icon and label land in it", () => {
    const plan = planDockSwipe(TODAY_ACTIVE, 0, "next", PILL)!;
    expect(plan.targetIndex).toBe(1);
    // After: Today 6–58 (idle), Trends 58–178 (active, 2 px wider label), Mike 178–230.
    expect(plan.pillLeftShift).toBe(52);
    expect(plan.pillRightShift).toBe(54);
    // Today's icon recentres in its idle cell; Trends' icon moves into the pill's icon slot.
    expect(plan.iconShift[0]).toBe(14 - 16 + 0); // 6 + 14 - 22 = -2
    expect(plan.iconShift[1]).toBe(58 + 16 - 138);
    expect(plan.labelShift[1]).toBe(58 + 48 - 170);
    // Mike only slides over by the width change.
    expect(plan.iconShift[2]).toBe(2);
  });

  it("plans the move back to the previous tab", () => {
    const trendsActive: DockTabMetrics[] = [
      { left: 6, width: 52, iconLeft: 20, labelLeft: 52, labelWidth: 50 },
      { left: 58, width: 120, iconLeft: 74, labelLeft: 106, labelWidth: 52 },
      { left: 178, width: 52, iconLeft: 192, labelLeft: 224, labelWidth: 38 },
    ];
    const plan = planDockSwipe(trendsActive, 1, "previous", { left: 58, right: 178 })!;
    expect(plan.targetIndex).toBe(0);
    expect(plan.pillLeftShift).toBe(-52);
    expect(plan.pillRightShift).toBe(-54);
    expect(plan.iconShift[0]).toBe(6 + 16 - 20);
    expect(plan.labelShift[0]).toBe(6 + 48 - 52);
    expect(plan.iconShift[2]).toBe(-2);
  });

  it("has no plan past either end", () => {
    expect(planDockSwipe(TODAY_ACTIVE, 0, "previous", PILL)).toBeNull();
    expect(planDockSwipe(TODAY_ACTIVE, 2, "next", PILL)).toBeNull();
  });

  it("moves everything in proportion and crossfades the two labels across the swipe", () => {
    const plan = planDockSwipe(TODAY_ACTIVE, 0, "next", PILL)!;
    const rest = dockSwipeFrame(plan, 0);
    expect(rest).toMatchObject({ pillDl: 0, pillDr: 0, outLabel: 1, inLabel: 0, outInk: 1, inInk: 0 });
    expect(rest.iconTx.every((tx) => tx === 0)).toBe(true);

    const half = dockSwipeFrame(plan, 0.5);
    expect(half.pillDl).toBe(26);
    expect(half.iconTx[1]).toBeCloseTo(plan.iconShift[1] / 2, 1);
    expect(half.outLabel).toBeGreaterThan(0);
    expect(half.inLabel).toBeGreaterThan(0);
    expect(half.outLabel + half.inLabel).toBeLessThan(1); // never two full words in the pill

    const full = dockSwipeFrame(plan, 1);
    expect(full).toMatchObject({ pillDl: 52, pillDr: 54, outLabel: 0, inLabel: 1, outInk: 0, inInk: 1 });

    // Monotonic: the outgoing label only ever fades out and the incoming one only ever fades in.
    let previous = dockSwipeFrame(plan, 0);
    for (let q = 0.05; q <= 1.0001; q += 0.05) {
      const frame = dockSwipeFrame(plan, q);
      expect(frame.outLabel).toBeLessThanOrEqual(previous.outLabel);
      expect(frame.inLabel).toBeGreaterThanOrEqual(previous.inLabel);
      expect(frame.pillDl).toBeGreaterThanOrEqual(previous.pillDl);
      previous = frame;
    }
    expect(dockSwipeFrame(plan, 3)).toEqual(full);
  });
});

/* A DOM dock with fixed geometry (jsdom has no layout). */
function buildDock(activeIndex = 0) {
  const dock = document.createElement("nav");
  dock.className = "bottom-nav ms-dock";
  const pill = document.createElement("span");
  pill.className = "ms-dock-pill";
  dock.appendChild(pill);
  const rect = (el: Element, left: number, width: number) => {
    el.getBoundingClientRect = () => ({ left, width, right: left + width, top: 0, bottom: 52, height: 52, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
  };
  rect(dock, 0, 240);
  rect(pill, PILL.left, PILL.right - PILL.left);
  TODAY_ACTIVE.forEach((tab, index) => {
    const item = document.createElement("button");
    item.className = `nav-item${index === activeIndex ? " nav-item-active" : ""}`;
    if (index === activeIndex) item.setAttribute("aria-current", "page");
    const icon = document.createElement("span");
    icon.className = "nav-icon";
    const slot = document.createElement("span");
    slot.className = "nav-label-slot";
    const label = document.createElement("span");
    label.className = "nav-label";
    slot.appendChild(label);
    item.append(icon, slot);
    rect(item, tab.left, tab.width);
    rect(icon, tab.iconLeft, 24);
    rect(slot, tab.labelLeft, tab.labelWidth);
    dock.appendChild(item);
  });
  const wrap = document.createElement("div");
  wrap.appendChild(dock);
  document.body.appendChild(wrap);
  return { wrap, dock, items: Array.from(dock.querySelectorAll<HTMLElement>(".nav-item")) };
}

describe("dock follows a page swipe: painting", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("marks the two tabs, paints custom properties only, and clears them when the swipe goes back", () => {
    const { wrap, dock, items } = buildDock();
    expect(beginDockSwipe(wrap, "next")).toBe(true);
    expect(dock.dataset.tabSwipe).toBe("next");
    expect(items[0].dataset.swipeRole).toBe("outgoing");
    expect(items[1].dataset.swipeRole).toBe("incoming");
    expect(items[2].dataset.swipeRole).toBeUndefined();

    paintDockSwipe(wrap, 0.5);
    expect(dock.style.getPropertyValue("--dock-swipe-pill-dl")).toBe("26px");
    expect(Number(items[0].style.getPropertyValue("--dock-swipe-label"))).toBeLessThan(1);
    expect(Number(items[1].style.getPropertyValue("--dock-swipe-label"))).toBeGreaterThan(0);
    expect(items[1].style.getPropertyValue("--dock-swipe-icon-tx")).not.toBe("0px");
    // No inline layout styles: the dock is never re-laid out mid-swipe.
    expect(items[0].style.width).toBe("");
    expect(dock.querySelector<HTMLElement>(".ms-dock-pill")!.style.left).toBe("");

    clearDockSwipe(wrap, "cancel");
    expect(isDockSwiping(wrap)).toBe(false);
    expect(dock.dataset.tabSwipe).toBeUndefined();
    expect(dock.dataset.tabSwipeSettle).toBe("cancel");
    expect(items[0].dataset.swipeRole).toBeUndefined();
    expect(items[1].style.getPropertyValue("--dock-swipe-label")).toBe("");
    expect(dock.style.getPropertyValue("--dock-swipe-pill-dl")).toBe("");
  });

  it("settles as a commit only when the target tab really became active", () => {
    const { wrap, dock, items } = buildDock();
    beginDockSwipe(wrap, "next");
    paintDockSwipe(wrap, 0.4);
    items[0].removeAttribute("aria-current");
    items[1].setAttribute("aria-current", "page");
    clearDockSwipe(dock, "commit");
    expect(dock.dataset.tabSwipeSettle).toBe("commit");

    const second = buildDock();
    beginDockSwipe(second.wrap, "next");
    clearDockSwipe(second.dock, "commit"); // the route never changed
    expect(second.dock.dataset.tabSwipeSettle).toBe("cancel");
  });

  it("does not start toward a tab that does not exist", () => {
    const { wrap, dock } = buildDock();
    expect(beginDockSwipe(wrap, "previous")).toBe(false);
    expect(dock.dataset.tabSwipe).toBeUndefined();
  });

  it("the Bone Mono stylesheet turns the properties into motion, with no transitions during the drag", () => {
    expect(chromeCss).toMatch(/\.ms-dock \.nav-item \.nav-icon \{\s*translate: var\(--dock-swipe-icon-tx, 0px\) 0;/);
    expect(chromeCss).toMatch(/\.ms-dock \.nav-item \.nav-label-slot \{\s*translate: var\(--dock-swipe-label-tx, 0px\) 0;/);
    const pill = /\.ms-dock\[data-tab-swipe\] \.ms-dock-pill \{([^}]+)\}/.exec(chromeCss)?.[1];
    expect(pill).toContain("transform: translate3d(");
    expect(pill).toContain("scaleX(");
    expect(pill).toContain("transition: none");
    expect(pill).not.toMatch(/(?:left|right|width):/);
    expect(chromeCss).toMatch(/\.nav-item\[data-swipe-role\] \.nav-label \{\s*opacity: var\(--dock-swipe-label, 0\);\s*\}/);
    expect(chromeCss).toMatch(/\.ms-dock\[data-tab-swipe-settle\] \.ms-dock-pill \{\s*transition:/);
  });
});

/* The hook end to end, with a fake stage and the DOM dock above. */
function Harness({ onCommit, reduced = false }: { onCommit: (direction: string) => void; reduced?: boolean }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<HTMLDivElement>(null);
  const neighborRef = useRef<HTMLDivElement>(null);
  const dockWrapRef = useRef<HTMLDivElement>(null);
  const swipe = useInteractiveTabSwipe({
    enabled: true,
    edgeBackEnabled: false,
    canGoPrevious: false,
    canGoNext: true,
    reduced,
    stageRef,
    currentRef,
    neighborRef,
    dockWrapRef,
    onDragStart: () => undefined,
    onNeighborPeek: () => undefined,
    onCommitSwipe: (direction) => onCommit(direction),
    onCommitEdgeBack: () => undefined,
  });
  return createElement(
    "div",
    null,
    createElement("div", { ref: stageRef, "data-testid": "stage", ...swipe }, createElement("div", { ref: currentRef }, "page")),
    createElement("div", { ref: dockWrapRef, "data-testid": "dock-wrap" }),
  );
}

describe("dock follows a page swipe: the tab swipe drives it", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  function setup(reduced = false) {
    const onCommit = vi.fn();
    const host = mount(createElement(Harness, { onCommit, reduced }));
    const wrap = host.querySelector<HTMLElement>('[data-testid="dock-wrap"]')!;
    const { dock } = buildDock();
    wrap.appendChild(dock);
    const stage = host.querySelector<HTMLElement>('[data-testid="stage"]')!;
    Object.defineProperty(stage, "clientWidth", { value: 400, configurable: true });
    return { onCommit, wrap, dock, stage };
  }

  it("follows the finger in proportion, and eases back when the swipe is let go short", () => {
    const { dock, stage, onCommit } = setup();
    touchEvent(stage, "touchstart", 300, 200);
    touchEvent(stage, "touchmove", 280, 200);
    expect(dock.dataset.tabSwipe).toBe("next");
    const small = parseFloat(dock.style.getPropertyValue("--dock-swipe-pill-dl"));
    touchEvent(stage, "touchmove", 200, 200); // 100 of 400 px
    const quarter = parseFloat(dock.style.getPropertyValue("--dock-swipe-pill-dl"));
    expect(quarter).toBeGreaterThan(small);
    expect(quarter).toBeCloseTo(52 * 0.25, 1);

    // Back toward the start, then let go short of a page change.
    touchEvent(stage, "touchmove", 286, 200);
    touchEvent(stage, "touchend", 286, 200);
    expect(onCommit).not.toHaveBeenCalled();
    expect(dock.dataset.tabSwipe).toBeUndefined();
    expect(dock.dataset.tabSwipeSettle).toBe("cancel");
  });

  it("leaves the painted frame for the new tab's render when the swipe commits", () => {
    const { dock, stage, onCommit } = setup();
    touchEvent(stage, "touchstart", 300, 200);
    touchEvent(stage, "touchmove", 280, 200);
    touchEvent(stage, "touchmove", 180, 200);
    touchEvent(stage, "touchend", 180, 200);
    expect(onCommit).toHaveBeenCalledWith("next");
    // Still painted: BottomNav settles it in the render that makes the new tab active.
    expect(dock.dataset.tabSwipe).toBe("next");
  });

  it("does nothing to the dock with Reduce Motion on", () => {
    const { dock, stage } = setup(true);
    touchEvent(stage, "touchstart", 300, 200);
    touchEvent(stage, "touchmove", 280, 200);
    touchEvent(stage, "touchmove", 200, 200);
    expect(dock.dataset.tabSwipe).toBeUndefined();
    touchEvent(stage, "touchend", 200, 200);
  });
});
