import { MACRO_SPLITS, MACRO_SPLIT_MAX, MACRO_SPLIT_MIN, macroGrams, sharesOfGrams, type MacroSplit, type WeightGoal } from "../../lib/nutritionTargets";

/** The three macros, in the order the reveal lists them. */
export type MacroKey = keyof MacroSplit;
export const MACRO_KEYS: readonly MacroKey[] = ["protein", "carbohydrates", "totalFat"];

/** Energy per gram, the same factors the targets use. */
export const KCAL_PER_GRAM: Record<MacroKey, number> = { protein: 4, carbohydrates: 4, totalFat: 9 };

/** A split in whole percents. The three always add up to exactly 100. */
export type PercentSplit = Record<MacroKey, number>;

export const PERCENT_MIN = Math.round(MACRO_SPLIT_MIN * 100);
export const PERCENT_MAX = Math.round(MACRO_SPLIT_MAX * 100);

/** A fractional split (shares 0–1) as whole percents that add up to 100,
 *  using the largest-remainder rule so rounding never loses a point. */
export function toPercentSplit(split: MacroSplit): PercentSplit {
  const raw = MACRO_KEYS.map((key) => split[key] * 100);
  const floors = raw.map((value) => Math.floor(value));
  let missing = 100 - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder);
  for (const { index } of order) {
    if (missing <= 0) break;
    floors[index] += 1;
    missing -= 1;
  }
  return { protein: floors[0], carbohydrates: floors[1], totalFat: floors[2] };
}

/** Whole percents as the shares the profile stores. */
export function toShares(split: PercentSplit): MacroSplit {
  return {
    protein: split.protein / 100,
    carbohydrates: split.carbohydrates / 100,
    totalFat: split.totalFat / 100,
  };
}

/** The split a goal recommends, in whole percents. */
export function recommendedPercents(goal: WeightGoal | undefined): PercentSplit {
  return toPercentSplit(MACRO_SPLITS[goal ?? "maintain"] ?? MACRO_SPLITS.maintain);
}

export function samePercents(a: PercentSplit, b: PercentSplit): boolean {
  return MACRO_KEYS.every((key) => a[key] === b[key]);
}

/** Set one macro to `next` percent and rebalance the other two in proportion
 *  to what they held, so the total stays exactly 100. Every macro keeps at
 *  least 5% (and none passes 90%), so the edit is clamped to what leaves the
 *  others at least that much. */
export function setPercent(split: PercentSplit, key: MacroKey, next: number): PercentSplit {
  const others = MACRO_KEYS.filter((other) => other !== key);
  const value = Math.round(Math.min(PERCENT_MAX, Math.max(PERCENT_MIN, Number.isFinite(next) ? next : split[key])));
  const clamped = Math.min(value, 100 - PERCENT_MIN * others.length);
  const remaining = 100 - clamped;
  const held = others.reduce((sum, other) => sum + split[other], 0);

  // Share the remainder in proportion to what the others held (evenly when they held nothing).
  const shares = others.map((other) => (held > 0 ? (split[other] / held) * remaining : remaining / others.length));
  let first = Math.round(shares[0]);
  first = Math.min(remaining - PERCENT_MIN, Math.max(PERCENT_MIN, first));
  const second = remaining - first;

  const result = { ...split, [key]: clamped } as PercentSplit;
  result[others[0]] = first;
  result[others[1]] = second;
  return result;
}

/** Grams one share of the energy comes to on its own, rounded. Only for a split that is not
 *  complete yet: a whole split uses `macroGrams`, whose grams add up to the energy. */
export function gramsFor(key: MacroKey, percent: number, energy: number): number {
  return Math.round(((percent / 100) * energy) / KCAL_PER_GRAM[key]);
}

/** Set one macro to a number of grams: it keeps exactly those grams (fat moves
 *  to the nearest amount the other two can balance, at most 2 g away), and the
 *  other two rebalance so the three still add up to the energy exactly. */
export function setGrams(shares: MacroSplit, key: MacroKey, grams: number, energy: number): MacroSplit {
  if (!Number.isFinite(grams) || energy <= 0) return shares;
  return sharesOfGrams(macroGrams(energy, shares, { key, grams: Math.max(0, grams) }), energy);
}

/** Whether two splits are the same split. */
export function sameShares(a: MacroSplit, b: MacroSplit): boolean {
  return MACRO_KEYS.every((key) => Math.abs(a[key] - b[key]) < 1e-6);
}

/** Whether two splits come to the same whole grams of an energy. Two neighbouring percents can. */
export function sameGrams(a: MacroSplit, b: MacroSplit, energy: number): boolean {
  const left = macroGrams(energy, a);
  const right = macroGrams(energy, b);
  return MACRO_KEYS.every((key) => left[key] === right[key]);
}
