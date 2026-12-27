import { cupLabel, servingQuantity } from "./servingQuantity";
import { t } from "../i18n";
import { effectiveServingGrams } from "./cookedWeight";
import { customToFood } from "./foods";
import { rawAmounts } from "./rawFood";
import { MAX_KCAL_PER_100G_ONLINE, energyProblem, energyProblemMessage } from "./nutritionPlausibility";
import { groupThousands } from "./format";
import {
  ERR_COOKED_DENSITY,
  cookedWeightOf,
  parsePerServing,
  servingGramsOf,
  servingUnitOf,
  validateForm,
  type FormErrors,
} from "./customFoodForm";
import type { CustomFoodDraft } from "./labelOcr";
import type { CustomFood } from "./storage";

/** One save path for a custom food draft, shared by the Custom food form and the package scan review, so a food
 *  typed in and a food read from its label are checked and stored the same way. */

/** The form's rules plus the plausibility check: numbers that cannot be right (165 kcal in a 1 g serving) block the
 *  save instead of being stored and logged. The serving as typed is checked first (it is what the label says), then
 *  the cooked weight, so the message lands on the field that causes it.
 *  Typed labels get the same ceiling as online records: real oils pass 900 kcal per 100 once the label rounds energy
 *  to the nearest 10 and states the serving as a volume (14 ml of MCT oil, 130 kcal, is 929). */
export function draftErrors(draft: CustomFoodDraft): FormErrors {
  const errs = validateForm(draft);
  if (Object.keys(errs).length === 0) {
    const check = (servingGrams: number) => {
      const per100g = customToFood({
        id: "check",
        name: draft.name.trim(),
        servingGrams,
        servingLabel: "",
        perServing: parsePerServing(draft.values),
        createdAt: 0,
      }).per100g;
      const problem = energyProblem(per100g, { maxKcal: MAX_KCAL_PER_100G_ONLINE });
      return problem ? { problem, kcal: per100g.energy ?? 0 } : null;
    };
    const entered = servingGramsOf(draft);
    const cooked = cookedWeightOf(draft);
    const typed = check(entered);
    const basis = servingUnitOf(draft.servingUnitId).kind === "volume" ? "ml" : "g";
    if (typed) errs.serving = energyProblemMessage(typed.problem, typed.kcal, basis);
    else if (cooked) {
      const after = check(effectiveServingGrams(entered, cooked));
      if (after) {
        errs.cookedWeight = after.problem === "over-900-per-100g"
          ? t(ERR_COOKED_DENSITY, { rounded: groupThousands(Math.round(after.kcal)) })
          : energyProblemMessage(after.problem, after.kcal);
      }
    }
  }
  return errs;
}

/** The stored record for a draft that passed draftErrors. Blank values stay unknown, never zero. */
export function customFoodFromDraft(draft: CustomFoodDraft, now = Date.now()): CustomFood {
  const servingUnitId = draft.servingUnitId ?? "g";
  const servingInput = servingQuantity(draft.servingGrams);
  // With a cooked weight the serving fields describe the cooked amount, and the typed serving is kept beside them.
  const cooked = cookedWeightOf(draft);
  // Calculated from a raw food: not a label, so it takes no barcode and never goes to the public database.
  const raw = draft.rawFood;
  const perServing = parsePerServing(draft.values);
  if (raw) {
    // Every nutrient the source has, including those the form has no row for; typed ones stay as typed (or blank).
    const all = rawAmounts(raw.per100g, servingGramsOf(draft));
    for (const id of raw.typed) delete all[id];
    Object.assign(perServing, { ...all, ...perServing });
  }
  return {
    id: `custom-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    name: draft.name.trim(),
    ...(draft.brand?.trim() ? { brand: draft.brand.trim() } : {}),
    ...(!raw && draft.gtinUpc?.trim() ? { gtinUpc: draft.gtinUpc.trim() } : {}),
    ...(draft.labelRegion ? { labelRegion: draft.labelRegion } : {}),
    ...(draft.supplement ? { supplement: true } : {}),
    ...(!raw && draft.sourceLabelPhotoScanned ? { sourceLabelPhotoScanned: true } : {}),
    ...(draft.category?.trim() ? { category: draft.category.trim() } : {}),
    // Typed foods only: the barcode flow has no opt-out (barcode foods are always checked).
    ...(raw || (!draft.gtinUpc && draft.shareOptOut === true) ? { shareOptOut: true } : {}),
    servingGrams: effectiveServingGrams(servingGramsOf(draft), cooked),
    servingLabel: cooked ? `${cooked.amount} ${cooked.unit}` : servingUnitId === "cup" ? cupLabel(draft.servingGrams.trim()) : `${servingInput} ${servingUnitOf(servingUnitId).shortLabel}`,
    servingAmount: cooked ? cooked.amount : servingInput,
    servingUnitId: cooked ? cooked.unit : servingUnitId,
    ...(cooked ? { uncookedServing: { amount: servingInput, unitId: servingUnitId, grams: servingGramsOf(draft) } } : {}),
    perServing,
    createdAt: now,
  };
}
