/** Today "one glance" card (Figma 308:7070, Direction A): the small pure pieces the
 *  card renders, kept here so they can be tested without mounting it.
 *
 *  Copy rules: sentence case, no all caps, never "deficient", no "+N micros". */

import type { MacroColumnModel, MicronutrientScore } from "./diaryNutrientPreviewModel";
import { msg, t } from "../i18n";

export type GlanceFamilyKey = "vitamins" | "minerals" | "electrolytes";

export interface GlanceFamilyRow {
  key: GlanceFamilyKey;
  label: string;
  /** Targets met in this family today. */
  met: number;
  /** Targets in this family: one segment each. */
  total: number;
  /** One flag per segment, met ones first. */
  segments: boolean[];
}

const FAMILIES: ReadonlyArray<readonly [GlanceFamilyKey, string]> = [
  ["vitamins", msg("Vitamins")],
  ["minerals", msg("Minerals")],
  ["electrolytes", msg("Electrolytes")],
];

/** Vitamins, minerals and electrolytes, with the real counts (never the mock's). */
export function glanceFamilyRows(score: Pick<MicronutrientScore, GlanceFamilyKey>): GlanceFamilyRow[] {
  return FAMILIES.map(([key, label]) => {
    const { covered, total } = score[key];
    const safeTotal = Math.max(0, Math.floor(total));
    const met = Math.min(safeTotal, Math.max(0, Math.floor(covered)));
    return { key, label: t(label), met, total: safeTotal, segments: Array.from({ length: safeTotal }, (_, i) => i < met) };
  });
}

/** The protein line under the macros in protein focus: grams still to go, or that the
 *  target is met. Null without the person's own protein target (nothing to aim at). */
export function proteinCueText(macros: readonly MacroColumnModel[]): string | null {
  const protein = macros.find((macro) => macro.id === "protein");
  if (!protein || !protein.personalized || protein.targetGrams == null || protein.targetGrams <= 0) return null;
  const eaten = protein.grams ?? 0;
  const toGo = Math.round(protein.targetGrams - eaten);
  return toGo <= 0 ? t("Protein target met") : t("{toGo} g to your protein target", { toGo });
}
