/**
 * Race guards for the web PackageCamera (Fin, 2026-12-20): a photo whose preparation is still in flight when
 * the person leaves the step (Back, Type it in, close, unmount) must be dropped, never uploaded; the step
 * heading must stay visible through quick reversals and a mid-exit switch to reduced motion; and a refused
 * video play() must fall back to a usable photo picker instead of a frozen frame behind a live shutter.
 */
import { StrictMode, act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LabelScanReply } from "../services/llm-gateway/src/shared/labelScan";

const seams = vi.hoisted(() => ({
  labelScan: null as null | ((...args: any[]) => Promise<any>),
  prepare: null as null | ((source: unknown, edge: number) => Promise<string>),
}));
vi.mock("../src/lib/llmGateway", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/llmGateway")>();
  return {
    ...actual,
    gatewayAvailable: () => true,
    gatewayUrl: () => "https://gateway.test",
    labelScan: (...args: any[]) => (seams.labelScan ? seams.labelScan(...args) : Promise.resolve(null)),
    resizeForUpload: (source: unknown, edge: number) => (seams.prepare ? seams.prepare(source, edge) : Promise.resolve(`data:image/jpeg;base64,${edge}`)),
  };
});
vi.mock("../src/lib/labelOcr", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/labelOcr")>();
  return {
    ...actual,
    cloudLabelOcrAvailable: () => false,
    analyzeNutritionLabelPhoto: () => Promise.reject(new Error("not_configured")),
    submitBarcodeLabel: () => Promise.resolve(true),
  };
});
vi.mock("../src/lib/nativeFoodVision", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/nativeFoodVision")>();
  // No native plugin: the web camera opens directly.
  return { ...actual, nativeFoodVisionPlugin: () => undefined };
});

import { PackageScan } from "../src/components/PackageScan";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function reply(): LabelScanReply {
  return {
    name: "Honey oat clusters",
    brand: "Northfield",
    category: "Breakfast cereal",
    serving: { text: "1 cup (40 g)", amount: 1, unit: "cup", metricAmount: 40, metricUnit: "g", perHundred: false },
    servingsPerContainer: 9,
    perServing: { energy: 160, protein: 3 },
    convertedFromDv: [],
    confidence: 0.92,
    warnings: [],
    barcode: "016000275287",
    model: "gemini-3.5-flash-lite",
    escalated: false,
    latencyMs: 900,
  };
}

let mounted: { root: Root; host: HTMLElement } | undefined;
afterEach(() => {
  if (mounted) act(() => mounted!.root.unmount());
  mounted = undefined;
  document.body.innerHTML = "";
  vi.useRealTimers();
  restoreMediaStubs();
  window.matchMedia = originalMatchMedia;
});

const flush = async () => { for (let i = 0; i < 8; i += 1) await act(async () => { await Promise.resolve(); }); };

interface Spies {
  onClose: ReturnType<typeof vi.fn>;
  onTypeIn: ReturnType<typeof vi.fn>;
  onSaved: ReturnType<typeof vi.fn>;
}
const spies = (): Spies => ({ onClose: vi.fn(), onTypeIn: vi.fn(), onSaved: vi.fn() });

async function mountScan(s: Spies, options: { strict?: boolean } = {}): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mounted = { root, host };
  const node: ReactNode = createElement(AuthProvider, null, createElement(AppStateProvider, null,
    createElement(PackageScan, { barcode: "016000275287", onClose: s.onClose, onTypeIn: s.onTypeIn, onSaved: s.onSaved })));
  await act(async () => { root.render(options.strict ? createElement(StrictMode, null, node) : node); });
  await flush();
  return document.body;
}

const button = (host: HTMLElement, label: string) => Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => { el!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  await flush();
};
const title = (host: HTMLElement) => host.querySelector('[data-testid="package-camera-title"]')?.textContent;
const heading = (host: HTMLElement) => host.querySelector(".package-heading");

/** Pick a file through the hidden input; `prepare` controls when the accept resolves. */
async function pick(host: HTMLElement, name: string) {
  const input = host.querySelector<HTMLInputElement>('[data-testid="package-photo-input"]')!;
  const file = new File(["x"], name, { type: "image/jpeg" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await flush();
}

/** A prepare() whose resolution the test releases by hand. */
function deferredPrepare() {
  let release: (value: string) => void = () => undefined;
  const prepare = vi.fn(() => new Promise<string>((resolve) => { release = resolve; }));
  seams.prepare = prepare;
  return { prepare, release: (value = "data:image/jpeg;base64,LATE") => release(value) };
}

/* ------------------------- matchMedia and media stubs ------------------------- */

const originalMatchMedia = window.matchMedia;

/** A matchMedia stub whose reduced-motion answer the test can flip, firing change listeners. */
function stubMatchMedia(initialReduced: boolean) {
  const listeners = new Set<() => void>();
  let reduced = initialReduced;
  const mql = (matches: boolean) => ({
    get matches() { return matches; },
    media: "(prefers-reduced-motion: reduce)",
    onchange: null,
    addEventListener: (_: string, cb: () => void) => { listeners.add(cb); },
    removeEventListener: (_: string, cb: () => void) => { listeners.delete(cb); },
    addListener: (cb: () => void) => { listeners.add(cb); },
    removeListener: (cb: () => void) => { listeners.delete(cb); },
    dispatchEvent: () => false,
  });
  const reducedMql = mql(initialReduced);
  Object.defineProperty(reducedMql, "matches", { get: () => reduced });
  window.matchMedia = vi.fn((query: string) => (query.includes("prefers-reduced-motion") ? reducedMql : mql(false))) as unknown as typeof window.matchMedia;
  return {
    set(next: boolean) {
      reduced = next;
      listeners.forEach((cb) => cb());
    },
  };
}

const originalPlay = Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, "play");
const originalMediaDevices = Object.getOwnPropertyDescriptor(window.navigator, "mediaDevices");
// happy-dom type-checks srcObject against its own MediaStream class; a plain fake stream would throw.
const originalSrcObject = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "srcObject");

function restoreMediaStubs() {
  if (originalPlay) Object.defineProperty(HTMLVideoElement.prototype, "play", originalPlay);
  else delete (HTMLVideoElement.prototype as unknown as Record<string, unknown>).play;
  if (originalMediaDevices) Object.defineProperty(window.navigator, "mediaDevices", originalMediaDevices);
  else delete (window.navigator as unknown as Record<string, unknown>).mediaDevices;
  if (originalSrcObject) Object.defineProperty(HTMLMediaElement.prototype, "srcObject", originalSrcObject);
}

/** Fake camera stream whose play() the test controls. */
function stubCamera(play: () => Promise<void>) {
  const stop = vi.fn();
  const stream = { getTracks: () => [{ stop, kind: "video" }] } as unknown as MediaStream;
  const getUserMedia = vi.fn(async () => stream);
  Object.defineProperty(window.navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
  Object.defineProperty(HTMLMediaElement.prototype, "srcObject", {
    get(this: HTMLMediaElement) { return (this as unknown as { __src: unknown }).__src ?? null; },
    set(this: HTMLMediaElement, value: unknown) { (this as unknown as { __src: unknown }).__src = value; },
    configurable: true,
  });
  Object.defineProperty(HTMLVideoElement.prototype, "play", { value: vi.fn(play), configurable: true, writable: true });
  return { getUserMedia, stop };
}

beforeEach(() => {
  seams.labelScan = null;
  seams.prepare = null;
  window.localStorage.clear();
  stubMatchMedia(false);
  // No camera by default: the picker path, like a desktop browser without a camera.
  delete (window.navigator as unknown as Record<string, unknown>).mediaDevices;
});

/* --------------------------------- Races --------------------------------- */

describe("package camera capture races", () => {
  it("a photo still preparing when Back closes the camera is dropped: no upload, no read", async () => {
    vi.useFakeTimers();
    const { prepare, release } = deferredPrepare();
    const labelScan = vi.fn(async () => reply());
    seams.labelScan = labelScan;
    const s = spies();
    const host = await mountScan(s);
    await pick(host, "label.jpg");
    expect(prepare).toHaveBeenCalledTimes(1);

    await click(button(host, "Search"));
    expect(s.onClose).toHaveBeenCalledTimes(1);

    // The preparation finishes late, after the person left: it must go nowhere.
    await act(async () => { release(); });
    await flush();
    expect(labelScan).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="package-scan-reading"]')).toBeNull();
    expect(host.querySelector('[data-testid="package-camera"]')).not.toBeNull();
  });

  it("a front photo still preparing when Back returns to the label step is dropped, and the camera stays on step 1", async () => {
    vi.useFakeTimers();
    seams.prepare = vi.fn(async (_source: unknown, edge: number) => `data:image/jpeg;base64,EDGE${edge}`);
    const labelScan = vi.fn(async () => reply());
    seams.labelScan = labelScan;
    const s = spies();
    const host = await mountScan(s);
    await pick(host, "label.jpg");
    expect(title(host)).toBe("Take picture of nutrition label");

    // The front photo starts preparing, then the person goes Back before it finishes.
    const late = deferredPrepare();
    await pick(host, "front.jpg");
    expect(late.prepare).toHaveBeenCalledTimes(1);
    await click(button(host, "Back"));
    expect(host.querySelector(".package-thumb")).toBeNull();

    await act(async () => { late.release(); });
    await flush();
    expect(labelScan).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="package-scan-reading"]')).toBeNull();
    expect(title(host)).toBe("Take picture of nutrition label");
    expect(button(host, "Search")).toBeTruthy();
  });

  it("a photo still preparing when Type it in is chosen is dropped: the typed form wins, nothing uploads", async () => {
    vi.useFakeTimers();
    const { release } = deferredPrepare();
    const labelScan = vi.fn(async () => reply());
    seams.labelScan = labelScan;
    const s = spies();
    const host = await mountScan(s);
    await pick(host, "label.jpg");

    await click(button(host, "Type it in"));
    expect(s.onTypeIn).toHaveBeenCalledTimes(1);

    await act(async () => { release(); });
    await flush();
    expect(labelScan).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="package-scan-reading"]')).toBeNull();
  });

  it("a photo still preparing when the camera unmounts goes nowhere (also under StrictMode)", async () => {
    vi.useFakeTimers();
    const { release } = deferredPrepare();
    const labelScan = vi.fn(async () => reply());
    seams.labelScan = labelScan;
    const s = spies();
    const host = await mountScan(s, { strict: true });
    await pick(host, "label.jpg");

    act(() => mounted!.root.unmount());
    mounted = undefined;
    await act(async () => { release(); });
    await flush();
    expect(labelScan).not.toHaveBeenCalled();
    expect(s.onSaved).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="package-scan-reading"]')).toBeNull();
  });

  it("a preparation that fails after Back shows no stale error on the step the person returned to", async () => {
    vi.useFakeTimers();
    seams.prepare = vi.fn(async (_source: unknown, edge: number) => `data:image/jpeg;base64,EDGE${edge}`);
    const s = spies();
    const host = await mountScan(s);
    await pick(host, "label.jpg");

    // The front photo's preparation fails late, after the person has already gone Back.
    let rejectPrepare: (err: unknown) => void = () => undefined;
    seams.prepare = vi.fn(() => new Promise<string>((_, reject) => { rejectPrepare = reject; }));
    await pick(host, "front.jpg");
    await click(button(host, "Back"));
    await act(async () => { rejectPrepare(new Error("bad photo")); });
    await flush();
    expect(host.querySelector(".package-camera [role=alert]")).toBeNull();
    expect(title(host)).toBe("Take picture of nutrition label");
  });
});

/* --------------------------- Heading through reversals --------------------------- */

describe("package camera heading", () => {
  it("Back during the 150ms exit brings the label heading straight back, visible, and the stale timer never fires", async () => {
    vi.useFakeTimers();
    seams.prepare = vi.fn(async (_source: unknown, edge: number) => `data:image/jpeg;base64,EDGE${edge}`);
    const s = spies();
    const host = await mountScan(s);
    await pick(host, "label.jpg");
    // Step 2 is arriving: the old heading is leaving.
    expect(heading(host)?.hasAttribute("data-leaving")).toBe(true);

    await click(button(host, "Back"));
    expect(title(host)).toBe("Take picture of nutrition label");
    expect(heading(host)?.hasAttribute("data-leaving")).toBe(false);

    // The cleared exit timer must not fire late and hide or swap the heading.
    await act(async () => { vi.advanceTimersByTime(1000); });
    await flush();
    expect(title(host)).toBe("Take picture of nutrition label");
    expect(heading(host)?.hasAttribute("data-leaving")).toBe(false);
  });

  it("switching to reduced motion mid-exit lands the latest step heading visible at once", async () => {
    vi.useFakeTimers();
    const motion = stubMatchMedia(false);
    seams.prepare = vi.fn(async (_source: unknown, edge: number) => `data:image/jpeg;base64,EDGE${edge}`);
    const s = spies();
    const host = await mountScan(s);
    await pick(host, "label.jpg");
    expect(heading(host)?.hasAttribute("data-leaving")).toBe(true);
    expect(title(host)).toBe("Take picture of nutrition label");

    await act(async () => { motion.set(true); });
    await flush();
    expect(title(host)).toBe("Now take a picture of the front of the package");
    expect(heading(host)?.hasAttribute("data-leaving")).toBe(false);

    await act(async () => { vi.advanceTimersByTime(1000); });
    await flush();
    expect(title(host)).toBe("Now take a picture of the front of the package");
    expect(heading(host)?.hasAttribute("data-leaving")).toBe(false);
  });

  it("with reduced motion on from the start, steps switch without any leaving state", async () => {
    vi.useFakeTimers();
    stubMatchMedia(true);
    seams.prepare = vi.fn(async (_source: unknown, edge: number) => `data:image/jpeg;base64,EDGE${edge}`);
    const s = spies();
    const host = await mountScan(s);
    await pick(host, "label.jpg");
    expect(title(host)).toBe("Now take a picture of the front of the package");
    expect(heading(host)?.hasAttribute("data-leaving")).toBe(false);
  });
});

/* ------------------------------ Video play refusal ------------------------------ */

describe("package camera video play refusal", () => {
  it("a refused play() stops the camera and offers a working photo picker instead of a frozen frame", async () => {
    vi.useFakeTimers();
    const { getUserMedia, stop } = stubCamera(() => Promise.reject(new DOMException("Not allowed", "NotAllowedError")));
    seams.prepare = vi.fn(async (_source: unknown, edge: number) => `data:image/jpeg;base64,EDGE${edge}`);
    let releaseRead: (value: LabelScanReply) => void = () => undefined;
    const labelScan = vi.fn(() => new Promise<LabelScanReply>((resolve) => { releaseRead = resolve; }));
    seams.labelScan = labelScan;
    const s = spies();
    const host = await mountScan(s);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    await flush();

    // The camera is stopped and the picker replaces the shutter.
    expect(stop).toHaveBeenCalled();
    expect(host.querySelector('[data-testid="package-shutter"]')).toBeNull();
    expect(button(host, "Choose photo")).toBeTruthy();
    expect(host.querySelector(".package-stage")?.getAttribute("data-live")).toBe("off");
    expect(host.querySelector(".package-stage-off")?.textContent).toContain("Choose a photo of the nutrition label");

    // The picker is usable: both photos still flow through to the read and the review.
    await pick(host, "label.jpg");
    await pick(host, "front.jpg");
    expect(labelScan).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="package-scan-reading"]')).not.toBeNull();
    await act(async () => { releaseRead(reply()); });
    await flush();
    expect(host.querySelector('[data-testid="package-review"]')).not.toBeNull();
  });

  it("a play() that succeeds keeps the live shutter", async () => {
    vi.useFakeTimers();
    const { stop } = stubCamera(() => Promise.resolve());
    const s = spies();
    const host = await mountScan(s);
    await flush();
    expect(stop).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="package-shutter"]')).not.toBeNull();
    expect(host.querySelector(".package-stage")?.getAttribute("data-live")).toBe("live");
  });

  it("a play() that throws synchronously also stops the camera and offers a working picker", async () => {
    vi.useFakeTimers();
    const { getUserMedia, stop } = stubCamera(() => { throw new DOMException("Not allowed", "NotAllowedError"); });
    seams.prepare = vi.fn(async (_source: unknown, edge: number) => `data:image/jpeg;base64,EDGE${edge}`);
    const s = spies();
    const host = await mountScan(s);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    await flush();

    // A synchronous throw is a refusal too: no frozen frame behind a live shutter.
    expect(stop).toHaveBeenCalled();
    expect(host.querySelector('[data-testid="package-shutter"]')).toBeNull();
    expect(button(host, "Choose photo")).toBeTruthy();
    expect(host.querySelector(".package-stage")?.getAttribute("data-live")).toBe("off");
    expect(host.querySelector(".package-stage-off")?.textContent).toContain("Choose a photo of the nutrition label");

    // The picker is usable: a chosen photo is prepared and advances to the front step.
    await pick(host, "label.jpg");
    expect(seams.prepare).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(200); });
    await flush();
    expect(title(host)).toBe("Now take a picture of the front of the package");
  });
});
