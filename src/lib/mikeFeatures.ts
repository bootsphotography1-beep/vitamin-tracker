/** Product switches for Mike.
 *
 *  Recipe suggestions are ON again (owner, 2026-12-07: "let him develop
 *  recipes from online"). Mike suggests USDA-checked and online recipes that
 *  fit the time of day and the calories left. The weekly meal-plan tab stays
 *  hidden; it has its own switch. */
let recipesEnabled = true;
let mealPlanEnabled = false;

export function mikeRecipesEnabled(): boolean {
  return recipesEnabled;
}

/** The Meals "Plan" tab (weekly meal plan). Off until the owner asks for it. */
export function mikeMealPlanEnabled(): boolean {
  return mealPlanEnabled;
}

/** Tests and previews only. */
export function setMikeRecipesEnabled(enabled: boolean): void {
  recipesEnabled = enabled;
}

/** Tests and previews only. */
export function setMikeMealPlanEnabled(enabled: boolean): void {
  mealPlanEnabled = enabled;
}
