/** Body weight, sleep duration, and day-context helpers (WS 11).
 *  Every storage read is defensive so malformed payloads degrade to empty.
 *  Weights remain in kg on disk and format into the user's lb/kg choice on read. */

import { addDays } from "./dates";
import type { AppleHealthSleepSegment, AppleHealthSleepStage } from "./appleHealth";

export const WEIGHT_LOG_STORAGE_KEY = "bloom:weight-log:v1";
export const DAY_CONTEXT_STORAGE_KEY = "bloom:day-context:v1";
export const BODY_METRICS_EVENT = "mike:body-metrics-changed";

/** Weigh-in bounds, inclusive, everywhere a weight is typed or stored.
 *  A typed reading is checked in the unit typed (35 to 990 lb, or 15 to 450 kg);
 *  the stored value is kg, so the kg bounds also hold after conversion. */
export const WEIGHT_BOUNDS_LB = { min: 35, max: 990 } as const;
export const WEIGHT_BOUNDS_KG = { min: 15, max: 450 } as const;

/** True when a typed reading sits inside the bounds for the unit it was typed in. */
export function weighInReadingInRange(reading: number, units: "imperial" | "metric"): boolean {
  const bounds = units === "imperial" ? WEIGHT_BOUNDS_LB : WEIGHT_BOUNDS_KG;
  return Number.isFinite(reading) && reading >= bounds.min && reading <= bounds.max;
}

/** True when a kg value (after conversion, or from disk or Health) sits inside the kg bounds. */
export function weightKgInRange(kg: number): boolean {
  return Number.isFinite(kg) && kg >= WEIGHT_BOUNDS_KG.min && kg <= WEIGHT_BOUNDS_KG.max;
}

export interface ManualWeightEntry {
  id: string;
  date: string;
  kg: number;
  recordedAt: string;
}

export interface HealthWeightSample {
  date: string;
  kg: number;
  recordedAtIso: string;
}

export interface MergedWeightPoint {
  id: string;
  date: string;
  kg: number;
  recordedAt: string;
  source: "health" | "manual";
}

export interface WeightTrend {
  latestKg: number;
  latestDate: string;
  avg7dKg: number | null;
  deltaVsPrior7dKg: number | null;
  sampleCount: number;
}

export interface SleepInterval {
  startMs: number;
  endMs: number;
}

export type DayContextTag = "cycle" | "sick" | "travel" | "postpartum";

export const DAY_CONTEXT_OPTIONS: ReadonlyArray<{ id: DayContextTag; label: string }> = [
  { id: "cycle", label: "Cycle" },
  { id: "sick", label: "Sick" },
  { id: "travel", label: "Travel" },
  { id: "postpartum", label: "Postpartum" },
];

const VALID_TAGS = new Set<DayContextTag>(["cycle", "sick", "travel", "postpartum"]);

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function sanitizeManualWeightEntries(raw: unknown): ManualWeightEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: ManualWeightEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Partial<ManualWeightEntry>;
    if (
      typeof rec.date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(rec.date) ||
      typeof rec.kg !== "number" ||
      !weightKgInRange(rec.kg)
    ) {
      continue;
    }
    const recordedAt =
      typeof rec.recordedAt === "string" && rec.recordedAt.trim()
        ? rec.recordedAt.trim()
        : `${rec.date}T12:00:00.000Z`;
    const id =
      typeof rec.id === "string" && rec.id
        ? rec.id
        : `wt-${rec.date}-${Math.round(rec.kg * 10)}`;
    out.push({ id, date: rec.date, kg: Math.round(rec.kg * 100) / 100, recordedAt });
  }
  return out;
}

export function loadManualWeightLog(): ManualWeightEntry[] {
  const s = storage();
  if (!s) return [];
  try {
    const parsed: unknown = JSON.parse(s.getItem(WEIGHT_LOG_STORAGE_KEY) ?? "[]");
    return sanitizeManualWeightEntries(parsed).sort((a, b) =>
      b.recordedAt.localeCompare(a.recordedAt),
    );
  } catch {
    return [];
  }
}

function writeManualWeightLog(entries: ManualWeightEntry[]): boolean {
  const s = storage();
  if (!s) return false;
  try {
    s.setItem(WEIGHT_LOG_STORAGE_KEY, JSON.stringify(entries));
    window.dispatchEvent(new Event(BODY_METRICS_EVENT));
    return true;
  } catch {
    return false;
  }
}

/** The moment a weigh-in is dated: the local calendar date + `HH:mm`.
 *  Null when either part cannot be read. */
export function weighInInstant(dateKey: string, hhmm: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  const t = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!d || !t) return null;
  const hours = Number(t[1]);
  const minutes = Number(t[2]);
  if (hours > 23 || minutes > 59) return null;
  const at = new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), hours, minutes, 0, 0);
  return Number.isNaN(at.getTime()) || localCalendarKey(at) !== dateKey.trim() ? null : at;
}

/** The plain calendar date of `at` (no day-start offset): the day a clock reads. */
export function localCalendarKey(at: Date = new Date()): string {
  const y = at.getFullYear();
  const m = String(at.getMonth() + 1).padStart(2, "0");
  const d = String(at.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Why a weigh-in date + time cannot be saved, or null when it can. No future
 *  date and no future time is accepted. */
export function weighInMomentError(dateKey: string, hhmm: string, now: Date = new Date()): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey.trim())) return "Choose a date.";
  if (dateKey.trim() > localCalendarKey(now)) return "That date is in the future.";
  if (!/^\d{2}:\d{2}$/.test(hhmm.trim())) return "Choose a time.";
  const at = weighInInstant(dateKey, hhmm);
  if (!at) return "Choose a valid date and time.";
  if (at.getTime() > now.getTime()) return "That time is in the future.";
  return null;
}

/** `HH:mm` (24 h, local) of a stored weigh-in, or null when none was recorded.
 *  Legacy entries with no timestamp were given a placeholder noon-UTC stamp on
 *  read; that is not a real time, so it reads as "no time". */
export function weighInTimeInput(point: { date: string; recordedAt: string }): string | null {
  if (point.recordedAt === `${point.date}T12:00:00.000Z`) return null;
  const at = new Date(point.recordedAt);
  if (Number.isNaN(at.getTime())) return null;
  return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}

/** Saves one manual weigh-in (kg). `at` dates it to a chosen local moment;
 *  without it the entry is stamped with `now`, exactly as before. A moment
 *  after `now` is refused (null). */
export function saveManualWeightEntry(date: string, kg: number, now = new Date(), at?: Date): ManualWeightEntry | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !weightKgInRange(kg)) return null;
  if (at && (Number.isNaN(at.getTime()) || at.getTime() > now.getTime())) return null;
  const entry: ManualWeightEntry = {
    id: `wt-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    date,
    kg: Math.round(kg * 100) / 100,
    recordedAt: (at ?? now).toISOString(),
  };
  const next = [entry, ...loadManualWeightLog()].slice(0, 365);
  return writeManualWeightLog(next) ? entry : null;
}

export function deleteManualWeightEntry(id: string): boolean {
  const next = loadManualWeightLog().filter((e) => e.id !== id);
  return writeManualWeightLog(next);
}

export function replaceManualWeightLog(raw: unknown): boolean {
  return writeManualWeightLog(sanitizeManualWeightEntries(raw));
}

/** Combine HealthKit samples + manual entries, picking latest timestamp per calendar day. */
export function mergeWeightSeries(
  healthSamples: readonly HealthWeightSample[],
  manualEntries: readonly ManualWeightEntry[],
): MergedWeightPoint[] {
  const byDate = new Map<string, MergedWeightPoint>();

  const consider = (candidate: MergedWeightPoint) => {
    const existing = byDate.get(candidate.date);
    if (!existing) {
      byDate.set(candidate.date, candidate);
      return;
    }
    const prevMs = Date.parse(existing.recordedAt);
    const nextMs = Date.parse(candidate.recordedAt);
    const wins =
      Number.isFinite(nextMs) && Number.isFinite(prevMs)
        ? nextMs >= prevMs
        : candidate.source === "manual";
    if (wins) byDate.set(candidate.date, candidate);
  };

  for (const h of healthSamples) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(h.date) || !weightKgInRange(h.kg)) continue;
    consider({
      id: `hk-${h.date}`,
      date: h.date,
      kg: Math.round(h.kg * 100) / 100,
      recordedAt: h.recordedAtIso || `${h.date}T12:00:00.000Z`,
      source: "health",
    });
  }

  for (const m of manualEntries) {
    consider({
      id: m.id,
      date: m.date,
      kg: m.kg,
      recordedAt: m.recordedAt,
      source: "manual",
    });
  }

  return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
}

/** Computes a calm 7-day rolling average ending at `targetDate` (never fabricates
 *  an average from fewer than 2 samples). */
export function computeWeightTrend(
  series: readonly MergedWeightPoint[],
  targetDate: string,
): WeightTrend | null {
  const upToTarget = series
    .filter((pt) => pt.date <= targetDate)
    .sort((a, b) => b.date.localeCompare(a.date));
  if (upToTarget.length === 0) return null;

  const latest = upToTarget[0];
  const weekStart = addDays(targetDate, -6);
  const priorEnd = addDays(weekStart, -1);
  const priorStart = addDays(priorEnd, -6);

  const currentWindow = upToTarget.filter((pt) => pt.date >= weekStart && pt.date <= targetDate);
  const priorWindow = upToTarget.filter((pt) => pt.date >= priorStart && pt.date <= priorEnd);

  const avg = (list: readonly MergedWeightPoint[]): number | null => {
    if (list.length < 2) return null;
    const sum = list.reduce((acc, pt) => acc + pt.kg, 0);
    return Math.round((sum / list.length) * 100) / 100;
  };

  const avg7dKg = avg(currentWindow);
  const priorAvgKg = avg(priorWindow);
  const deltaVsPrior7dKg =
    avg7dKg != null && priorAvgKg != null ? Math.round((avg7dKg - priorAvgKg) * 100) / 100 : null;

  return {
    latestKg: latest.kg,
    latestDate: latest.date,
    avg7dKg,
    deltaVsPrior7dKg,
    sampleCount: upToTarget.length,
  };
}

/** Interval union for overlapping HealthKit sleep samples (e.g. Apple Watch + iPhone)
 *  so dual-tracked sleep periods are never double-counted. */
export function mergeSleepIntervals(intervals: readonly SleepInterval[]): number {
  const valid = intervals
    .filter((i) => Number.isFinite(i.startMs) && Number.isFinite(i.endMs) && i.endMs > i.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  if (valid.length === 0) return 0;

  let mergedStart = valid[0].startMs;
  let mergedEnd = valid[0].endMs;
  let totalMs = 0;

  for (let i = 1; i < valid.length; i += 1) {
    const cur = valid[i];
    if (cur.startMs <= mergedEnd) {
      mergedEnd = Math.max(mergedEnd, cur.endMs);
    } else {
      totalMs += mergedEnd - mergedStart;
      mergedStart = cur.startMs;
      mergedEnd = cur.endMs;
    }
  }
  totalMs += mergedEnd - mergedStart;
  return Math.round(totalMs / 60_000);
}

export function formatSleepDuration(minutes: number | null | undefined): string {
  if (minutes == null || !Number.isFinite(minutes) || minutes <= 0) return "—";
  const rounded = Math.round(minutes);
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hours === 0) return `${mins}m`;
  return `${hours}h ${mins}m`;
}

export function sanitizeDayContextMap(raw: unknown): Record<string, DayContextTag[]> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, DayContextTag[]> = {};
  for (const [dateKey, tags] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !Array.isArray(tags)) continue;
    const valid = [...new Set(tags.filter((t): t is DayContextTag => typeof t === "string" && VALID_TAGS.has(t as DayContextTag)))];
    if (valid.length > 0) out[dateKey] = valid;
  }
  return out;
}

export function loadDayContextMap(): Record<string, DayContextTag[]> {
  const s = storage();
  if (!s) return {};
  try {
    return sanitizeDayContextMap(JSON.parse(s.getItem(DAY_CONTEXT_STORAGE_KEY) ?? "{}"));
  } catch {
    return {};
  }
}

export function getDayContextTags(dateKey: string): DayContextTag[] {
  return loadDayContextMap()[dateKey] ?? [];
}

function writeDayContextMap(map: Record<string, DayContextTag[]>): boolean {
  const s = storage();
  if (!s) return false;
  try {
    s.setItem(DAY_CONTEXT_STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(new Event(BODY_METRICS_EVENT));
    return true;
  } catch {
    return false;
  }
}

export function toggleDayContextTag(dateKey: string, tag: DayContextTag): DayContextTag[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !VALID_TAGS.has(tag)) return [];
  const map = loadDayContextMap();
  const current = map[dateKey] ?? [];
  const next = current.includes(tag) ? current.filter((t) => t !== tag) : [...current, tag];
  if (next.length > 0) map[dateKey] = next;
  else delete map[dateKey];
  writeDayContextMap(map);
  return next;
}

export function replaceDayContextMap(raw: unknown): boolean {
  return writeDayContextMap(sanitizeDayContextMap(raw));
}

/* ── Sleep stages ───────────────────────────────────────────────────────── */

export type SleepStageId = "deep" | "rem" | "core" | "awake";

/** Top to bottom as Apple Health draws them. */
export const SLEEP_STAGE_ORDER: readonly SleepStageId[] = ["awake", "rem", "core", "deep"];

export const SLEEP_STAGE_LABELS: Record<SleepStageId, string> = {
  awake: "Awake",
  rem: "REM",
  core: "Core",
  deep: "Deep",
};

/** When two sources claim the same minute, the more specific one wins:
 *  a staged sample beats the unstaged "asleep" value another source writes
 *  over the whole night. Deep > REM > Core > Awake > unstaged. */
const STAGE_PRIORITY: readonly AppleHealthSleepStage[] = ["deep", "rem", "core", "awake", "unspecified"];

export interface ResolvedSleepSegment {
  stage: AppleHealthSleepStage;
  startMs: number;
  endMs: number;
}

export interface SleepStageSummary {
  /** Non-overlapping, time-ordered segments. */
  segments: ResolvedSleepSegment[];
  startMs: number;
  endMs: number;
  /** Whole minutes in each stage; `unspecified` is asleep with no stage. */
  minutes: Record<AppleHealthSleepStage, number>;
  /** True when at least one real stage (Deep, REM, Core or Awake) was reported. */
  staged: boolean;
}

/** Resolve overlapping HealthKit sleep samples into one timeline.
 *
 *  Apple Watch and iPhone (or a third-party app) can both report the same
 *  night, so samples overlap. Each instant takes the highest-priority stage
 *  reported for it, so the stage minutes never add up to more than the time
 *  between the first and last sample. Null when nothing readable is left. */
export function resolveSleepStages(raw: readonly AppleHealthSleepSegment[]): SleepStageSummary | null {
  const valid = raw.filter(
    (s) => Number.isFinite(s.startMs) && Number.isFinite(s.endMs) && s.endMs > s.startMs && STAGE_PRIORITY.includes(s.stage),
  );
  if (valid.length === 0) return null;

  const cuts = [...new Set(valid.flatMap((s) => [s.startMs, s.endMs]))].sort((a, b) => a - b);
  const segments: ResolvedSleepSegment[] = [];
  for (let i = 0; i < cuts.length - 1; i += 1) {
    const from = cuts[i];
    const to = cuts[i + 1];
    let best = -1;
    for (const s of valid) {
      if (s.startMs <= from && s.endMs >= to) {
        const rank = STAGE_PRIORITY.indexOf(s.stage);
        if (best === -1 || rank < best) best = rank;
      }
    }
    if (best === -1) continue; // a gap between samples is not sleep
    const stage = STAGE_PRIORITY[best];
    const last = segments[segments.length - 1];
    if (last && last.stage === stage && last.endMs === from) last.endMs = to;
    else segments.push({ stage, startMs: from, endMs: to });
  }
  if (segments.length === 0) return null;

  const ms: Record<AppleHealthSleepStage, number> = { deep: 0, rem: 0, core: 0, awake: 0, unspecified: 0 };
  for (const seg of segments) ms[seg.stage] += seg.endMs - seg.startMs;
  const minutes = {
    deep: Math.round(ms.deep / 60_000),
    rem: Math.round(ms.rem / 60_000),
    core: Math.round(ms.core / 60_000),
    awake: Math.round(ms.awake / 60_000),
    unspecified: Math.round(ms.unspecified / 60_000),
  };
  return {
    segments,
    startMs: segments[0].startMs,
    endMs: segments[segments.length - 1].endMs,
    minutes,
    staged: minutes.deep + minutes.rem + minutes.core + minutes.awake > 0,
  };
}

/* ── Weekly weight summary ──────────────────────────────────────────────── */

export interface WeeklyWeightSummary {
  /** Monday of the summarised week. */
  weekStart: string;
  /** Sunday of the summarised week (the selected day). */
  weekEnd: string;
  avgKg: number;
  /** Days with a reading in the week. */
  readings: number;
  /** This week's average minus the previous Monday-Sunday week's, or null. */
  deltaVsPriorWeekKg: number | null;
}

function dayOfWeek(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(y, m - 1, d).getDay();
}

/** Monday of the calendar week holding `dateKey` (weeks run Monday to Sunday). */
export function weekStartKey(dateKey: string): string {
  const dow = dayOfWeek(dateKey);
  return addDays(dateKey, dow === 0 ? -6 : 1 - dow);
}

/** Whether `dateKey` is the last day (Sunday) of a Monday-based week. */
export function isWeekEnd(dateKey: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(dateKey) && dayOfWeek(dateKey) === 0;
}

/** The week-end weight summary, shown on the week's last day only.
 *
 *  Null on any other day and null when the week has no reading: a summary is
 *  never made from nothing. The average is over the days with a reading. */
export function computeWeeklyWeightSummary(
  series: readonly MergedWeightPoint[],
  dateKey: string,
): WeeklyWeightSummary | null {
  if (!isWeekEnd(dateKey)) return null;
  const weekStart = weekStartKey(dateKey);
  const inWeek = (from: string, to: string) => series.filter((pt) => pt.date >= from && pt.date <= to);
  const avg = (list: readonly MergedWeightPoint[]): number | null =>
    list.length === 0 ? null : list.reduce((acc, pt) => acc + pt.kg, 0) / list.length;

  const current = inWeek(weekStart, dateKey);
  const avgKg = avg(current);
  if (avgKg == null) return null;
  const priorStart = addDays(weekStart, -7);
  const priorAvg = avg(inWeek(priorStart, addDays(weekStart, -1)));
  return {
    weekStart,
    weekEnd: dateKey,
    avgKg: Math.round(avgKg * 100) / 100,
    readings: current.length,
    deltaVsPriorWeekKg: priorAvg == null ? null : Math.round((avgKg - priorAvg) * 100) / 100,
  };
}
