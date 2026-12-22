import { formatNumber, t } from "../../i18n";
import {
  GENERAL_REFERENCE_KCAL,
  defaultMacroShares,
  effectiveMacroShares,
  macroGramRange,
  macroGrams,
  sharesOfGrams,
  type CoachProteinFloorInput,
  type MacroSplit,
} from "../../lib/nutritionTargets";
import type { NutritionProfile } from "../../lib/nutrientReference";
import {
  KCAL_PER_GRAM,
  MACRO_KEYS,
  PERCENT_MAX,
  PERCENT_MIN,
  gramsFor,
  sameShares,
  samePercents,
  toPercentSplit,
  type MacroKey,
  type PercentSplit,
} from "./macroSplitEdit";

/** Daily targets: the pure rules behind the macro split screen.
 *
 *  `profile.macroSplit` is the ONE place the person's split lives. These helpers only read it
 *  (effectiveSplit), decide what to store (shareToStore) and check what is typed in the custom editor.
 *  Nothing here stores anything or sends anything. */

export type PresetId = "balanced" | "higher-protein" | "lower-fat";

export interface MacroPreset {
  id: PresetId;
  label: string;
  split: PercentSplit;
}

/** Plain, neutral names. Balanced is the general split (the default for the default goal). */
export const MACRO_PRESETS: readonly MacroPreset[] = [
  { id: "balanced", get label() { return t("Balanced"); }, split: { protein: 20, carbohydrates: 50, totalFat: 30 } },
  { id: "higher-protein", get label() { return t("Higher protein"); }, split: { protein: 25, carbohydrates: 45, totalFat: 30 } },
  { id: "lower-fat", get label() { return t("Lower fat"); }, split: { protein: 25, carbohydrates: 50, totalFat: 25 } },
];

export const MACRO_LABELS: Record<MacroKey, string> = {
  get protein() { return t("Protein"); },
  get carbohydrates() { return t("Carbs"); },
  get totalFat() { return t("Fat"); },
};

/** The split in charge right now, in whole percents: the stored one, else the goal's own (with the Coach protein
 *  floor in it while Coach is on). Percents are labels only; grams always come from the exact shares. */
export function effectiveSplit(
  profile: NutritionProfile,
  energy: number = GENERAL_REFERENCE_KCAL,
  coach?: CoachProteinFloorInput | null,
): PercentSplit {
  return toPercentSplit(effectiveMacroShares(profile, energy, coach));
}

/** The preset a split equals, or "custom". */
export function presetIdFor(split: PercentSplit): PresetId | "custom" {
  return MACRO_PRESETS.find((preset) => samePercents(preset.split, split))?.id ?? "custom";
}

/** The shares to store for a new split: `undefined` (no split stored) when it equals the goal's own. */
export function shareToStore(
  shares: MacroSplit,
  profile: NutritionProfile,
  energy: number = GENERAL_REFERENCE_KCAL,
  coach?: CoachProteinFloorInput | null,
): MacroSplit | undefined {
  return sameShares(shares, defaultMacroShares(profile, energy, coach)) ? undefined : shares;
}

export function percentsToShares(split: PercentSplit): MacroSplit {
  return {
    protein: split.protein / 100,
    carbohydrates: split.carbohydrates / 100,
    totalFat: split.totalFat / 100,
  };
}

/* ---- The custom editor ---- */

export type EditorUnit = "g" | "pct";
export type EditorDraft = Record<MacroKey, string>;

/** What was typed, as a whole number, or null when the field is empty. Anything but digits is dropped. */
export function parseTyped(text: string): number | null {
  const digits = text.replace(/\D/g, "");
  if (digits === "") return null;
  return Number(digits.slice(0, 5));
}

export function cleanTyped(text: string): string {
  return text.replace(/\D/g, "").slice(0, 5);
}

export interface EditorRow {
  key: MacroKey;
  /** What is typed (grams in g mode, percent in % mode), or null when empty. */
  value: number | null;
  grams: number;
  kcal: number;
  percent: number;
  /** A short message when this field is out of range, else null. */
  error: string | null;
}

export interface EditorState {
  rows: EditorRow[];
  totalPercent: number;
  totalKcal: number;
  /** The total adds up to exactly the goal. */
  complete: boolean;
  /** Complete and every field in range: Save is allowed. */
  canSave: boolean;
  /** The shares Save would store (only meaningful when canSave). */
  shares: MacroSplit;
  /** Neutral chip text for a total that is not the goal, or null. */
  chip: string | null;
}

const EPS = 1e-9;

function groupedInt(value: number): string {
  return formatNumber(Math.round(value));
}

/** Check the typed values against the goal. FREE ENTRY: nothing is rebalanced; the other fields stay as typed.
 *  `base` is the exact split the fields were opened from: while they are untouched it stays the split in charge, so
 *  opening the editor and switching units never turns 20/50/30 into 20/49/31. */
export function evaluateEditor(draft: EditorDraft, unit: EditorUnit, energy: number, base?: MacroSplit): EditorState {
  const typedValues = MACRO_KEYS.map((key) => parseTyped(draft[key]) ?? 0);
  const typedSplit = { protein: typedValues[0], carbohydrates: typedValues[1], totalFat: typedValues[2] };
  const percentShares = base && samePercents(typedSplit, toPercentSplit(base)) ? base : percentsToShares(typedSplit);
  // A complete percent split shows the grams that will really be used: they add up to the goal.
  const whole = unit === "pct" && typedValues[0] + typedValues[1] + typedValues[2] === 100
    ? macroGrams(energy, percentShares)
    : null;
  const rows: EditorRow[] = MACRO_KEYS.map((key) => {
    const value = parseTyped(draft[key]);
    const typed = value ?? 0;
    const percent = unit === "pct" ? typed : energy > 0 ? ((typed * KCAL_PER_GRAM[key]) / energy) * 100 : 0;
    const grams = whole ? whole[key] : unit === "pct" ? gramsFor(key, typed, energy) : typed;
    const kcal = whole || unit === "g" ? grams * KCAL_PER_GRAM[key] : Math.round((typed / 100) * energy);
    const range = macroGramRange(key, energy);
    const inRange = percent >= PERCENT_MIN - EPS && percent <= PERCENT_MAX + EPS;
    let error: string | null = null;
    if (!inRange) {
      error = unit === "pct"
        ? t("{macro} can be {min} to {max}%.", { macro: MACRO_LABELS[key], min: PERCENT_MIN, max: PERCENT_MAX })
        : t("{macro} can be {min} to {max} g.", {
            macro: MACRO_LABELS[key],
            min: range.min,
            max: range.max,
          });
    }
    return { key, value, grams, kcal, percent, error };
  });

  const totalPercent = rows.reduce((sum, row) => sum + row.percent, 0);
  const totalKcal = unit === "pct"
    ? Math.round((totalPercent / 100) * energy)
    : rows.reduce((sum, row) => sum + row.kcal, 0);
  const complete = unit === "pct" ? totalPercent === 100 : totalKcal === energy;
  const canSave = complete && rows.every((row) => row.error === null);

  let chip: string | null = null;
  if (!complete) {
    if (unit === "pct") {
      const diff = 100 - totalPercent;
      chip = diff > 0
        ? t("Adds up to {total}%, {diff}% left", { total: totalPercent, diff })
        : t("Adds up to {total}%, {diff}% over", { total: totalPercent, diff: -diff });
    } else {
      const diff = energy - totalKcal;
      chip = diff > 0
        ? t("Adds up to {total} kcal, {diff} kcal left", { total: groupedInt(totalKcal), diff: groupedInt(diff) })
        : t("Adds up to {total} kcal, {diff} kcal over", { total: groupedInt(totalKcal), diff: groupedInt(-diff) });
    }
  }

  const typedGrams = { protein: rows[0].grams, carbohydrates: rows[1].grams, totalFat: rows[2].grams };
  const shares: MacroSplit = unit === "g"
    ? base && complete && sameGramValues(typedGrams, macroGrams(energy, base)) ? base : sharesOfGrams(typedGrams, energy)
    : percentShares;
  return { rows, totalPercent, totalKcal, complete, canSave, shares, chip };
}

function sameGramValues(a: Record<MacroKey, number>, b: Record<MacroKey, number>): boolean {
  return MACRO_KEYS.every((key) => a[key] === b[key]);
}

/** A draft from the exact shares, in the chosen unit. Both views open as a complete split. */
export function draftFromShares(shares: MacroSplit, unit: EditorUnit, energy: number): EditorDraft {
  const values = unit === "pct" ? toPercentSplit(shares) : macroGrams(energy, shares);
  return { protein: String(values.protein), carbohydrates: String(values.carbohydrates), totalFat: String(values.totalFat) };
}

/** The fat grams a finished entry settles on. Fat counts 9 kcal a gram, so only every fourth number lets protein and
 *  carbs (4 each) reach the goal exactly: the typed number moves to the nearest one, at most 2 g away. */
export function settleFat(text: string, energy: number): string {
  const typed = parseTyped(text);
  const { min, max } = macroGramRange("totalFat", energy);
  if (typed === null || typed < min || typed > max) return text;
  for (const step of [0, 1, -1, 2, -2]) {
    const fat = typed + step;
    if (fat >= min && fat <= max && (energy - fat) % 4 === 0) return String(fat);
  }
  return text;
}

/** Switch the unit, carrying what is typed across (empty stays empty). A complete split stays complete. */
export function convertDraft(draft: EditorDraft, from: EditorUnit, to: EditorUnit, energy: number, base?: MacroSplit): EditorDraft {
  if (from === to) return draft;
  const state = evaluateEditor(draft, from, energy, base);
  if (state.canSave) return draftFromShares(state.shares, to, energy);
  const next = {} as EditorDraft;
  for (const row of state.rows) {
    if (row.value === null) next[row.key] = "";
    else next[row.key] = String(to === "pct" ? Math.round(row.percent) : Math.round(((row.percent / 100) * energy) / KCAL_PER_GRAM[row.key]));
  }
  return next;
}

