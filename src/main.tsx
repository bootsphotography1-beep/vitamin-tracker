import React, { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import ReactDOM from "react-dom/client";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/newsreader/latin-400.css";
import "@fontsource/newsreader/latin-400-italic.css";
import "./styles/global.css";
import "./styles/mike-ios-redesign.css";
import "./styles/mike-themes.css";
import { applyStoredMikeTheme } from "./lib/mikeCustomization";
import { FirstMealWelcome, type WelcomeHandoffState } from "./components/firstmeal/FirstMealWelcome";
import type { AppBootstrapProps } from "./AppBootstrap";
import { initAnalytics, trackEvent } from "./lib/analytics";

applyStoredMikeTheme();
initAnalytics();

type WelcomeAction = "get-started" | "sign-in";

const STORAGE_KEY = "bloom:v1";

function isFreshFirstLaunch(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === null;
  } catch {
    return true;
  }
}

/** Fast-path root for fresh first launches: paints the Levitating Feast welcome
 *  immediately (~180 KB entry chunk instead of blocking on the 2.5 MB app +
 *  offline USDA catalog), while AppBootstrap hydrates in the background and
 *  takes over seamlessly with zero visual reset. */
function FreshLaunchShell() {
  const [AppMod, setAppMod] = useState<React.ComponentType<AppBootstrapProps> | null>(null);
  const [pendingAction, setPendingAction] = useState<WelcomeAction | null>(null);
  const personalizeRef = useRef<HTMLButtonElement>(null);
  const handoffRef = useRef<WelcomeHandoffState>({
    phase: "collage",
    displayKcal: 0,
    hasCountedOnce: false,
    userInteracted: false,
  });

  useEffect(() => {
    let active = true;
    import("./AppBootstrap").then((mod) => {
      if (active) setAppMod(() => mod.default);
    });
    return () => {
      active = false;
    };
  }, []);

  if (AppMod) {
    return (
      <AppMod
        initialWelcomeAction={pendingAction}
        welcomeHandoff={handoffRef.current}
      />
    );
  }

  return (
    <div
      className="fm-overlay fm-journey"
      data-testid="fm-overlay"
      data-step="welcome"
      data-welcome-bleed="true"
      role="dialog"
      aria-modal="true"
      aria-label="Log your first meal — Welcome"
      tabIndex={-1}
    >
      <div className="fm-journey-viewport">
        <div className="fm-step-host" data-direction="forward">
          <FirstMealWelcome
            onExit={() => {}}
            onGetStarted={() => {
              trackEvent("onboarding_welcome_action", { action: "get_started", from_you: false, fast_shell: true });
              setPendingAction("get-started");
            }}
            onSignIn={() => {
              trackEvent("onboarding_welcome_action", { action: "sign_in", from_you: false, fast_shell: true });
              setPendingAction("sign-in");
            }}
            onStartMeal={() => {
              trackEvent("onboarding_welcome_action", { action: "start_meal", from_you: false, fast_shell: true });
              setPendingAction("get-started");
            }}
            onPersonalize={() => {
              trackEvent("onboarding_welcome_action", { action: "personalize", from_you: false, fast_shell: true });
              setPendingAction("get-started");
            }}
            personalizeRef={personalizeRef}
            settled={false}
            fromYou={false}
            profileSaved={false}
            handoff={handoffRef.current}
          />
        </div>
      </div>
    </div>
  );
}

const root = ReactDOM.createRoot(document.getElementById("root")!);

if (isFreshFirstLaunch()) {
  root.render(
    <React.StrictMode>
      <FreshLaunchShell />
    </React.StrictMode>,
  );
} else {
  const { default: AppBootstrap } = await import("./AppBootstrap");
  flushSync(() => {
    root.render(
      <React.StrictMode>
        <AppBootstrap />
      </React.StrictMode>,
    );
  });
}
