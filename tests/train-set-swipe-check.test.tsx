// @vitest-environment happy-dom
/**
 * Regression (Fin, 2026-12-17, storyboard K06): the set row's swipe-to-delete
 * interfered with the complete-set check. Delete revealed in the check's spot,
 * a short slip that started on the check was taken as a swipe (and could flick
 * Delete open), and while Delete showed the check could not be tapped.
 */
import { readFileSync } from "node:fs";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DELETE_ARM_MS, FLICK_MIN_PX, PROTECTED_SLOP, SET_REVEAL_PX, SwipeRow, swipeLock, swipeRelease,
} from "../src/components/train/SwipeRow";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.restoreAllMocks();
});

function setup(initialOpen = false) {
  const calls = { check: 0, del: 0, openChanges: [] as boolean[] };
  let setOpenOutside: (v: boolean) => void = () => {};
  function Harness() {
    const [open, setOpen] = useState(initialOpen);
    setOpenOutside = setOpen;
    return createElement(SwipeRow, {
      open, label: "Delete set 2",
      onOpenChange: (next: boolean) => { calls.openChanges.push(next); setOpen(next); },
      onDelete: () => { calls.del++; },
      children: createElement("div", { className: "tr-set" },
        createElement("input", { "aria-label": "reps" }),
        createElement("button", { type: "button", className: "tr-check-btn", "data-swipe-protect": "", "aria-label": "Complete set 2",
          onClick: () => { calls.check++; } }, "✓")),
    });
  }
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(Harness)));
  const q = <T extends Element>(sel: string) => host!.querySelector(sel) as T;
  return { calls, q, setOpen: (v: boolean) => act(() => setOpenOutside(v)) };
}

function pointer(el: Element, type: string, x: number, y = 100, t = 0) {
  const ev = new PointerEvent(type, { pointerId: 7, clientX: x, clientY: y, bubbles: true, cancelable: true, pointerType: "touch", button: 0 } as PointerEventInit);
  Object.defineProperty(ev, "timeStamp", { value: t });
  act(() => { el.dispatchEvent(ev); });
}

describe("set swipe never takes over the check", () => {
  it("a drag that starts on the check needs real sideways travel to become a swipe", () => {
    expect(swipeLock(-12, 0, true)).toBeNull();
    expect(swipeLock(-(PROTECTED_SLOP - 1), 2, true)).toBeNull();
    expect(swipeLock(-(PROTECTED_SLOP + 4), 2, true)).toBe(true);
    // Elsewhere on the row the swipe still locks at the normal slop.
    expect(swipeLock(-12, 0, false)).toBe(true);
    expect(swipeLock(-3, 20, false)).toBe(false);
    // A slanted thumb drag is a scroll.
    expect(swipeLock(-12, 10, false)).toBe(false);
    expect(swipeLock(-14, 10, false)).toBe(true);
    expect(swipeLock(-4, 0, false)).toBeNull();
  });

  it("a fast short slip does not flick Delete open; a real flick still does", () => {
    expect(swipeRelease(-12, 340, -1.2, false)).toBe("close");
    expect(swipeRelease(-(FLICK_MIN_PX - 1), 340, -0.9, false)).toBe("close");
    expect(swipeRelease(-(FLICK_MIN_PX + 4), 340, -0.9, false)).toBe("open");
    expect(swipeRelease(-SET_REVEAL_PX * 0.6, 340, 0, false)).toBe("open");
  });

  it("a tap on the check that rolls a few points still completes the set", () => {
    const { calls, q } = setup();
    const check = q<HTMLButtonElement>(".tr-check-btn");
    pointer(check, "pointerdown", 300, 100, 0);
    pointer(check, "pointermove", 286, 101, 30);
    pointer(check, "pointerup", 286, 101, 40);
    act(() => { check.click(); });
    expect(calls.check).toBe(1);
    expect(calls.openChanges).toEqual([]);
    expect(q(".tr-swipe").hasAttribute("data-open")).toBe(false);
  });

  it("a real swipe from elsewhere on the row still reveals Delete", () => {
    const { calls, q } = setup();
    const reps = q<HTMLInputElement>("input");
    pointer(reps, "pointerdown", 200, 100, 0);
    pointer(reps, "pointermove", 180, 100, 20);
    pointer(reps, "pointermove", 130, 100, 120);
    pointer(reps, "pointerup", 130, 100, 130);
    expect(calls.openChanges).toEqual([true]);
    expect(q(".tr-swipe").hasAttribute("data-open")).toBe(true);
  });

  it("while Delete shows, the check still completes the set and slides the row home", () => {
    const { calls, q } = setup(true);
    act(() => { q<HTMLButtonElement>(".tr-check-btn").click(); });
    expect(calls.check).toBe(1);
    expect(calls.del).toBe(0);
    expect(calls.openChanges).toEqual([false]);
  });

  it("Delete ignores a tap that lands before it has settled in place", () => {
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const { calls, q, setOpen } = setup(false);
    setOpen(true);
    const del = q<HTMLButtonElement>(".tr-swipe-delete");
    now += 120;
    act(() => { del.click(); });
    expect(calls.del).toBe(0);
    now += DELETE_ARM_MS;
    act(() => { del.click(); });
    expect(calls.del).toBe(1);
  });

  it("Delete is its own pill beside the slid row, never red behind the check", () => {
    const css = readFileSync("src/components/train/workout.css", "utf8");
    const tray = /\.tr \.tr-swipe-tray \{([^}]*)\}/.exec(css)?.[1] ?? "";
    const button = /\.tr \.tr-swipe-tray > button\.tr-swipe-delete \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(tray).toMatch(/background:\s*transparent/);
    expect(button).toMatch(/background:\s*var\(--tr-red\)/);
    const width = Number(/width:\s*(\d+)px/.exec(button)?.[1]);
    // The pill fits inside the reveal with a visible gap between it and the check.
    expect(width).toBeLessThan(SET_REVEAL_PX);
    expect(SET_REVEAL_PX - width).toBeGreaterThanOrEqual(6);
  });

  it("the workout's check button is marked as protected from the swipe", () => {
    const src = readFileSync("src/components/train/Workout.tsx", "utf8");
    expect(src).toMatch(/className="tr-check-btn" data-swipe-protect/);
  });
});
