/** Product switches for Mike.
 *
 *  Logging only (owner, 2026-12-09): "We should just remove meal suggestion for
 *  now until we get paying users, then we get a real API key. For now Mike
 *  should just log food into the diary." AI answers and meal ideas are off.
 *  Typed, spoken and barcode-scanned food still logs to the diary.
 *  The weekly meal-plan tab also has its own switch.
 *
 *  Privacy: turning answers or recipes back on sends more to Gemini (chat text,
 *  a day summary with targets that can come from Apple Health). Before that,
 *  update AI_SENT_ITEMS / AI_SHEET_POINTS (AiConsentSheet.tsx), the privacy
 *  policy section 4 and the App Privacy notes, and bump AI_CONSENT_KEY.
 *  The same goes for COACH_CHAT_ENABLED and GATEWAY_TEXT_ENABLED below. */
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
export const COACH_ENABLED = true;

let coachOn = COACH_ENABLED;

/** Whether Coach chat, paywall/trial, and Coach guidance are enabled. */
export function coachEnabled(): boolean {
  return coachOn;
}

/** Tests and previews only. */
export function setCoachEnabled(enabled: boolean): void {
  coachOn = enabled;
}

/** Coach chat and every button that opens it. Hidden (Fin, 2027-01-01). Lifting guidance stays. */
export const COACH_CHAT_ENABLED = false;
let coachChatOn = COACH_CHAT_ENABLED;
export function coachChatEnabled(): boolean { return coachChatOn; }
/** Tests and previews only. */
export function setCoachChatEnabled(enabled: boolean): void { coachChatOn = enabled; }

/** Mike's LLM gateway serves meal photos only (Fin, 2027-01-01). Typed logs and package labels keep the older
 *  server route and its saved consent. */
export const GATEWAY_TEXT_ENABLED = false;
let gatewayTextOn = GATEWAY_TEXT_ENABLED;
export function gatewayTextEnabled(): boolean { return gatewayTextOn; }
/** Tests and previews only. */
export function setGatewayTextEnabled(enabled: boolean): void { gatewayTextOn = enabled; }

/** Quick Log: the notes and dictation logger in the + menu. Premium only (mike_pro or
 *  grandfathered founding members, Fin 2026-12-20). Other accounts see the access notice.
 *  While off, opening Quick Log shows the "Under construction" screen and makes no LLM calls. */
export const QUICK_LOG_ENABLED = true;

let quickLogOn = QUICK_LOG_ENABLED;

/** Whether Quick Log in the + menu is enabled. */
export function quickLogEnabled(): boolean {
  return quickLogOn;
}

/** Tests and previews only. */
export function setQuickLogEnabled(enabled: boolean): void {
  quickLogOn = enabled;
}

/** Meal estimation from camera or library only. Barcode and nutrition labels
 * are separate product lookup tools and stay free for everyone. Meal photos are for Mike Pro and
 * founding members only (Fin, 2027-01-01): ask `usePhotoLogging()`, which checks both. */
export const MEAL_PHOTOS_ENABLED = true;
let photosOn = MEAL_PHOTOS_ENABLED;
export function mealPhotosEnabled(): boolean { return photosOn; }
/** Tests and previews only. */
export function setMealPhotosEnabled(enabled: boolean): void { photosOn = enabled; }
