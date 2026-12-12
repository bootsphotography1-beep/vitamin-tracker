/**
 * MotionSheet (v9.1): open/close poses, interruption, reduced motion,
 * Escape/backdrop, focus hand-back. The pose table is sheetPresence.ts.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MotionSheet } from "../src/components/motion/MotionSheet";
import { nextSheetPhase, sheetExitFallbackMs, type SheetPhase } from "../src/components/motion/sheetPresence";
import { MOTION_MS } from "../src/components/motion/motionTokens";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("nextSheetPhase", () => {
  const cases: Array<[SheetPhase, Parameters<typeof nextSheetPhase>[1], SheetPhase]> = [
    ["unmounted", "open", "pre"],
    ["pre", "entered", "open"],
    ["open", "close", "closing"],
    ["closing", "exited", "unmounted"],
    // interruption
    ["closing", "open", "open"],
    ["pre", "close", "unmounted"],
    // no-ops
    ["open", "open", "open"],
    ["unmounted", "close", "unmounted"],
    ["open", "exited", "open"],
    ["closing", "close", "closing"],
    ["open", "entered", "open"],
  ];
  it.each(cases)("%s + %s -> %s", (from, event, to) => {
    expect(nextSheetPhase(from, event)).toBe(to);
  });

  it("falls back a little after the close transition", () => {
    expect(sheetExitFallbackMs(false)).toBe(MOTION_MS.sheetClose + 80);
    expect(sheetExitFallbackMs(true)).toBe(MOTION_MS.sheetFade + 80);
  });
});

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

describe("MotionSheet", () => {
  let host: HTMLDivElement;
  let root: Root;
  let originalMatchMedia: typeof window.matchMedia;
  const onClose = vi.fn();
  const onExited = vi.fn();

  function render(open: boolean, extra: Record<string, unknown> = {}) {
    act(() => {
      root.render(
        createElement(
          MotionSheet,
          { open, onClose, onExited, "aria-label": "Meal and time", ...extra },
          createElement("p", null, "Breakfast"),
          createElement("button", { type: "button" }, "Done"),
        ),
      );
    });
  }

  const panel = () => document.body.querySelector<HTMLElement>("[data-testid='motion-sheet']");
  const backdrop = () => document.body.querySelector<HTMLElement>("[data-testid='motion-sheet-backdrop']");
  const sheetRoot = () => document.body.querySelector<HTMLElement>(".mike-motion-sheet-root");

  beforeEach(() => {
    vi.useFakeTimers();
    originalMatchMedia = window.matchMedia;
    stubReduceMotion(false);
    onClose.mockReset();
    onExited.mockReset();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    window.matchMedia = originalMatchMedia;
    vi.useRealTimers();
  });

  it("mounts closed as nothing, opens into the resting pose as a modal dialog", () => {
    render(false);
    expect(panel()).toBeNull();
    render(true);
    expect(panel()?.dataset.state).toBe("open");
    expect(backdrop()?.dataset.state).toBe("open");
    expect(panel()?.getAttribute("role")).toBe("dialog");
    expect(panel()?.getAttribute("aria-modal")).toBe("true");
    expect(panel()?.getAttribute("aria-label")).toBe("Meal and time");
    expect(sheetRoot()?.parentElement).toBe(document.body);
  });

  it("closes through a closing pose (inert), then unmounts and reports exited", () => {
    render(true);
    render(false);
    expect(panel()?.dataset.state).toBe("closing");
    expect(sheetRoot()?.hasAttribute("inert")).toBe(true);
    expect(onExited).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(sheetExitFallbackMs(false));
    });
    expect(panel()).toBeNull();
    expect(onExited).toHaveBeenCalledTimes(1);
  });

  it("unmounts on the panel's own transitionend without waiting for the fallback", () => {
    render(true);
    render(false);
    const el = panel()!;
    act(() => {
      // A child's transition must not end the close.
      el.querySelector("p")!.dispatchEvent(Object.assign(new Event("transitionend", { bubbles: true }), { propertyName: "transform" }));
    });
    expect(panel()).not.toBeNull();
    act(() => {
      el.dispatchEvent(Object.assign(new Event("transitionend", { bubbles: true }), { propertyName: "transform" }));
    });
    expect(panel()).toBeNull();
  });

  it("re-opening mid-close reverses on the same element (no remount, no jump)", () => {
    render(true);
    const first = panel();
    render(false);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    render(true);
    expect(panel()).toBe(first);
    expect(panel()?.dataset.state).toBe("open");
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(panel()).toBe(first);
    expect(onExited).not.toHaveBeenCalled();
  });

  it("Escape and a backdrop tap ask to close", () => {
    render(true);
    act(() => {
      panel()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => backdrop()!.click());
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("can keep the backdrop from closing", () => {
    render(true, { dismissOnBackdrop: false });
    act(() => backdrop()!.click());
    expect(onClose).not.toHaveBeenCalled();
  });

  it("moves focus in on open and hands it back to the opener on close", () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
    render(true);
    expect(document.activeElement).toBe(panel());
    render(false);
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("reduced motion: fade only, and the fallback is the fade length", () => {
    stubReduceMotion(true);
    render(true);
    expect(sheetRoot()?.dataset.motion).toBe("reduced");
    render(false);
    act(() => {
      vi.advanceTimersByTime(sheetExitFallbackMs(true) - 1);
    });
    expect(panel()).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(panel()).toBeNull();
  });

  it("stagger is opt-in", () => {
    render(true);
    expect(panel()?.dataset.stagger).toBeUndefined();
    render(true, { stagger: true });
    expect(panel()?.dataset.stagger).toBe("true");
  });
});

describe("motion-sheet.css", () => {
  const css = readFileSync(resolve(process.cwd(), "src/styles/motion-sheet.css"), "utf8");

  it("animates only transform and opacity, on the settle curve", () => {
    const transitions = css.match(/transition(?:-property)?:[^;]+;/g) ?? [];
    expect(transitions.length).toBeGreaterThan(0);
    for (const t of transitions) {
      if (/transition: none/.test(t)) continue;
      // Drop var()/cubic-bezier() arguments, then check each comma-separated property.
      let flat = t.replace(/^transition:\s*/, "").replace(/;$/, "");
      while (/\([^()]*\)/.test(flat)) flat = flat.replace(/\([^()]*\)/g, "");
      for (const part of flat.split(",")) expect(part.trim().split(/\s+/)[0], t).toMatch(/^(transform|opacity)$/);
    }
    expect(css).toContain("var(--mike-motion-ease-out, cubic-bezier(0.22, 1, 0.36, 1))");
    expect(css).not.toMatch(/@keyframes/);
  });

  it("falls back to a fade under reduced motion, beating the global transition kill", () => {
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/\.mike-motion-sheet\[data-state\],/);
    expect(reduced).toMatch(/transform: none !important;/);
    expect(reduced).toMatch(/transition: opacity var\(--mike-motion-sheet-fade, 200ms\) linear !important;/);
  });
});
