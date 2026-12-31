import React, { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import ReactDOM from "react-dom/client";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "./styles/app.css";
import "./styles/app-depth.css";
import "./styles/editorial-type.css";
import "./styles/nutrient-families.css";
import "./styles/bone-mono/tokens.css";
import "./styles/bone-mono/chrome.css";
import "./styles/bone-mono/today.css";
import "./styles/bone-mono/mike.css";
import "./styles/bone-mono/onboarding.css";
import "./styles/v7/v7.css";
import "./styles/v7/skin.css";
import "./styles/v7/glass.css";
import "./styles/v7/run15.css";
import "./styles/v7/run18.css";
import "./styles/v7/run21.css";
import "./styles/v7/type.css";
import "./styles/motion-tokens.css";
import "./styles/popover.css";
import "./styles/v7/hybrid-dark.css";
import "./styles/v7/scroll-chrome.css";
import "./styles/glass/elevated-hybrid.css";
import { applyStoredMikeTheme } from "./lib/mikeCustomization";
import { installGlobalTapHaptics } from "./lib/haptics";
import { FirstMealWelcome, type WelcomeHandoffState } from "./components/firstmeal/FirstMealWelcome";
import { SPLASH_LANDED_EVENT } from "./components/firstmeal/WelcomeNutrientRing";
import type { AppBootstrapProps } from "./AppBootstrap";
import { initAnalytics, trackEvent } from "./lib/analytics";
import { installGlobalCrashHandlers } from "./lib/crashReporting";
import { reportAppReady } from "./lib/perfTiming";
import { startScreenTracking } from "./lib/screenTracking";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import {
  ColdStartSplash,
  isColdStartSplashHeld,
  isNativeShell,
  markColdStartDone,
  shouldShowColdStartSplash,
} from "./components/ColdStartSplash";
import { transitionOnboarding } from "./components/firstmeal/transitionOnboarding";
import { markBootstrapResolved, markSplashExit, markStartupEntry, markStartupReady, reportFreshStartupReady } from "./lib/startupMarks";
import { initLocale, isDesktopShellViewport } from "./i18n";
import { useT } from "./i18n";
import "./styles/i18n.css";

markStartupEntry();
applyStoredMikeTheme();
// The app language (saved choice, else the device's) and its interface copy,
// before the first paint so nothing renders in English first. English and the
// desktop shell resolve at once; another language is one local JSON chunk.
await initLocale({ desktopShell: isDesktopShellViewport() });

initAnalytics();
// Uncaught errors, unhandled rejections and last run's native crash, scrubbed (crashReporting.ts).
installGlobalCrashHandlers();
startScreenTracking();
// Design comparisons require an explicit request in development. The release
// bundle never imports the switcher or the alternate layouts.
if (import.meta.env.MODE === "canvas-preview" ||
    (import.meta.env.DEV && (new URLSearchParams(location.search).has("canvas") || sessionStorage.getItem("mike:canvas-preview")))) {
  (await import("./lib/canvasPreview")).startCanvasPreview();
} else {
  (await import("./components/canvas/dashboard")).installDashboard();
}
// Food search variations to try (Dec 30): the same rule. The release bundle never imports them.
if (import.meta.env.MODE === "food-search-preview" ||
    (import.meta.env.DEV && (new URLSearchParams(location.search).has("search") || sessionStorage.getItem("mike:food-search-preview")))) {
  (await import("./lib/foodSearchPreview")).startFoodSearchPreview();
}
installGlobalTapHaptics();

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
 *  takes over seamlessly with zero visual reset. Inside the iOS app
 *  (`withSplash`) the cold-start splash sits over it first and hands its ring
 *  to the welcome's (see ColdStartSplash); the welcome holds its sweep until
 *  that has landed. */
function FreshLaunchShell({ withSplash }: { withSplash: boolean }) {
  const t = useT();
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
    // First native launch: the splash is up over the Welcome, which holds its
    // sweep until the splash's ring has landed on its own.
    holdForSplash: withSplash,
    fromSplash: withSplash,
  });
  const [splashUp, setSplashUp] = useState(withSplash);
  /** The splash's ring has landed (or the splash ended some other way): the
   *  Welcome starts its sweep, in the commit that removes the splash. */
  const releaseSplash = useRef(() => {
    const handoff = handoffRef.current;
    if (!handoff.holdForSplash) return;
    handoff.holdForSplash = false;
    window.dispatchEvent(new Event(SPLASH_LANDED_EVENT));
  }).current;

  useEffect(() => {
    let active = true;
    void (async () => {
      const mod = await import("./AppBootstrap");
      if (!active) return;
      markBootstrapResolved();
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
      transitionOnboarding("forward", mount, "journey", { sync: true, lift: queued === "get-started" });
    })();
    return () => {
      active = false;
    };
  }, []);

  const splash = splashUp ? (
    <ColdStartSplash ready handoff onLanded={releaseSplash} onDone={() => { markSplashExit(); setSplashUp(false); }} />
  ) : null;

  if (AppMod) {
    return (
      <>
        <AppMod
          initialWelcomeAction={pendingAction}
          welcomeHandoff={handoffRef.current}
          onReady={() => {
            reportFreshStartupReady?.();
            reportAppReady("first_launch");
          }}
        />
        {splash}
      </>
    );
  }

  return (
    <>
      <div
        className="fm-overlay fm-journey"
        data-testid="fm-overlay"
        data-step="welcome"
        data-welcome-bleed="true"
        role="dialog"
        aria-modal="true"
        aria-label={t("Log your first meal — Welcome")}
        tabIndex={-1}
      >
        <div className="fm-journey-viewport">
          <div className="fm-step-host" data-direction="forward">
            <FirstMealWelcome
              onExit={() => {}}
              onGetStarted={() => {
                if (queuedRef.current !== null) return;
                trackEvent("onboarding_welcome_action", { action: "get_started", from_you: false, fast_shell: true });
                queue("get-started");
              }}
              onSignIn={() => {
                if (queuedRef.current !== null) return;
                trackEvent("onboarding_welcome_action", { action: "sign_in", from_you: false, fast_shell: true });
                queue("sign-in");
              }}
              onStartMeal={() => {
                if (queuedRef.current !== null) return;
                trackEvent("onboarding_welcome_action", { action: "start_meal", from_you: false, fast_shell: true });
                queue("get-started");
              }}
              onPersonalize={() => {
                if (queuedRef.current !== null) return;
                trackEvent("onboarding_welcome_action", { action: "personalize", from_you: false, fast_shell: true });
                queue("get-started");
              }}
              personalizeRef={personalizeRef}
              settled={false}
              fromYou={false}
              handoff={handoffRef.current}
            />
          </div>
        </div>
      </div>
      {splash}
    </>
  );
}

/** Returning-user cold start: the splash paints first, the app (and its saved
 *  data) loads behind it, and the splash dissolves once the app has painted
 *  (min 600 ms). Warm launches never reach this component. */
let appChunk: Promise<typeof import("./AppBootstrap")> | null = null;
/** The app chunk's import starts before the splash first renders (see below), so it loads and runs alongside the
 *  splash's first frames and the hold, which is what lets Today be ready by the storyboard's hold end. */
function loadAppBootstrap() {
  appChunk ??= import("./AppBootstrap").then((mod) => {
    markBootstrapResolved();
    return mod;
  });
  return appChunk;
}

function ColdStartRoot() {
  const [AppMod, setAppMod] = useState<React.ComponentType<AppBootstrapProps> | null>(null);
  const [appReady, setAppReady] = useState(false);
  const [splashDone, setSplashDone] = useState(false);

  useEffect(() => {
    let active = true;
    loadAppBootstrap().then((mod) => {
      if (active) setAppMod(() => mod.default);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <>
      {AppMod ? <AppMod onReady={() => {
        markStartupReady();
        reportAppReady("splash");
        setAppReady(true);
      }} /> : null}
      {splashDone ? null : <ColdStartSplash ready={appReady} onDone={() => { markSplashExit(); setSplashDone(true); }} />}
    </>
  );
}

const root = ReactDOM.createRoot(document.getElementById("root")!);

if (import.meta.env.DEV && window.location.hash.startsWith("#/dev/gallery")) {
  // Dev-only v7 component gallery (never part of a production build).
  const { DevGallery } = await import("./components/v7/DevGallery");
  root.render(
    <AppErrorBoundary>
      <DevGallery />
    </AppErrorBoundary>,
  );
} else if (isColdStartSplashHeld() || (!isFreshFirstLaunch() && shouldShowColdStartSplash())) {
  void loadAppBootstrap();
  root.render(
    <React.StrictMode>
      <AppErrorBoundary>
        <ColdStartRoot />
      </AppErrorBoundary>
    </React.StrictMode>,
  );
} else if (isFreshFirstLaunch()) {
  // Inside the iOS app the first launch opens with the splash (Mike in the
  // ring), which hands its ring to the welcome; it marks the cold start done
  // itself. Anywhere else the welcome is the first thing a new user sees, with
  // no splash to wait behind.
  const withSplash = isNativeShell() && shouldShowColdStartSplash();
  if (!withSplash) markColdStartDone();
  root.render(
    <React.StrictMode>
      <AppErrorBoundary>
        <FreshLaunchShell withSplash={withSplash} />
      </AppErrorBoundary>
    </React.StrictMode>,
  );
} else {
  const { default: AppBootstrap } = await import("./AppBootstrap");
  flushSync(() => {
    root.render(
      <React.StrictMode>
        <AppErrorBoundary>
          <AppBootstrap onReady={() => reportAppReady("direct")} />
        </AppErrorBoundary>
      </React.StrictMode>,
    );
  });
}
