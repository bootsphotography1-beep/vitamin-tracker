import type { NutrientId, Unit } from "../data/nutrients";
import type { NutrientTotal } from "../lib/nutrition";
import { formatNumber, msg, t } from "../i18n";

/** Pure helpers for the M1 daily surfaces (docs/design/mike-m1/README.md).
 *
 *  "Show measured zero as zero" and "use an em dash for an unavailable
 *  amount" are the two rules that must never be confused: a nutrient that
 *  no logged food reports is unknown (null), never 0. */

export const EM_DASH = "—";

/** The registry unit is always shown; only the number is formatted. */
export function formatAmount(value: number | null, unit: Unit | string): string {
  if (value == null || !Number.isFinite(value)) return EM_DASH;
  const rounded = round(value);
  if (unit === "kcal") return String(Math.round(rounded));
  const fineUnit = unit !== "g" && unit !== "kcal";
  if (value > 0 && (value < 0.1 || (fineUnit && value < 2))) {
    return formatGroupedNumber(value, 2);
  }
  if (rounded >= 100) return String(Math.round(rounded));
  return String(Math.round(rounded * 10) / 10);
}

/** The amount and its unit, e.g. "59.1 mg" — or an em dash when unknown. */
export function formatAmountWithUnit(value: number | null, unit: Unit | string): string {
  if (value == null || !Number.isFinite(value)) return EM_DASH;
  return `${formatAmount(value, unit)} ${unit}`;
}

/** A number with thousands separators, e.g. "1,670" or "9.1".
 *
 *  The micronutrient progress rows read "1,670 of 2,300 mg", so the logged
 *  amount is grouped exactly like the reference it is measured against. */
export function formatGroupedNumber(value: number | null, maxDecimals?: number): string {
  if (value == null || !Number.isFinite(value)) return EM_DASH;
  if (value > 0 && value < 0.005) return "<0.01";
  const decimals = maxDecimals ?? (value > 0 && value < 0.1 ? 2 : 1);
  return formatNumber(round(value), { maximumFractionDigits: decimals });
}

/** A grouped whole number, e.g. "1,482" — the energy headline. */
export function formatGroupedInteger(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return EM_DASH;
  return formatNumber(Math.round(value));
}

/** A reference value with thousands separators, e.g. "1,300 mg". */
export function formatReference(value: number | null, unit: Unit | string): string {
  if (value == null || !Number.isFinite(value)) return EM_DASH;
  return `${formatGroupedNumber(value)} ${unit}`;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

export interface MacroStripItem {
  id: NutrientId;
  label: string;
  /** null = unavailable (an em dash), 0 = a measured zero. */
  amount: number | null;
  text: string;
  /** True when the known sum covers only some of the logged foods. */
  partial: boolean;
}

export interface MacroStrip {
  /** Logged energy. null when nothing reported it. */
  energy: number | null;
  energyText: string;
  energyPartial: boolean;
  macros: MacroStripItem[];
}

/** The three macro columns of the design: protein, total carbs, total fat. */
export const MACRO_ORDER: NutrientId[] = ["protein", "carbohydrates", "totalFat"];

/** The same three macros, typed for the chart model. */
export const MACRO_IDS = ["protein", "carbohydrates", "totalFat"] as const;

export type MacroId = (typeof MACRO_IDS)[number];

/** A CSS-safe name for a macro: the ids are camelCase, the classes are not. */
export function macroSlug(id: MacroId): "protein" | "carbohydrates" | "total-fat" {
  return id === "totalFat" ? "total-fat" : id;
}

const COMPACT_MACRO_META: Record<MacroId, { letter: "P" | "C" | "F"; label: "Protein" | "Carbs" | "Fat" }> = {
  protein: { letter: "P", label: msg("Protein") },
  carbohydrates: { letter: "C", label: msg("Carbs") },
  totalFat: { letter: "F", label: msg("Fat") },
};

export interface CompactMacroSegment {
  id: MacroId;
  slug: "protein" | "carbohydrates" | "total-fat";
  letter: "P" | "C" | "F";
  label: "Protein" | "Carbs" | "Fat";
  valueText: string;
  grams: number | null;
}

/** Compact macro amount for list rows: `< 10` shows up to 1 decimal (`6.4g`),
 *  `>= 10` or whole numbers omit decimals (`7g`, `12g`), null stays `"—"`. */
export function formatCompactMacroValue(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return EM_DASH;
  const rounded1 = Math.round(value * 10) / 10;
  if (Math.abs(rounded1) < 10 && Math.round(rounded1) !== rounded1) {
    return `${rounded1.toFixed(1)}g`;
  }
  return `${Math.round(rounded1)}g`;
}

/** Build ordered `P · C · F` compact segments scaled from per-100 g values. */
export function buildCompactMacros(
  per100g: Partial<Record<NutrientId, number | null>> | null | undefined,
  grams: number,
): CompactMacroSegment[] {
  const validGrams = Number.isFinite(grams) && grams >= 0;
  return MACRO_IDS.map((id) => {
    const raw = validGrams ? per100g?.[id] : undefined;
    const scaled = typeof raw === "number" && Number.isFinite(raw) ? (raw * grams) / 100 : null;
    const meta = COMPACT_MACRO_META[id];
    return {
      id,
      slug: macroSlug(id),
      letter: meta.letter,
      label: meta.label,
      valueText: formatCompactMacroValue(scaled),
      grams: scaled,
    };
  });
}

export const MACRO_LABELS: Partial<Record<NutrientId, string>> = {
  protein: msg("Protein"),
  carbohydrates: msg("Carbs"),
  totalFat: msg("Fat"),
};

/** The label a macro column carries; the registry label is the fallback. */
export function macroLabel(id: NutrientId): string {
  const label = MACRO_LABELS[id];
  return label ? t(label) : id;
}

/** Build the shared macro strip from a day's totals. */
export function buildMacroStrip(totals: Record<NutrientId, NutrientTotal>): MacroStrip {
  const energy = totals.energy;
  return {
    energy: energy.sum,
    energyText: energy.sum == null ? EM_DASH : String(Math.round(energy.sum)),
    energyPartial: energy.sum != null && !energy.complete,
    macros: MACRO_ORDER.map((id) => {
      const total = totals[id];
      return {
        id,
        label: macroLabel(id),
        amount: total.sum,
        text: formatAmountWithUnit(total.sum, total.unit),
        partial: total.sum != null && !total.complete,
      };
    }),
  };
}

/* ------------------------------------------------------------------ *
 * The Macro split chart (docs/design/mike-personalized-nutrition).
 *
 * The chart is a live view of ONE day: the logged grams, the share of
 * macro calories those grams represent, and the suggested grams.
 *
 * The share is computed from the REPORTED GRAMS (4/4/9 kcal per gram),
 * never from the energy total the diary reports — the two are different
 * numbers and are never mixed.
 * ------------------------------------------------------------------ */

/** The suggested intake of one day, when the profile supports one. */
export interface MacroTargets {
  energy: number;
  protein: number;
  carbohydrates: number;
  totalFat: number;
  /** The energy is the person's own manual goal, not an estimate. */
  manual?: true;
}

/** One row of the chart legend: Logged, Share, Suggested. */
export interface MacroSplitRow {
  id: MacroId;
  label: string;
  /** The logged grams. null = unknown (an em dash). */
  loggedGrams: number | null;
  /** "86 g" or an em dash. */
  loggedText: string;
  /** The share of macro calories, in percent. null = not computable. */
  sharePercent: number | null;
  /** "23%" or an em dash. */
  shareText: string;
  /** The share the bar is drawn at: the rendered percent, capped at 100. */
  shareFillPercent: number;
  /** The suggested grams. null = no suggestion is available. */
  suggestedGrams: number | null;
  /** "113 g" or an em dash. */
  suggestedText: string;
  /** True when the known sum covers only some of the logged foods. */
  partial: boolean;
}

export interface MacroSplitModel {
  rows: MacroSplitRow[];
  /** The exact share of each macro's calories, or null when unavailable. */
  shares: Record<MacroId, number> | null;
  /** The energy the diary reports for the day. */
  energyLogged: number | null;
  /** "1,482" or an em dash. */
  energyLoggedText: string;
  /** The suggested daily energy, when there is one. */
  energySuggested: number | null;
  /** "2,250 kcal" or an em dash. */
  energySuggestedText: string;
  /** Shown instead of the chart, or null when the chart can be drawn. */
  message: string | null;
  /** True when nothing at all was reported for the day. */
  empty: boolean;
}

export const MACRO_EMPTY_MESSAGE = msg("Log food to see your macro split.");
export const MACRO_PARTIAL_MESSAGE = msg("Some foods are missing macro data.");

/** The percentage a progress row shows.
 *
 *  Round to the nearest percentage point. Cap values below the reference
 *  at 99% so the displayed value stays consistent with "Below". The bar
 *  geometry uses the exact ratio. */
export function renderPercent(percent: number): number {
  if (!Number.isFinite(percent)) return 0;
  if (percent < 100) return Math.min(99, Math.round(percent));
  return Math.round(percent);
}

/** Build the Macro split chart model for one day.
 *
 *  `shares` is the percent of macro calories each macro carries (the
 *  peer's `macroEnergyShares`), or null when a complete split is not
 *  available — in which case the Share column stays blank instead of
 *  guessing. A macro whose own sum is only partial never shows a share:
 *  the reported grams are not the day's grams. */
export function buildMacroSplit(
  totals: Record<NutrientId, NutrientTotal>,
  shares: Record<MacroId, number> | null,
  targets: MacroTargets | null,
): MacroSplitModel {
  const rows: MacroSplitRow[] = MACRO_IDS.map((id) => {
    const total = totals[id];
    const share = shares ? shares[id] : null;
    const shareable = share != null && Number.isFinite(share) && total.complete;
    return {
      id,
      label: macroLabel(id),
      loggedGrams: total.sum,
      loggedText: formatAmountWithUnit(total.sum, "g"),
      sharePercent: shareable ? share : null,
      shareText: shareable ? `${Math.round(share!)}%` : EM_DASH,
      /** The exact share the bar is drawn at, capped at 100%. */
      shareFillPercent: shareable ? Math.min(Math.max(share!, 0), 100) : 0,
      suggestedGrams: targets ? targets[id] : null,
      suggestedText: targets ? formatAmountWithUnit(targets[id], "g") : EM_DASH,
      partial: total.sum != null && !total.complete,
    };
  });

  const allUnknown = rows.every((row) => row.loggedGrams == null);
  const incomplete = rows.some((row) => row.loggedGrams == null || row.partial);

  let message: string | null = null;
  if (allUnknown) {
    message = t(MACRO_EMPTY_MESSAGE);
  } else if (incomplete) {
    message = t(MACRO_PARTIAL_MESSAGE);
  } else if (!shares) {
    // Every gram is known, but the split could not be computed (a day with
    // no macro energy at all). Nothing is invented for the ring.
    message = t(MACRO_EMPTY_MESSAGE);
  }

  const energy = totals.energy.sum;
  const suggestedEnergy = targets ? targets.energy : null;

  return {
    rows,
    shares,
    energyLogged: energy,
    energyLoggedText: formatGroupedInteger(energy),
    energySuggested: suggestedEnergy,
    energySuggestedText: suggestedEnergy == null ? EM_DASH : `${formatGroupedInteger(suggestedEnergy)} kcal`,
    message,
    empty: allUnknown,
  };
}

/** The exact shares, normalized so the ring closes on 100%. */
export function normalizedShares(model: MacroSplitModel): Record<MacroId, number> | null {
  const shares = model.shares;
  if (!shares) return null;
  const total = MACRO_IDS.reduce((sum, id) => sum + (shares[id] ?? 0), 0);
  if (!Number.isFinite(total) || total <= 0) return null;
  const out = {} as Record<MacroId, number>;
  for (const id of MACRO_IDS) out[id] = ((shares[id] ?? 0) / total) * 100;
  return out;
}
