import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import { msg, t } from "../i18n";
import type { NutrientTotal } from "../lib/nutrition";
import {
  EM_DASH,
  formatAmountWithUnit,
  formatGroupedNumber,
  formatReference,
  renderPercent,
} from "./macroTotalsModel";
import { getNutrientReference, type NutritionProfile } from "../lib/nutrientReference";
import { resolveReference, TABLE_NUTRIENTS, usesDriTable, type ReferenceKind } from "./reference/referenceState";

/** The micronutrient progress model (docs/design/mike-personalized-nutrition).
 *
 *  Every tracked micronutrient gets ONE 100% reference track. The row says
 *  the amount in words AND in colour, so the state never depends on colour
 *  alone:
 *
 *    below   · "Below · 68%"     the amount is under the reference
 *    reached · "Reached · 117%"  the amount reaches or passes it
 *    no data · "No food data"    no logged food reported an amount
 *    no ref  · "No published reference" the active table has none
 *    forms   · "Different forms" the food and the reference use different
 *              chemical forms, so no percentage is offered
 *
 *  Two rules are load-bearing:
 *   - the BELOW / REACHED decision uses the EXACT comparison, never the
 *     rendered percentage, so a rounded "100%" can never read as reached;
 *   - a measured zero draws a zero-length bar and reads "Below · 0%". */

export type ProgressStatus =
  | "below"
  | "reached"
  | "no-data"
  | "no-reference"
  | "different-forms"
  | "sodium-below"
  | "sodium-above";

export interface NutrientProgressRow {
  id: NutrientId;
  label: string;
  /** The amount against its reference, e.g. "612 of 900 mcg RAE". */
  amountText: string;
  /** Which kind of reference is in force: RDA / AI / CDRR / DV. */
  kind: ReferenceKind | null;
  /** The exact percentage of the reference, or null when none is shown. */
  percent: number | null;
  /** The rendered percentage, e.g. "68%". */
  percentText: string;
  /** The figure inside the nutrient's ring. The same as `percentText`, except sodium: its ring shows the share of the
   *  benchmark in its own colour, because sodium is never offered as progress towards a goal. */
  ringText: string;
  /** The short amount under a ring: "612/900 mcg", "—/900 mcg", or the amount alone when nothing compares with it. */
  tileText: string;
  /** 0..1, the EXACT ratio capped at 1: how much of the track is filled. */
  fill: number;
  status: ProgressStatus;
  /** The state in words — never colour alone. */
  statusText: string;
  /** When the amount is unknown but a reference exists, the reference alone ("Target 900 mcg"). */
  targetText?: string;
  /** True when the known sum covers only some of the logged foods. */
  partial: boolean;
  /** The honest reason, when there is one. */
  note: string | null;
}

export const STATUS_NO_DATA = msg("No food data");
export const STATUS_NO_REFERENCE = msg("No published reference");
export const STATUS_DIFFERENT_FORMS = msg("Different forms");
export const STATUS_BELOW_BENCHMARK = msg("Below benchmark");
export const STATUS_AT_BENCHMARK = msg("At benchmark");
export const STATUS_ABOVE_BENCHMARK = msg("Above benchmark");
export const PARTIAL_LABEL = msg("Partial food data");

/** The 29 micronutrients of the progress list, in the registry's order.
 *  Fiber is NOT one of them — it keeps its own row. */
export const MICRONUTRIENT_PROGRESS_IDS: NutrientId[] = TABLE_NUTRIENTS.filter((id) => id !== "fiber");

/** The amount of one nutrient against the reference of the active table.
 *
 *  The same unit reads "612 of 900 mcg RAE"; a different chemical form
 *  reads "9.1 mg · reference 16 mg NE", because "9.1 of 16" would pretend
 *  the two numbers measure the same thing. With no published reference the
 *  amount stands alone with its unit ("2.6 mcg"). */
export function buildProgressAmountText(
  id: NutrientId,
  amount: number | null,
  referenceValue: number | null,
  referenceUnit: string,
): string {
  const def = NUTRIENT_MAP[id];
  // No reference: the logged amount is still a real measurement. Say it with
  // its unit ("2.6 mcg") rather than "2.6 of —", which reads like a broken
  // fraction. An unknown amount stays the em dash and the no-data state.
  if (referenceValue == null) {
    return amount == null ? EM_DASH : formatAmountWithUnit(amount, def.unit);
  }
  if (referenceUnit !== def.unit) {
    const amountText = amount == null ? EM_DASH : formatAmountWithUnit(amount, def.unit);
    return t("{amount} · reference {reference}", { amount: amountText, reference: formatReference(referenceValue, referenceUnit) });
  }
  const fineUnit = def.unit !== "g" && def.unit !== "kcal";
  const amountText = amount == null
    ? EM_DASH
    : formatGroupedNumber(amount, fineUnit && amount > 0 && amount < 2 ? 2 : undefined);
  return t("{amount} of {reference}", { amount: amountText, reference: formatReference(referenceValue, referenceUnit) });
}

/** Room is short under a ring: whole numbers from 100 up, and the unit without its form ("mcg", not "mcg RAE"). The
 *  exact amounts and full units are one tap away. */
function buildTileText(id: NutrientId, amount: number | null, referenceValue: number | null, comparable: boolean): string {
  const unit = NUTRIENT_MAP[id].unit;
  const short = (value: number | null) => value == null ? EM_DASH
    : formatGroupedNumber(value, value >= 100 ? 0 : unit !== "g" && value > 0 && value < 2 ? 2 : undefined);
  const shortUnit = unit.split(" ")[0]!;
  if (referenceValue == null || !comparable) return amount == null ? EM_DASH : `${short(amount)} ${shortUnit}`;
  return `${short(amount)}/${short(referenceValue)} ${shortUnit}`;
}

/** One row of the micronutrient progress list. */
export function buildProgressRow(
  id: NutrientId,
  total: NutrientTotal,
  profile: NutritionProfile,
): NutrientProgressRow {
  const def = NUTRIENT_MAP[id];
  const reference = resolveReference(id, profile);
  const amount = total.sum;
  const amountText = buildProgressAmountText(id, amount, reference.value, reference.unit);
  const partial = amount != null && !total.complete;
  // The published comparability flags decide whether the food and the reference measure the same chemical form, not an
  // inference from the units.
  const info = getNutrientReference(id, profile);
  const comparable = usesDriTable(profile) ? info.driComparable : info.dvComparable;

  const base = {
    id,
    ringText: EM_DASH,
    tileText: buildTileText(id, amount, reference.value, comparable),
    label: t(def.label),
    amountText,
    kind: reference.kind,
    partial,
    note: null as string | null,
  };

  // No amount: nothing is known about this nutrient on this day.
  if (amount == null) {
    return {
      ...base,
      percent: null,
      percentText: EM_DASH,
      fill: 0,
      status: "no-data",
      statusText: t(STATUS_NO_DATA),
      ...(reference.value != null
        ? { targetText: t("Target {reference}", { reference: formatReference(reference.value, reference.unit) }) }
        : {}),
    };
  }

  // No reference: the amount is known, the bar has nothing to measure.
  if (reference.value == null) {
    return {
      ...base,
      percent: null,
      percentText: EM_DASH,
      fill: 0,
      status: "no-reference",
      statusText: t(STATUS_NO_REFERENCE),
      note: reference.note,
    };
  }

  // A different chemical form: the reference exists, but no percentage may
  // be offered for it.
  if (!comparable) {
    return {
      ...base,
      percent: null,
      percentText: EM_DASH,
      fill: 0,
      status: "different-forms",
      statusText: t(STATUS_DIFFERENT_FORMS),
    };
  }

  // The exact ratio decides the state and the bar. Round only the label.
  const ratio = amount / reference.value;
  const percent = ratio * 100;
  const fill = Math.min(Math.max(ratio, 0), 1);
  const shown = percent > 0 && percent < 1 ? "<1%" : `${renderPercent(percent)}%`;

  // Sodium is a limit, not a goal: it has no "reached" state.
  if (id === "sodium") {
    return {
      ...base,
      percent: null,
      percentText: EM_DASH,
      ringText: shown,
      fill,
      status: ratio > 1 ? "sodium-above" : "sodium-below",
      statusText: ratio > 1 ? t(STATUS_ABOVE_BENCHMARK) : ratio === 1 ? t(STATUS_AT_BENCHMARK) : t(STATUS_BELOW_BENCHMARK),
    };
  }

  const reached = ratio >= 1;
  return {
    ...base,
    percent,
    percentText: shown,
    ringText: shown,
    fill,
    status: reached ? "reached" : "below",
    statusText: t("{state} · {percent}", { state: reached ? t("Reached") : t("Below"), percent: shown }),
  };
}

/** Every row of the progress list, in the registry's order. */
export function buildProgressRows(
  totals: Record<NutrientId, NutrientTotal>,
  profile: NutritionProfile,
): NutrientProgressRow[] {
  return TABLE_NUTRIENTS.map((id) => buildProgressRow(id, totals[id], profile));
}
