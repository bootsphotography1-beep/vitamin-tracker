/** Blood glucose: units, summaries and meal alignment for the Glucose card and
 *  page (research and owner decisions: vault notes
 *  projects/native-apps/vitamin-tracker/sessions/2026-12-08-glucose-*.md).
 *
 *  Pure, apart from the unit preference in localStorage. Readings come from
 *  `readAppleHealthGlucoseReadings` and are always mg/dL here; the display
 *  unit is applied at the edge.
 *
 *  What this module will NOT do, on purpose: alerts, "high/low" warnings,
 *  dosing, diagnosis, estimated A1C, or any guess between two readings. The
 *  words it produces describe readings ("above the reference range"), never
 *  the person. Nothing here is sent anywhere (the AI coach is blind to glucose). */

import type { AppleHealthGlucoseDay, AppleHealthGlucoseSample } from "./appleHealth";
import type { DiaryEntry } from "./storage";
import type { MealId } from "./diaryMeals";
import { regionOverride } from "./region";
import { t } from "../i18n";

export type GlucoseUnit = "mg/dL" | "mmol/L";

export const GLUCOSE_UNIT_KEY = "mike:glucose-unit:v1";
export const GLUCOSE_UNIT_EVENT = "mike:glucose-unit-changed";

/** mg/dL per mmol/L, from glucose's molar mass (180.156 g/mol). */
export const MG_DL_PER_MMOL_L = 18.0156;

/** The common adult reference range for time in range (international
 *  consensus: 70–180 mg/dL, 3.9–10.0 mmol/L). Shown as a reference, not a goal. */
export const GLUCOSE_RANGE_MG_DL = { low: 70, high: 180 } as const;

/** How long after a meal is looked at, and how far before it a starting reading may be. */
export const MEAL_WINDOW_MS = 2 * 60 * 60_000;
export const MEAL_BASELINE_MS = 30 * 60_000;
/** Fewest readings after a meal before a rise is reported. */
export const MEAL_MIN_READINGS = 3;

/** Regions that mostly read glucose in mmol/L. Everyone else starts on mg/dL;
 *  either way the person can switch on the Glucose page. */
const MMOL_REGIONS = new Set([
  "GB", "IE", "CA", "AU", "NZ", "ZA", "CN", "HK", "SG", "MY", "NO", "SE", "DK", "FI", "IS",
  "NL", "CZ", "SK", "EE", "LV", "LT", "RU", "UA", "KZ", "HR", "SI", "CH",
]);

function localeRegion(): string | null {
  try {
    const locale = typeof navigator !== "undefined" ? navigator.language : "";
    const region = new Intl.Locale(locale || "en-US").maximize().region;
    return region ?? null;
  } catch {
    return null;
  }
}

/** The default display unit: the manual region override when one is set,
 *  otherwise exactly the device locale detection as before. A stored unit
 *  (loadGlucoseUnit) always wins over both. */
export function defaultGlucoseUnit(region: string | null = regionOverride() ?? localeRegion()): GlucoseUnit {
  return region && MMOL_REGIONS.has(region.toUpperCase()) ? "mmol/L" : "mg/dL";
}

export function loadGlucoseUnit(): GlucoseUnit {
  try {
    const stored = window.localStorage.getItem(GLUCOSE_UNIT_KEY);
    if (stored === "mg/dL" || stored === "mmol/L") return stored;
  } catch {
    /* storage unavailable */
  }
  return defaultGlucoseUnit();
}

export function saveGlucoseUnit(unit: GlucoseUnit): void {
  try {
    window.localStorage.setItem(GLUCOSE_UNIT_KEY, unit);
  } catch {
    /* storage unavailable: the choice lasts this session */
  }
  try {
    window.dispatchEvent(new CustomEvent(GLUCOSE_UNIT_EVENT, { detail: unit }));
  } catch {
    /* no window */
  }
}

/** A mg/dL value in the display unit (not rounded). */
export function toUnit(mgDl: number, unit: GlucoseUnit): number {
  return unit === "mmol/L" ? mgDl / MG_DL_PER_MMOL_L : mgDl;
}

export function glucoseDecimals(unit: GlucoseUnit): number {
  return unit === "mmol/L" ? 1 : 0;
}

/** "112" or "6.2" (no unit). */
export function formatGlucose(mgDl: number, unit: GlucoseUnit): string {
  return toUnit(mgDl, unit).toFixed(glucoseDecimals(unit));
}

/** "+38" or "+2.1" for a change in mg/dL; "0" when it rounds to nothing. */
export function formatGlucoseChange(deltaMgDl: number, unit: GlucoseUnit): string {
  const text = toUnit(Math.abs(deltaMgDl), unit).toFixed(glucoseDecimals(unit));
  if (Number(text) === 0) return text;
  return `${deltaMgDl > 0 ? "+" : "−"}${text}`;
}

/** "70–180 mg/dL" or "3.9–10.0 mmol/L". */
export function formatRange(unit: GlucoseUnit): string {
  return `${formatGlucose(GLUCOSE_RANGE_MG_DL.low, unit)}–${formatGlucose(GLUCOSE_RANGE_MG_DL.high, unit)} ${unit}`;
}

// ---------- summaries ----------

export interface GlucoseSummary {
  readonly count: number;
  readonly averageMgDl: number | null;
  /** Coefficient of variation, percent (needs at least 3 readings). */
  readonly cvPercent: number | null;
  /** Shares of readings below / inside / above the reference range (sum to 1). */
  readonly below: number;
  readonly inRange: number;
  readonly above: number;
  readonly firstMs: number | null;
  readonly lastMs: number | null;
  /** Calendar days (local) that have at least one reading. */
  readonly daysWithReadings: number;
}

function localKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function summarizeGlucose(samples: readonly AppleHealthGlucoseSample[]): GlucoseSummary {
  const count = samples.length;
  if (count === 0) {
    return { count: 0, averageMgDl: null, cvPercent: null, below: 0, inRange: 0, above: 0, firstMs: null, lastMs: null, daysWithReadings: 0 };
  }
  let sum = 0;
  let below = 0;
  let above = 0;
  let firstMs = Infinity;
  let lastMs = -Infinity;
  const days = new Set<string>();
  for (const s of samples) {
    sum += s.mgDl;
    if (s.mgDl < GLUCOSE_RANGE_MG_DL.low) below += 1;
    else if (s.mgDl > GLUCOSE_RANGE_MG_DL.high) above += 1;
    if (s.tMs < firstMs) firstMs = s.tMs;
    if (s.tMs > lastMs) lastMs = s.tMs;
    days.add(localKey(s.tMs));
  }
  const mean = sum / count;
  let cvPercent: number | null = null;
  if (count >= 3 && mean > 0) {
    let sq = 0;
    for (const s of samples) sq += (s.mgDl - mean) ** 2;
    cvPercent = (Math.sqrt(sq / (count - 1)) / mean) * 100;
  }
  return {
    count,
    averageMgDl: mean,
    cvPercent,
    below: below / count,
    inRange: (count - below - above) / count,
    above: above / count,
    firstMs,
    lastMs,
    daysWithReadings: days.size,
  };
}

/** "Just now", "12 min ago", "3 h ago", "2 days ago". */
export function formatAgo(thenMs: number, nowMs: number = Date.now()): string {
  const mins = Math.max(0, Math.round((nowMs - thenMs) / 60_000));
  if (mins < 2) return t("just now");
  if (mins < 60) return t("{mins} min ago", { mins });
  const hours = Math.round(mins / 60);
  if (hours < 48) return t("{hours} h ago", { hours });
  const days = Math.round(hours / 24);
  return t("{days, plural, one {# day} other {# days}} ago", { days });
}

/** Readings within one local day [start, end). */
export function dayBounds(dateKey: string): { startMs: number; endMs: number } {
  const [y, m, d] = dateKey.split("-").map(Number);
  const start = new Date(y, m - 1, d).getTime();
  const end = new Date(y, m - 1, d + 1).getTime();
  return { startMs: start, endMs: end };
}

/** The daily summaries as chart points in the display unit. */
export function dailyAveragePoints(days: readonly AppleHealthGlucoseDay[], unit: GlucoseUnit): { date: string; value: number }[] {
  return days.map((d) => ({ date: d.date, value: Number(toUnit(d.avgMgDl, unit).toFixed(glucoseDecimals(unit) + 1)) }));
}

// ---------- meals ----------

export interface MealGlucose {
  readonly meal: MealId;
  /** When the meal was logged as eaten (earliest entry in that meal). */
  readonly timeMs: number;
  readonly carbsG: number | null;
  /** Reading at or just before the meal, when there is one. */
  readonly baselineMgDl: number | null;
  /** Highest reading in the two hours after. */
  readonly peakMgDl: number | null;
  readonly peakMs: number | null;
  /** peak − baseline, only when both exist and enough readings followed. */
  readonly riseMgDl: number | null;
  readonly readingsAfter: number;
}

/** One marker per meal slot on `dateKey`, timed by its earliest entry. Entries
 *  whose time is not on that day (logged later for an earlier day) are left
 *  out, so a marker never sits at the wrong time. */
export function mealMarkers(
  entries: readonly DiaryEntry[],
  dateKey: string,
  carbsOf: (entry: DiaryEntry) => number | null,
): { meal: MealId; timeMs: number; carbsG: number | null }[] {
  const { startMs, endMs } = dayBounds(dateKey);
  const byMeal = new Map<MealId, { timeMs: number; carbs: number; carbsKnown: boolean }>();
  for (const e of entries) {
    if (e.date !== dateKey || !Number.isFinite(e.addedAt) || e.addedAt < startMs || e.addedAt >= endMs) continue;
    const carbs = carbsOf(e);
    const prior = byMeal.get(e.meal);
    if (!prior) {
      byMeal.set(e.meal, { timeMs: e.addedAt, carbs: carbs ?? 0, carbsKnown: carbs !== null });
    } else {
      prior.timeMs = Math.min(prior.timeMs, e.addedAt);
      prior.carbs += carbs ?? 0;
      prior.carbsKnown = prior.carbsKnown && carbs !== null;
    }
  }
  return [...byMeal.entries()]
    .map(([meal, v]) => ({ meal, timeMs: v.timeMs, carbsG: v.carbsKnown ? Math.round(v.carbs) : null }))
    .sort((a, b) => a.timeMs - b.timeMs);
}

/** What the readings did in the two hours after each meal. Nothing is
 *  guessed: with too few readings, the rise stays null. */
export function mealGlucose(
  markers: readonly { meal: MealId; timeMs: number; carbsG: number | null }[],
  samples: readonly AppleHealthGlucoseSample[],
): MealGlucose[] {
  return markers.map((m) => {
    let baseline: AppleHealthGlucoseSample | null = null;
    let peak: AppleHealthGlucoseSample | null = null;
    let after = 0;
    for (const s of samples) {
      if (s.tMs <= m.timeMs && s.tMs >= m.timeMs - MEAL_BASELINE_MS) {
        if (!baseline || s.tMs > baseline.tMs) baseline = s;
      } else if (s.tMs > m.timeMs && s.tMs <= m.timeMs + MEAL_WINDOW_MS) {
        after += 1;
        if (!peak || s.mgDl > peak.mgDl) peak = s;
      }
    }
    const enough = after >= MEAL_MIN_READINGS;
    return {
      meal: m.meal,
      timeMs: m.timeMs,
      carbsG: m.carbsG,
      baselineMgDl: baseline?.mgDl ?? null,
      peakMgDl: enough && peak ? peak.mgDl : null,
      peakMs: enough && peak ? peak.tMs : null,
      riseMgDl: enough && peak && baseline ? peak.mgDl - baseline.mgDl : null,
      readingsAfter: after,
    };
  });
}
