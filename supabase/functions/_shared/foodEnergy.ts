import { MAX_KCAL_PER_100G_ONLINE } from "./energyPlausibility.ts";

/** Shared by the app, Edge Functions and bulk imports. All values are per 100 g. */
type Amounts = Record<string, unknown>;

function amount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

// Ingredient lists in older caches sometimes survive without a polyol weight.
// In that case a carb estimate for a sweetener can be hundreds of kcal too high.
const sweetener = /\b(erythritol|xylitol|maltitol|sorbitol|mannitol|isomalt|lactitol|allulose|polyols?|sugar[- ]alcohols?)\b/i;

export function foodEnergy(n: Amounts, name?: string, ingredients?: string | null): number | undefined {
  const kcal = amount(n.energy);
  if (kcal !== undefined && kcal <= MAX_KCAL_PER_100G_ONLINE) return kcal; // Includes a declared zero.
  const kj = amount(n.energyKj) ?? amount(n.energyKJ) ?? amount(n["energy-kj"]);
  if (kj !== undefined && kj <= MAX_KCAL_PER_100G_ONLINE * 4.184) return kj / 4.184;

  const protein = amount(n.protein);
  const fat = amount(n.totalFat);
  const carbs = amount(n.carbohydrates);
  const fiber = amount(n.fiber) ?? 0;
  const polyols = amount(n.polyols) ?? amount(n.sugarAlcohols) ?? amount(n.sugarAlcohol);
  // Allow for label rounding, but not e.g. 100 g protein plus 40 g fibre.
  if ((protein ?? 0) + (fat ?? 0) + Math.max(carbs ?? 0, fiber + (polyols ?? 0)) > 110) return undefined;
  if (carbs && !polyols && (sweetener.test(name ?? "") || sweetener.test(ingredients ?? ""))) return undefined;
  // Mike stores total carbs (including fibre). Don't assign 4 kcal/g to fibre
  // or polyols, whose energy varies by type. No usable grams means unknown,
  // except when all three macros are explicitly zero.
  const available = Math.max(0, (carbs ?? 0) - fiber - (polyols ?? 0));
  const estimate = 4 * ((protein ?? 0) + available) + 9 * (fat ?? 0);
  if (estimate > 0 && estimate <= MAX_KCAL_PER_100G_ONLINE) return estimate;
  return protein === 0 && fat === 0 && carbs === 0 && !fiber && !polyols ? 0 : undefined;
}

/** Fill missing energy on a normalized map without changing reported values. */
export function fillFoodEnergy(n: Record<string, number>, name?: string, ingredients?: string | null) {
  if (n.energy != null) return;
  const kcal = foodEnergy(n, name, ingredients);
  if (kcal !== undefined) n.energy = kcal;
}
