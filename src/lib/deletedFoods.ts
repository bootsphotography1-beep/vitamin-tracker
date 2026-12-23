/**
 * Keeps the device's food memory in step with deleted custom foods, and answers "did the person delete this?" for
 * the lists built from history (recents, favourites, learned picks, typed lines). Logged history is never changed.
 */
import { forgetDeletedFood, isHiddenBarcodeFood, rememberedBarcodeFoods, restoreForgottenFood } from "./barcodeLookup";
import { readFavourites } from "./foodFavourites";
import { customToFood } from "./foods";
import type { CustomFood, PersistedState } from "./storage";

type History = Pick<PersistedState, "diary" | "customFoods" | "savedPortions" | "customRecipes">;

export function isDeletedFood(id: string, customFoods: readonly CustomFood[]): boolean {
  return customFoods.some((food) => food.id === id && food.archived) || isHiddenBarcodeFood(id);
}

function referencedIds(state: History): (id: string) => boolean {
  const ids = new Set<string>([
    ...state.diary.map((entry) => entry.foodId),
    ...state.savedPortions.map((portion) => portion.foodId),
    ...(state.customRecipes ?? []).flatMap((recipe) => recipe.ingredients.map((ingredient) => ingredient.foodId)),
    ...readFavourites().map((favourite) => favourite.foodId),
  ]);
  return (id) => ids.has(id);
}

/** Purge foods deleted (or archived) between `previous` and now, here or through sync; restore undone ones. */
export function syncDeletedFoods(previous: readonly CustomFood[], state: History): void {
  const live = new Map(state.customFoods.filter((food) => !food.archived).map((food) => [food.id, food]));
  const wasLive = new Set(previous.filter((food) => !food.archived).map((food) => food.id));
  const isReferenced = referencedIds(state);
  for (const food of previous) {
    if (wasLive.has(food.id) && !live.has(food.id)) forgetDeletedFood(food, isReferenced, customToFood(food));
  }
  for (const id of live.keys()) {
    if (!wasLive.has(id)) restoreForgottenFood(id);
  }
}

/** Earlier builds left copies of scanned custom foods behind; clear the ones whose food is deleted. Only the copies:
 *  an online product with the same barcode may have been scanned since, and that one is the person's current choice. */
export function purgeLeftoverFoods(state: History): void {
  const live = new Set(state.customFoods.filter((food) => !food.archived).map((food) => food.id));
  const isReferenced = referencedIds(state);
  for (const copy of rememberedBarcodeFoods()) {
    if (copy.id.startsWith("custom-") && !live.has(copy.id)) forgetDeletedFood({ id: copy.id }, isReferenced);
  }
}
