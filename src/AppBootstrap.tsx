import { useEffect } from "react";
import { AuthProvider } from "./state/AuthContext";
import { App, type WelcomeAction } from "./App";
import type { WelcomeHandoffState } from "./components/firstmeal/FirstMealWelcome";
import { preloadCatalogFor } from "./data/catalogAccess";
import { loadState, readFoodLogDrafts } from "./lib/storage";
import { markCatalogPreloadEnd, markCatalogPreloadStart } from "./lib/startupMarks";

const { state: stored } = loadState();
const savedFoodIds = [
  ...stored.diary.map((entry) => entry.foodId),
  ...stored.savedPortions.map((portion) => portion.foodId),
  ...readFoodLogDrafts(stored).map((draft) => draft.food?.foodId ?? ""),
  ...(stored.firstMeal?.draft?.rows.map((row) => row.food.foodId) ?? []),
];
markCatalogPreloadStart();
await preloadCatalogFor(savedFoodIds).catch(() => {
  // Curated and cached foods still resolve. The search route can retry loading
  // the bundled catalogue if the first request was interrupted.
});
markCatalogPreloadEnd(savedFoodIds);

export interface AppBootstrapProps {
  initialWelcomeAction?: WelcomeAction | null;
  welcomeHandoff?: WelcomeHandoffState;
  /** Fired once saved data is loaded (this module only evaluates after the
   *  preload above) and the app has painted two frames. The cold-start splash
   *  waits on it before cross-fading out. */
  onReady?: () => void;
}

export default function AppBootstrap({ initialWelcomeAction, welcomeHandoff, onReady }: AppBootstrapProps) {
  useEffect(() => {
    if (!onReady) return;
    let cancelled = false;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        if (!cancelled) onReady();
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
    // Fire once per mount; onReady identity is not a trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <AuthProvider>
      <App initialWelcomeAction={initialWelcomeAction} welcomeHandoff={welcomeHandoff} />
    </AuthProvider>
  );
}
