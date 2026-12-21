import { FOOD_MAP } from "../../data/foods";
import { NUTRIENT_MAP, type NutrientId } from "../../data/nutrients";
import { msg } from "../../i18n";

/** The foods on the welcome wheel, with the glyph each one wears. */
export const WHEEL_FOODS = [
  { foodId: "usda-171705", glyph: "avocado", name: "Avocado" },
  { foodId: "usda-173944", glyph: "banana", name: "Banana" },
  { foodId: "usda-173424", glyph: "egg", name: "Egg" },
  { foodId: "usda-167762", glyph: "strawberry", name: "Strawberries" },
  { foodId: "usda-169967", glyph: "broccoli", name: "Broccoli" },
  { foodId: "usda-168483", glyph: "sweetPotato", name: "Sweet potato" },
  { foodId: "usda-169097", glyph: "orange", name: "Orange" },
  { foodId: "usda-170567", glyph: "almonds", name: "Almonds" },
] as const;

export type WheelGlyph = (typeof WHEEL_FOODS)[number]["glyph"];

/** The micronutrients a card may highlight: the ones people recognise. */
const HIGHLIGHT_NUTRIENTS: NutrientId[] = [
  "vitaminA",
  "vitaminC",
  "vitaminD",
  "vitaminE",
  "vitaminK",
  "vitaminB6",
  "vitaminB12",
  "folateDfe",
  "riboflavin",
  "thiamin",
  "calcium",
  "iron",
  "magnesium",
  "potassium",
  "zinc",
  "selenium",
  "choline",
];

/** Short names that fit a chip. */
const SHORT_LABEL: Partial<Record<NutrientId, string>> = {
  vitaminA: msg("Vitamin A"),
  vitaminC: msg("Vitamin C"),
  vitaminD: msg("Vitamin D"),
  vitaminE: msg("Vitamin E"),
  vitaminK: msg("Vitamin K"),
  vitaminB6: msg("Vitamin B6"),
  vitaminB12: msg("Vitamin B12"),
  folateDfe: msg("Folate"),
};

export interface WheelMicro {
  id: NutrientId;
  label: string;
  /** Percent of the FDA Daily Value in one serving, rounded. */
  percentDv: number;
}

export interface WheelFood {
  foodId: string;
  glyph: WheelGlyph;
  name: string;
  /** The serving the numbers describe, e.g. "1 medium · 118 g". */
  serving: string;
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  /** The two micronutrients a serving gives the most of, by %DV. */
  micros: WheelMicro[];
}

function servingText(label: string, grams: number): string {
  const match = /^(.*?)\s*\((\d+(?:\.\d+)?)\s*g\)$/.exec(label.trim());
  if (!match) return `${grams} g`;
  const words = match[1].trim();
  return words && words.toLowerCase() !== "serving" ? `${words.toLowerCase()} · ${grams} g` : `${grams} g`;
}

function macro(value: number | undefined, grams: number): number {
  if (value == null || !Number.isFinite(value)) return 0;
  const amount = (value * grams) / 100;
  return amount >= 10 ? Math.round(amount) : Math.round(amount * 10) / 10;
}

/**
 * The welcome wheel's cards, straight from the curated USDA SR Legacy
 * records: one household serving each, the energy and macros for it, and
 * the two micronutrients it gives the most of as a percent of the FDA
 * Daily Value. Unknown values never count as zero, and a nutrient whose
 * reference uses a different form (niacin) is never shown as a percent.
 */
export function wheelFoods(): WheelFood[] {
  const out: WheelFood[] = [];
  for (const item of WHEEL_FOODS) {
    const food = FOOD_MAP[item.foodId];
    if (!food) continue;
    const serving = food.servings[0] ?? { label: "100 g", grams: 100 };
    const grams = serving.grams;
    const per = food.per100g;
    const micros: WheelMicro[] = [];
    for (const id of HIGHLIGHT_NUTRIENTS) {
      const def = NUTRIENT_MAP[id];
      const value = per[id];
      if (!def || def.referenceFormNote || !def.dailyValue || value == null || !Number.isFinite(value)) continue;
      const percentDv = Math.round(((value * grams) / 100 / def.dailyValue) * 100);
      if (percentDv <= 0) continue;
      micros.push({ id, label: SHORT_LABEL[id] ?? def.label, percentDv });
    }
    micros.sort((a, b) => b.percentDv - a.percentDv);
    out.push({
      foodId: item.foodId,
      glyph: item.glyph,
      name: item.name,
      serving: servingText(serving.label, grams),
      kcal: Math.round(((per.energy ?? 0) * grams) / 100),
      protein: macro(per.protein, grams),
      carbs: macro(per.carbohydrates, grams),
      fat: macro(per.totalFat, grams),
      micros: micros.slice(0, 2),
    });
  }
  return out;
}
