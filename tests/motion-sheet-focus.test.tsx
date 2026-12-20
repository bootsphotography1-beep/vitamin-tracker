/**
 * MotionSheet focus containment: Tab / Shift+Tab wrap inside the aria-modal
 * panel (skipping hidden and disabled controls, coping with an empty panel
 * and the initial panel focus), respect defaultPrevented and nested or
 * portaled controls, and leave Escape and the opener focus hand-back intact.
 */
import { act, createElement, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MotionSheet } from "../src/components/motion/MotionSheet";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

function key(keyName: string, init: KeyboardEventInit = {}) {
  return new KeyboardEvent("keydown", { key: keyName, bubbles: true, cancelable: true, ...init });
}

describe("MotionSheet focus containment", () => {
  let host: HTMLDivElement;
  let root: Root;
  let originalMatchMedia: typeof window.matchMedia;
  const onClose = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    originalMatchMedia = window.matchMedia;
    stubReduceMotion(false);
    onClose.mockReset();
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

  function render(open: boolean, children: ReactNode, extra: Record<string, unknown> = {}) {
    act(() => {
      root.render(createElement(MotionSheet, { open, onClose, "aria-label": "Sheet", ...extra }, children));
    });
  }

  const panel = (testid = "motion-sheet") =>
    document.body.querySelector<HTMLElement>(`[data-testid='${testid}']`);

  function press(el: HTMLElement, event: KeyboardEvent) {
    act(() => {
      el.dispatchEvent(event);
    });
  }

  it("wraps Tab from the last control to the first and Shift+Tab from the first to the last", () => {
    render(true, [
      createElement("button", { key: "a", type: "button" }, "A"),
      createElement("button", { key: "b", type: "button" }, "B"),
      createElement("button", { key: "c", type: "button" }, "C"),
    ]);
    const [a, b, c] = Array.from(panel()!.querySelectorAll("button"));

    c.focus();
    const fwd = key("Tab");
    press(c, fwd);
    expect(fwd.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(a);

    a.focus();
    const back = key("Tab", { shiftKey: true });
    press(a, back);
    expect(back.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(c);

    // A middle control keeps the browser's natural Tab behaviour.
    b.focus();
    const mid = key("Tab");
    press(b, mid);
    expect(mid.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(b);
  });

  it("keeps focus on the panel when there is nothing focusable", () => {
    render(true, createElement("p", null, "No controls here"));
    const p = panel()!;
    expect(document.activeElement).toBe(p);

    const fwd = key("Tab");
    press(p, fwd);
    expect(fwd.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(p);

    const back = key("Tab", { shiftKey: true });
    press(p, back);
    expect(back.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(p);
  });

  it("skips disabled, hidden, and negative-tabindex controls when wrapping", () => {
    render(true, [
      createElement("button", { key: "a", type: "button" }, "A"),
      createElement("button", { key: "b", type: "button", disabled: true }, "B"),
      createElement("button", { key: "c", type: "button", style: { display: "none" } }, "C"),
      createElement("button", { key: "d", type: "button", hidden: true }, "D"),
      createElement("button", { key: "e", type: "button", style: { visibility: "hidden" } }, "E"),
      createElement("button", { key: "f", type: "button", tabIndex: -1 }, "F"),
      createElement("input", { key: "g", type: "hidden" }),
      createElement(
        "span",
        { key: "h", "aria-hidden": true },
        createElement("button", { type: "button" }, "H"),
      ),
      createElement(
        "div",
        { key: "i", style: { display: "none" } },
        createElement("button", { type: "button" }, "I"),
      ),
      createElement("button", { key: "j", type: "button" }, "J"),
    ]);
    const buttons = Array.from(panel()!.querySelectorAll("button"));
    const first = buttons[0]; // A
    const last = buttons[buttons.length - 1]; // J

    last.focus();
    const fwd = key("Tab");
    press(last, fwd);
    expect(fwd.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    first.focus();
    const back = key("Tab", { shiftKey: true });
    press(first, back);
    expect(back.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
  });

  it("tabs from the initial panel focus into the controls", () => {
    render(true, [
      createElement("button", { key: "a", type: "button" }, "A"),
      createElement("button", { key: "b", type: "button" }, "B"),
    ]);
    const p = panel()!;
    const buttons = p.querySelectorAll("button");
    expect(document.activeElement).toBe(p);

    const fwd = key("Tab");
    press(p, fwd);
    expect(fwd.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(buttons[0]);

    p.focus();
    const back = key("Tab", { shiftKey: true });
    press(p, back);
    expect(back.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(buttons[buttons.length - 1]);
  });

  it("leaves Tab alone when a control already handled the keydown", () => {
    const handled = vi.fn();
    render(true, [
      createElement("button", { key: "a", type: "button" }, "A"),
      createElement(
        "button",
        {
          key: "b",
          type: "button",
          onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => {
            handled();
            event.preventDefault();
          },
        },
        "B",
      ),
    ]);
    const b = panel()!.querySelectorAll("button")[1];
    b.focus();
    const ev = key("Tab");
    press(b, ev);
    expect(handled).toHaveBeenCalledTimes(1);
    expect(ev.defaultPrevented).toBe(true);
    // The trap must not yank focus away to the first control.
    expect(document.activeElement).toBe(b);
  });

  it("ignores keys from a portaled control outside the panel DOM", () => {
    render(true, [
      createElement("button", { key: "a", type: "button" }, "A"),
      createPortal(
        createElement("button", { type: "button", "data-testid": "portaled-control" }, "P"),
        document.body,
      ),
    ]);
    const portaled = document.body.querySelector<HTMLElement>("[data-testid='portaled-control']")!;
    portaled.focus();

    // Escape inside a portaled (e.g. nested-sheet) control must not close this sheet.
    press(portaled, key("Escape"));
    expect(onClose).not.toHaveBeenCalled();

    // Nor may Tab be trapped by this sheet while focus is in the portaled control.
    const tab = key("Tab");
    press(portaled, tab);
    expect(tab.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(portaled);
  });

  it("lets a nested sheet keep its own Escape and Tab", () => {
    const outerClose = vi.fn();
    const innerClose = vi.fn();
    act(() => {
      root.render(
        createElement(
          MotionSheet,
          { open: true, onClose: outerClose, "aria-label": "Outer", "data-testid": "outer-sheet" },
          createElement("button", { type: "button" }, "Outer button"),
          createElement(
            MotionSheet,
            { open: true, onClose: innerClose, "aria-label": "Inner", "data-testid": "inner-sheet" },
            createElement("button", { type: "button" }, "Inner A"),
            createElement("button", { type: "button" }, "Inner B"),
            createElement("button", { type: "button" }, "Inner C"),
          ),
        ),
      );
    });
    const inner = panel("inner-sheet")!;
    const [ia, ib, ic] = Array.from(inner.querySelectorAll("button"));

    // Escape in the nested sheet closes only the nested sheet.
    ia.focus();
    press(ia, key("Escape"));
    expect(innerClose).toHaveBeenCalledTimes(1);
    expect(outerClose).not.toHaveBeenCalled();

    // Tab in the middle of the nested sheet is nobody's wrap: the outer
    // sheet must not prevent it or pull focus to its own controls.
    ib.focus();
    const mid = key("Tab");
    press(ib, mid);
    expect(mid.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(ib);
    expect(outerClose).not.toHaveBeenCalled();

    // Tab at the nested sheet's last control wraps inside the nested sheet.
    ic.focus();
    const fwd = key("Tab");
    press(ic, fwd);
    expect(fwd.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(ia);
    expect(outerClose).not.toHaveBeenCalled();
  });

  it("still closes on Escape and hands focus back to the opener", () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
    render(true, createElement("button", { type: "button" }, "A"));
    expect(document.activeElement).toBe(panel());

    press(panel()!, key("Escape"));
    expect(onClose).toHaveBeenCalledTimes(1);

    render(false, createElement("button", { type: "button" }, "A"));
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("does not trap Tab once the sheet is closing", () => {
    render(true, createElement("button", { type: "button" }, "A"));
    render(false, createElement("button", { type: "button" }, "A"));
    const p = panel()!;
    expect(p.dataset.state).toBe("closing");
    const ev = key("Tab");
    press(p, ev);
    expect(ev.defaultPrevented).toBe(false);
  });
});
