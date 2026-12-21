/**
 * Barcode not found as a toast over Search foods (Fin, 2026-12-17: "it should almost pop up in a toast over
 * the search foods ui to where there is an option to either close the toast or add the new food").
 */
import { readFileSync } from "node:fs";
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UndoToastController } from "../src/components/motion/undoToastController";
import { UndoToastProvider, useUndoToast, type UndoToastApi } from "../src/components/motion/UndoToast";
import { customDraftForMiss, formatBarcodeDigits } from "../src/lib/barcodeMiss";
import { BarcodeScan } from "../src/components/BarcodeScan";

const seams = vi.hoisted(() => ({
  lookup: null as null | ((...args: any[]) => Promise<any>),
  native: null as null | { startScan: () => Promise<any>; cancelScan: () => Promise<void> },
}));
vi.mock("../src/lib/barcodeLookup", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/barcodeLookup")>();
  return { ...actual, lookupBarcode: (...args: Parameters<typeof actual.lookupBarcode>) => (seams.lookup ? seams.lookup(...args) : actual.lookupBarcode(...args)) };
});
vi.mock("../src/lib/nativeBarcode", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/nativeBarcode")>();
  return { ...actual, nativeBarcodePlugin: () => seams.native ?? undefined };
});
vi.mock("../src/lib/barcodeCapture", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/barcodeCapture")>();
  return { ...actual, startBarcodeCapture: () => new Promise<void>(() => undefined) };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const proto = HTMLDialogElement.prototype as any;
  proto.showModal = proto.showModal ?? function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
  proto.close = proto.close ?? function (this: HTMLDialogElement) { this.removeAttribute("open"); };
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  seams.lookup = null; seams.native = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); }); };

describe("miss helpers", () => {
  it("formats the code as printed and builds a custom food draft with it", () => {
    expect(formatBarcodeDigits("084712903460")).toBe("0 84712 90346 0");
    const draft = customDraftForMiss({ digits: "016000275287" });
    expect(draft).toMatchObject({ name: "", gtinUpc: "016000275287", submitToDb: true });
  });
});

describe("notice toast", () => {
  it("a sticky notice never times out; close dismisses it without running the action", () => {
    vi.useFakeTimers();
    const c = new UndoToastController();
    const onUndo = vi.fn(); const onDismiss = vi.fn();
    const { id } = c.show({ message: "Barcode not found", detail: "0 84712 90346 0", undoLabel: "Add food", variant: "notice", closable: true, sticky: true, onUndo, onDismiss });
    vi.advanceTimersByTime(60_000);
    expect(c.getSnapshot()).toEqual([expect.objectContaining({ id, state: "open", detail: "0 84712 90346 0", closable: true, variant: "notice" })]);
    c.dismiss(id);
    expect(onDismiss).toHaveBeenCalledWith("dismissed");
    expect(onUndo).not.toHaveBeenCalled();
  });

  it("renders the title, digits, Add food and a close button", async () => {
    let api: UndoToastApi | null = null;
    const onUndo = vi.fn();
    function Grab() { const t = useUndoToast(); useEffect(() => { api = t; }, [t]); return null; }
    await act(async () => { root.render(createElement(UndoToastProvider, null, createElement(Grab))); });
    await act(async () => { api!.showUndoToast({ message: "Barcode not found", detail: "0 84712 90346 0", undoLabel: "Add food", variant: "notice", closable: true, sticky: true, onUndo }); });
    const toastEl = document.querySelector('[data-testid="undo-toast"]')!;
    expect(toastEl.className).toContain("mike-undo-toast--notice");
    expect(toastEl.querySelector(".mike-undo-toast__message")?.textContent).toBe("Barcode not found");
    expect(toastEl.querySelector(".mike-undo-toast__detail")?.textContent).toBe("0 84712 90346 0");
    expect(toastEl.querySelector('[data-testid="undo-toast-action"]')?.textContent).toBe("Add food");
    const close = toastEl.querySelector<HTMLButtonElement>('[data-testid="undo-toast-close"]')!;
    expect(close.getAttribute("aria-label")).toBe("Dismiss");
    await act(async () => { close.click(); });
    expect(onUndo).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="undo-toast"]')?.getAttribute("data-state")).toBe("closing");
  });
});

describe("scanner hands a miss back instead of showing the page", () => {
  it("closes and calls onNotFound with the digits; no Barcode not found page", async () => {
    seams.lookup = vi.fn(async () => ({ status: "not-found", message: "no product matched this barcode" }));
    seams.native = { startScan: vi.fn(async () => ({ status: "matched", digits: "016000275287", format: "upc12" })), cancelScan: vi.fn(async () => undefined) };
    const onNotFound = vi.fn(); const onClose = vi.fn();
    await act(async () => { root.render(createElement(BarcodeScan, { onClose, onSelect: vi.fn(), onCreate: vi.fn(), onCreateWithDraft: vi.fn(), onNotFound })); });
    await flush();
    expect(onNotFound).toHaveBeenCalledTimes(1);
    expect(onNotFound.mock.calls[0][0]).toEqual({ digits: "016000275287" });
    expect(onClose).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="barcode-not-found"]')).toBeNull();
  });

  it("without onNotFound (desktop, first meal without a toast) the full page still shows", async () => {
    seams.lookup = vi.fn(async () => ({ status: "not-found", message: "no product matched this barcode" }));
    seams.native = { startScan: vi.fn(async () => ({ status: "matched", digits: "016000275287", format: "upc12" })), cancelScan: vi.fn(async () => undefined) };
    await act(async () => { root.render(createElement(BarcodeScan, { onClose: vi.fn(), onSelect: vi.fn(), onCreate: vi.fn(), onCreateWithDraft: vi.fn() })); });
    await flush();
    expect(host.querySelector('[data-testid="barcode-not-found"]')).not.toBeNull();
  });

  /* Fin, 2026-12-20: "Barcode not recognized. Would you like to add food?" with an Add food button. */
  it("Search foods shows the miss as a sticky notice toast: Barcode not recognized, Would you like to add food?, Add food", () => {
    const src = readFileSync("src/components/SearchScreen.tsx", "utf8");
    expect(src).toMatch(/onNotFound=\{!desktop && undoToast \?/);
    expect(src).toMatch(/message: t\("Barcode not recognized"\),\s+detail: t\("Would you like to add food\?"\),\s+undoLabel: t\("Add food"\)/);
    expect(src).not.toMatch(/message: "Barcode not found"/);
    expect(src).toMatch(/variant: "notice"[\s\S]{0,40}closable: true[\s\S]{0,40}sticky: true/);
    // Add food photographs the package where a label reader is set up; otherwise the typed form, barcode filled in.
    expect(src).toMatch(/if \(packageScanAvailable\(\)\) \{[\s\S]{0,80}setPackageMiss\(miss\);\s+\} else createCustom\(customDraftForMiss\(miss\)\);/);
  });
});

describe("notice slides up and can be swiped away", () => {
  const css = readFileSync("src/styles/undo-toast.css", "utf8");

  it("slides from below the screen edge on the drawer curve, with no scale, and leaves the same way", () => {
    const notice = css.slice(css.indexOf("/* Barcode not recognized (Fin, 2026-12-20)"));
    expect(notice).toMatch(/--mike-undo-toast-away: calc\(100% \+ 24px \+ env\(safe-area-inset-bottom, 0px\)\)/);
    expect(notice).toMatch(/\.mike-undo-toast--notice \{[\s\S]*?transform: translate3d\(0, var\(--mike-undo-toast-away\), 0\);/);
    expect(notice).toMatch(/\.mike-undo-toast--notice\[data-state="open"\] \{\s+transform: translate3d\(0, var\(--mike-undo-toast-drag, 0px\), 0\);/);
    expect(notice).toMatch(/transform 460ms cubic-bezier\(0\.32, 0\.72, 0, 1\)/);
    expect(notice).toMatch(/\.mike-undo-toast--notice\[data-state="closing"\] \{\s+transform: translate3d\(0, var\(--mike-undo-toast-away\), 0\);/);
    expect(notice).toMatch(/\.mike-undo-toast--notice\[data-dragging="true"\] \{\s+transition: none;/);
    // Reduced motion: still only a fade.
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s+\.mike-undo-toast--notice,\s+\.mike-undo-toast--notice\[data-state\] \{\s+transform: none !important;/);
  });

  async function showNotice(onUndo = vi.fn()) {
    let api: UndoToastApi | null = null;
    function Grab() { const t = useUndoToast(); useEffect(() => { api = t; }, [t]); return null; }
    await act(async () => { root.render(createElement(UndoToastProvider, null, createElement(Grab))); });
    await act(async () => {
      api!.showUndoToast({ message: "Barcode not recognized", detail: "Would you like to add food?", undoLabel: "Add food", variant: "notice", closable: true, sticky: true, onUndo });
    });
    return document.querySelector<HTMLDivElement>('[data-testid="undo-toast"]')!;
  }
  const touch = (el: Element, type: string, y: number) => {
    const event = new Event(type, { bubbles: true }) as Event & { touches: unknown; changedTouches: unknown };
    const point = [{ clientY: y, clientX: 0 }];
    Object.assign(event, { touches: type === "touchend" ? [] : point, changedTouches: point });
    el.dispatchEvent(event);
  };

  it("a downward drag follows the finger and a long enough one dismisses", async () => {
    const toastEl = await showNotice();
    expect(toastEl.querySelector(".mike-undo-toast__message")?.textContent).toBe("Barcode not recognized");
    expect(toastEl.querySelector(".mike-undo-toast__detail")?.textContent).toBe("Would you like to add food?");
    await act(async () => { touch(toastEl, "touchstart", 600); touch(toastEl, "touchmove", 640); });
    expect(toastEl.dataset.dragging).toBe("true");
    expect(toastEl.style.getPropertyValue("--mike-undo-toast-drag")).toBe("40px");
    await act(async () => { touch(toastEl, "touchmove", 700); });
    await new Promise((resolve) => setTimeout(resolve, 40));
    await act(async () => { touch(toastEl, "touchend", 700); });
    expect(toastEl.dataset.dragging).toBeUndefined();
    expect(document.querySelector('[data-testid="undo-toast"]')?.getAttribute("data-state")).toBe("closing");
  });

  it("a short slow drag springs back; a tap never moves it; upward barely gives", async () => {
    const onUndo = vi.fn();
    const toastEl = await showNotice(onUndo);
    await act(async () => { touch(toastEl, "touchstart", 600); touch(toastEl, "touchmove", 602); });
    expect(toastEl.dataset.dragging).toBeUndefined();
    await act(async () => { touch(toastEl, "touchmove", 560); });
    expect(toastEl.style.getPropertyValue("--mike-undo-toast-drag")).toBe("-8px");
    await act(async () => { touch(toastEl, "touchmove", 620); });
    await new Promise((resolve) => setTimeout(resolve, 120));
    await act(async () => { touch(toastEl, "touchend", 620); });
    expect(toastEl.getAttribute("data-state")).toBe("open");
    expect(toastEl.style.getPropertyValue("--mike-undo-toast-drag")).toBe("0px");
    expect(onUndo).not.toHaveBeenCalled();
  });
});
