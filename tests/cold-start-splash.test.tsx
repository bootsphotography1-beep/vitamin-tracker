import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COLD_START_FADE_MS,
  COLD_START_MIN_MS,
  COLD_START_REVEAL_FALLBACK_MS,
  LAUNCH_REVEAL_EVENT,
  ColdStartSplash,
  resetColdStartSplashForTest,
  shouldShowColdStartSplash,
} from "../src/components/ColdStartSplash";
import {
  cancelOnboardingTransition,
  ONBOARDING_LAZY_WAIT_MS,
  transitionOnboarding,
} from "../src/components/firstmeal/transitionOnboarding";

const SPLASH = '[data-testid="cold-start-splash"]';
let host: HTMLDivElement;
let root: Root;

function mockReducedMotion(reduced: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduced && query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  }));
}

function render(ready: boolean, onDone?: () => void) {
  act(() => root.render(<ColdStartSplash ready={ready} onDone={onDone} hold={false} />));
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

const splash = () => host.querySelector(SPLASH);

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  mockReducedMotion(false);
  resetColdStartSplashForTest();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("cold-start splash", () => {
  it("exports the spec timings", () => {
    expect(COLD_START_MIN_MS).toBe(600);
    expect(COLD_START_FADE_MS).toBe(240);
  });

  it("shows the canvas, mascot, wordmark and three dots", () => {
    render(false);
    expect(splash()).not.toBeNull();
    expect(host.querySelector(".cold-start-splash__glow")).not.toBeNull();
    expect(host.querySelector('[data-testid="cold-start-mascot"] svg')).not.toBeNull();
    expect(host.querySelector(".cold-start-splash__wordmark")?.textContent).toBe("Mike");
    expect(host.querySelectorAll(".cold-start-splash__dot")).toHaveLength(3);
  });

  it.each([0, 100])("holds the minimum 600 ms even when the app is ready at %i ms", (readyAt) => {
    render(false);
    advance(readyAt);
    render(true);
    advance(COLD_START_MIN_MS - readyAt - 1);
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
    advance(1);
    expect(splash()?.getAttribute("data-phase")).toBe("fading");
  });

  it("holds past 600 ms until ready becomes true", () => {
    render(false);
    advance(COLD_START_MIN_MS + 2000);
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
    render(true);
    expect(splash()?.getAttribute("data-phase")).toBe("fading");
  });

  it("cross-fades out in 240 ms before unmounting", () => {
    const onDone = vi.fn();
    render(true, onDone);
    advance(COLD_START_MIN_MS);
    const el = splash() as HTMLElement;
    expect(el.getAttribute("data-phase")).toBe("fading");
    expect(el.style.transitionDuration).toBe("240ms");
    advance(COLD_START_FADE_MS - 1);
    expect(splash()).not.toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    advance(1);
    expect(splash()).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("stays up while held (?splash=1)", () => {
    act(() => root.render(<ColdStartSplash ready hold />));
    advance(COLD_START_MIN_MS + COLD_START_FADE_MS + 5000);
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
  });

  it("skips the splash completely on a warm launch", () => {
    expect(shouldShowColdStartSplash()).toBe(true);
    render(true);
    advance(COLD_START_MIN_MS);
    advance(COLD_START_FADE_MS);
    expect(splash()).toBeNull();
    expect(shouldShowColdStartSplash()).toBe(false);

    // A remount in the same JS context is a warm launch.
    const onDone = vi.fn();
    act(() => root.unmount());
    root = createRoot(host);
    render(false, onDone);
    expect(splash()).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("is still under Reduce Motion", () => {
    mockReducedMotion(true);
    render(false);
    expect(splash()?.getAttribute("data-motion")).toBe("still");
    expect(splash()?.classList.contains("is-still")).toBe(true);
  });

  it("animates when Reduce Motion is off", () => {
    render(false);
    expect(splash()?.getAttribute("data-motion")).toBe("animated");
    expect(splash()?.classList.contains("is-still")).toBe(false);
  });
});

describe("cold-start splash styles", () => {
  const css = readFileSync("src/styles/cold-start-splash.css", "utf8");

  it("has no rules or borders", () => {
    expect(css).not.toContain("--mike-rule");
    expect(css).not.toMatch(/border(?:-(?:top|bottom|left|right))?\s*:\s*(?!0|none)/);
  });

  it("stills the hop and pulse under prefers-reduced-motion", () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*cold-start-splash__mascot[\s\S]*animation: none/);
    expect(css).toContain("260px");
    expect(css).toContain("blur(40px)");
  });
});

/** Inside the iOS shell a native veil covers the splash until it lifts. The
 *  splash's motion (and its minimum hold) must wait for the veil's answer. */
describe("cold-start splash under the native launch veil", () => {
  let post: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    post = vi.fn();
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => window.setTimeout(() => frame(0), 16));
    vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
    vi.stubGlobal("webkit", { messageHandlers: { mikeFirstPaint: { postMessage: post } } });
    (window as unknown as { webkit: unknown }).webkit = { messageHandlers: { mikeFirstPaint: { postMessage: post } } };
    delete (window as unknown as { __mikeLaunchReveal?: boolean }).__mikeLaunchReveal;
  });

  afterEach(() => {
    delete (window as unknown as { webkit?: unknown }).webkit;
    delete (window as unknown as { __mikeLaunchReveal?: boolean }).__mikeLaunchReveal;
  });

  it("pauses its motion and holds nothing until the veil answers, and tells native it has painted", () => {
    render(true);
    expect(splash()?.classList.contains("is-awaiting-reveal")).toBe(true);
    expect(splash()?.getAttribute("data-phase")).toBe("veiled");
    advance(COLD_START_MIN_MS + 200);
    // Ready and past the old 600 ms, but the veil has not lifted: still up.
    expect(splash()?.getAttribute("data-phase")).toBe("veiled");
    expect(post).toHaveBeenCalledWith("splash");
  });

  it("starts the motion and the 600 ms hold when the veil starts to lift", () => {
    render(true);
    advance(300);
    act(() => {
      window.dispatchEvent(new Event(LAUNCH_REVEAL_EVENT));
    });
    expect(splash()?.classList.contains("is-awaiting-reveal")).toBe(false);
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
    advance(COLD_START_MIN_MS - 1);
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
    advance(1);
    expect(splash()?.getAttribute("data-phase")).toBe("fading");
  });

  it("reveals itself after the fallback when native never answers", () => {
    render(true);
    advance(COLD_START_REVEAL_FALLBACK_MS - 1);
    expect(splash()?.classList.contains("is-awaiting-reveal")).toBe(true);
    advance(1);
    expect(splash()?.classList.contains("is-awaiting-reveal")).toBe(false);
    advance(COLD_START_MIN_MS);
    expect(splash()?.getAttribute("data-phase")).toBe("fading");
  });

  it("does not wait when the veil already lifted before the splash mounted", () => {
    (window as unknown as { __mikeLaunchReveal?: boolean }).__mikeLaunchReveal = true;
    render(false);
    expect(splash()?.classList.contains("is-awaiting-reveal")).toBe(false);
  });

  it("never waits outside the iOS shell", () => {
    delete (window as unknown as { webkit?: unknown }).webkit;
    vi.unstubAllGlobals();
    mockReducedMotion(false);
    render(false);
    expect(splash()?.classList.contains("is-awaiting-reveal")).toBe(false);
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
  });
});

/** A stand-in for the browser's View Transition: the test decides when the
 *  update callback runs, when the pictures are ready and when it ends. */
function deferred() {
  let resolve!: () => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  promise.catch(() => {});
  return { promise, resolve, reject };
}

function fakeAnimation(pseudoElement: string) {
  return {
    effect: { pseudoElement },
    playState: "running" as "running" | "paused",
    currentTime: 53,
    pause: vi.fn(function (this: { playState: string }) { this.playState = "paused"; }),
    play: vi.fn(function (this: { playState: string }) { this.playState = "running"; }),
  };
}

let callback: (() => unknown) | null = null;
let ready: ReturnType<typeof deferred>;
let finished: ReturnType<typeof deferred>;
let skip: ReturnType<typeof vi.fn>;
let animations: ReturnType<typeof fakeAnimation>[];
let stepHost: HTMLElement;

async function flushMicrotasks() {
  for (let index = 0; index < 4; index += 1) await Promise.resolve();
}

function setUpFakeViewTransition() {
  document.body.innerHTML = `<div class="fm-overlay fm-journey"><div class="fm-step-host" data-direction="forward"></div></div>`;
  stepHost = document.querySelector<HTMLElement>(".fm-step-host")!;
  callback = null;
  ready = deferred();
  finished = deferred();
  skip = vi.fn();
  animations = [
    fakeAnimation("::view-transition-old(onb-step)"),
    fakeAnimation("::view-transition-new(onb-step)"),
    fakeAnimation("::view-transition-old(root)"),
  ];
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("CSS", { supports: () => true });
  (document as unknown as { startViewTransition: unknown }).startViewTransition = (update: () => unknown) => {
    callback = update;
    return { ready: ready.promise, finished: finished.promise, updateCallbackDone: deferred().promise, skipTransition: skip };
  };
  (document as unknown as { getAnimations: unknown }).getAnimations = () => animations;
}

function tearDownFakeViewTransition() {
  cancelOnboardingTransition();
  delete (document as unknown as { startViewTransition?: unknown }).startViewTransition;
  delete (document as unknown as { getAnimations?: unknown }).getAnimations;
  document.documentElement.removeAttribute("data-onb-vt");
  document.documentElement.removeAttribute("data-onb-dir");
}

describe("onboarding step transition timing", () => {
  beforeEach(setUpFakeViewTransition);
  afterEach(tearDownFakeViewTransition);

  it("holds the two step pictures at their first keyframe until the page has painted, then plays them whole", async () => {
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => window.setTimeout(() => frame(0), 16));
    const update = vi.fn();
    transitionOnboarding("forward", update);
    void callback!();
    expect(update).toHaveBeenCalledTimes(1);
    stepHost.remove();
    await flushMicrotasks();
    ready.resolve();
    await flushMicrotasks();

    const [oldPicture, newPicture, root] = animations;
    for (const animation of [oldPicture, newPicture]) {
      expect(animation.pause).toHaveBeenCalledTimes(1);
      expect(animation.currentTime).toBe(0);
      expect(animation.playState).toBe("paused");
    }
    // Only the step's own pictures are held, never the page's root layer.
    expect(root.pause).not.toHaveBeenCalled();

    // Two frames later (or the bound, whichever is first) they run from 0.
    await vi.advanceTimersByTimeAsync(20);
    expect(oldPicture.playState).toBe("paused");
    await vi.advanceTimersByTimeAsync(20);
    for (const animation of [oldPicture, newPicture]) {
      expect(animation.play).toHaveBeenCalledTimes(1);
      expect(animation.currentTime).toBe(0);
      expect(animation.playState).toBe("running");
    }
  });

  it("never holds the pictures longer than 120 ms when frames are throttled", async () => {
    vi.stubGlobal("requestAnimationFrame", () => 0);
    transitionOnboarding("forward", vi.fn());
    void callback!();
    stepHost.remove();
    await flushMicrotasks();
    ready.resolve();
    await flushMicrotasks();
    expect(animations[0].playState).toBe("paused");
    await vi.advanceTimersByTimeAsync(119);
    expect(animations[0].playState).toBe("paused");
    await vi.advanceTimersByTimeAsync(1);
    expect(animations[0].playState).toBe("running");
  });

  it("keeps the overlap when the next step commits slower than the old 100 ms limit", async () => {
    expect(ONBOARDING_LAZY_WAIT_MS).toBeGreaterThan(100);
    transitionOnboarding("forward", vi.fn());
    void callback!();
    await vi.advanceTimersByTimeAsync(250);
    stepHost.remove();
    await flushMicrotasks();
    expect(skip).not.toHaveBeenCalled();
    ready.resolve();
    await flushMicrotasks();
    expect(animations[0].pause).toHaveBeenCalled();
  });

  it("still drops the overlap, with the old step left in place, when the next step never arrives", async () => {
    transitionOnboarding("forward", vi.fn());
    void callback!();
    await vi.advanceTimersByTimeAsync(ONBOARDING_LAZY_WAIT_MS + 5);
    await flushMicrotasks();
    expect(skip).toHaveBeenCalledTimes(1);
    expect(stepHost.isConnected).toBe(true);
  });
});
