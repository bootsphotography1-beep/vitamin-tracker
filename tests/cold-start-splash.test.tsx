import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COLD_START_EARLY_HOLD_MS,
  COLD_START_FADE_MS,
  COLD_START_HARD_CAP_MS,
  COLD_START_HEAD_TURN_MS,
  COLD_START_MIN_MS,
  COLD_START_REDUCED_FADE_MS,
  COLD_START_REDUCED_MIN_HOLD_MS,
  COLD_START_REVEAL_FALLBACK_MS,
  COLD_START_SKIP_FADE_MS,
  HANDOFF_MASCOT_MS,
  HANDOFF_RING_MS,
  HANDOFF_TARGET_WAIT_MS,
  LAUNCH_REVEAL_EVENT,
  NATIVE_VEIL_DISSOLVE_MS,
  ColdStartSplash,
  resetColdStartSplashForTest,
  shouldShowColdStartSplash,
} from "../src/components/ColdStartSplash";
import { COLD_START_MARK_HOLD_MS, COLD_START_MARK_IRIS_MS, COLD_START_VISIBLE_LATENCY_MS as L } from "../src/lib/splashTimeline";
import { SELECTED_ART_SCALE, SPRIG_MORPH_ATTR } from "../src/components/ColdStartSplash";
import { SPRIG_MORPH_GLIDE_MS, SPRIG_MORPH_LIMBS_MS, SPRIG_MORPH_TOTAL_MS } from "../src/lib/splashSprigMorph";
import { getBuddyPrefs, setBuddyPrefs } from "../src/state/buddyStore";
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

function render(ready: boolean, onDone?: () => void, extra: { handoff?: boolean; onLanded?: () => void } = {}) {
  act(() => root.render(<ColdStartSplash ready={ready} onDone={onDone} hold={false} {...extra} />));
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
    expect(COLD_START_FADE_MS).toBe(200);
    expect(COLD_START_EARLY_HOLD_MS).toBe(160);
    expect(COLD_START_HARD_CAP_MS).toBe(2500);
    expect(COLD_START_SKIP_FADE_MS).toBe(160);
    expect(COLD_START_REDUCED_FADE_MS).toBe(200);
    expect(COLD_START_REDUCED_MIN_HOLD_MS).toBe(300);
    expect(HANDOFF_MASCOT_MS).toBe(200);
    expect(HANDOFF_RING_MS).toBe(350);
    expect(COLD_START_HEAD_TURN_MS).toBe(1100);
  });

  it("shows the canvas, the mascot in the Welcome's 28-segment track, the sweep head and the wordmark", () => {
    render(false);
    expect(splash()).not.toBeNull();
    // No glow and no loading dots any more.
    expect(host.querySelector(".cold-start-splash__glow")).toBeNull();
    expect(host.querySelectorAll(".cold-start-splash__dot")).toHaveLength(0);
    expect(host.querySelector('[data-testid="cold-start-mascot"] svg')).not.toBeNull();
    expect(host.querySelectorAll(".cold-start-splash__seg")).toHaveLength(28);
    // The head is the Welcome's three white arcs; it turns once per 1.1 s.
    expect(host.querySelectorAll(".cold-start-splash__head-arc")).toHaveLength(3);
    // plus the dark appearance's soft glow, one blurred arc in the head's own turn
    expect(host.querySelectorAll(".cold-start-splash__head-glow")).toHaveLength(1);
    expect(host.querySelector(".cold-start-splash__head-glow")?.getAttribute("filter")).toBe("url(#cold-start-head-glow-blur)");
    expect((host.querySelector(".cold-start-splash__head-turn") as HTMLElement).style.animationDuration).toBe("1100ms");
    expect(host.querySelector(".cold-start-splash__wordmark")?.textContent).toBe("Mike");
  });

  it.each([0, 100])("holds the 300 ms storyboard hold even when the app is ready at %i ms", (readyAt) => {
    render(false);
    advance(readyAt);
    render(true);
    advance(COLD_START_MARK_HOLD_MS + L - readyAt - 1);
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
    advance(1);
    expect(splash()?.getAttribute("data-phase")).toBe("iris");
  });

  it("holds while not ready (never opening onto a blank canvas), then crossfades at the 2.5 s hard cap", () => {
    render(false);
    advance(1400);
    // Today is not ready, so the splash idles on its hold past 1.2 s.
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
    advance(COLD_START_HARD_CAP_MS - 1400 - 1);
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
    advance(1);
    expect(splash()?.getAttribute("data-phase")).toBe("fading");
    expect(splash()?.getAttribute("data-exit")).toBe("hard-cap");
  });

  it("opens the iris for a returning mark figure and unmounts once the iris completes", () => {
    const onDone = vi.fn();
    render(true, onDone);
    advance(COLD_START_MARK_HOLD_MS + L);
    const el = splash() as HTMLElement;
    expect(el.getAttribute("data-phase")).toBe("iris");
    advance(COLD_START_MARK_IRIS_MS - 1);
    expect(splash()).not.toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    advance(1);
    expect(splash()).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("stays up while held (?splash=1)", () => {
    act(() => root.render(<ColdStartSplash ready hold />));
    advance(COLD_START_HARD_CAP_MS + 5000);
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
  });

  it("skips the splash completely on a warm launch", () => {
    expect(shouldShowColdStartSplash()).toBe(true);
    render(true);
    advance(COLD_START_MARK_HOLD_MS + L + COLD_START_MARK_IRIS_MS);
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

  it("is still under Reduce Motion: no sweep head, no animation, one 200 ms crossfade after 300 ms", () => {
    mockReducedMotion(true);
    render(false);
    expect(splash()?.getAttribute("data-motion")).toBe("still");
    expect(splash()?.classList.contains("is-still")).toBe(true);
    expect(host.querySelector('[data-testid="cold-start-head"]')).toBeNull();
    expect(host.querySelectorAll(".cold-start-splash__seg")).toHaveLength(28);
    render(true);
    advance(COLD_START_REDUCED_MIN_HOLD_MS - 1);
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
    advance(1);
    expect(splash()?.getAttribute("data-phase")).toBe("fading");
    expect((splash() as HTMLElement).style.transitionDuration).toBe("200ms");
    advance(COLD_START_REDUCED_FADE_MS);
    expect(splash()).toBeNull();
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

  it("has no canvas glow (the head's own soft glow is dark-only), and stills the hop, head and letters under prefers-reduced-motion", () => {
    expect(css).not.toContain("blur(40px)");
    expect(css).not.toContain("__glow");
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*cold-start-splash__head-turn[\s\S]*animation: none/);
    expect(css).toMatch(/\.is-still \.cold-start-splash__head-turn[\s\S]*animation: none/);
  });

  it("uses the Welcome's track tone at 12% and the spec's sizes", () => {
    expect(css).toContain("--cold-start-lit: #1F9254");
    expect(css).toContain("--cold-start-lit: #3DD68C");
    // Light: the tone at 12% and a white head.
    expect(css).toMatch(/\.cold-start-splash__seg \{[^}]*stroke: var\(--cold-start-track\)[^}]*opacity: var\(--cold-start-track-opacity\)/);
    expect(css).toContain("--cold-start-track-opacity: 0.12;");
    expect(css).toMatch(/:root\[data-theme="light"\] \.cold-start-splash \{[^}]*--cold-start-head: #FFFFFF/);
    // Dark: a solid white track (opacity 1, never lit) and a bright Mike green head with a glow.
    expect(css).toMatch(/:root\[data-theme="dark"\] \.cold-start-splash \{[^}]*--cold-start-track: #FFFFFF;[^}]*--cold-start-track-opacity: 1;[^}]*--cold-start-head: #2BEE8F;[^}]*--cold-start-glow-display: inline/);
    expect(css).toMatch(/@media \(prefers-color-scheme: dark\) \{\s*\.cold-start-splash \{[^}]*--cold-start-track: #FFFFFF;[^}]*--cold-start-track-opacity: 1/);
    expect(css).toContain("--cold-start-ring: 176px");
    expect(css).toContain("--cold-start-mark: 104px");
    expect(css).toContain("--cold-start-wordmark-gap: 20px");
    expect(css).toMatch(/font-size: 28px;[\s\S]*font-weight: 700/);
  });
});

describe("Welcome ring, dark appearance", () => {
  const css = readFileSync("src/styles/welcome-nutrient-ring.css", "utf8");
  const dark = (name: string) => new RegExp(`:root\\[data-theme="dark"\\] \\.wnr \\{[^}]*${name}`);

  it("keeps the light track (12%), head (white) and lighting (opacity, scale, 180 ms) as they were", () => {
    expect(css).toMatch(/\.wnr \{[^}]*--wnr-track-opacity: 0\.12;[^}]*--wnr-seg-anim: wnr-seg-in;[^}]*--wnr-seg-ms: 180ms;/);
    expect(css).toMatch(/\.wnr \{[^}]*--wnr-head: #FFFFFF;/);
    expect(css).toMatch(/\.wnr \{[^}]*--wnr-head-glow-display: none/);
  });

  it("turns each segment from white to its family colour over 400 ms, hides the old tint track and glows the green head", () => {
    expect(css).toMatch(dark("--wnr-track-opacity: 0;"));
    expect(css).toMatch(dark("--wnr-seg-anim: wnr-seg-tint;"));
    expect(css).toMatch(dark("--wnr-seg-ms: 400ms;"));
    expect(css).toMatch(dark("--wnr-head: rgb\\(43, 238, 143\\);"));
    expect(css).toMatch(dark("--wnr-head-glow-display: inline;"));
    expect(css).toMatch(/@keyframes wnr-seg-tint \{\s*from \{ stroke: #FFFFFF; \}/);
  });

  it("the last segment's 400 ms tint ends inside the reveal, so nothing is cut off", async () => {
    const { RING_SEGMENTS, REVEAL_MS } = await import("../src/components/firstmeal/WelcomeNutrientRing");
    const last = RING_SEGMENTS[RING_SEGMENTS.length - 1];
    expect(last.litAt + 400).toBeLessThan(REVEAL_MS);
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

  it("starts the motion and the 300 ms hold when the veil starts to lift", () => {
    render(true);
    advance(300);
    act(() => {
      window.dispatchEvent(new Event(LAUNCH_REVEAL_EVENT));
    });
    expect(splash()?.classList.contains("is-awaiting-reveal")).toBe(false);
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
    advance(COLD_START_MARK_HOLD_MS + L - 1);
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
    advance(1);
    expect(splash()?.getAttribute("data-phase")).toBe("iris");
  });

  it("reveals itself after the fallback when native never answers", () => {
    render(true);
    advance(COLD_START_REVEAL_FALLBACK_MS - 1);
    expect(splash()?.classList.contains("is-awaiting-reveal")).toBe(true);
    advance(1);
    expect(splash()?.classList.contains("is-awaiting-reveal")).toBe(false);
    advance(COLD_START_MARK_HOLD_MS + L);
    expect(splash()?.getAttribute("data-phase")).toBe("iris");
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

/** First native launch: the Welcome is already underneath; the splash glides
 *  its ring onto the Welcome's live ring and hands over. */
describe("cold-start splash first-launch hand-off", () => {
  let welcomeRing: SVGSVGElement;
  let target = { left: 57, top: 190, width: 276, height: 276 };

  beforeEach(() => {
    target = { left: 57, top: 190, width: 276, height: 276 };
    welcomeRing = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    welcomeRing.setAttribute("data-wnr-ring", "true");
    document.body.appendChild(welcomeRing);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const box = (left: number, top: number, width: number, height: number) =>
        ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
      if (this === welcomeRing) return box(target.left, target.top, target.width, target.height);
      if (this.getAttribute("data-testid") === "cold-start-ring") return box(107, 252, 176, 176);
      return box(0, 0, 0, 0);
    });
  });

  afterEach(() => {
    welcomeRing.remove();
    vi.restoreAllMocks();
  });

  const ring = () => host.querySelector('[data-testid="cold-start-ring"]') as unknown as SVGElement;

  it("starts at once with no minimum hold, measuring the live Welcome ring", () => {
    const onLanded = vi.fn();
    render(true, undefined, { handoff: true, onLanded });
    expect(splash()?.getAttribute("data-phase")).toBe("handoff");
    expect(splash()?.classList.contains("is-handoff")).toBe(true);
    // From the splash ring's centre (195, 340) to the Welcome ring's (195, 328), 276 / 176 the size.
    expect(ring().style.getPropertyValue("--cold-start-dx")).toBe("0px");
    expect(ring().style.getPropertyValue("--cold-start-dy")).toBe("-12px");
    expect(Number(ring().style.getPropertyValue("--cold-start-scale"))).toBeCloseTo(276 / 176, 5);
    expect(onLanded).not.toHaveBeenCalled();
  });

  it("measures live: a different Welcome ring gives different numbers", () => {
    target = { left: 80, top: 100, width: 240, height: 240 };
    render(true, undefined, { handoff: true });
    expect(ring().style.getPropertyValue("--cold-start-dx")).toBe("5px");
    expect(ring().style.getPropertyValue("--cold-start-dy")).toBe("-120px");
    expect(Number(ring().style.getPropertyValue("--cold-start-scale"))).toBeCloseTo(240 / 176, 5);
  });

  it("lands when the ring's transition ends: releases the Welcome and unmounts in one go", () => {
    const onLanded = vi.fn();
    const onDone = vi.fn();
    render(true, onDone, { handoff: true, onLanded });
    advance(HANDOFF_RING_MS - 1);
    expect(splash()).not.toBeNull();
    act(() => {
      const end = new Event("transitionend", { bubbles: true });
      Object.assign(end, { propertyName: "transform" });
      ring().dispatchEvent(end);
    });
    expect(splash()).toBeNull();
    expect(onLanded).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(shouldShowColdStartSplash()).toBe(false);
  });

  it("lands on its own timer when the transition never reports, once", () => {
    const onLanded = vi.fn();
    render(true, undefined, { handoff: true, onLanded });
    advance(HANDOFF_RING_MS + 200);
    expect(splash()).toBeNull();
    expect(onLanded).toHaveBeenCalledTimes(1);
  });

  it("waits only for the native veil's own dissolve, not a new minimum, and only when a veil is up", () => {
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => window.setTimeout(() => frame(0), 16));
    vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
    (window as unknown as { webkit: unknown }).webkit = { messageHandlers: { mikeFirstPaint: { postMessage: () => {} } } };
    delete (window as unknown as { __mikeLaunchReveal?: boolean }).__mikeLaunchReveal;
    try {
      render(true, undefined, { handoff: true });
      expect(splash()?.getAttribute("data-phase")).toBe("veiled");
      act(() => {
        window.dispatchEvent(new Event(LAUNCH_REVEAL_EVENT));
      });
      expect(splash()?.getAttribute("data-phase")).toBe("hold");
      advance(NATIVE_VEIL_DISSOLVE_MS - 1);
      expect(splash()?.getAttribute("data-phase")).toBe("hold");
      advance(1);
      expect(splash()?.getAttribute("data-phase")).toBe("handoff");
    } finally {
      delete (window as unknown as { webkit?: unknown }).webkit;
    }
  });

  it("crossfades instead when the Welcome's ring never appears", () => {
    welcomeRing.remove();
    const onLanded = vi.fn();
    render(true, undefined, { handoff: true, onLanded });
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
    advance(HANDOFF_TARGET_WAIT_MS + 40);
    expect(splash()?.getAttribute("data-phase")).toBe("fading");
    advance(COLD_START_FADE_MS);
    expect(splash()).toBeNull();
    expect(onLanded).toHaveBeenCalledTimes(1);
  });

  it("crossfades at once, without the 3 s wait, when the first-run intro has taken the Welcome's place", () => {
    welcomeRing.remove();
    const intro = document.createElement("div");
    intro.className = "v7 v7-intro";
    document.body.appendChild(intro);
    try {
      const onLanded = vi.fn();
      render(true, undefined, { handoff: true, onLanded });
      advance(60);
      expect(splash()?.getAttribute("data-phase")).toBe("fading");
      advance(COLD_START_FADE_MS);
      expect(splash()).toBeNull();
      expect(onLanded).toHaveBeenCalledTimes(1);
    } finally {
      intro.remove();
    }
  });

  it("finds a Welcome ring that appears a moment late (shell swapped for the app)", () => {
    welcomeRing.remove();
    render(true, undefined, { handoff: true });
    advance(100);
    document.body.appendChild(welcomeRing);
    advance(20);
    expect(splash()?.getAttribute("data-phase")).toBe("handoff");
  });

  it("keeps circling, never fading to an empty canvas, while a cold-launch Welcome takes over a second to paint its ring", () => {
    welcomeRing.remove();
    const onLanded = vi.fn();
    render(true, undefined, { handoff: true, onLanded });
    advance(1900);
    // Past the old 600 ms bound: still up, still waiting, head still there.
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
    expect(splash()?.querySelector('[data-testid="cold-start-head"]')).not.toBeNull();
    expect(onLanded).not.toHaveBeenCalled();
    document.body.appendChild(welcomeRing);
    advance(20);
    expect(splash()?.getAttribute("data-phase")).toBe("handoff");
  });

  it("under Reduce Motion waits for the Welcome's ring before the crossfade (no empty canvas in between)", () => {
    mockReducedMotion(true);
    welcomeRing.remove();
    render(true, undefined, { handoff: true });
    advance(1200);
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
    document.body.appendChild(welcomeRing);
    advance(20);
    expect(splash()?.getAttribute("data-phase")).toBe("fading");
    expect(ring().style.getPropertyValue("--cold-start-scale")).toBe("");
  });

  it("under Reduce Motion is a plain crossfade: no glide, no head", () => {
    mockReducedMotion(true);
    const onLanded = vi.fn();
    render(true, undefined, { handoff: true, onLanded });
    expect(splash()?.getAttribute("data-phase")).toBe("fading");
    expect(ring().style.getPropertyValue("--cold-start-scale")).toBe("");
    advance(COLD_START_FADE_MS);
    expect(splash()).toBeNull();
    expect(onLanded).toHaveBeenCalledTimes(1);
  });

  it("stays up while held (?splash=1) and never hands off", () => {
    act(() => root.render(<ColdStartSplash ready hold handoff />));
    advance(5000);
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
  });

  it("does not hand off before the app says it is ready", () => {
    render(false, undefined, { handoff: true });
    advance(2000);
    expect(splash()?.getAttribute("data-phase")).toBe("hold");
    render(true, undefined, { handoff: true });
    expect(splash()?.getAttribute("data-phase")).toBe("handoff");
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

describe("cold-start splash first run: the ring becomes Sprig on the buddy intro", () => {
  // Sprig's card in the intro (402 x 874): the 56 pt art slot and its image, drawn at 105% (v7.css).
  const ART = { left: 37.5, top: 339.19, width: 56, height: 56 };
  const IMG = { left: 36.1, top: 339.19, width: 58.8, height: 58.8 };
  const RING = { left: 113, top: 322, width: 176, height: 176 };
  let intro: HTMLElement;
  let art: HTMLElement;
  let img: HTMLImageElement;
  const clearPrefs = () => act(() => setBuddyPrefs({ buddy: null, glp1: null, glp1Schedule: null, introDone: false }));
  // Where the morph lands his card art: its selected size (1.04 about the slot's centre).
  const cx = ART.left + ART.width / 2;
  const cy = ART.top + ART.height / 2;
  const landed = {
    left: cx + (IMG.left - cx) * SELECTED_ART_SCALE,
    top: cy + (IMG.top - cy) * SELECTED_ART_SCALE,
    width: IMG.width * SELECTED_ART_SCALE,
  };
  const bodyX = landed.left + landed.width / 2;
  const bodyY = landed.top + (landed.width * 61.5825) / 107.1;

  function buildIntro(withSprig = true) {
    intro = document.createElement("div");
    intro.className = "v7 v7-intro";
    intro.setAttribute("data-step", "buddy");
    intro.innerHTML = withSprig
      ? `<div class="v7-intro-cards"><button class="v7-buddy-card" data-buddy="cap"><span class="v7-art"><img class="v7-art-light v7-art-full"></span></button>` +
        `<button class="v7-buddy-card" data-buddy="sprig"><span class="v7-art"><img class="v7-art-light v7-art-core"><img class="v7-art-dark v7-art-core">` +
        `<img class="v7-art-light v7-art-full"><img class="v7-art-dark v7-art-full"></span></button></div>`
      : `<div class="v7-intro-cards"></div>`;
    document.body.appendChild(intro);
    art = intro.querySelector('[data-buddy="sprig"] .v7-art') as HTMLElement;
    img = intro.querySelector('[data-buddy="sprig"] img.v7-art-light.v7-art-full') as HTMLImageElement;
  }

  beforeEach(() => {
    clearPrefs();
    buildIntro();
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const box = (r: { left: number; top: number; width: number; height: number }) =>
        ({ ...r, right: r.left + r.width, bottom: r.top + r.height, x: r.left, y: r.top, toJSON: () => ({}) }) as DOMRect;
      if (art && this === art) return box(ART);
      if (img && this === img) return box(IMG);
      if (this.getAttribute("data-testid") === "cold-start-ring") return box(RING);
      return box({ left: 0, top: 0, width: 0, height: 0 });
    });
  });

  afterEach(() => {
    intro.remove();
    vi.restoreAllMocks();
    document.documentElement.removeAttribute(SPRIG_MORPH_ATTR);
    clearPrefs();
  });

  const ring = () => host.querySelector('[data-testid="cold-start-ring"]') as unknown as SVGElement;
  const sprig = () => host.querySelector('[data-testid="cold-start-sprig"]') as HTMLElement | null;

  it("glides onto Sprig's card art instead of crossfading, and hides the card's own Sprig while it lands", () => {
    const onLanded = vi.fn();
    render(true, undefined, { handoff: true, onLanded });
    expect(splash()?.getAttribute("data-phase")).toBe("morph");
    expect(splash()?.classList.contains("is-morph")).toBe(true);
    expect(splash()?.classList.contains("is-handoff")).toBe(false);
    expect(document.documentElement.getAttribute(SPRIG_MORPH_ATTR)).toBe("owned");
    // The splash's Sprig sits on the card art at its selected size...
    const layer = sprig()!;
    expect(parseFloat(layer.style.left)).toBeCloseTo(landed.left, 3);
    expect(parseFloat(layer.style.top)).toBeCloseTo(landed.top, 3);
    expect(parseFloat(layer.style.width)).toBeCloseTo(landed.width, 3);
    // ...drawn from the card art's own paths: body, leaf and face, no limbs or sparkles.
    expect(Array.from(layer.querySelectorAll("[data-sprig-layer]"), (el) => el.getAttribute("data-sprig-layer"))).toEqual(["body", "leaf", "face"]);
    expect(layer.innerHTML).toContain('id="Vector_7"');
    expect(layer.innerHTML).not.toContain('id="Vector_5"');
    expect(layer.innerHTML).not.toContain('id="Vector_17"');
    // The ring is aimed at his body's centre (without Web Animations: a straight 350 ms glide to 0.30).
    expect(parseFloat(ring().style.getPropertyValue("--cold-start-dx"))).toBeCloseTo(bodyX - (RING.left + 88), 3);
    expect(parseFloat(ring().style.getPropertyValue("--cold-start-dy"))).toBeCloseTo(bodyY - (RING.top + 88), 3);
    expect(ring().style.getPropertyValue("--cold-start-scale")).toBe("0.3");
    expect(onLanded).not.toHaveBeenCalled();
    expect(getBuddyPrefs().buddy).toBeNull();
    advance(SPRIG_MORPH_GLIDE_MS);
    expect(splash()?.classList.contains("is-morph-landed")).toBe(true);
  });

  it("lands at 1080 ms: the card art takes over as the splash goes, Sprig is preselected and his limbs fade in", () => {
    const onLanded = vi.fn();
    const onDone = vi.fn();
    render(true, onDone, { handoff: true, onLanded });
    advance(SPRIG_MORPH_TOTAL_MS - 1);
    expect(splash()).not.toBeNull();
    expect(getBuddyPrefs().buddy).toBeNull();
    advance(1);
    expect(splash()).toBeNull();
    expect(onLanded).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(shouldShowColdStartSplash()).toBe(false);
    // Preselected as a real pick (what tapping the card stores), and the intro itself is not finished.
    expect(getBuddyPrefs().buddy).toBe("sprig");
    expect(getBuddyPrefs().introDone).toBe(false);
    expect(JSON.parse(window.localStorage.getItem("mike.v7.buddy")!).buddy).toBe("sprig");
    expect(document.documentElement.getAttribute(SPRIG_MORPH_ATTR)).toBe("limbs");
    advance(SPRIG_MORPH_LIMBS_MS + 60);
    expect(document.documentElement.hasAttribute(SPRIG_MORPH_ATTR)).toBe(false);
  });

  it("never replaces a buddy that was already picked", () => {
    act(() => setBuddyPrefs({ buddy: "cap" }));
    render(true, undefined, { handoff: true });
    advance(SPRIG_MORPH_TOTAL_MS);
    expect(splash()).toBeNull();
    expect(getBuddyPrefs().buddy).toBe("cap");
  });

  it("under Reduce Motion is the plain crossfade, onto Sprig already preselected", () => {
    mockReducedMotion(true);
    const onLanded = vi.fn();
    render(true, undefined, { handoff: true, onLanded });
    expect(splash()?.getAttribute("data-phase")).toBe("fading");
    expect(splash()?.getAttribute("data-exit")).toBe("reduced");
    expect(sprig()).toBeNull();
    expect(document.documentElement.hasAttribute(SPRIG_MORPH_ATTR)).toBe(false);
    expect(getBuddyPrefs().buddy).toBe("sprig");
    advance(COLD_START_REDUCED_FADE_MS);
    expect(splash()).toBeNull();
    expect(onLanded).toHaveBeenCalledTimes(1);
  });

  it("keeps the old crossfade, and picks nobody, when the intro is not on its buddy step", () => {
    intro.remove();
    buildIntro(false);
    render(true, undefined, { handoff: true });
    expect(splash()?.getAttribute("data-phase")).toBe("fading");
    expect(splash()?.getAttribute("data-exit")).toBe("handoff-fallback");
    advance(COLD_START_FADE_MS);
    expect(splash()).toBeNull();
    expect(getBuddyPrefs().buddy).toBeNull();
  });

  it("with Web Animations: every layer starts in one commit, the ring rides the arc onto his body, the pop's end lands it", async () => {
    const calls: Array<{ el: Element; keyframes: Keyframe[]; options: KeyframeAnimationOptions }> = [];
    let finishPop: () => void = () => {};
    const proto = Element.prototype as unknown as { animate?: unknown };
    const original = proto.animate;
    proto.animate = function (this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
      const finished = new Promise<void>((resolve) => {
        if ((this as HTMLElement).classList?.contains("cold-start-splash__sprig-pop")) finishPop = resolve;
      });
      calls.push({ el: this, keyframes, options });
      return { finished, cancel: () => {} };
    };
    try {
      const onLanded = vi.fn();
      render(true, undefined, { handoff: true, onLanded });
      expect(splash()?.classList.contains("is-morph-waapi")).toBe(true);
      const of = (selector: string) => calls.find((c) => c.el.matches(selector));
      const ringCall = of('[data-testid="cold-start-ring"]')!;
      expect(ringCall.options).toMatchObject({ delay: 0, duration: 470, fill: "both", easing: "linear" });
      // Half way (p = 0.5) the ring is 40 pt above the straight line; at arrival it sits on his body at 0.30.
      const arrival = ringCall.keyframes.find((k) => k.offset === Math.round((350 / 470) * 1e6) / 1e6) ??
        ringCall.keyframes.reduce((a, b) => (Math.abs((b.offset as number) - 350 / 470) < Math.abs((a.offset as number) - 350 / 470) ? b : a));
      const [dx, dy] = String(arrival.transform).match(/-?[\d.]+(?=px)/g)!.map(Number);
      expect(dx).toBeCloseTo(bodyX - (RING.left + 88), 0);
      expect(dy).toBeCloseTo(bodyY - (RING.top + 88), 0);
      expect(String(arrival.transform)).toMatch(/scale\(0\.3\d*\)/);
      expect(of(".cold-start-splash__sprig-pop")!.options).toMatchObject({ delay: 350, duration: 490 });
      expect(of('[data-sprig-layer="face"]')!.options).toMatchObject({ delay: 470, duration: 370 });
      expect(of('[data-sprig-layer="leaf"]')!.options).toMatchObject({ delay: 470, duration: 370 });
      expect(of('[data-sprig-layer="body"]')!.options).toMatchObject({ delay: 350, duration: 120 });
      expect(onLanded).not.toHaveBeenCalled();
      await act(async () => {
        finishPop();
        await Promise.resolve();
      });
      expect(splash()).toBeNull();
      expect(onLanded).toHaveBeenCalledTimes(1);
      expect(getBuddyPrefs().buddy).toBe("sprig");
      expect(document.documentElement.getAttribute(SPRIG_MORPH_ATTR)).toBe("limbs");
    } finally {
      if (original === undefined) delete proto.animate;
      else proto.animate = original;
    }
  });
});
