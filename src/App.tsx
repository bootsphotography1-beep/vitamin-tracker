import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppStateProvider, rewardMatches, useAppState, type View } from "./state/AppStateContext";
import { ReminderProvider } from "./state/ReminderContext";
import { useAuth } from "./state/AuthContext";
import {
  AppHeader,
  BottomActionLayer,
  BottomNav,
  RouteFooterContext,
  TabPanel,
  rememberTabScroll,
  restoreTabScroll,
} from "./components/AppShell";
import { usePageSwipe } from "./components/motion/usePageSwipe";
import { useReducedMotion } from "./components/motion/useReducedMotion";
import { useMascotMood } from "./components/motion/useMascotMood";
import { DiaryScreen } from "./components/DiaryScreen";
import { SearchScreen } from "./components/SearchScreen";
import { PortionScreen } from "./components/PortionScreen";
import { DeferredScreen, deferredScreen } from "./components/DeferredScreen";
import type { SigninScreenProps } from "./components/SigninScreen";
import { DesktopQuickLogActions, SavedMealUndo, UndoRow } from "./components/StickyActions";
import { StorageBanner, Toast } from "./components/Toast";
import { useFoodResolver } from "./lib/foods";
import {
  computeKeyboardGeometry,
  focusedResultsFit,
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
import { computeTotals, percentOfDailyValue } from "./lib/nutrition";
import { useMealContext } from "./lib/useMealContext";
import { NUTRIENTS } from "./data/nutrients";
import { NutrientCard } from "./components/ui/NutrientCard";
import { Button } from "./components/ui/Button";
import { ThemedIcon } from "./components/ui/ThemedIcon";
import { FirstMealFlow } from "./components/firstmeal/FirstMealFlow";
import type { WelcomeHandoffState } from "./components/firstmeal/FirstMealWelcome";
import { useFirstMeal } from "./state/useFirstMeal";

const CustomFoodScreen = deferredScreen(async () => (await import("./components/CustomFoodScreen")).CustomFoodScreen);
const NutrientsScreen = deferredScreen(async () => (await import("./components/NutrientsScreen")).NutrientsScreen);
const RecommendationsScreen = deferredScreen(async () => (await import("./components/RecommendationsScreen")).RecommendationsScreen);
const PreferencesScreen = deferredScreen(async () => (await import("./components/PreferencesScreen")).PreferencesScreen);
const EducationScreen = deferredScreen(async () => (await import("./components/EducationScreen")).EducationScreen);
const AccountScreen = deferredScreen(async () => (await import("./components/AccountScreen")).AccountScreen);
const SigninScreen = deferredScreen<SigninScreenProps>(async () => (await import("./components/SigninScreen")).SigninScreen);
const RhythmScreen = deferredScreen(async () => (await import("./components/RhythmScreen")).RhythmScreen);
const RemindersScreen = deferredScreen(async () => (await import("./components/RemindersScreen")).RemindersScreen);
const DailyPlanScreen = deferredScreen(async () => (await import("./components/DailyPlanScreen")).DailyPlanScreen);
const MealIdeaScreen = deferredScreen(async () => (await import("./components/MealIdeaScreen")).MealIdeaScreen);
const QuickLogScreen = deferredScreen(async () => (await import("./components/QuickLogScreen")).QuickLogScreen);
const TimingEducationScreen = deferredScreen(async () => (await import("./components/TimingEducationScreen")).TimingEducationScreen);

export type WelcomeAction = "get-started" | "sign-in";

export interface AppProps {
  initialWelcomeAction?: WelcomeAction | null;
  welcomeHandoff?: WelcomeHandoffState;
}

/** Root: responsive shell. <1024px shows the phone layout; ≥1024px shows
 *  the desktop layout (design: 09 · Desktop layout). Both share state. */
export function App({ initialWelcomeAction, welcomeHandoff }: AppProps = {}) {
  const desktop = useMediaQuery("(min-width: 1024px)");

  useEffect(() => {
    const sync = () => { document.documentElement.dataset.appHidden = String(document.hidden); };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);

  useEffect(() => {
    // Signal the native iOS launch veil once the first React frame has painted.
    const notify = () => {
      try {
        const webkit = (window as unknown as {
          webkit?: { messageHandlers?: { mikeFirstPaint?: { postMessage: (v: unknown) => void } } };
        }).webkit;
        webkit?.messageHandlers?.mikeFirstPaint?.postMessage(null);
      } catch {
        // Non-iOS web runtime
      }
    };
    if (typeof requestAnimationFrame === "function") {
      const raf = requestAnimationFrame(notify);
      return () => cancelAnimationFrame(raf);
    }
    notify();
    return undefined;
  }, []);

  return (
    <AppStateProvider>
      <ReminderProvider>
        <FirstMealHost
          desktop={desktop}
          initialWelcomeAction={initialWelcomeAction}
          welcomeHandoff={welcomeHandoff}
        />
      </ReminderProvider>
    </AppStateProvider>
  );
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
  const { status } = useAuth();
  const firstLaunch = useRef(api.shouldShow);
  const kind = api.view.kind;
  const showsSavedResult = api.step === "result" && api.firstMeal?.onboarding.deferred === false &&
    state.logReward?.kind === "first-meal" &&
    rewardMatches(state.logReward, api.firstMeal.receipt?.entryIds ?? []);
  const needsAccount = status === "guest" && api.step === "result" &&
    api.firstMeal?.onboarding.deferred === false && api.firstMeal.receipt != null;
  const showsFlow = (kind === "first-run" && firstLaunch.current) ||
    kind === "walkthrough" || kind === "draft-resume" || showsSavedResult || needsAccount;
  const removalInFooter = !desktop && !showsFlow && Boolean(state.toast?.undoEntry || state.toast?.restoreRemoved);
  const wasShowingFlow = useRef(showsFlow);

  useLayoutEffect(() => {
    if (wasShowingFlow.current && !showsFlow) {
      const walkthrough = document.getElementById("first-meal-walkthrough");
      const heading = document.querySelector<HTMLElement>(".mike-page-title");
      (walkthrough ?? heading)?.focus({ preventScroll: true });
    }
    wasShowingFlow.current = showsFlow;
  }, [showsFlow]);

  return (
    <>
      {desktop ? (showsFlow ? null : <DesktopApp />) : <MobileApp suspended={showsFlow} removalInFooter={removalInFooter} />}
      {showsFlow ? (
        <FirstMealFlow
          initialWelcomeAction={initialWelcomeAction}
          welcomeHandoff={welcomeHandoff}
        />
      ) : null}
      {showsFlow || removalInFooter ? null : <Toast />}
    </>
  );
}

function MobileApp({ suspended, removalInFooter }: { suspended: boolean; removalInFooter: boolean }) {
  const { state, dispatch } = useAppState();
  // The main scroller: drives the dynamic scroll-reactive Mike wordmark.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [headerEl, setHeaderEl] = useState<HTMLElement | null>(null);
  // The allocated route footer (Add / Save changes) is a real flex child of
  // the phone shell, between the scroller and the dock — not a fixed overlay.
  // Its DOM node is published through context so PortionScreen can portal its
  // one commit control here without lifting any of its state.
  const [footerEl, setFooterEl] = useState<HTMLDivElement | null>(null);
  const reduced = useReducedMotion();
  // One mood source for the whole shell: a confirmed save wins for 1.8 s,
  // the mini mascot strides with the scroller, and stillness settles to chill.
  const mascot = useMascotMood({
    logRewardId: state.logReward?.id ?? null,
    dayRewardDismissals: state.dayRewardDismissals,
    scroller,
    active: !suspended,
  });
  const [showSwipeHint, setShowSwipeHint] = useState(() => {
    try {
      return sessionStorage.getItem("mike:page-swipe-used") !== "1";
    } catch {
      return true;
    }
  });
  const tabIndex = PRIMARY_TABS.indexOf(state.view);
  const route = state.search.open ? "search"
    : state.portion ? "portion"
    : state.customOpen ? "custom"
    : state.quickLog.open ? state.quickLog.reviewingMeal ? "repeat-meal" : "quick-log"
    : state.nutrientDetail ?? state.view;
  const page = useRef<HTMLDivElement>(null);
  const previous = useRef({ route, tabIndex, view: state.view });
  const dockScrubTarget = useRef<View | null>(null);

  const navigateTab = useCallback((view: View, animate = true) => {
    dockScrubTarget.current = animate ? null : view;
    dispatch({ type: "navigate", view });
  }, [dispatch]);

  const openDockSearch = () => dispatch({ type: "openSearch" });

  useEffect(() => {
    if (suspended) return;
    const timer = window.setTimeout(() => {
      NutrientsScreen.preload();
      RecommendationsScreen.preload();
      PreferencesScreen.preload();
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [suspended]);

  const swipeEnabled = !suspended && route === state.view && tabIndex >= 0;
  const swipe = usePageSwipe(swipeEnabled, (direction) => {
    const target = PRIMARY_TABS[tabIndex + (direction === "next" ? 1 : -1)];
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
    navigateTab(target);
  });

  // Drive the dynamic scroll-reactive "[M]ike" header continuously via CSS
  // custom properties on rAF with zero per-frame React re-renders. The Figma
  // compaction happens across the first 24 px; the raw scroll delta angles the
  // miniature character by at most 3°. Resets cleanly on route/tab switches.
  useEffect(() => {
    if (!scroller || !headerEl) return;
    let raf = 0;
    let lastY = scroller.scrollTop;
    const sync = () => {
      raf = 0;
      const y = scroller.scrollTop;
      const p = Math.min(1, Math.max(0, y / 24));
      headerEl.style.setProperty("--mike-scroll-p", p.toFixed(3));
      headerEl.dataset.scrolled = p > 0.14 ? "true" : "false";
      const dy = y - lastY;
      lastY = y;
      let dir: -1 | 0 | 1 = 0;
      if (y > 1) {
        if (dy > 0.5) dir = 1;
        else if (dy < -0.5) dir = -1;
      }
      headerEl.style.setProperty("--mike-scroll-dir", String(dir));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(sync);
    };
    sync();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [scroller, headerEl, route, state.view]);

  // The mood hook debounces the direction back to 0 when scrolling settles;
  // let that win so the ≤3° lean glides back to upright after the last frame.
  useEffect(() => {
    if (!headerEl || mascot.scrollDir !== 0) return;
    headerEl.style.setProperty("--mike-scroll-dir", "0");
  }, [headerEl, mascot.scrollDir]);

  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    const vp = document.querySelector(".scroll-viewport");
    if (vp) (vp as HTMLElement).scrollTop = 0;
  }, [state.search.open, state.portion, state.customOpen, state.quickLog.open]);

  const presentRoute = useCallback(() => {
    const from = previous.current;
    previous.current = { route, tabIndex, view: state.view };
    if (from.view !== state.view) restoreTabScroll(state.view);
    if (dockScrubTarget.current === state.view) {
      dockScrubTarget.current = null;
      return;
    }
    if (suspended || reduced || from.route === route) return;
    const isTabSwitch = from.tabIndex !== tabIndex && from.tabIndex >= 0 && tabIndex >= 0;
    const isOverlayPush = route === "search" || route === "custom" || route === "quick-log" || route === "repeat-meal";
    const backwards = isTabSwitch
      ? tabIndex < from.tabIndex
      : route === state.view || (route === "search" && from.route === "portion");
    /* Keep the portion footer and its fixed fallback in the viewport’s
     * coordinate space, including while the footer portal mounts. */
    const keyframes: Keyframe[] = route === "portion"
      ? [{ opacity: 0.72 }, { opacity: 1 }]
      : isOverlayPush
        ? [
            { opacity: 0.25, transform: "translateY(16px) scale(0.99)" },
            { opacity: 1, transform: "translateY(0) scale(1)" },
          ]
        : [
            { opacity: 0.25, transform: `translateX(${backwards ? -26 : 26}px) scale(0.992)` },
            { opacity: 1, transform: "translateX(0) scale(1)" },
          ];
    const animation = page.current?.animate?.(keyframes, {
      duration: isOverlayPush ? 270 : 300,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
    });
    return () => animation?.cancel();
  }, [reduced, route, state.view, suspended, tabIndex]);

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

  return (
    <RouteFooterContext.Provider value={footerEl}>
    <div className="phone-shell" data-route={route}>
      <div className="mike-refresh-surface">
        <AppHeader
          headerRef={setHeaderEl}
          scrollTitle={headerScrollTitle(route, state.view)}
          onNavigate={navigateTab}
          mascotPose={mascot.mood}
          mascotReactionKey={mascot.reactionKey}
          scrollDir={mascot.scrollDir}
        />
        <div className="scroll-viewport" ref={setScroller} data-page-swipe={swipeEnabled || undefined} {...swipe}>
          <StorageBanner />
          <div className="page-motion-clip">
            <div ref={page} className="page-content">
              <DeferredScreen>
                <TabPanel key={state.view} label={route === state.view ? viewLabel(state.view) : headerScrollTitle(route, state.view)} animate={false}>
                  <PageContent />
                  <RoutePresentation onPresent={presentRoute} />
                </TabPanel>
              </DeferredScreen>
            </div>
          </div>
        </div>
      </div>
      <footer className="phone-bottom">
        {/* Allocated route footer: a real flex child before the dock. The
            single Add / Save changes control is portalled here by the ordinary
            portion editor. It carries the same safe-area padding as the dock
            and it clears together with the dock while a keyboard is up. */}
        {route === "portion" ? (
          <div className="phone-route-footer" ref={setFooterEl} data-testid="phone-route-footer" />
        ) : null}
        <BottomActionLayer />
        {removalInFooter && route === "diary" ? <Toast /> : null}
        <BottomNav onNavigate={navigateTab} onSearch={openDockSearch} />
      </footer>
    </div>
    </RouteFooterContext.Provider>
  );
}

const PRIMARY_TABS: View[] = ["diary", "nutrients", "recommendations", "preferences"];

function RoutePresentation({ onPresent }: { onPresent: () => void | (() => void) }) {
  useLayoutEffect(onPresent, [onPresent]);
  return null;
}

/** Short section name that fades in next to the dynamic "[M]ike" wordmark on scroll. */
function headerScrollTitle(route: string, view: View): string {
  if (route === "search") return "Add food";
  if (route === "portion") return "Portion";
  if (route === "custom") return "Create food";
  if (route === "quick-log" || route === "repeat-meal") return "Quick log";
  if (view === "nutrients" && route !== view) return NUTRIENTS.find((nutrient) => nutrient.id === route)?.label ?? "Nutrients";
  switch (view) {
    case "nutrients":
      return "Nutrients";
    case "recommendations":
      return "Eat better";
    case "preferences":
      return "You";
    case "signin":
      return "Sign in";
    case "account":
      return "Account";
    case "education":
      return "Nutrient guide";
    case "rhythm":
      return "Meal rhythm";
    case "reminders":
      return "Reminders";
    case "dailyPlan":
      return "Today’s plan";
    case "mealIdea":
      return "Meal idea";
    case "timing":
      return "Meal timing";
    default:
      return "Diary";
  }
}

/** The accessible name of the visible panel. */
function viewLabel(view: View): string {
  switch (view) {
    case "nutrients":
      return "Daily nutrients";
    case "recommendations":
      return "Eat better";
    case "preferences":
      return "You";
    case "education":
      return "Education";
    case "account":
      return "Account and sync";
    case "signin":
      return "Sign in";
    case "rhythm":
      return "Your meal rhythm";
    case "reminders":
      return "Meal reminders";
    case "dailyPlan":
      return "Your day, gently planned";
    case "mealIdea":
      return "A meal idea";
    case "timing":
      return "Meal timing";
    default:
      return "Your diary";
  }
}

/** Routes the visible page: overlays first, then tab views. */
function PageContent() {
  const { state } = useAppState();
  if (state.search.open) return <SearchScreen />;
  if (state.portion) return <PortionScreen />;
  if (state.customOpen) return <CustomFoodScreen />;
  if (state.quickLog.open) return <QuickLogScreen />;
  switch (state.view) {
    case "nutrients":
      return <NutrientsScreen />;
    case "recommendations":
      return <RecommendationsScreen />;
    case "preferences":
      return <PreferencesScreen />;
    case "education":
      return <EducationScreen />;
    case "account":
      return <AccountScreen />;
    case "signin":
      return <SigninScreen initialMode={state.signinMode} />;
    case "rhythm":
      return <RhythmScreen />;
    case "reminders":
      return <RemindersScreen />;
    case "dailyPlan":
      return <DailyPlanScreen />;
    case "mealIdea":
      return <MealIdeaScreen />;
    case "timing":
      return <TimingEducationScreen />;
    default:
      return <DiaryScreen />;
  }
}

function DesktopApp() {
  const { state } = useAppState();
  useEffect(() => {
    window.scrollTo(0, 0);
    const vp = document.querySelector(".desktop-main-inner");
    if (vp) (vp as HTMLElement).scrollTop = 0;
  }, [state.view, state.search.open, state.portion, state.customOpen, state.quickLog.open]);
  const overlay = state.search.open || state.portion != null || state.customOpen;
  // Desktop has no dock and no thumb zone: the commit bar is inline and only
  // rendered while Quick Log is the visible page.
  const showQuickLogBar = state.quickLog.open && !state.quickLog.reviewingMeal && !overlay;
  return (
    <div className="desktop-shell">
      <DesktopRail />
      <main className="desktop-main">
        <StorageBanner />
        <div className="desktop-main-inner">
          <DeferredScreen>
            {overlay || state.view !== "diary" || state.quickLog.open ? <PageContent /> : <DesktopDiary />}
          </DeferredScreen>
          {showQuickLogBar ? <DesktopQuickLogActions /> : null}
        </div>
      </main>
      <aside className="desktop-panel" aria-label="Today so far">
        <GuidancePanel />
      </aside>
    </div>
  );
}

function DesktopRail() {
  const { state, dispatch } = useAppState();
  const tabs: { view: typeof state.view; label: string }[] = [
    { view: "diary", label: "Diary" },
    { view: "nutrients", label: "Nutrients" },
    { view: "recommendations", label: "Eat better" },
    { view: "preferences", label: "Preferences" },
  ];
  return (
    <nav className="desktop-rail" aria-label="Main">
      <AppHeader />
      <p className="rail-kicker">NUTRITION, THOUGHTFULLY</p>
      <div className="rail-nav">
        {tabs.map((t) => (
          <button
            key={t.view}
            type="button"
            className={`rail-item${state.view === t.view ? " rail-item-active" : ""}`}
            aria-current={state.view === t.view ? "page" : undefined}
            onClick={() => dispatch({ type: "navigate", view: t.view })}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="rail-footer">
        <p className="rail-sub">Preview · local data</p>
      </div>
    </nav>
  );
}

function DesktopDiary() {
  const { dispatch } = useAppState();
  const ctx = useMealContext();

  return (
    <>
      <div className="desktop-diary-head">
        <div className="desktop-diary-actions">
          <Button onClick={() => dispatch({ type: "openQuickLog", meal: ctx.meal ?? undefined })}>{ctx.actionLabel}</Button>
          <Button variant="secondary" onClick={() => dispatch({ type: "openSearch" })}>
            Add food
          </Button>
          <Button variant="secondary" onClick={() => dispatch({ type: "openCustom" })}>
            Create custom food
          </Button>
        </div>
      </div>
      <UndoRow />
      <SavedMealUndo />
      <DiaryScreen />
    </>
  );
}

function GuidancePanel() {
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const date = state.selectedDate;
  const entries = useMemo(() => state.diary.filter((e) => e.date === date), [state.diary, date]);
  const totals = useMemo(() => computeTotals(entries, getFood), [entries, getFood]);

  return (
    <>
      <p className="panel-title">Today so far</p>
      <section className="card panel-card">
        <p className="summary-label">LOGGED ENERGY</p>
        <p className="stat-value">{totals.kcal == null ? "—" : `${Math.round(totals.kcal)} kcal`}</p>
        <div className="panel-stats">
          <div className="stat">
            <p className="stat-value">{totals.totals.protein.sum == null ? "—" : `${Math.round(totals.totals.protein.sum * 10) / 10} g`}</p>
            <p className="stat-label">Protein</p>
          </div>
          <div className="stat">
            <p className="stat-value">{totals.totals.fiber.sum == null ? "—" : `${Math.round(totals.totals.fiber.sum * 10) / 10} g`}</p>
            <p className="stat-label">Fiber</p>
          </div>
        </div>
      </section>
      <div className="panel-nutrients">
        {NUTRIENTS.filter((n) => n.id !== "energy").map((n) => (
          <NutrientCard key={n.id} total={totals.totals[n.id]} />
        ))}
      </div>
      <section className="card rec-preview">
        <p className="card-kicker">A LITTLE MORE BALANCE</p>
        <button type="button" className="rec-preview-title" onClick={() => dispatch({ type: "navigate", view: "recommendations" })}>
          <span className="rec-preview-text">{entries.length === 0 ? "Suggestions appear once you log" : "Explore foods that add to what you have logged"}</span>
          <ThemedIcon
            light="/design-assets/v4/4a5fd.svg"
            dark="/design-assets/v4/13112.svg"
            width={20}
            height={20}
          />
        </button>
        <p className="card-body">
          {entries.length === 0
            ? "An empty diary does not tell you your intake."
            : lowestPct(totals) == null
              ? "Your diary does not report complete data for the tracked nutrients yet."
              : `Coverage ranges from ${Math.round(lowestPct(totals)!)}% of general references so far.`}
        </p>
      </section>
    </>
  );
}

function lowestPct(totals: ReturnType<typeof computeTotals>): number | null {
  let min: number | null = null;
  for (const n of NUTRIENTS) {
    const pct = percentOfDailyValue(totals.totals[n.id]);
    if (pct == null) continue;
    if (min == null || pct < min) min = pct;
  }
  return min;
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
