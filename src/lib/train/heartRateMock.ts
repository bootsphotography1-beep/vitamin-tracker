/**
 * Deterministic heart-rate waveform for development and tests (PM-39). The
 * app gates the dynamic import of this module behind import.meta.env.DEV, so
 * it stays out of release bundles; the module itself is pure: same options in,
 * same samples out.
 *
 * The waveform repeats one cycle per set: a quick rise to a peak with a short
 * plateau during the set, then an exponential decay back toward rest through
 * the rest. Samples arrive on a jittered cadence with seeded noise, dropouts
 * (missing samples) and the occasional implausible jump, so the detector can
 * be exercised against realistic mess. All times are epoch milliseconds.
 */
import type { HeartRateSample } from "./heartRateDetector";

export interface MockHeartRateOptions {
  /** Epoch ms of the first sample. Default 1700000000000. */
  start?: number;
  /** Number of set/rest cycles. Default 3. */
  sets?: number;
  /** Resting bpm the waveform starts and settles at. Default 62. */
  restingBpm?: number;
  /** Peak bpm reached during a set. Default 128. */
  peakBpm?: number;
  /** Cadence between samples, in ms. Default 2000. */
  sampleEveryMs?: number;
  /** Extra random timestamp jitter, in ms. Default 300. */
  jitterMs?: number;
  /** Length of the set phase of a cycle, in ms. Default 45000. */
  setDurationMs?: number;
  /** Length of the rest phase of a cycle, in ms. Default 90000. */
  restDurationMs?: number;
  /** Amplitude of the per-sample noise, in bpm. Default 1.5. */
  noiseBpm?: number;
  /** Probability a sample is dropped entirely. Default 0.05. */
  dropoutRate?: number;
  /** Probability a sample is an implausible jump instead. Default 0.01. */
  outlierRate?: number;
  /** Seed for the deterministic noise, dropouts and outliers. Default 1. */
  seed?: number;
}

/** Small seeded PRNG so every run of the same options gives the same waveform. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function mockHeartRate(options: MockHeartRateOptions = {}): HeartRateSample[] {
  const start = finite(options.start, 1_700_000_000_000);
  const sets = Math.max(0, Math.floor(finite(options.sets, 3)));
  const restingBpm = finite(options.restingBpm, 62);
  const peakBpm = finite(options.peakBpm, 128);
  const sampleEveryMs = Math.max(1, finite(options.sampleEveryMs, 2_000));
  const jitterMs = Math.max(0, finite(options.jitterMs, 300));
  const setDurationMs = Math.max(1, finite(options.setDurationMs, 45_000));
  const restDurationMs = Math.max(1, finite(options.restDurationMs, 90_000));
  const noiseBpm = Math.max(0, finite(options.noiseBpm, 1.5));
  const dropoutRate = clamp01(finite(options.dropoutRate, 0.05));
  const outlierRate = clamp01(finite(options.outlierRate, 0.01));
  const rng = mulberry32(Math.floor(finite(options.seed, 1)));

  const cycleMs = setDurationMs + restDurationMs;
  const samples: HeartRateSample[] = [];
  let lastBpm = restingBpm;
  let t = start;
  while (t < start + sets * cycleMs) {
    if (rng() >= dropoutRate) {
      const phase = (t - start) % cycleMs;
      let bpm: number;
      if (phase < setDurationMs) {
        // Fast rise at the start of the set, plateau with a slight sag at the end.
        const p = phase / setDurationMs;
        bpm = restingBpm + (peakBpm - restingBpm) * (1 - Math.exp(-p * 5)) * (1 - 0.08 * p);
      } else {
        // Exponential recovery through the rest.
        const q = (phase - setDurationMs) / restDurationMs;
        const atSetEnd = restingBpm + (peakBpm - restingBpm) * (1 - Math.exp(-5)) * 0.92;
        bpm = restingBpm + (atSetEnd - restingBpm) * Math.exp(-q * 3);
      }
      bpm += (rng() * 2 - 1) * noiseBpm;
      if (rng() < outlierRate) bpm = lastBpm + 60 + rng() * 40;
      bpm = Math.round(bpm);
      samples.push({ t, bpm });
      lastBpm = bpm;
    }
    t += sampleEveryMs + Math.floor(rng() * (jitterMs + 1));
  }
  return samples;
}

function finite(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}
