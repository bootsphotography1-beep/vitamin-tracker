/** Body weight, sleep duration, and day-context helpers (WS 11).
 *  Every storage read is defensive so malformed payloads degrade to empty.
 *  Weights remain in kg on disk and format into the user's lb/kg choice on read. */

import { addDays } from "./dates";

export const WEIGHT_LOG_STORAGE_KEY = "bloom:weight-log:v1";
export const DAY_CONTEXT_STORAGE_KEY = "bloom:day-context:v1";
export const BODY_METRICS_EVENT = "mike:body-metrics-changed";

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
      !Number.isFinite(rec.kg) ||
      rec.kg <= 15 ||
      rec.kg > 450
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

export function saveManualWeightEntry(date: string, kg: number, now = new Date()): ManualWeightEntry | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(kg) || kg <= 15 || kg > 450) return null;
  const entry: ManualWeightEntry = {
    id: `wt-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    date,
    kg: Math.round(kg * 100) / 100,
    recordedAt: now.toISOString(),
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
    if (!/^\d{4}-\d{2}-\d{2}$/.test(h.date) || !Number.isFinite(h.kg) || h.kg <= 15) continue;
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
