import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useWeeklyMealPlanOptional } from "../state/WeeklyMealPlanContext";
import { labelMeal, useAppState } from "../state/AppStateContext";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { addDays } from "../lib/dates";
import { EXCLUSION_LABELS } from "../lib/allergens";
import type { EvaluatedMealRecipe } from "../lib/mealRecipes";
import {
  PLAN_WEEKDAYS,
  buildEmptyWeek,
  computeWeeklyGroceryList,
  dayCalorieFit,
  filterEvaluatedRecipes,
  getWeekStartKey,
  type PlannedDay,
  type WeekdayIndex,
  type WeeklyPlanChatSelection,
} from "../lib/weeklyMealPlan";
import { FieldIcon } from "./ui/FieldIcon";
import "../styles/mike-meal-plan.css";

interface Props {
  onAskMike(selection: WeeklyPlanChatSelection): void;
  onOpenPreferences(): void;
  onLogMeal(recipe: EvaluatedMealRecipe, dateKey: string): void;
}

type Sheet = "schedule" | "grocery" | { day: PlannedDay };
const SUNDAY_FIRST = [6, 0, 1, 2, 3, 4, 5] as const;
const SHORT_DATE = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

function shortDate(key: string) {
  return SHORT_DATE.format(new Date(`${key}T12:00:00`));
}

function PlannerSheet({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const node = dialog.current;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (node?.showModal) node.showModal();
    else node?.setAttribute("open", "");
    node?.querySelector("button")?.focus();
    return () => {
      if (node?.open && node.close) node.close();
      trigger?.focus();
    };
  }, []);

  return createPortal(
    <dialog ref={dialog} className="mmp-sheet" aria-labelledby={titleId} aria-modal="true"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
    >
      <header>
        <h3 id={titleId}>{title}</h3>
        <button type="button" className="mmp-icon-button" aria-label="Close" onClick={onClose}>
          <FieldIcon name="close" />
        </button>
      </header>
      {children}
    </dialog>,
    document.body,
  );
}

export function WeeklyMealPlanView({ onAskMike, onOpenPreferences, onLogMeal }: Props) {
  const planner = useWeeklyMealPlanOptional();
  const { state: { preferences: { diet, exclusions } } } = useAppState();
  const { profile, targets } = useNutritionProfile();
  const [offset, setOffset] = useState<0 | 1>(0);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const weekStartKey = getWeekStartKey(offset);
  const weekEndKey = addDays(weekStartKey, 6);
  const storedDays = planner?.state.weeks[weekStartKey];
  const groceries = useMemo(() => computeWeeklyGroceryList(storedDays ?? []), [storedDays]);
  const recipes = useMemo(() => filterEvaluatedRecipes(diet, exclusions, profile), [diet, exclusions, profile]);
  if (!planner) return null;

  const { schedule, checkedGroceries } = planner.state;
  const targetKcal = targets?.energy ?? 2000;
  const plannedDays = storedDays ?? buildEmptyWeek(weekStartKey, schedule.preferredDays);
  const hasMeals = plannedDays.some(({ meals }) => meals.length > 0);
  const changeWeek = (next: 0 | 1) => {
    setOffset(next);
    setNotice(null);
  };
  const closeSheet = () => setSheet(null);
  const groceryKey = (foodId: string) => `${weekStartKey}|${foodId}`;

  return (
    <section className="mike-meal-plan" data-testid="weekly-meal-plan">
      <header className="mmp-header">
        <h2>My Meal Plan</h2>
        <div className="mmp-header-actions">
          <button type="button" className="mmp-preferences" data-testid="meal-plan-preferences-btn"
            onClick={() => setSheet("schedule")}
          >Preferences</button>
          <button type="button" className="mmp-grocery" data-testid="meal-plan-grocery-btn"
            aria-label={`Weekly grocery list, ${groceries.totalCount} ingredients`} onClick={() => setSheet("grocery")}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
            >
              <path d="M3 4h2l2.5 11h11L21 7H6" />
              <circle cx="9" cy="20" r="1" /><circle cx="18" cy="20" r="1" />
            </svg>
            {groceries.totalCount}
          </button>
        </div>
      </header>

      <nav className="mmp-week" aria-label="Choose week">
        <button type="button" className="mmp-icon-button mmp-prev" aria-label="Previous week"
          data-testid="meal-plan-prev-week" onClick={() => changeWeek(0)} disabled={offset === 0}
        ><FieldIcon name="arrow" /></button>
        <div aria-live="polite">
          <strong>{offset === 0 ? "This Week" : "Next Week"}</strong>
          <span>{shortDate(weekStartKey)} – {shortDate(weekEndKey)}</span>
        </div>
        <button type="button" className="mmp-icon-button" aria-label="Next week"
          data-testid="meal-plan-next-week" onClick={() => changeWeek(1)} disabled={offset === 1}
        ><FieldIcon name="arrow" /></button>
      </nav>

      <section className="mmp-controls">
        <h3>Ready to plan this week?</h3>
        <p>{targetKcal.toLocaleString()} kcal/day · {schedule.autoGenerateEnabled
          ? `Auto-plans every ${PLAN_WEEKDAYS[schedule.cadenceDay]}` : "Auto-planning off"}</p>
        <div className="mmp-days" role="group" aria-label="Days to plan">
          {PLAN_WEEKDAYS.map((day, index) => {
            const weekday = index as WeekdayIndex;
            const selected = schedule.preferredDays.includes(weekday);
            return (
              <button type="button" key={day} aria-label={day} aria-pressed={selected}
                data-testid={`meal-plan-day-toggle-${index}`}
                onClick={() => planner.setSchedule({
                  ...schedule,
                  preferredDays: selected
                    ? schedule.preferredDays.filter((value) => value !== weekday)
                    : [...schedule.preferredDays, weekday],
                })}
              ><span aria-hidden="true">{day[0]}</span></button>
            );
          })}
        </div>
        <button type="button" className="mmp-primary" data-testid="meal-plan-generate-btn"
          onClick={() => setNotice(planner.generateWeek(weekStartKey))}
        >{hasMeals ? "Regenerate week" : offset === 0 ? "Generate this week" : "Generate next week"}</button>
        {notice ? <p className="mmp-notice" role="status">{notice}</p> : null}
      </section>

      {plannedDays.map((day) => {
        const fit = dayCalorieFit(day, targetKcal);
        const selection = {
          weekStartKey, dateKey: day.dateKey, dayLabel: day.label,
          targetKcal, plannedKcal: fit.plannedKcal, remainingKcal: fit.remainingKcal,
        };
        return (
          <article key={day.dateKey} className="mmp-day" data-testid={`meal-plan-day-${day.dateKey}`}>
            <div className="mmp-dayhead">
              <div>
                <h3>{day.label}</h3>
                <time dateTime={day.dateKey}>{shortDate(day.dateKey)}</time>
                {day.meals.length > 0 ? (
                  <small className={`mmp-fit is-${fit.status}`}>
                    {fit.plannedKcal.toLocaleString()} / {targetKcal.toLocaleString()} kcal · {fit.protein} g protein
                  </small>
                ) : null}
              </div>
              <div className="mmp-actions">
                <button type="button" className="mmp-tell-mike" data-testid={`meal-plan-ask-mike-${day.dateKey}`}
                  onClick={() => onAskMike(selection)}
                >Tell Mike</button>
                <button type="button" data-testid={`meal-plan-add-${day.dateKey}`}
                  onClick={() => setSheet({ day })}
                >+ Add</button>
              </div>
            </div>
            {day.meals.map((meal) => {
              const evaluated = recipes.find(({ recipe }) => recipe.id === meal.recipeId);
              if (!evaluated) return null;
              return (
                <div key={meal.id} className="mmp-meal">
                  <div className="mmp-meal-summary">
                    <img src={meal.image} width={48} height={48} loading="lazy" decoding="async" alt="" />
                    <div className="mmp-mealcopy">
                      <small>{labelMeal(meal.meal)}</small>
                      <strong>{meal.title}</strong>
                      <span>{meal.kcal} kcal · {meal.protein} g protein</span>
                    </div>
                  </div>
                  <div className="mmp-actions">
                    <button type="button" onClick={() => onLogMeal(evaluated, day.dateKey)}
                      aria-label={`Log ${meal.title} on ${day.label}`}
                    >Log</button>
                    <button type="button" onClick={() => onAskMike({
                      ...selection, mealSlot: meal.meal, replaceMealId: meal.id, replaceTitle: meal.title, replaceKcal: meal.kcal,
                    })}>Swap with Mike</button>
                    <button type="button" className="mmp-icon-button" aria-label={`Remove ${meal.title}`}
                      onClick={() => planner.removeMeal(weekStartKey, day.dateKey, meal.id)}
                    ><FieldIcon name="close" /></button>
                  </div>
                </div>
              );
            })}
          </article>
        );
      })}

      {sheet === "schedule" ? (
        <PlannerSheet title="Meal plan preferences" onClose={closeSheet}>
          <label className="mmp-check">
            <input type="checkbox" checked={schedule.autoGenerateEnabled}
              onChange={({ target }) => planner.setSchedule({ ...schedule, autoGenerateEnabled: target.checked })}
            />
            Auto-generate the upcoming week
          </label>
          <label className="mmp-cadence">
            Plan every
            <select value={schedule.cadenceDay} disabled={!schedule.autoGenerateEnabled}
              onChange={({ target }) => planner.setSchedule({ ...schedule, cadenceDay: Number(target.value) as WeekdayIndex })}
            >
              {SUNDAY_FIRST.map((weekday) => <option key={weekday} value={weekday}>{PLAN_WEEKDAYS[weekday]}</option>)}
            </select>
          </label>
          <p>
            {diet === "none" ? "Any eating pattern" : diet === "vegan" ? "Vegan" : "Vegetarian"}
            {" · "}{exclusions.length ? exclusions.map((tag) => EXCLUSION_LABELS[tag]).join(", ") : "No food exclusions"}
          </p>
          <button type="button" className="mmp-preferences" onClick={() => { closeSheet(); onOpenPreferences(); }}>
            Edit eating preferences in You
          </button>
        </PlannerSheet>
      ) : null}

      {sheet === "grocery" ? (
        <PlannerSheet title="Weekly Grocery List" onClose={closeSheet}>
          {groceries.items.length === 0 ? <p>Add meals to see the ingredients for this week.</p> : null}
          {groceries.items.map(({ foodId, label, grams }) => (
            <label key={foodId} className="mmp-check">
              <input type="checkbox" checked={Boolean(checkedGroceries[groceryKey(foodId)])}
                onChange={({ target }) => planner.setGroceryChecked(groceryKey(foodId), target.checked)}
              />
              <span>{label} · {grams.toLocaleString(undefined, { maximumFractionDigits: 2 })} g</span>
            </label>
          ))}
          {groceries.items.length > 0 ? (
            <button type="button" className="mmp-preferences" onClick={() => planner.clearGroceryChecks(weekStartKey)}>Clear checks</button>
          ) : null}
        </PlannerSheet>
      ) : null}

      {sheet && typeof sheet === "object" ? (
        <PlannerSheet title={`Add a meal to ${sheet.day.label}`} onClose={closeSheet}>
          {recipes.length === 0 ? <p>No verified recipes match your preferences.</p> : null}
          {recipes.map((evaluated) => (
            <button type="button" className="mmp-recipe" key={evaluated.recipe.id}
              disabled={sheet.day.meals.some((meal) => meal.recipeId === evaluated.recipe.id)}
              onClick={() => {
                if (planner.addRecipeToDay({ weekStartKey, dateKey: sheet.day.dateKey, evaluated })) closeSheet();
              }}
            >
              {evaluated.recipe.title}
              <span>{evaluated.kcal} kcal · {evaluated.protein} g protein</span>
            </button>
          ))}
        </PlannerSheet>
      ) : null}
    </section>
  );
}
