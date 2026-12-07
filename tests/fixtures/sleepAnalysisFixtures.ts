/* Reusable sleep-analysis fixtures (D2). Times are built with the local
 * Date constructor so wall-clock expectations ("3:10 AM") hold in any
 * timezone. The night ends on FIXTURE_DATE (2026-12-05) at 8:37 AM.
 *
 *   FIXTURE_FULL           staged night + heart rate (the known 3:10 AM datum)
 *   FIXTURE_NO_HR          same night, heart rate empty
 *   FIXTURE_NO_SLEEP       connected, nothing recorded
 *   FIXTURE_NOT_CONNECTED  Apple Health not connected
 *
 * Hand-checked expectations for FIXTURE_FULL (also asserted in tests):
 *   bed 11:42 PM, wake 8:37 AM            in bed 8h 55m (535 min)
 *   awake 32.5 min, rem 140, core 252.5, deep 110    asleep 502.5 min
 *   REM blocks 4 (05:00-05:40 is stored as two touching segments)
 *   awakenings 4 (a 30 s blip at 05:50 is not one)
 *   heart rate: 22 samples, one gap 04:22 -> 05:30, so 2 runs
 *   avg bpm  deep 53.4, core 58.875, rem 64.4, awake 70, asleep 1060/18
 *   lowest 52 bpm at 3:10 AM (Deep) */

import type { SleepHeartRateInput, SleepNightData, SleepSegmentInput, SleepSegmentStage } from "../../src/lib/sleepAnalysis";

export const FIXTURE_DATE = "2026-12-05";

type Stage = SleepSegmentStage;

/** Local time on night day `dayOffset` (0 = the wake-up day, -1 = the evening before). */
function at(dayOffset: number, h: number, m: number, s = 0): number {
  return new Date(2026, 11, 5 + dayOffset, h, m, s, 0).getTime();
}

function night(shift: number): SleepSegmentInput[] {
  const seg = (stage: Stage, from: [number, number, number, number?], to: [number, number, number, number?]): SleepSegmentInput => ({
    stage,
    startMs: at(shift + from[0], from[1], from[2], from[3] ?? 0),
    endMs: at(shift + to[0], to[1], to[2], to[3] ?? 0),
  });
  return [
    seg("awake", [-1, 23, 42], [-1, 23, 46]),
    seg("awake", [-1, 23, 46], [-1, 23, 50]),
    seg("core", [-1, 23, 50], [0, 0, 30]),
    seg("deep", [0, 0, 30], [0, 1, 20]),
    seg("core", [0, 1, 20], [0, 1, 50]),
    seg("rem", [0, 1, 50], [0, 2, 10]),
    seg("core", [0, 2, 10], [0, 2, 40]),
    seg("deep", [0, 2, 40], [0, 3, 40]),
    seg("core", [0, 3, 40], [0, 4, 20]),
    seg("awake", [0, 4, 20], [0, 4, 25]),
    seg("core", [0, 4, 25], [0, 5, 0]),
    seg("rem", [0, 5, 0], [0, 5, 20]),
    seg("rem", [0, 5, 20], [0, 5, 40]),
    seg("core", [0, 5, 40], [0, 5, 50]),
    seg("awake", [0, 5, 50], [0, 5, 50, 30]),
    seg("core", [0, 5, 50, 30], [0, 6, 30]),
    seg("rem", [0, 6, 30], [0, 7, 10]),
    seg("awake", [0, 7, 10], [0, 7, 12]),
    seg("core", [0, 7, 12], [0, 7, 40]),
    seg("rem", [0, 7, 40], [0, 8, 20]),
    seg("awake", [0, 8, 20], [0, 8, 37]),
  ];
}

/** [time, bpm]: day offset, hour, minute, bpm. 22 samples, one gap (04:22 -> 05:30). */
const HR_TABLE: ReadonlyArray<readonly [number, number, number, number]> = [
  [-1, 23, 45, 68],
  [-1, 23, 55, 60],
  [0, 0, 20, 58],
  [0, 0, 45, 55],
  [0, 1, 10, 53],
  [0, 1, 35, 59],
  [0, 2, 0, 63],
  [0, 2, 25, 58],
  [0, 2, 50, 53],
  [0, 3, 10, 52],
  [0, 3, 35, 54],
  [0, 4, 0, 57],
  [0, 4, 22, 66],
  [0, 5, 30, 64],
  [0, 5, 55, 59],
  [0, 6, 20, 60],
  [0, 6, 45, 65],
  [0, 7, 11, 72],
  [0, 7, 25, 60],
  [0, 7, 50, 64],
  [0, 8, 15, 66],
  [0, 8, 25, 74],
];

function heartRate(shift: number, restingBpm?: number): SleepHeartRateInput {
  return {
    status: "ok",
    samples: HR_TABLE.map(([d, h, m, bpm]) => ({ t: new Date(at(shift + d, h, m)).toISOString(), bpm })),
    ...(restingBpm !== undefined ? { restingBpm } : {}),
  };
}

export const FIXTURE_FULL: SleepNightData = {
  connected: true,
  stages: { status: "ready", segments: night(0) },
  heartRate: heartRate(0, 54),
};

export const FIXTURE_NO_HR: SleepNightData = {
  connected: true,
  stages: { status: "ready", segments: night(0) },
  heartRate: { status: "empty" },
};

export const FIXTURE_NO_SLEEP: SleepNightData = {
  connected: true,
  stages: { status: "no_data", segments: [] },
  heartRate: { status: "empty" },
};

export const FIXTURE_NOT_CONNECTED: SleepNightData = {
  connected: false,
  stages: { status: "unavailable", segments: [] },
  heartRate: { status: "unavailable" },
};

/** Expected values for FIXTURE_FULL, in ms / bpm. */
export const FIXTURE_FULL_EXPECTED = {
  startMs: at(-1, 23, 42),
  endMs: at(0, 8, 37),
  inBedMs: 535 * 60_000,
  asleepMs: 502.5 * 60_000,
  stageMs: { awake: 32.5 * 60_000, rem: 140 * 60_000, core: 252.5 * 60_000, deep: 110 * 60_000 },
  remCycles: 4,
  awakenings: 4,
  hrSamples: 22,
  hrRuns: 2,
  hrAvg: { deep: 53.4, core: 58.875, rem: 64.4, awake: 70 },
  hrAsleepAvg: 1060 / 18,
  lowest: { bpm: 52, ms: at(0, 3, 10), stage: "deep" },
  restingBpm: 54,
} as const;

/** The last seven nights ending FIXTURE_DATE, keyed by day. The newest is the
 *  full night; older ones vary: 12-03 has no heart rate, 12-02 no sleep,
 *  12-01 is a short night; 11-30 and 11-29 are the full night again. */
export function fixtureWeek(): Record<string, SleepNightData> {
  const dates = ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"];
  const out: Record<string, SleepNightData> = {};
  dates.forEach((date, i) => {
    const shift = i - 6;
    const full: SleepNightData = {
      connected: true,
      stages: { status: "ready", segments: night(shift) },
      heartRate: heartRate(shift),
    };
    out[date] = full;
  });
  out[FIXTURE_DATE] = FIXTURE_FULL; // the newest night carries the resting heart rate
  out["2026-12-03"] = { ...out["2026-12-03"], heartRate: { status: "empty" } };
  out["2026-12-02"] = FIXTURE_NO_SLEEP;
  const short = out["2026-12-01"];
  out["2026-12-01"] = {
    ...short,
    stages: { status: "ready", segments: short.stages.segments.filter((s) => s.endMs <= at(-4, 6, 30)) },
  };
  return out;
}
