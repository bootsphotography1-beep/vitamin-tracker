import { AuthProvider } from "./state/AuthContext";
import { App, type WelcomeAction } from "./App";
import type { WelcomeHandoffState } from "./components/firstmeal/FirstMealWelcome";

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
