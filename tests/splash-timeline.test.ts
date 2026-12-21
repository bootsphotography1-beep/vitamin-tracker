import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  COLD_START_EARLY_HOLD_MS,
  COLD_START_HARD_CAP_MS,
  COLD_START_IRIS_PRESENT_LATENCY_MS,
  COLD_START_MARK_HOLD_MS as HOLD,
  COLD_START_MARK_IRIS_MS as IRIS,
  COLD_START_REDUCED_FADE_MS,
  COLD_START_REDUCED_MIN_HOLD_MS,
  COLD_START_SKIP_FADE_MS,
  COLD_START_VISIBLE_LATENCY_MS as L,
  DEEP_LINK_HOLD_MS,
  buildSplashSchedule,
  computeHoldEndMs,
  computeIrisEndRadiusPx,
} from "../src/lib/splashTimeline";
import {
  ColdStartSplash,
  LAUNCH_REVEAL_EVENT,
  resetColdStartSplashForTest,
  setColdStartQuietGateForTest,
  shouldShowColdStartSplash,
  type ColdStartSplashProps,
} from "../src/components/ColdStartSplash";

describe("native launch screen and web splash agree on the v7 ground", () => {
  it("uses #FFFFFF light and #000000 dark in the colour set, the storyboard, the veil and the web fallback", () => {
    const colorset = readFileSync("native/ios/App/App/Assets.xcassets/LaunchCanvas.colorset/Contents.json", "utf8");
    expect(colorset).toMatch(/"blue" : "1.000000", "green" : "1.000000", "red" : "1.000000"/);
    expect(colorset).toMatch(/"blue" : "0.000000", "green" : "0.000000", "red" : "0.000000"/);
    expect(readFileSync("native/ios/App/App/Base.lproj/LaunchScreen.storyboard", "utf8")).toMatch(/<namedColor name="LaunchCanvas">\s*<color red="1" green="1" blue="1"/);
    const swift = readFileSync("native/ios/App/App/SceneDelegate.swift", "utf8");
    expect(swift).toMatch(/UIColor\(red: 0, green: 0, blue: 0, alpha: 1\)/);
    expect(swift).not.toMatch(/244\.0 \/ 255/);
    expect(readFileSync("src/styles/cold-start-splash.css", "utf8")).toMatch(/background: var\(--mike-canvas, #FFFFFF\)/);
    expect(readFileSync("index.html", "utf8")).toMatch(/background: #FFFFFF/);
  });
  it("keeps the first web frame the native launch picture: the mark at rest, waiting there until the reveal", () => {
    const mark = readFileSync("src/styles/splash-mark.css", "utf8");
    expect(mark).toMatch(/\.is-awaiting-reveal \.splash-mark \*[^{]*\{[^}]*animation-play-state: paused;/);
    // Every animation starts from rest, so the paused frame under the veil is the native image.
    expect(mark).toMatch(/@keyframes splash-mark-pop \{\s*0% \{ scale: 1 1;/);
    expect(mark).toMatch(/@keyframes splash-mark-sway \{\s*0%, 100% \{ rotate: 0deg;/);
    expect(mark).toMatch(/@keyframes splash-mark-bob \{\s*from \{ translate: 0 0;/);
    // The native launch screen and veil centre it on the screen, at the size the web draws it.
    const scene = readFileSync("native/ios/App/App/SceneDelegate.swift", "utf8");
    expect(scene).toContain("markView.centerYAnchor.constraint(equalTo: veil.centerYAnchor),");
    expect(scene).toContain('UIImage(named: "LaunchMarkVeil")');
    const board = readFileSync("native/ios/App/App/Base.lproj/LaunchScreen.storyboard", "utf8");
    expect(board).not.toContain('constant="-27"');
    expect(board).toContain('<image name="LaunchMark" width="176" height="176"/>');
    const script = readFileSync("scripts/make-launch-mark.mjs", "utf8");
    expect(script).toContain(`const FIGURE = ${mark.match(/--splash-mark-size: (\d+)px/)![1]};`);
  });
  it.each(["LaunchMark", "LaunchMarkVeil"])("ships every image %s names", (name) => {
    const dir = `native/ios/App/App/Assets.xcassets/${name}.imageset`;
    const { images } = JSON.parse(readFileSync(`${dir}/Contents.json`, "utf8")) as { images: { filename: string; scale: string }[] };
    expect(images.map((i) => i.scale)).toEqual(["1x", "2x", "3x"]);
    images.forEach((image, i) => {
      const png = readFileSync(`${dir}/${image.filename}`);
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([176 * (i + 1), 176 * (i + 1)]);
    });
  });
});

describe("the schedule and motion rules", () => {
  it("holds, then opens the iris on the app's S-curve; a deep link is quicker", () => {
    expect(buildSplashSchedule()).toEqual({ deepLink: false, nominalHoldMs: 360, irisMs: 460, irisEase: "cubic-bezier(0.65, 0, 0.35, 1)", nominalTotalMs: 820 });
    expect(buildSplashSchedule({ deepLink: true })).toMatchObject({ nominalHoldMs: DEEP_LINK_HOLD_MS, irisMs: 345, nominalTotalMs: DEEP_LINK_HOLD_MS + 345 });
  });

  it("holds for the storyboard's nominal hold even when the app is ready early (beat times match the Figma storyboards)", () => {
    // The storyboard hold plus the latency before the swap is visible (the hold counts from the visible swap).
    expect(computeHoldEndMs({ nominalHoldMs: 360, readyAtMs: 0, reduced: false, deepLink: false })).toBe(360 + L);
    expect(computeHoldEndMs({ nominalHoldMs: 360, readyAtMs: 210, reduced: false, deepLink: false })).toBe(360 + L);
    expect(computeHoldEndMs({ nominalHoldMs: 220, readyAtMs: 0, reduced: false, deepLink: false })).toBe(220 + L);
    expect(computeHoldEndMs({ nominalHoldMs: 240, readyAtMs: 500, reduced: false, deepLink: false })).toBe(500 + L);
    expect(computeHoldEndMs({ nominalHoldMs: 220, readyAtMs: 0, reduced: true, deepLink: false })).toBe(COLD_START_REDUCED_MIN_HOLD_MS);
    expect(computeHoldEndMs({ nominalHoldMs: 360, readyAtMs: 0, reduced: false, deepLink: true })).toBe(DEEP_LINK_HOLD_MS + L);
  });

  it("iris: reaches the farthest screen corner exactly when it ends", () => {
    // Ring centre is 27 pt above the screen centre; farthest corner of a 402 x 874 screen is the bottom corner.
    expect(computeIrisEndRadiusPx(402, 874)).toBe(Math.ceil(Math.hypot(201, 874 - (437 - 27)) * 1.02));
    expect(computeIrisEndRadiusPx(402, 874)).toBeLessThan(560);
  });

  it("uses a transform-only iris, no filter: blur, no haptic and no analytics", () => {
    const css = readFileSync("src/styles/cold-start-splash.css", "utf8");
    const tsx = readFileSync("src/components/ColdStartSplash.tsx", "utf8");
    const timeline = readFileSync("src/lib/splashTimeline.ts", "utf8");

    const markCss = readFileSync("src/styles/splash-mark.css", "utf8");
    expect(css).not.toMatch(/filter:\s*blur\(/);
    expect(markCss).not.toMatch(/filter:\s*blur\(/);
    for (const src of [tsx, timeline]) {
      expect(src).not.toMatch(/\bhaptic\b|@capacitor\/haptics/);
      expect(src).not.toMatch(/trackEvent|posthog/);
    }
  });
});

describe("splash timeline integration: opening, skip, max wait, Reduce Motion, warm launch", () => {
  let host: HTMLDivElement;
  let root: Root;
  let reducedState = false;
  let reducedListeners = new Set<() => void>();

  function setReducedMotion(next: boolean) {
    reducedState = next;
    for (const cb of reducedListeners) cb();
  }

  function installMatchMedia() {
    reducedListeners = new Set();
    vi.stubGlobal("matchMedia", (query: string) => ({
      get matches() {
        return reducedState && query.includes("prefers-reduced-motion");
      },
      media: query,
      addEventListener: (_type: string, cb: () => void) => reducedListeners.add(cb),
      removeEventListener: (_type: string, cb: () => void) => reducedListeners.delete(cb),
      addListener: (cb: () => void) => reducedListeners.add(cb),
      removeListener: (cb: () => void) => reducedListeners.delete(cb),
      onchange: null,
      dispatchEvent: () => false,
    }));
  }

  function renderSplash(props: Partial<ColdStartSplashProps> = {}) {
    act(() => {
      root.render(createElement(ColdStartSplash, { ready: false, hold: false, ...props }));
    });
  }

  function advance(ms: number) {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  }

  const splashEl = () => host.querySelector<HTMLElement>('[data-testid="cold-start-splash"]');
  /** Advance in frame-sized steps until the splash reaches `phase` (the calm-frames gate takes a few frames, at most 400 ms). */
  function advanceUntilPhase(phase: string, maxMs = 700) {
    for (let t = 0; t < maxMs && splashEl()?.getAttribute("data-phase") !== phase; t += 16) advance(16);
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    reducedState = false;
    installMatchMedia();
    window.localStorage.clear();
    resetColdStartSplashForTest();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.querySelectorAll('[data-testid="today-screen"]').forEach((el) => el.remove());
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("holds, opens the iris, and is gone when the iris ends", () => {
    const onDone = vi.fn();
    renderSplash({ ready: false, onDone });
    advance(100);
    renderSplash({ ready: true, onDone });
    advance(HOLD + L - 101);
    expect(splashEl()?.getAttribute("data-phase")).toBe("hold");
    advance(1);
    expect(splashEl()?.getAttribute("data-phase")).toBe("iris");
    expect(splashEl()?.classList.contains("is-iris-started")).toBe(true);
    advance(IRIS - 1);
    expect(splashEl()).not.toBeNull();
    advance(1);
    expect(splashEl()).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("skip: a tap during any beat jumps to a 160 ms crossfade and swallows the tap", () => {
    const bodyPointerDown = vi.fn();
    document.body.addEventListener("pointerdown", bodyPointerDown);

    const onDone = vi.fn();
    renderSplash({ ready: true, onDone });
    advance(HOLD + L + 60);
    expect(splashEl()?.getAttribute("data-phase")).toBe("iris");

    const ev = new PointerEvent("pointerdown", { bubbles: true, cancelable: true });
    act(() => {
      splashEl()!.dispatchEvent(ev);
    });
    expect(ev.defaultPrevented).toBe(true);
    expect(bodyPointerDown).not.toHaveBeenCalled();
    expect(splashEl()?.getAttribute("data-phase")).toBe("fading");
    expect(splashEl()?.getAttribute("data-exit")).toBe("skip");
    expect(splashEl()?.style.transitionDuration).toBe(`${COLD_START_SKIP_FADE_MS}ms`);
    expect(document.documentElement.getAttribute("data-splash-fade")).toBe("true");
    expect(document.documentElement.style.getPropertyValue("--splash-fade-ms")).toBe(`${COLD_START_SKIP_FADE_MS}ms`);

    advance(COLD_START_SKIP_FADE_MS - 1);
    expect(splashEl()).not.toBeNull();
    advance(1);
    expect(splashEl()).toBeNull();
    expect(document.documentElement.hasAttribute("data-splash-fade")).toBe(false);
    expect(onDone).toHaveBeenCalledTimes(1);
    document.body.removeEventListener("pointerdown", bodyPointerDown);
  });

  it("skip: a tap while Today is not mounted yet waits for it, so the crossfade fades to Today and not to an empty screen", () => {
    renderSplash({ ready: false });
    advance(100);
    act(() => {
      splashEl()!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
    });
    advance(50);
    expect(splashEl()?.getAttribute("data-phase")).toBe("hold"); // not ready: no fade yet
    renderSplash({ ready: true });
    advanceUntilPhase("fading"); // the crossfade starts on the first calm frames after Today has mounted (the cap is 400 ms)
    expect(splashEl()?.getAttribute("data-phase")).toBe("fading");
    expect(splashEl()?.getAttribute("data-exit")).toBe("skip");
  });

  it("the QA hook seeds a tap at a fixed time after t = 0", () => {
    window.localStorage.setItem("mike:qa:splash-tap-after-ms", "150");
    try {
      renderSplash({ ready: true });
      advance(149);
      expect(splashEl()?.getAttribute("data-phase")).toBe("hold");
      advance(2);
      expect(splashEl()?.getAttribute("data-exit")).toBe("skip");
    } finally {
      window.localStorage.removeItem("mike:qa:splash-tap-after-ms");
    }
  });

  it("skip: a tap that arrives before the swap has painted is remembered and skips as soon as it does", () => {
    (window as unknown as { webkit: unknown }).webkit = { messageHandlers: { mikeFirstPaint: { postMessage: vi.fn() } } };
    delete (window as unknown as { __mikeLaunchReveal?: boolean }).__mikeLaunchReveal;
    try {
      renderSplash({ ready: true });
      expect(splashEl()?.getAttribute("data-phase")).toBe("veiled");
      const ev = new PointerEvent("pointerdown", { bubbles: true, cancelable: true });
      act(() => {
        splashEl()!.dispatchEvent(ev);
      });
      expect(splashEl()?.getAttribute("data-phase")).toBe("veiled");

      act(() => {
        window.dispatchEvent(new Event(LAUNCH_REVEAL_EVENT));
      });
      advanceUntilPhase("fading");
      expect(splashEl()?.getAttribute("data-phase")).toBe("fading");
      expect(splashEl()?.getAttribute("data-exit")).toBe("skip");
      advance(COLD_START_SKIP_FADE_MS);
      expect(splashEl()).toBeNull();
    } finally {
      delete (window as unknown as { webkit?: unknown }).webkit;
      delete (window as unknown as { __mikeLaunchReveal?: boolean }).__mikeLaunchReveal;
    }
  });

  it("skip: a click alone (no pointer-down delivered) still skips", () => {
    renderSplash({ ready: true });
    advance(100);
    act(() => {
      splashEl()!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(splashEl()?.getAttribute("data-exit")).toBe("skip");
  });

  /** Drives timers and animation frames together: every step advances the clock by `dt` and runs one frame. */
  function frameDriver() {
    setColdStartQuietGateForTest(true);
    let now = 5000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal("cancelAnimationFrame", () => {});
    return (dt: number, steps = 1) => {
      for (let i = 0; i < steps; i += 1) {
        now += dt;
        advance(dt);
        const cb = frames.shift();
        act(() => cb?.(now));
      }
    };
  }

  it("idle gate: the iris starts on its exact beat when the main thread is calm by then (the hold is never delayed)", () => {
    const step = frameDriver();
    renderSplash({ ready: true });
    step(16, 26); // 416 ms: the iris beat is 420 ms
    expect(splashEl()?.getAttribute("data-phase")).toBe("hold");
    step(16, 2);
    expect(splashEl()?.getAttribute("data-phase")).toBe("iris");
  });

  it("idle gate: a busy main thread at the iris beat (Today still loading) holds the iris until the first calm frames, at most 400 ms", () => {
    const step = frameDriver();
    renderSplash({ ready: true });
    step(100, 7); // 700 ms of 100 ms frames: the iris beat (420 ms) is past
    expect(splashEl()?.getAttribute("data-phase")).toBe("hold");
    step(16, 3);
    expect(splashEl()?.getAttribute("data-phase")).toBe("hold"); // three calm frames of four
    step(16, 1);
    expect(splashEl()?.getAttribute("data-phase")).toBe("iris");
  });

  it("idle gate: never waits longer than 400 ms past the iris beat, however busy the main thread is", () => {
    const step = frameDriver();
    renderSplash({ ready: true });
    step(100, 14); // 1400 ms of busy frames
    expect(splashEl()?.getAttribute("data-phase")).not.toBe("hold");
  });

  it("pinned iris: the iris animations are created paused at 0, started on an animation frame with that frame's time as their start time, and the mark's exit begins one frame later", () => {
    const made: Array<{ el: Element; kf: unknown; opts: Record<string, unknown>; a: Record<string, unknown> }> = [];
    (HTMLElement.prototype as unknown as { animate: unknown }).animate = function (this: Element, kf: unknown, opts: Record<string, unknown>) {
      const a: Record<string, unknown> = {
        currentTime: null,
        startTime: null,
        pause: vi.fn(),
        play: vi.fn(),
        cancel: vi.fn(),
        finished: new Promise(() => {}),
      };
      made.push({ el: this, kf, opts, a });
      return a;
    };
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal("cancelAnimationFrame", () => {});
    let clock = 12345;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    try {
      renderSplash({ ready: true });
      expect(splashEl()?.getAttribute("data-iris-engine")).toBe("waapi");
      advance(HOLD + L); // the iris beat
      expect(made).toHaveLength(6); // four veil panels and the hole bitmap in both colours
      for (const m of made) {
        expect(m.opts.fill).toBe("both");
        expect(m.opts.duration).toBe(IRIS);
        expect(m.a.pause).toHaveBeenCalled();
        expect(m.a.currentTime).toBe(0);
        expect(m.a.play).not.toHaveBeenCalled();
      }
      expect(splashEl()?.getAttribute("data-phase")).toBe("hold");
      expect(host.querySelector('[data-testid="cold-start-backdrop"]')?.className).not.toContain("is-iris-active");
      act(() => frames.shift()?.(clock)); // the frame that carries the animations
      for (const m of made) {
        expect(m.a.play).toHaveBeenCalledTimes(1);
        expect(m.a.startTime).toBe(12345 + COLD_START_IRIS_PRESENT_LATENCY_MS); // the frame's time plus the pipeline latency
      }
      expect(splashEl()?.getAttribute("data-phase")).toBe("hold");
      clock += 90; // the next frame is 90 ms late (a long commit): the hole's clock loses the stall, so it is still at 0 when first shown
      act(() => frames.shift()?.(clock)); // one frame later: everything else at the iris beat
      expect(splashEl()?.getAttribute("data-phase")).toBe("iris");
      for (const m of made) expect(m.a.startTime).toBe(12345 + COLD_START_IRIS_PRESENT_LATENCY_MS + (90 - 17));
      clock += 16; // a normal frame moves nothing
      act(() => frames.shift()?.(clock));
      for (const m of made) expect(m.a.startTime).toBe(12345 + COLD_START_IRIS_PRESENT_LATENCY_MS + (90 - 17));
    } finally {
      delete (HTMLElement.prototype as unknown as { animate?: unknown }).animate;
    }
  });

  it("the iris is five transform animations on the compositor: no mask, no @property, panels and hole share one timing function", () => {
    const css = readFileSync("src/styles/cold-start-splash.css", "utf8");
    expect(css).not.toMatch(/mask-image/);
    expect(css).not.toMatch(/@property/);
    for (const name of ["left", "right", "top", "bottom", "hole"]) {
      expect(css).toMatch(new RegExp(`@keyframes cold-start-iris-${name} \\{`));
    }
    expect(css).toMatch(/\.cold-start-splash__veil,\s*\.cold-start-splash__backdrop\.is-iris-active \.cold-start-splash__hole \{|is-iris-active \.cold-start-splash__veil,[^{]*is-iris-active \.cold-start-splash__hole \{\s*animation-duration: var\(--splash-iris-ms/);
    renderSplash({ ready: true });
    for (const id of ["left", "right", "top", "bottom"]) {
      expect(host.querySelector(`[data-testid="cold-start-veil-${id}"]`)).not.toBeNull();
    }
    expect(host.querySelector('[data-testid="cold-start-hole"]')).not.toBeNull();
    advance(HOLD + L);
    const root = splashEl()!;
    expect(root.style.getPropertyValue("--iris-end")).not.toBe("");
    expect(Number.parseFloat(root.style.getPropertyValue("--iris-cy"))).toBeGreaterThan(0);
    expect(host.querySelector('[data-testid="cold-start-backdrop"]')?.className).toContain("is-iris-active");
  });

  it("Today not ready: the splash idles on its hold, even when Today has painted, and never starts the iris mid-load", () => {
    renderSplash({ ready: false });

    advance(2000);
    expect(splashEl()?.getAttribute("data-phase")).toBe("hold");
    expect(splashEl()?.getAttribute("data-iris-engine")).toBeDefined();
  });

  it("hard cap 2.5 s: never opens onto a blank canvas when Today has not painted, then crossfades cleanly", () => {
    renderSplash({ ready: false });

    advance(1200);
    expect(splashEl()?.getAttribute("data-phase")).toBe("hold");
    advance(COLD_START_HARD_CAP_MS - 1200 - 1);
    expect(splashEl()?.getAttribute("data-phase")).toBe("hold");
    advance(1);
    expect(splashEl()?.getAttribute("data-phase")).toBe("fading");
    expect(splashEl()?.getAttribute("data-exit")).toBe("hard-cap");
    advance(COLD_START_REDUCED_FADE_MS);
    expect(splashEl()).toBeNull();
  });

  it("Reduce Motion: static hold for at least 300 ms then one 200 ms crossfade, and live toggle mid-iris switches to 200 ms crossfade", () => {
    setReducedMotion(true);

    const onDone = vi.fn();
    renderSplash({ ready: true, onDone });
    expect(splashEl()?.getAttribute("data-motion")).toBe("still");
    expect(host.querySelector('[data-testid="cold-start-head"]')).toBeNull();

    advance(COLD_START_REDUCED_MIN_HOLD_MS - 1);
    expect(splashEl()?.getAttribute("data-phase")).toBe("hold");
    advance(1);
    expect(splashEl()?.getAttribute("data-phase")).toBe("fading");
    expect(splashEl()?.getAttribute("data-exit")).toBe("reduced");
    expect(splashEl()?.style.transitionDuration).toBe(`${COLD_START_REDUCED_FADE_MS}ms`);
    advance(COLD_START_REDUCED_FADE_MS);
    expect(splashEl()).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);

    // Mid-iris live toggle to Reduce Motion -> finishes with a 200 ms crossfade.
    act(() => root.unmount());
    resetColdStartSplashForTest();
    setReducedMotion(false);
    root = createRoot(host);
    renderSplash({ ready: true });
    advance(HOLD + L + 80);
    expect(splashEl()?.getAttribute("data-phase")).toBe("iris");
    act(() => setReducedMotion(true));
    expect(splashEl()?.getAttribute("data-phase")).toBe("fading");
    expect(splashEl()?.getAttribute("data-exit")).toBe("reduced");
    expect(splashEl()?.style.transitionDuration).toBe(`${COLD_START_REDUCED_FADE_MS}ms`);
    advance(COLD_START_REDUCED_FADE_MS);
    expect(splashEl()).toBeNull();
  });

  it("warm launch: shows no splash after the first cold start finishes", () => {
    expect(shouldShowColdStartSplash()).toBe(true);
    renderSplash({ ready: true });
    advance(HOLD + L + IRIS);
    expect(splashEl()).toBeNull();
    expect(shouldShowColdStartSplash()).toBe(false);

    const onDone = vi.fn();
    act(() => root.unmount());
    root = createRoot(host);
    renderSplash({ ready: false, onDone });
    expect(splashEl()).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("deep-link cold start: holds 160 ms and runs the iris at 0.75x", () => {
    const onDone = vi.fn();
    renderSplash({ ready: true, deepLink: true, onDone });
    expect(splashEl()?.getAttribute("data-launch")).toBe("deep-link");

    advance(DEEP_LINK_HOLD_MS + L - 1);
    expect(splashEl()?.getAttribute("data-phase")).toBe("hold");
    advance(1);
    expect(splashEl()?.getAttribute("data-phase")).toBe("iris");

    advance(Math.round(IRIS * 0.75));
    expect(splashEl()).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("supports the SVG <mask> <circle> WAAPI fallback when the transform iris is not used", () => {
    renderSplash({ ready: true, irisMode: "svg" });
    expect(splashEl()?.getAttribute("data-iris-mode")).toBe("svg");
    const circle = host.querySelector<SVGCircleElement>('[data-testid="cold-start-iris-circle"]');
    expect(circle).not.toBeNull();
    const animateSpy = vi.fn(() => ({ cancel: vi.fn() }) as unknown as Animation);
    (circle as unknown as { animate: typeof animateSpy }).animate = animateSpy;

    advance(HOLD + L);
    expect(splashEl()?.getAttribute("data-phase")).toBe("iris");
    expect(animateSpy).toHaveBeenCalledTimes(1);
    const [keyframes, opts] = animateSpy.mock.calls[0] as unknown as [Array<{ r: string }>, { duration: number; easing: string }];
    expect(keyframes[0].r).toBe("0px");
    expect(Number.parseFloat(keyframes[1].r)).toBeGreaterThan(400);
    expect(opts.duration).toBe(IRIS);
    expect(opts.easing).toBe("cubic-bezier(0.65, 0, 0.35, 1)");
  });

  it("defers all motion until mike:launch-reveal (t = 0)", () => {
    const post = vi.fn();
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 16));
    vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
    (window as unknown as { webkit: unknown }).webkit = { messageHandlers: { mikeFirstPaint: { postMessage: post } } };
    delete (window as unknown as { __mikeLaunchReveal?: boolean }).__mikeLaunchReveal;
    try {
      renderSplash({ ready: true });
      expect(splashEl()?.getAttribute("data-phase")).toBe("veiled");
      expect(splashEl()?.classList.contains("is-awaiting-reveal")).toBe(true);
      // Even after 500 ms veiled, still waiting for reveal (nothing started early).
      advance(500);
      expect(splashEl()?.getAttribute("data-phase")).toBe("veiled");
      expect(post).toHaveBeenCalledWith("splash");

      act(() => {
        window.dispatchEvent(new Event(LAUNCH_REVEAL_EVENT));
      });
      expect(splashEl()?.getAttribute("data-phase")).toBe("hold");
      expect(splashEl()?.classList.contains("is-awaiting-reveal")).toBe(false);
    } finally {
      delete (window as unknown as { webkit?: unknown }).webkit;
      delete (window as unknown as { __mikeLaunchReveal?: boolean }).__mikeLaunchReveal;
    }
  });
});
