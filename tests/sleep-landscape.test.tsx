import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SleepLandscape } from "../src/components/SleepLandscape";
import {
  isLandscapeLocked,
  lockLandscape,
  lockPortrait,
  subscribeLandscapeLock,
} from "../src/lib/nativeOrientation";
import { analyzeSleepNight, clockLabel, type ReadySleepAnalysis } from "../src/lib/sleepAnalysis";
import { FIXTURE_DATE, FIXTURE_FULL, FIXTURE_FULL_EXPECTED as X, FIXTURE_NO_HR } from "./fixtures/sleepAnalysisFixtures";

const noop = () => undefined;

function ready(data = FIXTURE_FULL): ReadySleepAnalysis {
  const a = analyzeSleepNight(data);
  if (a.kind !== "ready") throw new Error(`expected a ready night, got ${a.kind}`);
  return a;
}

let mounted: { root: Root; host: HTMLElement } | null = null;
function mount(a: ReadySleepAnalysis = ready(), onClose: () => void = noop): HTMLElement {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(createElement(SleepLandscape, { analysis: a, date: FIXTURE_DATE, onClose })));
  mounted = { root, host };
  return host;
}

const overlay = () => document.body.querySelector<HTMLElement>('[data-testid="sl-landscape"]');
const q = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);

function installOrientation() {
  const lockLandscape = vi.fn(async () => undefined);
  const lockPortrait = vi.fn(async () => undefined);
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    Plugins: { MikeOrientation: { lockLandscape, lockPortrait } },
  };
  return { lockLandscape, lockPortrait };
}

function setViewport(width: number, height: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
}

function fire(el: EventTarget, type: string, init: Record<string, unknown>) {
  act(() => {
    const event = new Event(type, { bubbles: true }) as Event & Record<string, unknown>;
    Object.assign(event, { pointerId: 1, pointerType: "touch", button: 0 }, init);
    el.dispatchEvent(event);
  });
}

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 220));
  });

const ORIGINAL_VIEWPORT = { width: window.innerWidth, height: window.innerHeight };

/** jsdom / happy-dom report 0 for clientWidth / clientHeight and an unrotated
 *  rect. A real CSS rotate(90deg) swaps the *screen* rect only, so stub both to
 *  reproduce the rotated element the web build actually renders. The getters
 *  live on different prototypes per DOM implementation, so patch both. */
let restoreMetrics: (() => void) | null = null;

function stubElementMetrics(client: { width: number; height: number }, rect: { width: number; height: number }) {
  const protos = [Element.prototype, HTMLElement.prototype] as unknown as Record<string, unknown>[];
  const keys = ["clientWidth", "clientHeight", "getBoundingClientRect"] as const;
  const saved = protos.map((proto) => keys.map((key) => Object.getOwnPropertyDescriptor(proto, key)));
  const box = (): DOMRect => ({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: rect.width,
    bottom: rect.height,
    width: rect.width,
    height: rect.height,
    toJSON: () => ({}),
  });
  for (const proto of protos) {
    Object.defineProperty(proto, "clientWidth", { configurable: true, get: () => client.width });
    Object.defineProperty(proto, "clientHeight", { configurable: true, get: () => client.height });
    Object.defineProperty(proto, "getBoundingClientRect", { configurable: true, value: box });
  }
  restoreMetrics = () => {
    protos.forEach((proto, p) => {
      keys.forEach((key, k) => {
        const descriptor = saved[p][k];
        if (descriptor) Object.defineProperty(proto, key, descriptor);
        else delete proto[key];
      });
    });
    restoreMetrics = null;
  };
}

afterEach(async () => {
  restoreMetrics?.();
  if (mounted) {
    act(() => mounted!.root.unmount());
    mounted.host.remove();
    mounted = null;
  }
  await lockPortrait();
  setViewport(ORIGINAL_VIEWPORT.width, ORIGINAL_VIEWPORT.height);
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("SleepLandscape: contents", () => {
  it("renders the header, cycle band, four stage lanes and the heart-rate panel", () => {
    mount();
    const root = overlay()!;
    expect(root).not.toBeNull();
    expect(q("sl-title")!.textContent).toContain("Dec 4–5");
    expect(q("sl-title")!.textContent).toContain("8h 23m asleep");
    expect(q("sl-subtitle")!.textContent).toContain("94% efficient");
    expect(q("sl-subtitle")!.textContent).toContain("4 cycles");

    expect(root.querySelectorAll('[data-testid^="sl-cycle-"]')).toHaveLength(4);
    expect(q("sl-cycle-1")!.textContent).toContain("Cycle 1");

    const stages = q("sl-stages")!;
    for (const name of ["Awake", "REM", "Core", "Deep"]) expect(stages.textContent).toContain(name);

    // Two runs, split at the 04:22 → 05:30 gap: never one bridged line.
    expect(q("sl-hr-line")!.querySelectorAll("path.sl-hr")).toHaveLength(2);
    expect(q("sl-hr-avg")!.textContent).toContain("avg asleep 59");
    expect(q("sl-lowest")).not.toBeNull();

    expect(q("sl-total-deep")!.textContent).toContain("1h 50m");
    expect(q("sl-total-deep")!.textContent).toContain("%");
    expect(q("sl-total-hr")!.textContent).toContain("52 bpm");
    expect(q("sl-total-hr")!.textContent).toContain("59 bpm");
  });

  it("defaults the readout pill to the lowest reading", () => {
    mount();
    const readout = q("sl-readout")!;
    expect(readout.dataset.active).toBe("false");
    expect(readout.textContent).toContain(clockLabel(X.lowest.ms));
    expect(readout.textContent).toContain("Deep");
    expect(readout.textContent).toContain("52 bpm");
  });

  it("shows a note in the panel on a night without heart rate", () => {
    mount(ready(FIXTURE_NO_HR));
    expect(overlay()!.textContent).toContain("No heart rate recorded for this night.");
    expect(q("sl-hr-line")).toBeNull();
  });
});

describe("SleepLandscape: orientation", () => {
  it("asks the native plugin to lock landscape on open", () => {
    const { lockLandscape } = installOrientation();
    mount();
    expect(lockLandscape).toHaveBeenCalledTimes(1);
    expect(overlay()!.dataset.rotated).toBe("false");
  });

  it("turns the box 90° in CSS when portrait on the web (no plugin)", () => {
    setViewport(393, 852);
    mount();
    const root = overlay()!;
    expect(root.dataset.rotated).toBe("true");
    expect(root.className).toContain("is-rotated");
  });

  it("maps a pointer's clientY to the chart when the box is rotated", () => {
    setViewport(393, 852);
    mount();
    const surface = q("sl-surface")!;
    surface.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      right: 393,
      bottom: 852,
      width: 393,
      height: 852,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    // Top of the visual box is the start of the night.
    fire(surface, "pointerdown", { clientX: 200, clientY: 0 });
    expect(q("sl-readout")!.dataset.active).toBe("true");
    expect(q("sl-readout")!.textContent).toContain(clockLabel(X.startMs));
    fire(surface, "pointerup", { clientX: 200, clientY: 0 });
  });

  it("sizes the chart from the unrotated layout box, not the rotated screen rect", () => {
    setViewport(393, 852);
    // The rotated box's own layout box is 816 × 285; rotate(90deg) only swaps
    // the rect the screen sees.
    stubElementMetrics({ width: 816, height: 285 }, { width: 285, height: 816 });
    mount();
    expect(overlay()!.dataset.rotated).toBe("true");

    const svg = document.body.querySelector<SVGSVGElement>("svg.sl-svg")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 816 285");
    expect(svg.getAttribute("width")).toBe("816");
    expect(svg.getAttribute("height")).toBe("285");

    // The plot spans the whole landscape width and the heart-rate panel takes
    // every pixel the lanes leave, down to the time-axis band.
    const lane = document.body.querySelector<SVGRectElement>("rect.sl-lane")!;
    expect(Number(lane.getAttribute("width"))).toBe(816 - 52 - 34);
    const hrBg = document.body.querySelector<SVGRectElement>("rect.sl-hr-bg")!;
    expect(Number(hrBg.getAttribute("width"))).toBe(816 - 52 - 34);
    expect(Number(hrBg.getAttribute("y")) + Number(hrBg.getAttribute("height"))).toBe(285 - 20);
  });

  it("scrubs the whole rotated length from clientY", () => {
    setViewport(393, 852);
    stubElementMetrics({ width: 816, height: 285 }, { width: 285, height: 816 });
    const a = ready();
    mount(a);
    const surface = q("sl-surface")!;
    // Visual left→right is screen top→bottom once the box is rotated.
    fire(surface, "pointerdown", { clientX: 100, clientY: 0 });
    expect(q("sl-readout")!.textContent).toContain(clockLabel(a.startMs));
    fire(surface, "pointermove", { clientX: 100, clientY: 816 });
    expect(q("sl-readout")!.textContent).toContain(clockLabel(a.endMs));
    fire(surface, "pointerup", { clientX: 100, clientY: 816 });
  });

  it("closes when a native landscape view returns to portrait", async () => {
    installOrientation();
    const onClose = vi.fn();
    setViewport(852, 393);
    mount(ready(), onClose);
    setViewport(852, 393);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    setViewport(393, 852);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    await settle();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("tracks native landscape lock state and notifies subscribers", async () => {
    installOrientation();
    const listener = vi.fn();
    const unsubscribe = subscribeLandscapeLock(listener);

    expect(isLandscapeLocked()).toBe(false);
    await lockLandscape();
    expect(isLandscapeLocked()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    await lockPortrait();
    expect(isLandscapeLocked()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    await lockLandscape();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("calls lockPortrait in unmount cleanup when unmounted while locked", () => {
    const { lockLandscape: mockLockLandscape, lockPortrait: mockLockPortrait } = installOrientation();
    mount();
    expect(mockLockLandscape).toHaveBeenCalledTimes(1);
    expect(mockLockPortrait).not.toHaveBeenCalled();

    act(() => mounted!.root.unmount());
    mounted!.host.remove();
    mounted = null;

    expect(mockLockPortrait).toHaveBeenCalledTimes(1);
    expect(isLandscapeLocked()).toBe(false);
  });

  it("renders unrotated and uses full landscape dimensions on a 956×440 native viewport", () => {
    installOrientation();
    setViewport(956, 440);
    stubElementMetrics({ width: 920, height: 336 }, { width: 920, height: 336 });
    mount();

    const root = overlay()!;
    expect(root.dataset.rotated).toBe("false");
    expect(root.className).not.toContain("is-rotated");

    const svg = document.body.querySelector<SVGSVGElement>("svg.sl-svg")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 920 336");
    expect(svg.getAttribute("width")).toBe("920");
    expect(svg.getAttribute("height")).toBe("336");
  });
});

describe("SleepLandscape: scrubbing and closing", () => {
  it("scrubs the shared hairline and readout", () => {
    mount();
    const surface = q("sl-surface")!;
    surface.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      right: 734,
      bottom: 286,
      width: 734,
      height: 286,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const before = q("sl-readout")!.textContent;
    fire(surface, "pointerdown", { clientX: 700, clientY: 100 });
    expect(q("sl-readout")!.dataset.active).toBe("true");
    expect(q("sl-readout")!.textContent).not.toBe(before);
    fire(surface, "pointermove", { clientX: 300, clientY: 100 });
    expect(q("sl-readout")!.textContent).not.toBe(before);
    fire(surface, "pointerup", { clientX: 300, clientY: 100 });
    // The hairline is always drawn, and the surface keeps its ARIA reading.
    expect(q("sl-hairline")).not.toBeNull();
    expect(surface.getAttribute("aria-valuetext")).toContain("bpm");
  });

  it("closes with ✕, resetting portrait", async () => {
    const { lockPortrait } = installOrientation();
    const onClose = vi.fn();
    mount(ready(), onClose);
    act(() => q("sl-close")!.click());
    expect(q("sl-landscape")!.classList.contains("is-closing")).toBe(true);
    expect(lockPortrait).toHaveBeenCalledTimes(1);
    await settle();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes with Escape without bubbling to the page behind", async () => {
    const { lockPortrait } = installOrientation();
    const onClose = vi.fn();
    mount(ready(), onClose);
    let reachedBubbleListener = false;
    const behind = () => {
      reachedBubbleListener = true;
    };
    window.addEventListener("keydown", behind);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    window.removeEventListener("keydown", behind);
    expect(reachedBubbleListener).toBe(false);
    expect(lockPortrait).toHaveBeenCalledTimes(1);
    await settle();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on a swipe down in the visual landscape frame", async () => {
    const onClose = vi.fn();
    mount(ready(), onClose);
    const root = overlay()!;
    fire(root, "pointerdown", { clientX: 400, clientY: 40 });
    fire(root, "pointerup", { clientX: 400, clientY: 220 });
    await settle();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores a short drag", async () => {
    const onClose = vi.fn();
    mount(ready(), onClose);
    const root = overlay()!;
    fire(root, "pointerdown", { clientX: 400, clientY: 40 });
    fire(root, "pointerup", { clientX: 400, clientY: 90 });
    await settle();
    expect(onClose).not.toHaveBeenCalled();
  });
});
