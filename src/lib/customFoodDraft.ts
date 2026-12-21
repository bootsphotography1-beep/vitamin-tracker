import { customToFood } from "./foods";
import { energyProblem, energyProblemMessage } from "./nutritionPlausibility";
import { parsePerServing, servingGramsOf, servingUnitOf, validateForm, type FormErrors } from "./customFoodForm";
import type { CustomFoodDraft } from "./labelOcr";
import type { CustomFood } from "./storage";

/** One save path for a custom food draft, shared by the Custom food form and the package scan review, so a food
 *  typed in and a food read from its label are checked and stored the same way. */

/** The form's rules plus the plausibility check: numbers that cannot be right (165 kcal in a 1 g serving) block the
 *  save instead of being stored and logged. */
export function draftErrors(draft: CustomFoodDraft): FormErrors {
  const errs = validateForm(draft);
  if (Object.keys(errs).length === 0) {
    const per100g = customToFood({
      id: "check",
      name: draft.name.trim(),
      servingGrams: servingGramsOf(draft),
      servingLabel: "",
      perServing: parsePerServing(draft.values),
      createdAt: 0,
    }).per100g;
    const problem = energyProblem(per100g);
    if (problem) errs.serving = energyProblemMessage(problem, per100g.energy ?? 0);
  }
  return errs;
}

/** The stored record for a draft that passed draftErrors. Blank values stay unknown, never zero. */
export function customFoodFromDraft(draft: CustomFoodDraft, now = Date.now()): CustomFood {
  const servingUnitId = draft.servingUnitId ?? "g";
  const servingInput = Number(draft.servingGrams);
  return {
    id: `custom-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    name: draft.name.trim(),
    ...(draft.brand?.trim() ? { brand: draft.brand.trim() } : {}),
    ...(draft.gtinUpc?.trim() ? { gtinUpc: draft.gtinUpc.trim() } : {}),
    ...(draft.labelRegion ? { labelRegion: draft.labelRegion } : {}),
    ...(draft.supplement ? { supplement: true } : {}),
    ...(draft.sourceLabelPhotoScanned ? { sourceLabelPhotoScanned: true } : {}),
    ...(draft.category?.trim() ? { category: draft.category.trim() } : {}),
    // Typed foods only: the barcode flow has no opt-out (barcode foods are always checked).
    ...(!draft.gtinUpc && draft.shareOptOut === true ? { shareOptOut: true } : {}),
    servingGrams: servingGramsOf(draft),
    servingLabel: `${servingInput} ${servingUnitOf(servingUnitId).shortLabel}`,
    servingAmount: servingInput,
    servingUnitId,
    perServing: parsePerServing(draft.values),
    createdAt: now,
  };
}
