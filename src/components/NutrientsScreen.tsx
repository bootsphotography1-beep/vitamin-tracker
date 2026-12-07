import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useAppState } from "../state/AppStateContext";
import { useFoodResolver } from "../lib/foods";
import { buildDiaryHistory, computeTotals } from "../lib/nutrition";
import { macroEnergyShares, NUTRITION_ESTIMATE_NOTICE } from "../lib/nutritionTargets";
import type { NutrientId } from "../data/nutrients";
import { DateNav } from "./DateNav";
import { MacroTotals } from "./MacroTotals";
import { MacroChart } from "./MacroChart";
import { buildMacroSplit } from "./macroTotalsModel";
import { NutrientTable } from "./NutrientTable";
import { NutrientDetail } from "./NutrientDetail";
import { DashboardInsights } from "./DashboardInsights";
import { buildDashboardInsights } from "../lib/dashboardInsights";
import { selectDiaryTargets } from "./diaryNutrientPreviewModel";
import { formatWeight, loadUnitSystem } from "./nutrition-setup/units";
import { AppleHealthEnergy } from "./nutrition-setup/AppleHealthEnergy";
import { ReferenceSettings } from "./reference/ReferenceSettings";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { activeTableLabel } from "./reference/referenceState";
import {
  EssentialNutrientsTutorial,
  hasSeenNutrientsTutorial,
  nutrientsScreenLevel,
  readNutrientsFamiliarity,
  type NutrientsFamiliarity,
} from "./EssentialNutrientsTutorial";
import { WeeklySupplementSection } from "./WeeklySupplementSection";
import { SlideStackView } from "./motion/SlideStackView";
import { RoutePreviewContext } from "./motion/RouteBlend";
import { recordTrendsOpened } from "../lib/gettingStartedModel";

const STATS_TABS = [
  { id: "summary", label: "Summary" },
  { id: "charts", label: "Charts" },
  { id: "vitamins", label: "Vitamins" },
] as const;

type StatsTab = (typeof STATS_TABS)[number]["id"];

/** Stats: one unified screen with Summary, 7-day Charts, and Vitamins & Minerals. */
export function NutrientsScreen() {
  const preview = useContext(RoutePreviewContext);
  const { state, dispatch } = useAppState();
  const getFood = useFoodResolver(state.customFoods);
  const { profile, targets, update } = useNutritionProfile();
  const [tab, setTab] = useState<StatsTab>("summary");
  const [showReference, setShowReference] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [familiarity, setFamiliarity] = useState<NutrientsFamiliarity>(() => readNutrientsFamiliarity());
  const headingRef = useRef<HTMLHeadingElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const tabId = useId();
  const date = state.selectedDate;
  const entries = useMemo(() => state.diary.filter((e) => e.date === date), [state.diary, date]);
  const totals = useMemo(() => computeTotals(entries, getFood), [entries, getFood]);
  const insights = useMemo(() => buildDashboardInsights(state.diary, getFood, date), [state.diary, getFood, date]);
  const hasTrendView = tab === "charts" || state.nutrientDetail != null;
  const history = useMemo(() => hasTrendView ? buildDiaryHistory(state.diary, getFood, date) : undefined,
    [hasTrendView, state.diary, getFood, date]);
  const diaryTargets = selectDiaryTargets(profile);
  const units = loadUnitSystem();
  const weightText = profile.weightKg != null ? formatWeight(profile.weightKg, units) : "Add weight";

  useEffect(() => {
    if (preview) return;
    recordTrendsOpened();
  }, [preview]);

  useEffect(() => {
    if (preview || hasSeenNutrientsTutorial()) return;
    setTutorialOpen(true);
  }, [preview]);

  const shares = useMemo(() => macroEnergyShares(totals.totals), [totals]);
  const split = useMemo(() => buildMacroSplit(totals.totals, shares, targets), [totals, shares, targets]);
  const level = nutrientsScreenLevel(familiarity);

  const closeTutorial = () => {
    setTutorialOpen(false);
    setFamiliarity(readNutrientsFamiliarity());
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const index = STATS_TABS.findIndex((item) => item.id === tab);
    const nextIndex = event.key === "Home"
      ? 0
      : event.key === "End"
        ? STATS_TABS.length - 1
        : (index + (event.key === "ArrowRight" ? 1 : -1) + STATS_TABS.length) % STATS_TABS.length;
    const nextTab = STATS_TABS[nextIndex].id;
    setTab(nextTab);
    tabsRef.current?.querySelector<HTMLButtonElement>(`[data-testid="stats-tab-${nextTab}"]`)?.focus();
  };

  const lastListScroll = useRef<number | null>(null);
  const lastRow = useRef<NutrientId | null>(null);
  const openNutrient = (nutrientId: NutrientId) => {
    lastRow.current = nutrientId;
    lastListScroll.current = document.querySelector(".scroll-viewport, .desktop-main-inner")?.scrollTop ?? 0;
    dispatch({ type: "openNutrient", nutrientId });
  };

  useLayoutEffect(() => {
    if (preview) return;
    const scroller = document.querySelector(".scroll-viewport, .desktop-main-inner");
    if (!scroller) return;
    if (state.nutrientDetail) {
      scroller.scrollTop = 0;
    } else if (lastListScroll.current != null) {
      scroller.scrollTop = lastListScroll.current;
      scroller.querySelector<HTMLElement>(`button[data-nutrient="${lastRow.current}"]`)?.focus({ preventScroll: true });
      lastListScroll.current = null;
      lastRow.current = null;
    }
  }, [preview, state.nutrientDetail]);

  const detail = state.nutrientDetail;
  if (detail) {
    const nutrientHistory = [...(history ?? []), [date, totals.totals] as const].map(([day, dayTotals]) => {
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
  }

  const hasEntries = entries.length > 0;

  return (
    <SlideStackView
      viewKey={showReference ? "reference" : "root"}
      isChild={showReference}
      onBack={() => setShowReference(false)}
    >
      {showReference ? (
        <ReferenceSettings
          profile={profile}
          onSave={update}
          onClose={() => setShowReference(false)}
        />
      ) : (
        <div className="mike-stats-stack">
          <h1 ref={headingRef} className="sr-only mike-page-title mike-nutrients-title" tabIndex={-1}>Stats</h1>
          <DateNav />

          <div
            ref={tabsRef}
            className="mike-stats-tabs"
            role="tablist"
            aria-label="Stats view"
            data-testid="stats-mode-tabs"
            onKeyDown={onTabKeyDown}
          >
            {STATS_TABS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`${tabId}-${id}`}
                aria-selected={tab === id}
                aria-controls={`${tabId}-${id}-panel`}
                tabIndex={tab === id ? 0 : -1}
                data-testid={`stats-tab-${id}`}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>

          <div role="tabpanel" id={`${tabId}-summary-panel`} aria-labelledby={`${tabId}-summary`} hidden={tab !== "summary"} className="mike-stats-stack">
            <MacroTotals totals={totals.totals} variant="headline" suggested={targets} />
            <AppleHealthEnergy date={date} />
            <MacroChart model={split} />
            {targets ? <p className="mike-note">{NUTRITION_ESTIMATE_NOTICE}</p> : null}
          </div>

          <div role="tabpanel" id={`${tabId}-charts-panel`} aria-labelledby={`${tabId}-charts`} hidden={tab !== "charts"} className="mike-stats-stack">
            <DashboardInsights
              model={insights}
              history={history}
              targetKcal={diaryTargets.energy}
              macroTargets={targets}
              weightText={weightText}
              onNavigateNutrients={() => setTab("vitamins")}
              onNavigatePreferences={() => dispatch({ type: "navigate", view: "preferences" })}
            />
          </div>

          <div role="tabpanel" id={`${tabId}-vitamins-panel`} aria-labelledby={`${tabId}-vitamins`} hidden={tab !== "vitamins"} className="mike-stats-stack">
            <div className="mike-stats-ref-bar" role="group" aria-label="Vitamin targets">
              <span className="mike-stats-ref-label" data-testid="active-reference-table">
                {activeTableLabel(profile)}
              </span>
              <div className="mike-stats-ref-actions">
                <button
                  type="button"
                  data-testid="open-nutrients-tutorial"
                  onClick={() => setTutorialOpen(true)}
                >
                  Guide
                </button>
                <button type="button" onClick={() => setShowReference(true)}>
                  Edit
                </button>
              </div>
            </div>

            {level === "beginner" && !hasEntries ? (
              <p className="mike-note">Add food to see your vitamins and minerals.</p>
            ) : null}

            <NutrientTable totals={totals.totals} profile={profile} onOpen={openNutrient} />
          </div>

          {/* Moved here from the Mike tab, unchanged. */}
          <WeeklySupplementSection />

          <EssentialNutrientsTutorial
            open={tutorialOpen}
            onClose={closeTutorial}
            totals={totals.totals}
            profile={profile}
            returnFocusRef={headingRef}
          />
        </div>
      )}
    </SlideStackView>
  );
}
