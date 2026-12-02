/** Product switches for Mike.
 *
 *  Recipe suggestions are OFF for now (owner, 2026-12-01): Mike coaches —
 *  your day, nutrients, sleep and how you feel — and never returns recipe
 *  cards or the meal-plan tab. The recipe pipeline stays in the code, so
 *  turning this back on is one line. */
let recipesEnabled = false;

export function mikeRecipesEnabled(): boolean {
  return recipesEnabled;
}

/** Tests and previews only. */
export function setMikeRecipesEnabled(enabled: boolean): void {
  recipesEnabled = enabled;
}
