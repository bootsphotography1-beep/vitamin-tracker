import { MOTION_S_CURVE_RELEASE } from "./motionTokens";

/* What happens when a finger lets go. While it is down a gesture is painted 1:1 and nothing here runs.
 * On release the same three questions are asked everywhere (tab bar scrub, edge back, pushed pages):
 * how fast was it really going, does it commit, and what spring carries it from there. */

/** Finger speed over the last moments of a drag. An average over the whole drag calls a slow drag that
 *  ends in a flick slow, and the last two events alone are noise. */
export class VelocityTracker {
  private samples: { x: number; t: number }[] = [];
  constructor(private windowMs = 100) {}

  reset(x: number, t: number) {
    this.samples = [{ x, t }];
  }

  add(x: number, t: number) {
    this.samples.push({ x, t });
    while (this.samples.length > 2 && t - this.samples[1].t > this.windowMs) this.samples.shift();
  }

  /** px/ms, positive to the right. A finger that stopped before it lifted has none. */
  velocity(now: number): number {
    const last = this.samples[this.samples.length - 1];
    const first = this.samples[0];
    if (!last || last === first || now - last.t > this.windowMs) return 0;
    return (last.x - first.x) / Math.max(1, last.t - first.t);
  }
}

export interface ReleaseTiming {
  durationMs: number;
  easing: string;
}

let linearSupported: boolean | undefined;
function supportsLinear(): boolean {
  if (linearSupported == null) {
    linearSupported = typeof CSS !== "undefined" && typeof CSS.supports === "function" &&
      CSS.supports("transition-timing-function", "linear(0, 0.5, 1)");
  }
  return linearSupported;
}

/** Undamped period, in seconds: lands in about 0.35 s from a standstill. */
const RESPONSE = 0.32;
const STEPS = 24;

/** How much of the way is left after `ms`, for a critically damped spring of rate `omega` (1/ms) that
 *  starts with `speed` (share of the way per ms, positive toward the target). */
export function springRemaining(ms: number, omega: number, speed: number): number {
  return (1 + (omega - speed) * ms) * Math.exp(-omega * ms);
}

/**
 * The critically damped spring that carries on from the finger: its first frame moves at the speed the
 * finger had, so there is no seam at the release, and it never overshoots into a page that is not there.
 * `velocity` is in px/ms, positive toward the target.
 */
export function releaseSpring(
  distancePx: number,
  velocity: number,
  { minMs = 140, maxMs = 420 }: { minMs?: number; maxMs?: number } = {},
): ReleaseTiming {
  const distance = Math.max(1, Math.abs(distancePx));
  // A finger still moving away from the target is only given a little of that: enough to feel its weight.
  const speed = Math.max(-0.004, (Number.isFinite(velocity) ? velocity : 0) / distance);
  // Faster than the spring itself: stiffen it, which keeps the finger's speed and still never overshoots.
  let omega = Math.max((2 * Math.PI) / (RESPONSE * 1000), speed);
  const rest = Math.min(0.02, 0.75 / distance);
  const settleMs = (rate: number) => {
    let ms = 0;
    while (ms < 1200 && Math.abs(springRemaining(ms, rate, speed)) > rest) ms += 4;
    return ms;
  };
  let duration = settleMs(omega);
  for (let i = 0; duration > maxMs && i < 24; i++) {
    omega *= 1.08;
    duration = settleMs(omega);
  }
  duration = Math.round(Math.min(maxMs, Math.max(minMs, duration)));
  if (!supportsLinear()) return { durationMs: duration, easing: MOTION_S_CURVE_RELEASE };
  const points: string[] = [];
  for (let i = 0; i <= STEPS; i++) {
    points.push(String(i === STEPS ? 1 : Number((1 - springRemaining((i / STEPS) * duration, omega, speed)).toFixed(4))));
  }
  return { durationMs: duration, easing: `linear(${points.join(", ")})` };
}

/** Resistance past the last tab or the end of a drag: follows the finger, less and less, up to `limit`. */
export function rubberBand(overPx: number, limit: number): number {
  const over = Math.abs(overPx);
  return Math.sign(overPx) * ((over * limit * 0.55) / (limit + over * 0.55));
}

/** Let `late` run as if it had started together with `first`. By its start time where there is one: a current
 *  time only counts from the next frame, and a page that mounts just then can hold that frame up for long. */
export function runWith(late: Animation, first: Animation | undefined): void {
  if (!first) return;
  if (first.startTime != null) {
    late.startTime = first.startTime;
    return;
  }
  // `first` has not been told when it began. Stand level for now, and fall in with it the moment it knows.
  if (first.currentTime != null) late.currentTime = first.currentTime;
  first.ready?.then(() => {
    if (first.startTime != null && late.playState === "running") late.startTime = first.startTime;
  }, () => {});
}

/** Frames to wait for a glide to say when it began, before going on without knowing. */
const START_FRAMES = 8;

/** Runs `then` once the glide is under way on the compositor and has a start time others can join by.
 *  `frame` is told which animation frame to cancel to call it off (null once `then` runs). */
export function onceGliding(glide: () => Animation | undefined, frame: (id: number | null) => void, then: () => void): void {
  let seen = 0;
  const check = () => {
    seen++;
    const running = glide();
    // Two frames at least: the first starts the glide, the second proves it is running.
    if (seen < 2 || (running?.playState === "running" && running.startTime == null && seen < START_FRAMES)) {
      frame(requestAnimationFrame(check));
      return;
    }
    frame(null);
    then();
  };
  frame(requestAnimationFrame(check));
}

/** How far a running effect has come, on its own easing (0..1, slightly outside for a spring). */
export function easedProgress(animation: Animation | undefined): number {
  const progress = animation?.effect?.getComputedTiming?.().progress;
  if (typeof progress === "number") return progress;
  return animation?.playState === "finished" ? 1 : 0;
}
