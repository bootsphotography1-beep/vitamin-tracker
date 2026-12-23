/* SAMPLE DATA: an invented night for the previews. Nobody's real sleep. */
import {
  addDays,
  analyzeSleepNight,
  type ReadySleepAnalysis,
  type SleepNightData,
  type SleepSegmentStage,
} from "../../src/lib/sleepAnalysis";

export const SAMPLE_TODAY = "2026-12-23";

/** In bed 11:04 PM, up 6:52 AM. Minutes per stage: deep early, REM late, short wakes. */
const NIGHT: [SleepSegmentStage, number][] = [
  ["awake", 14], ["core", 22], ["deep", 38], ["core", 14], ["rem", 9], ["core", 18], ["awake", 4],
  ["core", 12], ["deep", 34], ["core", 24], ["rem", 18], ["awake", 3], ["core", 30], ["deep", 18],
  ["core", 26], ["rem", 26], ["awake", 6], ["core", 46], ["rem", 32], ["awake", 5], ["core", 29],
  ["rem", 36], ["awake", 4],
];

const MIN = 60_000;

export function sampleNight(date: string): SleepNightData {
  const offset = Math.round((Date.parse(SAMPLE_TODAY) - Date.parse(date)) / 86_400_000);
  const [y, m, d] = addDays(date, -1).split("-").map(Number);
  const start = new Date(y, m - 1, d, 23, 4 + ((offset * 11) % 25)).getTime();
  let cursor = start;
  const segments = NIGHT.map(([stage, minutes], i) => {
    // Other nights are gentle variations of the same shape.
    const scale = offset === 0 ? 1 : 1 + 0.28 * Math.sin(offset * 2.3 + i * 1.7) - 0.02 * (offset % 4);
    const startMs = cursor;
    cursor += Math.max(2, Math.round(minutes * scale)) * MIN;
    return { stage, startMs, endMs: cursor };
  });

  const level: Record<SleepSegmentStage, number> = { awake: 68, rem: 62, core: 57, deep: 53.5, unspecified: 58 };
  const samples: { tMs: number; bpm: number }[] = [];
  let value = 66;
  for (let tMs = start + 2 * MIN; tMs < cursor; tMs += 5 * MIN) {
    const p = (tMs - start) / (cursor - start);
    const stage = segments.find((s) => tMs >= s.startMs && tMs < s.endMs)?.stage ?? "core";
    // Falls after sleep onset, bottoms out past the middle, rises towards waking.
    const drift = 4.5 * Math.exp(-p * 9) - 2.6 * Math.exp(-((p - 0.55) ** 2) / 0.045) + 3.5 * p ** 3;
    value += (level[stage] + drift - value) * 0.62;
    samples.push({ tMs, bpm: Math.round(value + 0.45 * Math.sin(samples.length * 2.1 + offset)) });
  }

  return {
    connected: true,
    stages: { status: "ready", segments },
    heartRate: { status: "ok", samples, restingBpm: 55 },
  };
}

export function sampleAnalysis(date: string): ReadySleepAnalysis {
  const a = analyzeSleepNight(sampleNight(date));
  if (a.kind !== "ready") throw new Error("sample night must be ready");
  return a;
}
