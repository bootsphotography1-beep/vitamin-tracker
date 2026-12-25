import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNutrientNudgesOptional } from "../state/NutrientNudgeContext";
import { trackEvent } from "../lib/analytics";
import { useOverlayScreen } from "../lib/useScreenAnalytics";
import { useAppState } from "../state/AppStateContext";
import { useFoodResolver } from "../lib/foods";
import { buildDiaryHistory, computeTotals } from "../lib/nutrition";
import { macroEnergyShares } from "../lib/nutritionTargets";
import type { NutrientId } from "../data/nutrients";
import { DateNav } from "./DateNav";
import { CanvasSlot } from "./canvas/slot";
import { NutrientDetail } from "./NutrientDetail";
import { DashboardInsights } from "./DashboardInsights";
import { buildDashboardInsights } from "../lib/dashboardInsights";
import { buildMacroSplit } from "./macroTotalsModel";
import { buildMicronutrientScore, selectDiaryTargets } from "./diaryNutrientPreviewModel";
import { formatWeight, loadUnitSystem } from "./nutrition-setup/units";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { RoutePreviewContext } from "./motion/RouteBlend";
import { recordTrendsOpened } from "../lib/gettingStartedModel";
import {
  APPLE_HEALTH_ENABLED_EVENT,
  appleHealthConnectErrorMessage,
  connectAppleHealth,
  isAppleHealthEnabled,
} from "../lib/appleHealth";
import { prefetchSleepNight, sleepNights } from "../lib/sleepNightCache";
import { useAuthOptional } from "../state/AuthContext";
import { haptic } from "../lib/haptics";
import { WeightLogScreen } from "./WeightLogScreen";
import { PushedPage } from "./ui/PushedPage";
import { ConsistencyCard, LiftsCard, TrainingOverlayCard } from "./train/TrendsTraining";
import { TrendGrid } from "./trends/TrendTile";
import { MuscleFocusCard } from "./train/MuscleFocus";
import { useTrainingOptional } from "./train/TrainingContext";
import { SleepAnalysisPage } from "./SleepAnalysisScreen";
import { MacrosMeter, MicrosMeter } from "./ChartsRingCards";
import { ConnectHealthCard, SleepCard, WeightCard, useMergedWeightSeries } from "./ChartsBodyCards";
import { MacrosDetailPage, MicrosDetailPage, WeightDetailPage } from "./ChartsDetailPages";
import { GlucoseCard, GlucoseDetailPage, useGlucoseOverview, useGlucoseUnit } from "./GlucoseCharts";
import { isModuleVisible, useTodayWidgetLayout } from "../lib/todayWidgets";
import { useT } from "../i18n";

/** The detail page a Trends square's card links to. */
type ChartsPageId = "macros" | "micros" | "weight" | "sleep" | "glucose";

/** Trends: one page, no tabs (owner request 2026-12-07 — "get rid of the overview
 *  and make it all into one page"), a grid of squares since Build 180.
 *
 *  Macros and Micros, then Weight, Sleep and Glucose (Apple Health, read only,
 *  kept on the device), then training. A square grows into its own card
 *  (TrendTile); the card pushes the full page over the screen (PushedPage), and
 *  the vitamin list keeps its nutrient drill-down. */
export function NutrientsScreen() {
  const t = useT();
  const preview = useContext(RoutePreviewContext);
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const { profile, targets } = useNutritionProfile();
  /** Logged workouts, for the muscle focus chart (mobile only: the Train provider wraps the phone app). */
  const training = useTrainingOptional();
  // The Today ring (and `/trends/micros`) lands here with the Micros page
  // already pushed, a widget with Macros or Micros; a preview of this page never opens it.
  const arrivalPage = preview ? null : (state.trendsPage ?? null);
  const [openPage, setOpenPage] = useState<ChartsPageId | null>(arrivalPage);
  const [sleepDate, setSleepDate] = useState(state.selectedDate);
  const [weightLogOpen, setWeightLogOpen] = useState(false);
  const [healthOn, setHealthOn] = useState(() => isAppleHealthEnabled());
  const [connectingHealth, setConnectingHealth] = useState(false);
  const healthRequestPending = useRef(false);
  const date = state.selectedDate;
  const entries = useMemo(() => state.diary.filter((e) => e.date === date), [state.diary, date]);
  const totals = useMemo(() => computeTotals(entries, getFood), [entries, getFood]);
  const hasEntries = entries.length > 0;
  const insights = useMemo(() => buildDashboardInsights(state.diary, getFood, date), [state.diary, getFood, date, t]);
  const history = useMemo(() => buildDiaryHistory(state.diary, getFood, date), [state.diary, getFood, date]);
  const diaryTargets = selectDiaryTargets(profile, targets);
  const units = loadUnitSystem();
  const weightText = profile.weightKg != null ? formatWeight(profile.weightKg, units) : t("Add weight");

  useEffect(() => {
    if (preview) return;
    recordTrendsOpened();
  }, [preview]);

  // Charts counts as looking at your nutrients today (skips today's nudge), and may offer the nudge explainer.
  const nudges = useNutrientNudgesOptional();
  const noteInsightView = nudges?.noteInsightView;
  const offerExplainer = nudges?.offerExplainer;
  useEffect(() => {
    if (preview) return;
    noteInsightView?.();
    offerExplainer?.();
    // Once per visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview]);

  const shares = useMemo(() => macroEnergyShares(totals.totals), [totals]);
  const split = useMemo(() => buildMacroSplit(totals.totals, shares, targets), [totals, shares, targets, t]);
  const microScore = useMemo(
    () => buildMicronutrientScore(totals.totals, profile, hasEntries),
    [totals, profile, hasEntries],
  );

  useEffect(() => {
    const refresh = () => setHealthOn(isAppleHealthEnabled());
    window.addEventListener(APPLE_HEALTH_ENABLED_EVENT, refresh);
    refresh();
    return () => window.removeEventListener(APPLE_HEALTH_ENABLED_EVENT, refresh);
  }, []);

  // A module removed from Today leaves Trends too (todayWidgets.ts); the data stays.
  const widgetLayout = useTodayWidgetLayout();
  const showMacros = isModuleVisible(widgetLayout, "calories");
  const showMicros = isModuleVisible(widgetLayout, "micros") || isModuleVisible(widgetLayout, "score");
  const showGlucose = isModuleVisible(widgetLayout, "glucose");
  const weightSeries = useMergedWeightSeries(healthOn && !preview);
  const glucose = useGlucoseOverview(healthOn && !preview && showGlucose);
  const [glucoseUnit] = useGlucoseUnit();

  // The Sleep page's nights, kept per account (sleepNightCache).
  const accountId = useAuthOptional()?.user?.id ?? "";
  const loadSleepNight = useMemo(() => sleepNights.load(accountId), [accountId]);
  const peekSleepNight = useMemo(() => sleepNights.peek(accountId), [accountId]);

  /** false when the request was refused and a message says why. */
  const connectHealth = async (): Promise<boolean | void> => {
    if (healthRequestPending.current) return;
    healthRequestPending.current = true;
    setConnectingHealth(true);
    haptic("light");
    try {
      const message = appleHealthConnectErrorMessage(await connectAppleHealth());
      // "info", not "error": an error toast offers Try again, which retries the diary save.
      if (message) dispatch({ type: "toast", toast: { kind: "info", message } });
      return !message;
    } finally {
      healthRequestPending.current = false;
      setConnectingHealth(false);
      setHealthOn(isAppleHealthEnabled());
    }
  };

  /* ---- the pushed detail pages ---- */

  const lastChartsCard = useRef<HTMLButtonElement | null>(null);
  const focusBackCard = () => {
    lastChartsCard.current?.focus({ preventScroll: true });
    lastChartsCard.current = null;
  };
  // Each pushed Charts page is its own screen in analytics (StrictMode-safe).
  useOverlayScreen(openPage ? `charts_${openPage}` : null);

  const visit = state.widgetVisit;
  useEffect(() => {
    if (arrivalPage) setOpenPage(arrivalPage);
  }, [arrivalPage, visit]);
  /** Close a pushed page, and drop the arrival flag so the URL is `/trends` again. */
  const closePage = () => {
    setOpenPage(null);
    if (state.trendsPage) dispatch({ type: "closeTrendsPage" });
  };

  /** `from` is the button that asked; it gets focus back when the page closes. */
  const openDetail = (page: ChartsPageId, from: HTMLButtonElement) => {
    lastChartsCard.current = from;
    if (page === "sleep") setSleepDate(date);
    setOpenPage(page);
  };
  /** Analytics counts a square once, as it opens; the page behind it is the same chart. */
  const expanded = (chart: ChartsPageId) => () => trackEvent("chart_detail_opened", { chart });
  const openWeightLog = (from: HTMLButtonElement) => {
    lastChartsCard.current = from;
    setWeightLogOpen(true);
  };

  /* ---- the nutrient drill-down (the list stays mounted underneath) ---- */

  const lastListScroll = useRef<number | null>(null);
  const lastRow = useRef<NutrientId | null>(null);
  const openNutrient = (nutrientId: NutrientId) => {
    lastRow.current = nutrientId;
    lastListScroll.current = document.querySelector(".scroll-viewport, .desktop-main-inner")?.scrollTop ?? 0;
    dispatch({ type: "openNutrient", nutrientId });
  };

  const nutrientDetail = state.nutrientDetail;
  useLayoutEffect(() => {
    if (preview) return;
    const scroller = document.querySelector<HTMLElement>(".scroll-viewport, .desktop-main-inner");
    if (nutrientDetail) {
      if (scroller) scroller.scrollTop = 0;
    } else if (lastListScroll.current != null) {
      if (scroller) scroller.scrollTop = lastListScroll.current;
      // The row can sit in the pushed Micros page (portalled to <body>).
      document.querySelector<HTMLElement>(`button[data-nutrient="${lastRow.current}"]`)
        ?.focus({ preventScroll: true });
      lastListScroll.current = null;
      lastRow.current = null;
    }
  }, [preview, nutrientDetail]);

  const buildNutrientDetail = (detail: NutrientId): ReactNode => {
    const nutrientHistory = [...history, [date, totals.totals] as const].map(([day, dayTotals]) => {
      const dayTotal = dayTotals[detail];
      return { date: day, value: dayTotal.complete ? dayTotal.sum : null };
    });
    return <NutrientDetail
      date={date}
      total={totals.totals[detail]}
      entries={entries}
      getFood={getFood}
      profile={profile}
      trendPoints={nutrientHistory}
      onBack={() => dispatch({ type: "closeNutrient" })}
      onSelectEntry={(entry) => dispatch({
        type: "openPortion",
        target: { entryId: entry.id, foodId: entry.foodId, meal: entry.meal },
      })}
    />;
  };

  // A nutrient detail opened outside this page (the Today map's hop) still
  // renders on its own and closes back to Charts.
  if (nutrientDetail && openPage !== "micros") {
    return buildNutrientDetail(nutrientDetail);
  }

  /* ---- the squares ---- */

  // Macros and Micros share the first row. One of them alone joins Weight and Sleep instead of standing by itself.
  const ringCount = Number(showMacros) + Number(showMicros);
  const bodyCount = showGlucose ? 3 : 2;
  const paired = ringCount === 2;
  const rowSize = paired ? bodyCount : ringCount + bodyCount;
  const columns = (rowSize === 4 ? 2 : rowSize) as 2 | 3;
  const ringCompact = !paired && columns === 3;
  const rings = [
    showMacros ? (
      <MacrosMeter key="macros" split={split} hasEntries={hasEntries} compact={ringCompact}
        onExpand={expanded("macros")} onOpen={(from) => openDetail("macros", from)} />
    ) : null,
    showMicros ? (
      <MicrosMeter key="micros" score={microScore} hasEntries={hasEntries} compact={ringCompact}
        onExpand={expanded("micros")} onOpen={(from) => openDetail("micros", from)} />
    ) : null,
  ];
  const body = [
    <WeightCard key="weight" series={weightSeries} onExpand={expanded("weight")}
      onOpen={(from) => openDetail("weight", from)} onLogWeight={openWeightLog} />,
    <SleepCard key="sleep" connected={healthOn} onConnect={connectHealth} connecting={connectingHealth}
      onExpand={() => { expanded("sleep")(); prefetchSleepNight(accountId, date); }}
      onOpen={(from) => openDetail("sleep", from)} />,
    showGlucose ? (
      <GlucoseCard key="glucose" overview={glucose} unit={glucoseUnit} onConnect={connectHealth} connecting={connectingHealth}
        onExpand={expanded("glucose")} onOpen={(from) => openDetail("glucose", from)} />
    ) : null,
  ];

  const overlay = training ? (
    <TrainingOverlayCard weight={weightSeries} history={history} healthOn={healthOn && !preview} end={date}
      targets={{ protein: targets?.protein, energy: diaryTargets.energy }} imperial={units === "imperial"} />
  ) : null;

  return (
    <div className="mike-stats-stack charts-unified-page mike-trends-v91">
      <h1 className="mike-page-title mike-nutrients-title mike-charts-title" data-testid="charts-title" tabIndex={-1}>
        {t("Trends")}
      </h1>
      <CanvasSlot
        screen="trends"
        data={{
          preview, date, history, targetKcal: diaryTargets.energy, targetProtein: targets?.protein ?? null, goals: profile.goal === "track-only" ? null : diaryTargets, weight: weightSeries, imperial: units === "imperial",
          score: microScore, healthOn: healthOn && !preview, connectHealth, open: openDetail, logWeight: openWeightLog,
          cards: { macros: rings[0], micros: rings[1], weight: body[0], sleep: body[1], glucose: body[2], training: overlay }, glucose, glucoseUnit,
        }}
      >
      <DateNav />

      <div className="chart-bento" data-testid="chart-bento">
        <div className="chart-bento-glow" aria-hidden="true" />
        {paired ? <TrendGrid columns={2} testId="trends-row-rings">{rings}</TrendGrid> : null}
        <TrendGrid columns={columns} testId="trends-row-body">{paired ? null : rings}{body}</TrendGrid>
      </div>
      {training ? (
        <div className="tr trends-focus">
          {overlay}
          <TrendGrid columns={3}>
            <LiftsCard weight={weightSeries} />
            <ConsistencyCard />
            <MuscleFocusCard sessions={training.data.sessions} today={training.today} />
          </TrendGrid>
        </div>
      ) : null}
      {healthOn ? null : <ConnectHealthCard onConnect={connectHealth} connecting={connectingHealth} />}
      <DashboardInsights
        model={insights}
        targetKcal={diaryTargets.energy}
        weightText={weightText}
        onNavigateNutrients={() => setOpenPage("micros")}
        onNavigatePreferences={() => dispatch({ type: "navigate", view: "preferences" })}
      />
      </CanvasSlot>

      {/* A widget's page opens at its top, also when it was open already: each visit has its own copy of these two. */}
      <PushedPage key={`macros-${visit}`} open={openPage === "macros"} onClose={closePage} onExited={focusBackCard}>
        {openPage === "macros" ? (
          <MacrosDetailPage
            date={date}
            totals={totals.totals}
            split={split}
            targets={targets}
            onClose={closePage}
          />
        ) : null}
      </PushedPage>

      <PushedPage key={`micros-${visit}`} open={openPage === "micros"} onClose={closePage} onExited={focusBackCard}>
        {openPage === "micros" ? (
          <MicrosDetailPage
            summary={<CanvasSlot screen="microsTop" data={{ date, score: microScore }}>{null}</CanvasSlot>}
            profile={profile}
            totals={totals.totals}
            hasEntries={hasEntries}
            onOpenNutrient={openNutrient}
            nutrientOpen={nutrientDetail != null}
            nutrientPane={nutrientDetail ? buildNutrientDetail(nutrientDetail) : null}
            onCloseNutrient={() => dispatch({ type: "closeNutrient" })}
            onClose={closePage}
          />
        ) : null}
      </PushedPage>

      <PushedPage open={openPage === "weight"} onClose={() => setOpenPage(null)} onExited={focusBackCard}>
        {openPage === "weight" ? (
          <WeightDetailPage series={weightSeries} onClose={() => setOpenPage(null)} />
        ) : null}
      </PushedPage>

      <PushedPage open={weightLogOpen} onClose={() => setWeightLogOpen(false)} onExited={focusBackCard}>
        {weightLogOpen ? (
          <WeightLogScreen
            series={weightSeries}
            onClose={() => setWeightLogOpen(false)}
            onSaved={() => undefined}
          />
        ) : null}
      </PushedPage>

      <PushedPage open={openPage === "glucose"} onClose={() => setOpenPage(null)} onExited={focusBackCard}>
        {openPage === "glucose" ? (
          <GlucoseDetailPage
            overview={glucose}
            connected={healthOn}
            onConnect={connectHealth}
            diary={state.diary}
            getFood={getFood}
            initialDate={date}
            onClose={() => setOpenPage(null)}
          />
        ) : null}
      </PushedPage>

      <PushedPage open={openPage === "sleep"} onClose={() => setOpenPage(null)} onExited={focusBackCard}>
        {openPage === "sleep" ? (
          <SleepAnalysisPage
            date={sleepDate}
            onBack={() => setOpenPage(null)}
            onChangeNight={setSleepDate}
            onConnectHealth={connectHealth}
            loadNight={loadSleepNight}
            peekNight={peekSleepNight}
            reloadKey={`${healthOn ? "connected" : "disconnected"}:${accountId}`}
          />
        ) : null}
      </PushedPage>
    </div>
  );
}
