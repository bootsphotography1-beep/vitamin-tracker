/** Product switches for Mike.
 *
 *  Logging only (owner, 2026-12-09): "We should just remove meal suggestion for
 *  now until we get paying users, then we get a real API key. For now Mike
 *  should just log food into the diary." So Mike's AI answers (open chat,
 *  coaching and recipe ideas, which need the cloud model) and his recipe
 *  suggestions are both off. Typed, spoken, photographed and scanned food still
 *  logs to the diary; anything else gets one short local reply. Turn both back
 *  on once there is a paid model key. The weekly meal-plan tab stays hidden; it
 *  has its own switch.
 *
 *  Privacy: turning answers or recipes back on sends more to Gemini (chat text,
 *  a day summary with targets that can come from Apple Health). Before that,
 *  update AI_SENT_ITEMS / AI_SHEET_POINTS (AiConsentSheet.tsx), the privacy
 *  policy section 4 and the App Privacy notes, and bump AI_CONSENT_KEY. */
let recipesEnabled = false;
let answersEnabled = false;
let mealPlanEnabled = false;

/** Recipe suggestions (USDA-checked and online recipes). */
export function mikeRecipesEnabled(): boolean {
  return recipesEnabled;
}

/** Mike's AI answers: open conversation, coaching and recipe requests. Off =
 *  Mike only logs food; other lines get the local logging-only reply. */
export function mikeAnswersEnabled(): boolean {
  return answersEnabled;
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
export function setMikeAnswersEnabled(enabled: boolean): void {
  answersEnabled = enabled;
}

/** Tests and previews only. */
export function setMikeMealPlanEnabled(enabled: boolean): void {
  mealPlanEnabled = enabled;
}

/** Meal ideas: the reminder-linked "meal idea" screen (MealIdeaScreen, the `mealIdea` view and
 *  the /meal-idea route), its planner, and the meal-idea and recipe-idea entry points in Ask Mike
 *  and Meals. Off until the feature is designed (owner, 2026-12-10). Nothing is deleted. While
 *  this is off, every route, button and notification path checks it and lands on Today. */
export const MEAL_IDEAS_ENABLED = false;

let mealIdeasOn = MEAL_IDEAS_ENABLED;

/** Whether the meal-idea surfaces may be reached. */
export function mealIdeasEnabled(): boolean {
  return mealIdeasOn;
}

/** Tests and previews only. */
export function setMealIdeasEnabled(enabled: boolean): void {
  mealIdeasOn = enabled;
}
