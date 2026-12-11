import type { DietPattern, ExclusionTag, Food } from "../data/foodTypes";
import type { NutrientId, Unit } from "../data/nutrients";
import { evaluateSevenDayLowNutrients, LOW_NUTRIENT_LOOKBACK_DAYS, MIN_LOGGED_DAYS } from "./lowNutrients";
import type { NutritionProfile } from "./nutrientReference";
import type { DiaryEntry } from "./storage";

/**
 * 7-day micronutrient check-in & supplement guidance.
 *
 * What counts as low comes from the shared 7-day rule in lib/lowNutrients.ts,
 * the same one the nutrient nudges use, so the app and a notification never
 * disagree:
 *  - the last 7 full days before `selectedDate` (that day itself is excluded);
 *  - at least 4 logged days (food in 2 or more meal slots) to unlock;
 *  - never treats missing/unreported food-label data as 0: a nutrient needs
 *    at least 3 days where every logged food reported it;
 *  - low = average under 65% of the active reference and under 75% on at
 *    least 3 of those days. Iron, potassium and calcium need age and sex.
 *  - Compares against the user's active reference (NASEM DRI when age and sex
 *    are set, otherwise the FDA Daily Value) and never prescribes doses.
 */

/** The check looks at the last 7 full days. */
export const SUPPLEMENT_CHECKIN_DAYS = LOW_NUTRIENT_LOOKBACK_DAYS;
/** Logged days needed in those 7 before anything can be called low. */
export const SUPPLEMENT_REQUIRED_LOGGED_DAYS = MIN_LOGGED_DAYS;
const MAX_SUGGESTIONS = 3;

export interface SupplementSuggestion {
  nutrientId: NutrientId;
  label: string;
  unit: Unit;
  /** Mean intake across complete days in the 7-day check-in. */
  averageAmount: number;
  /** Active reference value (DRI RDA/AI or FDA Daily Value). */
  referenceAmount: number;
  referenceLabel: string;
  /** Mean percentage of the active reference across complete days. */
  averagePct: number;
  /** How many of the complete days landed below 75% of reference. */
  daysLow: number;
  completeDays: number;
  /** Common bioavailable supplement form(s) to discuss with a clinician. */
  supplementForm: string;
  /** Practical absorption/pairing or safety guidance. */
  practicalNote: string;
  /** Diet-compatible food-first examples. */
  foodExamples: string;
  /** True when OTC supplements have practical limits (e.g. potassium 99 mg cap). */
  foodFirstPriority?: boolean;
}

export interface WeeklySupplementCheckIn {
  /** Logged days (food in 2+ meal slots) in the last 7 full days. */
  loggedDays: number;
  requiredDays: number;
  unlocked: boolean;
  /** True when unlocked and at least one micronutrient had 3+ complete days. */
  hasSufficientData: boolean;
  suggestions: SupplementSuggestion[];
}

interface SupplementGuideEntry {
  form: string;
  veganForm?: string;
  note: string;
  foods: {
    omnivore: string;
    vegetarian: string;
    vegan: string;
    dairyFree?: string;
    fishFree?: string;
  };
  foodFirstPriority?: boolean;
}

const TRACKED_MICROS: NutrientId[] = [
  "vitaminD",
  "calcium",
  "iron",
  "vitaminB12",
  "magnesium",
  "folateDfe",
  "vitaminC",
  "zinc",
  "vitaminA",
  "vitaminE",
  "vitaminK",
  "vitaminB6",
  "choline",
  "potassium",
];

const SUPPLEMENT_GUIDES: Partial<Record<NutrientId, SupplementGuideEntry>> = {
  vitaminD: {
    form: "Vitamin D3 (cholecalciferol)",
    veganForm: "Plant-based Vitamin D3 (lichen) or D2",
    note: "Fat-soluble — usually absorbed best when taken with a meal containing healthy fats. A simple blood test (25-OH vitamin D) helps your doctor tailor the dose.",
    foods: {
      omnivore: "salmon, trout, egg yolks, fortified milk or plant drinks",
      vegetarian: "egg yolks, UV-exposed mushrooms, fortified milk or plant drinks",
      vegan: "UV-exposed mushrooms and fortified soy or oat milk",
      dairyFree: "salmon, sardines, egg yolks, fortified oat or soy milk",
      fishFree: "egg yolks, UV-exposed mushrooms, fortified milk or cereal",
    },
  },
  calcium: {
    form: "Calcium citrate (anytime) or calcium carbonate (with meals)",
    note: "Smaller split servings (~500 mg or less at a time) absorb better, and pairing with adequate vitamin D helps uptake.",
    foods: {
      omnivore: "yogurt, milk, sardines with bones, calcium-set tofu, kale",
      vegetarian: "yogurt, cheese, fortified plant milk, calcium-set tofu, bok choy",
      vegan: "calcium-set tofu, fortified soy or oat milk, tahini, collard greens",
      dairyFree: "calcium-set tofu, fortified soy/almond milk, sardines, bok choy",
    },
  },
  iron: {
    form: "Iron bisglycinate (gentle chelated iron)",
    note: "Pairing with vitamin C improves absorption while coffee, tea, and calcium can blunt it. Ask a clinician for a ferritin blood check before supplementing iron.",
    foods: {
      omnivore: "lean beef, poultry, lentils, spinach, pumpkin seeds",
      vegetarian: "lentils, chickpeas, fortified oats, spinach, pumpkin seeds",
      vegan: "lentils, black beans, tofu, pumpkin seeds, fortified cereals",
    },
  },
  vitaminB12: {
    form: "Vitamin B12 (methylcobalamin or cyanocobalamin)",
    note: "Water-soluble and widely available as standard oral or sublingual tablets — especially important if you eat mostly plant-based meals.",
    foods: {
      omnivore: "fish, eggs, dairy, poultry, nutritional yeast",
      vegetarian: "eggs, yogurt, milk, fortified nutritional yeast",
      vegan: "fortified nutritional yeast and B12-fortified plant milks",
      dairyFree: "salmon, tuna, eggs, fortified nutritional yeast",
    },
  },
  magnesium: {
    form: "Magnesium glycinate or magnesium citrate",
    note: "Glycinate is typically gentler on digestion than oxide; check total elemental magnesium on the Supplement Facts label.",
    foods: {
      omnivore: "pumpkin seeds, almonds, black beans, oats, spinach",
      vegetarian: "pumpkin seeds, chia seeds, black beans, oats, leafy greens",
      vegan: "pumpkin seeds, almonds, edamame, oats, dark leafy greens",
    },
  },
  folateDfe: {
    form: "Folate (L-methylfolate or folic acid)",
    note: "Often included in a balanced B-complex; ask your clinician about dosing if you could become pregnant.",
    foods: {
      omnivore: "lentils, edamame, asparagus, spinach, avocado",
      vegetarian: "lentils, chickpeas, spinach, broccoli, fortified grains",
      vegan: "lentils, black beans, spinach, asparagus, avocado",
    },
  },
  vitaminC: {
    form: "Vitamin C (ascorbic acid or buffered sodium ascorbate)",
    note: "Water-soluble; moderate daily amounts absorb well and also boost plant-based iron uptake.",
    foods: {
      omnivore: "bell peppers, citrus, strawberries, kiwi, broccoli",
      vegetarian: "red peppers, oranges, strawberries, kiwi, Brussels sprouts",
      vegan: "bell peppers, citrus, strawberries, kiwi, broccoli",
    },
  },
  zinc: {
    form: "Zinc picolinate or zinc gluconate",
    note: "Best taken with food to avoid stomach upset; avoid high long-term doses without checking copper balance with a clinician.",
    foods: {
      omnivore: "oysters, beef, pumpkin seeds, chickpeas, Greek yogurt",
      vegetarian: "pumpkin seeds, chickpeas, lentils, oats, cheese",
      vegan: "pumpkin seeds, hemp seeds, chickpeas, lentils, tofu",
    },
  },
  vitaminA: {
    form: "Beta-carotene (provitamin A) or standard multivitamin",
    note: "Beta-carotene avoids excess preformed vitamin A buildup; talk with a doctor before taking high-dose retinol.",
    foods: {
      omnivore: "sweet potato, carrots, spinach, cantaloupe, eggs",
      vegetarian: "sweet potato, carrots, kale, squash, eggs",
      vegan: "sweet potato, carrots, spinach, pumpkin, cantaloupe",
    },
  },
  vitaminE: {
    form: "Mixed tocopherols (natural d-alpha-tocopherol)",
    note: "Fat-soluble antioxidant; check with your clinician before supplementing if you take blood thinners.",
    foods: {
      omnivore: "sunflower seeds, almonds, avocado, olive oil",
      vegetarian: "sunflower seeds, almonds, hazelnuts, avocado",
      vegan: "sunflower seeds, almonds, wheat germ, avocado",
    },
  },
  vitaminK: {
    form: "Vitamin K1 (phylloquinone) or K2 (MK-7)",
    note: "Important: check with a clinician first if you take warfarin or other anticoagulants.",
    foods: {
      omnivore: "kale, spinach, broccoli, Brussels sprouts",
      vegetarian: "kale, spinach, collards, broccoli",
      vegan: "kale, spinach, natto, broccoli",
    },
  },
  vitaminB6: {
    form: "Vitamin B6 (pyridoxine or P-5-P) in a B-complex",
    note: "Avoid megadose standalone B6; modest physiological doses in a B-complex are typically safer long-term.",
    foods: {
      omnivore: "chicken, salmon, chickpeas, bananas, potatoes",
      vegetarian: "chickpeas, potatoes, bananas, oats, pistachios",
      vegan: "chickpeas, bananas, potatoes, tofu, sunflower seeds",
    },
  },
  choline: {
    form: "Choline bitartrate or phosphatidylcholine (lecithin)",
    note: "Supports cell membranes and brain signaling; soy or sunflower lecithin offers a gentle food-derived form.",
    foods: {
      omnivore: "eggs, salmon, chicken, soybeans, broccoli",
      vegetarian: "eggs, edamame, quinoa, broccoli, peanuts",
      vegan: "edamame, tofu, quinoa, shiitake mushrooms, Brussels sprouts",
    },
  },
  potassium: {
    form: "Food-first focus (OTC potassium pills are capped at 99 mg)",
    note: "Over-the-counter potassium supplements contain very small amounts (~2% DV) for heart safety. Whole foods are much more effective; ask a doctor before using potassium salt substitutes or prescription doses.",
    foods: {
      omnivore: "potatoes, white beans, bananas, yogurt, salmon, spinach",
      vegetarian: "baked potatoes, lentils, bananas, avocado, yogurt",
      vegan: "potatoes, white beans, lentils, bananas, avocado, spinach",
    },
    foodFirstPriority: true,
  },
};

function pickFoodExamples(guide: SupplementGuideEntry, diet: DietPattern, exclusions: ExclusionTag[]): string {
  if (diet === "vegan") return guide.foods.vegan;
  if (diet === "vegetarian") return guide.foods.vegetarian;
  if (exclusions.includes("dairy") && guide.foods.dairyFree) return guide.foods.dairyFree;
  if (exclusions.includes("fish") && guide.foods.fishFree) return guide.foods.fishFree;
  return guide.foods.omnivore;
}

export function computeWeeklySupplementCheckIn(
  diary: readonly DiaryEntry[],
  selectedDate: string,
  getFood: (id: string) => Food | undefined,
  profile: NutritionProfile | undefined,
  diet: DietPattern,
  exclusions: ExclusionTag[],
): WeeklySupplementCheckIn {
  const result = evaluateSevenDayLowNutrients({
    diary,
    todayDate: selectedDate,
    getFood,
    targets: { profile },
    nutrientIds: TRACKED_MICROS,
  });

  const suggestions: SupplementSuggestion[] = [];
  for (const item of result.lowNutrients) {
    const guide = SUPPLEMENT_GUIDES[item.nutrientId];
    if (!guide) continue;
    suggestions.push({
      nutrientId: item.nutrientId,
      label: item.label,
      unit: item.unit,
      averageAmount: item.averageAmount,
      referenceAmount: item.targetAmount,
      referenceLabel: item.targetLabel,
      averagePct: item.roundedPct,
      daysLow: item.daysUnder75,
      completeDays: item.countedDays,
      supplementForm: diet === "vegan" && guide.veganForm ? guide.veganForm : guide.form,
      practicalNote: guide.note,
      foodExamples: pickFoodExamples(guide, diet, exclusions),
      ...(guide.foodFirstPriority ? { foodFirstPriority: true } : {}),
    });
    if (suggestions.length >= MAX_SUGGESTIONS) break;
  }

  return {
    loggedDays: result.loggedDays,
    requiredDays: result.requiredLoggedDays,
    unlocked: result.enoughLoggedDays,
    hasSufficientData: result.hasSufficientData,
    suggestions,
  };
}
