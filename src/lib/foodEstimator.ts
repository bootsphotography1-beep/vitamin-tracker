/**
 * On-device Apple Vision + visual food-portion estimation.
 *
 * On iOS, `MikeFoodVisionPlugin` runs Apple's onboard Vision framework
 * (`VNClassifyImageRequest` + `VNGenerateForegroundInstanceMaskRequest` /
 * `VNGenerateAttentionBasedSaliencyImageRequest`) strictly on-device to
 * recognize foods and measure the foreground portion area in the frame.
 * That signal maps transparently to verified USDA catalog foods and a hand/plate
 * anchor + honest ±15% gram range. Every nutrient shown downstream comes from
 * `scaleFood` on verified USDA values — unreported nutrients stay unknown (null).
 */
import type { Food } from "../data/foodTypes";
import type { NutrientId } from "../data/nutrients";
import { scaleFood } from "./nutrition";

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

/** Preparation changes how much mass sits in the same visual volume. */
export interface PrepDensityFactor {
  id: string;
  label: string;
  factor: number;
}

export const PREP_DENSITY_FACTORS = [
  { id: "fresh", label: "Raw / fresh", factor: 1.0 },
  { id: "cooked", label: "Cooked / steamed", factor: 1.15 },
  { id: "dense", label: "Packed / dense", factor: 1.3 },
  { id: "light", label: "Light / airy", factor: 0.75 },
] as const satisfies readonly PrepDensityFactor[];

export type PrepId = (typeof PREP_DENSITY_FACTORS)[number]["id"];

export interface VisionEstimateContext {
  model: string;
  subjectAreaRatio: number;
  segmentationMethod: string;
  matchedLabel?: string;
  confidence?: number;
}

export interface EstimateFoodGramsInput {
  /** Only the servings are read — a full catalog Food is accepted directly. */
  food: Pick<Food, "servings">;
  anchorId: AnchorId;
  prepId: PrepId;
  /** Percent adjustment, -40 to +60. Defaults to 0. */
  fineTunePercent?: number;
  /** Optional Apple Vision on-device provenance when derived from a photo. */
  visionContext?: VisionEstimateContext;
}

export interface GramEstimate {
  grams: number;
  /** Lower honest bound: grams × 0.85 (never below 5). */
  minGrams: number;
  /** Upper honest bound: grams × 1.15. */
  maxGrams: number;
  confidenceNote: string;
  /** Plain-language audit of the multiplication that produced `grams`. */
  basisSummary: string;
}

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
const UNCERTAINTY = 0.15;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Deterministic mirror of the Swift Apple Vision foreground area -> anchor
 * mapping. Maps subject frame coverage (0.03..0.90) to one of Mike's 5 anchors
 * plus a bounded fine-tune percent.
 */
export interface VisionVisualCues {
  meanLuminance: number;
  centerLuminance: number;
  edgeLuminance: number;
  warmBrownRatio: number;
  paleCrumbRatio: number;
  greenRatio: number;
  crustContrast: number;
}

export function mapSubjectAreaToPortion(subjectAreaRatio: number): {
  anchorId: AnchorId;
  fineTunePercent: number;
} {
  const ratio = Number.isFinite(subjectAreaRatio) ? clamp(subjectAreaRatio, 0.03, 0.9) : 0.3;
  if (ratio < 0.10) {
    return { anchorId: "thumb", fineTunePercent: clamp(Math.trunc(((ratio - 0.06) / 0.04) * 8), -8, 8) };
  }
  if (ratio < 0.22) {
    return { anchorId: "palm", fineTunePercent: clamp(Math.trunc(((ratio - 0.16) / 0.06) * 8), -8, 8) };
  }
  if (ratio < 0.48) {
    return { anchorId: "cupped-hand", fineTunePercent: clamp(Math.trunc(((ratio - 0.36) / 0.12) * 8), -8, 8) };
  }
  if (ratio < 0.70) {
    return { anchorId: "fist", fineTunePercent: clamp(Math.trunc(((ratio - 0.59) / 0.11) * 8), -8, 8) };
  }
  return { anchorId: "plate", fineTunePercent: clamp(Math.trunc(((ratio - 0.78) / 0.22) * 12), -12, 12) };
}

/** High-precision synonym map from Apple Vision taxonomy identifiers to
 *  verified USDA catalog food IDs. */
const VISION_LABEL_TO_FOOD_IDS: Record<string, readonly string[]> = {
  // Fruits
  banana: ["usda-173944"],
  bananas: ["usda-173944"],
  plantain: ["usda-173944"],
  apple: ["usda-171688"],
  apples: ["usda-171688"],
  "green apple": ["usda-171688"],
  "red apple": ["usda-171688"],
  "granny smith": ["usda-171688"],
  orange: ["usda-169097"],
  citrus: ["usda-169097"],
  tangerine: ["usda-169097"],
  clementine: ["usda-169097"],
  mandarin: ["usda-169097"],
  strawberry: ["usda-167762"],
  strawberries: ["usda-167762"],
  berry: ["usda-167762"],
  berries: ["usda-167762"],
  avocado: ["usda-171705"],
  guacamole: ["usda-171705"],
  // Vegetables
  broccoli: ["usda-169967"],
  spinach: ["usda-168462"],
  salad: ["usda-168462"],
  "leafy vegetable": ["usda-168462"],
  greens: ["usda-168462"],
  carrot: ["usda-170393"],
  carrots: ["usda-170393"],
  "sweet potato": ["usda-168483"],
  yam: ["usda-168483"],
  potato: ["usda-170093"],
  "baked potato": ["usda-170093"],
  // Proteins & dairy
  chicken: ["usda-171477"],
  "chicken breast": ["usda-171477"],
  "roast chicken": ["usda-171477"],
  poultry: ["usda-171477"],
  tuna: ["usda-171986"],
  "tuna fish": ["usda-171986"],
  egg: ["usda-173424"],
  eggs: ["usda-173424"],
  "boiled egg": ["usda-173424"],
  "hard boiled egg": ["usda-173424"],
  "fried egg": ["usda-173424"],
  "scrambled egg": ["usda-173424"],
  omelet: ["usda-173424"],
  tofu: ["usda-172475"],
  yogurt: ["usda-170886"],
  "greek yogurt": ["usda-170886"],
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
  "rye bread": ["usda-168013", "usda-172688"],
  "focaccia": ["usda-167945"],
  "naan": ["usda-171845"],
  "pita": ["usda-172816"],
  // expanded everyday foods (verified USDA SR Legacy IDs)
  salmon: ["usda-175168"],
  "grilled salmon": ["usda-175168"],
  "white rice": ["usda-168878"],
  pasta: ["usda-169737"],
  spaghetti: ["usda-169737"],
  noodles: ["usda-169737"],
  tomato: ["usda-170457"],
  tomatoes: ["usda-170457"],
  cucumber: ["usda-168409"],
  "bell pepper": ["usda-170108"],
  pepper: ["usda-170108"],
  bagel: ["usda-174899"],
  tortilla: ["usda-167535"],
  croissant: ["usda-174987"],
  blueberries: ["usda-171711"],
  blueberry: ["usda-171711"],
  quinoa: ["usda-168917"],
  beef: ["usda-174031"],
  steak: ["usda-174031"],
  burger: ["usda-174031"],
  lentils: ["usda-172421"],
  lentil: ["usda-172421"],
  "black beans": ["usda-173735"],
  beans: ["usda-173735"],
  chickpeas: ["usda-173757"],
  "garbanzo beans": ["usda-173757"],
  almond: ["usda-170567"],
  almonds: ["usda-170567"],
  nut: ["usda-170567"],
  nuts: ["usda-170567"],
  "peanut butter": ["usda-172470"],
  "sunflower seeds": ["usda-170562"],
  seeds: ["usda-170562"],
};

const GENERIC_VISION_STOPWORDS = new Set([
  "food",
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
  for (const food of foods) byId.set(food.id, food);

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
    if (directIds) {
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

    // 2. General verified catalog name/tag matching
    const tokens = clean.split(/\s+/).filter((t) => t.length >= 3 && !GENERIC_VISION_STOPWORDS.has(t));
    if (!tokens.length) continue;

    for (const food of foods) {
      const nameLower = food.name.toLowerCase();
      const firstSegment = nameLower.split(",")[0]?.trim() ?? nameLower;
      if (firstSegment === clean || firstSegment === `${clean}s` || `${firstSegment}s` === clean) {
        record(food, clean, confidence, confidence * 2.5 + 0.6);
        continue;
      }
      if (tokens.every((token) => nameLower.includes(token))) {
        const brevityBonus = 1 / (1 + nameLower.length / 40);
        record(food, clean, confidence, confidence * 1.6 + brevityBonus * 0.25);
      }
    }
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
  _visionContext?: VisionEstimateContext,
): number {
  const servings = food.servings ?? [];
  if (!servings.length) return 100;

  const first = servings[0];
  const firstGrams = Number.isFinite(first.grams) && first.grams > 0 ? first.grams : 100;

  // Sourdough / French-vienna bread: realistic 50 g medium slice instead of the
  // 139 g USDA loaf-wedge serving (both photo estimates and manual Cal AI picks).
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

/**
 * Estimate grams from the food's own first (household) serving scaled by the
 * chosen visual anchor (optionally seeded by Apple Vision foreground mask
 * coverage), preparation factor and optional fine-tune. The ±15% range is an
 * explicit admission of how uncertain a visual/photo estimate is.
 */
export function estimateFoodGrams({
  food,
  anchorId,
  prepId,
  fineTunePercent = 0,
  visionContext,
}: EstimateFoodGramsInput): GramEstimate {
  const anchor = VISUAL_PORTION_ANCHORS.find((a) => a.id === anchorId) ?? VISUAL_PORTION_ANCHORS[2];
  const prep = PREP_DENSITY_FACTORS.find((p) => p.id === prepId) ?? PREP_DENSITY_FACTORS[0];

  const firstServing = food.servings[0];

  // Smart reference serving: prefer a realistic household serving (slice/piece/cup)
  // over a bare ounce/gram weight when one exists in the 30..220 g range.
  const baseGrams = referenceServingForPhoto(food, visionContext);
  const rawTune = Number.isFinite(fineTunePercent) ? fineTunePercent : 0;
  const tunePercent = clamp(rawTune, -40, 60);
  const scale = anchor.multiplier * prep.factor * (1 + tunePercent / 100);

  const grams = clamp(Math.round(baseGrams * scale), MIN_GRAMS, MAX_GRAMS);
  const minGrams = Math.max(MIN_GRAMS, Math.round(Number((grams * (1 - UNCERTAINTY)).toFixed(4))));
  const maxGrams = Math.round(Number((grams * (1 + UNCERTAINTY)).toFixed(4)));

  const reference = firstServing
    ? (/\(\s*\d+(?:\.\d+)?\s*g\s*\)/i.test(firstServing.label)
      ? firstServing.label
      : `${firstServing.label} (${baseGrams} g)`)
    : `${baseGrams} g default reference`;
  const tuneText = tunePercent === 0 ? "" : ` · Fine-tune ${tunePercent > 0 ? "+" : ""}${tunePercent}%`;
  const visionText = visionContext
    ? `${visionContext.model} measured ${Math.round(visionContext.subjectAreaRatio * 100)}% foreground frame area. `
    : "";
  const basisSummary =
    `${visionText}Reference: ${reference} · ${anchor.label} (×${anchor.multiplier}) · ` +
    `${prep.label} (×${prep.factor})${tuneText}.`;

  const confidenceNote = visionContext
    ? "Apple Vision estimate, not a scale weight. The ±15% range reflects single-photo depth uncertainty — refine grams on the next step before logging."
    : "Visual portion estimate, not a measured weight. The ±15% range shows how " +
      "uncertain a photo-based guess is — refine grams on the next step before logging.";

  return { grams, minGrams, maxGrams, confidenceNote, basisSummary };
}

/** Scale a matched food's verified nutrients to the estimated grams. Unknown
 *  source values stay null — no nutrient is ever invented. */
export function estimateNutrientsForFood(
  food: Pick<Food, "per100g">,
  grams: number,
): Record<NutrientId, number | null> {
  return scaleFood(food, grams);
}

/** Representative verified foods for one-tap matching. Every id must exist in
 *  FOODS / CATALOG_FOODS (checked in tests/food-estimator.test.ts). */
export const QUICK_ESTIMATE_FOOD_IDS = [
  "usda-173944", // Banana
  "usda-173904", // Rolled oats, dry
  "usda-171477", // Chicken breast, roasted
  "usda-170886", // Plain yogurt
  "usda-171705", // Avocado, raw
  "usda-171688", // Apple, with skin
  "usda-170567", // Almonds
  "usda-173424", // Egg, hard-boiled
] as const;
