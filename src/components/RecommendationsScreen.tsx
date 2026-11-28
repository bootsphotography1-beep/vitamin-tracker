import { useCallback, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useAppState } from "../state/AppStateContext";
import { useFoodResolver, customToFood } from "../lib/foods";
import { todayKey } from "../lib/dates";
import { computeTotals } from "../lib/nutrition";
import type { MikeChatContext } from "../lib/mikeChat";
import { computeRecommendations } from "../lib/recommendations";
import { computeWeeklySupplementCheckIn, type WeeklySupplementCheckIn } from "../lib/supplementSuggestions";
import { formatNumber } from "../lib/format";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { MealIdeasSection, useLogRecipe } from "./MealIdeasSection";
import { WeeklyMealPlanView } from "./WeeklyMealPlanView";
import { useWeeklyMealPlanOptional } from "../state/WeeklyMealPlanContext";
import { dayCalorieFit, type WeeklyPlanChatSelection } from "../lib/weeklyMealPlan";
import { matchesRecipePreferences, type EvaluatedMealRecipe } from "../lib/mealRecipes";

const EAT_MODES = [
  { id: "chat", label: "Ask Mike" },
  { id: "plan", label: "Meal Plan" },
] as const;

type EatMode = (typeof EAT_MODES)[number]["id"];

export function RecommendationsScreen() {
  const { state, dispatch } = useAppState();
  const { profile, targets } = useNutritionProfile();
  const planner = useWeeklyMealPlanOptional();
  const logRecipe = useLogRecipe();
  const modeId = useId();
  const tabs = useRef<HTMLDivElement>(null);
  const planTrigger = useRef<HTMLElement | null>(null);
  const [mode, setMode] = useState<EatMode>("chat");
  const [visitedPlan, setVisitedPlan] = useState(false);
  const [planSelection, setPlanSelection] = useState<WeeklyPlanChatSelection | null>(null);
  const targetKcal = targets?.energy ?? 2000;
  const plannedDay = planSelection && planner?.state.weeks[planSelection.weekStartKey]?.find((day) => day.dateKey === planSelection.dateKey);
  const replacing = plannedDay && planSelection?.replaceMealId
    ? plannedDay.meals.find((item) => item.id === planSelection.replaceMealId)
    : undefined;
  const planFit = plannedDay ? dayCalorieFit(plannedDay, targetKcal) : undefined;
  const weeklyPlanDay = useMemo(() => planSelection ? {
    dateKey: planSelection.dateKey,
    dayLabel: planSelection.dayLabel,
    mealSlot: planSelection.mealSlot,
    targetKcal,
    plannedKcal: planFit?.plannedKcal ?? 0,
    remainingKcal: planFit?.remainingKcal ?? targetKcal,
    replaceKcal: replacing?.kcal,
    replaceTitle: replacing?.title,
  } : undefined, [planFit?.plannedKcal, planFit?.remainingKcal, planSelection, replacing?.kcal, replacing?.title, targetKcal]);
  const getFood = useFoodResolver(state.customFoods);
  const date = state.selectedDate;
  const entries = useMemo(() => state.diary.filter((e) => e.date === date), [state.diary, date]);

  const recs = useMemo(
    () =>
      computeRecommendations(
        entries,
        getFood,
        state.customFoods.map(customToFood),
        state.preferences.diet,
        state.preferences.exclusions,
      ),
    [entries, getFood, state.customFoods, state.preferences],
  );

  const weeklyCheckIn = useMemo(
    () =>
      computeWeeklySupplementCheckIn(
        state.diary,
        date,
        getFood,
        profile,
        state.preferences.diet,
        state.preferences.exclusions,
      ),
    [state.diary, date, getFood, profile, state.preferences],
  );

  const getChatContext = useCallback((): MikeChatContext => {
    const today = todayKey();
    const todayEntries = date === today ? entries : state.diary.filter((entry) => entry.date === today);
    const todayRecs = date === today ? recs : computeRecommendations(
      todayEntries, getFood, state.customFoods.map(customToFood), state.preferences.diet, state.preferences.exclusions,
    );
    return {
      foodNames: todayEntries.map((entry) => getFood(entry.foodId)?.name ?? entry.name),
      totals: computeTotals(todayEntries, getFood).totals,
      targets,
      lowNutrients: todayRecs.additions.map((addition) => addition.focusNutrient),
      weeklyPlanDay,
    };
  }, [date, entries, getFood, recs, state.customFoods, state.diary, state.preferences, targets, weeklyPlanDay]);

  const selectMode = (next: EatMode) => {
    if (next === "plan") setVisitedPlan(true);
    setMode(next);
  };

  const moveTab = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? "chat" : event.key === "End" ? "plan" : mode === "chat" ? "plan" : "chat";
    selectMode(next);
    tabs.current?.querySelector<HTMLButtonElement>(`[data-testid="eat-better-tab-${next}"]`)?.focus();
  };

  const beginPlanChat = (selection: WeeklyPlanChatSelection) => {
    planTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPlanSelection(selection);
    setMode("chat");
    dispatch({ type: "openMikeChat" });
  };

  const closePlanChat = () => {
    setPlanSelection(null);
    setMode("plan");
    requestAnimationFrame(() => {
      const trigger = planTrigger.current?.isConnected ? planTrigger.current : null;
      (trigger ?? tabs.current?.querySelector<HTMLButtonElement>('[data-testid="eat-better-tab-plan"]'))?.focus();
      planTrigger.current = null;
    });
  };

  const addToPlan = (evaluated: EvaluatedMealRecipe, cravingNote?: string) => {
    if (!planSelection || !planner || !weeklyPlanDay) return;
    const allowance = weeklyPlanDay.remainingKcal + (replacing?.kcal ?? 0);
    const valid = (!planSelection.replaceMealId || replacing?.meal === evaluated.recipe.meal)
      && evaluated.kcal <= Math.max(0, allowance)
      && !plannedDay?.meals.some((meal) => meal.recipeId === evaluated.recipe.id)
      && matchesRecipePreferences(evaluated.recipe, state.preferences.diet, state.preferences.exclusions);
    const updated = valid ? planner.addRecipeToDay({
      weekStartKey: planSelection.weekStartKey,
      dateKey: planSelection.dateKey,
      evaluated,
      replaceMealId: planSelection.replaceMealId,
      source: "mike-swap",
      cravingNote,
    }) : null;
    if (!updated) {
      dispatch({ type: "toast", toast: { kind: "info", message: "That meal can’t be added to the current plan. Ask Mike for another option." } });
      return;
    }
    const fit = dayCalorieFit(updated, targetKcal);
    if (planSelection.replaceMealId) {
      const replacement = updated.meals.find((meal) => meal.recipeId === evaluated.recipe.id);
      setPlanSelection({ ...planSelection, replaceMealId: replacement?.id });
    }
    dispatch({
      type: "toast",
      toast: { kind: "success", message: `Updated ${updated.label}’s meal plan · ${fit.plannedKcal.toLocaleString()} / ${targetKcal.toLocaleString()} kcal` },
    });
  };

  return (
    <>
      <h1 className="sr-only" tabIndex={-1}>Eat Better</h1>
      <div ref={tabs} className="mike-eat-modes" role="tablist" aria-label="Eat Better mode" data-testid="eat-better-mode-tabs" onKeyDown={moveTab}>
        {EAT_MODES.map(({ id, label }) => (
          <button key={id} type="button" role="tab" id={`${modeId}-${id}`}
            aria-selected={id === mode} aria-controls={`${modeId}-${id}-panel`}
            tabIndex={id === mode ? 0 : -1} data-testid={`eat-better-tab-${id}`}
            onClick={() => selectMode(id)}
          >{label}</button>
        ))}
      </div>
      <div role="tabpanel" id={`${modeId}-chat-panel`} aria-labelledby={`${modeId}-chat`} hidden={mode !== "chat"}>
        <MealIdeasSection profile={profile} getChatContext={getChatContext}
          plan={weeklyPlanDay ? { day: weeklyPlanDay, onAdd: addToPlan, onDone: closePlanChat } : undefined}
        />
        <div className="mike-eat-links" role="group" aria-label="Eat Better resources">
          <button type="button" className="text-link" onClick={() => dispatch({ type: "navigate", view: "education" })}>Vitamin guide</button>
          <button type="button" className="text-link" onClick={() => dispatch({ type: "navigate", view: "dailyPlan" })}>Today’s plan</button>
        </div>
        <WeeklySupplementSection checkIn={weeklyCheckIn} onOpenGuide={() => dispatch({ type: "navigate", view: "education" })} />
      </div>
      <div role="tabpanel" id={`${modeId}-plan-panel`} aria-labelledby={`${modeId}-plan`} hidden={mode !== "plan"}>
        {visitedPlan ? (
          <WeeklyMealPlanView
            onAskMike={beginPlanChat}
            onOpenPreferences={() => dispatch({ type: "navigate", view: "preferences" })}
            onLogMeal={logRecipe}
          />
        ) : null}
      </div>
    </>
  );
}

/** 7-day micronutrient check-in: shows quiet progress before Day 7, then unlocks
 *  food-first + evidence-based supplement form guidance when a micronutrient
 *  averages below 65% of the active reference across complete logged days. */
function WeeklySupplementSection({
  checkIn,
  onOpenGuide,
}: {
  checkIn: WeeklySupplementCheckIn;
  onOpenGuide: () => void;
}) {
  if (!checkIn.unlocked) {
    return (
      <section
        className="card mike-sup-checkin"
        aria-label="7-day micronutrient check-in"
        data-testid="weekly-supplement-progress"
      >
        <h2 className="mike-sup-title">7-day micronutrient check-in</h2>
        <p className="mike-sup-sub">{checkIn.loggedDays} of {checkIn.requiredDays} days logged</p>
      </section>
    );
  }

  return (
    <section
      className="mike-sup-section"
      aria-label="7-day micronutrient check-in"
      data-testid="weekly-supplement-suggestions"
    >
      <div className="mike-sup-section-head">
        <h2 className="mike-sup-title">7-day micronutrient check-in</h2>
        <p className="mike-sup-sub">
          Based on your past {checkIn.loggedDays} logged days with complete nutrient reporting.
        </p>
      </div>

      {!checkIn.hasSufficientData ? (
        <section className="card mike-sup-steady">
          <p className="strong">Not enough complete micronutrient data yet</p>
          <p className="card-body">
            Some packaged labels omit vitamins and minerals. Mike never guesses from blank rows — log whole USDA foods to unlock accurate 7-day gap checks.
          </p>
        </section>
      ) : checkIn.suggestions.length === 0 ? (
        <section className="card mike-sup-steady">
          <p className="strong">No consistent micronutrient shortfalls found</p>
          <p className="card-body">
            Across your last 7 logged days, your completely reported micronutrients averaged at or above 65% of your active reference. Keep building variety with whole foods.
          </p>
        </section>
      ) : (
        <>
          {checkIn.suggestions.map((item) => (
            <article
              key={item.nutrientId}
              className="card mike-sup-card"
              data-testid={`supplement-card-${item.nutrientId}`}
            >
              <div className="mike-sup-card-head">
                <h3 className="mike-sup-nutrient">{item.label}</h3>
                <span className="mike-sup-avg-pill">
                  7-day avg {item.averagePct}%
                </span>
              </div>
              <p className="mike-sup-metric">
                {formatNumber(item.averageAmount, item.unit)} / {formatNumber(item.referenceAmount, item.unit)} {item.unit} ({item.referenceLabel}) · Low on {item.daysLow} of {item.completeDays} days
              </p>
              <div className="mike-sup-bar-track" role="presentation">
                <span className="mike-sup-bar-fill" style={{ transform: `scaleX(${Math.max(0.05, Math.min(1, item.averagePct / 100))})` }} />
              </div>
              <p className="mike-sup-form">
                <strong>{item.foodFirstPriority ? "Approach:" : "Option to discuss:"}</strong> {item.supplementForm}
              </p>
              <p className="card-body">{item.practicalNote}</p>
              <p className="mike-sup-foods">
                <strong>Food-first sources:</strong> {item.foodExamples}.
              </p>
            </article>
          ))}
          <div className="mike-sup-disclaimer">
            <p className="card-body">
              Food first — general nutrition info, not medical advice. Check with your doctor or pharmacist before starting any supplement (especially iron, vitamin D, or if you take medications).
            </p>
            <button type="button" className="text-link" onClick={onOpenGuide}>
              Read Vitamin guide
            </button>
          </div>
        </>
      )}
    </section>
  );
}
