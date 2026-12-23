/** Turns accelerometer / gyroscope samples into set and rep events. Pure and
 * streaming, so the same steps can be ported to the watch and checked against
 * the same fixtures. The numbers are first guesses from synthetic data: tune
 * them on real recordings before trusting a count. */
import type { MotionSample, MotionSourceId, SetMotionEvent } from "./motionTypes";

export interface SegmenterOptions {
  source: MotionSourceId;
  /** Low-pass cutoff, Hz. */
  cutoffHz?: number;
  /** Fastest rep accepted; anything quicker is walking or shaking. */
  minRepMs?: number;
  /** A set needs this many reps; fewer is a bump or a re-rack. */
  minReps?: number;
  /** Stillness that ends a set. */
  restMs?: number;
}

// Smallest swing that can be a rep: acceleration (g), then rotation (rad/s).
const FLOORS = [0.06, 0.5, 0.5, 0.5];
const BASELINE_HZ = 0.1;
const ENVELOPE_MS = 5_000;
const THRESHOLD = 0.4;
/** Movement that never completes a rep for this long is not the set any more. */
const NO_REP_MS = 10_000;
const GAP_MS = 1_000;

const alpha = (hz: number, dt: number) => dt / (dt + 1_000 / (2 * Math.PI * hz));

export function createRepSegmenter(options: SegmenterOptions) {
  const { source, cutoffHz = 1.5, minRepMs = 900, minReps = 3, restMs = 3_500 } = options;
  let last: number | undefined;
  let low: number[] = [];
  let base: number[] = [];
  let envelope: number[] = [];
  /** The channel the current set is counted on. */
  let channel: number | undefined;
  let armed = true;
  let reps: number[] = [];
  let peaks: number[] = [];
  let peak = 0;
  let lastActive = 0;
  let tooFast = 0;
  let rejectedSinceRep = false;
  /** Reps counted before fast movement began. */
  let clean = 0;
  let confirmed = false;

  const confidence = (count: number) => {
    const times = reps.slice(0, count);
    const spread = (values: number[]) => {
      if (values.length < 2) return 0;
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      return Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / values.length) / mean;
    };
    const uneven = spread(times.slice(1).map((t, i) => t - times[i])) + spread(peaks.slice(0, count)) / 2;
    const score = (1 - uneven) * Math.min(1, 0.4 + count / 10) * (1 - tooFast / (count + tooFast || 1));
    return Math.round(Math.max(0, Math.min(1, score)) * 100) / 100;
  };
  const event = (kind: SetMotionEvent["kind"], at: number, count: number): SetMotionEvent =>
    ({ kind, at, reps: count, confidence: confidence(count), source });

  /** Closes the candidate or confirmed set, keeping `count` reps. */
  const close = (out: SetMotionEvent[], count = reps.length) => {
    if (confirmed) out.push(event("set-end", reps[count - 1], count));
    channel = undefined;
    armed = true;
    reps = [];
    peaks = [];
    peak = tooFast = clean = 0;
    rejectedSinceRep = confirmed = false;
  };

  function step(sample: MotionSample, out: SetMotionEvent[]) {
    const { t } = sample;
    const raw = [Math.hypot(sample.ax, sample.ay, sample.az), sample.gx ?? 0, sample.gy ?? 0, sample.gz ?? 0];
    if (!Number.isFinite(t) || !raw.every(Number.isFinite)) return;
    if (last !== undefined && t <= last) return;
    if (last === undefined || t - last > GAP_MS) {
      close(out);
      last = t;
      low = [...raw];
      base = [...raw];
      envelope = raw.map(() => 0);
      return;
    }
    const dt = t - last;
    last = t;
    const signal = raw.map((value, i) => {
      low[i] += alpha(cutoffHz, dt) * (value - low[i]);
      base[i] += alpha(BASELINE_HZ, dt) * (low[i] - base[i]);
      const x = low[i] - base[i];
      envelope[i] = Math.max(Math.abs(x), envelope[i] * Math.exp(-dt / ENVELOPE_MS));
      return x;
    });
    const threshold = (i: number) => Math.max(FLOORS[i], THRESHOLD * envelope[i]);

    if (channel === undefined) {
      // Count on whichever channel stands furthest above its own floor.
      let best = 0;
      signal.forEach((x, i) => { if (Math.abs(x) / threshold(i) > Math.abs(signal[best]) / threshold(best)) best = i; });
      if (Math.abs(signal[best]) < threshold(best)) return;
      channel = best;
      lastActive = t;
    }
    const x = signal[channel];
    const limit = threshold(channel);
    if (Math.abs(x) > FLOORS[channel] * 0.6) lastActive = t;
    peak = Math.max(peak, x);

    if (x < -limit) armed = true;
    else if (armed && x > limit) {
      armed = false;
      const previous = reps[reps.length - 1];
      if (previous !== undefined && t - previous < minRepMs) {
        if (!rejectedSinceRep) clean = reps.length;
        rejectedSinceRep = true;
        // Repeated quick beats: walking, not lifting.
        if (++tooFast >= 2) close(out, clean);
        return;
      }
      if (!rejectedSinceRep) tooFast = 0;
      rejectedSinceRep = false;
      reps.push(t);
      peaks.push(peak);
      peak = 0;
      if (confirmed) out.push(event("rep", t, reps.length));
      else if (reps.length >= minReps) {
        confirmed = true;
        out.push(event("set-start", reps[0], reps.length), event("rep", t, reps.length));
      }
    }

    const lastRep = reps[reps.length - 1] ?? lastActive;
    if (t - lastActive >= restMs || t - lastRep >= NO_REP_MS) close(out);
  }

  return {
    push(samples: readonly MotionSample[]): SetMotionEvent[] {
      const out: SetMotionEvent[] = [];
      for (const sample of samples) step(sample, out);
      return out;
    },
    /** Call when sampling stops, so an open set is not lost. */
    flush(): SetMotionEvent[] {
      const out: SetMotionEvent[] = [];
      close(out);
      last = undefined;
      return out;
    },
  };
}
