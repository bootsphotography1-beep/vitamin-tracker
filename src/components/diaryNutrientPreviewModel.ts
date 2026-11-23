import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import type { NutrientTotal } from "../lib/nutrition";
import type { NutritionProfile } from "../lib/nutrientReference";
import { EM_DASH, formatAmountWithUnit, formatGroupedInteger, MACRO_ORDER } from "./macroTotalsModel";
import { buildProgressRow, type NutrientProgressRow, type ProgressStatus } from "./nutrientProgressModel";

/** The Diary's daily-nutrient console (Hevy × MacroFactor × Cronometer depth).
 *
 *  Reuses the authoritative reference model (nutrientProgressModel →
 *  referenceState) so no number is ever invented. Unknown amounts remain `—`. */

/** Core three readings preserved for compatibility. */
export const DIARY_PREVIEW_NUTRIENTS: NutrientId[] = ["fiber", "iron", "vitaminC"];

/** Extended Cronometer-depth micronutrients displayed alongside core readings. */
export const DIARY_EXTENDED_MICRONUTRIENTS: NutrientId[] = ["calcium", "magnesium", "vitaminD"];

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

export interface DiaryNutrientPreviewModel {
  /** "1,382 kcal", or "— kcal" when nothing reported energy. */
  energyText: string;
  /** "Protein 86 g · Carbs 119 g · Fat 32 g". */
  macroLine: string;
  macroSegments: DiaryMacroSegment[];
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

  const readings = DIARY_PREVIEW_NUTRIENTS.map((id) => buildReading(id, totals, profile));
  const extendedReadings = DIARY_EXTENDED_MICRONUTRIENTS.map((id) => buildReading(id, totals, profile));

  const hasMissingAmounts = energy == null
    || MACRO_ORDER.some((id) => totals[id].sum == null)
    || readings.some((reading) => reading.status === "no-data")
    || extendedReadings.some((reading) => reading.status === "no-data");

  return { energyText, macroLine, macroSegments, readings, extendedReadings, hasMissingAmounts };
}
