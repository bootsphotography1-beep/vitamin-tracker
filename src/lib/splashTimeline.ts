import type { BuddyId } from "../state/buddyStore";
import type { SplashFigure } from "./splashFigure";
import { springCss } from "./spring";

/**
 * Per-buddy launch splash choreography and cold-start timing rules.
 *
 * Source of truth:
 * - `qa/splash-v1/motion-handoff.md`
 * - `/Users/fin/Desktop/mike-designs/splash/spec.md` (sections 3, 5, 6, 7, 12 and 13)
 *
 * All beat timestamps count from t = 0 (`mike:launch-reveal` on iOS, or first
 * paint on standalone web). Only transform, opacity and the iris mask radius
 * animate; no haptics, no analytics.
 */

export const NATIVE_VEIL_DISSOLVE_MS = 240;
/**
 * The swap is first visible about this long after the beat clock starts: the first frame after the reveal commits is
 * produced and composited out of process (1 to 3 frames), and the veil is still fading over it. Measured on the
 * simulator as the gap between the clock and the wordmark's first visible pixel (7 to 145 ms, about 55 ms once the faint
 * first letters are discounted). The hold is that much longer so every later beat lands on the storyboard time counted
 * from the first visible swap frame, which is what the Figma tiles show.
 */
export const COLD_START_VISIBLE_LATENCY_MS = 60;
/**
 * Quiet gate before the opening: it starts when the main thread has had `COLD_START_QUIET_FRAMES` consecutive frames of at
 * most `COLD_START_QUIET_FRAME_MS`, checked from `COLD_START_QUIET_LEAD_MS` before the hold ends and waited for at most
 * `COLD_START_QUIET_MAX_EXTRA_MS` past it. A busy main thread (Today still hydrating) otherwise freezes the iris.
 */
export const COLD_START_QUIET_FRAME_MS = 24;
export const COLD_START_QUIET_FRAMES = 3;
export const COLD_START_QUIET_LEAD_MS = 70;
export const COLD_START_QUIET_MAX_EXTRA_MS = 400;
/** Shortest hold when the app is already ready before 300 ms from reveal. */
export const COLD_START_EARLY_HOLD_MS = 160;
/** App ready strictly before this mark shortens the hold to max(ready, 160 ms). */
export const COLD_START_EARLY_READY_THRESHOLD_MS = 300;
/** Maximum wait from reveal when Today has painted its loading/empty state. */
export const COLD_START_MAX_WAIT_MS = 1200;
/** Hard cap from reveal when Today has not painted at all; then plain crossfade. */
export const COLD_START_HARD_CAP_MS = 2500;
/** Tap anywhere after reveal jumps to a 160 ms opacity crossfade to Today. */
export const COLD_START_SKIP_FADE_MS = 160;
/** Reduce Motion static hold minimum before its 200 ms crossfade. */
export const COLD_START_REDUCED_MIN_HOLD_MS = 300;
/** Reduce Motion (and hard-cap) plain opacity crossfade duration. */
export const COLD_START_REDUCED_FADE_MS = 200;
/** Wordmark fade-out duration when the iris opens (normal speed). */
export const COLD_START_WORDMARK_EXIT_MS = 160;
/** Fallback returning-launch hold when figure === "mark" (buddy turned off). */
export const COLD_START_MARK_HOLD_MS = 300;
export const COLD_START_MARK_IRIS_MS = 360;
export const COLD_START_MARK_RING_EXIT_MS = 240;
/** Deep-link / notification cold start: 160 ms hold, no squash, 0.75x durations. */
export const DEEP_LINK_HOLD_MS = 160;
export const DEEP_LINK_DURATION_SCALE = 0.75;

/** Fallback easing when CSS `linear()` is unavailable. */
export const SPRING_FALLBACK_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

export interface BuddySpringSpec {
  response: number;
  dampingFraction: number;
}

export interface BuddySplashSpec {
  id: BuddyId;
  totalMs: number;
  holdMs: number;
  holdBreathe: boolean;
  holdBreatheScale: number;
  squashStartMs: number;
  squashMs: number;
  squashScaleX: number;
  squashScaleY: number;
  squashDropPx: number;
  squashRotateDeg: number;
  squashEase: string;
  stretchMs: number;
  stretchScaleX: number;
  stretchScaleY: number;
  stretchLiftPx: number;
  stretchEase: string;
  irisStartMs: number;
  irisMs: number;
  irisEase: string;
  ringExitMs: number;
  flightStartMs: number;
  flightMs: number;
  flightArcPx: number;
  flightSDriftPx: number;
  flightRotateDeg: readonly [number, number, number];
  flightSpring: BuddySpringSpec;
  flightNoOvershoot: boolean;
  landStartMs: number;
  landMs: number;
  landSquashMs: number;
  landReboundMs: number;
  landScaleX: number;
  landScaleY: number;
  landReboundPx: number;
  landSpring: BuddySpringSpec;
}

export const BUDDY_SPLASH_SPECS: Readonly<Record<BuddyId, BuddySplashSpec>> = {
  cap: {
    id: "cap",
    totalMs: 1100,
    holdMs: 220,
    holdBreathe: false,
    holdBreatheScale: 1,
    squashStartMs: 220,
    squashMs: 120,
    squashScaleX: 1.1,
    squashScaleY: 0.86,
    squashDropPx: 5,
    squashRotateDeg: 0,
    squashEase: "cubic-bezier(0.4, 0, 1, 1)",
    stretchMs: 100,
    stretchScaleX: 0.96,
    stretchScaleY: 1.06,
    stretchLiftPx: -6,
    stretchEase: "cubic-bezier(0.22, 1, 0.36, 1)",
    irisStartMs: 340,
    irisMs: 360,
    irisEase: "linear",
    ringExitMs: 240,
    flightStartMs: 420,
    flightMs: 500,
    flightArcPx: 32,
    flightSDriftPx: 0,
    flightRotateDeg: [0, -6, 0],
    flightSpring: { response: 0.26, dampingFraction: 0.5 },
    flightNoOvershoot: false,
    landStartMs: 920,
    landMs: 180,
    landSquashMs: 70,
    landReboundMs: 110,
    landScaleX: 1.12,
    landScaleY: 0.88,
    landReboundPx: -6,
    landSpring: { response: 0.26, dampingFraction: 0.5 },
  },
  sprig: {
    id: "sprig",
    totalMs: 1200,
    holdMs: 360,
    holdBreathe: true,
    holdBreatheScale: 1.015,
    squashStartMs: 360,
    squashMs: 140,
    squashScaleX: 1.03,
    squashScaleY: 0.94,
    squashDropPx: 2,
    squashRotateDeg: -2,
    squashEase: "ease-in-out",
    stretchMs: 0,
    stretchScaleX: 1,
    stretchScaleY: 1,
    stretchLiftPx: 0,
    stretchEase: "ease-out",
    irisStartMs: 500,
    irisMs: 460,
    irisEase: "cubic-bezier(0.42, 0, 0.58, 1)",
    ringExitMs: 300,
    flightStartMs: 580,
    flightMs: 500,
    flightArcPx: 40,
    flightSDriftPx: 14,
    flightRotateDeg: [-2, 3, 0],
    flightSpring: { response: 0.34, dampingFraction: 0.65 },
    flightNoOvershoot: true,
    landStartMs: 1080,
    landMs: 120,
    landSquashMs: 55,
    landReboundMs: 65,
    landScaleX: 1.04,
    landScaleY: 0.95,
    landReboundPx: 0,
    landSpring: { response: 0.34, dampingFraction: 0.65 },
  },
  ringo: {
    id: "ringo",
    totalMs: 990,
    holdMs: 240,
    holdBreathe: false,
    holdBreatheScale: 1,
    squashStartMs: 240,
    squashMs: 90,
    squashScaleX: 1.04,
    squashScaleY: 0.93,
    squashDropPx: 3,
    squashRotateDeg: 0,
    squashEase: "cubic-bezier(0.4, 0, 1, 1)",
    stretchMs: 0,
    stretchScaleX: 1,
    stretchScaleY: 1,
    stretchLiftPx: 0,
    stretchEase: "ease-out",
    irisStartMs: 330,
    irisMs: 320,
    irisEase: "linear",
    ringExitMs: 200,
    flightStartMs: 380,
    flightMs: 480,
    flightArcPx: 10,
    flightSDriftPx: 0,
    flightRotateDeg: [0, 0, 0],
    flightSpring: { response: 0.28, dampingFraction: 0.7 },
    flightNoOvershoot: false,
    landStartMs: 860,
    landMs: 130,
    landSquashMs: 60,
    landReboundMs: 70,
    landScaleX: 1.05,
    landScaleY: 0.94,
    landReboundPx: 0,
    landSpring: { response: 0.28, dampingFraction: 0.7 },
  },
};

export interface SplashSchedule {
  figure: SplashFigure;
  deepLink: boolean;
  /** Nominal hold duration before early-ready shortening. */
  nominalHoldMs: number;
  /** Beat 2 duration (0 on deep link or mark). */
  squashMs: number;
  /** Cap's release stretch duration at the start of beat 3 (0 on deep link / sprig / ringo / mark). */
  stretchMs: number;
  /** Time from beat-2/open start until iris starts (= squashMs). */
  irisOffsetMs: number;
  irisMs: number;
  irisEase: string;
  ringExitMs: number;
  wordmarkExitMs: number;
  /** Time from beat-2/open start until flight starts (null when figure === "mark"). */
  flightOffsetMs: number | null;
  flightMs: number;
  /** Time from beat-2/open start until land starts (null when figure === "mark"). */
  landOffsetMs: number | null;
  landMs: number;
  landSquashMs: number;
  landReboundMs: number;
  /** Total duration from the moment the open sequence begins (beat 2, or beat 3 on deep link/mark) until completion. */
  openSequenceMs: number;
  /** Total duration from reveal at the nominal hold (when app is ready in time). */
  nominalTotalMs: number;
}

const scaleMs = (ms: number, factor: number): number => Math.round(ms * factor);

/** Compute the exact beat schedule for a given splash figure and launch mode. */
export function buildSplashSchedule(figure: SplashFigure, options: { deepLink?: boolean } = {}): SplashSchedule {
  const deepLink = Boolean(options.deepLink);
  const speedScale = deepLink ? DEEP_LINK_DURATION_SCALE : 1;

  if (figure === "mark") {
    const nominalHoldMs = deepLink ? DEEP_LINK_HOLD_MS : COLD_START_MARK_HOLD_MS;
    const irisMs = scaleMs(COLD_START_MARK_IRIS_MS, speedScale);
    const ringExitMs = scaleMs(COLD_START_MARK_RING_EXIT_MS, speedScale);
    const wordmarkExitMs = scaleMs(COLD_START_WORDMARK_EXIT_MS, speedScale);
    return {
      figure,
      deepLink,
      nominalHoldMs,
      squashMs: 0,
      stretchMs: 0,
      irisOffsetMs: 0,
      irisMs,
      irisEase: "cubic-bezier(0.65, 0, 0.35, 1)",
      ringExitMs,
      wordmarkExitMs,
      flightOffsetMs: null,
      flightMs: 0,
      landOffsetMs: null,
      landMs: 0,
      landSquashMs: 0,
      landReboundMs: 0,
      openSequenceMs: irisMs,
      nominalTotalMs: nominalHoldMs + irisMs,
    };
  }

  const spec = BUDDY_SPLASH_SPECS[figure];
  const nominalHoldMs = deepLink ? DEEP_LINK_HOLD_MS : spec.holdMs;
  const squashMs = deepLink ? 0 : spec.squashMs;
  const stretchMs = deepLink ? 0 : spec.stretchMs;
  const irisMs = scaleMs(spec.irisMs, speedScale);
  const ringExitMs = scaleMs(spec.ringExitMs, speedScale);
  const wordmarkExitMs = scaleMs(COLD_START_WORDMARK_EXIT_MS, speedScale);
  const irisToFlightGapMs = scaleMs(spec.flightStartMs - spec.irisStartMs, speedScale);
  const flightMs = scaleMs(spec.flightMs, speedScale);
  const landMs = scaleMs(spec.landMs, speedScale);
  const landSquashMs = scaleMs(spec.landSquashMs, speedScale);
  const landReboundMs = Math.max(0, landMs - landSquashMs);
  const irisOffsetMs = squashMs;
  const flightOffsetMs = irisOffsetMs + irisToFlightGapMs;
  const landOffsetMs = flightOffsetMs + flightMs;
  const openSequenceMs = Math.max(irisOffsetMs + irisMs, landOffsetMs + landMs);

  return {
    figure,
    deepLink,
    nominalHoldMs,
    squashMs,
    stretchMs,
    irisOffsetMs,
    irisMs,
    irisEase: spec.irisEase,
    ringExitMs,
    wordmarkExitMs,
    flightOffsetMs,
    flightMs,
    landOffsetMs,
    landMs,
    landSquashMs,
    landReboundMs,
    openSequenceMs,
    nominalTotalMs: nominalHoldMs + openSequenceMs,
  };
}

/**
 * Cold-start hold end time (ms from the first painted swap frame) once `ready` is true at `readyAtMs`:
 * - Reduce Motion: at least 300 ms (`max(readyAtMs, 300)`).
 * - Deep link: 160 ms hold (`max(readyAtMs, 160)`).
 * - Otherwise the storyboard's hold, `max(readyAtMs, nominalHoldMs)`: 220 ms Cap, 360 ms Sprig, 240 ms Ringo,
 *   plus `COLD_START_VISIBLE_LATENCY_MS` (the swap is visible that long after the clock starts).
 *   The storyboards are the source of truth for the beat times, so a ready app no longer shortens the hold
 *   (the earlier "ready before 300 ms: end the hold at 160 ms" rule ran 60 to 200 ms ahead of the storyboards).
 */
export function computeHoldEndMs(params: {
  nominalHoldMs: number;
  readyAtMs: number;
  reduced: boolean;
  deepLink: boolean;
}): number {
  const readyAt = Math.max(0, params.readyAtMs);
  if (params.reduced) {
    return Math.max(readyAt, COLD_START_REDUCED_MIN_HOLD_MS);
  }
  if (params.deepLink) {
    return Math.max(readyAt, DEEP_LINK_HOLD_MS) + COLD_START_VISIBLE_LATENCY_MS;
  }
  return Math.max(readyAt, params.nominalHoldMs) + COLD_START_VISIBLE_LATENCY_MS;
}

/** True when CSS `linear()` timing functions are supported in this engine. */
export function supportsCssLinearEasing(): boolean {
  try {
    return typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("animation-timing-function", "linear(0, 1)");
  } catch {
    return false;
  }
}

/**
 * SwiftUI-style spring (response in seconds, dampingFraction) as a CSS `linear()`
 * easing via `springCss`, falling back to `cubic-bezier(0.22, 1, 0.36, 1)` where
 * `linear()` is unsupported.
 */
export function splashSpringEasing(
  response: number,
  dampingFraction: number,
  options: { noOvershoot?: boolean; supportsLinear?: boolean } = {},
): string {
  const canLinear = options.supportsLinear ?? supportsCssLinearEasing();
  if (!canLinear) return SPRING_FALLBACK_EASING;
  const effectiveDamping = options.noOvershoot ? 0.999 : dampingFraction;
  return springCss(response, effectiveDamping).easing;
}

/**
 * True when `@property` typed `<length>` animation inside `mask-image` is supported.
 * Otherwise `ColdStartSplash` falls back to an SVG `<mask>` `<circle>` animated by WAAPI.
 */
export function supportsCssPropertyIris(): boolean {
  try {
    if (typeof CSS === "undefined" || typeof CSS.registerProperty !== "function" || typeof CSS.supports !== "function") {
      return false;
    }
    const maskOk =
      CSS.supports("mask-image", "radial-gradient(circle at 50% calc(50% - 27px), transparent 0px, #000 1px)") ||
      CSS.supports("-webkit-mask-image", "radial-gradient(circle at 50% calc(50% - 27px), transparent 0px, #000 1px)");
    return maskOk;
  } catch {
    return false;
  }
}

/**
 * Iris end radius in CSS pixels: the distance from the iris centre (the ring centre, 27 pt above the screen
 * centre) to the farthest screen corner, plus 2%. The hole therefore finishes covering the screen exactly when
 * the iris animation ends, so the growth is visible over the whole storyboard duration (a 120% of the
 * diagonal radius finished covering the screen after only 40 to 80% of it).
 */
export function computeIrisEndRadiusPx(viewportW: number, viewportH: number): number {
  const w = Math.max(1, viewportW);
  const h = Math.max(1, viewportH);
  const cx = w / 2;
  const cy = h / 2 - 27;
  const far = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy));
  return Math.ceil(far * 1.02);
}
