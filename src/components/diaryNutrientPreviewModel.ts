import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import type { NutrientTotal } from "../lib/nutrition";
import type { NutritionProfile } from "../lib/nutrientReference";
import { EM_DASH, formatAmountWithUnit, formatGroupedInteger, MACRO_ORDER } from "./macroTotalsModel";
import { buildProgressRow, type NutrientProgressRow, type ProgressStatus } from "./nutrientProgressModel";

/** The Diary's daily-nutrient preview (design: Diary · nutrition at a glance).
 *
 *  One compact card under the streaks: the day's energy, the grams the day
 *  actually carries for the three macros, and three small readings for
 *  fiber, iron and vitamin C.
 *
 *  The model reuses the EXISTING reference model (nutrientProgressModel →
 *  referenceState), so the card never invents a reference of its own: the
 *  amount, the reference, the below/reached state and the partial flag all
 *  come from the same place the full nutrient list uses. */

/** The three readings the preview shows. */
export const DIARY_PREVIEW_NUTRIENTS: NutrientId[] = ["fiber", "iron", "vitaminC"];

/** The macro initials the preview line uses ("86 g P"). */
const MACRO_INITIALS: Record<string, string> = {
  protein: "P",
  carbohydrates: "C",
  totalFat: "F",
};

const MACRO_NAMES: Record<string, string> = {
  protein: "Protein",
  carbohydrates: "Carbs",
  totalFat: "Fat",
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

export interface DiaryNutrientPreviewModel {
  /** "1,382 kcal", or "— kcal" when nothing reported energy. */
  energyText: string;
  /** "86 g P · 119 g C · 32 g F". */
  macroLine: string;
  readings: DiaryPreviewReading[];
}

/** One macro's segment of the preview line.
 *
 *  A known amount reads as its grams and the macro's initial ("86 g P"). An
 *  unknown amount has no number to abbreviate, so it reads as the macro's
 *  name and an em dash ("Protein —"). */
export function diaryMacroSegment(id: NutrientId, total: NutrientTotal | undefined): string {
  const amount = total?.sum;
  if (amount == null || !Number.isFinite(amount)) return `${MACRO_NAMES[id] ?? id} —`;
  const initial = MACRO_INITIALS[id];
  const grams = formatAmountWithUnit(amount, "g");
  return initial ? `${grams} ${initial}` : grams;
}

/** The text one preview reading carries.
 *
 *  A reading with a reference reads the amount against it ("16 of 28 g").
 *  A reading with NO data reads as a dash. A reading whose reference the
 *  active table does not publish (or whose chemical form is not comparable)
 *  has an amount but no share of a reference to measure it against, so it
 *  reads the amount alone — never a borrowed number. */
export function previewReadingText(id: NutrientId, row: NutrientProgressRow, total: NutrientTotal): string {
  if (row.status === "no-data") return EM_DASH;
  if (row.status === "no-reference" || row.status === "different-forms") {
    const sum = total.sum;
    return sum == null ? EM_DASH : formatAmountWithUnit(sum, NUTRIENT_MAP[id].unit);
  }
  return row.amountText;
}

/** Build the Diary's daily-nutrient preview for one day.
 *
 *  `totals` are the selected date's totals and `profile` is the active
 *  reference profile: the same pair the full nutrient list uses. */
export function buildDiaryNutrientPreview(
  totals: Record<NutrientId, NutrientTotal>,
  profile: NutritionProfile,
): DiaryNutrientPreviewModel {
  const energy = totals.energy?.sum;
  const energyText =
    energy == null || !Number.isFinite(energy) ? `${EM_DASH} kcal` : `${formatGroupedInteger(energy)} kcal`;

  const macroLine = MACRO_ORDER.map((id) => diaryMacroSegment(id, totals[id])).join(" · ");

  const readings = DIARY_PREVIEW_NUTRIENTS.map((id) => {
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
  });

  return { energyText, macroLine, readings };
}
