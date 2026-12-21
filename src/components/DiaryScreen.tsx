import { Coach } from "./train/shared";
import { useTrainingOptional } from "./train/TrainingContext";
import { healthMetrics } from "./train/HealthWorkouts";
import { CoachPick } from "./train/Nutrition";
import { loggedAmountOf, formatRowAmount } from "../lib/loggedAmount";
import { createContext, Fragment, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNutrientNudgesOptional } from "../state/NutrientNudgeContext";
import { createPortal } from "react-dom";
import { useDiaryMeals } from "../state/useDiaryMeals";
import { isDefaultMealId, mealIconSpec, OTHER_MEAL_ID, type DayMealGroup, type MealId } from "../lib/diaryMeals";
import { labelMeal, useAppState, type PendingLogMotion } from "../state/AppStateContext";
import { computeTotals, scaleFood } from "../lib/nutrition";
import { useDisclosureState } from "../lib/disclosureState";
import { formatLogTime, formatNumber } from "../lib/format";
import { sourceLineFor } from "../data/catalogAccess";
import { FoodNameText, MacroColumnHead, MacroColumns } from "./MacroColumns";
import { foodNameParts } from "../lib/foodTitle";
import { CopyMealSheet } from "./CopyMealSheet";
import { SupplementsSection } from "./supplements/SupplementsSection";
import { isSupplementEntry } from "../lib/supplements/foods";
import { CustomMealSheet } from "./CustomMealSheet";
import { PushedPage } from "./ui/PushedPage";
import { useFoodResolver, mealOf } from "../lib/foods";
import { WeekStrip } from "./DateNav";
import type { CustomFood, DiaryEntry } from "../lib/storage";
import { DiaryNutrientPreview } from "./DiaryNutrientPreview";
import { usePremiumPaywallOptional } from "../state/PremiumPaywallContext";
import { TodayPremiumBanner } from "./premium/TodayPremiumBanner";
import {
  addWidget,
  loadWidgetLayout,
  removedMessage,
  removeWidget,
  reorderWidgets,
  resetWidgetLayout,
  saveWidgetLayout,
  useTodayWidgetLayout,
  visibleWidgets,
  widgetDef,
  widgetSize,
  type WidgetId,
  type WidgetSize,
} from "../lib/todayWidgets";
import { TodayWidgetGrid, trackWidget } from "./today/TodayWidgetGrid";
import { TodayEditBar } from "./today/TodayEditBar";
import { setTodayEditing } from "../lib/todayEditing";
import { AddWidgetSheet } from "./today/AddWidgetSheet";
import { CaloriesWidget, MacrosWidget, MicrosWidget, ScoreWidget, StreakWidget, WorkoutWidget } from "./today/TodayWidgets";
import { useUndoToastOptional } from "./motion/UndoToast";
import "../styles/today-widgets.css";
import { GlucoseDetailPage, TodayGlucoseCard, useGlucoseOverview } from "./GlucoseCharts";
import { GetStartedCard } from "./GetStartedCard";
import { agentSourceOf } from "../lib/agentSource";
import "../styles/v7/v7.css";
import "../styles/v7/today-v7.css";
import "../styles/v7/today-surface.css";
import { publishMascotDay } from "./mascot/mascotDay";
import { setMascotHome } from "./mascot/mascotHome";
import { computeEarnCovered } from "./mascot/earnCoverage";
import { nutrientsAboveLimit } from "../lib/upperLimits";
import { MikePillMark } from "./v7/MikePillMark";
import { useBuddyPrefs, useTodayProteinFocus } from "../state/buddyStore";
import "../styles/connected-agents.css";
import {
  averageScore,
  buildCaloriesLeft,
  buildMacroColumns,
  buildMicronutrientScore,
  scoreDeltaText,
  selectDiaryTargets,
  countMicrosAtTarget,
  hasPersonalMacroTargets,
} from "./diaryNutrientPreviewModel";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { clearTabScroll, setCompactHeaderTitle } from "./AppShell";
import { ResumeCard } from "./firstmeal/ResumeCard";
import { DayCompletion } from "./DayCompletion";
import { Icon } from "./ui/Icon";
import { FavouriteStar } from "./ui/FoodRowIcon";
import { FoodTile } from "./v7/FoodTile";
import { ShadowFoodRows, ShadowFoodsUnassigned } from "./ShadowFoods";
import { ROW_MOTION_MS, SwipeableFoodRow } from "./SwipeableFoodRow";
import { DiaryMealDrag, DiaryMoveActions, diaryMoveActionIds, displayMealName, useDiaryMealDrag } from "./DiaryMealDrag";
import { useReducedMotion } from "./motion/useReducedMotion";
import { EM_DASH } from "./macroTotalsModel";
import { SavedMealUndo } from "./StickyActions";
import { useLogRingMotion } from "./useLogRingMotion";
import { RoutePreviewContext } from "./motion/RouteBlend";
import { armNutrientHop } from "./motion/nutrientMapHop";
import { ROW_HIGHLIGHT_MS } from "../lib/logRingMotion";
import { addDays, relativeLabel, todayKey } from "../lib/dates";
import { haptic } from "../lib/haptics";
import {
  appleHealthConnectErrorMessage,
  connectAppleHealth,
  isAppleHealthEnabled,
} from "../lib/appleHealth";
import "../styles/today-meals.css";
import "../styles/today-v91.css";
import { useExitGhost } from "./motion/exitGhost";
import { formatDate, lowerInSentence, useT } from "../i18n";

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
function useStableMealLists(entries: DiaryEntry[], groups: DayMealGroup[]): Record<string, DiaryEntry[]> {
  const ref = useRef<Record<string, DiaryEntry[]>>({});
  const next: Record<string, DiaryEntry[]> = {};
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  for (const group of groups) {
    const list = group.entryIds
      .map((id) => byId.get(id))
      .filter((entry): entry is DiaryEntry => entry != null)
      .sort((a, b) => a.addedAt - b.addedAt);
    const prior = ref.current[group.id];
    next[group.id] = prior && sameItems(prior, list) ? prior : list;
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
/** How long a press on Today must hold, still, to start editing widgets. */
const LONG_PRESS_MS = 480;

/** Only play the initial Bone Mono blur-reveal on first Today entry or when the user changes date,
 *  never when swiping back from another tab (eliminates a 420-670ms post-swipe fade-in delay). */
let todayHasRevealedOnce = false;

export function DiaryScreen() {
  const t = useT();
  const training = useTrainingOptional();
  const preview = useContext(RoutePreviewContext);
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
  // Supplements (Log Supplement) are stored under Snacks but shown in a group of their own, after the meals.
  const mealEntries = useMemo(() => {
    const meals = entries.filter((entry) => !isSupplementEntry(entry));
    return meals.length === entries.length ? entries : meals;
  }, [entries]);
  const supplementEntries = useMemo(() => entries.filter(isSupplementEntry), [entries]);
  const diaryMeals = useDiaryMeals();
  const mealGroups = useMemo(() => diaryMeals.groupsFor(mealEntries), [diaryMeals, mealEntries]);
  const mealLists = useStableMealLists(mealEntries, mealGroups);
  const summaryEntries = useMemo(() => summaryDiary.filter((entry) => entry.date === date), [summaryDiary, date]);
  const totals = useMemo(() => computeTotals(summaryEntries, getFood), [summaryEntries, getFood]);
  const hasEntries = summaryEntries.length > 0;
  const targets = selectDiaryTargets(profile, profileTargets);
  const trackOnly = profile.goal === "track-only";
  const score = useMemo(
    () => buildMicronutrientScore(totals.totals, profile, hasEntries),
    [totals, profile, hasEntries, t],
  );
  const calories = buildCaloriesLeft(totals.totals, targets.energy, hasEntries, trackOnly);
  const macros = buildMacroColumns(totals.totals, targets, hasEntries, trackOnly, hasPersonalMacroTargets(profile, profileTargets));
  // The buddy's reward gates read the same score the ring shows. Nothing here is stored or sent.
  useEffect(() => {
    if (preview) return;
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
  }, [preview, date, summaryEntries, totals, hasEntries, score, getFood, profile, trackOnly, targets.energy]);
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
  const receipt = state.firstMeal?.receipt;
  const savedMeal = receipt && !receipt.undone && receipt.date === date
    ? entries.find((entry) => receipt.entryIds.includes(entry.id))?.meal
    : null;

  const heroRef = useRef<HTMLElement | null>(null);
  /* Today is a grid of widgets the person chooses (src/lib/todayWidgets.ts). */
  const widgetLayout = useTodayWidgetLayout();
  /** Edit mode: "−" on every widget, drag to move, and the Add widget / Done bar in place of the dock. */
  const [editing, setEditing] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [arriving, setArriving] = useState<WidgetId | null>(null);
  const undoToast = useUndoToastOptional();
  const startEditing = useCallback(() => {
    haptic("medium");
    setEditing(true);
    setTodayEditing(true);
    trackWidget("all", "edit_open");
  }, []);
  const stopEditing = useCallback(() => {
    haptic("light");
    // Done goes inert as the bar leaves: keep keyboard and VoiceOver focus on Today's Edit button.
    const fromBar = Boolean((document.activeElement as HTMLElement | null)?.closest?.(".tw-edit-bar, .tw-grid"));
    setEditing(false);
    setTodayEditing(false);
    setAddOpen(false);
    if (fromBar) requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid="today-edit-toggle"]')?.focus({ preventScroll: true }));
  }, []);
  // Leaving Today mid-edit must release the signal so the workout bar returns on other tabs.
  useEffect(() => () => setTodayEditing(false), []);
  const removeFromToday = useCallback((id: WidgetId, index: number) => {
    const before = loadWidgetLayout();
    const size = widgetSize(before, id);
    const message = removedMessage(before, id);
    saveWidgetLayout(removeWidget(before, id));
    trackWidget(id, "remove");
    undoToast?.showUndoToast({
      message,
      variant: "compact",
      onUndo: () => {
        haptic("light");
        saveWidgetLayout(addWidget(loadWidgetLayout(), id, { size, at: index }));
        setArriving(id);
        trackWidget(id, "undo");
      },
    });
  }, [undoToast]);
  const reorderToday = useCallback((order: WidgetId[], moved: WidgetId) => {
    saveWidgetLayout(reorderWidgets(loadWidgetLayout(), order));
    trackWidget(moved, "move");
  }, []);
  const addToToday = useCallback((id: WidgetId, size: WidgetSize) => {
    saveWidgetLayout(addWidget(loadWidgetLayout(), id, { size }));
    setArriving(id);
    trackWidget(id, "add");
  }, []);

  /* Long-press anywhere on Today starts editing (rows that have their own hold, and text, are left alone). */
  const longPress = useRef<{ timer: number; x: number; y: number; id: number } | null>(null);
  /** When the long-press that opened edit mode fired: only the click that ends that press is swallowed. */
  const suppressClickUntil = useRef(0);
  const cancelLongPress = () => {
    if (longPress.current) window.clearTimeout(longPress.current.timer);
    longPress.current = null;
  };
  const onTodayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // A new press is never the old one's release.
    suppressClickUntil.current = 0;
    if (editing || preview || (e.pointerType === "mouse" && e.button !== 0)) return;
    const target = e.target as HTMLElement;
    if (target.closest("[data-entry-id], input, textarea, select, [contenteditable], .mike-motion-sheet-root, [data-long-press='off']")) return;
    cancelLongPress();
    const id = e.pointerId;
    longPress.current = {
      id, x: e.clientX, y: e.clientY,
      timer: window.setTimeout(() => {
        longPress.current = null;
        // Held until this finger lifts; the release then has a short window to fire its click.
        suppressClickUntil.current = Number.POSITIVE_INFINITY;
        startEditing();
      }, LONG_PRESS_MS),
    };
  };
  const endTodayPress = () => {
    cancelLongPress();
    if (suppressClickUntil.current === Number.POSITIVE_INFINITY) suppressClickUntil.current = Date.now() + 400;
  };
  const onTodayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const lp = longPress.current;
    if (lp && e.pointerId === lp.id && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 8) cancelLongPress();
  };
  // The tap that ends a long-press opens nothing.
  const onTodayClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    // A keyboard activation (detail 0) or a later tap is never the press's own release.
    if (e.detail === 0 || Date.now() > suppressClickUntil.current) return;
    suppressClickUntil.current = 0;
    e.preventDefault();
    e.stopPropagation();
  };
  useEffect(() => {
    const scroller = stackRef.current?.closest(".scroll-viewport");
    const cancel = () => cancelLongPress();
    scroller?.addEventListener("scroll", cancel, { passive: true });
    return () => scroller?.removeEventListener("scroll", cancel);
  }, []);
  const [glucoseOpen, setGlucoseOpen] = useState(false);
  const paywall = usePremiumPaywallOptional();

  // The large title scrolls under the top edge and is replaced by the compact
  // title in the minimal header. "Scrolled" means its top has reached the
  // scroller's top edge: the root shrinks by the title's own height, so the
  // large title is never seen sliced.
  const titleLabel = relativeLabel(date);
  const buddyPrefs = useBuddyPrefs();
  const proteinFocus = useTodayProteinFocus();
  const titleRef = useRef<HTMLParagraphElement | null>(null);
  const [titleScrolled, setTitleScrolled] = useState(false);
  useEffect(() => {
    const node = titleRef.current;
    const scroller = node?.closest<HTMLElement>(".scroll-viewport");
    const head = node?.closest<HTMLElement>(".mike-today-head");
    if (!node || !scroller || !head) return;
    // Collapse the large "Today" title once it scrolls past the top edge, with
    // small monotonic hysteresis (8 px) so momentum scrolling never oscillates.
    const HYSTERESIS = 8;
    let hideAt = 0;
    let scrolled = false;
    const measure = () => {
      const rect = node.getBoundingClientRect();
      const sRect = scroller.getBoundingClientRect();
      const titleTop = rect.top - sRect.top + scroller.scrollTop;
      hideAt = Math.max(12, titleTop + rect.height * 0.65);
    };
    const update = () => {
      const y = scroller.scrollTop;
      const next = scrolled ? y > Math.max(0, hideAt - HYSTERESIS) : y >= hideAt;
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
    if (preview) return;
    setCompactHeaderTitle({ text: titleLabel, scrolled: titleScrolled });
    return () => setCompactHeaderTitle(null);
  }, [preview, titleLabel, titleScrolled]);

  const [healthOn, setHealthOn] = useState(() => isAppleHealthEnabled());
  const connectHealth = () => {
    haptic("light");
    void connectAppleHealth().then((outcome) => {
      const message = appleHealthConnectErrorMessage(outcome);
      // "info", not "error": an error toast offers Try again, which retries the diary save.
      if (message) dispatch({ type: "toast", toast: { kind: "info", message } });
      setHealthOn(isAppleHealthEnabled());
    });
  };

  const glucoseOverview = useGlucoseOverview(healthOn && glucoseOpen);

  /* Bone Mono "Details settle" reveal: on first mount and when the selected day
   * changes (not on every re-render), the Today sections get `.bm-reveal` with
   * a `--bm-i` stagger index. The classes are applied to the section elements
   * directly so no wrapper disturbs the stack's gap or the sections' refs. The
   * keyframes are skipped under Reduce Motion in tokens.css. */
  const stackRef = useRef<HTMLDivElement | null>(null);
  const revealedDateRef = useRef<string | null>(null);
  // Keep data-surface="today-v7" on <html> (also set statically in index.html) without
  // stripping it on unmount, so outgoing RouteBlend clones and TabPeek previews of Today
  // never flash back to legacy Bone Mono styling during transitions.
  useLayoutEffect(() => {
    document.documentElement.setAttribute("data-surface", "today-v7");
  }, []);
  useLayoutEffect(() => {
    if (preview) return;
    const stack = stackRef.current;
    if (!stack) return;
    const isDaySwitch = revealedDateRef.current !== null && revealedDateRef.current !== date;
    revealedDateRef.current = date;
    if (!isDaySwitch && todayHasRevealedOnce) return;
    todayHasRevealedOnce = true;
    const targets = Array.from(stack.children).filter(
      (node): node is HTMLElement => node instanceof HTMLElement && node.matches(".mike-today-head, .mike-week, section"),
    );
    targets.forEach((node, index) => {
      node.classList.remove("bm-reveal");
      node.style.setProperty("--bm-i", String(index));
    });
    void stack.offsetWidth; // restart the animation when the day changes
    targets.forEach((node) => node.classList.add("bm-reveal"));
  }, [preview, date]);

  const viewMeal = (meal: MealId) => {
    // A meal this device does not know sits in the "Other meal" group.
    const shown = mealGroups.some((group) => group.id === meal) ? meal : OTHER_MEAL_ID;
    const heading = document.getElementById(`diary-meal-${shown}`);
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "start" });
  };

  return (
    <JustLoggedContext.Provider value={justLoggedId}>
    <LandedRowsContext.Provider value={landedIds}>
    <RestoredRowsContext.Provider value={restoring ? restoredIds : EMPTY_IDS}>
    <div
      className="mike-diary-stack mike-today v7"
      data-testid="today-screen"
      data-editing={editing ? "true" : undefined}
      ref={stackRef}
      onPointerDown={onTodayPointerDown}
      onPointerMove={onTodayPointerMove}
      onPointerUp={endTodayPress}
      onPointerCancel={endTodayPress}
      onClickCapture={onTodayClickCapture}
      onContextMenu={(e) => {
        // iOS: no callout or text selection menu on a long-press over Today.
        if ((e.target as HTMLElement).closest("input, textarea")) return;
        e.preventDefault();
      }}
    >
      {logMotionNode}
      <h1 className="sr-only mike-page-title" tabIndex={-1}>{t("Today")}</h1>

      <header className="mike-today-head v7 v7-today-head" data-title-scrolled={titleScrolled ? "true" : undefined}>
        {/* v7: the chosen buddy's face sits top-left, inside the scroll content, as an empty soft perch when the buddy is off or away (the Mike pill mark until one is chosen). */}
        {buddyPrefs.buddy ? (
          <span className="mk-home-perch" data-mascot-home ref={setMascotHome} />
        ) : (
          <span className="v7-mike-mark-tile v7-today-mark" aria-hidden="true"><MikePillMark size={26} /></span>
        )}
        <div className="mike-today-heading">
          <p className="mike-today-date"><span className="v7-num">{formatDayLabel(date)}</span></p>
          <p ref={titleRef} className="mike-today-title" aria-hidden="true">{titleLabel}</p>
        </div>
        {training && (
          <button type="button" className="tw-head-coach" aria-label={t("Coach")} disabled={editing}
            onClick={() => training.show("chat", "diary")}>
            <Coach size={40} />
          </button>
        )}
        {/* While editing, the bottom Add widget / Done bar is the only Done. This Edit button fades out
            and goes inert (it keeps its space and stays the focus target for when editing ends). */}
        <button
          type="button"
          className="tw-head-edit"
          data-testid="today-edit-toggle"
          data-editing={editing ? "true" : undefined}
          {...(editing ? { inert: "", "aria-hidden": true } : {})}
          onClick={startEditing}
        >
          {t("Edit")}
        </button>
      </header>

      <TodayEditBar open={editing} concealed={addOpen} onAdd={() => setAddOpen(true)} onDone={stopEditing} />

      {(() => {
      const openTrends = () => {
        clearTabScroll("nutrients");
        dispatch({ type: "navigate", view: "nutrients", immediate: true });
      };
      const openMicros = () => {
        clearTabScroll("nutrients");
        dispatch({ type: "openTrendsMicros" });
      };
      const renderWidget = (id: WidgetId, size: WidgetSize): React.ReactNode => {
        switch (id) {
          case "week": return <WeekStrip />;
          case "summary": return (
            <>
              <DiaryNutrientPreview
                score={score}
                deltaText={deltaText}
                calories={calories}
                macros={macros}
                hasEntries={hasEntries}
                heroRef={heroRef}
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
                onOpenMicros={openMicros}
                proteinFocus={proteinFocus}
                showCalories
                showBanner={false}
              />
            </>
          );
          case "meals": return (
            <>
              {savedMeal ? (
                <div className="diary-saved-actions">
                  <button type="button" className="text-link diary-meal-jump" onClick={() => viewMeal(savedMeal)}>
                    {t("View logged {meal}", { meal: lowerInSentence(displayMealName(labelMeal(savedMeal))) })}
                    <Icon name="chevronDown" size={16} />
                  </button>
                  <SavedMealUndo />
                </div>
              ) : null}

              <section className="mike-today-section mike-today-meals" aria-labelledby="mike-today-meals-title">
                <div className="mike-today-row">
                  <h2 id="mike-today-meals-title" className="mike-today-section-title">{t("Meals")}</h2>
                  <span className="mike-today-meta" data-testid="today-meals-total">
                    {totals.totals.energy.sum == null ? EM_DASH : formatNumber(totals.totals.energy.sum, "kcal")} kcal
                  </span>
                </div>
                <DiaryMealDrag key={date} date={date} enabled={!previewing && !editing} entries={mealEntries}>
                  {mealGroups.map((group) => (
                    <MealGroup
                      key={group.id}
                      meal={group.id}
                      label={group.name}
                      date={date}
                      entries={mealLists[group.id] ?? EMPTY_ENTRIES}
                      tag={group.tag}
                      isLogTarget={group.isLogTarget}
                    />
                  ))}
                </DiaryMealDrag>
                {/* Blood Buddy suggestions that name no meal (shadow foods). */}
                <ShadowFoodsUnassigned date={date} entries={summaryEntries} />
                <SupplementsSection entries={supplementEntries} landed={landedIds} tabHidden={editing} />
              </section>
            </>
          );
          case "glucose": return (
            <TodayGlucoseCard
              connected={healthOn}
              date={date}
              entries={mealEntries}
              getFood={getFood}
              onOpen={() => setGlucoseOpen(true)}
            />
          );
          case "daySummary": return <DayCompletion entries={summaryEntries} energy={totals.totals.energy} />;
          case "calories": return <CaloriesWidget size={size} calories={calories} onOpen={openTrends} />;
          case "macros": return <MacrosWidget size={size} macros={macros} onOpen={openTrends} />;
          case "micros": return <MicrosWidget size={size} score={score} hasEntries={hasEntries} onOpen={openMicros} />;
          case "score": return <ScoreWidget size={size} score={score} hasEntries={hasEntries} onOpen={openMicros} />;
          case "streak": return <StreakWidget size={size} entries={state.diary} />;
          case "workout": return (
            <WorkoutWidget size={size} today={todayKey()} onOpen={() => dispatch({ type: "navigate", view: "recommendations", immediate: true })} />
          );
        }
      };
      const shown = visibleWidgets(widgetLayout);
      const lead = (
        <TodayLead key="lead">
          <ResumeCard />
          {shown.includes("workout") && training?.health && [...training.health.byId.values()]
            .filter(row => row.session.date === date).map(row =>
              <div key={row.session.id} className="tr tr-health-today">
                <strong>{row.session.name || "Workout"} · {row.source}</strong>
                <small>{healthMetrics(row)}</small>
              </div>)}
          <GetStartedCard />
          {paywall?.showTodayBanner ? <TodayPremiumBanner onClaim={() => paywall.openPaywall("banner")} /> : null}
        </TodayLead>
      );
      return (
        <>
          {/* Resume cards and the premium banner sit above the widgets (under the week strip when it leads). */}
          {!editing && shown[0] !== "week" ? lead : null}
          <TodayWidgetGrid
            layout={widgetLayout}
            editing={editing}
            arriving={arriving}
            render={renderWidget}
            leadAfterFirst={shown[0] === "week" && !editing ? lead : null}
            onRemove={removeFromToday}
            onReorder={reorderToday}
          />
          <AddWidgetSheet
            open={addOpen}
            layout={widgetLayout}
            onClose={() => setAddOpen(false)}
            onAdd={addToToday}
            onReset={() => {
              resetWidgetLayout();
              trackWidget("all", "reset");
            }}
            preview={(id, size) => (widgetDef(id).sizes.includes("small") ? renderWidget(id, size) : <WidgetPreview id={id} />)}
          />
        </>
      );
      })()}

      {editing ? null : (
        <button type="button" className="mike-today-edit" data-testid="today-edit-layout" onClick={startEditing}>
          <Icon name="edit" size={16} />
          {t("Edit Today")}
        </button>
      )}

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

/** "Monday, Nov 30" for the selected day. */
function formatDayLabel(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  return formatDate(new Date(year, month - 1, day), {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
}

export function EmptyState() {
  const t = useT();
  return (
    <p className="mike-today-empty-hint" data-testid="today-empty-hint">
      {t("Tap + next to any meal to add food.")}
    </p>
  );
}

export function MealGroup({
  meal,
  label,
  date,
  entries,
  tag = null,
  isLogTarget = true,
}: {
  meal: MealId;
  label: string;
  date?: string;
  entries: DiaryEntry[];
  /** "Hidden" / "Removed" for an archived meal that still has food today; null otherwise. */
  tag?: string | null;
  /** Only a visible meal takes new food (+, repeat yesterday, copy, custom meal). An archived meal or the "Other meal"
   *  group is expandable and editable but has no add button. */
  isLogTarget?: boolean;
}) {
  const t = useT();
  // The group name is the person's own meal name or a default one; default names show translated, typed names stay as written.
  const displayLabel = displayMealName(label);
  const { state, dispatch } = useAppState();
  const activeDate = date ?? state.selectedDate ?? todayKey();
  const getFood = useFoodResolver(state.customFoods);
  const isEmpty = entries.length === 0;
  const spec = mealIconSpec(meal);
  const isOther = meal === OTHER_MEAL_ID;
  const drag = useDiaryMealDrag();
  const preview = drag?.preview;
  const isOrigin = preview?.entry.meal === meal;
  const isTarget = preview?.target === meal;
  const isCandidate = Boolean(preview && !isOrigin && isLogTarget);
  const arrival = drag?.arriving;
  const arrivingHere = arrival?.meal === meal && entries.some((entry) => entry.id === arrival.id) ? arrival : null;
  const restoredRows = useContext(RestoredRowsContext);
  const restoringHere = restoredRows.some((id) => entries.some((entry) => entry.id === id)) ? restoredRows : null;
  const [folded, setFolded] = useDisclosureState<boolean>(`diary-meal:${meal}`, false);
  const [menuOpen, setMenuOpen] = useState(false);

  // React removes this overlay in one commit; a copy plays the exit (motion/exitGhost.ts).
  const menuExitRef = useExitGhost<HTMLDivElement>("sheet", { panel: ".mike-add-sheet" });
  const [copyOpen, setCopyOpen] = useState(false);
  const [customMealOpen, setCustomMealOpen] = useState(false);
  const [editingQuick, setEditingQuick] = useState<{ entry: DiaryEntry; food: CustomFood } | null>(null);

  // Reveal an explicitly moved or restored row on this date without changing the saved fold.
  const [reveal, setReveal] = useState<{
    date: string | null;
    arrival: typeof arrivingHere;
    restored: typeof restoringHere;
  }>({ date: null, arrival: null, restored: null });
  if ((arrivingHere && reveal.arrival !== arrivingHere) || (restoringHere && reveal.restored !== restoringHere)) {
    setReveal({ date: activeDate, arrival: arrivingHere, restored: restoringHere });
  }
  const collapsed = isEmpty || (folded && reveal.date !== activeDate);
  const listCollapsed = collapsed && !isTarget;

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
    // Supplements logged under Snacks have their own group here; repeating Snacks leaves them out.
    return mealOf(state.diary.filter((e) => e.date === yesterday && !isSupplementEntry(e)), meal);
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
      ...loggedAmountOf(src),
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
  /** "+2 micros" under the meal name: how many nutrients this meal alone brings to their daily target (one shared count;
   *  nothing is shown when it is none). */
  const { profile: mealProfile } = useNutritionProfile();
  const mealMicros = useMemo(
    () => (entries.length === 0 ? 0 : countMicrosAtTarget(computeTotals(entries, getFood).totals, mealProfile)),
    [entries, getFood, mealProfile],
  );

  return (
    <section
      aria-label={displayLabel}
      className={`mike-meal${isEmpty ? " mike-meal--empty" : ""}${collapsed ? " is-collapsed" : ""}`}
      data-meal={meal}
      data-diary-meal={meal}
      data-log-target={isLogTarget ? undefined : "false"}
      data-meal-status={tag ? tag.toLowerCase() : isOther ? "other" : undefined}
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
              if (!isLogTarget) return;
              haptic("light");
              dispatch({ type: "openSearch", meal });
            } else {
              setFolded(!listCollapsed);
              setReveal({ ...reveal, date: null });
            }
          }}
        >
          <span className="meal-icon mike-meal-tile" data-slot={spec.slot} aria-hidden="true">
            <Icon name={spec.icon} size={16} />
          </span>
          <span className="mike-meal-name">
            <span className="mike-meal-title-wrap">
              <span className="mike-meal-title" id={`diary-meal-${meal}`} tabIndex={-1}>{displayLabel}</span>
              {tag ? <span className="mike-meal-tag" data-testid={`meal-tag-${meal}`}>{t(tag)}</span> : null}
            </span>
            <span className="mike-meal-sub" data-testid={`meal-sub-${meal}`}>
              {isEmpty ? t("Not logged yet") : mealMicros > 0 ? t("+{count} micros", { count: mealMicros }) : ""}
            </span>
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
        {!isOther ? <button
          type="button"
          className="mike-meal-more mike-icon-button"
          data-testid={`meal-more-${meal}`}
          aria-label={t("More options for {label}", { label: displayLabel })}
          aria-haspopup="menu"
          onClick={() => {
            haptic("light");
            setMenuOpen(true);
          }}
        >
          <Icon name="more" size={16} />
        </button> : null}
        {isLogTarget ? (
          <button
            type="button"
            className="mike-meal-add mike-icon-button"
            aria-label={t("Add food to {label}", { label: displayLabel })}
            onClick={() => {
              haptic("light");
              dispatch({ type: "openSearch", meal });
            }}
          >
            <Icon name="plus" size={16} />
          </button>
        ) : null}
      </div>
      {isDefaultMealId(meal) && (!folded || isEmpty) && <CoachPick meal={meal} date={activeDate}/>}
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
          {/* Blood Buddy shadow foods: the food name only, never a portion. They name one of the four default meals,
              so a meal the person added themselves has none. */}
          {isDefaultMealId(meal) ? <ShadowFoodRows meal={meal} mealLabel={displayLabel} date={activeDate} entries={entries} /> : null}
        </div>
      </div>
      {isEmpty && isCandidate ? (
        <div
          className="diary-drop-empty"
          aria-hidden="true"
          style={isTarget && preview ? { height: preview.height } : undefined}
        >
          {isTarget ? null : t("Drop here")}
        </div>
      ) : null}

      {menuOpen ? createPortal(
        <div
          ref={menuExitRef}
          className="mike-add-sheet-backdrop is-open"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMenuOpen(false);
          }}
        >
          <div
            className="mike-add-sheet mike-meal-menu-sheet is-entering"
            role="menu"
            aria-label={t("{label} options", { label: displayLabel })}
            data-testid={`meal-menu-sheet-${meal}`}
          >
            <div className="mike-add-sheet-grab-bar" aria-hidden="true" />
            <div className="mike-sheet-head">
              <h2 className="mike-sheet-title">{displayLabel}</h2>
              <button type="button" className="mike-close-btn" aria-label={t("Close")} onClick={() => setMenuOpen(false)}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <div className="mike-meal-menu-list">
              {isLogTarget && yesterdayEntries.length > 0 ? (
                <button
                  type="button"
                  role="menuitem"
                  className="mike-meal-menu-row"
                  data-testid={`meal-menu-repeat-${meal}`}
                  onClick={repeatYesterday}
                >
                  <span className="mike-meal-menu-icon" aria-hidden="true"><Icon name="history" size={16} /></span>
                  <span className="mike-meal-menu-copy">
                    <strong>{t("Repeat yesterday’s {meal}", { meal: lowerInSentence(displayLabel) })}</strong>
                    <span>
                      {t("{count, plural, one {# item} other {# items}} · {kcal}", { count: yesterdayEntries.length, kcal: yesterdayKcalText ?? "" })}
                    </span>
                  </span>
                </button>
              ) : null}
              {isLogTarget ? <button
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
                  <strong>{t("Copy from another day…")}</strong>
                </span>
              </button> : null}
              {isLogTarget ? <button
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
                  <strong>{t("Add custom meal…")}</strong>
                </span>
              </button> : null}
              {entries.length > 0 ? (
                <button
                  type="button"
                  role="menuitem"
                  className="mike-meal-menu-row is-destructive"
                  data-testid={`meal-menu-clear-${meal}`}
                  onClick={() => {
                    haptic("light");
                    dispatch({ type: "clearMealEntries", date: activeDate, meal, keepSupplements: true });
                    setMenuOpen(false);
                  }}
                >
                  <span className="mike-meal-menu-icon" aria-hidden="true"><Icon name="trash" size={16} /></span>
                  <span className="mike-meal-menu-copy">
                    <strong>{t("Clear {meal}", { meal: lowerInSentence(displayLabel) })}</strong>
                  </span>
                </button>
              ) : null}
            </div>
          </div>
        </div>,
        document.body,
      ) : null}

      {isLogTarget ? createPortal(
        <CopyMealSheet
          open={copyOpen}
          targetDate={activeDate}
          targetMeal={meal}
          excludeSupplements
          onClose={() => setCopyOpen(false)}
        />,
        document.body,
      ) : null}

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

function MealSubtotal({ value, meal, duration }: { value: string; meal: MealId; duration: number }) {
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
  const t = useT();
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const rowPrefix = useId();
  const justLoggedId = useContext(JustLoggedContext);
  const landedRows = useContext(LandedRowsContext);
  const restoredRows = useContext(RestoredRowsContext);
  const drag = useDiaryMealDrag();
  const visibleMealIds = useDiaryMeals().visible.map((meal) => meal.id);
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  // The last row of a meal is leaving: the list's bottom padding collapses
  // with it instead of vanishing when the empty meal commits.
  const [removingRows, setRemovingRows] = useState<ReadonlySet<string>>(() => new Set());
  const clearing = entries.length === 1 && removingRows.has(entries[0].id);
  // Undo brings back a meal's only food: the column names open again with its row.
  const [headEntering] = useState(() => entries.length === 1 && restoredRows.includes(entries[0].id));
  const { profile: rowProfile } = useNutritionProfile();
  const rows = useMemo(() => entries.map((entry) => {
    const rawCustom = state.customFoods.find((food) => food.id === entry.foodId);
    const food = getFood(entry.foodId);
    const nutrients = food ? scaleFood(food, entry.grams) : null;
    return {
      entry, food, rawCustom,
      kcal: nutrients?.energy ?? null,
      micros: food ? countMicrosAtTarget(computeTotals([entry], getFood).totals, rowProfile) : 0,
    };
  }), [entries, getFood, state.customFoods, rowProfile]);
  const targetGap = gap ? (
    <div className="diary-drop-gap" style={{ height: gap.height }} aria-hidden="true" />
  ) : null;
  return (
    <div className={`mike-meal-rows${clearing ? " is-clearing" : ""}`}>
      <MacroColumnHead closing={clearing} entering={headEntering} />
      {rows.map(({ entry: e, food, rawCustom, kcal, micros }, i) => {
        const isQuick = Boolean(rawCustom?.quickMacro);
        const energyLabel = kcal == null ? "—" : `${formatNumber(kcal, "kcal")}`;
        const energyId = `${rowPrefix}-${e.id}-energy`;
        const actionsId = `${rowPrefix}-${e.id}-move`;
        const timeLabel = formatLogTime(e.addedAt);
        const agent = agentSourceOf(e);
        const lifted = drag?.preview?.entry.id === e.id;
        const rowLabel = timeLabel && agent
          ? t("{name}, logged at {time}, via {agent}, {portion}", { name: e.name, time: timeLabel, agent, portion: portionText(e) })
          : timeLabel
            ? t("{name}, logged at {time}, {portion}", { name: e.name, time: timeLabel, portion: portionText(e) })
            : agent
              ? t("{name}, via {agent}, {portion}", { name: e.name, agent, portion: portionText(e) })
              : t("{name}, {portion}", { name: e.name, portion: portionText(e) });
        return (
          <Fragment key={e.id}>
          {gap?.slot === i ? targetGap : null}
          {typeof e.mealTitle === "string" && e.mealTitle && rows[i - 1]?.entry.mealTitle !== e.mealTitle
            ? <h4 className="review-diary-title">{e.mealTitle}</h4> : null}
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
              <div className="mike-food-row-wrap has-cols">
              <button
                type="button"
                className="mike-food-row"
                tabIndex={tabHidden ? -1 : undefined}
                aria-label={rowLabel}
                aria-describedby={energyId}
                ref={(node) => {
                  if (drag && !tabHidden) node?.setAttribute("aria-actions", diaryMoveActionIds(actionsId, e.meal, visibleMealIds));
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
                <FoodTile className="mike-food-thumb" id={e.foodId} name={e.name} size={44} radius={13} customMeal={isQuick} />
                <span className="mike-food-identity">
                  <span className="mike-food-name-line">
                    <span className="mike-food-name"><FoodNameText {...foodNameParts({ name: e.name, qualifier: e.qualifier, custom: isQuick })} /></span>
                    {isQuick ? null : <span className="mike-food-portion">, {portionText(e)}</span>}
                    {timeLabel ? <span className="mike-food-time">{timeLabel}</span> : null}
                  </span>
                  {/* What was logged: the grams the person entered, then the calories for them. */}
                  <span className="mike-food-amount-line" data-testid={`diary-amount-${e.id}`}>
                    <span className="mike-food-grams">{isQuick ? t("Custom meal") : portionText(e)}</span>
                    <span className="mike-sub-dot" aria-hidden="true">·</span>
                    <span className="ms-sr-only">, </span>
                    <span className="mike-food-kcal" id={energyId}>{energyLabel}{kcal != null ? " kcal" : ""}</span>
                  </span>
                  <MacroColumns energy={energyLabel} per100g={food?.per100g} grams={e.grams} />
                  {isQuick || agent || micros > 0 ? (
                    <span className="mike-food-notes">
                      {isQuick ? <span>{t("Custom meal")}</span> : null}
                      {agent ? <span className="mike-food-agent-tag" data-testid={`diary-agent-tag-${e.id}`}>{t("via {agent}", { agent })}</span> : null}
                      {micros > 0 ? <span className="mike-food-micros">{t("+{count} micros", { count: micros })}</span> : null}
                    </span>
                  ) : null}
                  {food ? <span className="ms-sr-only">{sourceLineFor(food)}</span> : null}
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

/** The amount as logged: 5.5 oz stays 5.5 oz, a legacy grams-only row reads as grams. */
export function portionText(e: DiaryEntry): string {
  return formatRowAmount(e);
}

/** A plain fragment for a group of Today nodes that move as one section. */
function TodayLead({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

/** Add widget: a quiet picture of a full-width widget (the real one is heavy,
 *  e.g. the 3D score ring), with its name. */
function WidgetPreview({ id }: { id: WidgetId }) {
  const t = useT();
  const def = widgetDef(id);
  return (
    <div className="tw-preview-card" data-widget-preview={id}>
      <span className="tw-preview-title">{t(def.label)}</span>
      <span className="tw-preview-lines" aria-hidden="true"><i /><i /><i /></span>
    </div>
  );
}
