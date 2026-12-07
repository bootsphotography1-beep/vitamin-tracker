import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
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
import { createSleepNightLoader } from "../lib/sleepAnalysis";
import type { NutrientId } from "../data/nutrients";
import { useFoodResolver, mealOf } from "../lib/foods";
import { WeekStrip } from "./DateNav";
import type { CustomFood, DiaryEntry } from "../lib/storage";
import { DiaryNutrientPreview, PinnedSummary, MikeTip, BodyTiles, mikeTipText } from "./DiaryNutrientPreview";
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
import { ShadowFoodRows, ShadowFoodsUnassigned } from "./ShadowFoods";
import { FavouriteStar, FoodRowIcon } from "./ui/FoodRowIcon";
import { ROW_MOTION_MS, SwipeableFoodRow } from "./SwipeableFoodRow";
import { useReducedMotion } from "./motion/useReducedMotion";
import { EM_DASH } from "./macroTotalsModel";
import { LastAdditionRecovery, SavedMealUndo } from "./StickyActions";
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
    const list = mealOf(entries, m.id);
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
  const getFood = useFoodResolver(state.customFoods);
  const { profile } = useNutritionProfile();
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

  const entries = useMemo(() => state.diary.filter((entry) => entry.date === date), [state.diary, date]);
  const mealLists = useStableMealLists(entries);
  const summaryEntries = useMemo(() => summaryDiary.filter((entry) => entry.date === date), [summaryDiary, date]);
  const totals = useMemo(() => computeTotals(summaryEntries, getFood), [summaryEntries, getFood]);
  const hasEntries = summaryEntries.length > 0;
  const targets = selectDiaryTargets(profile);
  const trackOnly = profile.goal === "track-only";
  const score = useMemo(
    () => buildMicronutrientScore(totals.totals, profile, hasEntries),
    [totals, profile, hasEntries],
  );
  const calories = buildCaloriesLeft(totals.totals, targets.energy, hasEntries, trackOnly);
  const macros = buildMacroColumns(totals.totals, targets, hasEntries, trackOnly);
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
  useEffect(() => {
    // Pin only once the Calories card has scrolled ABOVE the scroller top
    // (boundingClientRect.top < rootBounds.top), never while it is merely below
    // the fold. A bottom margin of -100% shrinks the observer root to the line at
    // the scroller's top edge, so the callback fires exactly when the card's top
    // edge crosses it, in both scroll directions. The state is read from the
    // card's position, not from isIntersecting, which is also false below the
    // fold. A jump that clears the card between two frames never intersects the
    // line at all, so a passive scroll listener re-reads the same position.
    const node = caloriesRef.current ?? heroRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const scroller = node.closest<HTMLElement>(".scroll-viewport");
    const observer = new IntersectionObserver((changes) => {
      const change = changes[changes.length - 1];
      if (!change) return;
      const rootTop = change.rootBounds?.top ?? scroller?.getBoundingClientRect().top ?? 0;
      setPinned(change.boundingClientRect.top < rootTop);
    }, {
      root: scroller,
      threshold: 0,
      rootMargin: "0px 0px -100% 0px",
    });
    observer.observe(node);
    let frame = 0;
    const reconcile = () => {
      frame = 0;
      const rootTop = scroller?.getBoundingClientRect().top ?? 0;
      setPinned(node.getBoundingClientRect().top < rootTop);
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
  }, []);

  // The large title scrolls under the top edge and is replaced by the compact
  // title in the minimal header. "Scrolled" means its top has reached the
  // scroller's top edge: the root shrinks by the title's own height, so the
  // large title is never seen sliced.
  const titleLabel = relativeLabel(date);
  const titleRef = useRef<HTMLParagraphElement | null>(null);
  const [titleScrolled, setTitleScrolled] = useState(false);
  useEffect(() => {
    const node = titleRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const scroller = node.closest<HTMLElement>(".scroll-viewport");
    const observer = new IntersectionObserver(([change]) => setTitleScrolled(!change.isIntersecting), {
      root: scroller,
      threshold: 0,
      rootMargin: `-${node.offsetHeight}px 0px 0px 0px`,
    });
    observer.observe(node);
    return () => observer.disconnect();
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

  const viewMeal = (meal: MealSlot) => {
    const heading = document.getElementById(`diary-meal-${meal}`);
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "start" });
  };

  return (
    <JustLoggedContext.Provider value={justLoggedId}>
    <RestoredRowsContext.Provider value={restoring ? restoredIds : EMPTY_IDS}>
    <div className="mike-diary-stack mike-today" data-testid="today-screen">
      {logMotionNode}
      <PinnedSummary visible={pinned} score={score} calories={calories} macros={macros} />
      <h1 className="sr-only mike-page-title" tabIndex={-1}>Today</h1>

      <header className="mike-today-head" data-title-scrolled={titleScrolled ? "true" : undefined}>
        <div className="mike-today-heading">
          <p className="mike-today-date">{formatDayLabel(date)}</p>
          <p ref={titleRef} className="mike-today-title" aria-hidden="true">{titleLabel}</p>
        </div>
      </header>

      <WeekStrip />

      <FoodLogResumeCard />
      <ResumeCard />

      <DiaryNutrientPreview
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
        pages={[
          {
            id: "mike",
            label: "Mike's tip",
            node: (
              <MikeTip
                text={mikeTipText(score, hasEntries)}
                expression={score.lowLabels.length > 0 ? "curious" : "happy"}
                size={128}
              />
            ),
          },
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
        ]}
      />

      {/* The Log weight page renders on <body>: the Today pager uses CSS containment,
          which would otherwise pin this fixed full-screen layer to the page. */}
      {weightSheetOpen
        ? createPortal(
            <WeightLogScreen
              date={date}
              series={mergedWeights}
              onClose={() => setWeightSheetOpen(false)}
              onSaved={refreshLocalBodyMetrics}
            />,
            document.body,
          )
        : null}

      {sleepNight
        ? createPortal(
            <SleepAnalysisPage
              date={sleepNight}
              onBack={closeSleep}
              onChangeNight={setSleepNight}
              onConnectHealth={connectHealth}
              loadNight={loadSleepNight}
              reloadKey={healthOn ? "connected" : "disconnected"}
            />,
            document.body,
          )
        : null}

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
        <div className="diary-meals" data-testid="today-meals">
          {MEALS.map((m) => (
            <MealGroup key={m.id} meal={m.id} label={m.label} date={date} entries={mealLists[m.id]} />
          ))}
          {/* Blood Buddy suggestions that name no meal (shadow foods). */}
          <ShadowFoodsUnassigned date={date} entries={summaryEntries} />
        </div>
      </section>

      <LastAdditionRecovery />

      <DayCompletion entries={summaryEntries} energy={totals.totals.energy} />
    </div>
    </RestoredRowsContext.Provider>
    </JustLoggedContext.Provider>
  );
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

  const subtotalText = useMemo(() => {
    if (entries.length === 0) return null;
    const energy = computeTotals(entries, getFood).totals.energy.sum;
    return energy == null ? null : `${formatNumber(energy, "kcal")} kcal`;
  }, [entries, getFood]);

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
      // The standard "Added to …" card (with Undo) confirms this; no second toast.
    });
    setMenuOpen(false);
  };

  const listId = useId();

  return (
    <section
      aria-label={label}
      className={`mike-meal${isEmpty ? " mike-meal--empty" : ""}${collapsed ? " is-collapsed" : ""}`}
      data-meal={meal}
    >
      <div className="mike-meal-head">
        <button
          type="button"
          className="mike-meal-lead"
          aria-expanded={isEmpty ? undefined : !collapsed}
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
            {subtotalText ? (
              <span className="mike-meal-subtotal" data-testid={`meal-subtotal-${meal}`}>
                {subtotalText}
              </span>
            ) : null}
          </span>
          {isEmpty ? null : (
            <Icon
              name="chevronUp"
              size={20}
              className={`mike-chevron${collapsed ? " is-collapsed" : ""}`}
            />
          )}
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
        data-collapsed={collapsed ? "true" : "false"}
        data-instant={restoringHere ? "true" : undefined}
        aria-hidden={collapsed}
      >
        <div className="mike-meal-collapse-inner">
          {!isEmpty ? (
            <FoodList
              entries={entries}
              tabHidden={collapsed}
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

function FoodList({
  entries,
  tabHidden,
  onEdit,
  onEditQuick,
}: {
  entries: DiaryEntry[];
  tabHidden?: boolean;
  onEdit: (entry: DiaryEntry) => void;
  onEditQuick?: (entry: DiaryEntry, food: CustomFood) => void;
}) {
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const rowPrefix = useId();
  const justLoggedId = useContext(JustLoggedContext);
  const restoredRows = useContext(RestoredRowsContext);
  const [openRowId, setOpenRowId] = useState<string | null>(null);
  // The last row of a meal is leaving: the list's bottom padding collapses
  // with it instead of vanishing when the empty meal commits.
  const [removingRows, setRemovingRows] = useState<ReadonlySet<string>>(() => new Set());
  const clearing = entries.length === 1 && removingRows.has(entries[0].id);
  return (
    <div className={`mike-meal-rows${clearing ? " is-clearing" : ""}`}>
      {entries.map((e, i) => {
        const rawCustom = state.customFoods.find((c) => c.id === e.foodId);
        const isQuick = Boolean(rawCustom?.quickMacro);
        const food = getFood(e.foodId);
        const nutrients = food ? scaleFood(food, e.grams) : null;
        const kcal = nutrients?.energy ?? null;
        const energyLabel = kcal == null ? "—" : `${formatNumber(kcal, "kcal")}`;
        const micros = nutrients ? countReportedMicros(nutrients) : 0;
        const energyId = `${rowPrefix}-${e.id}-energy`;
        const timeLabel = formatLogTime(e.addedAt);
        return (
          <div key={e.id} data-just-logged={justLoggedId === e.id ? "true" : undefined}>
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
                aria-label={`${e.name}${timeLabel ? `, logged at ${timeLabel}` : ""}, ${portionText(e)}`}
                aria-describedby={energyId}
                onClick={() => {
                  if (isQuick && rawCustom && onEditQuick) {
                    onEditQuick(e, rawCustom);
                  } else {
                    onEdit(e);
                  }
                }}
              >
                <FoodRowIcon className="mike-food-thumb" id={e.foodId} name={e.name} size={42} />
                <span className="mike-food-identity">
                  <span className="mike-food-name-line">
                    <span className="mike-food-name">{e.name}</span>
                    {isQuick ? <span className="mike-quick-tag">Quick</span> : null}
                    {timeLabel ? <span className="mike-food-time">{timeLabel}</span> : null}
                  </span>
                  <span className="mike-food-portion-sub">
                    <span>{isQuick ? "Quick macros" : portionText(e)}</span>
                    <span className="mike-sub-dot" aria-hidden="true">·</span>
                    <CompactMacros per100g={food?.per100g} grams={e.grams} />
                  </span>
                </span>
                <span className="mike-food-measures">
                  <span className="mike-food-energy-main" id={energyId}>
                    <span className="mike-food-energy-val">{energyLabel}</span>
                    {kcal != null ? <span className="mike-food-energy-unit">kcal</span> : null}
                    {food ? <span className="ms-sr-only"> {sourceLineFor(food)}</span> : null}
                  </span>
                  {micros > 0 ? <span className="mike-food-micros">+{micros} micros</span> : null}
                </span>
              </button>
              <FavouriteStar foodId={e.foodId} name={e.name} qualifier={e.qualifier} />
              </div>
            </SwipeableFoodRow>
          </div>
        );
      })}
    </div>
  );
}

/** The logged gram weight. */
function portionText(e: DiaryEntry): string {
  return `${Math.round(e.grams * 10) / 10} g`;
}
