
/**
 * Launch splash choreography and cold-start timing rules.
 *
 * Source of truth:
 * - `qa/splash-v1/motion-handoff.md`
 * - `/Users/fin/Desktop/mike-designs/splash/spec.md` (sections 3, 5, 6, 7, 12 and 13)
 *
 * All beat timestamps count from t = 0 (`mike:launch-reveal` on iOS, or first
 * paint on standalone web). Only transform, opacity and the iris mask radius
 * animate. SplashMark follows its CSS keyframes for native impacts.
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
 * The hole animations' start time is this far after the animation frame that starts them: that frame reaches the screen about
 * two refreshes later (measured on the simulator: the first presented frame of an animation started on the callback is
 * already 40 ms in), and the hole must be at 0 in the first frame it is shown.
 */
export const COLD_START_IRIS_PRESENT_LATENCY_MS = 40;
/** The pinned iris is started this much before its beat (one animation frame to start the hole, one more for the phase label). */
export const COLD_START_IRIS_PREP_MS = 32;
/**
 * Idle gate before the iris starts. The iris must not start while Today is still loading: the main thread has to have had
 * `COLD_START_QUIET_FRAMES` consecutive frames of at most `COLD_START_QUIET_FRAME_MS`. The check runs from
 * `COLD_START_QUIET_LEAD_MS` before the hold ends, so an app that is quiet by then opens on the exact hold end with no delay;
 * a busy one waits, at most `COLD_START_QUIET_MAX_EXTRA_MS` past the hold end.
 */
export const COLD_START_QUIET_FRAME_MS = 26;
export const COLD_START_QUIET_FRAMES = 4;
export const COLD_START_QUIET_LEAD_MS = 110;
export const COLD_START_QUIET_MAX_EXTRA_MS = 400;
/** Shortest hold when the app is already ready before 300 ms from reveal. */
export const COLD_START_EARLY_HOLD_MS = 160;
/** App ready strictly before this mark shortens the hold to max(ready, 160 ms). */
export const COLD_START_EARLY_READY_THRESHOLD_MS = 300;
/** Hard cap from reveal when Today is still not ready (the splash idles on its hold until then); then plain crossfade. */
export const COLD_START_HARD_CAP_MS = 2500;
/** Tap anywhere after reveal jumps to a 160 ms opacity crossfade to Today. */
export const COLD_START_SKIP_FADE_MS = 160;
/** Reduce Motion static hold minimum before its 200 ms crossfade. */
export const COLD_START_REDUCED_MIN_HOLD_MS = 300;
/** Reduce Motion (and hard-cap) plain opacity crossfade duration. */
export const COLD_START_REDUCED_FADE_MS = 200;
/** Returning launch: the mark holds, then the iris opens Today on the app's S-curve. */
export const COLD_START_MARK_HOLD_MS = 360;
export const COLD_START_MARK_IRIS_MS = 460;
export const COLD_START_IRIS_EASE = "cubic-bezier(0.65, 0, 0.35, 1)";
/** Deep-link / notification cold start: 160 ms hold, 0.75x durations. */
export const DEEP_LINK_HOLD_MS = 160;
export const DEEP_LINK_DURATION_SCALE = 0.75;

export interface SplashSchedule {
  deepLink: boolean;
  /** How long the mark holds before the iris (when the app is ready in time). */
  nominalHoldMs: number;
  irisMs: number;
  irisEase: string;
  /** From reveal to Today, at the nominal hold. */
  nominalTotalMs: number;
}

/** The beat schedule for a launch: a normal cold start, or a quicker one from a link or notification. */
export function buildSplashSchedule(options: { deepLink?: boolean } = {}): SplashSchedule {
  const deepLink = Boolean(options.deepLink);
  const nominalHoldMs = deepLink ? DEEP_LINK_HOLD_MS : COLD_START_MARK_HOLD_MS;
  const irisMs = Math.round(COLD_START_MARK_IRIS_MS * (deepLink ? DEEP_LINK_DURATION_SCALE : 1));
  return { deepLink, nominalHoldMs, irisMs, irisEase: COLD_START_IRIS_EASE, nominalTotalMs: nominalHoldMs + irisMs };
}

/**
 * Cold-start hold end time (ms from the first painted swap frame) once `ready` is true at `readyAtMs`:
 * - Reduce Motion: at least 300 ms (`max(readyAtMs, 300)`).
 * - Deep link: 160 ms hold (`max(readyAtMs, 160)`).
 * - Otherwise `max(readyAtMs, nominalHoldMs)`, plus `COLD_START_VISIBLE_LATENCY_MS` (the swap is visible that long
 *   after the clock starts).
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
