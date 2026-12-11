import { useEffect, useRef } from "react";
import type { AppState, View } from "../state/AppStateContext";
import { trackEvent } from "./analytics";
import { setBaseScreen } from "./screenTracking";

const VIEW_SCREENS: Record<View, string> = {
  diary: "today",
  nutrients: "charts",
  recommendations: "mike",
  preferences: "settings",
  mascotItems: "settings",
  education: "education",
  account: "account",
  signin: "signin",
  rhythm: "rhythm",
  reminders: "reminders",
  dailyPlan: "daily_plan",
  mealIdea: "meal_idea",
  timing: "timing",
  help: "help",
};

export interface ScreenInputs {
  /** The onboarding flow covers the app. */
  onboarding: boolean;
  /** The onboarding step on screen, when known. */
  onboardingStep?: string | null;
  desktop: boolean;
}

/** The analytics name of what the person is looking at. Topmost layer wins. */
export function screenNameFor(state: AppState, inputs: ScreenInputs): string {
  if (inputs.onboarding) return inputs.onboardingStep ? `onboarding_${inputs.onboardingStep}` : "onboarding";
  if (state.portion) return "portion";
  if (state.customOpen) return "custom_food";
  if (state.search.open) return "food_search";
  if (state.quickLog.open) return `log_food_${state.quickLog.tab}`;
  if (state.mikeChatOpen) return "mike_chat";
  if (state.nutrientDetail) return "nutrient_detail";
  return VIEW_SCREENS[state.view] ?? state.view;
}

/** Reports the current screen and every new food log. Mount once. */
export function useScreenAnalytics(state: AppState, inputs: ScreenInputs): void {
  const screen = screenNameFor(state, inputs);
  const layout = inputs.desktop ? "desktop" : "phone";
  const nutrient = !inputs.onboarding && !state.privateNutrientDetail && state.nutrientDetail ? state.nutrientDetail : null;
  const previousScreen = useRef(screen);

  useEffect(() => {
    setBaseScreen(screen, { layout, ...(nutrient ? { nutrient } : {}) });
  }, [screen, layout, nutrient]);

  const rewardId = state.logReward?.id ?? null;
  const lastReward = useRef(rewardId);
  useEffect(() => {
    const before = previousScreen.current;
    previousScreen.current = screen;
    if (!rewardId || rewardId === lastReward.current) {
      lastReward.current = rewardId;
      return;
    }
    lastReward.current = rewardId;
    trackEvent("food_logged", {
      items: state.logReward?.entryIds.length ?? 0,
      first_meal: state.logReward?.kind === "first-meal",
      from_screen: before,
      layout,
    });
  }, [rewardId, screen, layout, state.logReward]);
}
