import { defaultMealConfig, normalizeMealConfig, resolveLogMeal, type MealConfig, type MealId } from "../../../src/lib/diaryMeals";

/**
 * The person's own meals, as the MCP service sees them.
 *
 * The tool's `meal` parameter stays the four default ids (breakfast, lunch, dinner, snacks). The account may have hidden a
 * default (Meals in the app). A log must never land in a meal the person hid, so it goes to the FIRST VISIBLE meal instead
 * (which may be a meal the person added: its id is a lowercase uuid).
 *
 * Source: the synced account document `diary_meals` in `account_documents`, body `{ v: 1, value: MealRecord[] }` (the same
 * row the app's sync engine writes). Read with the grant's own session, so it is the person's own row. No document, an
 * unreadable table or a malformed body all mean "the four defaults": the requested meal is used as is.
 */

/** The account's meal config from an `account_documents.diary_meals` body (or null/garbage = the four defaults). Never throws. */
export function mealConfigFromDocument(body: unknown): MealConfig {
  const value = body && typeof body === "object" ? (body as { value?: unknown }).value : undefined;
  if (!Array.isArray(value)) return defaultMealConfig();
  return normalizeMealConfig({ v: 1, meals: value });
}

/** The meal a log goes to: `requested` when it is a visible meal on this account, else the first visible meal. */
export function resolveAccountMeal(requested: MealId, documentBody: unknown): MealId {
  return resolveLogMeal(mealConfigFromDocument(documentBody), requested);
}
