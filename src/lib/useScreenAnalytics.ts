import { useEffect, useRef } from "react";
import type { AppState, View } from "../state/AppStateContext";
import { trackEvent } from "./analytics";
import { pushOverlayScreen, setActiveTab, setBaseScreen, type ScreenProps } from "./screenTracking";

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
  /** The v7 intro covers the app (buddy + initial reminder setup steps). */
  intro?: boolean;
  desktop: boolean;
}

/** Stable analytics name for primary navigation tabs, or null for non-tab routes. */
export function tabNameFor(view: View, desktop: boolean): string | null {
  switch (view) {
    case "diary":
      return "today";
    case "nutrients":
      return "trends";
    case "recommendations":
      return desktop ? "mike" : "train";
    case "preferences":
      return desktop ? "settings" : null;
    default:
      return null;
  }
}

/** The analytics name of what the person is looking at. Topmost layer wins. */
export function screenNameFor(state: AppState, inputs: ScreenInputs): string {
  if (inputs.intro) return "onboarding_intro";
  if (inputs.onboarding) return inputs.onboardingStep ? `onboarding_${inputs.onboardingStep}` : "onboarding";
  if (state.portion) return "portion";
  if (state.customOpen) return "custom_food";
  if (state.search.open) return "food_search";
  if (state.quickLog.open) return `log_food_${state.quickLog.tab}`;
  if (state.mikeChatOpen) return "mike_chat";
  if (state.nutrientDetail) return "nutrient_detail";
  return VIEW_SCREENS[state.view] ?? state.view;
}

/** StrictMode-safe React hook for pushed overlay screens. Defers overlay removal
 *  to a microtask so React 18 StrictMode's synchronous mount -> cleanup -> remount
 *  reuses the active overlay instead of emitting 3 duplicate `$pageview` events. */
const pendingOverlayRemovals = new Map<string, Array<{ cancelled: boolean; remove: () => void }>>();

export function useOverlayScreen(screen: string | null, props?: ScreenProps): void {
  const layout = props?.layout;
  useEffect(() => {
    if (!screen) return undefined;
    const key = `${screen}:${layout ?? ""}`;
    const pending = pendingOverlayRemovals.get(key);
    let remove: () => void;
    if (pending && pending.length > 0) {
      const reused = pending.pop()!;
      reused.cancelled = true;
      if (pending.length === 0) pendingOverlayRemovals.delete(key);
      remove = reused.remove;
    } else {
      remove = pushOverlayScreen(screen, layout ? { layout } : {});
    }
    return () => {
      const token = { cancelled: false, remove };
      const list = pendingOverlayRemovals.get(key) ?? [];
      list.push(token);
      pendingOverlayRemovals.set(key, list);
      queueMicrotask(() => {
        const currentList = pendingOverlayRemovals.get(key);
        if (currentList) {
          const idx = currentList.indexOf(token);
          if (idx >= 0) currentList.splice(idx, 1);
          if (currentList.length === 0) pendingOverlayRemovals.delete(key);
        }
        if (!token.cancelled) token.remove();
      });
    };
  }, [screen, layout]);
}

/** Reports the current screen, active primary tab and every new food log. Mount once. */
export function useScreenAnalytics(state: AppState, inputs: ScreenInputs): void {
  const screen = screenNameFor(state, inputs);
  const layout = inputs.desktop ? "desktop" : "phone";
  const tab = inputs.onboarding || inputs.intro ? null : tabNameFor(state.view, inputs.desktop);
  const previousScreen = useRef(screen);

  useEffect(() => {
    setBaseScreen(screen, { layout });
  }, [screen, layout]);

  useEffect(() => {
    setActiveTab(tab, layout);
  }, [tab, layout]);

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
