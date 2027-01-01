import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useScreenAnalytics } from "./lib/useScreenAnalytics";
import { createPortal, flushSync } from "react-dom";
import { AppStateProvider, rewardMatches, useAppState, type TrainPage, type View } from "./state/AppStateContext";
import type { TrendsPage } from "./lib/webRoutes";
import { FoundingNoticeProvider } from "./components/premium/FoundingNoticeProvider";
import { TrainingProvider, useTrainingOptional } from "./components/train/TrainingContext";
import { DashboardDots } from "./components/motion/DashboardDots";
import { resetTrainBookmarks } from "./components/canvas/left";
import { dismissOverlays } from "./lib/dismissOverlays";
import { PremiumProvider } from "./state/PremiumContext";
import { SyncProvider } from "./state/SyncContext";
import { ReminderProvider } from "./state/ReminderContext";
import { NutrientNudgeProvider, useNutrientNudgesOptional } from "./state/NutrientNudgeContext";
import { WaterReminderProvider } from "./state/WaterReminderContext";
import { NudgeHost } from "./components/nudges/NudgeHost";
import { MikeCustomizationProvider } from "./state/MikeCustomizationContext";
import {
  AppHeader,
  BottomNav,
  TabPanel,
  activeNavId,
  type DockPager,
  clearTabScroll,
  rememberTabScroll,
  savedTabScroll,
  restoreTabScroll,
} from "./components/AppShell";
import { clearMikeChatHistory } from "./lib/mikeChatHistory";
import {
  playDockSpringRebound,
  useInteractiveTabSwipe,
  type SwipeDirection,
} from "./components/motion/useInteractiveTabSwipe";
import { useReducedMotion } from "./components/motion/useReducedMotion";
import { SPLASH_LANDED_EVENT } from "./components/firstmeal/WelcomeNutrientRing";
import { DiaryScreen } from "./components/DiaryScreen";
import { LogSupplementHost } from "./components/supplements/LogSupplementSheet";
import { MOTION_S_CURVE } from "./components/motion/motionTokens";
import { whenQuiet } from "./components/motion/whenQuiet";
import "./components/motion/fingerNav.css";
import { TabStrip } from "./components/motion/tabStrip";
import { cloneForMotion, copyCanvases, copyPage, RouteBlend, RoutePreviewContext, type SwipeRelease } from "./components/motion/RouteBlend";
import { registerNutrientHopHost, takeNutrientHop } from "./components/motion/nutrientMapHop";
import { PortionScreen } from "./components/PortionScreen";
import { AddFoodSheet } from "./components/AddFoodSheet";
import { DeferredScreen, deferredScreen } from "./components/DeferredScreen";
import { refreshAppleHealthActivityIfDue } from "./lib/appleHealth";
import { startAppleHealthWaterSync } from "./lib/appleHealthWater";
import { startWaterWidgetSync } from "./lib/waterWidget";
import { installSfxUnlock } from "./lib/sfx";
import { isLandscapeLocked, subscribeLandscapeLock } from "./lib/nativeOrientation";
import type { SigninScreenProps } from "./components/SigninScreen";
import { SavedMealUndo } from "./components/StickyActions";
import { TrackingStreaks } from "./components/TrackingStreaks";
import { NUTRIENTS } from "./data/nutrients";
import { DesktopAddFood } from "./components/desktop/DesktopAddFood";
import { DesktopTodaySummary } from "./components/desktop/DesktopTodaySummary";
import { DesktopTodayScoreCard } from "./components/desktop/DesktopTodayScore";
import { DesktopTodayTable } from "./components/desktop/DesktopTodayTable";
import { DesktopTrends, DesktopTrendsContext } from "./components/desktop/DesktopTrends";
import { DesktopMikeContext, DesktopMikePage } from "./components/desktop/DesktopMike";
import { DesktopYouContext, DesktopYouPage, applyAppearance, applySavedAppearance } from "./components/desktop/DesktopYou";
import { SyncStatusLine } from "./components/SyncStatus";
import { StorageBanner, Toast } from "./components/Toast";
import { UndoToastProvider } from "./components/motion/UndoToast";
import { RemovalUndoBridge } from "./components/RemovalUndoBridge";
import { todayKey } from "./lib/dates";
import { haptic } from "./lib/haptics";
import {
  computeKeyboardGeometry,
  focusedResultsFit,
  focusWaitsForSheet,
  keyboardIsVisible,
  newerViewportReading,
  revealScrollDelta,
  visibleBandEdge,
  KB_INSET,
  KEYBOARD_MIN_HEIGHT,
  VV_PAN,
  VV_VISIBLE,
  type ViewportReading,
} from "./lib/keyboardViewport";
import { Icon } from "./components/ui/Icon";
import { FirstMealFlow } from "./components/firstmeal/FirstMealFlow";
import type { WelcomeHandoffState } from "./components/firstmeal/FirstMealWelcome";
import { useFirstMeal } from "./state/useFirstMeal";
import { PremiumPaywallProvider } from "./components/premium/PremiumPaywallController";
import { AiConsentHost } from "./components/AiConsentSheet";
import "./styles/desktop.css";
import { mealIdeasEnabled } from "./lib/mikeFeatures";
import { getMealConfig } from "./lib/diaryMeals";
import { addButtonMeal, deepLinkMeal } from "./lib/logWhen";
import { useDockHidden, useDockSwapped } from "./lib/dockVisibility";
import { useAppModuleVisible, useTodayWidgetsOwner } from "./lib/todayWidgets";
import { useAuthOptional } from "./state/AuthContext";
import { setDesktopShell, t, useT } from "./i18n";

const NutrientsScreen = deferredScreen(async () => (await import("./components/NutrientsScreen")).NutrientsScreen);
const TrainScreen = deferredScreen(async () => (await import("./components/train/TrainScreen")).TrainScreen);
const PreferencesScreen = deferredScreen(async () => (await import("./components/PreferencesScreen")).PreferencesScreen);
const EducationScreen = deferredScreen(async () => (await import("./components/EducationScreen")).EducationScreen);
const AccountScreen = deferredScreen(async () => (await import("./components/AccountScreen")).AccountScreen);
const SigninScreen = deferredScreen<SigninScreenProps>(async () => (await import("./components/SigninScreen")).SigninScreen);
const MealIdeaScreen = deferredScreen(async () => (await import("./components/MealIdeaScreen")).MealIdeaScreen);
const HelpFaqScreen = deferredScreen(async () => (await import("./components/HelpFaqScreen")).HelpFaqScreen);

/** Tapping the already-active tab: announce the reselect (Train pops to its hub). */
function dispatchTabReselect(view: View) {
  haptic("selection");
  window.dispatchEvent(new CustomEvent("mike:tab-reselect", { detail: { view } }));
}

export type WelcomeAction = "get-started" | "sign-in";

export interface AppProps {
  initialWelcomeAction?: WelcomeAction | null;
  welcomeHandoff?: WelcomeHandoffState;
}

/** Root: responsive shell. <1024px shows the phone layout; ≥1024px shows
 *  the desktop layout (design: 09 · Desktop layout). Both share state. */
export function App({ initialWelcomeAction, welcomeHandoff }: AppProps = {}) {
  // DesktopApp owns both the tablet and wide desktop shell, so crossing 1024px
  // never swaps the screen tree and loses an in-progress draft.
  // Keep phone-landscape viewports (height < 550px, or an active native
  // landscape lock such as SleepLandscape) in the phone shell.
  const wideViewport = useMediaQuery("(min-width: 768px)");
  const landscapeLocked = useLandscapeLocked();
  const shortViewport = useShortViewport(550);
  const desktop = wideViewport && !landscapeLocked && !shortViewport;
  // The desktop/tablet shell is not localized yet: it renders in English.
  useLayoutEffect(() => setDesktopShell(desktop), [desktop]);

  useEffect(() => {
    const sync = () => { document.documentElement.dataset.appHidden = String(document.hidden); };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  useEffect(() => {
    // Once someone syncs Apple Health, Apple Health keeps deciding their
    // activity level: read it quietly on launch and when the app comes back.
    const refresh = () => {
      if (!document.hidden) void refreshAppleHealthActivityIfDue();
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);

  // Sound effects need the audio engine woken by a first touch.
  useEffect(() => installSfxUnlock(), []);

  // Web only: the saved appearance applies on desktop and tablet widths. The
  // phone layout and the native iOS shell keep their own appearance.
  const appearanceApplied = useRef(false);
  useLayoutEffect(() => {
    const nativeShell = Boolean((window as unknown as { webkit?: { messageHandlers?: object } }).webkit?.messageHandlers);
    if (desktop && !nativeShell) {
      applySavedAppearance();
      appearanceApplied.current = true;
    } else if (appearanceApplied.current) {
      applyAppearance("system");
      appearanceApplied.current = false;
    }
  }, [desktop]);

  useEffect(() => {
    // Signal the native iOS launch veil once fonts are ready and two frames
    // have painted, so text and layout never pop after the veil cross-fades.
    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;
    const post = () => {
      if (cancelled) return;
      try {
        const webkit = (window as unknown as {
          webkit?: { messageHandlers?: { mikeFirstPaint?: { postMessage: (v: unknown) => void } } };
        }).webkit;
        webkit?.messageHandlers?.mikeFirstPaint?.postMessage(null);
      } catch {
        // Non-iOS web runtime
      }
    };
    // On a first native launch the cold-start splash is still up over the
    // Welcome: it tells the veil it has painted, and this waits for it to land.
    const notify = () => {
      if (cancelled) return;
      if (welcomeHandoff?.holdForSplash) window.addEventListener(SPLASH_LANDED_EVENT, post, { once: true });
      else post();
    };
    const schedulePaint = () => {
      if (cancelled) return;
      if (typeof requestAnimationFrame === "function") {
        raf1 = requestAnimationFrame(() => {
          raf2 = requestAnimationFrame(notify);
        });
      } else {
        notify();
      }
    };
    const fontsReady = typeof document !== "undefined" ? document.fonts?.ready : undefined;
    if (fontsReady) {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(cap);
        schedulePaint();
      };
      const cap = window.setTimeout(done, 400);
      fontsReady.then(done, done);
      return () => {
        cancelled = true;
        window.clearTimeout(cap);
        window.removeEventListener(SPLASH_LANDED_EVENT, post);
        if (raf1) cancelAnimationFrame(raf1);
        if (raf2) cancelAnimationFrame(raf2);
      };
    }
    schedulePaint();
    return () => {
      cancelled = true;
      window.removeEventListener(SPLASH_LANDED_EVENT, post);
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
    // Once per mount; the hand-off flag is read when the paint is announced.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <AppStateProvider>
      <UndoToastProvider>
      <RemovalUndoBridge />
      <AppPremiumProvider>
        <SyncProvider>
          <MikeCustomizationProvider>
            <ReminderProvider>
              <FirstMealHost
                desktop={desktop}
                initialWelcomeAction={initialWelcomeAction}
                welcomeHandoff={welcomeHandoff}
              />
            </ReminderProvider>
          </MikeCustomizationProvider>
        </SyncProvider>
      </AppPremiumProvider>
      <AiConsentHost />
      </UndoToastProvider>
    </AppStateProvider>
  );
}

/** Bridges AppState (diet, onboarding) into the premium context so every
 *  screen and component below can read usePremium() / usePremiumOptional().
 *  The founding-member paywall provider inside FirstMealHost is untouched. */
function AppPremiumProvider({ children }: { children: ReactNode }) {
  const { state } = useAppState();
  return (
    <PremiumProvider
      diet={state.preferences.diet}
      onboardingFinished={Boolean(state.firstMeal?.onboarding.finished)}
    >
      {children}
    </PremiumProvider>
  );
}

/** What SceneDelegate sends with `mike:deep-link`. */
interface DeepLinkDetail {
  meal?: unknown;
  route?: unknown;
  note?: unknown;
  /** With the route "train". */
  page?: unknown;
}

/** The page over Today that a widget's link names, or null when it names none. */
function widgetPage({ route, page }: DeepLinkDetail): TrendsPage | TrainPage | null {
  if (route === "macros" || route === "micros") return route;
  return route === "train" && (page === "stats" || page === "muscles" || page === "start") ? page : null;
}

/** The first-run walkthrough host (design: the first-meal flow).
 *
 *  Launch restores unfinished steps. The confirmation belongs to the save
 *  event in this session, while the durable receipt keeps Undo in Diary. */
function FirstMealHost({
  desktop,
  initialWelcomeAction,
  welcomeHandoff,
}: {
  desktop: boolean;
  initialWelcomeAction?: WelcomeAction | null;
  welcomeHandoff?: WelcomeHandoffState;
}) {
  const api = useFirstMeal();
  const { state } = useAppState();
  const firstLaunch = useRef(api.shouldShow);
  const kind = api.view.kind;
  const showsSavedResult = api.step === "result" && api.firstMeal?.onboarding.deferred === false &&
    state.logReward?.kind === "first-meal" &&
    rewardMatches(state.logReward, api.firstMeal.receipt?.entryIds ?? []);
  const pendingSavedResult = api.step === "result" &&
    api.firstMeal?.onboarding.deferred === false && api.firstMeal.receipt != null;
  const showsFlow = (kind === "first-run" && firstLaunch.current) ||
    kind === "walkthrough" || kind === "draft-resume" || showsSavedResult || pendingSavedResult;
  useScreenAnalytics(state, { onboarding: showsFlow, onboardingStep: api.step ?? null, desktop });
  const wasShowingFlow = useRef(showsFlow);

  useLayoutEffect(() => {
    if (wasShowingFlow.current && !showsFlow) {
      const walkthrough = document.getElementById("first-meal-walkthrough");
      const heading = document.querySelector<HTMLElement>(".mike-page-title");
      (walkthrough ?? heading)?.focus({ preventScroll: true });
    }
    wasShowingFlow.current = showsFlow;
  }, [showsFlow]);

  // The planner and Today must see the same live Coach protein target.
  const content = (
    <WaterReminderProvider>
      <NutrientNudgeProvider>
        <DeepLinks showsFlow={showsFlow} />
        {desktop ? (showsFlow ? null : <DesktopApp />) : <MobileApp suspended={showsFlow} />}
        {showsFlow ? (
          <FirstMealFlow initialWelcomeAction={initialWelcomeAction} welcomeHandoff={welcomeHandoff} />
        ) : <NudgeHost />}
        {showsFlow || state.mikeChatOpen ? null : <Toast />}
      </NutrientNudgeProvider>
    </WaterReminderProvider>
  );
  return (
    <PremiumPaywallProvider
      onboardingFinished={Boolean(api.firstMeal?.onboarding.finished)}
      showsOnboardingFlow={showsFlow}
    >
      {desktop ? content : (
        <TrainingProvider suspended={showsFlow}>
          <FoundingNoticeProvider suspended={showsFlow}>{content}</FoundingNoticeProvider>
        </TrainingProvider>
      )}
    </PremiumPaywallProvider>
  );
}

function DeepLinks({ showsFlow }: { showsFlow: boolean }) {
  const { dispatch } = useAppState();
  const pendingDeepLink = useRef<DeepLinkDetail | null>(null);
  const nudges = useNutrientNudgesOptional();
  const openGaps = nudges?.openGaps;
  const closeGaps = nudges?.closeGaps;
  const closeExplainer = nudges?.closeExplainer;
  // Train's full-screen pages (workout logger, Coach, quick entry). Desktop has none.
  const showTraining = useTrainingOptional()?.show;
  const handleDeepLink = useCallback((detail: DeepLinkDetail) => {
    // The Home Screen widgets (mike://today, macros, micros, train?page=) mean that page itself, at the top, with nothing over it.
    const page = widgetPage(detail);
    if (detail.route === "today" || page) {
      (document.activeElement as HTMLElement | null)?.blur?.();
      dismissOverlays();
      showTraining?.(null);
      closeGaps?.();
      closeExplainer?.();
      scrollTodayToTop();
      clearTabScroll("nutrients");
      clearTabScroll("recommendations");
      if (detail.route === "train") resetTrainBookmarks();
      // Unlike "navigate", both also close the custom food screen.
      dispatch(page ? { type: "openWidgetPage", page } : { type: "applyWebRoute", route: { kind: "day", date: todayKey() } });
      return;
    }
    // A link this build does not know opens nothing.
    if (detail.route != null && detail.route !== "gaps") return;
    // mike://gaps?note=<opaque id>: the Gaps sheet over Today with the named nutrients outlined.
    if (detail.route === "gaps") {
      dispatch({ type: "navigate", view: "diary" });
      dispatch({ type: "setDate", date: todayKey() });
      const note = typeof detail.note === "string" && /^n[0-9a-f]{16}$/.test(detail.note) ? detail.note : null;
      openGaps?.(note);
      return;
    }
    // A notification can arrive while a full-screen page or nutrient offer covers Today.
    dismissOverlays();
    showTraining?.(null);
    closeGaps?.();
    closeExplainer?.();
    dispatch({ type: "applyWebRoute", route: { kind: "day", date: todayKey() } });
    const meal = detail.meal;
    // A meal the person has hidden (or one this device does not know) falls back to their first visible meal.
    const slot = deepLinkMeal(getMealConfig(), meal);
    dispatch({ type: "openSearch", meal: slot });
  }, [dispatch, openGaps, closeGaps, closeExplainer, showTraining]);

  useEffect(() => {
    if (!showsFlow && pendingDeepLink.current) {
      handleDeepLink(pendingDeepLink.current);
      pendingDeepLink.current = null;
    }
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<DeepLinkDetail>).detail;
      if (!detail) return;
      if (showsFlow) {
        pendingDeepLink.current = detail;
      } else {
        handleDeepLink(detail);
      }
    };
    window.addEventListener("mike:deep-link", listener);
    return () => window.removeEventListener("mike:deep-link", listener);
  }, [showsFlow, handleDeepLink]);

  return null;
}

/** A new log lands the app on the TOP of Today: whatever scroll position the
 *  screen was left at, and whatever position a tab switch just restored, the
 *  hero ring must be in view for the log-to-ring motion. */
function scrollTodayToTop(scroller?: HTMLElement | null): void {
  window.scrollTo(0, 0);
  const viewports = new Set<HTMLElement>();
  if (scroller) viewports.add(scroller);
  document.querySelectorAll<HTMLElement>(".scroll-viewport, .desktop-main-inner").forEach((node) => viewports.add(node));
  viewports.forEach((node) => {
    node.scrollTop = 0;
  });
  // The next visit to Today starts at the top too, not at a stale position.
  clearTabScroll("diary");
}

/** Leaving the Mike tab wipes its whole conversation (the notes lines, Mike's
 *  replies and the logged-food cards, plus the saved recipe chat), so a chat
 *  lasts one visit. Diary entries are never touched. Fires on the committed
 *  view change only: a cancelled swipe, a pushed page inside the tab, or the
 *  first mount never clears it. */
export function useWipeMikeChatOnLeave(view: View): void {
  const last = useRef(view);
  useEffect(() => {
    const from = last.current;
    last.current = view;
    if (from === view) return;
    if (activeNavId(from) === "recommendations" && activeNavId(view) !== "recommendations") {
      // Round 14 (owner pick A, 2026-12-07): the Mike chat is a real chat
      // with history now, so it outlives the visit. Only the legacy recipe
      // chat (weekly-plan swaps) still lasts one visit.
      clearMikeChatHistory();
    }
  }, [view]);
}

function MobileApp({ suspended }: { suspended: boolean }) {
  useT();
  // Export brings its own bottom action bar, so the dock steps aside while it is open.
  const dockAsked = useDockHidden();
  // Today's edit mode puts its own Add widget / Done bar where the dock is.
  const dockSwapped = useDockSwapped();
  const { state, dispatch } = useAppState();
  // Profile and its pages belong to no tab, and the dock would only cover their last rows.
  const dockHidden = dockAsked || activeNavId(state.view) == null;
  // Today's widget layout is kept per signed-in person.
  useTodayWidgetsOwner(useAuthOptional()?.user?.id ?? null);
  // A removed widget's module leaves the app: removing Streak turns streak pop-ups off.
  // The Train tab stays visible whatever Today's widgets are.
  const streaksOn = useAppModuleVisible("streaks");
  useWipeMikeChatOnLeave(state.view);
  // Health first: water tapped on the home-screen widget is logged by the second, and must reach it too.
  useEffect(() => {
    const stops = [startAppleHealthWaterSync(), startWaterWidgetSync()];
    return () => stops.forEach((stop) => stop());
  }, []);
  // The main scroller.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const reduced = useReducedMotion();
  const [showSwipeHint, setShowSwipeHint] = useState(() => {
    try {
      return sessionStorage.getItem("mike:page-swipe-used") !== "1";
    } catch {
      return true;
    }
  });
  const [peekDir, setPeekDir] = useState<SwipeDirection | null>(null);

  /* A new log goes straight back to Today, scrolled to the top. This layout
   * effect sits above RoutePresentation, so it runs after the tab's saved scroll
   * was restored in the same commit and wins over it. */
  const logMotionId = state.pendingLogMotion?.id ?? null;
  useLayoutEffect(() => {
    if (logMotionId) scrollTodayToTop(scroller);
  }, [logMotionId, scroller]);

  /* Once the page has moved, the scroller takes the cards' gutter and corners under the header (scroll-chrome.css).
   * Written to the node, not to state, so scrolling renders nothing. */
  useEffect(() => {
    if (!scroller) return;
    const update = () => {
      const under = String(scroller.scrollTop > 6);
      if (scroller.dataset.scrolledUnder !== under) scroller.dataset.scrolledUnder = under;
    };
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    return () => scroller.removeEventListener("scroll", update);
  }, [scroller]);

  const tabIndex = ALL_PRIMARY_TABS.indexOf(state.view);
  const isAddFoodSheetOpen =
    state.search.open ||
    state.customOpen ||
    state.portion != null;
  const baseRoute = state.nutrientDetail ?? state.view;
  const route = state.search.open ? "search"
    : state.portion ? "portion"
    : state.customOpen ? "custom"
    : state.nutrientDetail ?? state.view;
  const page = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const neighborRef = useRef<HTMLDivElement | null>(null);
  const blend = useRef<RouteBlend>(null);
  const dockWrapRef = useRef<HTMLDivElement>(null);
  const dockSearchInput = useRef<HTMLInputElement>(null);
  const focusSearchAfterRise = useRef(false);
  const previous = useRef({ route: baseRoute, tabIndex, view: state.view, isPushed: Boolean(state.nutrientDetail) || tabIndex < 0 });
  const prevMikeChatOpen = useRef(state.mikeChatOpen);
  useEffect(() => {
    if (prevMikeChatOpen.current && !state.mikeChatOpen) {
      playDockSpringRebound(dockWrapRef.current, 32, reduced);
    }
    prevMikeChatOpen.current = state.mikeChatOpen;
  }, [state.mikeChatOpen, reduced]);
  const dockScrubTarget = useRef<View | null>(null);
  /* A finger on the tab bar moves the pages too (TabStrip). The neighbours are drawn while it is down. */
  const [stripTabs, setStripTabs] = useState<number[]>([]);
  const [warmTab, setWarmTab] = useState<number | null>(null);
  const drawTabs = useRef<(from: number | null) => void>(() => {});
  const stripHost = useRef({ scroller, view: state.view, navigate: (_view: View) => {} });
  const strip = useRef<TabStrip | null>(null);
  strip.current ??= new TabStrip({
    live: () => page.current,
    copyLive: () => {
      const { scroller, view } = stripHost.current;
      const live = page.current;
      if (!scroller || !live) return null;
      const copy = copyPage(live);
      const node = standIn(copy, live, scroller, view === "recommendations");
      return node;
    },
    header: () => stripHost.current.scroller?.parentElement?.querySelector<HTMLElement>(":scope > .app-header") ?? null,
    title: () => stripHost.current.scroller?.parentElement?.querySelector<HTMLElement>(":scope > .app-header .mike-header-compact") ?? null,
    open: (index) => {
      const view = ALL_PRIMARY_TABS[index];
      rememberTabScroll(stripHost.current.view);
      if (view) stripHost.current.navigate(view);
    },
    onRest: () => {
      stageRef.current?.removeAttribute("data-tab-swipe-active");
      drawTabs.current(null);
    },
    width: () => stripHost.current.scroller?.clientWidth || window.innerWidth || 390,
    host: () => stripHost.current.scroller?.parentElement ?? null,
    tabs: ALL_PRIMARY_TABS.length,
    bareIndex: ALL_PRIMARY_TABS.indexOf("recommendations"),
  });
  const swipeRelease = useRef<SwipeRelease>();

  const navigateTab = useCallback((view: View, animate = true) => {
    // Tapping the tab that is already showing: announce the reselect (Train
    // listens for this and pops its pushed pages), then navigate as before.
    if (view === state.view) dispatchTabReselect(view);
    dockScrubTarget.current = animate ? null : view;
    swipeRelease.current = undefined;
    dispatch({ type: "navigate", view, immediate: ALL_PRIMARY_TABS.includes(view) });
  }, [dispatch, state.view]);

  stripHost.current = { scroller, view: state.view, navigate: (view) => navigateTab(view, false) };
  useEffect(() => () => strip.current?.end(), []);

  const openDockAdd = (trigger: HTMLButtonElement) => {
    // Safari can leave a tapped button unfocused. Record it for focus return.
    trigger.focus({ preventScroll: true });
    // The native app focuses the field once the sheet has landed (AddFoodSheet).
    // A browser only raises the keyboard for a focus inside this trusted tap.
    const afterRise = focusWaitsForSheet();
    focusSearchAfterRise.current = afterRise;
    flushSync(() => dispatch({ type: "openDockSearch" }));
    if (!afterRise) dockSearchInput.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (suspended) return;
    // Diary is already loaded with the shell. Warm the other destinations
    // after paint without pausing the first interaction.
    const preload = () => {
      NutrientsScreen.preload();
      TrainScreen.preload();
      PreferencesScreen.preload();
    };
    let idle: number | undefined;
    let timer: number | undefined;
    const frame = window.requestAnimationFrame(() => {
      if (typeof window.requestIdleCallback === "function") {
        idle = window.requestIdleCallback(preload, { timeout: 200 });
      } else {
        timer = window.setTimeout(preload, 0);
      }
    });
    return () => {
      window.cancelAnimationFrame(frame);
      if (idle != null) window.cancelIdleCallback(idle);
      if (timer != null) window.clearTimeout(timer);
    };
  }, [suspended]);

  const isPushedSubpage = !isAddFoodSheetOpen && (Boolean(state.nutrientDetail) || tabIndex < 0);
  // Editing Today (dock swapped for Add widget / Done): a sideways widget drag must not change tabs.
  const swipeEnabled = !suspended && !dockSwapped && !isAddFoodSheetOpen && !state.mikeChatOpen && !isPushedSubpage && baseRoute === state.view && tabIndex >= 0;

  const popSubpage = useCallback(() => {
    if (state.nutrientDetail) {
      dispatch({ type: "closeNutrient" });
      return;
    }
    if (state.view === "mealIdea") {
      dispatch({ type: "closeMealIdea" });
      return;
    }
    if (state.view === "dailyPlan") {
      dispatch({ type: "navigate", view: state.dailyPlanOrigin });
      return;
    }
    // Settings is reached from the avatar, not a tab: back returns to Today.
    if (state.view === "preferences") {
      dispatch({ type: "navigate", view: "diary" });
      return;
    }
    if (
      state.view === "rhythm" ||
      state.view === "reminders" ||
      state.view === "account" ||
      state.view === "signin" ||
      state.view === "education" ||
      state.view === "timing" ||
      state.view === "help"
    ) {
      dispatch({ type: "navigate", view: "preferences" });
    }
  }, [dispatch, state.nutrientDetail, state.view, state.dailyPlanOrigin]);

  const scrubEnabled = swipeEnabled && !reduced;
  /* The neighbours are drawn nearest first: the finger reaches that one soonest. */
  const farTabs = useRef<number | null>(null);
  const drawStripTabs = useCallback((from: number | null) => {
    if (farTabs.current != null) window.clearTimeout(farTabs.current);
    farTabs.current = null;
    if (from == null) {
      setStripTabs([]);
      return;
    }
    const others = ALL_PRIMARY_TABS.map((_, i) => i).filter((i) => i !== from);
    const near = others.filter((i) => Math.abs(i - from) === 1);
    startTransition(() => setStripTabs((drawn) => (drawn.length ? drawn : near)));
    farTabs.current = window.setTimeout(() => {
      farTabs.current = null;
      startTransition(() => setStripTabs(others));
    }, 90);
  }, []);
  useEffect(() => () => {
    if (farTabs.current != null) window.clearTimeout(farTabs.current);
  }, []);
  drawTabs.current = drawStripTabs;
  const dockPager = useMemo<DockPager>(() => ({
    prepare: (index) => {
      if (scrubEnabled && index === tabIndex && !strip.current?.active) drawStripTabs(index);
    },
    forget: () => {
      if (!strip.current?.active) drawStripTabs(null);
    },
    begin: (index) => {
      if (!scrubEnabled || index !== tabIndex || !strip.current) return false;
      // Any page still arriving (a tap on a tab, a cancelled swipe) lands first.
      blend.current?.interrupt();
      setPeekDir(null);
      stageRef.current?.setAttribute("data-tab-swipe-active", "true");
      strip.current.begin(index);
      drawStripTabs(index);
      return true;
    },
    move: (t) => strip.current?.move(t),
    grab: () => (strip.current?.active ? strip.current.grab() : null),
    release: (to, timing) => strip.current?.release(to, timing),
  }), [scrubEnabled, tabIndex, drawStripTabs]);
  useEffect(() => {
    if (!scrubEnabled) strip.current?.end();
  }, [scrubEnabled]);

  // Let React yield to the next touch while preparing a heavy neighboring
  // screen. Dismissal stays synchronous so a stale peek cannot cover a commit.
  const peek = useCallback((direction: SwipeDirection | null) => {
    if (direction) startTransition(() => setPeekDir(direction));
    else setPeekDir(null);
  }, []);
  // Train has no shared header, so the header leaves with the page that owns it.
  const fadeHeader = useCallback((progress: number | null, direction: SwipeDirection | null) => {
    const header = scroller?.parentElement?.querySelector<HTMLElement>(":scope > .app-header");
    if (!header) return;
    const leaving = progress != null && direction != null && ALL_PRIMARY_TABS[tabIndex + (direction === "next" ? 1 : -1)] === "recommendations";
    header.style.transition = leaving ? "none" : "";
    header.style.opacity = leaving ? String(1 - progress) : "";
  }, [scroller, tabIndex]);
  /* Once, when the app has gone quiet: draw the tabs nobody has opened yet, so the first scrub has them too. */
  useEffect(() => {
    if (!scrubEnabled || !scroller || warmTab != null) return;
    return whenQuiet(() => {
      if (strip.current?.active) return;
      const next = ALL_PRIMARY_TABS.findIndex((_, i) => i !== tabIndex && !strip.current?.hasKept(i));
      if (next >= 0) startTransition(() => setWarmTab(next));
    }, 1500);
  }, [scrubEnabled, scroller, tabIndex, warmTab]);
  const swipe = useInteractiveTabSwipe({
    enabled: swipeEnabled,
    edgeBackEnabled: !suspended && isPushedSubpage,
    canGoPrevious: tabIndex > 0,
    canGoNext: tabIndex >= 0 && tabIndex < ALL_PRIMARY_TABS.length - 1,
    reduced,
    stageRef,
    currentRef: page,
    neighborRef,
    dockWrapRef,
    onDragProgress: fadeHeader,
    onDragStart: () => {
      strip.current?.end();
      blend.current?.interrupt();
    },
    onNeighborPeek: peek,
    onCommitSwipe: (direction, release) => {
      const target = ALL_PRIMARY_TABS[tabIndex + (direction === "next" ? 1 : -1)];
      if (!target) return;
      if (showSwipeHint) {
        setShowSwipeHint(false);
        try {
          sessionStorage.setItem("mike:page-swipe-used", "1");
        } catch {
          // The hint is still dismissed for this mount.
        }
      }
      rememberTabScroll(state.view);
      dockScrubTarget.current = null;
      swipeRelease.current = release;
      dispatch({ type: "navigate", view: target, immediate: true });
    },
    onCommitEdgeBack: (release) => {
      swipeRelease.current = release;
      popSubpage();
    },
  });

  // Clear any peeking neighbor when the active view changes
  useEffect(() => {
    setPeekDir(null);
  }, [state.view, baseRoute, isAddFoodSheetOpen]);

  // AppHeader owns data-scrolled directly via compactHeaderTitle so scroll
  // listeners never fight over the collapsing title state.

  useEffect(registerNutrientHopHost, []);

  const presentRoute = useCallback(() => {
    const from = previous.current;
    const nowPushed = Boolean(state.nutrientDetail) || tabIndex < 0;
    previous.current = { route: baseRoute, tabIndex, view: state.view, isPushed: nowPushed };
    if (from.view !== state.view) restoreTabScroll(state.view);
    if (from.route === baseRoute) return;
    if (tabIndex < 0 || state.nutrientDetail) strip.current?.end();
    else strip.current?.opened(tabIndex);
    window.scrollTo(0, 0);
    if (scroller && state.nutrientDetail) scroller.scrollTop = 0;

    const release = swipeRelease.current;
    swipeRelease.current = undefined;
    const scrubbed = dockScrubTarget.current === state.view;
    dockScrubTarget.current = null;
    // The nutrient map → detail hop plays (or, with reduced motion, swaps) on its own.
    if (blend.current?.playHop(scrubbed || reduced)) return;
    if (scrubbed || reduced) return;

    const tabSwitch = !from.isPushed && !nowPushed && from.tabIndex >= 0 && tabIndex >= 0;
    const pop = from.isPushed && (!nowPushed || baseRoute === "dailyPlan" || baseRoute === "rhythm");
    const direction = tabSwitch ? (tabIndex > from.tabIndex ? 1 : -1) : (pop ? -1 : 1);
    blend.current?.play(direction, release);
  }, [baseRoute, reduced, scroller, state.nutrientDetail, state.view, tabIndex]);

  // P1: the on-screen keyboard must never translate the root or hide the
  // in-app top. The shell is position:fixed, so the document itself cannot
  // scroll; the keyboard only shrinks the VISUAL viewport.
  //
  // iOS also PANS the visual viewport toward the focused field, so
  // visualViewport.offsetTop can be positive. The pan moves the whole layout
  // viewport up inside the visible area: a shell anchored at layout y = 0
  // then paints UNDER the status bar / Dynamic Island and the mascot
  // disappears.
  //
  // The geometry is published as two custom properties, both from the same
  // measurement: `--vv-pan` (the pan) and `--vv-visible` (the height of the
  // visible band). The shell's box is then EXACTLY the visible band — top at
  // the pan, height the visible height — so its bottom edge lands exactly on
  // the keyboard's top edge and the floating dock sits just above the
  // keyboard.
  //
  // Only an editable field can raise a keyboard, so the geometry is published
  // only while one has focus: a pinch-zoom or a rubber band also moves the
  // visual viewport, and it must never move the shell.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    /* WebKit can deliver a stale `resize` after a newer pan (or the other way
     * round). Each event carries its OWN timestamp as the sequence, so a late
     * delivery cannot promote an older measurement over a newer one. */
    let reading: ViewportReading | null = null;
    /* Round 9 · WebKit can shorten AND pan the viewport so far that
     * `innerHeight` equals `visualViewport.height`; the old
     * `innerHeight - visualHeight > 80` predicate then collapses to zero while
     * the keyboard is plainly up. The native bridge reports the real software
     * keyboard lifecycle. Until/if it reports, a stable resting visual height
     * is the browser fallback (a hardware keyboard never shrinks it). */
    type KeyboardWindow = Window & { __mikeKeyboardVisible?: boolean };
    const keyboardWindow = window as KeyboardWindow;
    let nativeKeyboard: boolean | null =
      typeof keyboardWindow.__mikeKeyboardVisible === "boolean"
        ? keyboardWindow.__mikeKeyboardVisible!
        : null;
    let restingHeight = vv.height > 0 ? vv.height : window.innerHeight;
    // A width change or an unpanned height change without keyboard evidence
    // can reset the browser baseline. WebKit can also change innerHeight
    // while revealing the keyboard, so height alone cannot reset it.
    let restingInnerHeight = window.innerHeight;
    let restingWidth = window.innerWidth;
    let preKeyboardScroll: { el: HTMLElement; top: number } | null = null;
    const keyboardOpen = () => root.classList.contains("kb-open");
    const geometry = (sequence: number) => {
      reading = newerViewportReading(reading, {
        sequence,
        innerHeight: window.innerHeight,
        visualHeight: vv.height,
        offsetTop: vv.offsetTop,
      });
      return computeKeyboardGeometry(reading);
    };
    const revealEvent = "mike:reveal-focused";
    const isEditing = () => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return false;
      return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable;
    };
    const applyInset = (sequence: number) => {
      const g = geometry(sequence);
      const wasOpen = keyboardOpen();
      const layoutHeightChanged = Math.abs(window.innerHeight - restingInnerHeight) > 20;
      if (window.innerWidth !== restingWidth ||
          (layoutHeightChanged && !wasOpen && g.pan === 0 && g.inset <= KEYBOARD_MIN_HEIGHT)) {
        restingInnerHeight = window.innerHeight;
        restingWidth = window.innerWidth;
        restingHeight = vv.height > 0 ? vv.height : window.innerHeight;
      }
      const open = keyboardIsVisible({
        native: nativeKeyboard,
        restingHeight,
        visualHeight: vv.height,
        editing: isEditing(),
        wasOpen,
      });
      if (!open) {
        // No keyboard: the shell keeps its resting geometry (top 0,
        // height 100dvh). Refresh the fallback baseline only while idle, so a
        // pan or a shortened band during editing can never overwrite it.
        if (!isEditing()) restingHeight = vv.height > 0 ? vv.height : window.innerHeight;
        root.style.removeProperty(KB_INSET);
        root.style.removeProperty(VV_PAN);
        root.style.removeProperty(VV_VISIBLE);
        root.classList.remove("kb-open");
        if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0);
        if (wasOpen && preKeyboardScroll) {
          const saved = preKeyboardScroll;
          preKeyboardScroll = null;
          const restoreScroll = () => {
            if (!saved.el.isConnected || root.classList.contains("kb-open")) return;
            saved.el.scrollTop = saved.top;
            const fieldError = saved.el.querySelector(".field-error") as HTMLElement | null;
            if (fieldError) {
              const scrollerRect = saved.el.getBoundingClientRect();
              const errorRect = fieldError.getBoundingClientRect();
              const overflow = errorRect.bottom - (scrollerRect.bottom - 10);
              if (overflow > 0) saved.el.scrollTop += Math.ceil(overflow);
            }
          };
          requestAnimationFrame(restoreScroll);
          window.setTimeout(restoreScroll, 280);
        }
        return;
      }
      if (!wasOpen) {
        const portionScroller = document.querySelector('.phone-shell[data-route="portion"] .scroll-viewport') as HTMLElement | null;
        preKeyboardScroll = portionScroller ? { el: portionScroller, top: portionScroller.scrollTop } : null;
      }
      root.style.setProperty(KB_INSET, `${Math.round(g.inset)}px`);
      root.style.setProperty(VV_PAN, `${Math.round(g.pan)}px`);
      // The height of the visible band — NOT a height re-derived from the
      // layout viewport: the shell's box must be the visible band itself.
      root.style.setProperty(VV_VISIBLE, `${Math.round(g.visibleHeight)}px`);
      // With the keyboard open the home-indicator area is covered, so the
      // bottom safe-area inset collapses to zero. The class now follows the
      // trustworthy visibility signal, not a height delta that can collapse.
      root.classList.add("kb-open");
    };
    /* The closest ancestor that actually scrolls. The first-meal journey has
     * its own `.fm-overlay`; the rest of the app uses `.scroll-viewport`.
     * Querying both selectors returns whichever appears first in the DOM —
     * the phone shell — even while the overlay covers it, which scrolled the
     * wrong surface. */
    const scrollingAncestor = (el: HTMLElement): HTMLElement | null => {
      for (let node = el.parentElement; node; node = node.parentElement) {
        const overflow = getComputedStyle(node).overflowY;
        if ((overflow === "auto" || overflow === "scroll" || overflow === "overlay") &&
            node.scrollHeight > node.clientHeight) {
          return node;
        }
      }
      return null;
    };

    /* The editor is revealed as a whole: the field, its visible label (the
     * "Amount (g)" / "Number of servings" caption in the design) and its whole
     * inline error share one `aria-describedby` association. Keeping them in
     * one group means a late error can never be revealed without its field,
     * and the label can never be left behind the accessory bar. */
    const focusGroup = (active: HTMLElement): HTMLElement[] => {
      const group = [active];
      const describedBy = active.getAttribute("aria-describedby");
      if (describedBy) {
        for (const id of describedBy.split(/\s+/)) {
          const el = document.getElementById(id);
          if (el && el.isConnected && (el.classList.contains("field-error") || el.getAttribute("role") === "alert")) {
            group.push(el);
          }
        }
      }
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
        for (const label of active.labels ?? []) {
          // Visually hidden labels must not skew the measured band.
          if (label.classList.contains("sr-only") || label.classList.contains("ms-sr-only")) continue;
          if (label.getClientRects().length > 0) group.push(label);
        }
      }
      return group;
    };

    /** While a query is present the compact results layout keeps the search
     *  field and its first complete result in one group. The result is only
     *  added when both fit above the keyboard — at Accessibility Extra Large
     *  the query and caret always win over a result row. */
    const revealGroup = (active: HTMLElement, scroller: HTMLElement, bandTop: number, bandBottom: number): HTMLElement[] => {
      const core = focusGroup(active);
      if (!["food-search", "estimator-food-search"].includes(active.id) ||
          !(active instanceof HTMLInputElement) || !active.value.trim()) {
        return core;
      }
      const firstResult = scroller.querySelector<HTMLElement>("[data-mike-focus-result]");
      if (!firstResult) return core;
      const withResult = [...core, firstResult];
      const rects = withResult.map((node) => node.getBoundingClientRect());
      const top = Math.min(...rects.map((rect) => rect.top));
      const bottom = Math.max(...rects.map((rect) => rect.bottom));
      return focusedResultsFit({ queryTop: top, firstResultBottom: bottom, bandTop, bandBottom })
        ? withResult
        : core;
    };

    let observer: MutationObserver | null = null;
    let watched: HTMLElement | null = null;
    let focusPending = 0;

    const stopWatching = () => {
      observer?.disconnect();
      observer = null;
      watched = null;
    };

    /* Scroll INSIDE the app's own scroller. `scrollIntoView` would also try
     * to scroll the document, which is exactly what moved the header under
     * the status bar. The band ends at the keyboard (the native accessory bar
     * is part of that covered area), so the full group lands above it. */
    const revealFocused = (sequence: number) => {
      applyInset(sequence);
      const g = geometry(sequence);
      if (!keyboardOpen()) return;
      const active = document.activeElement as HTMLElement | null;
      if (!active || !isEditing()) return;
      // A sheet still sliding up reports its field far below the keyboard: "revealing" it
      // would leave the sheet open mid-list. It is revealed once the sheet lands.
      if (active.closest(".mike-add-sheet.is-entering, .mike-add-sheet.is-exiting")) return;
      const vp = scrollingAncestor(active);
      if (!vp) return;
      // Every bound below is read NOW from getBoundingClientRect(), so they
      // share one coordinate system and one unit (CSS px). The shell is sized
      // to the visible band, so the scroller's own bottom edge is the top of
      // the native obstruction — regardless of whether WebKit reports rects
      // relative to the layout or the visual viewport. The header keeps the
      // top clear of the status area / Dynamic Island.
      const vpRect = vp.getBoundingClientRect();
      const header = active.closest("dialog")?.querySelector("header") ?? document.querySelector(".app-header");
      const headerBottom = header ? header.getBoundingClientRect().bottom : vpRect.top;
      const bandTop = Math.max(vpRect.top, headerBottom) + 12;
      // The measured keyboard ceiling is kept as a second bound: it never
      // trusts a stale scroller rect, and it includes the accessory bar.
      // Reading it from the pan + current visible height is invariant to the
      // order in which WebKit delivers the pan and the resize events.
      const bandBottom = Math.min(vpRect.bottom, visibleBandEdge(g)) - 12;
      const rects = revealGroup(active, vp, bandTop, bandBottom).map((node) => node.getBoundingClientRect());
      const top = Math.min(...rects.map((rect) => rect.top));
      const bottom = Math.max(...rects.map((rect) => rect.bottom));
      const delta = revealScrollDelta({ groupTop: top, groupBottom: bottom, bandTop, bandBottom });
      // Only the app's own scroller moves: focus, caret and selection stay
      // with the field the user is repairing.
      if (delta !== 0) vp.scrollTop += delta;
    };

    /* An error can arrive AFTER the keyboard resize (the amount was valid
     * when the keypad rose). Watch only the focused field's own container,
     * and only while the keyboard is open, so unrelated mutations never
     * reposition anything. */
    const watchFocusedField = () => {
      const active = document.activeElement as HTMLElement | null;
      const field = active?.closest<HTMLElement>(".field") ?? null;
      if (!field || !root.classList.contains("kb-open") || field === watched) return;
      stopWatching();
      watched = field;
      observer = new MutationObserver(() => {
        // MutationObserver callbacks run after the DOM commit, so the group's
        // rects are already final. Reveal synchronously here rather than
        // waiting for a frame: a late error must be readable on the very next
        // paint, independent of frame scheduling under load.
        if (!root.classList.contains("kb-open") || !isEditing()) return;
        revealFocused(performance.now());
      });
      observer.observe(field, { childList: true, subtree: true, characterData: true });
    };

    const keepFocusVisible = (event?: Event) => {
      const sequence = event?.timeStamp ?? performance.now();
      revealFocused(sequence);
      watchFocusedField();
    };
    const onFocusIn = (event: Event) => {
      if (!isEditing()) {
        stopWatching();
        return;
      }
      if (root.classList.contains("kb-open")) keepFocusVisible(event);
    };

    /* Tapping the accessory bar's Done (or blurring to a non-editable
     * control) dismisses the keyboard without a focusin on a new field. A
     * frame after focusout lets the browser settle; if no editable field
     * holds focus, the shell returns to its resting geometry and the dock
     * comes back. This also covers focus moving between several fields. */
    const onFocusOut = (event: Event) => {
      if (focusPending) cancelAnimationFrame(focusPending);
      const sequence = event.timeStamp;
      focusPending = requestAnimationFrame(() => {
        focusPending = 0;
        if (isEditing()) return;
        stopWatching();
        applyInset(sequence);
      });
    };

    /* iOS pans the visual viewport AFTER the keyboard resize on iPhone 17.
     * Applying the inset alone left the first focus one pan too high, so a
     * pan while editing now re-reveals the active group as well. Same for the
     * compact-search class changing the layout after the keyboard rose: the
     * SearchScreen publishes this event when its focused-results state flips. */
    const onViewportScroll = (event: Event) => {
      if (isEditing() && keyboardOpen()) keepFocusVisible(event);
      else applyInset(event.timeStamp);
    };
    const onRevealRequest = (event: Event) => keepFocusVisible(event);

    /* The native bridge publishes UIKeyboard lifecycle changes here. It is
     * authoritative: it is the only signal that survives WebKit reporting
     * converged layout/visual heights. Re-reveal on BOTH show and hide so a
     * late error is caught even if focus and resize have already settled. */
    const nativeKeyboardEvent = "mike:keyboard";
    const onNativeKeyboard = (event: Event) => {
      const detail = (event as CustomEvent<{ visible?: boolean }>).detail;
      if (typeof detail?.visible === "boolean") nativeKeyboard = detail.visible;
      keepFocusVisible(event);
    };

    applyInset(performance.now());
    vv.addEventListener("resize", keepFocusVisible);
    vv.addEventListener("scroll", onViewportScroll);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener(revealEvent, onRevealRequest);
    window.addEventListener(nativeKeyboardEvent, onNativeKeyboard);
    return () => {
      vv.removeEventListener("resize", keepFocusVisible);
      vv.removeEventListener("scroll", onViewportScroll);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener(revealEvent, onRevealRequest);
      window.removeEventListener(nativeKeyboardEvent, onNativeKeyboard);
      if (focusPending) cancelAnimationFrame(focusPending);
      stopWatching();
      root.style.removeProperty(KB_INSET);
      root.style.removeProperty(VV_PAN);
      root.style.removeProperty(VV_VISIBLE);
      root.classList.remove("kb-open");
    };
  }, []);

  if (suspended) return null;

  const peekView: View | null =
    peekDir === "next"
      ? (ALL_PRIMARY_TABS[tabIndex + 1] ?? null)
      : peekDir === "previous"
        ? (ALL_PRIMARY_TABS[tabIndex - 1] ?? null)
        : null;

  /* While the Add food sheet is open it is a modal: the page and dock behind it are
   * inert, so focus stays in the sheet (R6-MODAL). The page keeps its existing
   * aria-hidden: Playwright's role queries (and older AT) ignore inert subtrees. */
  const behindSheetInert = isAddFoodSheetOpen ? { inert: "" } : {};

  return (
    <div
      className="phone-shell"
      data-route={route}
      data-dock-away={dockHidden ? "true" : undefined}
      data-sheet-open={isAddFoodSheetOpen ? "true" : undefined}
      data-mike-chat-open={state.mikeChatOpen ? "true" : undefined}
      data-log-motion={state.pendingLogMotion ? "true" : undefined}
    >
      {(route === "diary" || route === "nutrients" || route === "recommendations") &&
        <DashboardDots scroller={scroller} route={route} reduced={reduced || suspended} />}
      <div className="mike-refresh-surface" aria-hidden={isAddFoodSheetOpen || state.mikeChatOpen || undefined} {...behindSheetInert}>
        <AppHeader
          minimal
          scrollTitle={headerScrollTitle(baseRoute, state.view)}
          onNavigate={navigateTab}
          scroller={scroller}
          logRewardId={state.logReward?.kind === "first-meal" ? state.logReward.id : null}
          dayRewardDismissals={state.dayRewardDismissals}
          active={!suspended && !isAddFoodSheetOpen && !state.mikeChatOpen}
        />
        <div
          className="scroll-viewport"
          ref={setScroller}
          data-page-swipe={swipeEnabled || undefined}
          {...swipe}
        >
          <StorageBanner />
          <RouteBlend
            ref={blend}
            className="page-motion-clip"
            routeKey={`${state.view}/${baseRoute}`}
            // Arriving on Trends with a page pushed on top (Today's summary card opens
            // Micros): the page's push is the one motion. Blending Today into Trends
            // underneath at the same time raced it on device and could land on Trends.
            enabled={!reduced && dockScrubTarget.current !== state.view && !(state.view === "nutrients" && state.trendsPage)}
            paneRef={page}
            takeHop={takeNutrientHop}
          >
            <div ref={stageRef} className="mike-pager-stage">
              <div ref={page} className="page-content mike-pager-current">
                <DeferredScreen onError={presentRoute}>
                  <TabPanel key={state.view} label={baseRoute === state.view ? viewLabel(state.view) : headerScrollTitle(baseRoute, state.view)} animate={false}>
                    <MobileBaseContent />
                    <RoutePresentation onPresent={presentRoute} />
                  </TabPanel>
                </DeferredScreen>
              </div>
              {peekView && peekDir && !reduced ? (
                <TabPeek
                  key={peekView}
                  view={peekView}
                  direction={peekDir}
                  neighborRef={neighborRef}
                  scroller={scroller}
                />
              ) : null}
              {stripTabs.map((index) => (
                <TabPeek
                  key={`strip-${index}`}
                  view={ALL_PRIMARY_TABS[index]}
                  direction="next"
                  attach={(node) => strip.current?.attach(index, node) ?? false}
                  scroller={scroller}
                />
              ))}
              {warmTab != null ? (
                <TabPeek
                  key={`warm-${warmTab}`}
                  view={ALL_PRIMARY_TABS[warmTab]}
                  direction="next"
                  keep={(node, contents) => {
                    strip.current?.keep(warmTab, node, contents);
                    setWarmTab(null);
                  }}
                  scroller={scroller}
                />
              ) : null}
            </div>
          </RouteBlend>
        </div>
      </div>
      {/* Add food sheet renders before the dock footer so its commit lane precedes the dock in DOM and tab order. */}
      <AddFoodSheet
        open={isAddFoodSheetOpen}
        searchInputRef={dockSearchInput}
        focusSearchRef={focusSearchAfterRise}
        onClosing={() => playDockSpringRebound(dockWrapRef.current, 32, reduced)}
      />
      {/* Log Supplement (phone only): one sheet, opened from the + menu, Today's Supplements group and Quick Log. */}
      <LogSupplementHost />
      <footer className="phone-bottom" data-dock-hidden={dockHidden ? "true" : undefined} data-dock-swapped={dockSwapped ? "true" : undefined} {...behindSheetInert}>
        <div ref={dockWrapRef} className="mike-dock-spring-wrap">
          <BottomNav onNavigate={navigateTab} onAdd={openDockAdd} pager={dockPager} />
        </div>
      </footer>
      {streaksOn ? <TrackingStreaks popupOnly suppressAutomaticPopup={suspended || route !== "diary" || state.mikeChatOpen} /> : null}
    </div>
  );
}

const ALL_PRIMARY_TABS: View[] = ["diary", "nutrients", "recommendations"];

function RoutePresentation({ onPresent }: { onPresent: () => void | (() => void) }) {
  useLayoutEffect(onPresent, [onPresent]);
  return null;
}

/** Put a copy of the live page where the live page stands, outside the scroller, so the scroller is free for the next tab. */
function standIn(copy: HTMLElement, live: HTMLElement, scroller: HTMLElement, bare: boolean): HTMLElement | null {
  const surface = scroller.parentElement;
  if (!surface) return null;
  const node = document.createElement("div");
  node.className = "mike-pager-neighbor";
  node.dataset.strip = "";
  node.dataset.copy = "";
  if (bare) node.dataset.full = "";
  node.setAttribute("aria-hidden", "true");
  node.setAttribute("inert", "");
  node.style.top = `${scroller.offsetTop}px`;
  node.style.height = `${scroller.clientHeight}px`;
  // Layout offsets, not the painted box: the page is in the middle of a move.
  let top = 0;
  for (let at: HTMLElement | null = live; at && at !== scroller && scroller.contains(at); at = at.offsetParent as HTMLElement | null) top += at.offsetTop;
  if (scroller !== live.offsetParent && getComputedStyle(scroller).position === "static") top -= scroller.offsetTop;
  copy.removeAttribute("style");
  copy.style.marginBlockStart = `${top - scroller.scrollTop}px`;
  node.append(copy);
  surface.append(node);
  return node;
}

/** Keep the preview free of duplicate IDs, focus targets and test selectors. */
function TabPeek({ view, direction, neighborRef: sharedRef, attach, keep, scroller }: {
  view: View;
  direction: SwipeDirection;
  neighborRef?: React.MutableRefObject<HTMLDivElement | null>;
  /** The tab strip places this page itself, beside the scroller. */
  attach?: (node: HTMLDivElement | null, fresh?: boolean) => boolean;
  /** Only drawn, never shown: what the strip shows while the real thing is still being drawn. */
  keep?: (node: HTMLDivElement, contents: HTMLElement) => void;
  scroller: HTMLElement | null;
}) {
  const ownRef = useRef<HTMLDivElement | null>(null);
  const neighborRef = sharedRef ?? ownRef;
  const attachRef = useRef(attach);
  attachRef.current = attach;
  const keepRef = useRef(keep);
  keepRef.current = keep;
  const [detached] = useState(() => document.createElement("div"));
  const populate = useCallback(() => {
    const neighbor = neighborRef.current;
    if (!neighbor || neighbor.firstChild || !detached.querySelector(".tab-panel")) return;
    const contents = cloneForMotion(detached);
    const offset = savedTabScroll(view);
    if (keepRef.current) {
      if (offset > 0) contents.style.transform = `translate3d(0, -${offset}px, 0)`;
      keepRef.current(neighbor, contents);
      return;
    }
    neighbor.replaceChildren(contents);
    copyCanvases(detached, contents);
    // The finger was quicker than the page: it comes up out of the ground, not all at once.
    const nothingYet = attachRef.current?.(neighbor);
    if (nothingYet) contents.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: MOTION_S_CURVE });
    // Most peeks start at the top. Avoid forcing layout on their first frame.
    if (offset > 0) {
      const availableScroll = Math.max(0, neighbor.scrollHeight - neighbor.clientHeight);
      contents.style.transform = `translate3d(0, -${Math.min(offset, availableScroll)}px, 0)`;
    }
  }, [detached, neighborRef, view]);
  // The deep clone of a whole tab screen is the heaviest work a swipe does.
  // Run it in an animation frame after the commit instead of inside React's
  // commit phase (ref callback / layout effect), so the touchmove that locked
  // the direction — and the ones right after it — are never blocked by it.
  const populateFrame = useRef<number | null>(null);
  const schedulePopulate = useCallback(() => {
    if (populateFrame.current != null) cancelAnimationFrame(populateFrame.current);
    populateFrame.current = requestAnimationFrame(() => {
      populateFrame.current = null;
      populate();
    });
  }, [populate]);
  useEffect(() => () => {
    if (populateFrame.current != null) cancelAnimationFrame(populateFrame.current);
  }, []);
  const bindNeighbor = useCallback((node: HTMLDivElement | null) => {
    neighborRef.current = node;
    if (!node) attachRef.current?.(null);
    if (node) {
      node.setAttribute("inert", "");
      schedulePopulate();
    }
  }, [neighborRef, schedulePopulate]);

  // The page area starts under the shared header, except on Train, which has none. Measured before the swipe commits,
  // so the preview already stands where the page will land and nothing jumps when the finger lifts.
  const [place] = useState(() => {
    const surface = scroller?.parentElement;
    const header = surface?.querySelector<HTMLElement>(":scope > .app-header");
    const strip = header?.offsetHeight ?? 0;
    const onTrain = header ? getComputedStyle(header).position === "absolute" : false;
    if ((attach || keep) && surface && header) {
      const top = view === "recommendations" ? header.offsetTop : header.offsetTop + strip;
      return { full: surface, style: { top, height: surface.clientHeight - top } };
    }
    if (view === "recommendations" && surface && header && !onTrain) {
      return { full: surface, style: { top: header.offsetTop, height: surface.clientHeight - header.offsetTop } };
    }
    const shift = onTrain ? strip : 0;
    return { full: null, style: { top: (scroller?.scrollTop ?? 0) + shift, height: (scroller?.clientHeight ?? 0) - shift || undefined } };
  });
  const preview = (
    <div
      ref={bindNeighbor}
      className="mike-pager-neighbor"
      data-side={attach || keep ? undefined : direction === "next" ? "right" : "left"}
      data-strip={attach || keep ? "" : undefined}
      data-full={place.full && view === "recommendations" ? "" : undefined}
      aria-hidden="true"
      style={place.style}
    >
      {createPortal(
        <RoutePreviewContext.Provider value={true}>
          <DeferredScreen>
            <div className="tab-panel" data-enter={false}>
              <PrimaryTabView view={view} />
              <RoutePresentation onPresent={schedulePopulate} />
            </div>
          </DeferredScreen>
        </RoutePreviewContext.Provider>,
        detached,
      )}
    </div>
  );
  return place.full ? createPortal(preview, place.full) : preview;
}

/** Short section name that fades in next to the dynamic "[M]ike" wordmark on scroll. */
function headerScrollTitle(route: string, view: View): string {
  if (route === "search") return t("Add food");
  if (route === "portion") return t("Portion");
  if (route === "custom") return t("Custom food");
  if (view === "nutrients" && route !== view) {
    const label = NUTRIENTS.find((nutrient) => nutrient.id === route)?.label;
    return label ? t(label) : t("Stats");
  }
  switch (view) {
    case "nutrients":
      return t("Stats");
    case "recommendations":
      return t("Train");
    case "preferences":
      return "";
    case "signin":
      return t("Sign in");
    case "account":
      return t("Account");
    case "education":
      return t("Vitamin guide");
    case "mealIdea":
      return t("Meal idea");
    case "help":
      return t("Help");
    default:
      return t("Today");
  }
}

/** The accessible name of the visible panel. */
function viewLabel(view: View): string {
  switch (view) {
    case "nutrients":
      return t("Stats");
    case "recommendations":
      return t("Train");
    case "preferences":
      return t("More");
    case "education":
      return t("Vitamin guide");
    case "account":
      return t("Account");
    case "signin":
      return t("Sign in");
    case "mealIdea":
      return t("Meal idea");
    case "help":
      return t("Help");
    default:
      return t("Today");
  }
}

/** Primary tab renderer reused both for the active view and live finger-swipe neighbor peek. */
function PrimaryTabView({ view }: { view: View }) {
  switch (view) {
    case "nutrients":
      return <NutrientsScreen />;
    case "recommendations":
      return <TrainScreen />;
    case "preferences":
      return <PreferencesScreen />;
    default:
      return <DiaryScreen />;
  }
}

/** Underlying phone content beneath the full-screen AddFoodSheet modal. */
const MobileBaseContent = memo(function MobileBaseContent() {
  const { state } = useAppState();
  switch (state.view) {
    case "nutrients":
      return <NutrientsScreen />;
    case "recommendations":
      return <TrainScreen key={state.widgetVisit} page={state.trainPage} />;
    case "preferences":
    case "rhythm":
    case "reminders":
    case "timing":
      return <PreferencesScreen />;
    case "education":
      return <EducationScreen />;
    case "account":
      return <AccountScreen />;
    case "signin":
      return <SigninScreen initialMode={state.signinMode} />;
    case "mealIdea":
      return mealIdeasEnabled() ? <MealIdeaScreen /> : null;
    case "help":
      return <HelpFaqScreen />;
    default:
      return <DiaryScreen />;
  }
});

/** Shell sections. The rail highlights the parent section for every sub-page (D21). */
type ShellSection = "today" | "trends" | "mike" | "you";

function sectionOf(view: View): ShellSection {
  switch (view) {
    case "nutrients":
      return "trends";
    case "recommendations":
    case "dailyPlan":
    case "mealIdea":
      return "mike";
    case "preferences":
    case "rhythm":
    case "reminders":
    case "timing":
    case "education":
    case "account":
    case "signin":
    case "help":
      return "you";
    default:
      return "today";
  }
}

/** Two fixed width presets, so the layout does not jump between pages (D1). */
const SECTION_PRESET: Record<ShellSection, "S" | "W"> = { today: "S", trends: "W", mike: "S", you: "W" };
const SECTION_MAIN_LABEL: Record<ShellSection, string> = { today: "Today", trends: "Trends", mike: "Mike", you: "You" };
/** The context panel's name. On Today it stays "Today so far" (W-03 locators). */
const SECTION_PANEL_LABEL: Record<ShellSection, string> = { today: "Today so far", trends: "Trends filters", mike: "Ask Mike", you: "This browser" };

/** Routes the visible page on desktop. Add food is a dialog driven by `state.search`,
 *  so it never replaces the page underneath. */
function DesktopPage({ addOpen }: { addOpen: boolean }) {
  const { state } = useAppState();
  if (state.portion && !addOpen) return <PortionScreen />;
  switch (state.view) {
    case "nutrients":
      return <DesktopTrends />;
    case "recommendations":
    case "dailyPlan":
      return <DesktopMikePage />;
    case "mealIdea":
      return mealIdeasEnabled() ? <MealIdeaScreen /> : null;
    case "preferences":
    case "rhythm":
    case "reminders":
    case "timing":
      return <DesktopYouPage><PreferencesScreen /></DesktopYouPage>;
    case "education":
      return <DesktopYouPage><EducationScreen /></DesktopYouPage>;
    case "account":
      return <DesktopYouPage><AccountScreen /></DesktopYouPage>;
    case "signin":
      return <DesktopYouPage><SigninScreen initialMode={state.signinMode} /></DesktopYouPage>;
    case "help":
      return <DesktopYouPage><HelpFaqScreen /></DesktopYouPage>;
    default:
      return <DesktopDiary />;
  }
}

/** The right-hand context column for each section. */
function DesktopContext({ section }: { section: ShellSection }) {
  switch (section) {
    case "trends":
      return <DesktopTrendsContext />;
    case "mike":
      return <DesktopMikeContext />;
    case "you":
      return <DesktopYouContext />;
    default:
      return <DesktopTodaySummary />;
  }
}

/** True while typing or inside any modal, where single-key shortcuts must not fire. */
function isTypingOrModal(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : null;
  if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return true;
  return document.querySelector("dialog[open]") != null;
}

function DesktopApp() {
  const { state, dispatch } = useAppState();
  useWipeMikeChatOnLeave(state.view);
  // The context panel is a drawer from 768 to 1279px (L1); wide desktop shows it inline.
  const tablet = useMediaQuery("(min-width: 768px) and (max-width: 1279px)");
  const [contextOpen, setContextOpen] = useState(false);
  const contextRef = useRef<HTMLElement>(null);
  const railAddRef = useRef<HTMLButtonElement>(null);
  /** The control that opened Add food. The dialog returns focus here on close. */
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const section = sectionOf(state.view);
  const addOpen = state.search.open || state.customOpen || state.quickLog.open || Boolean(state.portion && !state.portion.entryId);

  // Remember the last real control clicked (meal rows, the rail, ⋯ menus), so
  // Add food returns focus to the row that opened it.
  useEffect(() => {
    const remember = (event: MouseEvent) => {
      const control = (event.target as Element | null)?.closest?.("button, a[href], [role='button']");
      if (control instanceof HTMLElement && !control.closest("dialog")) returnFocusRef.current = control;
    };
    document.addEventListener("click", remember, true);
    return () => document.removeEventListener("click", remember, true);
  }, []);

  const openAdd = useCallback((invoker?: Element | null) => {
    const active = invoker instanceof HTMLElement && invoker !== document.body ? invoker : null;
    returnFocusRef.current = active ?? returnFocusRef.current ?? railAddRef.current;
    // W-05's meal section exposes the stable data-meal contract around its
    // row controls; use it instead of parsing translated accessible names.
    // The attribute may name any of the person's meals; only a visible log target is accepted. Anything else (the
    // plain rail button, a hidden meal) goes by the clock, falling back to the first visible meal.
    const meal = active?.closest<HTMLElement>("[data-meal]")?.dataset.meal;
    dispatch({ type: "openSearch", meal: addButtonMeal(getMealConfig(), meal) });
  }, [dispatch]);

  useEffect(() => {
    if (contextOpen && tablet) {
      contextRef.current?.querySelector<HTMLButtonElement>(".tablet-context-close")?.focus();
    }
  }, [contextOpen, tablet]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Add food's native dialog owns Escape while it is open.
      if (event.key === "Escape" && contextOpen && !addOpen) {
        setContextOpen(false);
        document.querySelector<HTMLButtonElement>(".tablet-context-toggle")?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [contextOpen, addOpen]);

  useEffect(() => {
    // `A` and `/` open Add food (search has focus there). Skipped while typing,
    // inside a modal, or when another overlay is already showing.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key !== "a" && event.key !== "A" && event.key !== "/") return;
      if (isTypingOrModal(event.target)) return;
      if (state.quickLog.open || state.portion || state.customOpen || state.mikeChatOpen) return;
      event.preventDefault();
      openAdd(document.activeElement);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openAdd, state.quickLog.open, state.portion, state.customOpen, state.mikeChatOpen]);

  // R5-SCROLL: the document scrolls on the desktop shell, so a new page starts at the top, but the
  // Add food dialog (search, custom food, quick log, the add-portion step) is an overlay: opening or
  // closing it must not throw the page behind it back to the top. Only a page swap (a view change, or
  // the full-page portion editor replacing the content) resets the position.
  const editingPortion = state.portion != null && Boolean(state.portion.entryId);
  useEffect(() => {
    window.scrollTo(0, 0);
    const vp = document.querySelector(".desktop-main-inner");
    if (vp) (vp as HTMLElement).scrollTop = 0;
  }, [state.view, editingPortion]);
  // A new log lands on the top of Today so the ring is in view for its motion.
  const logMotionId = state.pendingLogMotion?.id ?? null;
  useLayoutEffect(() => {
    if (logMotionId) scrollTodayToTop();
  }, [logMotionId]);
  // While a nutrient detail is open the context panel shows that detail, so its name must say so (S-03).
  const nutrientDetailOpen = section === "trends" && state.nutrientDetail != null && NUTRIENTS.some(({ id }) => id === state.nutrientDetail);
  const panelLabel = nutrientDetailOpen ? "Nutrient details" : SECTION_PANEL_LABEL[section];
  const preset = addOpen || state.nutrientDetail ? "S" : SECTION_PRESET[section];
  return (
    <div className="desktop-shell" data-context-open={contextOpen} data-preset={preset} data-section={section}>
      <DesktopRail section={section} addOpen={addOpen} addRef={railAddRef} onAdd={() => openAdd(railAddRef.current)} />
      <main className="desktop-main" aria-label={SECTION_MAIN_LABEL[section]}>
        <StorageBanner />
        <div className="desktop-main-inner">
          {/* R5-IPAD: inside the column so the pill shares the content's left edge on every page and width. */}
          <button className="tablet-context-toggle" type="button" aria-expanded={contextOpen} aria-controls="desktop-context" onClick={() => setContextOpen((open) => !open)}>
            <Icon name="today" size={20} /><span>{panelLabel}</span>
          </button>
          <DeferredScreen>
            <DesktopPage addOpen={addOpen} />
          </DeferredScreen>
        </div>
      </main>
      <DesktopAddFood open={addOpen} onClose={() => undefined} returnFocusRef={returnFocusRef} />
      <aside ref={contextRef} id="desktop-context" className="desktop-panel" aria-label={panelLabel} aria-hidden={tablet && !contextOpen}>
        <button className="tablet-context-close" type="button" onClick={() => {
          setContextOpen(false);
          document.querySelector<HTMLButtonElement>(".tablet-context-toggle")?.focus();
        }} aria-label={`Close ${panelLabel}`}><Icon name="close" size={20} /></button>
        <DesktopContext section={section} />
      </aside>
    </div>
  );
}

function DesktopRail({ section, addOpen, addRef, onAdd }: {
  section: ShellSection;
  addOpen: boolean;
  addRef: RefObject<HTMLButtonElement>;
  onAdd: () => void;
}) {
  const { state, dispatch } = useAppState();
  const tabs: { section: ShellSection; view: View; label: string; glyph: "today" | "trends" | "mike" | "you" }[] = [
    { section: "today", view: "diary", label: "Today", glyph: "today" },
    { section: "trends", view: "nutrients", label: "Trends", glyph: "trends" },
    { section: "mike", view: "recommendations", label: "Mike", glyph: "mike" },
    { section: "you", view: "preferences", label: "You", glyph: "you" },
  ];
  return (
    <nav className="desktop-rail" aria-label="Main">
      <AppHeader suppressStreakPopups />
      <div className="rail-nav">
        {tabs.map((t) => {
          const active = section === t.section;
          return (
            <button
              key={t.section}
              type="button"
              className={`rail-item${active ? " rail-item-active" : ""}`}
              aria-current={active ? "page" : undefined}
              onClick={() => {
                if (t.view === state.view) dispatchTabReselect(t.view);
                dispatch({ type: "navigate", view: t.view });
              }}
            >
              <Icon className="rail-glyph" name={t.glyph} size={24} /><span className="rail-label">{t.label}</span>
            </button>
          );
        })}
      </div>
      <button ref={addRef} className="rail-item rail-add" type="button" aria-label="Add food" aria-haspopup="dialog" aria-expanded={addOpen} onClick={onAdd}>
        <Icon name="plus" size={20} /><span className="rail-label">Add food</span>
      </button>
      <SyncStatusLine />
    </nav>
  );
}

function DesktopDiary() {
  // The micronutrient score card (the phone's ring, same animations) leads Today's
  // main column at every web width; the context panel keeps the day's numbers.
  return (
    <>
      <SavedMealUndo />
      <DesktopTodayTable lead={<DesktopTodayScoreCard />} />
    </>
  );
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(query).matches : false,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(query);
    const onChange = (e: MediaQueryListEvent) => setMatches(e.matches);
    setMatches(mql.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

// Touch screens only: a short desktop browser window keeps the desktop shell.
function isShortViewport(maxHeight: number): boolean {
  return typeof window !== "undefined" && window.innerHeight > 0 && window.innerHeight < maxHeight && isCoarsePointer();
}

function isCoarsePointer(): boolean {
  try {
    return typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  } catch {
    return false;
  }
}

function useShortViewport(maxHeight: number): boolean {
  const [short, setShort] = useState(() => isShortViewport(maxHeight));
  useEffect(() => {
    if (typeof window === "undefined") return;
    const update = () => setShort(isShortViewport(maxHeight));
    update();
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
    };
  }, [maxHeight]);
  return short;
}

function useLandscapeLocked(): boolean {
  const [locked, setLocked] = useState(() => isLandscapeLocked());
  useEffect(() => {
    setLocked(isLandscapeLocked());
    return subscribeLandscapeLock(() => setLocked(isLandscapeLocked()));
  }, []);
  return locked;
}
