import type { NutrientId, Unit } from "../../data/nutrients";
import { NUTRIENT_MAP } from "../../data/nutrients";
import { msg, t } from "../../i18n";
import {
  getNutrientReference,
  type AgeBand,
  type DriKind,
  type NutritionProfile,
  type ReferenceSex,
} from "../../lib/nutrientReference";
import { EM_DASH, formatAmountWithUnit, formatReference } from "../macroTotalsModel";

/** The reference model of the M1 daily surfaces.
 *
 *  TWO reference kinds are always reported separately (README §Diary and
 *  nutrient references):
 *   1. the general FDA Daily Value — the label reference, used whenever the
 *      person has not selected both parts of a DRI table;
 *   2. a published RDA / AI (and the sodium CDRR) for the adult band and
 *      sex the person opted into.
 *
 *  "Use an adult age band and the female or male Dietary Reference Intake
 *  table when BOTH are selected" — so the DRI table is only active when
 *  both parts are set.
 *
 *  A nutrient with NO published value for the active table shows an em
 *  dash and the honest reason — never a borrowed number. */

export type ReferenceKind = DriKind | "DV";

export interface ReferenceRowModel {
  id: NutrientId;
  label: string;
  unit: Unit;
  /** Logged amount for the day. null = unknown (an em dash). */
  amount: number | null;
  amountText: string;
  /** Reference amount for the active table. null = none published. */
  reference: number | null;
  referenceText: string;
  /** Which kind of reference is shown: RDA / AI / CDRR / DV. */
  kind: ReferenceKind | null;
  /** True when the known sum covers only some of the logged foods. */
  partial: boolean;
  /** Honest reason a reference is missing. */
  note: string | null;
}

/** The age bands offered, in the design's order. */
export const AGE_BAND_OPTIONS: { id: AgeBand; label: string }[] = [
  { id: "14-18", label: msg("18 years (young-adult 14–18 DRI)") },
  { id: "19-30", label: msg("19–30 years") },
  { id: "31-50", label: msg("31–50 years") },
  { id: "51-70", label: msg("51–70 years") },
  { id: "71+", label: msg("71 years and over") },
];

export const SEX_OPTIONS: { id: ReferenceSex; label: string }[] = [
  { id: "female", label: msg("Female") },
  { id: "male", label: msg("Male") },
];

export function ageBandLabel(band: AgeBand): string {
  const option = AGE_BAND_OPTIONS.find((o) => o.id === band);
  return option ? t(option.label) : band;
}

/** The name of the active table, shown next to Edit.
 *
 *  "Ages 31–50 · Female table" when both parts are selected, and the
 *  general FDA Daily Values otherwise. */
export function activeTableLabel(profile: NutritionProfile): string {
  if (usesDriTable(profile)) {
    const sex = profile.sex === "female" ? t("Female") : t("Male");
    return t("Ages {band} · {sex} table", { band: ageBandLabel(profile.ageBand!), sex });
  }
  return t("General FDA Daily Values");
}

/** The reference mode the stored profile asks for.
 *
 *  "general" is an EXPLICIT choice: the person keeps the general FDA Daily
 *  Values even though a published DRI table could be derived from their age
 *  and sex. It is independent of the energy profile — opting into a personal
 *  energy estimate never switches the reference table, and asking for the
 *  general table never removes the energy suggestion.
 *
 *  The field is read defensively so an older stored profile (which never
 *  had the key) keeps working untouched. */
export function referenceModeOf(profile: NutritionProfile): "general" | null {
  return profile.referenceMode === "general" ? "general" : null;
}

/** True when the profile selects a complete published DRI table. */
export function usesDriTable(profile: NutritionProfile): boolean {
  if (referenceModeOf(profile) === "general") return false;
  return Boolean(profile.ageBand && profile.sex);
}

export interface ResolvedReference {
  value: number | null;
  /** The unit the reference is published in (it can differ from the
   *  registry unit, e.g. niacin equivalents). */
  unit: string;
  kind: ReferenceKind | null;
  /** Why a reference is missing, when there is none. */
  note: string | null;
  /** Caveat carried by the DRI table entry itself (e.g. chromium 2001 AIs). */
  caveat: string | null;
}

/** The reference for one nutrient under the active table. */
export function resolveReference(id: NutrientId, profile: NutritionProfile): ResolvedReference {
  const info = getNutrientReference(id, profile);
  const def = NUTRIENT_MAP[id];

  if (usesDriTable(profile)) {
    if (info.dri != null) {
      return { value: info.dri.value, unit: info.dri.unit, kind: info.dri.kind, note: null, caveat: info.driCaveat };
    }
    // The person asked for a DRI table: say honestly that this nutrient has
    // none published for it instead of silently substituting the label value.
    return {
      value: null,
      unit: def.unit,
      kind: null,
      note: info.note != null ? t(info.note) : t("No published value for this table."),
      caveat: info.driCaveat,
    };
  }

  if (info.fdaDailyValue != null) {
    return {
      value: info.fdaDailyValue,
      unit: info.fdaDailyValueUnit,
      kind: "DV",
      note: null,
      caveat: info.driCaveat,
    };
  }
  /* The general label table has no Daily Value for this nutrient. Say that
   * directly: `info.note` can be a DRI-profile message ("set your adult age
   * band…"), which describes a different table and must not leak into the
   * FDA view. A genuine DRI path is resolved above and is untouched. */
  return {
    value: null,
    unit: def.unit,
    kind: null,
    note: t("FDA has no Daily Value for this nutrient."),
    caveat: info.driCaveat,
  };
}

/** One row of the nutrients table: label, logged amount, reference. */
export function buildReferenceRow(
  id: NutrientId,
  amount: number | null,
  complete: boolean,
  profile: NutritionProfile,
): ReferenceRowModel {
  const def = NUTRIENT_MAP[id];
  const reference = resolveReference(id, profile);
  return {
    id,
    label: t(def.label),
    unit: def.unit,
    amount,
    amountText: formatAmountWithUnit(amount, def.unit),
    reference: reference.value,
    referenceText:
      reference.value == null ? EM_DASH : formatReference(reference.value, reference.unit),
    kind: reference.kind,
    partial: amount != null && !complete,
    note: reference.value == null ? reference.note : null,
  };
}

/** The nutrients shown in the single scrolling list: fiber, the vitamins,
 *  choline and the minerals — in registry order. */
export const TABLE_NUTRIENTS: NutrientId[] = [
  "fiber",
  "vitaminA",
  "vitaminC",
  "vitaminD",
  "vitaminE",
  "vitaminK",
  "thiamin",
  "riboflavin",
  "niacin",
  "vitaminB6",
  "folateDfe",
  "vitaminB12",
  "pantothenicAcid",
  "biotin",
  "choline",
  "calcium",
  "phosphorus",
  "magnesium",
  "iron",
  "zinc",
  "potassium",
  "sodium",
  "copper",
  "manganese",
  "selenium",
  "iodine",
  "fluoride",
  "chloride",
  "molybdenum",
  "chromium",
];

/** The two sections of the one scrolling list. */
export const TABLE_SECTIONS: { id: string; label: string; nutrients: NutrientId[] }[] = [
  {
    id: "vitamins",
    label: msg("Vitamins and choline"),
    nutrients: TABLE_NUTRIENTS.filter((id) => {
      const category = NUTRIENT_MAP[id].category;
      return category === "vitamins" || category === "other";
    }),
  },
  {
    id: "minerals",
    label: msg("Minerals"),
    nutrients: TABLE_NUTRIENTS.filter((id) => NUTRIENT_MAP[id].category === "minerals"),
  },
];
