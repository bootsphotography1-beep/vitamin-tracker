/**
 * Heart-rate spike detector for counting sets (PM-39). A pure state machine:
 * every decision comes from the timestamps of the pushed samples, so there is
 * no clock, no I/O and nothing to mock but the samples themselves.
 *
 * One spike is one set's excursion: a sustained rise above the rolling rest
 * baseline, a peak inside the peak zone, then a sustained drop back down from
 * the peak. When the recovery drop completes, push() returns one "set" event
 * whose `at` is when the recovery began (the last reading still near the
 * peak), not when it was confirmed. The detector then enters a cooldown that
 * follows the rest timer, and parks in settle until the rate is back near
 * rest, so a high steady reading cannot re-trigger.
 *
 * A new rest (restUntil in the future) cancels any in-progress excursion: it
 * is the set the person just finished. While parked (rest, cooldown, settle)
 * the detector tracks the lowest rate since the last effort. A clear new
 * effort, a sustained climb of peakBpm above that trough, starts a new
 * excursion even if the rate never got back to the first baseline. If a rest
 * was still running, push() returns one "effort" event so the caller can end
 * it. The trough only starts counting cooldownMs after a set or a new rest,
 * because the rate can keep climbing briefly after the work stops.
 *
 * An excursion that never reaches the peak zone, runs past maxSpikeMs, or is
 * interrupted by a data gap longer than maxGapMs is abandoned to settle too,
 * so a stuck, drifting or patchy reading cannot fake a spike or join across
 * missing data.
 *
 * HeartRateDetector.swift is a line-for-line port that runs while the phone is
 * locked. Change both together: tests/fixtures/heart-rate-vectors.json holds
 * the shared curves and expected events.
 *
 * All times are epoch milliseconds. A sample is ignored when its timestamp or
 * bpm is not finite, the bpm falls outside [minBpm, maxBpm], the timestamp is
 * at or before the previous accepted sample (stale or out of order), or it
 * jumps implausibly far from the previous sample (impulse noise).
 */

export interface HeartRateSample {
  /** Epoch milliseconds. Must be finite and strictly increasing across accepted samples. */
  t: number;
  /** Beats per minute. Must be finite and within [minBpm, maxBpm]. */
  bpm: number;
}

export interface HeartRateDetectorOptions {
  /** Resting heart rate from HealthKit. Seeds the rolling rest baseline when valid. */
  restingBpm?: number;
  /** Lowest plausible bpm. Default 30. */
  minBpm?: number;
  /** Highest plausible bpm. Default 220. */
  maxBpm?: number;
  /** Time constant of the exponential smoothing, in ms. Default 4000. */
  smoothingTauMs?: number;
  /** Largest plausible jump between two close samples; bigger is impulse noise. Default 35. */
  maxSampleJumpBpm?: number;
  /**
   * Weight of the rolling rest baseline per 2000 ms, compounded over the actual
   * sample gap so the baseline adapts at the same wall-clock rate at any
   * sampling cadence. Updated only while at rest. Default 0.1.
   */
  baselineAlpha?: number;
  /** Rise above the baseline that starts an excursion, in bpm. Default 12. */
  riseBpm?: number;
  /** How long the rise must hold before the excursion counts, in ms. Default 6000. */
  riseSustainMs?: number;
  /** Rise above the baseline that counts as the peak zone, in bpm. Default 24. */
  peakBpm?: number;
  /** Abort an excursion that never reaches the peak zone after this long, in ms. Default 20000. */
  noPeakAbortMs?: number;
  /** Drop from the peak that starts the recovery, in bpm. Default 10. */
  dropBpm?: number;
  /** How long the drop from the peak must hold to complete the spike, in ms. Default 8000. */
  dropSustainMs?: number;
  /** Shortest excursion that can complete, in ms. Default 10000. */
  minSpikeMs?: number;
  /** Longest excursion before it is abandoned as a stuck reading, in ms. Default 600000. */
  maxSpikeMs?: number;
  /** Gap between samples above which an in-progress excursion is abandoned, in ms. Default 30000. */
  maxGapMs?: number;
  /** Base cooldown after a completed spike, in ms. Default 15000. */
  cooldownMs?: number;
  /** Cap on the cooldown while following restUntil, in ms. Default 300000. */
  maxCooldownMs?: number;
}

export interface HeartRateEvent {
  /** "set": a set finished at `at`. "effort": a new set began at `at`, during the running rest. */
  kind: "set" | "effort";
  at: number;
}

export interface HeartRateDetector {
  /**
   * Feed one sample. Returns a "set" event once per completed spike, on the
   * sample where the sustained recovery drop is confirmed. `restUntil` is the
   * end of the rest timer currently running (epoch ms), if any. A clear new
   * effort during that rest returns one "effort" event; the same restUntil is
   * ignored from then on, so a caller that clears its timer late loses nothing.
   */
  push(sample: HeartRateSample, restUntil?: number): HeartRateEvent | undefined;
  /** Break an effort when the target changes without losing the cooldown. */
  cancelEffort(): void;
}

type Phase = "idle" | "rising" | "peak" | "recovering" | "cooldown" | "settle";

interface State {
  phase: Phase;
  lastT: number;
  lastRaw: number;
  smoothed: number;
  baseline: number;
  seeded: boolean;
  riseStart: number;
  excursionStart: number;
  peak: number;
  reachedPeak: boolean;
  dropStart: number;
  cooldownBase: number;
  cooldownUntil: number;
  /** Last reading still near the peak: when the recovery began. */
  lastHigh: number;
  /** Lowest smoothed rate since the last effort; follows the rate until troughFrom. */
  trough: number;
  troughFrom: number;
  /** When the current climb above the trough began, and its highest rate. 0 is none. */
  climbStart: number;
  climbPeak: number;
  /** The rest end last seen, and the one a new effort already ended. */
  restSeen: number;
  restEnded: number;
}

function finite(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function createHeartRateDetector(options: HeartRateDetectorOptions = {}): HeartRateDetector {
  const minBpm = Math.max(1, finite(options.minBpm, 30));
  const maxBpm = Math.max(minBpm + 1, finite(options.maxBpm, 220));
  const smoothingTauMs = Math.max(1, finite(options.smoothingTauMs, 4_000));
  const maxSampleJumpBpm = Math.max(0, finite(options.maxSampleJumpBpm, 35));
  const baselineAlpha = Math.min(1, Math.max(0, finite(options.baselineAlpha, 0.1)));
  const riseBpm = Math.max(0, finite(options.riseBpm, 12));
  const riseSustainMs = Math.max(0, finite(options.riseSustainMs, 6_000));
  const peakBpm = Math.max(0, finite(options.peakBpm, 24));
  const noPeakAbortMs = Math.max(0, finite(options.noPeakAbortMs, 20_000));
  const dropBpm = Math.max(0, finite(options.dropBpm, 10));
  const dropSustainMs = Math.max(0, finite(options.dropSustainMs, 8_000));
  const minSpikeMs = Math.max(0, finite(options.minSpikeMs, 10_000));
  const maxSpikeMs = Math.max(1, finite(options.maxSpikeMs, 600_000));
  const maxGapMs = Math.max(0, finite(options.maxGapMs, 30_000));
  const cooldownMs = Math.max(0, finite(options.cooldownMs, 15_000));
  const maxCooldownMs = Math.max(cooldownMs, finite(options.maxCooldownMs, 300_000));
  // baselineAlpha is the weight per this reference interval; the applied
  // weight compounds over the actual sample gap so the adaptation speed does
  // not depend on the sampling cadence.
  const baselineRefMs = 2_000;

  const resting = options.restingBpm;
  const seed = typeof resting === "number" && Number.isFinite(resting) && resting >= minBpm && resting <= maxBpm ? resting : undefined;

  const s: State = {
    phase: "idle",
    lastT: -Infinity,
    lastRaw: 0,
    smoothed: seed ?? 0,
    baseline: seed ?? 0,
    seeded: seed !== undefined,
    riseStart: 0,
    excursionStart: 0,
    peak: 0,
    reachedPeak: false,
    dropStart: 0,
    cooldownBase: 0,
    cooldownUntil: 0,
    lastHigh: 0,
    trough: seed ?? 0,
    troughFrom: 0,
    climbStart: 0,
    climbPeak: 0,
    restSeen: 0,
    restEnded: 0,
  };

  // The cooldown follows a running rest timer, capped, and falls back to the
  // base cooldown as soon as the rest is skipped, finished or moved earlier.
  function applyRest(t: number, restUntil: number | undefined): void {
    if (typeof restUntil === "number" && Number.isFinite(restUntil) && restUntil > t) {
      s.cooldownUntil = Math.max(s.cooldownBase, Math.min(restUntil, s.cooldownBase + maxCooldownMs));
    } else {
      s.cooldownUntil = s.cooldownBase;
    }
  }

  // Measure the next effort from here. Before `from` the trough follows the rate.
  function resetTrough(from: number): void {
    s.trough = s.smoothed;
    s.troughFrom = from;
    s.climbStart = 0;
    s.climbPeak = 0;
  }

  // True once a climb of peakBpm above the trough has held for riseSustainMs.
  function climbed(t: number): boolean {
    if (t < s.troughFrom || s.smoothed < s.trough) s.trough = s.smoothed;
    if (s.smoothed < s.trough + peakBpm) {
      s.climbStart = 0;
      s.climbPeak = 0;
      return false;
    }
    if (s.climbStart === 0) s.climbStart = t;
    s.climbPeak = Math.max(s.climbPeak, s.smoothed);
    return t - s.climbStart >= riseSustainMs;
  }

  // Park whatever excursion is in progress until the rate is back near rest,
  // forgetting its peak so nothing downstream can reuse it.
  function abandon(): void {
    s.phase = "settle";
    s.riseStart = 0;
    s.excursionStart = 0;
    s.peak = 0;
    s.reachedPeak = false;
    s.dropStart = 0;
  }

  function push(sample: HeartRateSample, restUntil?: number): HeartRateEvent | undefined {
    const t = sample?.t;
    const bpm = sample?.bpm;
    if (typeof t !== "number" || !Number.isFinite(t)) return undefined;
    if (typeof bpm !== "number" || !Number.isFinite(bpm)) return undefined;
    if (bpm < minBpm || bpm > maxBpm) return undefined;
    if (t <= s.lastT) return undefined;
    const first = s.lastT === -Infinity;
    const dt = t - s.lastT;
    const gap = !first && dt > maxGapMs;
    // After a missed Watch sample the next valid rise can span ten seconds.
    // Keep the impulse limit at normal cadence and allow modest extra movement
    // across a dropout, without admitting a single huge jump.
    const jumpLimit = maxSampleJumpBpm * Math.min(1.5, Math.sqrt(Math.max(1, dt / 6_000)));
    if (!first && !gap && Math.abs(bpm - s.lastRaw) > jumpLimit) return undefined;

    if (first && s.seeded) {
      // An overnight resting rate can be far below a standing pre-set rate.
      // A high first reading alone is never evidence of a rise.
      s.baseline = Math.max(s.baseline, bpm - riseBpm + 1);
    }
    if (!s.seeded || gap) {
      s.seeded = true;
      s.smoothed = bpm;
      s.baseline = bpm;
    } else {
      // dt is Infinity on the first sample, which snaps the smoothing to it.
      const alpha = 1 - Math.exp(-dt / smoothingTauMs);
      s.smoothed += alpha * (bpm - s.smoothed);
    }
    const sm = s.smoothed;
    const base = s.baseline;
    const beta = first ? 0 : 1 - Math.pow(1 - baselineAlpha, dt / baselineRefMs);
    const restRunning = typeof restUntil === "number" && Number.isFinite(restUntil) && restUntil > t;
    const restActive = restRunning && restUntil !== s.restEnded;
    let event: HeartRateEvent | undefined;

    // A data gap breaks an in-progress excursion and says nothing about the
    // trough on the far side.
    if (gap) {
      if (s.phase === "rising" || s.phase === "peak" || s.phase === "recovering") abandon();
      resetTrough(t);
    }
    if (first) resetTrough(t);
    // A new rest means the current effort just ended. Give the rate time to
    // stop climbing before the trough counts.
    if (restActive && restUntil !== s.restSeen) {
      s.restSeen = restUntil!;
      if (s.phase === "rising" || s.phase === "peak" || s.phase === "recovering") abandon();
      if (s.phase !== "cooldown") resetTrough(t + cooldownMs);
    }

    const parked = s.phase === "cooldown" || s.phase === "settle" || (s.phase === "idle" && restActive);
    if (parked && climbed(t)) {
      if (restActive) {
        s.restEnded = restUntil!;
        event = { kind: "effort", at: s.climbStart };
      }
      s.phase = "peak";
      s.baseline = s.trough;
      s.excursionStart = s.climbStart;
      s.peak = s.climbPeak;
      s.reachedPeak = true;
      s.lastHigh = t;
      s.lastT = t;
      s.lastRaw = bpm;
      return event;
    }
    // An elevated idle rate during a rest parks, so it cannot trigger on its
    // own once the rest ends. Its climb still counts from the trough.
    if (restActive && s.phase === "idle" && sm >= base + riseBpm) s.phase = "settle";

    switch (s.phase) {
      case "idle": {
        // Roll the rest baseline only below the rise threshold,
        // so an elevated stretch (walking to the rack, a set during a rest)
        // cannot drag the baseline up and mask later sets.
        if (sm < base + riseBpm) s.baseline += beta * (sm - s.baseline);
        if (sm >= base + riseBpm) {
          s.phase = "rising";
          s.riseStart = t;
          s.peak = sm;
          s.lastHigh = t;
          s.reachedPeak = sm >= base + peakBpm;
        }
        break;
      }
      case "rising": {
        if (sm < base + riseBpm) {
          s.phase = "idle";
          break;
        }
        s.peak = Math.max(s.peak, sm);
        if (bpm >= s.peak - dropBpm / 2) s.lastHigh = t;
        if (sm >= base + peakBpm) s.reachedPeak = true;
        if (t - s.riseStart >= riseSustainMs) {
          s.phase = "peak";
          s.excursionStart = s.riseStart;
        }
        break;
      }
      case "peak": {
        s.peak = Math.max(s.peak, sm);
        if (bpm >= s.peak - dropBpm / 2) s.lastHigh = t;
        if (sm >= base + peakBpm) s.reachedPeak = true;
        if (t - s.excursionStart > maxSpikeMs || (!s.reachedPeak && t - s.excursionStart > noPeakAbortMs)) {
          // Not a set (stuck reading, or baseline drift): park until the
          // smoothed value is back near rest so it cannot instantly re-arm.
          s.phase = "settle";
          resetTrough(t);
          break;
        }
        if (sm <= s.peak - dropBpm) {
          s.phase = "recovering";
          s.dropStart = t;
        }
        break;
      }
      case "recovering": {
        if (t - s.excursionStart > maxSpikeMs || (!s.reachedPeak && t - s.excursionStart > noPeakAbortMs)) {
          s.phase = "settle";
          resetTrough(t);
          break;
        }
        if (sm > s.peak - dropBpm) {
          s.phase = "peak";
          break;
        }
        if (t - s.dropStart >= dropSustainMs) {
          // Only an excursion that reached the peak zone and lasted long
          // enough counts; anything else parks instead of cooling down.
          if (s.reachedPeak && t - s.excursionStart >= minSpikeMs) {
            event = { kind: "set", at: s.lastHigh };
            s.phase = "cooldown";
            s.cooldownBase = t + cooldownMs;
            s.cooldownUntil = s.cooldownBase;
            resetTrough(s.cooldownBase);
          } else {
            s.phase = "settle";
            resetTrough(t);
          }
        }
        break;
      }
      case "cooldown": {
        if (sm <= base + peakBpm) s.baseline += beta * (sm - s.baseline);
        applyRest(t, restUntil);
        // Park until the rate is back near rest: a high steady reading after
        // a long cooldown must not re-trigger a new spike.
        if (t >= s.cooldownUntil) s.phase = "settle";
        break;
      }
      case "settle": {
        if (sm < base + riseBpm) s.phase = "idle";
        break;
      }
    }

    s.lastT = t;
    s.lastRaw = bpm;
    return event;
  }

  function cancelEffort() {
    if (s.phase === "idle" || s.phase === "cooldown") return;
    abandon();
    resetTrough(s.lastT + cooldownMs);
  }

  return { push, cancelEffort };
}
