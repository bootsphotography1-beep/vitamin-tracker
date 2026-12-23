/** Starting a custom food from a raw one. Pure maths, no React.
 *
 *  The serving is the raw weight and the amounts per serving are the raw food's per-100 g amounts x grams / 100. The
 *  cooked weight (lib/cookedWeight.ts) then carries those same totals. The draft holds them at full precision; only the
 *  screen rounds. A nutrient the person typed over is theirs (`typed`) and is never recalculated. */

import type { Food } from "../data/foodTypes";
import { servingGramsOf } from "./customFoodForm";
import type { CustomFoodDraft } from "./labelOcr";
import { basisLocked } from "./labelEntry";
import { filterFoods } from "./search";

export interface RawFoodSource {
  id: string;
  name: string;
  /** Snapshot of the picked food, so the sum needs no catalogue and keeps every nutrient the source has. */
  per100g: Record<string, number>;
  /** Nutrient ids the person typed: kept as they are, a cleared one included. */
  typed: string[];
  /** The name put into an empty Name field, so it can be taken back. */
  prefill?: string;
  /** The nutrition column shown before the food was attached. */
  basisBefore?: "serving" | "100";
}

export const MAX_RAW_RESULTS = 30;

const RAW_WORD = /\b(raw|uncooked)\b/i;

export const isRawFood = (food: Pick<Food, "name" | "qualifier">) => RAW_WORD.test(`${food.name} ${food.qualifier ?? ""}`);

/** The name a cooked food starts with: the raw food's, without "raw". */
export function rawFoodName(name: string): string {
  const stripped = name
    .replace(/\(\s*(?:raw|uncooked)\s*\)/gi, "")
    .replace(/,?\s*\b(?:raw|uncooked)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,]+|[\s,]+$/g, "");
  return stripped || name;
}

/** Raw foods first, each group in the order search gave them. Nothing is dropped. */
function rawFirst(foods: Food[]): Food[] {
  return [...foods.filter(isRawFood), ...foods.filter((f) => !isRawFood(f))];
}

/** The picker's list. Blank shows the person's own foods, then the everyday raw ones (`starters`): the whole
 *  catalogue's first raw entries are niche. A search covers everything. */
export function rawPickerResults(own: Food[], catalog: readonly Food[], query: string, starters: readonly Food[] = catalog, limit = MAX_RAW_RESULTS): Food[] {
  const usable = (f: Food) => !f.supplement && !f.dose && !f.customMeal && Object.values(f.per100g).some((v) => Number.isFinite(v));
  if (!query.trim()) return [...own.filter(usable), ...starters.filter((f) => isRawFood(f) && usable(f))].slice(0, limit);
  const found = filterFoods([...own, ...catalog].filter(usable), query, "all");
  return [...rawFirst(found.slice(0, MAX_RAW_RESULTS * 2)), ...found.slice(MAX_RAW_RESULTS * 2)].slice(0, limit);
}

/** What `grams` of the raw food holds. Unknown stays absent, never 0. */
export function rawAmounts(per100g: Record<string, number>, grams: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, value] of Object.entries(per100g)) {
    // Net carbs is always derived from carbs and fiber.
    if (id !== "netCarbs" && Number.isFinite(value) && value >= 0) out[id] = (value * grams) / 100;
  }
  return out;
}

/** Recalculate every amount the person has not typed. Without a raw weight there is nothing to calculate. */
export function applyRawFood(draft: CustomFoodDraft): CustomFoodDraft {
  const raw = draft.rawFood;
  if (!raw) return draft;
  const values: Record<string, string> = {};
  for (const id of raw.typed) if (draft.values[id] !== undefined) values[id] = draft.values[id];
  const grams = servingGramsOf(draft);
  if (grams > 0) {
    for (const [id, amount] of Object.entries(rawAmounts(raw.per100g, grams))) {
      if (!raw.typed.includes(id)) values[id] = String(amount);
    }
  }
  return { ...draft, values };
}

/** A raw weight is in g or oz: any other serving unit is carried over as the same weight. */
function weighable(draft: CustomFoodDraft): Pick<CustomFoodDraft, "servingGrams" | "servingUnitId"> {
  const unit = draft.servingUnitId ?? "g";
  if (unit === "g" || unit === "oz") return { servingGrams: draft.servingGrams, servingUnitId: unit };
  const grams = servingGramsOf(draft);
  if (!grams) return { servingGrams: draft.servingGrams, servingUnitId: "g" };
  return unit === "lb"
    ? { servingGrams: String(Number(draft.servingGrams) * 16), servingUnitId: "oz" }
    : { servingGrams: String(grams), servingUnitId: "g" };
}

/** Pick (or change) the raw food. The barcode, brand and label flags of the picked food are never taken. */
export function attachRawFood(draft: CustomFoodDraft, food: Food): CustomFoodDraft {
  const before = draft.rawFood;
  const per100g: Record<string, number> = {};
  for (const [id, value] of Object.entries(food.per100g)) if (typeof value === "number" && Number.isFinite(value)) per100g[id] = value;
  const prefill = rawFoodName(food.name);
  const takeName = !draft.name.trim() || draft.name === before?.prefill;
  return applyRawFood({
    ...draft,
    ...weighable(draft),
    name: takeName ? prefill : draft.name,
    // The amounts shown are the whole raw amount. A column typed with no weight yet can't be reread, so it stays.
    ...(basisLocked(draft) ? {} : { labelBasis: "serving" as const }),
    rawFood: {
      id: food.id,
      name: food.name,
      per100g,
      typed: before ? before.typed : Object.keys(draft.values),
      ...(takeName ? { prefill } : {}),
      basisBefore: before ? before.basisBefore : draft.labelBasis,
    },
  });
}

/** Back to a plain form: only what the person typed stays. */
export function detachRawFood(draft: CustomFoodDraft): CustomFoodDraft {
  const raw = draft.rawFood;
  if (!raw) return draft;
  const values: Record<string, string> = {};
  for (const id of raw.typed) if (draft.values[id] !== undefined) values[id] = draft.values[id];
  const { rawFood: _gone, ...rest } = draft;
  return {
    ...rest,
    name: draft.name === raw.prefill ? "" : draft.name,
    values,
    // Only a column that can be rewritten without changing a typed number goes back.
    ...(servingGramsOf(draft) > 0 || Object.keys(values).length === 0 ? { labelBasis: raw.basisBefore } : {}),
  };
}

/** A calculated amount as the field shows it. The draft keeps the full number. */
export function shownRawAmount(text: string): string {
  const value = Number(text);
  if (!text.trim() || !Number.isFinite(value) || value === 0) return text;
  const size = Math.abs(value);
  if (size >= 10) return String(Math.round(value * 10) / 10);
  if (size >= 1) return String(Math.round(value * 100) / 100);
  return String(Number(value.toPrecision(2)));
}
