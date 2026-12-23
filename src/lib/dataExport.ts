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
import { computeTotals, scaleFood } from "./nutrition";
import { cleanProfile, type NutritionProfile } from "./nutrientReference";
import {
  sanitizePersistedState,
  type CustomFood,
  type CustomRecipe,
  type DiaryEntry,
  type PersistedState,
} from "./storage";
import { formatDate, msg, t } from "../i18n";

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

/* ------------------------------------------------------------------ ranges */

export type ExportRangePreset = "7d" | "30d" | "90d" | "all";

export const EXPORT_RANGE_PRESETS: ReadonlyArray<{
  id: ExportRangePreset;
  label: string;
  /** Days in the range, including today. Null for "all". */
  days: number | null;
}> = [
  { id: "7d", label: msg("Last 7 days"), days: 7 },
  { id: "30d", label: msg("Last 30 days"), days: 30 },
  { id: "90d", label: msg("Last 90 days"), days: 90 },
  { id: "all", label: msg("All time"), days: null },
];

export interface ExportDateRange {
  preset: ExportRangePreset;
  /** First included day (YYYY-MM-DD), or null when every day is included. */
  startDate: string | null;
  /** Last included day (YYYY-MM-DD). */
  endDate: string;
}

/** The date span a preset covers: the last N days ending on `today` (inclusive). */
export function resolveExportRange(preset: ExportRangePreset, today: string = todayKey()): ExportDateRange {
  const option = EXPORT_RANGE_PRESETS.find((p) => p.id === preset) ?? EXPORT_RANGE_PRESETS[EXPORT_RANGE_PRESETS.length - 1];
  return {
    preset: option.id,
    startDate: option.days == null ? null : addDays(today, -(option.days - 1)),
    endDate: today,
  };
}

function formatRangeDay(key: string, withYear: boolean): string {
  const [y, m, d] = key.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return formatDate(date, withYear ? { month: "short", day: "numeric", year: "numeric" } : { month: "short", day: "numeric" });
}

/** "Nov 15 – Dec 14" for a dated range, "All time" for an open one. Years are
 *  shown only when the range crosses a year boundary. */
export function formatExportRange(range: ExportDateRange): string {
  if (!range.startDate) return t("All time");
  const withYear = range.startDate.slice(0, 4) !== range.endDate.slice(0, 4);
  return `${formatRangeDay(range.startDate, withYear)} – ${formatRangeDay(range.endDate, withYear)}`;
}

export function formatExportRangeLabel(preset: ExportRangePreset, today: string = todayKey()): string {
  return formatExportRange(resolveExportRange(preset, today));
}

export function exportCsvFilename(preset: ExportRangePreset, today: string = todayKey()): string {
  return preset === "all" ? `mike-diary-all-${today}.csv` : `mike-diary-last-${preset}-${today}.csv`;
}

/* ------------------------------------------------------------------ include */

export type ExportIncludeId = "food-diary" | "daily-totals" | "nutrients" | "weight" | "meals-and-my-foods";

export const EXPORT_INCLUDE_IDS: readonly ExportIncludeId[] = [
  "food-diary",
  "daily-totals",
  "nutrients",
  "weight",
  "meals-and-my-foods",
];

/** The design's starting selection: everything on except Weight ("4 of 5"). */
export const DEFAULT_EXPORT_INCLUDE: readonly ExportIncludeId[] = [
  "food-diary",
  "daily-totals",
  "nutrients",
  "meals-and-my-foods",
];

export function exportIncludeCount(selected: Iterable<ExportIncludeId>): number {
  const set = new Set(selected);
  return EXPORT_INCLUDE_IDS.filter((id) => set.has(id)).length;
}

/** The quiet count beside "Include": "4 of 5". */
export function formatExportIncludeCount(selected: Iterable<ExportIncludeId>): string {
  return t("{count} of {total}", { count: exportIncludeCount(selected), total: EXPORT_INCLUDE_IDS.length });
}

/** Toggles one item, returning the selection in checklist order. */
export function toggleExportInclude(
  selected: readonly ExportIncludeId[],
  id: ExportIncludeId,
): ExportIncludeId[] {
  const set = new Set<ExportIncludeId>(selected);
  if (set.has(id)) set.delete(id);
  else set.add(id);
  return EXPORT_INCLUDE_IDS.filter((item) => set.has(item));
}

interface NutrientColumn {
  id: NutrientId;
  col: string;
}

/** Energy and the macros always stay; the vitamin/mineral/electrolyte columns
 *  are added only when Nutrients is included. */
function nutrientColumns(includeNutrients: boolean): NutrientColumn[] {
  const primary: NutrientColumn[] = PRIMARY_EXPORT_IDS.map((id) => ({
    id,
    col:
      id === "energy"
        ? "energy_kcal"
        : id === "protein"
          ? "protein_g"
          : id === "carbohydrates"
            ? "carbohydrates_g"
            : id === "totalFat"
              ? "total_fat_g"
              : "fiber_g",
  }));
  if (!includeNutrients) return primary;
  return [
    ...primary,
    ...EXTRA_EXPORT_NUTRIENTS.map((n) => ({ id: n.id, col: columnNameForNutrient(n.id, n.unit) })),
  ];
}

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
  /** Legacy range switch. Ignored when `rangePreset` is given. */
  range?: "30d" | "all";
  /** One of the Export screen's presets (Last 7/30/90 days, All time). */
  rangePreset?: ExportRangePreset;
  today?: string;
  /** The person's meals, for the `meal_name` column (default: this device's config). */
  meals?: MealConfig;
  /**
   * Which sections the spreadsheet carries. Omit it for the original export:
   * the food diary alone, with every nutrient column. When given, sections
   * appear in checklist order (food diary, daily totals, weight, meals and my
   * foods), each with its own header row, separated by a blank line.
   * "nutrients" is a column switch, not a section: it adds the
   * vitamin/mineral/electrolyte columns to whichever sections are present
   * (energy and the macros always stay). Selected on its own it exports the
   * food diary with those columns, so the file is never empty.
   */
  include?: readonly ExportIncludeId[];
  /** Manual weigh-ins for the Weight section, filtered to the range. */
  weightLog?: readonly ManualWeightEntry[];
  /** The person's own foods, for the "Meals and my foods" section. */
  customFoods?: readonly CustomFood[];
  /** Saved meals, for the "Meals and my foods" section. */
  customRecipes?: readonly CustomRecipe[];
}

/** Generate an RFC-4180 CSV spreadsheet of diary rows with scaled nutrients. `meal` is the stable meal id; `meal_name` is the
 *  person's name for it at export time ("Other meal" for an id this device does not know).
 *  Null nutrients stay blank (empty string), never coerced to 0.
 *
 *  Without `include` this is the original export, unchanged: one food-diary
 *  section with every nutrient column. With `include`, the selected sections
 *  (food diary, daily totals, weight, meals and my foods) are written in
 *  checklist order, each with its own header row, separated by a blank line. */
export function buildDiaryCsv(
  diary: readonly DiaryEntry[],
  getFood: (id: string) => Food | undefined,
  options: BuildDiaryCsvOptions = {},
): string {
  const today = options.today ?? todayKey();
  const meals = options.meals ?? getMealConfig();
  const resolved = options.rangePreset ? resolveExportRange(options.rangePreset, today) : null;
  const startDate = resolved ? resolved.startDate : options.range === "30d" ? addDays(today, -29) : null;
  const endDate = resolved ? resolved.endDate : today;
  // The legacy "all" range never cut future-dated rows; a preset range ends today.
  const applyEnd = resolved != null || startDate != null;

  const filtered = diary
    .filter((entry) => (!startDate || entry.date >= startDate) && (!applyEnd || entry.date <= endDate))
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || (a.addedAt ?? 0) - (b.addedAt ?? 0));

  const hasInclude = options.include !== undefined;
  const selected = new Set<ExportIncludeId>(hasInclude ? options.include : ["food-diary", "nutrients"]);
  if (hasInclude && selected.size === 0) return "";
  const cols = nutrientColumns(selected.has("nutrients"));
  // Nutrients is a column switch, not a section: on its own it still exports
  // the food diary (with the nutrient columns), so the file is never empty.
  const nutrientsOnly = hasInclude && selected.size === 1 && selected.has("nutrients");

  const sections: string[][] = [];
  if (selected.has("food-diary") || nutrientsOnly) {
    sections.push(foodDiarySectionLines(filtered, getFood, meals, cols));
  }
  if (selected.has("daily-totals")) {
    sections.push(dailyTotalsSectionLines(filtered, getFood, cols));
  }
  if (selected.has("weight")) {
    sections.push(weightSectionLines(options.weightLog ?? [], startDate, endDate, applyEnd));
  }
  if (selected.has("meals-and-my-foods")) {
    sections.push(
      mealsAndFoodsSectionLines(options.customFoods ?? [], options.customRecipes ?? [], getFood, cols),
    );
  }
  if (sections.length === 0) return "";

  return `${sections.map((lines) => lines.join("\r\n")).join("\r\n\r\n")}\r\n`;
}

function foodDiarySectionLines(
  entries: readonly DiaryEntry[],
  getFood: (id: string) => Food | undefined,
  meals: MealConfig,
  cols: readonly NutrientColumn[],
): string[] {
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
    ...cols.map((c) => c.col),
  ];
  const lines: string[] = [headers.join(",")];
  for (const entry of entries) {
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
      ...cols.map((c) => (scaled ? scaled[c.id] ?? null : null)),
    ];
    lines.push(row.map(csvCell).join(","));
  }
  return lines;
}

/** One row per logged day in the range, with the day's totals. A nutrient no
 *  entry that day reported stays blank, never 0. */
function dailyTotalsSectionLines(
  entries: readonly DiaryEntry[],
  getFood: (id: string) => Food | undefined,
  cols: readonly NutrientColumn[],
): string[] {
  const byDate = new Map<string, DiaryEntry[]>();
  for (const entry of entries) {
    const day = byDate.get(entry.date) ?? [];
    day.push(entry);
    byDate.set(entry.date, day);
  }
  const lines: string[] = [["date", "entries", ...cols.map((c) => c.col)].join(",")];
  for (const date of [...byDate.keys()].sort()) {
    const dayEntries = byDate.get(date) ?? [];
    const totals = computeTotals(dayEntries, getFood).totals;
    const row: Array<string | number | null | undefined> = [
      date,
      dayEntries.length,
      ...cols.map((c) => totals[c.id].sum),
    ];
    lines.push(row.map(csvCell).join(","));
  }
  return lines;
}

function weightSectionLines(
  weightLog: readonly ManualWeightEntry[],
  startDate: string | null,
  endDate: string,
  applyEnd: boolean,
): string[] {
  const inRange = weightLog
    .filter(
      (entry) =>
        (!startDate || entry.date >= startDate) && (!applyEnd || entry.date <= endDate),
    )
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.recordedAt.localeCompare(b.recordedAt));
  const lines: string[] = [["date", "weight_kg", "recorded_at"].join(",")];
  for (const entry of inRange) {
    lines.push([entry.date, entry.kg, entry.recordedAt].map(csvCell).join(","));
  }
  return lines;
}

/** My foods at their label serving, then saved meals per serving (the recipe's
 *  ingredient totals divided by its servings). */
function mealsAndFoodsSectionLines(
  customFoods: readonly CustomFood[],
  customRecipes: readonly CustomRecipe[],
  getFood: (id: string) => Food | undefined,
  cols: readonly NutrientColumn[],
): string[] {
  const headers = [
    "type",
    "name",
    "brand",
    "serving_grams",
    "serving_label",
    "servings",
    "ingredients",
    ...cols.map((c) => c.col),
  ];
  const lines: string[] = [headers.join(",")];
  for (const custom of customFoods) {
    const food = getFood(custom.id);
    const scaled = food ? scaleFood(food, custom.servingGrams) : null;
    const row: Array<string | number | null | undefined> = [
      "Custom food",
      custom.name,
      custom.brand ?? "",
      custom.servingGrams,
      custom.servingLabel,
      "",
      "",
      ...cols.map((c) => (scaled ? scaled[c.id] ?? null : (custom.perServing[c.id] ?? null))),
    ];
    lines.push(row.map(csvCell).join(","));
  }
  for (const recipe of customRecipes) {
    const servings = recipe.servings > 0 ? recipe.servings : 1;
    const totalGrams = recipe.ingredients.reduce((sum, ing) => sum + ing.grams, 0);
    // Sum the known ingredient contributions per nutrient; a nutrient no
    // resolved ingredient reported stays blank, never 0.
    const sums = new Map<NutrientId, number>();
    for (const ing of recipe.ingredients) {
      const food = getFood(ing.foodId);
      if (!food) continue;
      const scaled = scaleFood(food, ing.grams);
      for (const c of cols) {
        const v = scaled[c.id];
        if (v != null) sums.set(c.id, (sums.get(c.id) ?? 0) + v);
      }
    }
    const ingredients = recipe.ingredients
      .map((ing) => {
        const logged = loggedAmountOf(ing);
        return `${ing.name} (${logged.amount} ${logged.unit})`;
      })
      .join("; ");
    const row: Array<string | number | null | undefined> = [
      "Saved meal",
      recipe.name,
      "",
      // A cooked weight is what the meal actually weighs on the plate.
      (recipe.cookedGrams ?? totalGrams) / servings,
      "",
      recipe.servings,
      ingredients,
      ...cols.map((c) => {
        const sum = sums.get(c.id);
        return sum == null ? null : sum / servings;
      }),
    ];
    lines.push(row.map(csvCell).join(","));
  }
  return lines;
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
    return { ok: false, error: t("That file isn’t valid JSON.") };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: t("This file doesn’t look like a Mike backup.") };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.app !== "mike") {
    return { ok: false, error: t("This backup file wasn’t created by Mike.") };
  }
  if (obj.schemaVersion !== 1) {
    return { ok: false, error: t("This backup uses a newer format version than this copy of Mike supports.") };
  }

  const sanitizedState = sanitizePersistedState(obj.state);
  if (!sanitizedState) {
    return { ok: false, error: t("The diary data inside this backup file is missing or damaged.") };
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
