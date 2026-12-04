import React, { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import ReactDOM from "react-dom/client";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/newsreader/latin-400.css";
import "@fontsource/newsreader/latin-400-italic.css";
import "./styles/app.css";
import { applyStoredMikeTheme } from "./lib/mikeCustomization";
import { FirstMealWelcome, type WelcomeHandoffState } from "./components/firstmeal/FirstMealWelcome";
import type { AppBootstrapProps } from "./AppBootstrap";
import { initAnalytics, trackEvent } from "./lib/analytics";
import { ColdStartSplash, isColdStartSplashHeld, markColdStartDone, shouldShowColdStartSplash } from "./components/ColdStartSplash";
import { transitionOnboarding } from "./components/firstmeal/transitionOnboarding";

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

/** Fast-path root for fresh first launches: paints the welcome (the nutrient
 *  ring reveal) immediately (~180 KB entry chunk instead of blocking on the 2.5 MB app +
 *  offline USDA catalog), while AppBootstrap hydrates in the background and
 *  takes over seamlessly with zero visual reset. */
function FreshLaunchShell() {
  const [AppMod, setAppMod] = useState<React.ComponentType<AppBootstrapProps> | null>(null);
  const [pendingAction, setPendingAction] = useState<WelcomeAction | null>(null);
  /** Mirrors `pendingAction` for the import callback below, which outlives the
   *  render that started it. */
  const queuedRef = useRef<WelcomeAction | null>(null);
  const queue = (action: WelcomeAction) => {
    queuedRef.current = action;
    setPendingAction(action);
  };
  const personalizeRef = useRef<HTMLButtonElement>(null);
  /** The ring reveal's timeline, so the hydrated app joins it instead of
   *  restarting it. */
  const handoffRef = useRef<WelcomeHandoffState>({
    revealStartedAt: null,
    revealDone: false,
  });

  useEffect(() => {
    let active = true;
    void (async () => {
      const mod = await import("./AppBootstrap");
      if (!active) return;
      const mount = () => setAppMod(() => mod.default);
      if (queuedRef.current === null) {
        // Nobody has tapped: the welcome hydrates in place, with nothing to see.
        mount();
        return;
      }
      // A tap is waiting on the app. Hand it over through the same overlapping
      // step transition every other step uses, so the name (or sign-in) step
      // arrives over the welcome instead of replacing it. The welcome stays on
      // screen until the next step's code is in, and the mount is committed in
      // one task (`sync`) so the browser's picture of the new step is whole.
      const { preloadQueuedScreen } = await import("./components/firstmeal/FirstMealFlow");
      let queued = queuedRef.current;
      while (queued !== null) {
        await preloadQueuedScreen(queued);
        if (queuedRef.current === queued) break;
        queued = queuedRef.current;
      }
      if (!active) return;
      transitionOnboarding("forward", mount, "journey", { sync: true });
    })();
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
              queue("get-started");
            }}
            onSignIn={() => {
              trackEvent("onboarding_welcome_action", { action: "sign_in", from_you: false, fast_shell: true });
              queue("sign-in");
            }}
            onStartMeal={() => {
              trackEvent("onboarding_welcome_action", { action: "start_meal", from_you: false, fast_shell: true });
              queue("get-started");
            }}
            onPersonalize={() => {
              trackEvent("onboarding_welcome_action", { action: "personalize", from_you: false, fast_shell: true });
              queue("get-started");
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

/** Returning-user cold start: the splash paints first, the app (and its saved
 *  data) loads behind it, and the splash cross-fades out once the app has
 *  painted (min 600 ms). Warm launches never reach this component. */
function ColdStartRoot() {
  const [AppMod, setAppMod] = useState<React.ComponentType<AppBootstrapProps> | null>(null);
  const [appReady, setAppReady] = useState(false);
  const [splashDone, setSplashDone] = useState(false);

  useEffect(() => {
    let active = true;
    import("./AppBootstrap").then((mod) => {
      if (active) setAppMod(() => mod.default);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <>
      {AppMod ? <AppMod onReady={() => setAppReady(true)} /> : null}
      {splashDone ? null : <ColdStartSplash ready={appReady} onDone={() => setSplashDone(true)} />}
    </>
  );
}

const root = ReactDOM.createRoot(document.getElementById("root")!);

if (isColdStartSplashHeld() || (!isFreshFirstLaunch() && shouldShowColdStartSplash())) {
  root.render(
    <React.StrictMode>
      <ColdStartRoot />
    </React.StrictMode>,
  );
} else if (isFreshFirstLaunch()) {
  // The welcome is the first thing a new user sees; there is no splash to wait behind.
  markColdStartDone();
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
