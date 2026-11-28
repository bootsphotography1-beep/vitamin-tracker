import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import type { NutrientTotal } from "../lib/nutrition";
import type { NutritionProfile } from "../lib/nutrientReference";
import { estimateNutritionTargets, type NutritionTargets } from "../lib/nutritionTargets";
import { EM_DASH, formatAmountWithUnit, formatGroupedInteger, MACRO_ORDER } from "./macroTotalsModel";
import { buildProgressRow, type NutrientProgressRow, type ProgressStatus } from "./nutrientProgressModel";
import { resolveReference } from "./reference/referenceState";

/** The Diary's daily-nutrient console (Cronometer target-bar clarity × Mike
 *  open-canvas restraint).
 *
 *  Reuses the authoritative reference model (nutrientProgressModel →
 *  referenceState) and personalized targets so no number is ever invented.
 *  Unknown amounts remain `—`. */

/** Core three readings preserved for compatibility. */
export const DIARY_PREVIEW_NUTRIENTS: NutrientId[] = ["fiber", "iron", "vitaminC"];

/** Extended Cronometer-depth micronutrients displayed alongside core readings. */
export const DIARY_EXTENDED_MICRONUTRIENTS: NutrientId[] = ["calcium", "magnesium", "vitaminD"];

/** General FDA 2,000 kcal nutrition-label reference energy used when no
 *  personalized maintenance estimate has been configured. */
const GENERAL_REFERENCE_KCAL = 2000;

const MACRO_NAMES: Record<string, string> = {
  protein: "Protein",
  carbohydrates: "Carbs",
  totalFat: "Fat",
};

const MACRO_KCAL_PER_G: Record<string, number> = {
  protein: 4,
  carbohydrates: 4,
  totalFat: 9,
};

export interface DiaryPreviewReading {
  id: NutrientId;
  label: string;
  /** "16 of 28 g" for a known amount, an em dash when nothing reported it. */
  text: string;
  /** 0..1, the exact observed ratio against the active reference. */
  fill: number;
  /** The progress state, which drives the below / reached / neutral colour. */
  status: ProgressStatus;
  /** True when the known sum covers only some of the logged foods. */
  partial: boolean;
}

export interface DiaryMacroSegment {
  id: NutrientId;
  slug: "protein" | "carbohydrates" | "total-fat";
  label: string;
  gramsText: string;
  sharePercent: number;
}

export interface DiaryTargetBar {
  id: "energy" | "protein" | "carbohydrates" | "totalFat";
  slug: "energy" | "protein" | "carbohydrates" | "total-fat";
  label: string;
  /** e.g. "2,320 / 2,000 kcal" or "160.8 / 133 g" or "— / 2,000 kcal". */
  text: string;
  /** Rounded percentage of target (may exceed 100), or null when unknown. */
  percent: number | null;
  /** Clamped 0..100 fill width for the horizontal track. */
  fillPercent: number;
  overTarget: boolean;
}

export interface DiaryNutrientPreviewModel {
  /** "1,382 kcal", or "— kcal" when nothing reported energy. */
  energyText: string;
  /** "Protein 86 g · Carbs 119 g · Fat 32 g". */
  macroLine: string;
  macroSegments: DiaryMacroSegment[];
  /** Cronometer-style Energy + Protein + Carbs + Fat progress bars. */
  targetBars: DiaryTargetBar[];
  /** True when targetBars use the user's personalized maintenance estimate. */
  usesPersonalizedTargets: boolean;
  readings: DiaryPreviewReading[];
  extendedReadings: DiaryPreviewReading[];
  hasMissingAmounts: boolean;
}

/** One named macro and its amount, or a dash for missing data. */
export function diaryMacroSegment(id: NutrientId, total: NutrientTotal | undefined): string {
  const amount = total?.sum;
  const grams = amount == null || !Number.isFinite(amount) ? EM_DASH : formatAmountWithUnit(amount, "g");
  return `${MACRO_NAMES[id] ?? id} ${grams}`;
}

export function previewReadingText(id: NutrientId, row: NutrientProgressRow, total: NutrientTotal): string {
  if (row.status === "no-data") return EM_DASH;
  if (row.status === "no-reference" || row.status === "different-forms") {
    const sum = total.sum;
    return sum == null ? EM_DASH : formatAmountWithUnit(sum, NUTRIENT_MAP[id].unit);
  }
  return row.amountText;
}

function buildReading(
  id: NutrientId,
  totals: Record<NutrientId, NutrientTotal>,
  profile: NutritionProfile,
): DiaryPreviewReading {
  const total = totals[id];
  const row = buildProgressRow(id, total, profile);
  return {
    id,
    label: row.label,
    text: previewReadingText(id, row, total),
    fill: row.fill,
    status: row.status,
    partial: row.partial,
  };
}

function formatTargetAmount(value: number, unit: "kcal" | "g"): string {
  if (unit === "kcal") return formatGroupedInteger(value);
  return value >= 100 ? formatGroupedInteger(Math.round(value)) : String(Math.round(value * 10) / 10);
}

function buildTargetBar(
  id: DiaryTargetBar["id"],
  slug: DiaryTargetBar["slug"],
  label: string,
  unit: "kcal" | "g",
  sum: number | null | undefined,
  target: number | null,
): DiaryTargetBar {
  const known = sum != null && Number.isFinite(sum);
  const consumedStr = known
    ? unit === "kcal"
      ? formatGroupedInteger(sum)
      : formatAmountWithUnit(sum, "g").replace(/ g$/, "")
    : EM_DASH;
  const targetStr = target != null && Number.isFinite(target) && target > 0
    ? formatTargetAmount(target, unit)
    : null;
  const text = targetStr ? `${consumedStr} / ${targetStr} ${unit}` : `${consumedStr} ${unit}`;
  const pct = known && target != null && target > 0 ? Math.round((sum / target) * 100) : null;
  const fillPercent = pct == null ? 0 : Math.min(100, Math.max(pct > 0 ? 3 : 0, pct));
  return {
    id,
    slug,
    label,
    text,
    percent: pct,
    fillPercent,
    overTarget: pct != null && pct > 100,
  };
}

export function selectDiaryTargets(
  profile: NutritionProfile,
  personalized = estimateNutritionTargets(profile),
): NutritionTargets {
  return personalized ?? {
    energy: GENERAL_REFERENCE_KCAL,
    protein: resolveReference("protein", profile).value ?? 50,
    carbohydrates: resolveReference("carbohydrates", profile).value ?? 275,
    totalFat: resolveReference("totalFat", profile).value ?? 78,
  };
}

export function buildDiaryNutrientPreview(
  totals: Record<NutrientId, NutrientTotal>,
  profile: NutritionProfile,
): DiaryNutrientPreviewModel {
  const energy = totals.energy?.sum;
  const energyText =
    energy == null || !Number.isFinite(energy) ? `${EM_DASH} kcal` : `${formatGroupedInteger(energy)} kcal`;

  const macroLine = MACRO_ORDER.map((id) => diaryMacroSegment(id, totals[id])).join(" · ");

  const rawMacroKcal = MACRO_ORDER.map((id) => {
    const g = totals[id]?.sum;
    return g != null && Number.isFinite(g) && g > 0 ? g * (MACRO_KCAL_PER_G[id] ?? 4) : 0;
  });
  const totalMacroKcal = rawMacroKcal.reduce((acc, v) => acc + v, 0);
  const macroSegments: DiaryMacroSegment[] = MACRO_ORDER.map((id, idx) => {
    const amount = totals[id]?.sum;
    const gramsText = amount == null || !Number.isFinite(amount) ? EM_DASH : formatAmountWithUnit(amount, "g");
    const slug = id === "totalFat" ? "total-fat" : (id as "protein" | "carbohydrates");
    const sharePercent = totalMacroKcal > 0 ? (rawMacroKcal[idx] / totalMacroKcal) * 100 : 0;
    return {
      id,
      slug,
      label: MACRO_NAMES[id] ?? id,
      gramsText,
      sharePercent,
    };
  });

  const personalized = estimateNutritionTargets(profile);
  const targets = selectDiaryTargets(profile, personalized);
  const targetBars: DiaryTargetBar[] = [
    buildTargetBar("energy", "energy", "Energy", "kcal", totals.energy?.sum, targets.energy),
    buildTargetBar("protein", "protein", "Protein", "g", totals.protein?.sum, targets.protein),
    buildTargetBar("carbohydrates", "carbohydrates", "Carbs", "g", totals.carbohydrates?.sum, targets.carbohydrates),
    buildTargetBar("totalFat", "total-fat", "Fat", "g", totals.totalFat?.sum, targets.totalFat),
  ];

  const readings = DIARY_PREVIEW_NUTRIENTS.map((id) => buildReading(id, totals, profile));
  const extendedReadings = DIARY_EXTENDED_MICRONUTRIENTS.map((id) => buildReading(id, totals, profile));

  const hasMissingAmounts = energy == null
    || MACRO_ORDER.some((id) => totals[id].sum == null)
    || readings.some((reading) => reading.status === "no-data")
    || extendedReadings.some((reading) => reading.status === "no-data");

  return {
    energyText,
    macroLine,
    macroSegments,
    targetBars,
    usesPersonalizedTargets: personalized != null,
    readings,
    extendedReadings,
    hasMissingAmounts,
  };
}
