import { createContext, Fragment, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNutrientNudgesOptional } from "../state/NutrientNudgeContext";
import { createPortal } from "react-dom";
import { labelMeal, useAppState, type PendingLogMotion } from "../state/AppStateContext";
import { computeTotals, MEALS, scaleFood, type MealSlot } from "../lib/nutrition";
import { formatLogTime, formatNumber } from "../lib/format";
import { sourceLineFor } from "../data/catalogAccess";
import { CompactMacros } from "./CompactMacroLine";
import { CopyMealSheet } from "./CopyMealSheet";
import { CustomMealSheet } from "./CustomMealSheet";
import { WeightLogScreen } from "./WeightLogScreen";
import { SleepAnalysisPage } from "./SleepAnalysisScreen";
import { PushedPage } from "./ui/PushedPage";
import { createSleepNightLoader } from "../lib/sleepAnalysis";
import type { NutrientId } from "../data/nutrients";
import { useFoodResolver, mealOf } from "../lib/foods";
import { WeekStrip } from "./DateNav";
import type { CustomFood, DiaryEntry } from "../lib/storage";
import { DiaryNutrientPreview, PinnedSummary, BodyTiles, TodayCaloriesCard } from "./DiaryNutrientPreview";
import { usePremiumPaywallOptional } from "../state/PremiumPaywallContext";
import { TodayPremiumBanner } from "./premium/TodayPremiumBanner";
import {
  TODAY_EDIT_REQUEST_EVENT,
  consumeTodayEditRequest,
  useTodayLayout,
  visibleTodaySections,
  type TodaySectionId,
} from "../lib/todayLayout";
import { TodayEditBar, TodayEditSections } from "./TodayLayoutEditor";
import { GlucoseDetailPage, TodayGlucoseCard, useGlucoseOverview } from "./GlucoseCharts";
import { GetStartedCard } from "./GetStartedCard";
import { agentSourceOf } from "../lib/agentSource";
import "../styles/today-layout.css";
import "../styles/v7/v7.css";
import "../styles/v7/today-v7.css";
import "../styles/v7/today-surface.css";
import { publishMascotDay } from "./mascot/mascotDay";
import { setMascotHome } from "./mascot/mascotHome";
import { computeEarnCovered } from "./mascot/earnCoverage";
import { nutrientsAboveLimit } from "../lib/upperLimits";
import { MikePillMark } from "./v7/MikePillMark";
import { useBuddyPrefs } from "../state/buddyStore";
import "../styles/connected-agents.css";
import {
  averageScore,
  buildCaloriesLeft,
  buildMacroColumns,
  buildMicronutrientScore,
  scoreDeltaText,
  selectDiaryTargets,
} from "./diaryNutrientPreviewModel";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { clearTabScroll, setCompactHeaderTitle } from "./AppShell";
import { ResumeCard } from "./firstmeal/ResumeCard";
import { FoodLogResumeCard } from "./FoodLogDraft";
import { DayCompletion } from "./DayCompletion";
import { Icon } from "./ui/Icon";
import { FavouriteStar } from "./ui/FoodRowIcon";
import { FoodTile } from "./v7/FoodTile";
import { ShadowFoodRows, ShadowFoodsUnassigned } from "./ShadowFoods";
import { ROW_MOTION_MS, SwipeableFoodRow } from "./SwipeableFoodRow";
import { DiaryMealDrag, DiaryMoveActions, diaryMoveActionIds, useDiaryMealDrag } from "./DiaryMealDrag";
import { useReducedMotion } from "./motion/useReducedMotion";
import { EM_DASH } from "./macroTotalsModel";
import { SavedMealUndo } from "./StickyActions";
import { useLogRingMotion } from "./useLogRingMotion";
import { RoutePreviewContext } from "./motion/RouteBlend";
import { armNutrientHop } from "./motion/nutrientMapHop";
import { ROW_HIGHLIGHT_MS } from "../lib/logRingMotion";
import { MICRONUTRIENT_PROGRESS_IDS } from "./nutrientProgressModel";
import { addDays, relativeLabel, todayKey } from "../lib/dates";
import { haptic } from "../lib/haptics";
import {
  BODY_METRICS_EVENT,
  computeWeightTrend,
  loadManualWeightLog,
  mergeWeightSeries,
  type HealthWeightSample,
  type ManualWeightEntry,
} from "../lib/bodyMetrics";
import {
  ensureSleepHeartRateAccess,
  isAppleHealthEnabled,
  readAppleHealthSleep,
  readAppleHealthSleepHeartRate,
  readAppleHealthSleepStages,
  readAppleHealthWeightHistory,
  requestAppleHealthAccess,
  setAppleHealthEnabled,
} from "../lib/appleHealth";

/** The entry whose row wears the accent-soft highlight for 1.6 s after a log. */
const JustLoggedContext = createContext<string | null>(null);

const EMPTY_IDS: readonly string[] = [];
const EMPTY_ENTRIES: DiaryEntry[] = [];
const EMPTY_SET: ReadonlySet<string> = new Set<string>();

/** The rows a log just landed on: they wear the landing highlight while it plays. */
const LandedRowsContext = createContext<ReadonlySet<string>>(EMPTY_SET);

/** Rows landed on by a save: the highlight comes in over 150 ms, holds, and fades by 1.85 s (see log-ring-motion.css). */
export const LANDING_HIGHLIGHT_MS = 1850;

/** Scrolls a freshly logged row to about 40% of the way down the Today scroller. A row that is already
 *  fully on screen, clear of the header and the dock, is left where it is. */
export function scrollRowIntoLanding(row: HTMLElement, smooth: boolean): void {
  const scroller = row.closest<HTMLElement>(".scroll-viewport");
  if (!scroller) return;
  const scrollerRect = scroller.getBoundingClientRect();
  const rect = row.getBoundingClientRect();
  const HEADER = 96;
  const DOCK = 132;
  if (rect.top >= scrollerRect.top + HEADER && rect.bottom <= scrollerRect.bottom - DOCK) return;
  const rowTop = rect.top - scrollerRect.top + scroller.scrollTop;
  const target = Math.max(0, rowTop + rect.height / 2 - scroller.clientHeight * 0.4);
  scroller.scrollTo({ top: target, behavior: smooth ? "smooth" : "auto" });
}

/** Ids of the rows an explicit restore has just put back. Non-empty only while
 *  the restore motion runs, so FoodList mounts those rows already expanding. */
const RestoredRowsContext = createContext<readonly string[]>(EMPTY_IDS);

/** Extra time after the row motion before the Today summary moves. */
const RESTORE_SUMMARY_PAD_MS = 40;

function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

/** Returns the previous array while the new one holds the very same items, so
 *  memos keyed on it skip work when a change elsewhere rebuilt the list. */
function useStableList<T>(next: T[]): T[] {
  const ref = useRef(next);
  if (ref.current !== next && !sameItems(ref.current, next)) ref.current = next;
  return ref.current;
}

/** One list per meal, each keeping its identity until one of its own rows
 *  changes: restoring or removing a lunch row leaves the other meals' lists
 *  (and their subtotal memos) untouched. */
function useStableMealLists(entries: DiaryEntry[]): Record<string, DiaryEntry[]> {
  const ref = useRef<Record<string, DiaryEntry[]>>({});
  const next: Record<string, DiaryEntry[]> = {};
  for (const m of MEALS) {
    const list = mealOf(entries, m.id).sort((a, b) => a.addedAt - b.addedAt);
    const prior = ref.current[m.id];
    next[m.id] = prior && sameItems(prior, list) ? prior : list;
  }
  ref.current = next;
  return next;
}

/** Marks the row a new log created for ROW_HIGHLIGHT_MS, from the moment the log
 *  motion starts. It runs on its own timer, so a tap that finishes the motion
 *  early does not cut the highlight short, and it plays even while the row is
 *  off screen (it is still fading when the person scrolls to it). */
function useJustLoggedEntry(pending: PendingLogMotion | null): string | null {
  const [mark, setMark] = useState<{ motionId: string; entryId: string; active: boolean } | null>(null);
  if (pending && pending.id !== mark?.motionId) {
    setMark({ motionId: pending.id, entryId: pending.entry.id, active: true });
  }
  const motionId = mark?.motionId;
  const active = mark?.active ?? false;
  useEffect(() => {
    if (!motionId || !active) return undefined;
    const timer = window.setTimeout(
      () => setMark((current) => (current && current.motionId === motionId ? { ...current, active: false } : current)),
      ROW_HIGHLIGHT_MS,
    );
    return () => window.clearTimeout(timer);
  }, [motionId, active]);
  return mark?.active ? mark.entryId : null;
}

/** Today v3: an open canvas of hairline-separated sections. The header carries
 *  the streak pill (no reward badges), a week strip, the
 *  micronutrient hero, calories left with macro columns, Mike's tip, the body
 *  tiles, and meal rows with food photos. Unknown is always the em dash. */
export function DiaryScreen() {
  const { state, dispatch } = useAppState();
  // Opening Today may offer the nutrient nudge explainer (4 logged days, at most twice, 14 days apart).
  const offerNudgeExplainer = useNutrientNudgesOptional()?.offerExplainer;
  useEffect(() => {
    offerNudgeExplainer?.();
    // Once per visit to Today.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const getFood = useFoodResolver(state.customFoods);
  const { profile, targets: profileTargets } = useNutritionProfile();
  const date = state.selectedDate;

  /* Explicit restore only. While the restored row expands, the Today summary keeps the
   * figures it had before the restore, so the row is the first thing to move.
   * The hold ends after the row motion; new logs and removals never hold (a
   * removal only reaches the diary after its collapse has finished). */
  const reduced = useReducedMotion();
  const restoredIds = state.restoredEntryIds ?? EMPTY_IDS;
  const [settledRestore, setSettledRestore] = useState<readonly string[] | null>(null);
  const restoring = !reduced && restoredIds.length > 0 && settledRestore !== restoredIds;
  useEffect(() => {
    if (!restoring) return undefined;
    const timer = window.setTimeout(
      () => setSettledRestore(restoredIds),
      ROW_MOTION_MS + RESTORE_SUMMARY_PAD_MS,
    );
    return () => window.clearTimeout(timer);
  }, [restoring, restoredIds]);
  // The diary as of the last render outside a restore. Holding that exact
  // value (same identity) keeps the restore render's totals, score and week
  // memos cached, so the render that paints the restored row computes none of
  // them; the summary catches up once, after the row motion.
  const liveDiary = useRef(state.diary);
  useEffect(() => {
    if (!restoring) liveDiary.current = state.diary;
  });
  const summaryDiary = restoring ? liveDiary.current : state.diary;

  /* The log-to-ring motion. The ring starts from its state BEFORE the log (so
   * the first paint never flashes the new score), then LogToRingMotion feeds it
   * the score, the segment landings and the glow pulses as the storyboard runs.
   * A swipe preview of this tab never plays it. */
  const previewing = useContext(RoutePreviewContext);
  const pending = state.pendingLogMotion;
  const { ring, stageRef, node: logMotionNode } = useLogRingMotion(date, previewing);
  const justLoggedId = useJustLoggedEntry(previewing ? null : pending);

  /* After a log, return here scrolled to the new row with a brief highlight. It waits for the log-to-ring
   * motion (if one is playing) and for Today to show the day the row was logged to, then runs once. */
  const landing = state.logLanding;
  const [landedIds, setLandedIds] = useState<ReadonlySet<string>>(EMPTY_SET);
  const landingTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!landing || previewing || pending) return;
    // A landing for another day than the one shown is stale (the person moved on): drop it.
    if (landing.date !== date) {
      dispatch({ type: "consumeLogLanding", id: landing.id });
      return;
    }
    const rows = landing.entryIds;
    dispatch({ type: "consumeLogLanding", id: landing.id });
    window.clearTimeout(landingTimer.current);
    let frames = 0;
    const settle = () => {
      // Two frames so the new row is laid out (and any meal that was collapsed has opened) before measuring.
      if (frames++ < 2) { window.requestAnimationFrame(settle); return; }
      const row = rows
        .map((id) => document.querySelector<HTMLElement>(`[data-entry-id="${id}"]`))
        .find((node): node is HTMLElement => node !== null);
      if (row) scrollRowIntoLanding(row, !reduced);
      setLandedIds(new Set(rows));
      landingTimer.current = window.setTimeout(() => setLandedIds(EMPTY_SET), LANDING_HIGHLIGHT_MS);
    };
    window.requestAnimationFrame(settle);
  }, [landing, previewing, pending, date, dispatch, reduced]);
  useEffect(() => () => window.clearTimeout(landingTimer.current), []);

  const entries = useMemo(() => state.diary.filter((entry) => entry.date === date), [state.diary, date]);
  const mealLists = useStableMealLists(entries);
  const summaryEntries = useMemo(() => summaryDiary.filter((entry) => entry.date === date), [summaryDiary, date]);
  const totals = useMemo(() => computeTotals(summaryEntries, getFood), [summaryEntries, getFood]);
  const hasEntries = summaryEntries.length > 0;
  const targets = selectDiaryTargets(profile, profileTargets);
  const trackOnly = profile.goal === "track-only";
  const score = useMemo(
    () => buildMicronutrientScore(totals.totals, profile, hasEntries),
    [totals, profile, hasEntries],
  );
  const calories = buildCaloriesLeft(totals.totals, targets.energy, hasEntries, trackOnly);
  const macros = buildMacroColumns(totals.totals, targets, hasEntries, trackOnly);
  // The buddy's reward gates read the same score the ring shows. Nothing here is stored or sent.
  useEffect(() => {
    const energy = totals.totals.energy.sum;
    publishMascotDay({
      dayKey: date,
      todayKey: todayKey(),
      isSample: summaryEntries.length > 0 && summaryEntries.every((e) => e.id.startsWith("demo-")),
      hasEntries,
      score,
      earnCovered: computeEarnCovered(summaryEntries, getFood, profile),
      aboveLimit: nutrientsAboveLimit(totals.totals),
      caloriesRatio: !trackOnly && energy != null && targets.energy > 0 ? energy / targets.energy : null,
    });
    return () => publishMascotDay(null);
  }, [date, summaryEntries, totals, hasEntries, score, getFood, profile, trackOnly, targets.energy]);
  // Only the seven days before the selected one feed the weekly comparison, so
  // a change to today's rows (restore, delete, log) leaves this list, and the
  // scoring below, as it was.
  const weekEntries = useStableList(
    useMemo(() => {
      const keys = new Set(Array.from({ length: 7 }, (_, index) => addDays(date, -(index + 1))));
      return summaryDiary.filter((entry) => keys.has(entry.date));
    }, [summaryDiary, date]),
  );
  const previousWeekScore = useMemo(() => {
    const scoreOn = (key: string) => {
      const dayEntries = weekEntries.filter((entry) => entry.date === key);
      if (dayEntries.length === 0) return null;
      return buildMicronutrientScore(computeTotals(dayEntries, getFood).totals, profile, true).score;
    };
    return averageScore(Array.from({ length: 7 }, (_, index) => scoreOn(addDays(date, -(index + 1)))));
  }, [weekEntries, getFood, profile, date]);
  const deltaText = scoreDeltaText(score.score, previousWeekScore);
  const dayMicros = useMemo(
    () => summaryEntries.reduce((sum, entry) => sum + entryMicros(entry, getFood), 0),
    [summaryEntries, getFood],
  );
  const receipt = state.firstMeal?.receipt;
  const savedMeal = receipt && !receipt.undone && receipt.date === date
    ? entries.find((entry) => receipt.entryIds.includes(entry.id))?.meal
    : null;

  const heroRef = useRef<HTMLElement | null>(null);
  const caloriesRef = useRef<HTMLElement | null>(null);
  const [pinned, setPinned] = useState(false);
  /* The configurable Today (src/lib/todayLayout.ts): which sections show, in what order. */
  const todayLayout = useTodayLayout();
  const sections = visibleTodaySections(todayLayout);
  const sectionsKey = sections.join(",");
  /** Edit mode: Today's sections wiggle in place, iPhone home-screen style. */
  const [editing, setEditing] = useState(() => consumeTodayEditRequest());
  useEffect(() => {
    const onRequest = () => {
      if (consumeTodayEditRequest()) setEditing(true);
    };
    window.addEventListener(TODAY_EDIT_REQUEST_EVENT, onRequest);
    return () => window.removeEventListener(TODAY_EDIT_REQUEST_EVENT, onRequest);
  }, []);
  const startEditing = () => {
    haptic("medium");
    setEditing(true);
    requestAnimationFrame(() => document.querySelector(".scroll-viewport")?.scrollTo({ top: 0 }));
  };
  const stopEditing = useCallback(() => {
    haptic("light");
    setEditing(false);
  }, []);
  const [glucoseOpen, setGlucoseOpen] = useState(false);
  const paywall = usePremiumPaywallOptional();
  useEffect(() => {
    // Pin only once the Calories card has scrolled ABOVE the scroller top
    // (boundingClientRect.top < rootBounds.top), never while it is merely below
    // the fold. A bottom margin of -100% shrinks the observer root to the line at
    // the scroller's top edge, so the callback fires exactly when the card's top
    // edge crosses it, in both scroll directions. The state is read from the
    // card's position, not from isIntersecting, which is also false below the
    // fold. A jump that clears the card between two frames never intersects the
    // line at all, so a passive scroll listener re-reads the same position.
    // Today swaps its normal stack for the edit-mode frames and back, which
    // remounts the card without changing the section list. Always measure the
    // card that is mounted right now: a detached one reports a 0 rect, reads as
    // "above the top edge" and latched the bar on at the top of the page.
    const observed = () => caloriesRef.current ?? heroRef.current;
    const node = observed();
    if (!node || typeof IntersectionObserver === "undefined") {
      setPinned(false);
      return;
    }
    const scroller = node.closest<HTMLElement>(".scroll-viewport");
    const measure = (rootTop: number) => {
      const live = observed();
      setPinned(live ? live.getBoundingClientRect().top < rootTop : false);
    };
    const observer = new IntersectionObserver((changes) => {
      const change = changes[changes.length - 1];
      if (!change) return;
      measure(change.rootBounds?.top ?? scroller?.getBoundingClientRect().top ?? 0);
    }, {
      root: scroller,
      threshold: 0,
      rootMargin: "0px 0px -100% 0px",
    });
    observer.observe(node);
    let frame = 0;
    const reconcile = () => {
      frame = 0;
      measure(scroller?.getBoundingClientRect().top ?? 0);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(reconcile);
    };
    scroller?.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      scroller?.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
    // Re-attach when the layout adds, removes or moves the card it watches, and
    // when Today switches into or out of edit mode (that remounts the card).
  }, [sectionsKey, editing]);

  // The large title scrolls under the top edge and is replaced by the compact
  // title in the minimal header. "Scrolled" means its top has reached the
  // scroller's top edge: the root shrinks by the title's own height, so the
  // large title is never seen sliced.
  const titleLabel = relativeLabel(date);
  const buddyPrefs = useBuddyPrefs();
  const titleRef = useRef<HTMLParagraphElement | null>(null);
  const [titleScrolled, setTitleScrolled] = useState(false);
  useEffect(() => {
    const node = titleRef.current;
    const scroller = node?.closest<HTMLElement>(".scroll-viewport");
    const head = node?.closest<HTMLElement>(".mike-today-head");
    if (!node || !scroller || !head) return;
    // The large title is hidden once its top passes the scroller's top edge. This runs in the scroll event
    // itself (an IntersectionObserver plus a React render lagged a few frames behind a bounce back to the top,
    // so the greeting was missing, then fading in, after the header had returned). The attribute is set on
    // the DOM at once; the state only feeds the compact header title. The page's scroll offset reaches
    // script a frame behind what is on screen, and a fast fling covers about 150 pt in a frame, so the title
    // comes back that far early: it is already there when the header returns, and the hide is not delayed.
    const REVEAL_AHEAD = 150;
    let top = 0;
    let scrolled = false;
    const measure = () => {
      top = node.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    };
    const update = () => {
      const next = scroller.scrollTop > (scrolled ? top + REVEAL_AHEAD : top);
      if (next === scrolled) return;
      scrolled = next;
      if (next) head.setAttribute("data-title-scrolled", "true");
      else head.removeAttribute("data-title-scrolled");
      setTitleScrolled(next);
    };
    measure();
    update();
    const resized = () => { measure(); update(); };
    scroller.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", resized);
    return () => {
      scroller.removeEventListener("scroll", update);
      window.removeEventListener("resize", resized);
    };
  }, [titleLabel]);
  useEffect(() => {
    setCompactHeaderTitle({ text: titleLabel, scrolled: titleScrolled });
    return () => setCompactHeaderTitle(null);
  }, [titleLabel, titleScrolled]);

  const [healthOn, setHealthOn] = useState(() => isAppleHealthEnabled());
  const [manualWeights, setManualWeights] = useState<ManualWeightEntry[]>(() => loadManualWeightLog());
  const [healthWeights, setHealthWeights] = useState<HealthWeightSample[]>([]);
  const [sleepMinutes, setSleepMinutes] = useState<number | null>(null);
  const [weightSheetOpen, setWeightSheetOpen] = useState(false);
  /** The night (wake-up day, local "YYYY-MM-DD") the Sleep page shows; null = closed. */
  const [sleepNight, setSleepNight] = useState<string | null>(null);
  const openSleep = useCallback(() => setSleepNight(date), [date]);
  const closeSleep = useCallback(() => setSleepNight(null), []);
  // Existing connections predate the heart-rate permission: the first read of a
  // night waits for the one-time re-ask (a shared, flag-guarded promise), so the
  // sheet cannot race the reads or reopen on a quick close and reopen.
  const loadSleepNight = useMemo(() => {
    const load = createSleepNightLoader({
      connected: isAppleHealthEnabled,
      readStages: readAppleHealthSleepStages,
      readHeartRate: readAppleHealthSleepHeartRate,
    });
    return async (night: string) => {
      await ensureSleepHeartRateAccess();
      return load(night);
    };
  }, []);

  const refreshLocalBodyMetrics = useCallback(() => {
    setManualWeights(loadManualWeightLog());
  }, []);

  useEffect(() => {
    refreshLocalBodyMetrics();
    const onMetricsChange = () => refreshLocalBodyMetrics();
    window.addEventListener(BODY_METRICS_EVENT, onMetricsChange);
    return () => window.removeEventListener(BODY_METRICS_EVENT, onMetricsChange);
  }, [refreshLocalBodyMetrics]);

  useEffect(() => {
    if (!healthOn) {
      setHealthWeights([]);
      setSleepMinutes(null);
      return;
    }
    let active = true;
    void Promise.all([
      readAppleHealthWeightHistory(30),
      readAppleHealthSleep(date),
    ]).then(([weights, mins]) => {
      if (!active) return;
      setHealthWeights(weights);
      setSleepMinutes(mins);
    });
    return () => {
      active = false;
    };
  }, [healthOn, date]);

  const mergedWeights = useMemo(
    () => mergeWeightSeries(healthWeights, manualWeights),
    [healthWeights, manualWeights],
  );
  const weightTrend = useMemo(
    () => computeWeightTrend(mergedWeights, date),
    [mergedWeights, date],
  );

  const connectHealth = () => {
    haptic("light");
    requestAppleHealthAccess()
      .then(() => setAppleHealthEnabled(true))
      .catch(() => undefined)
      .finally(() => setHealthOn(isAppleHealthEnabled()));
  };

  const glucoseOverview = useGlucoseOverview(healthOn && glucoseOpen);

  /* Bone Mono "Details settle" reveal: on first mount and when the selected day
   * changes (not on every re-render), the Today sections get `.bm-reveal` with
   * a `--bm-i` stagger index. The classes are applied to the section elements
   * directly so no wrapper disturbs the stack's gap or the sections' refs. The
   * keyframes are skipped under Reduce Motion in tokens.css. */
  const stackRef = useRef<HTMLDivElement | null>(null);
  // Today wears the v7 surface tokens (src/styles/v7/today-surface.css) only while it is mounted.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-surface", "today-v7");
    return () => { if (root.getAttribute("data-surface") === "today-v7") root.removeAttribute("data-surface"); };
  }, []);
  useLayoutEffect(() => {
    const stack = stackRef.current;
    if (!stack) return;
    const targets = Array.from(stack.children).filter(
      (node): node is HTMLElement => node instanceof HTMLElement && node.matches(".mike-today-head, .mike-week, section"),
    );
    targets.forEach((node, index) => {
      node.classList.remove("bm-reveal");
      node.style.setProperty("--bm-i", String(index));
    });
    void stack.offsetWidth; // restart the animation when the day changes
    targets.forEach((node) => node.classList.add("bm-reveal"));
  }, [date]);

  const viewMeal = (meal: MealSlot) => {
    const heading = document.getElementById(`diary-meal-${meal}`);
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "start" });
  };

  return (
    <JustLoggedContext.Provider value={justLoggedId}>
    <LandedRowsContext.Provider value={landedIds}>
    <RestoredRowsContext.Provider value={restoring ? restoredIds : EMPTY_IDS}>
    <div className="mike-diary-stack mike-today v7" data-testid="today-screen" ref={stackRef}>
      {logMotionNode}
      <PinnedSummary visible={pinned && !editing} score={score} calories={calories} macros={macros} />
      <h1 className="sr-only mike-page-title" tabIndex={-1}>Today</h1>

      <header className="mike-today-head v7 v7-today-head" data-title-scrolled={titleScrolled ? "true" : undefined}>
        {/* v7: the chosen buddy's face sits top-left, inside the scroll content, as an empty soft perch when the buddy is off or away (the Mike pill mark until one is chosen). */}
        {buddyPrefs.buddy ? (
          <span className="mk-home-perch" data-mascot-home ref={setMascotHome} />
        ) : (
          <span className="v7-mike-mark-tile v7-today-mark" aria-hidden="true"><MikePillMark size={26} /></span>
        )}
        <div className="mike-today-heading">
          <p className="mike-today-date"><span className="v7-num">{formatDayLabel(date)}</span></p>
          <p ref={titleRef} className="mike-today-title" aria-hidden="true">{date === todayKey() ? greetingFor(new Date()) : titleLabel}</p>
        </div>
      </header>

      {editing ? <TodayEditBar layout={todayLayout} onDone={stopEditing} /> : null}

      {(() => {
      const renderers: TodaySectionRenderers = {
        week: () => <WeekStrip key="week" />,
        lead: () => (
          <TodayLead key="lead">
            <FoodLogResumeCard />
            <ResumeCard />
            <GetStartedCard />
            {paywall?.showTodayBanner ? <TodayPremiumBanner onClaim={() => paywall.openPaywall("banner")} /> : null}
          </TodayLead>
        ),
        hero: (withScore: boolean, withBody: boolean) => (
          <DiaryNutrientPreview
            key={withScore ? "hero" : "body"}
            score={score}
            deltaText={deltaText}
            calories={calories}
            macros={macros}
            hasEntries={hasEntries}
            heroRef={heroRef}
            caloriesRef={caloriesRef}
            displayScoreOverride={ring?.displayScoreOverride}
            segmentCoverageOverrides={ring?.segmentCoverageOverrides ?? null}
            segmentPulseTimestamps={ring?.segmentPulseTimestamps ?? null}
            stageRef={stageRef}
            onOpenNutrient={(nutrientId, map) => {
              // Pin the outgoing map before entering the detail under Trends in one commit.
              armNutrientHop(nutrientId, map);
              clearTabScroll("nutrients");
              dispatch({ type: "openNutrient", nutrientId, fromMap: true });
            }}
            showScore={withScore}
            showCalories={false}
            showBanner={false}
            pages={withBody ? [
              {
                id: "body",
                label: "Sleep and weight",
                node: (
                  <BodyTiles
                    appleHealthConnected={healthOn}
                    onConnect={connectHealth}
                    sleepMinutes={sleepMinutes}
                    latestWeightKg={weightTrend?.latestKg ?? null}
                    weightAvg7dKg={weightTrend?.avg7dKg ?? null}
                    onOpenWeightLog={() => setWeightSheetOpen(true)}
                    onOpenSleep={openSleep}
                    date={date}
                    weightSeries={mergedWeights}
                  />
                ),
              },
            ] : []}
          />
        ),
        calories: () => <TodayCaloriesCard key="calories" calories={calories} macros={macros} caloriesRef={caloriesRef} />,
        glucose: () => (
          <TodayGlucoseCard
            key="glucose"
            connected={healthOn}
            date={date}
            entries={entries}
            getFood={getFood}
            onOpen={() => setGlucoseOpen(true)}
          />
        ),
        meals: () => (
          <TodayLead key="meals">
            {savedMeal ? (
              <div className="diary-saved-actions">
                <button type="button" className="text-link diary-meal-jump" onClick={() => viewMeal(savedMeal)}>
                  View logged {labelMeal(savedMeal).toLowerCase()}
                  <Icon name="chevronDown" size={16} />
                </button>
                <SavedMealUndo />
              </div>
            ) : null}

            <section className="mike-today-section mike-today-meals" aria-labelledby="mike-today-meals-title">
              <div className="mike-today-row">
                <h2 id="mike-today-meals-title" className="mike-today-section-title">Meals</h2>
                <span className="mike-today-meta" data-testid="today-meals-total">
                  {totals.totals.energy.sum == null ? EM_DASH : formatNumber(totals.totals.energy.sum, "kcal")} kcal
                  {dayMicros > 0 ? <span className="mike-today-meta-accent">{` · +${dayMicros} micros`}</span> : null}
                </span>
              </div>
              <DiaryMealDrag key={date} date={date} enabled={!previewing && !editing} entries={entries}>
                {MEALS.map((m) => (
                  <MealGroup key={m.id} meal={m.id} label={m.label} date={date} entries={mealLists[m.id]} />
                ))}
              </DiaryMealDrag>
              {/* Blood Buddy suggestions that name no meal (shadow foods). */}
              <ShadowFoodsUnassigned date={date} entries={summaryEntries} />
            </section>
          </TodayLead>
        ),
        summary: () => <DayCompletion key="summary" entries={summaryEntries} energy={totals.totals.energy} />,
      };
      return editing ? (
        <TodayEditSections
          layout={todayLayout}
          onDone={stopEditing}
          render={(id) => {
            switch (id) {
              case "score": return renderers.hero(true, false);
              case "body": return renderers.hero(false, true);
              default: return renderers[id]();
            }
          }}
        />
      ) : renderTodaySections(sections, renderers);
      })()}

      {editing ? null : (
        <button type="button" className="mike-today-edit" data-testid="today-edit-layout" onClick={startEditing}>
          <Icon name="edit" size={16} />
          Edit Today
        </button>
      )}

      {/* Log weight and Sleep are shared PushedPages: they keep the page mounted
          for the pop, render on <body> (the Today pager uses CSS containment,
          which would otherwise pin a fixed layer to the page), and animate the
          shell's parallax and scrim underneath. */}
      <PushedPage open={weightSheetOpen} onClose={() => setWeightSheetOpen(false)}>
        {weightSheetOpen ? (
          <WeightLogScreen
            date={date}
            series={mergedWeights}
            onClose={() => setWeightSheetOpen(false)}
            onSaved={refreshLocalBodyMetrics}
          />
        ) : null}
      </PushedPage>

      <PushedPage open={sleepNight !== null} onClose={closeSleep}>
        {sleepNight ? (
          <SleepAnalysisPage
            date={sleepNight}
            onBack={closeSleep}
            onChangeNight={setSleepNight}
            onConnectHealth={connectHealth}
            loadNight={loadSleepNight}
            reloadKey={healthOn ? "connected" : "disconnected"}
          />
        ) : null}
      </PushedPage>

      <PushedPage open={glucoseOpen} onClose={() => setGlucoseOpen(false)}>
        {glucoseOpen ? (
          <GlucoseDetailPage
            overview={glucoseOverview}
            connected={healthOn}
            onConnect={connectHealth}
            diary={state.diary}
            getFood={getFood}
            initialDate={date}
            onClose={() => setGlucoseOpen(false)}
          />
        ) : null}
      </PushedPage>
    </div>
    </RestoredRowsContext.Provider>
    </LandedRowsContext.Provider>
    </JustLoggedContext.Provider>
  );
}

/** Morning, afternoon or evening. */
function greetingFor(now: Date): string {
  const hour = now.getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

/** "Monday, Nov 30" for the selected day. */
function formatDayLabel(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
}

/** How many micronutrients one logged entry reports above zero. Unreported
 *  amounts are not counted. */
function entryMicros(entry: DiaryEntry, getFood: ReturnType<typeof useFoodResolver>): number {
  const food = getFood(entry.foodId);
  if (!food) return 0;
  return countReportedMicros(scaleFood(food, entry.grams));
}

function countReportedMicros(values: Record<NutrientId, number | null>): number {
  return MICRONUTRIENT_PROGRESS_IDS.filter((id) => {
    const value = values[id];
    return value != null && value > 0;
  }).length;
}

export function EmptyState() {
  return (
    <p className="mike-today-empty-hint" data-testid="today-empty-hint">
      Tap + next to any meal to add food.
    </p>
  );
}

export function MealGroup({
  meal,
  label,
  date,
  entries,
}: {
  meal: MealSlot;
  label: string;
  date?: string;
  entries: DiaryEntry[];
}) {
  const { state, dispatch } = useAppState();
  const activeDate = date ?? state.selectedDate ?? todayKey();
  const getFood = useFoodResolver(state.customFoods);
  const isEmpty = entries.length === 0;
  const drag = useDiaryMealDrag();
  const preview = drag?.preview;
  const isOrigin = preview?.entry.meal === meal;
  const isTarget = preview?.target === meal;
  const isCandidate = Boolean(preview && !isOrigin);
  const arrivingHere = drag?.arriving?.meal === meal && entries.some((entry) => entry.id === drag.arriving?.id);
  const restoredRows = useContext(RestoredRowsContext);
  // An explicit restore is putting a row back in this meal right now.
  const restoringHere = restoredRows.length > 0 && entries.some((e) => restoredRows.includes(e.id));
  const [collapsed, setCollapsed] = useState(isEmpty);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [customMealOpen, setCustomMealOpen] = useState(false);
  const [editingQuick, setEditingQuick] = useState<{ entry: DiaryEntry; food: CustomFood } | null>(null);
  // Adjusted while rendering, not in an effect, so the group is open on the
  // very render that mounts the first row (an effect would paint one clipped
  // frame and then start a second, stacked animation).
  const [prevEmpty, setPrevEmpty] = useState(isEmpty);
  if (prevEmpty !== isEmpty) {
    setPrevEmpty(isEmpty);
    setCollapsed(isEmpty);
  }
  if (collapsed && arrivingHere) setCollapsed(false);
  const listCollapsed = collapsed && !isTarget;
  // An explicit restore also reveals a meal the person had folded away, once
  // per restore.
  const revealedRestore = useRef<readonly string[] | null>(null);
  useEffect(() => {
    if (restoringHere) revealedRestore.current = restoredRows;
  }, [restoringHere, restoredRows]);
  if (collapsed && restoringHere && revealedRestore.current !== restoredRows) setCollapsed(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  const incoming = isTarget ? preview?.entry : undefined;
  const subtotalText = useMemo(() => {
    const shown = incoming ? [...entries, incoming] : entries;
    const energy = shown.length ? computeTotals(shown, getFood).totals.energy.sum : null;
    return energy == null ? EM_DASH : `${formatNumber(energy, "kcal")} kcal`;
  }, [entries, getFood, incoming]);

  // Only the options menu reads yesterday, so nothing is computed while it is
  // closed (every diary change used to filter the diary once per meal).
  const yesterdayEntries = useMemo(() => {
    if (!menuOpen) return EMPTY_ENTRIES;
    const yesterday = addDays(activeDate, -1);
    return mealOf(state.diary.filter((e) => e.date === yesterday), meal);
  }, [menuOpen, state.diary, activeDate, meal]);

  const yesterdayKcalText = useMemo(() => {
    if (yesterdayEntries.length === 0) return null;
    const energy = computeTotals(yesterdayEntries, getFood).totals.energy.sum;
    return energy == null ? "—" : `${formatNumber(energy, "kcal")} kcal`;
  }, [yesterdayEntries, getFood]);

  const repeatYesterday = () => {
    if (yesterdayEntries.length === 0) return;
    haptic("light");
    const now = Date.now();
    const copied: DiaryEntry[] = yesterdayEntries.map((src, idx) => ({
      id: `entry-${now.toString(36)}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
      date: activeDate,
      foodId: src.foodId,
      grams: src.grams,
      name: src.name,
      qualifier: src.qualifier,
      meal,
      addedAt: now + idx,
    }));
    dispatch({
      type: "saveEntries",
      entries: copied,
      land: true,
    });
    setMenuOpen(false);
  };

  const listId = useId();

  return (
    <section
      aria-label={label}
      className={`mike-meal${isEmpty ? " mike-meal--empty" : ""}${collapsed ? " is-collapsed" : ""}`}
      data-meal={meal}
      data-diary-meal={meal}
      data-drop-zone={isTarget ? "target" : isCandidate ? "available" : undefined}
    >
      <div className="mike-meal-head">
        <button
          type="button"
          className="mike-meal-lead"
          aria-expanded={isEmpty ? undefined : !listCollapsed}
          aria-controls={isEmpty ? undefined : listId}
          onClick={() => {
            if (isEmpty) {
              haptic("light");
              dispatch({ type: "openSearch", meal });
            } else setCollapsed((v) => !v);
          }}
        >
          <span className="mike-meal-name">
            <span className="mike-meal-title" id={`diary-meal-${meal}`} tabIndex={-1}>{label}</span>
            <MealSubtotal
              value={subtotalText}
              meal={meal}
              duration={drag?.reduced ? 0 : preview ? 200 : drag?.arriving ? 300 : 0}
            />
          </span>
          <Icon
            name="chevronUp"
            size={20}
            className={`mike-chevron${listCollapsed && !isEmpty ? " is-collapsed" : ""}`}
          />
        </button>
        <button
          type="button"
          className="mike-meal-more mike-icon-button"
          data-testid={`meal-more-${meal}`}
          aria-label={`More options for ${label}`}
          aria-haspopup="menu"
          onClick={() => {
            haptic("light");
            setMenuOpen(true);
          }}
        >
          <Icon name="more" size={16} />
        </button>
        <button
          type="button"
          className="mike-meal-add mike-icon-button"
          aria-label={`Add food to ${label}`}
          onClick={() => {
            haptic("light");
            dispatch({ type: "openSearch", meal });
          }}
        >
          <Icon name="plus" size={16} />
        </button>
      </div>
      <div
        id={listId}
        className="mike-meal-collapse"
        data-collapsed={listCollapsed ? "true" : "false"}
        data-instant={restoringHere || preview || drag?.arriving ? "true" : undefined}
        aria-hidden={listCollapsed}
      >
        <div className="mike-meal-collapse-inner">
          {!isEmpty ? (
            <FoodList
              entries={entries}
              tabHidden={listCollapsed}
              gap={isTarget && preview ? { slot: preview.slot, height: preview.height } : undefined}
              onEdit={(entry) =>
                dispatch({
                  type: "openPortion",
                  target: { foodId: entry.foodId, meal: entry.meal, entryId: entry.id, presetGrams: entry.grams },
                })
              }
              onEditQuick={(entry, customFood) => {
                setEditingQuick({ entry, food: customFood });
                setCustomMealOpen(true);
              }}
            />
          ) : null}
          {/* Blood Buddy shadow foods: the food name only, never a portion. */}
          <ShadowFoodRows meal={meal} mealLabel={label} date={activeDate} entries={entries} />
        </div>
      </div>
      {isEmpty && isCandidate ? (
        <div
          className="diary-drop-empty"
          aria-hidden="true"
          style={isTarget && preview ? { height: preview.height } : undefined}
        >
          {isTarget ? null : "Drop here"}
        </div>
      ) : null}

      {menuOpen ? createPortal(
        <div
          className="mike-add-sheet-backdrop is-open"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMenuOpen(false);
          }}
        >
          <div
            className="mike-add-sheet mike-meal-menu-sheet is-entering"
            role="menu"
            aria-label={`${label} options`}
            data-testid={`meal-menu-sheet-${meal}`}
          >
            <div className="mike-add-sheet-grab-bar" aria-hidden="true" />
            <div className="mike-sheet-head">
              <h2 className="mike-sheet-title">{label}</h2>
              <button type="button" className="mike-close-btn" aria-label="Close" onClick={() => setMenuOpen(false)}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <div className="mike-meal-menu-list">
              {yesterdayEntries.length > 0 ? (
                <button
                  type="button"
                  role="menuitem"
                  className="mike-meal-menu-row"
                  data-testid={`meal-menu-repeat-${meal}`}
                  onClick={repeatYesterday}
                >
                  <span className="mike-meal-menu-icon" aria-hidden="true"><Icon name="history" size={16} /></span>
                  <span className="mike-meal-menu-copy">
                    <strong>Repeat yesterday’s {label.toLowerCase()}</strong>
                    <span>
                      {yesterdayEntries.length} item{yesterdayEntries.length === 1 ? "" : "s"} · {yesterdayKcalText}
                    </span>
                  </span>
                </button>
              ) : null}
              <button
                type="button"
                role="menuitem"
                className="mike-meal-menu-row"
                data-testid={`meal-menu-copy-${meal}`}
                onClick={() => {
                  setMenuOpen(false);
                  setCopyOpen(true);
                }}
              >
                <span className="mike-meal-menu-icon" aria-hidden="true"><Icon name="copy" size={16} /></span>
                <span className="mike-meal-menu-copy">
                  <strong>Copy from another day…</strong>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="mike-meal-menu-row"
                data-testid={`meal-menu-custom-${meal}`}
                onClick={() => {
                  setEditingQuick(null);
                  setMenuOpen(false);
                  setCustomMealOpen(true);
                }}
              >
                <span className="mike-meal-menu-icon" aria-hidden="true"><Icon name="plus" size={16} /></span>
                <span className="mike-meal-menu-copy">
                  <strong>Add custom meal…</strong>
                </span>
              </button>
              {entries.length > 0 ? (
                <button
                  type="button"
                  role="menuitem"
                  className="mike-meal-menu-row is-destructive"
                  data-testid={`meal-menu-clear-${meal}`}
                  onClick={() => {
                    haptic("light");
                    dispatch({ type: "clearMealEntries", date: activeDate, meal });
                    setMenuOpen(false);
                  }}
                >
                  <span className="mike-meal-menu-icon" aria-hidden="true"><Icon name="trash" size={16} /></span>
                  <span className="mike-meal-menu-copy">
                    <strong>Clear {label.toLowerCase()}</strong>
                  </span>
                </button>
              ) : null}
            </div>
          </div>
        </div>,
        document.body,
      ) : null}

      {createPortal(
        <CopyMealSheet
          open={copyOpen}
          targetDate={activeDate}
          targetMeal={meal}
          onClose={() => setCopyOpen(false)}
        />,
        document.body,
      )}

      {createPortal(
        <CustomMealSheet
          open={customMealOpen}
          meal={meal}
          date={activeDate}
          editingQuick={editingQuick}
          onClose={() => {
            setCustomMealOpen(false);
            setEditingQuick(null);
          }}
        />,
        document.body,
      )}
    </section>
  );
}

function MealSubtotal({ value, meal, duration }: { value: string; meal: MealSlot; duration: number }) {
  const current = useRef<HTMLSpanElement>(null);
  const outgoing = useRef<HTMLSpanElement>(null);
  const previous = useRef(value);
  useLayoutEffect(() => {
    const old = previous.current;
    previous.current = value;
    if (old === value || !duration || !current.current?.animate || !outgoing.current) return;
    const prior = outgoing.current;
    prior.textContent = old;
    const options = { duration, easing: "ease-out" };
    const exit = prior.animate([{ opacity: 1, transform: "translateY(0)" }, { opacity: 0, transform: "translateY(-70%)" }], options);
    const enter = current.current.animate([{ opacity: 0, transform: "translateY(70%)" }, { opacity: 1, transform: "translateY(0)" }], options);
    exit.onfinish = () => { prior.textContent = ""; };
    return () => { exit.cancel(); enter.cancel(); prior.textContent = ""; };
    // A duration change alone (e.g. when the drop settles) doesn't cut a roll short.
  }, [value]);
  return (
    <span className="mike-meal-subtotal">
      <span ref={current} data-testid={`meal-subtotal-${meal}`}>{value}</span>
      <span ref={outgoing} className="diary-subtotal-outgoing" aria-hidden="true" />
    </span>
  );
}

function FoodList({
  entries,
  tabHidden,
  gap,
  onEdit,
  onEditQuick,
}: {
  entries: DiaryEntry[];
  tabHidden?: boolean;
  gap?: { slot: number; height: number };
  onEdit: (entry: DiaryEntry) => void;
  onEditQuick?: (entry: DiaryEntry, food: CustomFood) => void;
}) {
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const rowPrefix = useId();
  const justLoggedId = useContext(JustLoggedContext);
  const landedRows = useContext(LandedRowsContext);
  const restoredRows = useContext(RestoredRowsContext);
  const drag = useDiaryMealDrag();
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  // The last row of a meal is leaving: the list's bottom padding collapses
  // with it instead of vanishing when the empty meal commits.
  const [removingRows, setRemovingRows] = useState<ReadonlySet<string>>(() => new Set());
  const clearing = entries.length === 1 && removingRows.has(entries[0].id);
  const rows = useMemo(() => entries.map((entry) => {
    const rawCustom = state.customFoods.find((food) => food.id === entry.foodId);
    const food = getFood(entry.foodId);
    const nutrients = food ? scaleFood(food, entry.grams) : null;
    return {
      entry, food, rawCustom,
      kcal: nutrients?.energy ?? null,
      micros: nutrients ? countReportedMicros(nutrients) : 0,
    };
  }), [entries, getFood, state.customFoods]);
  const targetGap = gap ? (
    <div className="diary-drop-gap" style={{ height: gap.height }} aria-hidden="true" />
  ) : null;
  return (
    <div className={`mike-meal-rows${clearing ? " is-clearing" : ""}`}>
      {rows.map(({ entry: e, food, rawCustom, kcal, micros }, i) => {
        const isQuick = Boolean(rawCustom?.quickMacro);
        const energyLabel = kcal == null ? "—" : `${formatNumber(kcal, "kcal")}`;
        const energyId = `${rowPrefix}-${e.id}-energy`;
        const actionsId = `${rowPrefix}-${e.id}-move`;
        const timeLabel = formatLogTime(e.addedAt);
        const agent = agentSourceOf(e);
        const lifted = drag?.preview?.entry.id === e.id;
        return (
          <Fragment key={e.id}>
          {gap?.slot === i ? targetGap : null}
          <div
            data-entry-id={e.id}
            data-just-logged={justLoggedId === e.id ? "true" : undefined}
            data-landed={landedRows.has(e.id) ? "true" : undefined}
            data-drag-origin={lifted ? (drag?.reduced ? "reduced" : drag?.preview?.target ? "closed" : "slot") : undefined}
            data-drag-landed={drag?.landedId === e.id ? "true" : undefined}
          >
            <SwipeableFoodRow
              entryId={e.id}
              entryName={e.name}
              isOpen={openRowId === e.id}
              onOpenChange={(nextOpen) => setOpenRowId(nextOpen ? e.id : openRowId === e.id ? null : openRowId)}
              onDelete={() => {
                setOpenRowId((cur) => (cur === e.id ? null : cur));
                dispatch({ type: "removeEntry", entryId: e.id });
              }}
              tabHidden={tabHidden}
              ruleAbove={i > 0}
              entering={restoredRows.includes(e.id)}
              onRemovingChange={(removing) => {
                setRemovingRows((current) => {
                  if (current.has(e.id) === removing) return current;
                  const next = new Set(current);
                  if (removing) next.add(e.id);
                  else next.delete(e.id);
                  return next;
                });
              }}
            >
              <div className="mike-food-row-wrap">
              <button
                type="button"
                className="mike-food-row"
                tabIndex={tabHidden ? -1 : undefined}
                aria-label={`${e.name}${timeLabel ? `, logged at ${timeLabel}` : ""}${agent ? `, via ${agent}` : ""}, ${portionText(e)}`}
                aria-describedby={energyId}
                ref={(node) => {
                  if (drag && !tabHidden) node?.setAttribute("aria-actions", diaryMoveActionIds(actionsId, e.meal));
                  else node?.removeAttribute("aria-actions");
                }}
                onClick={() => {
                  if (isQuick && rawCustom && onEditQuick) {
                    onEditQuick(e, rawCustom);
                  } else {
                    onEdit(e);
                  }
                }}
              >
                <FoodTile className="mike-food-thumb" id={e.foodId} name={e.name} size={40} radius={12} customMeal={isQuick} />
                <span className="mike-food-identity">
                  <span className="mike-food-name-line">
                    <span className="mike-food-name">{e.name}</span>
                    {timeLabel ? <span className="mike-food-time">{timeLabel}</span> : null}
                  </span>
                  {/* What was logged: the grams the person entered, then the calories for them. */}
                  <span className="mike-food-amount-line" data-testid={`diary-amount-${e.id}`}>
                    <span className="mike-food-grams">{isQuick ? "Custom meal" : portionText(e)}</span>
                    <span className="mike-sub-dot" aria-hidden="true">·</span>
                    <span className="ms-sr-only">, </span>
                    <span className="mike-food-kcal" id={energyId}>{energyLabel}{kcal != null ? " kcal" : ""}</span>
                  </span>
                  <span className="mike-food-portion-sub">
                    <span>{isQuick ? "Custom meal" : portionText(e)}</span>
                    {agent ? (
                      <>
                        <span className="mike-sub-dot" aria-hidden="true">·</span>
                        <span className="mike-food-agent-tag" data-testid={`diary-agent-tag-${e.id}`}>{`via ${agent}`}</span>
                      </>
                    ) : null}
                    <span className="mike-sub-dot" aria-hidden="true">·</span>
                    <CompactMacros per100g={food?.per100g} grams={e.grams} />
                  </span>
                </span>
                <span className="mike-food-measures">
                  {food ? <span className="ms-sr-only">{sourceLineFor(food)}</span> : null}
                  {micros > 0 ? <span className="mike-food-micros">+{micros} micros</span> : null}
                </span>
              </button>
              <FavouriteStar foodId={e.foodId} name={e.name} qualifier={e.qualifier} />
              </div>
            </SwipeableFoodRow>
            <DiaryMoveActions entry={e} id={actionsId} hidden={tabHidden} />
          </div>
          </Fragment>
        );
      })}
      {gap?.slot === entries.length ? targetGap : null}
    </div>
  );
}

/** The logged gram weight. */
function portionText(e: DiaryEntry): string {
  return `${Math.round(e.grams * 10) / 10} g`;
}

/** A plain fragment for a group of Today nodes that move as one section. */
function TodayLead({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

interface TodaySectionRenderers {
  week: () => React.ReactNode;
  /** Resume cards and the premium banner: they sit just above the first card. */
  lead: () => React.ReactNode;
  hero: (withScore: boolean, withBody: boolean) => React.ReactNode;
  calories: () => React.ReactNode;
  glucose: () => React.ReactNode;
  meals: () => React.ReactNode;
  summary: () => React.ReactNode;
}

/** Today's sections in the person's order. The score and Sleep & weight share
 *  one bento row when they are next to each other; apart, each fills its own
 *  row. The resume cards and banner sit above the first section after the
 *  week strip. */
export function renderTodaySections(ids: readonly TodaySectionId[], r: TodaySectionRenderers): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let leadDone = false;
  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i];
    if (id !== "week" && !leadDone) {
      out.push(r.lead());
      leadDone = true;
    }
    const next = ids[i + 1];
    if ((id === "score" && next === "body") || (id === "body" && next === "score")) {
      out.push(r.hero(true, true));
      i += 1;
      continue;
    }
    switch (id) {
      case "week": out.push(r.week()); break;
      case "score": out.push(r.hero(true, false)); break;
      case "body": out.push(r.hero(false, true)); break;
      case "calories": out.push(r.calories()); break;
      case "glucose": out.push(r.glucose()); break;
      case "meals": out.push(r.meals()); break;
      case "summary": out.push(r.summary()); break;
    }
  }
  if (!leadDone) out.push(r.lead());
  return out;
}
