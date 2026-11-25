import { AuthProvider } from "./state/AuthContext";
import { App, type WelcomeAction } from "./App";
import type { WelcomeHandoffState } from "./components/firstmeal/FirstMealWelcome";
import { preloadCatalogFor } from "./data/catalogAccess";
import { loadState, readFoodLogDrafts } from "./lib/storage";

const { state: stored } = loadState();
await preloadCatalogFor([
  ...stored.diary.map((entry) => entry.foodId),
  ...stored.savedPortions.map((portion) => portion.foodId),
  ...readFoodLogDrafts(stored).map((draft) => draft.food?.foodId ?? ""),
  ...(stored.firstMeal?.draft?.rows.map((row) => row.food.foodId) ?? []),
]).catch(() => {
  // Curated and cached foods still resolve. The search route can retry loading
  // the bundled catalogue if the first request was interrupted.
});

export interface AppBootstrapProps {
  initialWelcomeAction?: WelcomeAction | null;
  welcomeHandoff?: WelcomeHandoffState;
}

export default function AppBootstrap({ initialWelcomeAction, welcomeHandoff }: AppBootstrapProps) {
  return (
    <AuthProvider>
      <App initialWelcomeAction={initialWelcomeAction} welcomeHandoff={welcomeHandoff} />
    </AuthProvider>
  );
}
