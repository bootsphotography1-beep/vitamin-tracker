import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useAppState } from "../state/AppStateContext";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { MealIdeasSection, useLogRecipe } from "./MealIdeasSection";
import { MikeChatPage, useMikeChatContext } from "./MikeChatPage";
import { WeeklyMealPlanView } from "./WeeklyMealPlanView";
import { useWeeklyMealPlanOptional } from "../state/WeeklyMealPlanContext";
import { dayCalorieFit, type WeeklyPlanChatSelection } from "../lib/weeklyMealPlan";
import { matchesRecipePreferences, type EvaluatedMealRecipe } from "../lib/mealRecipes";
import { mealIdeasEnabled, mikeMealPlanEnabled } from "../lib/mikeFeatures";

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
  const planEnabled = mikeMealPlanEnabled();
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
  // Only the weekly-plan chat (recipes flag) still opens the Ask Mike overlay.
  const getChatContext = useMikeChatContext(weeklyPlanDay);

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
      <h1 className="sr-only" tabIndex={-1}>Meals</h1>
      {planEnabled ? (
      <div ref={tabs} className="mike-eat-modes" role="tablist" aria-label="Meals view" data-testid="eat-better-mode-tabs" onKeyDown={moveTab}>
        {EAT_MODES.map(({ id, label }) => (
          <button key={id} type="button" role="tab" id={`${modeId}-${id}`}
            aria-selected={id === mode} aria-controls={`${modeId}-${id}-panel`}
            tabIndex={id === mode ? 0 : -1} data-testid={`eat-better-tab-${id}`}
            onClick={() => selectMode(id)}
          >{label}</button>
        ))}
      </div>
      ) : null}
      <div role={planEnabled ? "tabpanel" : undefined} id={`${modeId}-chat-panel`}
        aria-labelledby={planEnabled ? `${modeId}-chat` : undefined} hidden={planEnabled && mode !== "chat"}>
        {weeklyPlanDay && mealIdeasEnabled() ? (
          <MealIdeasSection profile={profile} getChatContext={getChatContext}
            plan={{ day: weeklyPlanDay, onAdd: addToPlan, onDone: closePlanChat }}
          />
        ) : (
          <MikeChatPage />
        )}
      </div>
      {planEnabled ? <div role="tabpanel" id={`${modeId}-plan-panel`} aria-labelledby={`${modeId}-plan`} hidden={mode !== "plan"}>
        {visitedPlan ? (
          <WeeklyMealPlanView
            onAskMike={beginPlanChat}
            onOpenPreferences={() => dispatch({ type: "navigate", view: "preferences" })}
            onLogMeal={logRecipe}
          />
        ) : null}
      </div> : null}
    </>
  );
}
