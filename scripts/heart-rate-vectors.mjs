/**
 * Deterministic heart-rate detector vectors shared by the TypeScript detector
 * and its Swift port (native/ios/App/App/HeartRateDetector.swift). Running this
 * script rewrites tests/fixtures/heart-rate-vectors.json. The expected events
 * are computed with the real detector (src/lib/train/heartRateDetector.ts),
 * never with a second implementation.
 *
 * Case shape: {name, options, restSeconds, rests?, samples, events}.
 * - options: detector options object; missing keys keep the detector defaults.
 * - restSeconds: 0 = no closed loop. When set, the harness runs one: after a
 *   "set" event restUntil = at + restSeconds*1000, after an "effort" event
 *   restUntil is undefined again.
 * - rests: manual rests [fromT, untilT, restUntil]; a sample at t inside
 *   [fromT, untilT) is pushed with that restUntil (overrides the closed loop).
 * - samples: [t, bpm] pairs, integer ms and integer bpm.
 * - events: [{kind, at, on}], where `on` is the sample time that returned the
 *   event.
 *
 * Curves move the rate toward a target with a 20 s time constant: per 1 s
 * sample hr += (target - hr) / 20 (at other cadences hr += (target - hr) *
 * (1 - 0.95^dtSeconds)), and emit Math.round(hr).
 */
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { createHeartRateDetector } from "../src/lib/train/heartRateDetector.ts";
import { mockHeartRate } from "../src/lib/train/heartRateMock.ts";

const T0 = 1_700_000_000_000;

/** Replays one case through the real detector with the shared harness loop. */
export function runCase(testCase) {
  const detector = createHeartRateDetector(testCase.options ?? {});
  const restSeconds = testCase.restSeconds ?? 0;
  const rests = testCase.rests ?? [];
  let loopRestUntil;
  const events = [];
  for (const [t, bpm] of testCase.samples) {
    let restUntil = loopRestUntil;
    for (const [fromT, untilT, manualRestUntil] of rests) {
      if (t >= fromT && t < untilT) restUntil = manualRestUntil;
    }
    const event = detector.push({ t, bpm }, restUntil);
    if (event) {
      events.push({ kind: event.kind, at: event.at, on: t });
      if (restSeconds > 0) {
        loopRestUntil = event.kind === "set" ? event.at + restSeconds * 1000 : undefined;
      }
    }
  }
  return events;
}

/** Sample builder: integer ms timestamps, integer bpm, 20 s approach constant. */
function curve(cadenceMs = 1_000) {
  const samples = [];
  let hr = 80;
  let t = T0;
  const approach = (target) => {
    hr += cadenceMs === 1_000 ? (target - hr) / 20 : (target - hr) * (1 - Math.pow(0.95, cadenceMs / 1_000));
  };
  return {
    samples,
    get t() {
      return t;
    },
    get hr() {
      return hr;
    },
    set hr(value) {
      hr = value;
    },
    /** Emit `seconds` worth of samples without moving the rate. */
    rest(seconds) {
      for (let i = 0; i < (seconds * 1_000) / cadenceMs; i++) this.emit();
    },
    emit(extraBpm = 0) {
      samples.push([t, Math.round(hr) + extraBpm]);
      t += cadenceMs;
    },
    /** Move the rate toward `target` for `seconds`, emitting each sample. */
    move(target, seconds, extraBpm = 0) {
      for (let i = 0; i < (seconds * 1_000) / cadenceMs; i++) {
        approach(target);
        this.emit(extraBpm);
      }
    },
    /** Advance the clock without emitting (a data gap). */
    skip(ms) {
      t += ms;
    },
  };
}

/**
 * Four sets of 40 s toward `peakBpm`, each followed by `curveRestSeconds` of
 * recovery toward `recoveryBpm`, starting from 80 bpm. Returns the samples and
 * the true end of each set (the first recovery sample's time).
 */
function fourSetCurve({ curveRestSeconds, recoveryBpm = 80, peakBpm = 140 }) {
  const c = curve(1_000);
  c.rest(10); // lead-in at 80 so the baseline seeds at the resting rate
  const trueSetEnds = [];
  for (let set = 0; set < 4; set++) {
    c.move(peakBpm, 40);
    trueSetEnds.push(c.t);
    c.move(recoveryBpm, curveRestSeconds);
  }
  c.move(recoveryBpm, 30); // tail so the last set can complete
  return { samples: c.samples, trueSetEnds };
}

const exact90 = fourSetCurve({ curveRestSeconds: 90 });
const exact180 = fourSetCurve({ curveRestSeconds: 180 });

/** True set-end times for the exact-rest cases, for the explicit test assertions. */
export const exactRestTrueEnds = {
  "exact-rest-90s": exact90.trueSetEnds,
  "exact-rest-180s": exact180.trueSetEnds,
};

/** One set at a 2 s cadence. */
function cadence2sSamples() {
  const c = curve(2_000);
  c.rest(5);
  c.move(140, 40);
  c.move(80, 100);
  c.move(80, 20);
  return c.samples;
}

/** A rise interrupted by a 60 s data gap, then a fresh clean set. */
function gapSamples() {
  const c = curve(1_000);
  c.rest(10);
  c.move(140, 20);
  c.skip(60_000);
  c.hr = 140 - (140 - c.hr) * Math.pow(0.95, 60); // where the rate got to during the gap
  c.move(140, 10);
  c.move(80, 60);
  c.move(140, 40);
  c.move(80, 90);
  c.move(80, 30);
  return c.samples;
}

/** A manual rest starting right at the end of a set while the rate still climbs. */
function manualRestSamples() {
  const c = curve(1_000);
  c.rest(10);
  c.move(140, 40);
  const setEnd = c.t;
  c.move(140, 10); // the rate keeps climbing after the set ends
  c.move(80, 80);
  c.move(140, 40); // set 2, right as the rest ends
  c.move(80, 90);
  c.move(80, 30);
  // The rest covers [setEnd, setEnd + 90 s) and ends at setEnd + 90 s.
  return { samples: c.samples, rests: [[setEnd, setEnd + 90_000, setEnd + 90_000]] };
}

/** A 20 s walk at +15 bpm during the closed-loop rest after set 1. */
function walkSamples() {
  const c = curve(1_000);
  c.rest(10);
  c.move(140, 40);
  for (let i = 0; i < 90; i++) {
    c.move(80, 1, i >= 20 && i < 40 ? 15 : 0);
  }
  c.move(140, 40);
  c.move(80, 90);
  c.move(80, 30);
  return c.samples;
}

/** 30 minutes of steady cardio at 130 bpm on a 10 s cadence. */
function cardioSamples() {
  const c = curve(10_000);
  c.rest(6);
  c.move(130, 120);
  c.move(130, 1_800);
  c.move(80, 120);
  c.move(80, 60);
  return c.samples;
}

/** One clean set with out-of-range, duplicate and out-of-order samples mixed in. */
function invalidSamples() {
  const c = curve(1_000);
  c.rest(10);
  c.move(140, 40);
  c.move(80, 90);
  c.move(80, 30);
  const samples = [];
  c.samples.forEach(([t, bpm], i) => {
    samples.push([t, bpm]);
    if (i === 5) samples.push([t, 200]); // duplicate timestamp
    if (i === 6) samples.push([t - 500, 200]); // out of order
    if (i === 7) samples.push([t + 500, 500]); // out of range high
    if (i === 8) samples.push([t + 500, 10]); // out of range low
  });
  return samples;
}

/** The moderate excursion from the unit tests: a set only when seeded at 55. */
function seedSamples() {
  const bpms = [70, 85, 90, 90, 90, 90, 90, 90, 90, 80, 72, 70, 70, 70, 70, 70, 70];
  return bpms.map((bpm, i) => [T0 + i * 2_000, bpm]);
}

/** One clean set with a single implausible +60 bpm jump mid-set. */
function jumpSamples() {
  const c = curve(1_000);
  c.rest(10);
  c.move(140, 40);
  c.move(80, 90);
  c.move(80, 30);
  const samples = [];
  c.samples.forEach(([t, bpm], i) => {
    samples.push([t, bpm]);
    if (i === 25) samples.push([t + 500, bpm + 60]);
  });
  return samples;
}

export function generateVectors() {
  const cases = [];
  const add = (name, partial) => {
    const testCase = { name, options: partial.options ?? {}, restSeconds: partial.restSeconds ?? 0 };
    if (partial.rests) testCase.rests = partial.rests;
    testCase.samples = partial.samples;
    testCase.events = runCase(testCase);
    cases.push(testCase);
  };

  add("exact-rest-90s", { restSeconds: 90, samples: exact90.samples });
  add("exact-rest-180s", { restSeconds: 180, samples: exact180.samples });
  // The same, but the next set starts 30 s before the rest ends.
  add("exact-rest-90s-early-next-set", { restSeconds: 90, samples: fourSetCurve({ curveRestSeconds: 60 }).samples });
  add("exact-rest-180s-early-next-set", { restSeconds: 180, samples: fourSetCurve({ curveRestSeconds: 150 }).samples });
  // Recovery only down to 105 bpm, peak 145, rest exactly 90/180 s.
  add("short-recovery-90s", { restSeconds: 90, samples: fourSetCurve({ curveRestSeconds: 90, recoveryBpm: 105, peakBpm: 145 }).samples });
  add("short-recovery-180s", { restSeconds: 180, samples: fourSetCurve({ curveRestSeconds: 180, recoveryBpm: 105, peakBpm: 145 }).samples });
  add("cadence-2s-set", { restSeconds: 90, samples: cadence2sSamples() });
  for (const seed of [1, 2, 3]) {
    add(`mock-wave-seed-${seed}`, { samples: mockHeartRate({ sets: 3, seed }).map((s) => [s.t, s.bpm]) });
  }
  add("mid-set-gap-60s", { samples: gapSamples() });
  const manual = manualRestSamples();
  add("manual-rest-at-set-end", { rests: manual.rests, samples: manual.samples });
  add("walk-during-rest", { restSeconds: 90, samples: walkSamples() });
  add("steady-cardio-30min", { options: { cooldownMs: 15_000, maxSpikeMs: 600_000 }, samples: cardioSamples() });
  add("invalid-samples", { samples: invalidSamples() });
  add("resting-seed", { options: { restingBpm: 55 }, samples: seedSamples() });
  add("implausible-jump", { samples: jumpSamples() });
  return { cases };
}

/** One case per line, matching the committed fixture's layout. */
function serialize(vectors) {
  const lines = ['{"cases":['];
  vectors.cases.forEach((testCase, i) => {
    lines.push(JSON.stringify(testCase) + (i < vectors.cases.length - 1 ? "," : ""));
  });
  lines.push("]}");
  return lines.join("\n") + "\n";
}

const invokedDirectly = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (invokedDirectly) {
  const vectors = generateVectors();
  const out = new URL("../tests/fixtures/heart-rate-vectors.json", import.meta.url);
  writeFileSync(out, serialize(vectors));
  console.log(`wrote ${vectors.cases.length} cases to ${out.pathname}`);
}
