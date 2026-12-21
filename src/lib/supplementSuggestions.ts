import type { DietPattern, ExclusionTag, Food } from "../data/foodTypes";
import type { NutrientId, Unit } from "../data/nutrients";
import { evaluateSevenDayLowNutrients, LOW_NUTRIENT_LOOKBACK_DAYS, MIN_LOGGED_DAYS } from "./lowNutrients";
import type { NutritionProfile } from "./nutrientReference";
import type { DiaryEntry } from "./storage";
import { msg, t } from "../i18n";

/**
 * 7-day micronutrient check-in & supplement guidance.
 *
 * The weekly rule in lib/lowNutrients.ts uses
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
    form: msg("Vitamin D3 (cholecalciferol)"),
    veganForm: msg("Plant-based Vitamin D3 (lichen) or D2"),
    note: msg("Fat-soluble — usually absorbed best when taken with a meal containing healthy fats. A simple blood test (25-OH vitamin D) helps your doctor tailor the dose."),
    foods: {
      omnivore: msg("salmon, trout, egg yolks, fortified milk or plant drinks"),
      vegetarian: msg("egg yolks, UV-exposed mushrooms, fortified milk or plant drinks"),
      vegan: msg("UV-exposed mushrooms and fortified soy or oat milk"),
      dairyFree: msg("salmon, sardines, egg yolks, fortified oat or soy milk"),
      fishFree: msg("egg yolks, UV-exposed mushrooms, fortified milk or cereal"),
    },
  },
  calcium: {
    form: msg("Calcium citrate (anytime) or calcium carbonate (with meals)"),
    note: msg("Smaller split servings (~500 mg or less at a time) absorb better, and pairing with adequate vitamin D helps uptake."),
    foods: {
      omnivore: msg("yogurt, milk, sardines with bones, calcium-set tofu, kale"),
      vegetarian: msg("yogurt, cheese, fortified plant milk, calcium-set tofu, bok choy"),
      vegan: msg("calcium-set tofu, fortified soy or oat milk, tahini, collard greens"),
      dairyFree: msg("calcium-set tofu, fortified soy/almond milk, sardines, bok choy"),
    },
  },
  iron: {
    form: msg("Iron bisglycinate (gentle chelated iron)"),
    note: msg("Pairing with vitamin C improves absorption while coffee, tea, and calcium can blunt it. Ask a clinician for a ferritin blood check before supplementing iron."),
    foods: {
      omnivore: msg("lean beef, poultry, lentils, spinach, pumpkin seeds"),
      vegetarian: msg("lentils, chickpeas, fortified oats, spinach, pumpkin seeds"),
      vegan: msg("lentils, black beans, tofu, pumpkin seeds, fortified cereals"),
    },
  },
  vitaminB12: {
    form: msg("Vitamin B12 (methylcobalamin or cyanocobalamin)"),
    note: msg("Water-soluble and widely available as standard oral or sublingual tablets — especially important if you eat mostly plant-based meals."),
    foods: {
      omnivore: msg("fish, eggs, dairy, poultry, nutritional yeast"),
      vegetarian: msg("eggs, yogurt, milk, fortified nutritional yeast"),
      vegan: msg("fortified nutritional yeast and B12-fortified plant milks"),
      dairyFree: msg("salmon, tuna, eggs, fortified nutritional yeast"),
    },
  },
  magnesium: {
    form: msg("Magnesium glycinate or magnesium citrate"),
    note: msg("Glycinate is typically gentler on digestion than oxide; check total elemental magnesium on the Supplement Facts label."),
    foods: {
      omnivore: msg("pumpkin seeds, almonds, black beans, oats, spinach"),
      vegetarian: msg("pumpkin seeds, chia seeds, black beans, oats, leafy greens"),
      vegan: msg("pumpkin seeds, almonds, edamame, oats, dark leafy greens"),
    },
  },
  folateDfe: {
    form: msg("Folate (L-methylfolate or folic acid)"),
    note: msg("Often included in a balanced B-complex; ask your clinician about dosing if you could become pregnant."),
    foods: {
      omnivore: msg("lentils, edamame, asparagus, spinach, avocado"),
      vegetarian: msg("lentils, chickpeas, spinach, broccoli, fortified grains"),
      vegan: msg("lentils, black beans, spinach, asparagus, avocado"),
    },
  },
  vitaminC: {
    form: msg("Vitamin C (ascorbic acid or buffered sodium ascorbate)"),
    note: msg("Water-soluble; moderate daily amounts absorb well and also boost plant-based iron uptake."),
    foods: {
      omnivore: msg("bell peppers, citrus, strawberries, kiwi, broccoli"),
      vegetarian: msg("red peppers, oranges, strawberries, kiwi, Brussels sprouts"),
      vegan: msg("bell peppers, citrus, strawberries, kiwi, broccoli"),
    },
  },
  zinc: {
    form: msg("Zinc picolinate or zinc gluconate"),
    note: msg("Best taken with food to avoid stomach upset; avoid high long-term doses without checking copper balance with a clinician."),
    foods: {
      omnivore: msg("oysters, beef, pumpkin seeds, chickpeas, Greek yogurt"),
      vegetarian: msg("pumpkin seeds, chickpeas, lentils, oats, cheese"),
      vegan: msg("pumpkin seeds, hemp seeds, chickpeas, lentils, tofu"),
    },
  },
  vitaminA: {
    form: msg("Beta-carotene (provitamin A) or standard multivitamin"),
    note: msg("Beta-carotene avoids excess preformed vitamin A buildup; talk with a doctor before taking high-dose retinol."),
    foods: {
      omnivore: msg("sweet potato, carrots, spinach, cantaloupe, eggs"),
      vegetarian: msg("sweet potato, carrots, kale, squash, eggs"),
      vegan: msg("sweet potato, carrots, spinach, pumpkin, cantaloupe"),
    },
  },
  vitaminE: {
    form: msg("Mixed tocopherols (natural d-alpha-tocopherol)"),
    note: msg("Fat-soluble antioxidant; check with your clinician before supplementing if you take blood thinners."),
    foods: {
      omnivore: msg("sunflower seeds, almonds, avocado, olive oil"),
      vegetarian: msg("sunflower seeds, almonds, hazelnuts, avocado"),
      vegan: msg("sunflower seeds, almonds, wheat germ, avocado"),
    },
  },
  vitaminK: {
    form: msg("Vitamin K1 (phylloquinone) or K2 (MK-7)"),
    note: msg("Important: check with a clinician first if you take warfarin or other anticoagulants."),
    foods: {
      omnivore: msg("kale, spinach, broccoli, Brussels sprouts"),
      vegetarian: msg("kale, spinach, collards, broccoli"),
      vegan: msg("kale, spinach, natto, broccoli"),
    },
  },
  vitaminB6: {
    form: msg("Vitamin B6 (pyridoxine or P-5-P) in a B-complex"),
    note: msg("Avoid megadose standalone B6; modest physiological doses in a B-complex are typically safer long-term."),
    foods: {
      omnivore: msg("chicken, salmon, chickpeas, bananas, potatoes"),
      vegetarian: msg("chickpeas, potatoes, bananas, oats, pistachios"),
      vegan: msg("chickpeas, bananas, potatoes, tofu, sunflower seeds"),
    },
  },
  choline: {
    form: msg("Choline bitartrate or phosphatidylcholine (lecithin)"),
    note: msg("Supports cell membranes and brain signaling; soy or sunflower lecithin offers a gentle food-derived form."),
    foods: {
      omnivore: msg("eggs, salmon, chicken, soybeans, broccoli"),
      vegetarian: msg("eggs, edamame, quinoa, broccoli, peanuts"),
      vegan: msg("edamame, tofu, quinoa, shiitake mushrooms, Brussels sprouts"),
    },
  },
  potassium: {
    form: msg("Food-first focus (OTC potassium pills are capped at 99 mg)"),
    note: msg("Over-the-counter potassium supplements contain very small amounts (~2% DV) for heart safety. Whole foods are much more effective; ask a doctor before using potassium salt substitutes or prescription doses."),
    foods: {
      omnivore: msg("potatoes, white beans, bananas, yogurt, salmon, spinach"),
      vegetarian: msg("baked potatoes, lentils, bananas, avocado, yogurt"),
      vegan: msg("potatoes, white beans, lentils, bananas, avocado, spinach"),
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
      label: t(item.label),
      unit: item.unit,
      averageAmount: item.averageAmount,
      referenceAmount: item.targetAmount,
      referenceLabel: item.targetLabel,
      averagePct: item.roundedPct,
      daysLow: item.daysUnder75,
      completeDays: item.countedDays,
      supplementForm: t(diet === "vegan" && guide.veganForm ? guide.veganForm : guide.form),
      practicalNote: t(guide.note),
      foodExamples: t(pickFoodExamples(guide, diet, exclusions)),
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
