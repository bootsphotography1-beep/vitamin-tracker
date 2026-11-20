import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type CSSProperties } from "react";
import { AppStateProvider, useAppState, type View } from "./state/AppStateContext";
import { ReminderProvider } from "./state/ReminderContext";
import { AppHeader, BottomActionLayer, BottomNav, TabPanel, restoreTabScroll } from "./components/AppShell";
import { usePullToHop } from "./components/motion/usePullToHop";
import { refreshCue, type PullPhase } from "./components/motion/headerMascotModel";
import { useReducedMotion } from "./components/motion/useReducedMotion";
import { DiaryScreen } from "./components/DiaryScreen";
import { SearchScreen } from "./components/SearchScreen";
import { PortionScreen } from "./components/PortionScreen";
import { CustomFoodScreen } from "./components/CustomFoodScreen";
import { NutrientsScreen } from "./components/NutrientsScreen";
import { RecommendationsScreen } from "./components/RecommendationsScreen";
import { PreferencesScreen } from "./components/PreferencesScreen";
import { EducationScreen } from "./components/EducationScreen";
import { AccountScreen } from "./components/AccountScreen";
import { SigninScreen } from "./components/SigninScreen";
import { RhythmScreen } from "./components/RhythmScreen";
import { RemindersScreen } from "./components/RemindersScreen";
import { DailyPlanScreen } from "./components/DailyPlanScreen";
import { MealIdeaScreen } from "./components/MealIdeaScreen";
import { QuickLogScreen } from "./components/QuickLogScreen";
import { DesktopQuickLogActions, UndoRow } from "./components/StickyActions";
import { TimingEducationScreen } from "./components/TimingEducationScreen";
import { StorageBanner, Toast } from "./components/Toast";
import { useFoodResolver } from "./lib/foods";
import { loadState, readRawState } from "./lib/storage";
import { computeKeyboardGeometry, KB_INSET, VV_PAN, VV_VISIBLE } from "./lib/keyboardViewport";
import { computeTotals, percentOfDailyValue } from "./lib/nutrition";
import { useMealContext } from "./lib/useMealContext";
import { NUTRIENTS } from "./data/nutrients";
import { NutrientCard } from "./components/ui/NutrientCard";
import { Button } from "./components/ui/Button";
import { ThemedIcon } from "./components/ui/ThemedIcon";
import { FirstMealFlow } from "./components/firstmeal/FirstMealFlow";
import { useFirstMeal } from "./state/useFirstMeal";

/** Root: responsive shell. <1024px shows the phone layout; ≥1024px shows
 *  the desktop layout (design: 09 · Desktop layout). Both share state. */
export function App() {
  const desktop = useMediaQuery("(min-width: 1024px)");
  return (
    <AppStateProvider>
      <ReminderProvider>
        <FirstMealHost desktop={desktop} />
        <Toast />
      </ReminderProvider>
    </AppStateProvider>
  );
}

/** The first-run walkthrough host (design: the first-meal flow).
 *
 *  The walkthrough appears when the durable launch decision says so
 *  (`api.view`), and never for a returning guest who already has data.
 *  "Open diary" leaves it; the durable state decides what comes next. */
function FirstMealHost({ desktop }: { desktop: boolean }) {
  const api = useFirstMeal();
  const [dismissed, setDismissed] = useState(false);
  const kind = api.view.kind;

  // A new launch decision opens the walkthrough again.
  useEffect(() => {
    setDismissed(false);
  }, [kind]);

  const showsFlow = !dismissed && (
    (kind === "first-run" && api.shouldShow) || kind === "walkthrough" || kind === "draft-resume" || kind === "result"
  );
  return (
    <>
      {desktop ? (showsFlow ? null : <DesktopApp />) : <MobileApp suspended={showsFlow} />}
      {showsFlow ? <FirstMealFlow onExit={() => setDismissed(true)} /> : null}
    </>
  );
}

function MobileApp({ suspended }: { suspended: boolean }) {
  const { state, dispatch } = useAppState();
  const [tabEntrance, setTabEntrance] = useState<View | null>(null);
  // The main scroller: the top-of-page pull is read from it.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  // The surface: the header and the page move together during a pull.
  const [surface, setSurface] = useState<HTMLDivElement | null>(null);
  const [pull, setPull] = useState(0);
  const [phase, setPhase] = useState<PullPhase>("rest");
  const [hopId, setHopId] = useState(0);
  const [status, setStatus] = useState("");
  const reduced = useReducedMotion();

  /* The announcement is polite: it never interrupts. It is cleared first, so
   * the same words are announced again after a second refresh. */
  const announce = useCallback((message: string) => {
    setStatus("");
    window.setTimeout(() => setStatus(message), 40);
  }, []);

  /* The refresh RE-READS the diary that is on disk. It never writes, and it
   * never moves the person: the selected day, the tab, the focus and the
   * transient state are all left exactly as they were. */
  const runRefresh = useCallback(async (): Promise<boolean> => {
    const loaded = loadState();
    if (loaded.error) {
      // Unreadable data is never replaced by a guess: nothing changes.
      announce("Your saved diary could not be read, so nothing changed.");
      return false;
    }
    if (!readRawState()) {
      // Nothing is stored: the diary on screen is already the whole story.
      announce("Your diary is up to date.");
      return true;
    }
    dispatch({ type: "reloadDiary", diary: loaded.state.diary });
    announce("Your diary is up to date.");
    return true;
  }, [announce, dispatch]);

  // The hop belongs to the settle: the header hops once, after a successful
  // refresh has come back, and never under Reduce Motion.
  const onSettled = useCallback(
    (ok: boolean) => {
      if (ok && !reduced) setHopId((id) => id + 1);
    },
    [reduced],
  );

  const pullHandlers = usePullToHop({
    surface,
    scroller,
    onPull: setPull,
    onPhase: setPhase,
    onRefresh: runRefresh,
    onSettled,
    reducedMotion: reduced,
  });
  const cue = refreshCue(phase, pull);

  useEffect(() => {
    window.scrollTo(0, 0);
    const vp = document.querySelector(".scroll-viewport");
    if (vp) (vp as HTMLElement).scrollTop = 0;
  }, [state.search.open, state.portion, state.customOpen, state.quickLog.open]);

  // Each tab keeps its own scroll position across a tab switch.
  useLayoutEffect(() => {
    restoreTabScroll(state.view);
  }, [state.view]);

  useEffect(() => {
    if (tabEntrance !== null && tabEntrance !== state.view) setTabEntrance(null);
  }, [state.view, tabEntrance]);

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
    const geometry = () =>
      computeKeyboardGeometry({
        innerHeight: window.innerHeight,
        visualHeight: vv.height,
        offsetTop: vv.offsetTop,
      });
    const isEditing = () => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return false;
      return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable;
    };
    const applyInset = () => {
      const g = geometry();
      if (!isEditing()) {
        // No keyboard: the shell keeps its resting geometry (top 0,
        // height 100dvh).
        root.style.removeProperty(KB_INSET);
        root.style.removeProperty(VV_PAN);
        root.style.removeProperty(VV_VISIBLE);
        root.classList.remove("kb-open");
        return;
      }
      root.style.setProperty(KB_INSET, `${Math.round(g.inset)}px`);
      root.style.setProperty(VV_PAN, `${Math.round(g.pan)}px`);
      // The height of the visible band — NOT a height re-derived from the
      // layout viewport: the shell's box must be the visible band itself.
      root.style.setProperty(VV_VISIBLE, `${Math.round(g.visibleHeight)}px`);
      // With the keyboard open the home-indicator area is covered, so the
      // bottom safe-area inset collapses to zero.
      root.classList.toggle("kb-open", g.inset > 80);
    };
    const keepFocusVisible = () => {
      applyInset();
      const active = document.activeElement as HTMLElement | null;
      const vp = document.querySelector(".fm-overlay, .scroll-viewport");
      if (!active || !vp || !vp.contains(active)) return;
      // Scroll INSIDE the app's own scroller. `scrollIntoView` would also try
      // to scroll the document, which is exactly what moved the header under
      // the status bar.
      const vpRect = vp.getBoundingClientRect();
      const fieldRect = active.getBoundingClientRect();
      // The visible band of the layout viewport: it starts at the pan
      // (visualViewport.offsetTop) and ends where the keyboard begins. It is
      // the same band the shell occupies.
      const g = geometry();
      const visibleTop = Math.max(vpRect.top, g.pan);
      const visibleBottom = Math.min(vpRect.bottom, g.pan + g.visibleHeight);
      if (fieldRect.bottom > visibleBottom - 12) {
        vp.scrollTop += fieldRect.bottom - (visibleBottom - 12);
      } else if (fieldRect.top < visibleTop + 12) {
        vp.scrollTop -= visibleTop + 12 - fieldRect.top;
      }
    };
    applyInset();
    vv.addEventListener("resize", keepFocusVisible);
    vv.addEventListener("scroll", applyInset);
    return () => {
      vv.removeEventListener("resize", keepFocusVisible);
      vv.removeEventListener("scroll", applyInset);
      root.style.removeProperty(KB_INSET);
      root.style.removeProperty(VV_PAN);
      root.style.removeProperty(VV_VISIBLE);
      root.classList.remove("kb-open");
    };
  }, []);

  if (suspended) return null;

  // A sticky action stack only exists where the dominant action lives: the
  // diary and Quick Log. Other pages keep the original scroll padding.
  const hasActions =
    !state.search.open &&
    state.portion == null &&
    !state.customOpen &&
    (state.quickLog.open || state.view === "diary");

  // The diary clears the floating dock AND the mint action above it
  // (≈168px), so the final row is always reachable.
  const isDiary = state.view === "diary" && !state.quickLog.open;
  const contentClass = isDiary
    ? " page-content-diary"
    : hasActions
      ? " page-content-actions"
      : "";

  return (
    <div className="phone-shell" data-pull-offset={Math.round(pull)}>
      {/* The cue sits in the room the pull opens, above the header. */}
      <p className="mike-refresh-cue" data-testid="mike-refresh-cue">
        {cue ?? ""}
      </p>
      {/* The header and the active page move together; the dock and the
          sticky actions are siblings, and they never move. */}
      <div
        className="mike-refresh-surface"
        ref={setSurface}
        data-pull-phase={phase}
        style={{ "--mike-pull-offset": `${pull}px` } as CSSProperties}
        {...pullHandlers}
      >
        <AppHeader hopId={hopId} />
        <div className="scroll-viewport" ref={setScroller}>
          <StorageBanner />
          <div className={`page-content${contentClass}`}>
            <TabPanel key={state.view} label={viewLabel(state.view)} animate={tabEntrance === state.view}>
              <PageContent />
            </TabPanel>
          </div>
        </div>
      </div>
      <BottomActionLayer />
      <BottomNav onTabEntrance={setTabEntrance} />
      {/* The completion is announced politely: it never interrupts. */}
      <p
        className="ms-sr-only"
        role="status"
        aria-live="polite"
        data-testid="mike-refresh-status"
      >
        {status}
      </p>
    </div>
  );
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
      return <SigninScreen />;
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
          {overlay || state.view !== "diary" || state.quickLog.open ? <PageContent /> : <DesktopDiary />}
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
