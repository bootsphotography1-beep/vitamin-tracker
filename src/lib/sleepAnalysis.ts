/* Sleep analysis model (D2, 2026-12-05).
 *
 * Pure functions behind the Sleep page: stage durations, REM cycles,
 * awakenings, heart rate by stage, the lowest reading, HR runs (gaps stay
 * gaps), the shared time geometry the hypnogram and the heart-rate line both
 * draw with, and the scrubber reading. No React, no native calls, no imports:
 * the input types below are structural, so they match
 * `readAppleHealthSleepStages(date)` and `readAppleHealthSleepHeartRate(date)`
 * without depending on them.
 *
 * Dates are local day keys "YYYY-MM-DD" naming the day the night ENDS on (the
 * wake-up day), the same key `readAppleHealthSleepStages(date)` takes. */

import { t } from "../i18n";

/* ── Input types (structural) ─────────────────────────────────────────────── */

export type SleepStageKey = "awake" | "rem" | "core" | "deep";
export type SleepSegmentStage = SleepStageKey | "unspecified";

export interface SleepSegmentInput {
  stage: SleepSegmentStage;
  startMs: number;
  endMs: number;
}

/** Same shape as `AppleHealthSleepStages` from the bridge. */
export interface SleepStagesInput {
  status: "ready" | "no_data" | "unavailable";
  segments: SleepSegmentInput[];
  /** Apple Health's "In Bed" records, if it has any for the night. */
  inBed?: readonly { startMs: number; endMs: number }[];
}

/** One heart-rate sample. The bridge (`readAppleHealthSleepHeartRate`) emits
 *  `{ tMs, bpm }` (epoch ms); the original ISO form `{ t, bpm }` is still
 *  accepted (fixtures, older callers). Both normalize to epoch ms inside
 *  `analyzeHeartRate`; `HeartPoint.ms` is the single canonical form. */
export type SleepHeartRateSample = { bpm: number } & ({ tMs: number; t?: undefined } | { t: string; tMs?: undefined });

/** Shape of `readAppleHealthSleepHeartRate(date)`. */
export type SleepHeartRateInput =
  | { status: "ok"; samples: SleepHeartRateSample[]; restingBpm?: number }
  | { status: "unavailable" | "denied" | "empty"; samples?: SleepHeartRateSample[]; restingBpm?: number };

/** Everything the page needs for one night. `connected: false` means Apple
 *  Health is not connected (the page then offers "Connect Apple Health"). */
export interface SleepNightData {
  connected: boolean;
  stages: SleepStagesInput;
  heartRate: SleepHeartRateInput;
  /** The stages are in and the heart rate is still being read. */
  heartRatePending?: boolean;
}

/* ── Constants ────────────────────────────────────────────────────────────── */

/** Lanes top → bottom, as Apple Health draws the hypnogram. */
export const SLEEP_LANE_ORDER: readonly SleepStageKey[] = ["awake", "rem", "core", "deep"];
/** Order of the "Heart rate × stage" and "Stage breakdown" lists. */
export const SLEEP_LIST_ORDER: readonly SleepStageKey[] = ["deep", "core", "rem", "awake"];
export const SLEEP_STAGE_NAMES: Record<SleepStageKey, string> = {
  get awake() { return t("Awake"); },
  get rem() { return t("REM"); },
  get core() { return t.ctx("sleep stage", "Core"); },
  get deep() { return t("Deep"); },
};

const MIN_MS = 60_000;
/** Two samples further apart than this are not joined by a line. */
export const HR_GAP_MS = 30 * MIN_MS;
/** The scrubber shows a bpm only when a sample is this close (half a gap). */
export const HR_NEAR_MS = HR_GAP_MS / 2;
/** An awake block shorter than this is not an awakening. */
export const AWAKENING_MIN_MS = MIN_MS;
/** An "In Bed" record further than this from the night's sleep belongs to something else, such as an evening lie-down. */
export const IN_BED_JOIN_MS = 30 * MIN_MS;
/** Same-stage segments closer than this are one block. */
const MERGE_TOLERANCE_MS = 1000;
const MAX_PLAUSIBLE_BPM = 250;

/* ── Result types ─────────────────────────────────────────────────────────── */

export interface HeartPoint {
  ms: number;
  bpm: number;
  /** The stage the sample falls in; null when it falls in a hole between segments. */
  stage: SleepSegmentStage | null;
}

export interface StageHeartRate {
  avg: number | null;
  count: number;
}

export interface HeartRateAnalysis {
  points: HeartPoint[];
  /** Consecutive points; a gap longer than HR_GAP_MS starts a new run. */
  runs: HeartPoint[][];
  byStage: Record<SleepStageKey, StageHeartRate>;
  /** Mean of the samples that fall in a sleeping stage. */
  asleepAvg: number | null;
  lowest: HeartPoint | null;
  minBpm: number;
  maxBpm: number;
  restingBpm: number | null;
}

export type HeartRateState = "ok" | "none" | "denied" | "pending";

export interface ReadySleepAnalysis {
  kind: "ready";
  startMs: number;
  endMs: number;
  /** Non-overlapping, sorted, same-stage neighbours merged. */
  segments: SleepSegmentInput[];
  /** Time in bed (`timeInBed`). */
  inBedMs: number;
  /** "record": from Apple Health's In Bed records. "span": it has none for this night, so first to last sleep stage. */
  inBedSource: "record" | "span";
  asleepMs: number;
  /** asleep / in bed, 0–1. */
  efficiency: number;
  stageMs: Record<SleepStageKey, number>;
  unspecifiedMs: number;
  /** Contiguous REM blocks. */
  remCycles: number;
  /** Awake blocks of at least one minute. */
  awakenings: number;
  heartRateState: HeartRateState;
  heartRate: HeartRateAnalysis | null;
}

export type SleepNightAnalysis =
  | { kind: "not_connected" }
  | { kind: "unavailable" }
  | { kind: "no_sleep" }
  | ReadySleepAnalysis;

/* ── Analysis ─────────────────────────────────────────────────────────────── */

const STAGES: ReadonlySet<string> = new Set(["awake", "rem", "core", "deep", "unspecified"]);

/** Sort, drop unreadable segments, resolve overlaps (the segment that starts
 *  first keeps the time) and merge touching neighbours of the same stage. */
export function normalizeSleepSegments(raw: readonly SleepSegmentInput[]): SleepSegmentInput[] {
  const clean = raw
    .filter((s) => s && STAGES.has(s.stage) && Number.isFinite(s.startMs) && Number.isFinite(s.endMs) && s.endMs > s.startMs)
    .map((s) => ({ stage: s.stage, startMs: s.startMs, endMs: s.endMs }))
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const out: SleepSegmentInput[] = [];
  let cursor = -Infinity;
  for (const seg of clean) {
    const startMs = Math.max(seg.startMs, cursor);
    if (seg.endMs <= startMs) continue;
    cursor = seg.endMs;
    const last = out[out.length - 1];
    if (last && last.stage === seg.stage && startMs - last.endMs <= MERGE_TOLERANCE_MS) {
      last.endMs = seg.endMs;
    } else {
      out.push({ stage: seg.stage, startMs, endMs: seg.endMs });
    }
  }
  return out;
}

/** The stage at `ms`, or null in a hole / outside the night. */
export function stageAt(segments: readonly SleepSegmentInput[], ms: number): SleepSegmentStage | null {
  for (let i = 0; i < segments.length; i += 1) {
    const s = segments[i];
    const last = i === segments.length - 1;
    if (ms >= s.startMs && (ms < s.endMs || (last && ms === s.endMs))) return s.stage;
  }
  return null;
}

const emptyStageHeartRate = (): StageHeartRate => ({ avg: null, count: 0 });

function analyzeHeartRate(
  input: SleepHeartRateInput,
  segments: readonly SleepSegmentInput[],
  startMs: number,
  endMs: number,
): HeartRateAnalysis | null {
  if (input.status !== "ok" || !Array.isArray(input.samples)) return null;
  const byMs = new Map<number, number>();
  for (const sample of input.samples) {
    if (!sample) continue;
    const ms = typeof sample.tMs === "number" ? sample.tMs : typeof sample.t === "string" ? Date.parse(sample.t) : NaN;
    const bpm = sample.bpm;
    if (!Number.isFinite(ms) || typeof bpm !== "number" || !Number.isFinite(bpm) || bpm <= 0 || bpm > MAX_PLAUSIBLE_BPM) continue;
    if (ms < startMs || ms > endMs) continue;
    byMs.set(ms, bpm);
  }
  const points: HeartPoint[] = [...byMs.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([ms, bpm]) => ({ ms, bpm, stage: stageAt(segments, ms) }));
  if (points.length === 0) return null;

  const runs: HeartPoint[][] = [];
  for (const point of points) {
    const run = runs[runs.length - 1];
    if (run && point.ms - run[run.length - 1].ms <= HR_GAP_MS) run.push(point);
    else runs.push([point]);
  }

  const sums: Record<SleepStageKey, { sum: number; count: number }> = {
    awake: { sum: 0, count: 0 },
    rem: { sum: 0, count: 0 },
    core: { sum: 0, count: 0 },
    deep: { sum: 0, count: 0 },
  };
  let asleepSum = 0;
  let asleepCount = 0;
  for (const p of points) {
    if (p.stage === null) continue;
    if (p.stage !== "unspecified") {
      sums[p.stage].sum += p.bpm;
      sums[p.stage].count += 1;
    }
    if (p.stage !== "awake") {
      asleepSum += p.bpm;
      asleepCount += 1;
    }
  }
  const byStage: Record<SleepStageKey, StageHeartRate> = {
    awake: emptyStageHeartRate(),
    rem: emptyStageHeartRate(),
    core: emptyStageHeartRate(),
    deep: emptyStageHeartRate(),
  };
  for (const key of SLEEP_LANE_ORDER) {
    const { sum, count } = sums[key];
    byStage[key] = { avg: count > 0 ? sum / count : null, count };
  }

  let lowest = points[0];
  let minBpm = points[0].bpm;
  let maxBpm = points[0].bpm;
  for (const p of points) {
    if (p.bpm < lowest.bpm) lowest = p;
    if (p.bpm < minBpm) minBpm = p.bpm;
    if (p.bpm > maxBpm) maxBpm = p.bpm;
  }
  const resting = input.restingBpm;
  return {
    points,
    runs,
    byStage,
    asleepAvg: asleepCount > 0 ? asleepSum / asleepCount : null,
    lowest,
    minBpm,
    maxBpm,
    restingBpm: typeof resting === "number" && Number.isFinite(resting) && resting > 0 ? resting : null,
  };
}

type Interval = { startMs: number; endMs: number };

/** Overlapping (or nearly touching) intervals joined; `gapMs` is how far apart two may be and still join. */
function joinIntervals(list: readonly Interval[], gapMs = 0): Interval[] {
  const out: Interval[] = [];
  for (const next of [...list].sort((a, b) => a.startMs - b.startMs)) {
    const last = out[out.length - 1];
    if (last && next.startMs - last.endMs <= gapMs) last.endMs = Math.max(last.endMs, next.endMs);
    else out.push({ startMs: next.startMs, endMs: next.endMs });
  }
  return out;
}

/** Time in bed: Apple Health's In Bed records for this night, plus any tracked time they miss. The iPhone writes them and
 *  the Watch writes the stages, so a record can be shorter than the sleep itself. Counting the tracked time too means
 *  the score can never pass 100%. With no record for the night, first to last stage. */
export function timeInBed(segments: readonly Interval[], inBed: readonly Interval[] | undefined): { ms: number; source: "record" | "span" } {
  const first = segments[0].startMs;
  const last = segments[segments.length - 1].endMs;
  const usable = (inBed ?? []).filter((r) => r && Number.isFinite(r.startMs) && Number.isFinite(r.endMs) && r.endMs > r.startMs);
  const nights = joinIntervals([...usable, { startMs: first, endMs: last }], IN_BED_JOIN_MS);
  const night = nights.find((n) => n.startMs <= first && n.endMs >= last)!;
  const records = usable.filter((r) => r.startMs < night.endMs && r.endMs > night.startMs);
  if (records.length === 0) return { ms: last - first, source: "span" };
  return { ms: joinIntervals([...records, ...segments]).reduce((sum, r) => sum + r.endMs - r.startMs, 0), source: "record" };
}

export type SleepEffectiveness = { percent: number; rating: "good" | "fair" | "low" };

/** Sleep effectiveness: the share of the time in bed spent asleep. 85% and up is good, 75 to 84% fair, below that low.
 *  The rating follows the rounded number on screen, so "85%" never reads "Fair". */
export function sleepEffectiveness(a: Pick<ReadySleepAnalysis, "efficiency">): SleepEffectiveness {
  const percent = Math.round(Math.min(1, Math.max(0, a.efficiency)) * 100);
  return { percent, rating: percent >= 85 ? "good" : percent >= 75 ? "fair" : "low" };
}

export function analyzeSleepNight(data: SleepNightData): SleepNightAnalysis {
  if (!data.connected) return { kind: "not_connected" };
  if (data.stages.status === "unavailable") return { kind: "unavailable" };
  const segments = normalizeSleepSegments(data.stages.segments ?? []);
  if (segments.length === 0) return { kind: "no_sleep" };

  const startMs = segments[0].startMs;
  const endMs = segments[segments.length - 1].endMs;
  const stageMs: Record<SleepStageKey, number> = { awake: 0, rem: 0, core: 0, deep: 0 };
  let unspecifiedMs = 0;
  let remCycles = 0;
  let awakenings = 0;
  for (const seg of segments) {
    const len = seg.endMs - seg.startMs;
    if (seg.stage === "unspecified") unspecifiedMs += len;
    else stageMs[seg.stage] += len;
    if (seg.stage === "rem") remCycles += 1;
    if (seg.stage === "awake" && len >= AWAKENING_MIN_MS) awakenings += 1;
  }
  const asleepMs = stageMs.rem + stageMs.core + stageMs.deep + unspecifiedMs;
  // A night that is only "awake" is not sleep.
  if (asleepMs <= 0) return { kind: "no_sleep" };
  const { ms: inBedMs, source: inBedSource } = timeInBed(segments, data.stages.inBed);

  const heartRate = analyzeHeartRate(data.heartRate, segments, startMs, endMs);
  const heartRateState: HeartRateState = heartRate ? "ok" : data.heartRatePending ? "pending" : data.heartRate.status === "denied" ? "denied" : "none";
  return {
    kind: "ready",
    startMs,
    endMs,
    segments,
    inBedMs,
    inBedSource,
    asleepMs,
    efficiency: inBedMs > 0 ? asleepMs / inBedMs : 0,
    stageMs,
    unspecifiedMs,
    remCycles,
    awakenings,
    heartRateState,
    heartRate,
  };
}

/** Share of sleep for a sleeping stage (0–1); awake is a share of time in bed. */
export function stageShare(a: ReadySleepAnalysis, stage: SleepStageKey): number {
  if (stage === "awake") return a.inBedMs > 0 ? a.stageMs.awake / a.inBedMs : 0;
  return a.asleepMs > 0 ? a.stageMs[stage] / a.asleepMs : 0;
}

/** Share of the tracked night (0–1). The four stages and any unstaged sleep add up to 1. */
export function nightShare(a: ReadySleepAnalysis, stage: SleepStageKey): number {
  const tracked = a.asleepMs + a.stageMs.awake;
  return tracked > 0 ? a.stageMs[stage] / tracked : 0;
}

/* ── Scrubber reading ─────────────────────────────────────────────────────── */

export interface SleepReading {
  ms: number;
  stage: SleepSegmentStage | null;
  /** Nearest sample within HR_NEAR_MS; never interpolated. */
  bpm: number | null;
  sampleMs: number | null;
}

/** The readout shows whole minutes, and the clock formatter truncates seconds, so a
 *  raw sub-minute pointer position (3:09:59.8) would print 3:09 while sitting on
 *  3:10. The scrubber therefore snaps to the nearest whole minute before it
 *  reads the stage and heart rate, which keeps hairline, clock, stage and bpm
 *  describing the same instant. Clamped to the night afterwards. */
export const SCRUB_QUANTUM_MS = 60_000;

export function readingAt(a: ReadySleepAnalysis, rawMs: number): SleepReading {
  const snapped = Math.round(rawMs / SCRUB_QUANTUM_MS) * SCRUB_QUANTUM_MS;
  const ms = Math.min(a.endMs, Math.max(a.startMs, snapped));
  let bpm: number | null = null;
  let sampleMs: number | null = null;
  if (a.heartRate) {
    let best = Infinity;
    for (const p of a.heartRate.points) {
      const d = Math.abs(p.ms - ms);
      if (d < best) {
        best = d;
        bpm = p.bpm;
        sampleMs = p.ms;
      }
    }
    if (best > HR_NEAR_MS) {
      bpm = null;
      sampleMs = null;
    }
  }
  return { ms, stage: stageAt(a.segments, ms), bpm, sampleMs };
}

export function stageDisplayName(stage: SleepSegmentStage | null): string | null {
  if (stage === null) return null;
  return stage === "unspecified" ? t("Asleep") : SLEEP_STAGE_NAMES[stage];
}

/** "3:10 AM · Deep · 52 bpm". The clock follows the user's locale. */
export function formatReading(reading: SleepReading): string {
  const parts = [clockLabel(reading.ms)];
  const stage = stageDisplayName(reading.stage);
  if (stage) parts.push(stage);
  if (reading.bpm !== null) parts.push(`${Math.round(reading.bpm)} bpm`);
  return parts.join(" · ");
}

/* ── Sleep cycles ─────────────────────────────────────────────────────────── */

/** A cycle closes at the end of a REM run, so the band across the top of the
 *  landscape view reads like the cycle bars in Garmin's sleep screen. */
export interface SleepCycle {
  /** 1-based, the order the band draws them. */
  index: number;
  startMs: number;
  endMs: number;
  /** REM inside this cycle. */
  remMs: number;
}

/** A REM run shorter than this that starts its cycle less than REM_CYCLE_HEAD_MS
 *  ago is folded into the next cycle instead of closing one on its own. */
export const REM_CYCLE_MERGE_MIN_MS = 10 * MIN_MS;
export const REM_CYCLE_HEAD_MS = 20 * MIN_MS;

/** Split the night into cycles that each end with a REM run. The last cycle
 *  carries any sleep after the final REM and ends at wake. A night with no REM
 *  has no REM cycles (`[]`); every other night has at least one, covering the
 *  whole night. */
export function sleepCycles(a: ReadySleepAnalysis): SleepCycle[] {
  const remRuns = a.segments.filter((s) => s.stage === "rem");
  if (remRuns.length === 0) return [];

  const ends: number[] = [];
  let cycleStart = a.startMs;
  for (const run of remRuns) {
    const runMs = run.endMs - run.startMs;
    const sinceStart = run.endMs - cycleStart;
    // Too short, too early: not a cycle of its own; it belongs to the next one.
    if (runMs < REM_CYCLE_MERGE_MIN_MS && sinceStart < REM_CYCLE_HEAD_MS) continue;
    ends.push(run.endMs);
    cycleStart = run.endMs;
  }
  if (ends.length === 0) ends.push(a.endMs);
  // The final REM does not close a cycle on its own: anything after it belongs
  // to the same cycle, which ends at wake instead of a phantom one after it.
  else ends[ends.length - 1] = a.endMs;

  return ends.map((endMs, i) => {
    const startMs = i === 0 ? a.startMs : ends[i - 1];
    const remMs = remRuns.reduce(
      (sum, run) => sum + Math.max(0, Math.min(endMs, run.endMs) - Math.max(startMs, run.startMs)),
      0,
    );
    return { index: i + 1, startMs, endMs, remMs };
  });
}

/* ── Formatting ───────────────────────────────────────────────────────────── */

export function clockLabel(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** "8h 43m", "43m", "0m". */
export function formatDurationMs(ms: number): string {
  const total = Math.max(0, Math.round(ms / MIN_MS));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

export function formatBpm(bpm: number): string {
  return `${Math.round(bpm)} bpm`;
}

export function formatPercent(fraction: number): string {
  return `${Math.round(fraction * 100)}%`;
}

/** The chart's accessible description. */
export function describeSleepNight(a: ReadySleepAnalysis): string {
  const parts = [
    t("Asleep {asleep}, in bed {inBed}, {start} to {end}.", {
      asleep: formatDurationMs(a.asleepMs),
      inBed: formatDurationMs(a.inBedMs),
      start: clockLabel(a.startMs),
      end: clockLabel(a.endMs),
    }),
    SLEEP_LIST_ORDER.map((k) => `${SLEEP_STAGE_NAMES[k]} ${formatDurationMs(a.stageMs[k])}`).join(", ") + ".",
  ];
  if (a.heartRate?.lowest) {
    const low = a.heartRate.lowest;
    parts.push(t("Lowest heart rate {bpm} at {time}.", { bpm: formatBpm(low.bpm), time: clockLabel(low.ms) }));
  } else {
    parts.push(t("No heart rate recorded."));
  }
  return parts.join(" ");
}

/* ── Local-day keys ───────────────────────────────────────────────────────── */

const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isDayKey(value: string): boolean {
  return DAY_KEY.test(value);
}

export function parseDayKey(key: string): Date {
  const m = DAY_KEY.exec(key);
  if (!m) return new Date(NaN);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
}

export function toDayKey(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export function addDays(key: string, days: number): string {
  const d = parseDayKey(key);
  d.setDate(d.getDate() + days);
  return toDayKey(d);
}

export function todayKey(now: Date = new Date()): string {
  return toDayKey(now);
}

/** "Dec 4–5" for the night that ends on `date` (bed night → wake day). Month
 *  names follow the user's locale. */
export function nightDateRange(date: string): string {
  const wake = parseDayKey(date);
  if (Number.isNaN(wake.getTime())) return date;
  const bed = parseDayKey(addDays(date, -1));
  const month = (d: Date) => d.toLocaleDateString(undefined, { month: "short" });
  return bed.getMonth() === wake.getMonth()
    ? `${month(bed)} ${bed.getDate()}–${wake.getDate()}`
    : `${month(bed)} ${bed.getDate()} – ${month(wake)} ${wake.getDate()}`;
}

/** "Last night · Dec 4–5" for the night that ends today, "Wed · Dec 3–4"
 *  for older ones. Month names follow the user's locale. */
export function nightLabel(date: string, today: string): string {
  const wake = parseDayKey(date);
  if (Number.isNaN(wake.getTime())) return date;
  const prefix = date === today ? t("Last night") : wake.toLocaleDateString(undefined, { weekday: "short" });
  return `${prefix} · ${nightDateRange(date)}`;
}

export function shortWeekday(date: string): string {
  const d = parseDayKey(date);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { weekday: "short" });
}

/* ── Shared time geometry ─────────────────────────────────────────────────── */

export interface TimeScale {
  startMs: number;
  endMs: number;
  x0: number;
  x1: number;
  x(ms: number): number;
  msAt(x: number): number;
}

/** Linear map between the night and a pixel range. The hypnogram, the HR line,
 *  the hour ticks and the scrubber all use the same scale. */
export function createTimeScale(startMs: number, endMs: number, x0: number, x1: number): TimeScale {
  const span = Math.max(1, endMs - startMs);
  const width = Math.max(1, x1 - x0);
  return {
    startMs,
    endMs,
    x0,
    x1,
    x: (ms) => x0 + ((ms - startMs) / span) * width,
    msAt: (x) => startMs + (Math.min(x1, Math.max(x0, x)) - x0) / width * span,
  };
}

/** Whole-hour ticks inside the night, thinned to at most `maxTicks`. */
export function hourTicks(startMs: number, endMs: number, maxTicks = 6): number[] {
  const first = new Date(startMs);
  first.setMinutes(0, 0, 0);
  if (first.getTime() < startMs) first.setHours(first.getHours() + 1);
  const hours: number[] = [];
  for (const d = new Date(first); d.getTime() <= endMs; d.setHours(d.getHours() + 1)) hours.push(d.getTime());
  if (hours.length <= maxTicks) return hours;
  const step = Math.ceil(hours.length / maxTicks);
  return hours.filter((_, i) => i % step === 0);
}

export function hourLabel(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: "numeric" });
}

export interface BpmAxis {
  lo: number;
  hi: number;
  ticks: number[];
}

/** Auto range on 5-bpm steps with four ticks. */
export function bpmAxis(minBpm: number, maxBpm: number): BpmAxis {
  const lo = Math.floor((minBpm - 3) / 5) * 5;
  const rawHi = Math.ceil((maxBpm + 3) / 5) * 5;
  const step = Math.max(5, Math.ceil((rawHi - lo) / 3 / 5) * 5);
  const hi = lo + step * 3;
  return { lo, hi, ticks: [0, 1, 2, 3].map((i) => lo + i * step) };
}

/* ── Last seven nights ────────────────────────────────────────────────────── */

export interface WeekNight {
  date: string;
  /** "loading" until its data arrives. */
  state: "loading" | "ready" | "no_sleep" | "not_connected" | "unavailable";
  asleepMs: number;
  avgBpm: number | null;
}

export function summarizeWeekNight(date: string, data: SleepNightData | undefined): WeekNight {
  if (!data) return { date, state: "loading", asleepMs: 0, avgBpm: null };
  const a = analyzeSleepNight(data);
  if (a.kind !== "ready") return { date, state: a.kind, asleepMs: 0, avgBpm: null };
  return { date, state: "ready", asleepMs: a.asleepMs, avgBpm: a.heartRate?.asleepAvg ?? null };
}

/** Seven consecutive nights ending at `end` (oldest first). */
export function weekDates(end: string): string[] {
  return [6, 5, 4, 3, 2, 1, 0].map((n) => addDays(end, -n));
}

/** The seven-night window shown for `selected`: it ends today, unless the
 *  selected night is older than the window, which then ends 6 nights later. */
export function weekWindowEnd(selected: string, today: string): string {
  const start = addDays(today, -6);
  if (selected >= start) return today;
  const end = addDays(selected, 6);
  return end > today ? today : end;
}

/* ── Loader ───────────────────────────────────────────────────────────────── */

export interface SleepNightLoaderOptions {
  /** Whether Apple Health is connected (e.g. `isAppleHealthEnabled()`). */
  connected: () => boolean;
  /** `readAppleHealthSleepStages` */
  readStages: (date: string) => Promise<SleepStagesInput>;
  /** `readAppleHealthSleepHeartRate`; omit before the native read exists. */
  readHeartRate?: (date: string) => Promise<SleepHeartRateInput>;
  /** Runs before the heart-rate read only (the permission ask); stages never wait for it. */
  beforeHeartRate?: () => Promise<unknown>;
}

/** Combines the two bridge reads into the page's per-night data. Never throws
 *  and makes no native call when Apple Health is not connected. `onStages` gets
 *  the night as soon as its stages are in, if the heart rate is still coming. */
export function createSleepNightLoader(options: SleepNightLoaderOptions): (date: string, onStages?: (data: SleepNightData) => void) => Promise<SleepNightData> {
  return async (date, onStages) => {
    if (!options.connected()) {
      return { connected: false, stages: { status: "unavailable", segments: [] }, heartRate: { status: "unavailable" } };
    }
    const unreadHeartRate = (): SleepHeartRateInput => ({ status: "unavailable" });
    const stagesRead = options.readStages(date).catch((): SleepStagesInput => ({ status: "unavailable", segments: [] }));
    let heartRateDone = false;
    const readHeartRate = options.readHeartRate;
    const heartRateRead = (async () => {
      await options.beforeHeartRate?.();
      return readHeartRate ? readHeartRate(date) : unreadHeartRate();
    })().catch(unreadHeartRate).finally(() => {
      heartRateDone = true;
    });
    if (onStages) {
      void stagesRead.then((stages) => {
        if (!heartRateDone && stages.status !== "unavailable") {
          onStages({ connected: true, stages, heartRate: unreadHeartRate(), heartRatePending: true });
        }
      });
    }
    const [stages, heartRate] = await Promise.all([stagesRead, heartRateRead]);
    return { connected: true, stages, heartRate };
  };
}
