import { describe, expect, it } from "vitest";
import {
  createHeartRateDetector,
  type HeartRateDetectorOptions,
  type HeartRateSample,
} from "../src/lib/train/heartRateDetector";
import { mockHeartRate } from "../src/lib/train/heartRateMock";

const T0 = 1_700_000_000_000;

/** Samples on a fixed cadence. */
function series(bpms: number[], everyMs = 2_000, start = T0): HeartRateSample[] {
  return bpms.map((bpm, i) => ({ t: start + i * everyMs, bpm }));
}

/** Push every sample, collecting the timestamps where a spike completed. */
function completedAt(
  samples: HeartRateSample[],
  options: HeartRateDetectorOptions = {},
  restUntil?: number | ((t: number) => number | undefined),
): number[] {
  const detector = createHeartRateDetector(options);
  const done: number[] = [];
  for (const sample of samples) {
    const rest = typeof restUntil === "function" ? restUntil(sample.t) : restUntil;
    if (detector.push(sample, rest)?.kind === "set") done.push(sample.t);
  }
  return done;
}

/** One clean set at the default 2 s cadence: rest, rise, plateau, drop, rest.
 *  Every consecutive jump stays within the default 35 bpm sample-jump limit. */
function oneSet(rest = 70, peak = 130): number[] {
  return [
    ...Array(5).fill(rest),
    rest + 30,
    rest + 50,
    ...Array(5).fill(peak),
    peak - 15,
    peak - 35,
    rest + 10,
    ...Array(7).fill(rest),
  ];
}

/** A back-to-back session of clean sets with rest gaps between them. */
function session(sets: number, gapSamples = 10): HeartRateSample[] {
  const samples: HeartRateSample[] = [];
  let t = T0;
  for (let i = 0; i < sets; i++) {
    if (i > 0) {
      for (let g = 0; g < gapSamples; g++) {
        samples.push({ t, bpm: 70 });
        t += 2_000;
      }
    }
    for (const bpm of oneSet()) {
      samples.push({ t, bpm });
      t += 2_000;
    }
  }
  return samples;
}

/** Fast detector settings on a 1 s cadence, for cooldown timing tests. */
const FAST: HeartRateDetectorOptions = {
  smoothingTauMs: 500,
  riseSustainMs: 2_000,
  dropSustainMs: 2_000,
  minSpikeMs: 0,
};

/** One quick set on a 1 s cadence; completes about 7 s in. */
function fastSet(rest = 70, peak = 130): number[] {
  return [rest, rest, rest + 35, peak, peak, peak - 20, rest + 15, rest, rest];
}

const fast = (start: number) => series(fastSet(), 1_000, start);

describe("false positives during a workout", () => {
  const normal = [70, 70, 95, 105, 125, 125, 125, 125, 125, 110, 95, 80, 78, 74, 73, 74, 74, 73];
  function count(samples: (number | null)[], restUntil?: number) {
    const detector = createHeartRateDetector();
    return samples.filter((bpm, i) => bpm !== null && detector.push({ t: i * 2000, bpm }, restUntil)?.kind === "set").length;
  }

  it("requires the configured peak even if the drop is large enough", () => {
    expect(count([70, 70, 86, 88, 89, 89, 89, 89, 89, 89, 76, 70, 70, 70, 70, 70, 70, 70])).toBe(0);
  });

  it("does not join a pre-disconnect effort to a later drop", () => {
    expect(count([...normal.slice(0, 9), ...Array(20).fill(null), ...normal.slice(9)])).toBe(0);
  });

  it("respects manual rest even before the first detected spike", () => {
    expect(count(normal)).toBe(1);
    expect(count(normal, 120_000)).toBe(0);
    expect(count(normal, 22_000)).toBe(0);
  });
});

describe("smooth noise", () => {
  it("never completes a spike on noise around the resting rate", () => {
    const wiggle = [0, 1, -1, 2, -2, 1, 0, -1, 2, -2];
    const bpms = Array.from({ length: 60 }, (_, i) => 60 + wiggle[i % wiggle.length]);
    expect(completedAt(series(bpms))).toEqual([]);
  });

  it("does not double-count a set with noisy samples", () => {
    const wiggle = [0, 2, -2, 1, -1, 0, 2, -1, -2, 1];
    const bpms = oneSet().map((bpm, i) => bpm + wiggle[i % wiggle.length]);
    expect(completedAt(series(bpms))).toHaveLength(1);
  });
});

describe("sustained rise and drop", () => {
  it("completes exactly one spike for a sustained rise, peak and drop", () => {
    expect(completedAt(series(oneSet()))).toHaveLength(1);
  });

  it("fires on a sample during the recovery drop, not on the peak", () => {
    const samples = series(oneSet());
    const done = completedAt(samples);
    const lastPlateauT = samples[11].t; // last plateau sample
    expect(done).toHaveLength(1);
    expect(done[0]).toBeGreaterThan(lastPlateauT);
    // The drop must hold for the default 8 s drop sustain before completing.
    expect(done[0]).toBeGreaterThanOrEqual(samples[12].t + 8_000);
  });

  it("ignores a brief rise that falls back before the sustain window", () => {
    expect(completedAt(series([70, 70, 105, 105, 70, 70, 70, 70, 70, 70]))).toEqual([]);
  });

  it("does not complete on a brief dip during the plateau", () => {
    const bpms = [70, 70, 105, 130, 130, 95, 130, 130, 110, 85, 70, 70, 70, 70, 70];
    const done = completedAt(series(bpms), FAST);
    expect(done).toHaveLength(1);
    expect(done[0]).toBeGreaterThan(T0 + 6_000);
  });
});

describe("require peak", () => {
  it("parks an excursion that never reaches the peak zone past the abort window", () => {
    // Elevated well above the rise threshold but below the peak zone, held
    // past the 20 s no-peak abort, then dropped back to rest.
    const bpms = [70, 70, 85, ...Array(14).fill(90), 80, 72, ...Array(6).fill(70)];
    expect(completedAt(series(bpms))).toEqual([]);
    expect(completedAt(series(bpms), { peakBpm: 100 })).toEqual([]);
  });

  it("re-arms after a parked excursion so a real set still counts", () => {
    const bpms = [70, 70, 85, ...Array(14).fill(90), 80, 72, ...Array(6).fill(70), ...oneSet()];
    expect(completedAt(series(bpms))).toHaveLength(1);
  });
});

describe("robust gaps", () => {
  it("counts a set with a short dropout inside maxGapMs", () => {
    const samples = series(oneSet()).filter((_, i) => i !== 9); // one missing sample, a 4 s gap
    expect(completedAt(samples)).toHaveLength(1);
  });

  it("abandons an excursion interrupted by a long gap and re-arms", () => {
    // The drop begins, then a 40 s gap: the in-progress excursion is abandoned,
    // so the pre-gap effort cannot complete on the post-gap samples. A fresh
    // set after the gap still counts.
    const head = [70, 70, 70, 70, 70, 100, 120, 130, 130, 130, 130, 110, 90, 80];
    const tail = [75, 70, 70, 70, 70, 70];
    const samples = [
      ...series(head),
      ...series(tail, 2_000, T0 + 66_000),
      ...series(oneSet(), 2_000, T0 + 78_000),
    ];
    const done = completedAt(samples);
    expect(done).toHaveLength(1);
    expect(done[0]).toBeGreaterThanOrEqual(T0 + 78_000);
  });
});

describe("invalid and stale samples", () => {
  it("ignores non-finite and out-of-range samples without breaking the set", () => {
    const mixed: HeartRateSample[] = [];
    series(oneSet()).forEach((s, i) => {
      mixed.push(s);
      if (i === 0) mixed.push({ t: s.t + 1_000, bpm: Number.NaN });
      if (i === 1) mixed.push({ t: s.t + 1_000, bpm: Number.POSITIVE_INFINITY });
      if (i === 2) mixed.push({ t: s.t + 1_000, bpm: 500 });
      if (i === 3) mixed.push({ t: s.t + 1_000, bpm: 10 });
      if (i === 4) mixed.push({ t: Number.NaN, bpm: 70 });
    });
    expect(completedAt(mixed)).toHaveLength(1);
  });

  it("ignores stale and out-of-order timestamps", () => {
    const mixed: HeartRateSample[] = [];
    series(oneSet()).forEach((s, i) => {
      mixed.push(s);
      if (i === 6) {
        mixed.push({ t: s.t, bpm: 200 }); // same timestamp as the previous sample
        mixed.push({ t: s.t - 1_000, bpm: 200 }); // out of order
      }
    });
    expect(completedAt(mixed)).toHaveLength(1);
  });

  it("rejects an implausible jump between close samples", () => {
    const mixed: HeartRateSample[] = [];
    series(oneSet()).forEach((s, i) => {
      mixed.push(s);
      if (i === 2) mixed.push({ t: s.t + 1_000, bpm: s.bpm + 60 }); // impulse noise
    });
    expect(completedAt(mixed)).toHaveLength(1);
  });
});

describe("tunability", () => {
  it("scales the rise and peak thresholds", () => {
    const samples = series(oneSet());
    expect(completedAt(samples)).toHaveLength(1);
    expect(completedAt(samples, { riseBpm: 100 })).toEqual([]);
    expect(completedAt(samples, { riseBpm: 5, peakBpm: 5 })).toHaveLength(1);
  });

  it("scales the sustain windows", () => {
    const samples = series(oneSet());
    expect(completedAt(samples, { riseSustainMs: 60_000 })).toEqual([]);
    expect(completedAt(samples, { dropSustainMs: 60_000 })).toEqual([]);
    expect(completedAt(samples, { riseSustainMs: 0, dropSustainMs: 0, minSpikeMs: 0 })).toHaveLength(1);
  });

  it("scales the smoothing time constant", () => {
    const samples = series(oneSet());
    expect(completedAt(samples, { smoothingTauMs: 1 })).toHaveLength(1);
    expect(completedAt(samples, { smoothingTauMs: 60_000 })).toEqual([]);
  });

  it("scales the sample jump limit", () => {
    const samples = series(oneSet());
    expect(completedAt(samples, { maxSampleJumpBpm: 20 })).toEqual([]);
    expect(completedAt(samples, { maxSampleJumpBpm: 50 })).toHaveLength(1);
  });
});

describe("seeded resting bpm", () => {
  // An early, moderate excursion: above rest + rise, but below the peak zone
  // an unseeded detector would measure from its first sample.
  const moderate = [70, 85, ...Array(7).fill(90), 80, 72, ...Array(6).fill(70)];

  it("keeps a stable elevated signal from retriggering after cooldown", () => {
    const high = [...oneSet(), ...Array(60).fill(100), ...Array(12).fill(90)];
    const repeated = [...high, ...Array(30).fill(90), ...Array(15).fill(70)];
    expect(completedAt(series(repeated), { maxSpikeMs: 45_000 })).toHaveLength(1);
  });

  it("measures an early excursion from the seed instead of the first sample", () => {
    expect(completedAt(series(moderate), { restingBpm: 55 })).toHaveLength(1);
    expect(completedAt(series(moderate))).toEqual([]);
  });

  it("ignores a restingBpm outside the plausible range", () => {
    const unseeded = completedAt(series(moderate));
    for (const restingBpm of [10, 300, Number.NaN]) {
      expect(completedAt(series(moderate), { restingBpm })).toEqual(unseeded);
    }
  });
});

describe("live pre-set baseline", () => {
  it("requires an actual rise even with a low overnight seed", () => {
    const walking = [...Array(15).fill(106), 95, 85, ...Array(10).fill(74)];
    expect(completedAt(series(walking), { restingBpm: 52 })).toEqual([]);
  });

  it("measures the peak relative to the current resting level", () => {
    const effort = [100, 110, ...Array(8).fill(115), 105, 95, ...Array(8).fill(90)];
    expect(completedAt(series([...Array(12).fill(80), ...effort]))).toHaveLength(1);
    expect(completedAt(series([...Array(12).fill(100), ...effort]))).toEqual([]);
  });

  it("does not treat a new higher baseline after signal loss as a set", () => {
    const samples = [
      ...series([70, 70, 70]),
      ...series([...Array(12).fill(112), 90, ...Array(10).fill(70)], 2000, T0 + 60_000),
    ];
    expect(completedAt(samples)).toEqual([]);
  });

  it("cannot rearm on a sustained plateau after an incomplete recovery", () => {
    const high = (next: number) => [...oneSet().slice(0, 12), ...Array(24).fill(110), ...Array(20).fill(next),
      110, 85, ...Array(10).fill(70)];
    expect(completedAt(series(high(130)))).toHaveLength(1);
    // A full peakBpm climb from the plateau is a new effort, not a plateau.
    expect(completedAt(series(high(140)))).toHaveLength(2);
  });
});

describe("recovery time", () => {
  it("backdates the set to the last reading near the peak", () => {
    const samples = series(oneSet());
    const detector = createHeartRateDetector();
    const event = samples.map(s => detector.push(s)).find(Boolean);
    // Plateau is samples 7 to 11 of a 2 s cadence.
    expect(event).toEqual({ kind: "set", at: T0 + 22_000 });
  });
});

describe("cooldown and rest", () => {
  it("does not count a set that falls inside the cooldown", () => {
    const samples = [
      ...fast(T0),
      ...fast(T0 + 9_000),
      ...series(Array(6).fill(70), 1_000, T0 + 18_000),
      ...fast(T0 + 24_000),
    ];
    const done = completedAt(samples, { ...FAST, cooldownMs: 10_000 });
    expect(done).toHaveLength(2);
    expect(done[0]).toBe(T0 + 7_000);
    expect(done[1]).toBeGreaterThanOrEqual(T0 + 24_000);
  });

  it("scales the cooldown length", () => {
    const samples = [...fast(T0), ...series(Array(11).fill(70), 1_000, T0 + 9_000), ...fast(T0 + 20_000)];
    expect(completedAt(samples, { ...FAST, cooldownMs: 10_000 })).toHaveLength(2);
    expect(completedAt(samples, { ...FAST, cooldownMs: 60_000 })).toHaveLength(1);
  });

  // Three quick sets; the rest timer starts only after the first set has
  // completed, as the app starts it on detection.
  const restSession = () => [
    ...fast(T0),
    ...series(Array(10).fill(70), 1_000, T0 + 9_000),
    ...fast(T0 + 20_000),
    ...series(Array(14).fill(70), 1_000, T0 + 29_000),
    ...fast(T0 + 44_000),
  ];

  it("lets a clear new effort end the rest early", () => {
    const options = { ...FAST, cooldownMs: 10_000 };
    const restAfterFirst = (t: number) => (t > T0 + 8_000 ? T0 + 40_000 : undefined);
    expect(completedAt(restSession(), options, restAfterFirst)).toEqual(completedAt(restSession(), options));
    const detector = createHeartRateDetector(options);
    const events = restSession().flatMap(sample => detector.push(sample, restAfterFirst(sample.t)) ?? []);
    expect(events.map(e => e.kind)).toEqual(["set", "effort", "set", "set"]);
  });

  it("falls back to the base cooldown when the rest is skipped", () => {
    const skipped = (t: number) => (t > T0 + 8_000 && t <= T0 + 10_000 ? T0 + 40_000 : undefined);
    const done = completedAt(restSession(), { ...FAST, cooldownMs: 10_000 }, skipped);
    expect(done).toHaveLength(3);
  });

  it("ignores movement during a rest that is not a clear effort", () => {
    const stroll = [...Array(8).fill(70), 80, 88, ...Array(12).fill(90), 80, ...Array(10).fill(70)];
    const samples = [...fast(T0), ...series(stroll, 1_000, T0 + 9_000)];
    const rest = (t: number) => (t > T0 + 8_000 ? T0 + 90_000 : undefined);
    expect(completedAt(samples, { ...FAST, cooldownMs: 5_000 }, rest)).toHaveLength(1);
  });

  it("detects the next set after the rest has finished", () => {
    const samples = [
      ...fast(T0),
      ...series(Array(21).fill(70), 1_000, T0 + 9_000),
      ...fast(T0 + 30_000),
      ...series(Array(23).fill(70), 1_000, T0 + 39_000),
      ...fast(T0 + 62_000),
    ];
    const rest = (t: number) => (t > T0 + 8_000 && t <= T0 + 60_000 ? T0 + 60_000 : undefined);
    const done = completedAt(samples, { ...FAST, cooldownMs: 10_000 }, rest);
    expect(done).toHaveLength(3);
    expect(done[0]).toBe(T0 + 7_000);
    expect(done[2]).toBeGreaterThanOrEqual(T0 + 62_000);
  });

  it("cancels an in-progress excursion when a rest starts", () => {
    const samples = [
      ...series([70, 70, 105, 130, 130, 130, 110, 85], 1_000, T0),
      ...series(Array(13).fill(70), 1_000, T0 + 8_000),
      ...fast(T0 + 22_000),
    ];
    const rest = (t: number) => (t >= T0 + 4_000 && t <= T0 + 20_000 ? T0 + 20_000 : undefined);
    const done = completedAt(samples, FAST, rest);
    expect(done).toHaveLength(1);
    expect(done[0]).toBeGreaterThanOrEqual(T0 + 22_000);
  });
});

describe("multiple sets", () => {
  it("counts each set in a session with adequate rest", () => {
    const done = completedAt(session(3));
    expect(done).toHaveLength(3);
  });

  it("counts each set exactly once across a longer session", () => {
    expect(completedAt(session(5))).toHaveLength(5);
  });
});

describe("deterministic waveform", () => {
  it("repeats exactly for the same options and seed", () => {
    expect(mockHeartRate({ seed: 42, sets: 2 })).toEqual(mockHeartRate({ seed: 42, sets: 2 }));
    expect(mockHeartRate()).toEqual(mockHeartRate());
    expect(mockHeartRate({ seed: 42, sets: 2 })).not.toEqual(mockHeartRate({ seed: 43, sets: 2 }));
  });

  it.each([1_000, 2_000, 5_000])("handles a %i ms cadence", sampleEveryMs => {
    const samples = mockHeartRate({ sampleEveryMs, seed: 1, sets: 3 });
    expect(completedAt(samples)).toHaveLength(3);
  });

  it("counts every set in a clean waveform", () => {
    const samples = mockHeartRate({ sets: 3, noiseBpm: 0, dropoutRate: 0, outlierRate: 0, jitterMs: 0 });
    expect(completedAt(samples)).toHaveLength(3);
  });

  it("counts every set through noise, dropouts and outliers", () => {
    expect(completedAt(mockHeartRate({ sets: 3, seed: 7 }))).toHaveLength(3);
    expect(completedAt(mockHeartRate({ sets: 5, seed: 3 }))).toHaveLength(5);
  });
});
