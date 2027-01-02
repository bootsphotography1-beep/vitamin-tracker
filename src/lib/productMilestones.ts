import { trackEvent, trackFirst } from "./analytics";

// The food and training flows can signal completion, but never supply an
// event name or properties (food, label, workout or watch payload).
export function customFoodCreated() {
  trackFirst("first_custom_food_created");
}

export function workoutLogged() {
  trackFirst("first_workout_logged");
}

export function watchConnected() {
  trackFirst("apple_watch_connected");
}

export function watchSynced() {
  watchConnected();
  trackEvent("apple_watch_synced");
}
