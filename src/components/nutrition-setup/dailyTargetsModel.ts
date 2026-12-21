import { formatNumber, t } from "../../i18n";
import {
  MACRO_SPLITS,
  customMacroSplit,
  type MacroSplit,
  type WeightGoal,
} from "../../lib/nutritionTargets";
import type { NutritionProfile } from "../../lib/nutrientReference";
import {
  KCAL_PER_GRAM,
  MACRO_KEYS,
  PERCENT_MAX,
  PERCENT_MIN,
  gramsFor,
  recommendedPercents,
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

/** The split in charge right now, in whole percents: the stored one, else the goal's own. */
export function effectiveSplit(profile: NutritionProfile): PercentSplit {
  const goal: WeightGoal = profile.goal ?? "maintain";
  return toPercentSplit(customMacroSplit(profile.macroSplit) ?? MACRO_SPLITS[goal] ?? MACRO_SPLITS.maintain);
}

/** The preset a split equals, or "custom". */
export function presetIdFor(split: PercentSplit): PresetId | "custom" {
  return MACRO_PRESETS.find((preset) => samePercents(preset.split, split))?.id ?? "custom";
}

/** The shares to store for a new split: `undefined` (no split stored) when it equals the goal's own. */
export function shareToStore(shares: MacroSplit, goal: WeightGoal | undefined): MacroSplit | undefined {
  const own = MACRO_SPLITS[goal ?? "maintain"] ?? MACRO_SPLITS.maintain;
  const same = MACRO_KEYS.every((key) => Math.abs(shares[key] - own[key]) < 1e-6);
  return same ? undefined : shares;
}

export function percentsToShares(split: PercentSplit): MacroSplit {
  return {
    protein: split.protein / 100,
    carbohydrates: split.carbohydrates / 100,
    totalFat: split.totalFat / 100,
  };
}

export { recommendedPercents };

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

/** Check the typed values against the goal. FREE ENTRY: nothing is rebalanced; the other fields stay as typed. */
export function evaluateEditor(draft: EditorDraft, unit: EditorUnit, energy: number): EditorState {
  const rows: EditorRow[] = MACRO_KEYS.map((key) => {
    const value = parseTyped(draft[key]);
    const typed = value ?? 0;
    const percent = unit === "pct" ? typed : energy > 0 ? ((typed * KCAL_PER_GRAM[key]) / energy) * 100 : 0;
    const kcal = unit === "pct" ? Math.round((typed / 100) * energy) : typed * KCAL_PER_GRAM[key];
    const grams = unit === "pct" ? gramsFor(key, typed, energy) : typed;
    const inRange = percent >= PERCENT_MIN - EPS && percent <= PERCENT_MAX + EPS;
    let error: string | null = null;
    if (!inRange) {
      error = unit === "pct"
        ? t("{macro} can be {min} to {max}%.", { macro: MACRO_LABELS[key], min: PERCENT_MIN, max: PERCENT_MAX })
        : t("{macro} can be {min} to {max} g.", {
            macro: MACRO_LABELS[key],
            min: Math.ceil((PERCENT_MIN / 100) * energy / KCAL_PER_GRAM[key] - EPS),
            max: Math.floor((PERCENT_MAX / 100) * energy / KCAL_PER_GRAM[key] + EPS),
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

  const shares: MacroSplit = {
    protein: rows[0].percent / 100,
    carbohydrates: rows[1].percent / 100,
    totalFat: rows[2].percent / 100,
  };
  return { rows, totalPercent, totalKcal, complete, canSave, shares, chip };
}

/** A draft from a split, in the chosen unit. */
export function draftFromSplit(split: PercentSplit, unit: EditorUnit, energy: number): EditorDraft {
  const draft = {} as EditorDraft;
  for (const key of MACRO_KEYS) {
    draft[key] = String(unit === "pct" ? split[key] : gramsFor(key, split[key], energy));
  }
  return draft;
}

/** Whether the split's grams add back up to the goal exactly, so the g view opens as a complete split. */
export function gramsRoundTrip(split: PercentSplit, energy: number): boolean {
  const kcal = MACRO_KEYS.reduce((sum, key) => sum + gramsFor(key, split[key], energy) * KCAL_PER_GRAM[key], 0);
  return kcal === energy;
}

/** Switch the unit, carrying what is typed across (empty stays empty). */
export function convertDraft(draft: EditorDraft, from: EditorUnit, to: EditorUnit, energy: number): EditorDraft {
  if (from === to) return draft;
  const state = evaluateEditor(draft, from, energy);
  const next = {} as EditorDraft;
  for (const row of state.rows) {
    if (row.value === null) next[row.key] = "";
    else next[row.key] = String(to === "pct" ? Math.round(row.percent) : Math.round(((row.percent / 100) * energy) / KCAL_PER_GRAM[row.key]));
  }
  return next;
}

/** The More row detail: names the split (the calorie figure lives on the screen itself). */
export function dailyTargetsSummary(profile: NutritionProfile): string {
  if (profile.goal === "track-only") return t("Calories and macros");
  const split = effectiveSplit(profile);
  const id = presetIdFor(split);
  const label = MACRO_PRESETS.find((preset) => preset.id === id)?.label ?? t("Custom");
  return t("{label} · {protein}/{carbs}/{fat}", { label, protein: split.protein, carbs: split.carbohydrates, fat: split.totalFat });
}
