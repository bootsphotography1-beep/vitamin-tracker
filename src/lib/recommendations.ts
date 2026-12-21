import { FOODS } from "../data/foods";
import type { DietPattern, ExclusionTag, Food } from "../data/foodTypes";
import { NUTRIENT_MAP, REFERENCE_NUTRIENTS, type NutrientId } from "../data/nutrients";
import { containsHoney, effectiveExclusionTags } from "./allergens";
import type { DiaryEntryLike } from "./nutrition";
import { computeTotals, percentOfDailyValue, scaleFood } from "./nutrition";
import { formatList, t } from "../i18n";

/** Recommendation engine. Everything shown is computed from the selected
 *  day's logged totals and the user's explicit preferences. Nothing is a
 *  static list; an empty diary produces no suggestions and no gap claims. */

export interface FoodAddition {
  kind: "addition";
  focusNutrient: NutrientId;
  food: Food;
  grams: number;
  servingLabel: string;
  /** Contribution of the suggested portion to the focus nutrient (known value). */
  contribution: number;
  /** % of the general Daily Value the contribution represents. */
  contributionPct: number;
  /** The day's known sum for the focus nutrient, when known. */
  daySum: number | null;
}

export interface FoodSwap {
  kind: "swap";
  focusNutrients: NutrientId[];
  from: Food;
  to: Food;
  /** Suggested replacement portion, grams. */
  grams: number;
  title: string;
  rationale: string;
}

export interface Recommendations {
  additions: FoodAddition[];
  swaps: FoodSwap[];
}

const TAGS_BY_DIET: Record<DietPattern, ExclusionTag[] | null> = {
  none: null,
  vegetarian: ["meat", "fish"],
  vegan: ["meat", "fish", "dairy", "eggs"],
};

export function matchesPreferences(
  food: Food,
  diet: DietPattern,
  exclusions: ExclusionTag[],
): boolean {
  const banned = TAGS_BY_DIET[diet];
  const tags = effectiveExclusionTags(food);
  if (banned && tags.some((t) => banned.includes(t))) return false;
  if (exclusions.some((t) => tags.includes(t))) return false;
  // Honey is never vegan, even though it is not an allergen exclusion tag.
  // Parity with the shared detector used by the recipe surfaces.
  if (
    diet === "vegan" &&
    containsHoney(`${food.name} ${food.qualifier ?? ""} ${food.ingredients ?? ""}`)
  ) {
    return false;
  }
  return true;
}

/** Nutrients we may focus on (general reference, known day sum, and
 *  comparatively low coverage). Fiber is included; energy never is. */
const FOCUS_CANDIDATES: NutrientId[] = [...REFERENCE_NUTRIENTS, "fiber"];

export function computeRecommendations(
  entries: DiaryEntryLike[],
  getFood: (id: string) => Food | undefined,
  customFoods: Food[],
  diet: DietPattern,
  exclusions: ExclusionTag[],
): Recommendations {
  if (entries.length === 0) return { additions: [], swaps: [] };

  const totals = computeTotals(entries, getFood);
  const loggedIds = new Set(entries.map((e) => e.foodId));

  // Rank focus nutrients by coverage of the general reference; unknowns are
  // skipped (we do not guess). Partially-known sums are lower bounds, so a
  // nutrient whose day sum is incomplete cannot support a gap claim — skip it.
  const low: { id: NutrientId; pct: number }[] = [];
  for (const id of FOCUS_CANDIDATES) {
    const total = totals.totals[id];
    // Coverage gate: a complete sum is required to claim a gap. Partial
    // (incomplete) data must never produce a "comparatively low" claim.
    if (total == null || !total.complete || total.sum == null) continue;
    const pct = percentOfDailyValue(total);
    if (pct == null) continue;
    if (pct < 50) low.push({ id, pct });
  }
  low.sort((a, b) => a.pct - b.pct);
  const focus = low.slice(0, 2);

  const pool = [...customFoods, ...FOODS].filter(
    (f) => matchesPreferences(f, diet, exclusions) && !loggedIds.has(f.id),
  );

  const additions: FoodAddition[] = [];
  const usedAdditionIds = new Set<string>();
  for (const { id } of focus) {
    const servingGrams = (f: Food) => {
      const s = f.servings[0];
      return s && s.grams > 0 ? s.grams : null;
    };
    let best: FoodAddition | null = null;
    for (const food of pool) {
      if (usedAdditionIds.has(food.id)) continue;
      const grams = servingGrams(food);
      if (grams == null) continue;
      const scaled = scaleFood(food, grams);
      const contribution = scaled[id];
      const dv = NUTRIENT_MAP[id].dailyValue;
      if (contribution == null || dv == null || contribution <= 0) continue;
      const pct = (contribution / dv) * 100;
      // Only suggest foods that meaningfully move the nutrient.
      if (pct < 10) continue;
      if (!best || pct > best.contributionPct) {
        best = {
          kind: "addition",
          focusNutrient: id,
          food,
          grams,
          servingLabel: food.servings[0].label,
          contribution,
          contributionPct: Math.round(pct),
          daySum: totals.totals[id].complete ? totals.totals[id].sum : null,
        };
      }
    }
    if (best) {
      additions.push(best);
      usedAdditionIds.add(best.food.id);
    }
  }

  const swaps = computeSwaps(entries, getFood, diet, exclusions, focus.map((f) => f.id), pool);

  return { additions, swaps };
}

function computeSwaps(
  entries: DiaryEntryLike[],
  getFood: (id: string) => Food | undefined,
  diet: DietPattern,
  exclusions: ExclusionTag[],
  focusIds: NutrientId[],
  pool: Food[],
): FoodSwap[] {
  const swaps: FoodSwap[] = [];
  const loggedIds = new Set(entries.map((e) => e.foodId));
  if (focusIds.length === 0) return swaps;

  // Unique logged foods that actually exist.
  const fromFoods: Food[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    const f = getFood(e.foodId);
    if (!f || seen.has(f.id)) continue;
    seen.add(f.id);
    fromFoods.push(f);
  }

  const candidates: { from: Food; to: Food; nutrients: NutrientId[]; score: number }[] = [];
  for (const from of fromFoods) {
    // Only consider swaps between comparable food roles (grain for grain,
    // vegetable for vegetable, ...). This prevents nonsensical substitutions
    // such as replacing oats with broccoli.
    const fromRole = foodRole(from);
    let best: { to: Food; nutrients: NutrientId[]; score: number } | null = null;
    for (const to of pool) {
      if (to.id === from.id) continue;
      if (loggedIds.has(to.id)) continue;
      if (!matchesPreferences(to, diet, exclusions)) continue;
      if (foodRole(to) !== fromRole) continue;
      const improved: NutrientId[] = [];
      let score = 0;
      for (const id of focusIds) {
        const a = from.per100g[id];
        const b = to.per100g[id];
        const dv = NUTRIENT_MAP[id].dailyValue;
        if (typeof a === "number" && typeof b === "number" && b > a && dv) {
          improved.push(id);
          // Normalize by the general reference value so mg/mcg/g units do not
          // dominate the score.
          score += (b - a) / dv;
        }
      }
      if (improved.length === 0) continue;
      if (!best || score > best.score) {
        best = { to, nutrients: improved, score };
      }
    }
    if (best) {
      candidates.push({ from, to: best.to, nutrients: best.nutrients, score: best.score });
    }
  }

  // Rank by improvement, cap to keep the list short and non-redundant.
  candidates.sort((a, b) => b.score - a.score);
  const usedFrom = new Set<string>();
  for (const c of candidates) {
    if (usedFrom.has(c.from.id)) continue;
    usedFrom.add(c.from.id);
    const labels = formatList(c.nutrients.map((id) => t(NUTRIENT_MAP[id].label)));
    const baseName = c.to.name.split(",")[0].trim();
    const isPlural = /\b(seeds|kernels|beans|lentils|oats|almonds|walnuts|peanuts|berries|peas|greens|flakes|chips|crackers|noodles|eggs|nuts)\b/i.test(baseName);
    swaps.push({
      kind: "swap",
      focusNutrients: c.nutrients,
      from: c.from,
      to: c.to,
      grams: 100,
      title: t("Try {to} instead of {from}", { to: c.to.name, from: c.from.name }),
      rationale: isPlural
        ? t(
          "For the same 100 g portion, {to} have more {nutrients} than {from}. Compare serving sizes and overall nutrition before swapping — this is an idea, not a rule.",
          { to: c.to.name, nutrients: labels, from: c.from.name },
        )
        : t(
          "For the same 100 g portion, {to} has more {nutrients} than {from}. Compare serving sizes and overall nutrition before swapping — this is an idea, not a rule.",
          { to: c.to.name, nutrients: labels, from: c.from.name },
        ),
    });
    if (swaps.length >= 2) break;
  }
  return swaps;
}

/** Coarse food role used to keep swaps comparable. Derived from the name
 *  because the catalogue carries no explicit role field. */
export function foodRole(food: Food): string {
  const n = food.name.toLowerCase();
  if (/(oat|rice|wheat|bread|pasta|cereal|grain|quinoa|barley)/.test(n)) return "grain";
  if (/(milk|yogurt|cheese|dairy)/.test(n)) return "dairy";
  if (/(chicken|beef|pork|turkey|meat|fish|salmon|tuna|egg)/.test(n)) return "protein";
  if (/(bean|lentil|chickpea|pea)/.test(n)) return "legume";
  if (/(apple|banana|berry|orange|fruit|grape|mango)/.test(n)) return "fruit";
  if (/(broccoli|spinach|kale|carrot|pepper|tomato|vegetable|lettuce|cabbage)/.test(n)) return "vegetable";
  if (/(nut|almond|walnut|peanut|seed)/.test(n)) return "nut";
  return "other";
}


