import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { pickSplashFigure, splashFliesToPerch } from "../src/lib/splashFigure";
import {
  BUDDY_SPLASH_SPECS,
  COLD_START_EARLY_HOLD_MS,
  COLD_START_HARD_CAP_MS,
  COLD_START_IRIS_PRESENT_LATENCY_MS,
  COLD_START_REDUCED_FADE_MS,
  COLD_START_REDUCED_MIN_HOLD_MS,
  COLD_START_SKIP_FADE_MS,
  COLD_START_VISIBLE_LATENCY_MS as L,
  DEEP_LINK_HOLD_MS,
  SPRING_FALLBACK_EASING,
  buildSplashSchedule,
  computeHoldEndMs,
  computeIrisEndRadiusPx,
  splashSpringEasing,
} from "../src/lib/splashTimeline";
import {
  SPLASH_MASCOT_HANDOFF_EVENT,
  SPLASH_OWNS_BUDDY_ATTR,
  registerMascotHandoff,
  resetMascotHandoffForTest,
} from "../src/lib/splashMascotHandoff";
import {
  COLD_START_MARK_PX,
  ColdStartSplash,
  LAUNCH_REVEAL_EVENT,
  resetColdStartSplashForTest,
  setColdStartQuietGateForTest,
  shouldShowColdStartSplash,
  type ColdStartSplashProps,
} from "../src/components/ColdStartSplash";
import { setBuddyPrefs, type BuddyId } from "../src/state/buddyStore";
import { resetLedgerForTests, updateSettings } from "../src/components/mascot/rewardLedger";

describe("who stands in the launch ring", () => {
  it("is the picked buddy for a returning user", () => {
    for (const b of ["cap", "sprig", "ringo"] as const) expect(pickSplashFigure({ buddy: b, introDone: true, showBuddy: true })).toBe(b);
  });
  it("falls back to the original M before a buddy is picked or the intro is done", () => {
    expect(pickSplashFigure({ buddy: null, introDone: false, showBuddy: true })).toBe("mark");
    expect(pickSplashFigure({ buddy: "cap", introDone: false, showBuddy: true })).toBe("mark");
  });
  it("shows the M, and no flight, when the buddy is turned off in Settings", () => {
    expect(pickSplashFigure({ buddy: "sprig", introDone: true, showBuddy: false })).toBe("mark");
    expect(splashFliesToPerch("mark")).toBe(false);
    expect(splashFliesToPerch("ringo")).toBe(true);
  });
});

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
  it("keeps the first web frame the native launch picture: Sprig at rest, waiting there until the reveal", () => {
    const sprig = readFileSync("src/styles/splash-sprig.css", "utf8");
    expect(sprig).toMatch(/\.is-awaiting-reveal \.splash-sprig \*[^{]*\{[^}]*animation-play-state: paused;/);
    // Every animation starts from his rest pose, so the paused frame under the veil is the native image.
    expect(sprig).toMatch(/@keyframes splash-sprig-pop \{\s*0% \{\s*scale: 1 1;/);
    expect(sprig).toMatch(/@keyframes splash-sprig-leaf-grow \{\s*0% \{\s*scale: 1;/);
    expect(sprig).toMatch(/@keyframes splash-sprig-limbs-in \{\s*0%,\s*100% \{\s*translate: 0 0;/);
    expect(sprig).toMatch(/@keyframes splash-sprig-twinkle \{\s*from \{\s*scale: 1;\s*opacity: 1;/);
    expect(sprig).not.toMatch(/opacity: 0;\s*\n\s*animation-timing-function/);
    // The native launch screen and veil centre him on the screen (no wordmark under him any more).
    const scene = readFileSync("native/ios/App/App/SceneDelegate.swift", "utf8");
    expect(scene).toContain("markView.centerYAnchor.constraint(equalTo: veil.centerYAnchor),");
    expect(readFileSync("native/ios/App/App/Base.lproj/LaunchScreen.storyboard", "utf8")).not.toContain('constant="-27"');
    // No buddy overlay any more: Sprig is the only figure on the web canvas.
    expect(readFileSync("src/styles/cold-start-splash.css", "utf8")).not.toContain("cold-start-splash__buddy");
  });
});

describe("per-buddy schedules, CSS linear() springs, and motion rules", () => {
  it("matches spec section 13 timings for Cap (1.10 s), Sprig (1.20 s), and Ringo (0.99 s)", () => {
    const cap = buildSplashSchedule("cap");
    expect(cap.nominalHoldMs).toBe(220);
    expect(cap.squashMs).toBe(120);
    expect(cap.stretchMs).toBe(100);
    expect(cap.irisMs).toBe(360);
    expect(cap.ringExitMs).toBe(240);
    expect(cap.flightMs).toBe(500);
    expect(cap.landSquashMs).toBe(70);
    expect(cap.landReboundMs).toBe(110);
    expect(cap.nominalTotalMs).toBe(1100);

    const sprig = buildSplashSchedule("sprig");
    expect(sprig.nominalHoldMs).toBe(360);
    expect(sprig.squashMs).toBe(140);
    expect(sprig.irisMs).toBe(460);
    expect(sprig.ringExitMs).toBe(300);
    expect(sprig.flightMs).toBe(500);
    expect(sprig.landMs).toBe(120);
    expect(sprig.nominalTotalMs).toBe(1200);

    const ringo = buildSplashSchedule("ringo");
    expect(ringo.nominalHoldMs).toBe(240);
    expect(ringo.squashMs).toBe(90);
    expect(ringo.irisMs).toBe(320);
    expect(ringo.ringExitMs).toBe(200);
    expect(ringo.flightMs).toBe(480);
    expect(ringo.landSquashMs).toBe(60);
    expect(ringo.landMs).toBe(130);
    expect(ringo.nominalTotalMs).toBe(990);
  });

  it("compresses deep-link cold starts: 160 ms hold, no squash, 0.75x durations (~0.66-0.73 s)", () => {
    for (const id of ["cap", "sprig", "ringo"] as const) {
      const normal = buildSplashSchedule(id);
      const deep = buildSplashSchedule(id, { deepLink: true });
      expect(deep.nominalHoldMs).toBe(DEEP_LINK_HOLD_MS);
      expect(deep.squashMs).toBe(0);
      expect(deep.stretchMs).toBe(0);
      expect(deep.irisMs).toBe(Math.round(normal.irisMs * 0.75));
      expect(deep.flightMs).toBe(Math.round(normal.flightMs * 0.75));
      expect(deep.nominalTotalMs).toBeLessThanOrEqual(800);
    }
  });

  it("generates CSS linear() springs and falls back to cubic-bezier(.22,1,.36,1)", () => {
    const capEasing = splashSpringEasing(BUDDY_SPLASH_SPECS.cap.flightSpring.response, BUDDY_SPLASH_SPECS.cap.flightSpring.dampingFraction, { supportsLinear: true });
    expect(capEasing).toMatch(/^linear\(/);
    // Cap's 0.26/0.50 spring overshoots > 1.0
    const capStops = capEasing.match(/-?\d+\.\d+/g)!.map(Number);
    expect(Math.max(...capStops)).toBeGreaterThan(1.05);

    // Sprig flight has no overshoot
    const sprigEasing = splashSpringEasing(BUDDY_SPLASH_SPECS.sprig.flightSpring.response, BUDDY_SPLASH_SPECS.sprig.flightSpring.dampingFraction, { noOvershoot: true, supportsLinear: true });
    expect(sprigEasing).toMatch(/^linear\(/);
    const sprigValues = sprigEasing.replace(/^linear\(|\)$/g, "").split(",").map((p) => Number(p.trim().split(/\s+/)[0]));
    expect(Math.max(...sprigValues)).toBeLessThanOrEqual(1.0001);

    // Fallback when linear() is missing
    expect(splashSpringEasing(0.26, 0.5, { supportsLinear: false })).toBe(SPRING_FALLBACK_EASING);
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

  it("iris: reaches the farthest screen corner exactly when it ends, with eases fitted to the storyboard tiles", () => {
    // Ring centre is 27 pt above the screen centre; farthest corner of a 402 x 874 screen is the bottom corner.
    expect(computeIrisEndRadiusPx(402, 874)).toBe(Math.ceil(Math.hypot(201, 874 - (437 - 27)) * 1.02));
    expect(computeIrisEndRadiusPx(402, 874)).toBeLessThan(560);
    expect(BUDDY_SPLASH_SPECS.cap.irisEase).toBe("linear");
    expect(BUDDY_SPLASH_SPECS.sprig.irisEase).toBe("cubic-bezier(0.42, 0, 0.58, 1)");
    expect(BUDDY_SPLASH_SPECS.ringo.irisEase).toBe("linear");
  });

  it("uses a transform-only iris, no filter: blur, no haptic and no analytics", () => {
    const css = readFileSync("src/styles/cold-start-splash.css", "utf8");
    const tsx = readFileSync("src/components/ColdStartSplash.tsx", "utf8");
    const timeline = readFileSync("src/lib/splashTimeline.ts", "utf8");
    const handoff = readFileSync("src/lib/splashMascotHandoff.ts", "utf8");

    const sprigCss = readFileSync("src/styles/splash-sprig.css", "utf8");
    expect(css).not.toMatch(/filter:\s*blur\(/);
    expect(sprigCss).not.toMatch(/filter:\s*blur\(/);
    for (const src of [tsx, timeline, handoff]) {
      expect(src).not.toMatch(/\bhaptic\b|@capacitor\/haptics/);
      expect(src).not.toMatch(/trackEvent|trackMascot|posthog/);
    }
  });
});

describe("splash timeline integration: buddy openings, skip, max wait, Reduce Motion, warm launch", () => {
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

  function seedBuddy(buddy: BuddyId, show = true) {
    setBuddyPrefs({ buddy, glp1: "no", glp1Schedule: null, introDone: true });
    resetLedgerForTests();
    updateSettings({ show, reactions: true, haptics: false, hiddenUntilDayKey: null });
  }

  function mountTodayPerch() {
    const today = document.createElement("div");
    today.setAttribute("data-testid", "today-screen");
    const perch = document.createElement("span");
    perch.setAttribute("data-mascot-home", "");
    today.appendChild(perch);
    document.body.appendChild(today);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const box = (x: number, y: number, w: number, h: number) =>
        ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON: () => ({}) }) as DOMRect;
      if (this === document.body) return box(0, 0, 402, 874);
      if (this === today) return box(0, 0, 402, 874);
      if (this === perch) return box(20, 140, 40, 40);
      if (this.classList?.contains("cold-start-splash__buddy-anchor")) return box(149, 358, 104, 104);
      return box(0, 0, 0, 0);
    });
    return { today, perch };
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
    setBuddyPrefs({ buddy: null, glp1: null, glp1Schedule: null, introDone: false });
    resetLedgerForTests();
    resetColdStartSplashForTest();
    resetMascotHandoffForTest();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.querySelectorAll('[data-testid="today-screen"]').forEach((el) => el.remove());
    resetMascotHandoffForTest();
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("plays Cap's full opening (hold -> squash -> iris -> flight -> land) and hands off to MascotLayer at P0", () => {
    seedBuddy("cap");
    mountTodayPerch();
    const handoffTarget = vi.fn();
    registerMascotHandoff(handoffTarget);
    const handoffEvents: CustomEvent[] = [];
    const onHandoffEvent = (e: Event) => handoffEvents.push(e as CustomEvent);
    window.addEventListener(SPLASH_MASCOT_HANDOFF_EVENT, onHandoffEvent);

    const onDone = vi.fn();
    renderSplash({ ready: false, onDone });
    expect(splashEl()?.getAttribute("data-figure")).toBe("cap");
    expect(splashEl()?.getAttribute("data-flies-to-perch")).toBe("true");
    expect(document.documentElement.getAttribute(SPLASH_OWNS_BUDDY_ATTR)).toBe("true");

    // Ready arrives at 100 ms -> the full nominal 1.10 s Cap opening (hold 220 ms + the visible-swap latency)
    advance(100);
    renderSplash({ ready: true, onDone });
    expect(splashEl()?.getAttribute("data-phase")).toBe("hold");
    advance(220 + L - 100);
    expect(splashEl()?.getAttribute("data-phase")).toBe("squash");

    // 220 -> 340 ms: squash, then iris starts at 340 ms
    advance(119);
    expect(splashEl()?.getAttribute("data-phase")).toBe("squash");
    advance(1);
    expect(splashEl()?.getAttribute("data-phase")).toBe("iris");

    // Flight starts at 420 ms (+80 ms after iris) and measures [data-mascot-home] once
    advance(80);
    expect(splashEl()?.getAttribute("data-phase")).toBe("flight");
    // Nothing flies over Today: no travel variables are set, the buddy just leaves in place.
    expect(splashEl()?.style.getPropertyValue("--splash-dx")).toBe("");
    expect(splashEl()?.style.getPropertyValue("--splash-target-scale")).toBe("");

    // Land starts at 920 ms (+500 ms flight), finishes at 1100 ms (+180 ms land)
    advance(500);
    expect(splashEl()?.getAttribute("data-phase")).toBe("land");
    // The mascot takes over in the header at the landing beat (and fades in), the splash is gone 180 ms later.
    expect(handoffTarget).toHaveBeenCalledWith({ skipGreeting: true });
    expect(document.documentElement.hasAttribute(SPLASH_OWNS_BUDDY_ATTR)).toBe(false);
    expect(document.documentElement.getAttribute("data-splash-fade")).toBe("true");

    advance(179);
    expect(splashEl()).not.toBeNull();
    advance(1);
    expect(splashEl()).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(document.documentElement.hasAttribute(SPLASH_OWNS_BUDDY_ATTR)).toBe(false);
    expect(handoffTarget).toHaveBeenCalledWith({ skipGreeting: true });
    expect(handoffEvents).toHaveLength(1);
    expect(handoffEvents[0].detail).toEqual({ state: "home", skipGreeting: true });

    window.removeEventListener(SPLASH_MASCOT_HANDOFF_EVENT, onHandoffEvent);
  });

  it("plays Sprig's calm 1.20 s opening and Ringo's crisp 0.99 s opening", () => {
    mountTodayPerch();

    // Sprig (ready at 300 ms -> holds to 360 ms -> total 1200 ms)
    seedBuddy("sprig");
    renderSplash({ ready: false });
    advance(300);
    renderSplash({ ready: true });
    expect(splashEl()?.getAttribute("data-phase")).toBe("hold");
    advance(60 + L);
    expect(splashEl()?.getAttribute("data-phase")).toBe("squash");
    advance(140);
    expect(splashEl()?.getAttribute("data-phase")).toBe("iris");
    advance(80);
    expect(splashEl()?.getAttribute("data-phase")).toBe("flight");
    advance(500);
    expect(splashEl()?.getAttribute("data-phase")).toBe("land");
    advance(120);
    expect(splashEl()).toBeNull();

    // Ringo (ready at 240 ms -> squash 90 -> iris 320 / flight +50 480 -> land 130 -> total 990 ms)
    resetColdStartSplashForTest();
    resetMascotHandoffForTest();
    act(() => root.unmount());
    root = createRoot(host);
    seedBuddy("ringo");
    renderSplash({ ready: false });
    advance(200);
    renderSplash({ ready: true });
    expect(splashEl()?.getAttribute("data-phase")).toBe("hold");
    advance(40 + L);
    expect(splashEl()?.getAttribute("data-phase")).toBe("squash");
    advance(90);
    expect(splashEl()?.getAttribute("data-phase")).toBe("iris");
    advance(50);
    expect(splashEl()?.getAttribute("data-phase")).toBe("flight");
    advance(480);
    expect(splashEl()?.getAttribute("data-phase")).toBe("land");
    advance(130);
    expect(splashEl()).toBeNull();
  });

  it("skip: a tap during any beat jumps to a 160 ms crossfade, swallows the tap, and hands off the buddy", () => {
    seedBuddy("cap");
    mountTodayPerch();
    const handoffTarget = vi.fn();
    registerMascotHandoff(handoffTarget);
    const bodyPointerDown = vi.fn();
    document.body.addEventListener("pointerdown", bodyPointerDown);

    const onDone = vi.fn();
    renderSplash({ ready: true, onDone });
    advance(220 + L + 60); // mid-squash (Cap holds 220 ms, squashes to 340 ms)
    expect(splashEl()?.getAttribute("data-phase")).toBe("squash");

    const ev = new PointerEvent("pointerdown", { bubbles: true, cancelable: true });
    act(() => {
      splashEl()!.dispatchEvent(ev);
    });
    expect(ev.defaultPrevented).toBe(true);
    expect(bodyPointerDown).not.toHaveBeenCalled();
    expect(splashEl()?.getAttribute("data-phase")).toBe("fading");
    expect(splashEl()?.getAttribute("data-exit")).toBe("skip");
    expect(splashEl()?.style.transitionDuration).toBe(`${COLD_START_SKIP_FADE_MS}ms`);
    expect(handoffTarget).toHaveBeenCalledWith({ skipGreeting: true });
    // Today's buddy fades in while the splash fades out (a crossfade, not a pop into the slot).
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
    seedBuddy("cap");
    mountTodayPerch();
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
    seedBuddy("cap");
    mountTodayPerch();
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
    seedBuddy("cap");
    mountTodayPerch();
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
    seedBuddy("cap");
    mountTodayPerch();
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

  it("idle gate: the iris starts on its exact beat when the main thread is calm by then (the hold and squash are never delayed)", () => {
    seedBuddy("cap");
    mountTodayPerch();
    const step = frameDriver();
    renderSplash({ ready: true });
    step(16, 18); // 288 ms: the hold (220 + 60) is over
    expect(splashEl()?.getAttribute("data-phase")).toBe("squash");
    step(16, 6); // 384 ms: the iris beat is 400 ms
    expect(splashEl()?.getAttribute("data-phase")).toBe("squash");
    step(16, 2);
    expect(splashEl()?.getAttribute("data-phase")).toBe("iris");
  });

  it("idle gate: a busy main thread at the iris beat (Today still loading) holds the iris until the first calm frames, at most 400 ms", () => {
    seedBuddy("cap");
    mountTodayPerch();
    const step = frameDriver();
    renderSplash({ ready: true });
    step(100, 7); // 700 ms of 100 ms frames: the iris beat (400 ms) is past
    expect(splashEl()?.getAttribute("data-phase")).toBe("squash");
    step(16, 3);
    expect(splashEl()?.getAttribute("data-phase")).toBe("squash"); // three calm frames of four
    step(16, 1);
    expect(splashEl()?.getAttribute("data-phase")).toBe("iris");
  });

  it("idle gate: never waits longer than 400 ms past the iris beat, however busy the main thread is", () => {
    seedBuddy("cap");
    mountTodayPerch();
    const step = frameDriver();
    renderSplash({ ready: true });
    step(100, 14); // 1400 ms of busy frames
    expect(splashEl()?.getAttribute("data-phase")).not.toBe("squash");
  });

  it("pinned iris: the iris animations are created paused at 0, started on an animation frame with that frame's time as their start time, and the ring/wordmark/buddy exits begin one frame later", () => {
    seedBuddy("cap");
    mountTodayPerch();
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
      advance(220 + L + 120); // hold + squash: the iris beat
      expect(made).toHaveLength(6); // four veil panels and the hole bitmap in both colours
      for (const m of made) {
        expect(m.opts.fill).toBe("both");
        expect(m.opts.duration).toBe(360);
        expect(m.a.pause).toHaveBeenCalled();
        expect(m.a.currentTime).toBe(0);
        expect(m.a.play).not.toHaveBeenCalled();
      }
      expect(splashEl()?.getAttribute("data-phase")).toBe("squash");
      expect(host.querySelector('[data-testid="cold-start-backdrop"]')?.className).not.toContain("is-iris-active");
      act(() => frames.shift()?.(clock)); // the frame that carries the animations
      for (const m of made) {
        expect(m.a.play).toHaveBeenCalledTimes(1);
        expect(m.a.startTime).toBe(12345 + COLD_START_IRIS_PRESENT_LATENCY_MS); // the frame's time plus the pipeline latency
      }
      expect(splashEl()?.getAttribute("data-phase")).toBe("squash");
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
    seedBuddy("ringo");
    mountTodayPerch();
    renderSplash({ ready: true });
    for (const id of ["left", "right", "top", "bottom"]) {
      expect(host.querySelector(`[data-testid="cold-start-veil-${id}"]`)).not.toBeNull();
    }
    expect(host.querySelector('[data-testid="cold-start-hole"]')).not.toBeNull();
    advance(240 + L + 90);
    const root = splashEl()!;
    expect(root.style.getPropertyValue("--iris-end")).not.toBe("");
    expect(Number.parseFloat(root.style.getPropertyValue("--iris-cy"))).toBeGreaterThan(0);
    expect(host.querySelector('[data-testid="cold-start-backdrop"]')?.className).toContain("is-iris-active");
  });

  it("Today not ready: the splash idles on its hold, even when Today has painted, and never starts the iris mid-load", () => {
    seedBuddy("cap");
    mountTodayPerch();
    renderSplash({ ready: false });

    advance(2000);
    expect(splashEl()?.getAttribute("data-phase")).toBe("hold");
    expect(splashEl()?.getAttribute("data-iris-engine")).toBeDefined();
  });

  it("hard cap 2.5 s: never opens onto a blank canvas when Today has not painted, then crossfades cleanly", () => {
    seedBuddy("cap");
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

  it("Reduce Motion: static hold for at least 300 ms then one 200 ms crossfade, and live toggle mid-flight switches to 200 ms crossfade", () => {
    seedBuddy("sprig");
    mountTodayPerch();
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

    // Mid-flight live toggle to Reduce Motion -> finishes with a 200 ms crossfade.
    act(() => root.unmount());
    resetColdStartSplashForTest();
    resetMascotHandoffForTest();
    setReducedMotion(false);
    root = createRoot(host);
    renderSplash({ ready: true });
    advance(360 + L + 140 + 80); // mid-flight (Sprig holds 360 ms)
    expect(splashEl()?.getAttribute("data-phase")).toBe("flight");
    act(() => setReducedMotion(true));
    expect(splashEl()?.getAttribute("data-phase")).toBe("fading");
    expect(splashEl()?.getAttribute("data-exit")).toBe("reduced");
    expect(splashEl()?.style.transitionDuration).toBe(`${COLD_START_REDUCED_FADE_MS}ms`);
    advance(COLD_START_REDUCED_FADE_MS);
    expect(splashEl()).toBeNull();
  });

  it("warm launch: shows no splash after the first cold start finishes", () => {
    seedBuddy("ringo");
    mountTodayPerch();
    expect(shouldShowColdStartSplash()).toBe(true);
    renderSplash({ ready: true });
    advance(240 + L + 90 + 50 + 480 + 130);
    expect(splashEl()).toBeNull();
    expect(shouldShowColdStartSplash()).toBe(false);

    const onDone = vi.fn();
    act(() => root.unmount());
    root = createRoot(host);
    renderSplash({ ready: false, onDone });
    expect(splashEl()).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("deep-link cold start: holds 160 ms, skips squash, and runs iris + flight + land at 0.75x", () => {
    seedBuddy("cap");
    mountTodayPerch();
    const onDone = vi.fn();
    renderSplash({ ready: true, deepLink: true, onDone });
    expect(splashEl()?.getAttribute("data-launch")).toBe("deep-link");

    advance(DEEP_LINK_HOLD_MS + L - 1);
    expect(splashEl()?.getAttribute("data-phase")).toBe("hold");
    advance(1);
    // No squash on deep links: goes straight from hold to iris.
    expect(splashEl()?.getAttribute("data-phase")).toBe("iris");

    // Flight starts at +60 ms (80 * 0.75), runs 375 ms, land runs 135 ms -> done at 730 ms total.
    advance(60);
    expect(splashEl()?.getAttribute("data-phase")).toBe("flight");
    advance(375);
    expect(splashEl()?.getAttribute("data-phase")).toBe("land");
    advance(135);
    expect(splashEl()).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("supports the SVG <mask> <circle> WAAPI fallback when the transform iris is not used", () => {
    seedBuddy("ringo");
    mountTodayPerch();
    renderSplash({ ready: true, irisMode: "svg" });
    expect(splashEl()?.getAttribute("data-iris-mode")).toBe("svg");
    const circle = host.querySelector<SVGCircleElement>('[data-testid="cold-start-iris-circle"]');
    expect(circle).not.toBeNull();
    const animateSpy = vi.fn(() => ({ cancel: vi.fn() }) as unknown as Animation);
    (circle as unknown as { animate: typeof animateSpy }).animate = animateSpy;

    // 240 ms Ringo hold + 90 ms quick dip -> iris starts at 330 ms.
    advance(240 + L + 90);
    expect(splashEl()?.getAttribute("data-phase")).toBe("iris");
    expect(animateSpy).toHaveBeenCalledTimes(1);
    const [keyframes, opts] = animateSpy.mock.calls[0] as unknown as [Array<{ r: string }>, { duration: number; easing: string }];
    expect(keyframes[0].r).toBe("0px");
    expect(Number.parseFloat(keyframes[1].r)).toBeGreaterThan(400);
    expect(opts.duration).toBe(320);
    expect(opts.easing).toBe("linear");
  });

  it("defers the M-to-buddy swap, sweep and wordmark until mike:launch-reveal (t = 0)", () => {
    seedBuddy("cap");
    mountTodayPerch();
    const post = vi.fn();
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 16));
    vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
    (window as unknown as { webkit: unknown }).webkit = { messageHandlers: { mikeFirstPaint: { postMessage: post } } };
    delete (window as unknown as { __mikeLaunchReveal?: boolean }).__mikeLaunchReveal;
    try {
      renderSplash({ ready: true });
      expect(splashEl()?.getAttribute("data-phase")).toBe("veiled");
      expect(splashEl()?.classList.contains("is-awaiting-reveal")).toBe(true);
      expect(splashEl()?.classList.contains("has-buddy")).toBe(true);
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
