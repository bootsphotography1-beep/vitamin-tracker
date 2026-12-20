/** Product switches for Mike.
 *
 *  Logging only (owner, 2026-12-09): "We should just remove meal suggestion for
 *  now until we get paying users, then we get a real API key. For now Mike
 *  should just log food into the diary." AI answers and meal ideas are off.
 *  Typed, spoken, photographed and scanned food still logs to the diary.
 *  The weekly meal-plan tab also has its own switch.
 *
 *  Privacy: turning answers or recipes back on sends more to Gemini (chat text,
 *  a day summary with targets that can come from Apple Health). Before that,
 *  update AI_SENT_ITEMS / AI_SHEET_POINTS (AiConsentSheet.tsx), the privacy
 *  policy section 4 and the App Privacy notes, and bump AI_CONSENT_KEY. */
let answersEnabled = false;
let mealPlanEnabled = false;

/** Recipe suggestions (USDA-checked and online recipes). */
export function mikeRecipesEnabled(): boolean {
  return mealIdeasEnabled();
}

/** Mike's AI answers: open conversation, coaching and recipe requests. Off =
 *  Mike only logs food; other lines get the local logging-only reply. */
export function mikeAnswersEnabled(): boolean {
  return answersEnabled;
}

/** The Meals "Plan" tab (weekly meal plan). Off until the owner asks for it. */
export function mikeMealPlanEnabled(): boolean {
  return mealIdeasEnabled() && mealPlanEnabled;
}

/** Tests and previews only. */
export function setMikeRecipesEnabled(enabled: boolean): void {
  setMealIdeasEnabled(enabled);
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
 *  and Meals. While off, meal-idea routes land on Today and recipe requests stay local. */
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

/** Coach (the paid lifting coach inside the Train tab). While off, opening
 *  Coach shows the "Under construction" screen, never triggers Coach's
 *  paywall/trial, and makes no LLM calls. Flip to `true` to re-enable Coach. */
export const COACH_ENABLED = false;

let coachOn = COACH_ENABLED;

/** Whether Coach chat, paywall/trial, and Coach guidance are enabled. */
export function coachEnabled(): boolean {
  return coachOn;
}

/** Tests and previews only. */
export function setCoachEnabled(enabled: boolean): void {
  coachOn = enabled;
}

/** Development builds only: `?coachPreview=1` opens the gateway Coach chat
 *  without the paywall so it can be checked. Always false in production. */
export function coachPreviewEnabled(): boolean {
  return import.meta.env.DEV && typeof location !== "undefined" && new URLSearchParams(location.search).get("coachPreview") === "1";
}

/** Quick Log (the premium notes-page logger on Today). While off, opening
 *  Quick Log shows the "Under construction" screen, never triggers its
 *  paywall/trial, and makes no LLM calls. Flip to `true` to re-enable Quick Log. */
export const QUICK_LOG_ENABLED = false;

let quickLogOn = QUICK_LOG_ENABLED;

/** Whether Quick Log on Today is enabled. */
export function quickLogEnabled(): boolean {
  return quickLogOn;
}

/** Tests and previews only. */
export function setQuickLogEnabled(enabled: boolean): void {
  quickLogOn = enabled;
}
