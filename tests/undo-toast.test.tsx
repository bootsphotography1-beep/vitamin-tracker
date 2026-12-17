/**
 * Undo toast (v9.1): timer, Undo window, replace, holds and reduced motion.
 * The rules live in undoToastController.ts; the React layer is checked for
 * wiring (live region, real button, holds from pointer/focus, reduced motion).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UndoToastController, type UndoToastOptions } from "../src/components/motion/undoToastController";
import { UndoToastProvider, useUndoToast, type UndoToastApi } from "../src/components/motion/UndoToast";
import {
  MOTION_EASE_EXIT,
  MOTION_EASE_OUT,
  MOTION_MS,
  UNDO_TOAST_DURATION_MS,
  UNDO_TOAST_RESUME_FLOOR_MS,
} from "../src/components/motion/motionTokens";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SWAP_DELAY = MOTION_MS.toastExit + MOTION_MS.toastSwapGap;

function toast(overrides: Partial<UndoToastOptions> = {}) {
  const onUndo = vi.fn();
  const onDismiss = vi.fn();
  return { options: { message: "Entry deleted", onUndo, onDismiss, ...overrides }, onUndo, onDismiss };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("UndoToastController: auto-dismiss", () => {
  it("stays up 5 s, then leaves with reason timeout and unmounts after the exit", () => {
    const c = new UndoToastController();
    const t = toast();
    const { id } = c.show(t.options);
    expect(UNDO_TOAST_DURATION_MS).toBe(5000);

    vi.advanceTimersByTime(4999);
    expect(c.getSnapshot()).toEqual([expect.objectContaining({ id, state: "open", message: "Entry deleted", undoLabel: "Undo" })]);
    expect(t.onDismiss).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(t.onDismiss).toHaveBeenCalledTimes(1);
    expect(t.onDismiss).toHaveBeenCalledWith("timeout");
    expect(c.getSnapshot()).toEqual([expect.objectContaining({ id, state: "closing" })]);

    vi.advanceTimersByTime(MOTION_MS.toastExit - 1);
    expect(c.getSnapshot()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(c.getSnapshot()).toEqual([]);
    expect(t.onUndo).not.toHaveBeenCalled();
  });

  it("honours a custom duration", () => {
    const c = new UndoToastController();
    const t = toast({ durationMs: 8000 });
    c.show(t.options);
    vi.advanceTimersByTime(7999);
    expect(t.onDismiss).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(t.onDismiss).toHaveBeenCalledWith("timeout");
  });

  it("dismisses early through the handle, once", () => {
    const c = new UndoToastController();
    const t = toast();
    const handle = c.show(t.options);
    vi.advanceTimersByTime(1000);
    handle.dismiss();
    handle.dismiss();
    vi.advanceTimersByTime(10_000);
    expect(t.onDismiss).toHaveBeenCalledTimes(1);
    expect(t.onDismiss).toHaveBeenCalledWith("dismissed");
    expect(c.getSnapshot()).toEqual([]);
  });
});

describe("UndoToastController: Undo", () => {
  it("runs onUndo once while the toast is up, then reports undo", () => {
    const c = new UndoToastController();
    const t = toast();
    const { id } = c.show(t.options);
    vi.advanceTimersByTime(4000);

    expect(c.undo(id)).toBe(true);
    expect(t.onUndo).toHaveBeenCalledTimes(1);
    expect(t.onDismiss).toHaveBeenCalledTimes(1);
    expect(t.onDismiss).toHaveBeenCalledWith("undo");
    expect(t.onUndo.mock.invocationCallOrder[0]).toBeLessThan(t.onDismiss.mock.invocationCallOrder[0]);

    // A double tap, and the timer that would have fired, do nothing more.
    expect(c.undo(id)).toBe(false);
    vi.advanceTimersByTime(10_000);
    expect(t.onUndo).toHaveBeenCalledTimes(1);
    expect(t.onDismiss).toHaveBeenCalledTimes(1);
  });

  it("does nothing once the toast has started leaving", () => {
    const c = new UndoToastController();
    const t = toast();
    const { id } = c.show(t.options);
    vi.advanceTimersByTime(5000);
    expect(c.getSnapshot()[0]?.state).toBe("closing");
    expect(c.undo(id)).toBe(false);
    expect(t.onUndo).not.toHaveBeenCalled();
  });

  it("still reports the dismissal when onUndo throws", () => {
    const c = new UndoToastController();
    const onDismiss = vi.fn();
    const { id } = c.show({ message: "Entry deleted", onUndo: () => { throw new Error("write failed"); }, onDismiss });
    expect(() => c.undo(id)).toThrow("write failed");
    expect(onDismiss).toHaveBeenCalledWith("undo");
    expect(c.getSnapshot()[0]?.state).toBe("closing");
  });
});

describe("UndoToastController: holds pause the timer", () => {
  it("hover pauses and resumes with the time that was left", () => {
    const c = new UndoToastController();
    const t = toast();
    const { id } = c.show(t.options);
    vi.advanceTimersByTime(3000);
    c.hold(id, "hover");
    vi.advanceTimersByTime(60_000);
    expect(t.onDismiss).not.toHaveBeenCalled();

    c.release(id, "hover");
    vi.advanceTimersByTime(1999);
    expect(t.onDismiss).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(t.onDismiss).toHaveBeenCalledWith("timeout");
  });

  it("leaves at least the resume floor after a hold near the end", () => {
    const c = new UndoToastController();
    const t = toast();
    const { id } = c.show(t.options);
    vi.advanceTimersByTime(4900);
    c.hold(id, "press");
    c.release(id, "press");
    vi.advanceTimersByTime(UNDO_TOAST_RESUME_FLOOR_MS - 1);
    expect(t.onDismiss).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(t.onDismiss).toHaveBeenCalledWith("timeout");
  });

  it("only resumes when every hold (press, focus, hover) has let go", () => {
    const c = new UndoToastController();
    const t = toast();
    const { id } = c.show(t.options);
    c.hold(id, "press");
    c.hold(id, "focus");
    c.release(id, "press");
    vi.advanceTimersByTime(20_000);
    expect(t.onDismiss).not.toHaveBeenCalled();
    c.release(id, "focus");
    vi.advanceTimersByTime(5000);
    expect(t.onDismiss).toHaveBeenCalledWith("timeout");
  });

  it("a backgrounded page holds the toast, including one shown while hidden", () => {
    const c = new UndoToastController();
    const a = toast();
    c.show(a.options);
    vi.advanceTimersByTime(1000);
    c.setPageHidden(true);
    vi.advanceTimersByTime(60_000);
    expect(a.onDismiss).not.toHaveBeenCalled();

    const b = toast({ message: "Meal hidden" });
    c.show(b.options);
    vi.advanceTimersByTime(60_000);
    expect(b.onDismiss).not.toHaveBeenCalled();

    c.setPageHidden(false);
    vi.advanceTimersByTime(5000 + SWAP_DELAY);
    expect(b.onDismiss).toHaveBeenCalledWith("timeout");
  });

  it("ignores holds for a toast that is not current", () => {
    const c = new UndoToastController();
    const a = toast();
    const first = c.show(a.options);
    const b = toast({ message: "Meal hidden" });
    c.show(b.options);
    c.hold(first.id, "hover");
    vi.advanceTimersByTime(5000 + SWAP_DELAY);
    expect(b.onDismiss).toHaveBeenCalledWith("timeout");
  });
});

describe("UndoToastController: replacing", () => {
  it("the old toast leaves as replaced; the new one enters after the exit and a beat, for a full 5 s", () => {
    const c = new UndoToastController();
    const a = toast();
    const b = toast({ message: "Breakfast hidden", variant: "wide" });
    const first = c.show(a.options);
    vi.advanceTimersByTime(2000);
    const second = c.show(b.options);

    expect(a.onDismiss).toHaveBeenCalledWith("replaced");
    expect(c.getSnapshot()).toEqual([
      expect.objectContaining({ id: first.id, state: "closing" }),
      expect.objectContaining({ id: second.id, state: "open", variant: "wide", enterDelayMs: SWAP_DELAY }),
    ]);
    // The old toast's Undo is gone with it.
    expect(c.undo(first.id)).toBe(false);
    expect(a.onUndo).not.toHaveBeenCalled();

    vi.advanceTimersByTime(MOTION_MS.toastExit);
    expect(c.getSnapshot()).toEqual([expect.objectContaining({ id: second.id })]);

    vi.advanceTimersByTime(5000 + SWAP_DELAY - MOTION_MS.toastExit - 1);
    expect(b.onDismiss).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(b.onDismiss).toHaveBeenCalledWith("timeout");
    expect(a.onDismiss).toHaveBeenCalledTimes(1);
  });

  it("rapid replacements keep at most one leaving toast and one current toast", () => {
    const c = new UndoToastController();
    const a = toast();
    const b = toast({ message: "Lunch hidden" });
    const d = toast({ message: "Dinner hidden" });
    c.show(a.options);
    c.show(b.options);
    const last = c.show(d.options);
    const snap = c.getSnapshot();
    expect(snap).toHaveLength(2);
    expect(snap.map((i) => i.message)).toEqual(["Lunch hidden", "Dinner hidden"]);
    expect(snap[1]).toEqual(expect.objectContaining({ id: last.id, state: "open" }));
    expect(a.onDismiss).toHaveBeenCalledWith("replaced");
    expect(b.onDismiss).toHaveBeenCalledWith("replaced");
  });

  it("only the current toast's Undo runs", () => {
    const c = new UndoToastController();
    const a = toast();
    const b = toast({ message: "Meal removed" });
    c.show(a.options);
    const second = c.show(b.options);
    expect(c.undo(second.id)).toBe(true);
    expect(b.onUndo).toHaveBeenCalledTimes(1);
    expect(a.onUndo).not.toHaveBeenCalled();
  });
});

describe("UndoToastController: reduced motion", () => {
  it("fades: exit and swap take the fade duration; the Undo window is unchanged", () => {
    const c = new UndoToastController();
    c.setReducedMotion(true);
    const a = toast();
    const b = toast({ message: "Meal hidden" });
    c.show(a.options);
    c.show(b.options);
    expect(c.exitDurationMs()).toBe(MOTION_MS.toastFade);
    expect(c.getSnapshot()[1]?.enterDelayMs).toBe(MOTION_MS.toastFade);

    vi.advanceTimersByTime(MOTION_MS.toastFade);
    expect(c.getSnapshot()).toHaveLength(1);
    vi.advanceTimersByTime(5000 + MOTION_MS.toastFade - MOTION_MS.toastFade - 1);
    expect(b.onDismiss).not.toHaveBeenCalled();
    vi.advanceTimersByTime(MOTION_MS.toastFade + 1);
    expect(b.onDismiss).toHaveBeenCalledWith("timeout");
  });
});

/* ---------------------------------------------------------------- React */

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

describe("UndoToastProvider", () => {
  let host: HTMLDivElement;
  let root: Root;
  let api: UndoToastApi | null;
  let originalMatchMedia: typeof window.matchMedia;

  function Grab() {
    const value = useUndoToast();
    useEffect(() => {
      api = value;
    }, [value]);
    return null;
  }

  function mount() {
    act(() => {
      root.render(createElement(UndoToastProvider, null, createElement(Grab)));
    });
  }

  const region = () => document.body.querySelector<HTMLElement>(".mike-undo-toast-viewport");
  const toasts = () => Array.from(document.body.querySelectorAll<HTMLElement>("[data-testid='undo-toast']"));

  beforeEach(() => {
    originalMatchMedia = window.matchMedia;
    stubReduceMotion(false);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    api = null;
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    window.matchMedia = originalMatchMedia;
  });

  it("is an always-mounted polite status region with a real 44 pt Undo button", () => {
    mount();
    expect(region()?.getAttribute("role")).toBe("status");
    expect(region()?.getAttribute("aria-live")).toBe("polite");
    expect(toasts()).toHaveLength(0);

    act(() => {
      api!.showUndoToast({ message: "Entry deleted", onUndo: () => undefined });
    });
    const [el] = toasts();
    expect(el.parentElement).toBe(region());
    expect(el.dataset.state).toBe("open");
    expect(el.className).toContain("mike-undo-toast--compact");
    expect(el.textContent).toContain("Entry deleted");
    const button = el.querySelector("button")!;
    expect(button.getAttribute("type")).toBe("button");
    expect(button.textContent).toBe("Undo");
    expect(button.getAttribute("aria-describedby")).toBe(el.querySelector("p")!.id);
  });

  it("Undo restores once, then the toast animates out and unmounts", () => {
    mount();
    const onUndo = vi.fn();
    act(() => {
      api!.showUndoToast({ message: "Meal hidden", onUndo, variant: "wide" });
    });
    const button = toasts()[0].querySelector("button")!;
    act(() => button.click());
    expect(onUndo).toHaveBeenCalledTimes(1);
    const leaving = toasts()[0];
    expect(leaving.dataset.state).toBe("closing");
    expect(leaving.getAttribute("aria-hidden")).toBe("true");
    expect(leaving.hasAttribute("inert")).toBe(true);
    act(() => button.click());
    expect(onUndo).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(MOTION_MS.toastExit);
    });
    expect(toasts()).toHaveLength(0);
  });

  it("a press holds the timer until it lets go", () => {
    mount();
    const onDismiss = vi.fn();
    act(() => {
      api!.showUndoToast({ message: "Entry deleted", onUndo: () => undefined, onDismiss });
    });
    const el = toasts()[0];
    act(() => {
      vi.advanceTimersByTime(4000);
      el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
      vi.advanceTimersByTime(30_000);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => {
      el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" }));
      vi.advanceTimersByTime(UNDO_TOAST_RESUME_FLOOR_MS);
    });
    expect(onDismiss).toHaveBeenCalledWith("timeout");
  });

  it("keyboard focus on Undo holds the timer", () => {
    mount();
    const onDismiss = vi.fn();
    act(() => {
      api!.showUndoToast({ message: "Entry deleted", onUndo: () => undefined, onDismiss });
    });
    const button = toasts()[0].querySelector("button")!;
    act(() => {
      button.focus();
      vi.advanceTimersByTime(30_000);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => {
      button.blur();
      vi.advanceTimersByTime(5000);
    });
    expect(onDismiss).toHaveBeenCalledWith("timeout");
  });

  it("replacing shows the old toast leaving and the new one entering with a delay", () => {
    mount();
    act(() => {
      api!.showUndoToast({ message: "Entry deleted", onUndo: () => undefined });
      api!.showUndoToast({ message: "Lunch hidden", onUndo: () => undefined });
    });
    const [oldEl, newEl] = toasts();
    expect(oldEl.dataset.state).toBe("closing");
    expect(newEl.dataset.state).toBe("open");
    expect(newEl.style.getPropertyValue("--mike-undo-toast-enter-delay")).toBe(`${SWAP_DELAY}ms`);
  });

  it("marks the region reduced when the system asks for reduced motion", () => {
    stubReduceMotion(true);
    mount();
    expect(region()?.dataset.motion).toBe("reduced");
  });

  it("useUndoToast outside the provider says what is missing", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() =>
      act(() => {
        root.render(createElement(Grab));
      }),
    ).toThrow(/UndoToastProvider/);
    spy.mockRestore();
  });
});

/* ---------------------------------------------------------------- CSS */

describe("motion CSS", () => {
  const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
  const tokens = read("src/styles/motion-tokens.css");
  const toastCss = read("src/styles/undo-toast.css");

  it("motion-tokens.css matches motionTokens.ts", () => {
    const kebab = (k: string) => k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
    for (const [key, ms] of Object.entries(MOTION_MS)) {
      const name = `--mike-motion-${kebab(key)}`;
      expect(tokens, name).toMatch(new RegExp(`${name}:\\s*${ms}ms;`));
    }
    expect(tokens).toContain(`--mike-motion-ease-out: ${MOTION_EASE_OUT};`);
    expect(tokens).toContain(`--mike-motion-ease-exit: ${MOTION_EASE_EXIT};`);
    expect(MOTION_EASE_OUT).toBe("cubic-bezier(0.22, 1, 0.36, 1)");
  });

  it("the toast enters on the settle curve and fades only under reduced motion", () => {
    expect(toastCss).toContain("var(--mike-motion-ease-out, cubic-bezier(0.22, 1, 0.36, 1))");
    const reduced = toastCss.slice(toastCss.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/transform: none !important;/);
    expect(reduced).toMatch(/transition: opacity var\(--mike-motion-toast-fade, 200ms\) linear !important;/);
  });

  it("the Undo button meets a 44 pt hit target", () => {
    const rule = toastCss.slice(toastCss.indexOf(".mike-undo-toast__action {"));
    expect(rule).toMatch(/min-width: 44px;/);
    expect(rule).toMatch(/min-height: 44px;/);
  });

  it("app.css sheets share the settle curve", () => {
    expect(read("src/styles/app.css")).toMatch(/--mike-ease-sheet: var\(--mike-motion-ease-out, cubic-bezier\(0\.22, 1, 0\.36, 1\)\);/);
  });

  it("clears the workout mini-bar while it is on screen, and stays put without it", () => {
    // The mini-bar (.tr-bubble, train.css) sits 96 pt up and is at least 60 pt
    // tall: the toast's bottom edge goes to 96 + 60 + a 10 pt gap = 166 pt, above
    // the bar's top edge (156 pt).
    const barBottom = 96;
    const barHeight = 60;
    const gap = 10;
    expect(barBottom + barHeight).toBe(156);
    const lifted = toastCss.slice(toastCss.indexOf("/* ---------- workout mini-bar"));
    expect(lifted.length).toBeGreaterThan(0);
    const rules = lifted.slice(0, lifted.indexOf(".mike-undo-toast__message"));
    expect(rules).toMatch(/:root:has\(\.tr-bubble\) \.mike-undo-toast--compact/);
    expect(rules).toMatch(/:root:has\(\.tr-bubble\) \.mike-undo-toast--wide/);
    expect(rules).toMatch(/:root:has\(\.tr-bubble\) \.mike-undo-toast\.mike-undo-toast--train/);
    const offsets = rules.match(/bottom:\s*calc\([^;]*\);/g) ?? [];
    expect(offsets).toHaveLength(2);
    for (const rule of offsets) expect(rule).toContain(`${barBottom + barHeight + gap}px`);
    // Without the mini-bar the variants keep their own offsets and motion.
    expect(toastCss).toContain("bottom: calc(env(safe-area-inset-bottom, 0px) + var(--mike-undo-toast-bottom-compact, 42px));");
    expect(toastCss).toContain("bottom: calc(env(safe-area-inset-bottom, 0px) + var(--mike-undo-toast-bottom-wide, 16px));");
    expect(rules).not.toMatch(/animation|transition/);
  });
});
