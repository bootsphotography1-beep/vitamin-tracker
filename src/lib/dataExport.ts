import { newRecords } from "./train/progress";
import type { Food } from "../data/foodTypes";
import { loggedAmountOf } from "./loggedAmount";
import { NUTRIENTS, type NutrientId } from "../data/nutrients";
import {
  sanitizeDayContextMap,
  sanitizeManualWeightEntries,
  type DayContextTag,
  type ManualWeightEntry,
} from "./bodyMetrics";
import { addDays, normalizeCutoffHour, todayKey } from "./dates";
import { formatLogTime } from "./format";
import { getMealConfig, mealName, type MealConfig } from "./diaryMeals";
import { scaleFood } from "./nutrition";
import { cleanProfile, type NutritionProfile } from "./nutrientReference";
import { sanitizePersistedState, type DiaryEntry, type PersistedState } from "./storage";

const PRIMARY_EXPORT_IDS: readonly NutrientId[] = [
  "energy",
  "protein",
  "carbohydrates",
  "totalFat",
  "fiber",
];

const EXTRA_EXPORT_NUTRIENTS = NUTRIENTS.filter(
  (n) => !PRIMARY_EXPORT_IDS.includes(n.id),
);

function csvCell(value: string | number | null | undefined): string {
  if (value == null) return "";
  const text = typeof value === "number" ? (Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : "") : value;
  if (text === "") return "";
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function unitSuffix(unit: string): string {
  return unit.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

function columnNameForNutrient(id: NutrientId, unit: string): string {
  if (id === "energy") return "energy_kcal";
  if (id === "totalFat") return "total_fat_g";
  const snake = id.replace(/([A-Z])/g, "_$1").toLowerCase();
  return `${snake}_${unitSuffix(unit)}`;
}

export interface BuildDiaryCsvOptions {
  range?: "30d" | "all";
  today?: string;
  /** The person's meals, for the `meal_name` column (default: this device's config). */
  meals?: MealConfig;
}

/** Generate an RFC-4180 CSV spreadsheet of diary rows with scaled nutrients. `meal` is the stable meal id; `meal_name` is the
 *  person's name for it at export time ("Other meal" for an id this device does not know).
 *  Null nutrients stay blank (empty string), never coerced to 0. */
export function buildDiaryCsv(
  diary: readonly DiaryEntry[],
  getFood: (id: string) => Food | undefined,
  options: BuildDiaryCsvOptions = {},
): string {
  const range = options.range ?? "all";
  const today = options.today ?? todayKey();
  const meals = options.meals ?? getMealConfig();
  const minDate = range === "30d" ? addDays(today, -29) : null;

  const filtered = diary
    .filter((entry) => !minDate || (entry.date >= minDate && entry.date <= today))
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || (a.addedAt ?? 0) - (b.addedAt ?? 0));

  const nutrientCols: Array<{ id: NutrientId; col: string }> = [
    ...PRIMARY_EXPORT_IDS.map((id) => ({
      id,
      col: id === "energy"
        ? "energy_kcal"
        : id === "protein"
          ? "protein_g"
          : id === "carbohydrates"
            ? "carbohydrates_g"
            : id === "totalFat"
              ? "total_fat_g"
              : "fiber_g",
    })),
    ...EXTRA_EXPORT_NUTRIENTS.map((n) => ({ id: n.id, col: columnNameForNutrient(n.id, n.unit) })),
  ];

  const headers = [
    "date",
    "time",
    "meal",
    "meal_name",
    "food_name",
    "brand",
    "source",
    // `grams` stays the nutrition basis (compatible with earlier exports); amount + unit are what was logged.
    "grams",
    "amount",
    "unit",
    ...nutrientCols.map((c) => c.col),
  ];

  const lines: string[] = [headers.join(",")];

  for (const entry of filtered) {
    const food = getFood(entry.foodId);
    const scaled = food ? scaleFood(food, entry.grams) : null;
    const logged = loggedAmountOf(entry);
    const timeStr = entry.addedAt ? formatLogTime(entry.addedAt) ?? "" : "";
    const row: Array<string | number | null | undefined> = [
      entry.date,
      timeStr,
      entry.meal,
      mealName(meals, entry.meal),
      food?.name ?? entry.name,
      food?.brand ?? "",
      food?.source ?? "",
      entry.grams,
      logged.amount,
      logged.unit,
      ...nutrientCols.map((c) => (scaled ? scaled[c.id] ?? null : null)),
    ];
    lines.push(row.map(csvCell).join(","));
  }

  return `${lines.join("\r\n")}\r\n`;
}

export interface MikeBackupPayload {
  schemaVersion: 1;
  exportedAt: string;
  app: "mike";
  state: PersistedState;
  profile?: NutritionProfile;
  weightLog: ManualWeightEntry[];
  dayContext: Record<string, DayContextTag[]>;
  dayCutoffHour?: number;
}

export interface BackupCounts {
  diaryEntries: number;
  customFoods: number;
  customRecipes: number;
  weightEntries: number;
  dayContextDays: number;
}

export function buildBackupJson(
  state: PersistedState,
  profile: NutritionProfile,
  bodyMetrics: {
    weightLog: readonly ManualWeightEntry[];
    dayContext: Record<string, DayContextTag[]>;
    dayCutoffHour?: number;
  },
): string {
  const payload: MikeBackupPayload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    app: "mike",
    state: sanitizePersistedState(state) ?? state,
    profile: cleanProfile(profile),
    weightLog: [...bodyMetrics.weightLog],
    dayContext: { ...bodyMetrics.dayContext },
    ...(bodyMetrics.dayCutoffHour != null
      ? { dayCutoffHour: normalizeCutoffHour(bodyMetrics.dayCutoffHour) }
      : {}),
  };
  return JSON.stringify(payload, null, 2);
}

export type ParseBackupOutcome =
  | { ok: true; backup: MikeBackupPayload; counts: BackupCounts }
  | { ok: false; error: string };

export function parseBackupJson(rawText: string): ParseBackupOutcome {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: "That file isn’t valid JSON." };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "This file doesn’t look like a Mike backup." };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.app !== "mike") {
    return { ok: false, error: "This backup file wasn’t created by Mike." };
  }
  if (obj.schemaVersion !== 1) {
    return { ok: false, error: "This backup uses a newer format version than this copy of Mike supports." };
  }

  const sanitizedState = sanitizePersistedState(obj.state);
  if (!sanitizedState) {
    return { ok: false, error: "The diary data inside this backup file is missing or damaged." };
  }

  const profile =
    obj.profile && typeof obj.profile === "object" && !Array.isArray(obj.profile)
      ? cleanProfile(obj.profile)
      : undefined;
  const weightLog = sanitizeManualWeightEntries(obj.weightLog);
  const dayContext = sanitizeDayContextMap(obj.dayContext);
  const dayCutoffHour =
    obj.dayCutoffHour !== undefined ? normalizeCutoffHour(obj.dayCutoffHour) : undefined;

  const backup: MikeBackupPayload = {
    schemaVersion: 1,
    exportedAt: typeof obj.exportedAt === "string" ? obj.exportedAt : new Date().toISOString(),
    app: "mike",
    state: sanitizedState,
    ...(profile ? { profile } : {}),
    weightLog,
    dayContext,
    ...(dayCutoffHour != null ? { dayCutoffHour } : {}),
  };

  const counts: BackupCounts = {
    diaryEntries: sanitizedState.diary.length,
    customFoods: sanitizedState.customFoods.length,
    customRecipes: sanitizedState.customRecipes?.length ?? 0,
    weightEntries: weightLog.length,
    dayContextDays: Object.keys(dayContext).length,
  };

  return { ok: true, backup, counts };
}

/** Explicit local export only. Never include drafts, chats or food records. */
export function buildWorkoutExport(data: import("./train/workout").Training, csv: boolean) {
  const {sessions,planId,day}=data;
  const records=sessions.flatMap((s,i)=>newRecords(s,sessions.slice(0,i)).map(r=>({...r,sessionId:s.id})));
  if (!csv) return JSON.stringify({sessions,records,enrollment:{planId,day}},null,2);
  const rows: (string|number|undefined)[][] = [
    ["program","next_day","date","session","exercise","kind","weight","unit","reps","records","notes"]
  ];
  for (const s of sessions) for (const l of s.exercises) for (const r of l.sets) {
    const bests=records.filter(b=>b.sessionId===s.id && b.set.id===r.id).map(b=>b.basis+"="+b.value+" kg");
    rows.push([s.programId,undefined,s.date,s.id,l.exerciseId,r.kind,r.load?.amount,r.load?.unit,r.reps,bests.join(" "),l.note]);
  }
  rows.push([planId,day+1]);
  return rows.map(row=>row.map(v=>csvCell(typeof v==="string" && /^[=+@\-\t\r]/.test(v)?"'"+v:v)).join(",")).join("\r\n");
}
