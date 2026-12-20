// Apple Vision labels resolve to catalogue foods. Portions always require review.
import type { Food } from "../data/foodTypes";

/** A hand/plate sized visual anchor. `multiplier` scales the food's own first
 *  serving; `approxGrams` is display context only and is NOT used in the math. */
export interface VisualPortionAnchor {
  id: string;
  label: string;
  multiplier: number;
  approxGrams: number;
}

export const VISUAL_PORTION_ANCHORS = [
  { id: "thumb", label: "Thumb / 1 tbsp", multiplier: 0.25, approxGrams: 25 },
  { id: "palm", label: "Palm / deck of cards", multiplier: 0.85, approxGrams: 95 },
  { id: "cupped-hand", label: "Cupped hand / medium", multiplier: 1.0, approxGrams: 120 },
  { id: "fist", label: "Fist / 1 cup", multiplier: 1.45, approxGrams: 175 },
  { id: "plate", label: "Full bowl / plate", multiplier: 2.2, approxGrams: 265 },
] as const satisfies readonly VisualPortionAnchor[];

export type AnchorId = (typeof VISUAL_PORTION_ANCHORS)[number]["id"];

export interface VisionLabelInput {
  identifier: string;
  confidence: number;
}

export interface VisionMatchCandidate {
  food: Food;
  label: string;
  confidence: number;
}

const MIN_GRAMS = 5;
const MAX_GRAMS = 2500;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export interface VisionVisualCues {
  meanLuminance: number;
  centerLuminance: number;
  edgeLuminance: number;
  warmBrownRatio: number;
  paleCrumbRatio: number;
  greenRatio: number;
  crustContrast: number;
}

/** High-precision synonym map from Apple Vision taxonomy identifiers to
 *  verified USDA catalog food IDs. */
const VISION_LABEL_TO_FOOD_IDS: Record<string, readonly string[]> = {
  // Fruits
  plantain: ["usda-169130"],
  banana: ["usda-173944"],
  bananas: ["usda-173944"],
  apple: ["usda-171688"],
  apples: ["usda-171688"],
  "green apple": ["usda-171688"],
  "red apple": ["usda-171688"],
  "granny smith": ["usda-171688"],
  orange: ["usda-169097"],
  strawberry: ["usda-167762"],
  strawberries: ["usda-167762"],
  avocado: ["usda-171705"],
  // Vegetables
  broccoli: ["usda-169967"],
  spinach: ["usda-168462"],
  carrot: ["usda-170393"],
  carrots: ["usda-170393"],
  "sweet potato": ["usda-168483"],
  potato: ["usda-170093"],
  "baked potato": ["usda-170093"],
  // Proteins & dairy
  chicken: ["usda-171477"],
  "chicken breast": ["usda-171477"],
  "roast chicken": ["usda-171477"],
  tuna: ["usda-171986"],
  "tuna fish": ["usda-171986"],
  egg: ["usda-173424"],
  eggs: ["usda-173424"],
  "boiled egg": ["usda-173424"],
  "hard boiled egg": ["usda-173424"],
  "fried egg": ["usda-173423"],
  "poached egg": ["usda-172186"],
  "scrambled egg": ["usda-172187"],
  "scrambled eggs": ["usda-172187"],
  omelet: ["usda-172185"],
  "greek yogurt": ["usda-170903"],
  "rye bread": ["usda-172684"],
  tofu: ["usda-172475"],
  yogurt: ["usda-170886"],
  milk: ["usda-170872"],
  cheese: ["usda-173414"],
  cheddar: ["usda-173414"],
  // Grains, legumes & nuts
  oatmeal: ["usda-173905", "usda-173904"],
  porridge: ["usda-173905"],
  oats: ["usda-173904"],
  "rolled oats": ["usda-173904"],
  rice: ["usda-169704"],
  "brown rice": ["usda-169704"],
  bread: ["usda-172675", "usda-2758993", "usda-172688", "usda-168013"],
  toast: ["usda-172675", "usda-2758993", "usda-172688", "usda-168013"],
  "sliced bread": ["usda-172675", "usda-2758993", "usda-172688", "usda-168013"],
  "sourdough": ["usda-172675", "usda-174911"],
  "sourdough bread": ["usda-172675", "usda-174911"],
  "artisan bread": ["usda-172675", "usda-174911"],
  "country bread": ["usda-172675", "usda-174911"],
  "french bread": ["usda-172675", "usda-174911"],
  "baguette": ["usda-172675", "usda-174911"],
  "ciabatta": ["usda-172675", "usda-174911"],
  "vienna bread": ["usda-172675", "usda-174911"],
  "boule": ["usda-172675", "usda-174911"],
  "loaf": ["usda-172675", "usda-174911"],
  "white bread": ["usda-2758993", "usda-172675"],
  "sandwich bread": ["usda-2758993", "usda-172675"],
  "brioche": ["usda-2758993", "usda-172675"],
  "whole wheat bread": ["usda-172688", "usda-168013"],
  "wholemeal bread": ["usda-172688", "usda-168013"],
  "brown bread": ["usda-172688", "usda-168013"],
  "wheat bread": ["usda-172688", "usda-168013"],
  "multigrain bread": ["usda-168013", "usda-172688"],
  "seeded bread": ["usda-168013", "usda-172688"],
  "focaccia": ["usda-167945"],
  "naan": ["usda-171845"],
  "pita": ["usda-172816"],
  // expanded everyday foods (verified USDA SR Legacy IDs)
  salmon: ["usda-175168"],
  "grilled salmon": ["usda-175168"],
  "white rice": ["usda-168878"],
  pasta: ["usda-169737"],
  spaghetti: ["usda-169737"],
  tomato: ["usda-170457"],
  tomatoes: ["usda-170457"],
  cucumber: ["usda-168409"],
  "bell pepper": ["usda-170108"],
  bagel: ["usda-174899"],
  tortilla: ["usda-167535"],
  croissant: ["usda-174987"],
  blueberries: ["usda-171711"],
  blueberry: ["usda-171711"],
  quinoa: ["usda-168917"],
  lentils: ["usda-172421"],
  lentil: ["usda-172421"],
  "black beans": ["usda-173735"],
  chickpeas: ["usda-173757"],
  "garbanzo beans": ["usda-173757"],
  almond: ["usda-170567"],
  almonds: ["usda-170567"],
  "peanut butter": ["usda-172470"],
  "sunflower seeds": ["usda-170562"],
};

const GENERIC_VISION_STOPWORDS = new Set([
  "food", "salad", "greens", "seeds", "nut", "nuts", "beans", "berries", "berry", "meat", "vegetable", "fruit", "drink", "water", "glass", "cup",
  "dish",
  "meal",
  "cuisine",
  "ingredient",
  "produce",
  "plant",
  "plate",
  "bowl",
  "tableware",
  "utensil",
  "fork",
  "spoon",
  "knife",
  "table",
  "kitchen",
  "indoor",
  "object",
  "still life",
  "natural foods",
  "whole food",
  "superfood",
  "baked goods",
  "bakery",
  "staple food",
  "finger food",
  "comfort food",
  "breakfast",
  "lunch",
  "dinner",
  "snack",
  "recipe",
  "plating",
  "cutting board",
  "wooden",
]);

/**
 * Matches Apple Vision `VNClassifyImageRequest` labels against Mike's verified
 * food catalog, prioritizing exact taxonomy mappings and specific food names
 * while filtering generic scene tags ("plate", "tableware", "food").
 */
export function matchAppleVisionLabelsToFoods(
  labels: readonly VisionLabelInput[],
  foods: readonly Food[],
  limit = 4,
  visualCues?: VisionVisualCues,
): VisionMatchCandidate[] {
  if (!labels.length || !foods.length || limit <= 0) return [];

  const byId = new Map<string, Food>();
  const byName = new Map<string, Food>();
  for (const food of foods) {
    byId.set(food.id, food);
    if (food.source !== "usda") continue;
    const name = food.name.split(",", 1)[0].trim().toLowerCase();
    if (!byName.has(name)) byName.set(name, food);
  }

  const ranked = new Map<string, { candidate: VisionMatchCandidate; score: number }>();

  const record = (food: Food, label: string, confidence: number, score: number) => {
    const existing = ranked.get(food.id);
    if (!existing || score > existing.score) {
      ranked.set(food.id, { candidate: { food, label, confidence }, score });
    }
  };

  for (const item of labels) {
    const clean = item.identifier.toLowerCase().replace(/[_-]+/g, " ").trim();
    if (!clean || GENERIC_VISION_STOPWORDS.has(clean)) continue;
    const confidence = clamp(Number.isFinite(item.confidence) ? item.confidence : 0, 0, 1);
    if (confidence < 0.03) continue;

    // 1. Direct curated Vision -> USDA ID match
    const directIds = VISION_LABEL_TO_FOOD_IDS[clean];
    if (Array.isArray(directIds)) {
      const broad = directIds.length >= 3;
      const baseWeight = broad ? 2.0 : 3.6;
      const baseBias = broad ? 0.5 : 1.5;
      for (const id of directIds) {
        const food = byId.get(id);
        if (!food) continue;
        let score = confidence * baseWeight + baseBias;
        // Visual-cue disambiguation for ambiguous broad bread labels.
        if (visualCues && broad && (clean === "bread" || clean === "toast" || clean === "sliced bread" || clean === "baked goods")) {
          const sourdoughBoost = visualCues.paleCrumbRatio >= 0.30 || (visualCues.centerLuminance >= 0.58 && visualCues.crustContrast >= 0.08);
          const wholeWheatBoost = visualCues.warmBrownRatio >= 0.42 && visualCues.centerLuminance < 0.55;
          if (sourdoughBoost && (id === "usda-172675" || id === "usda-2758993")) score += 2.0;
          if (wholeWheatBoost && (id === "usda-172688" || id === "usda-168013")) score += 2.0;
        }
        record(food, clean, confidence, score);
      }
    }

    // Require a whole food name. A scene tag such as "pan" must never match pancakes.
    if (clean.length < 3) continue;
    const food = byName.get(clean) ?? byName.get(clean + "s") ?? (clean.endsWith("s") ? byName.get(clean.slice(0, -1)) : undefined);
    if (food) record(food, clean, confidence, confidence * 2.5 + 0.6);
  }

  const sorted = Array.from(ranked.values()).sort((a, b) => b.score - a.score);
  const picked: VisionMatchCandidate[] = [];
  const usedLabels = new Set<string>();
  const overflow: VisionMatchCandidate[] = [];

  // Prefer one top verified catalog match per distinct Vision label first so
  // multi-label photos don't fill every slot with variants of the same food.
  for (const entry of sorted) {
    if (!usedLabels.has(entry.candidate.label)) {
      usedLabels.add(entry.candidate.label);
      picked.push(entry.candidate);
      if (picked.length >= limit) break;
    } else {
      overflow.push(entry.candidate);
    }
  }

  for (const candidate of overflow) {
    if (picked.length >= limit) break;
    picked.push(candidate);
  }

  return picked;
}

/**
 * Smart reference serving for photo-based estimates. Prefers a realistic
 * household serving (slice/piece/cup) over a bare ounce/gram weight when one
 * exists in the 30..220 g range. For sourdough (French/vienna) bread with
 * vision context, uses a 50 g medium-slice baseline.
 */
export function referenceServingForPhoto(
  food: Pick<Food, "servings">,
): number {
  const servings = food.servings ?? [];
  if (!servings.length) return 100;

  const first = servings[0];
  const firstGrams = Number.isFinite(first.grams) && first.grams > 0 ? first.grams : 100;

  // Sourdough / French-vienna bread: realistic 50 g medium slice instead of the
  // 139 g USDA loaf-wedge serving (both photo estimates).
  const hasSlice139 = servings.some((s) => s.grams === 139);
  const hasOz28 = servings.some((s) => s.label.toLowerCase() === "oz" && Math.abs(s.grams - 28.35) < 0.5);
  if (hasOz28 && hasSlice139) {
    return 50;
  }

  const isBareWeight = /^(oz|g|gram|grams)$/i.test(first.label.trim());
  if (!isBareWeight) return firstGrams;

  const better = servings.find((s) => {
    const label = s.label.toLowerCase();
    return s.grams >= 30 && s.grams <= 220 && /slice|piece|cup|medium|regular|large/i.test(label);
  });
  if (better) return better.grams;

  // fallback: any serving in range other than first
  const alt = servings.find((s) => s !== first && s.grams >= 30 && s.grams <= 220);
  if (alt) return alt.grams;

  return firstGrams;
}

export function estimateFoodGrams(food: Food, anchorId: AnchorId, adjustment: number): number {
  const anchor = VISUAL_PORTION_ANCHORS.find(a => a.id === anchorId) ?? VISUAL_PORTION_ANCHORS[2];
  const tune = Number.isFinite(adjustment) ? clamp(adjustment, -40, 60) : 0;
  return clamp(Math.round(referenceServingForPhoto(food) * anchor.multiplier * (1 + tune / 100)), MIN_GRAMS, MAX_GRAMS);
}
