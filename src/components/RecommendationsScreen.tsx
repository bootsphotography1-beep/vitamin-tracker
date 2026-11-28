import { useCallback, useMemo } from "react";
import { useAppState } from "../state/AppStateContext";
import { useFoodResolver, customToFood } from "../lib/foods";
import { todayKey } from "../lib/dates";
import { computeTotals } from "../lib/nutrition";
import type { MikeChatContext } from "../lib/mikeChat";
import { computeRecommendations } from "../lib/recommendations";
import { computeWeeklySupplementCheckIn, type WeeklySupplementCheckIn } from "../lib/supplementSuggestions";
import { formatNumber } from "../lib/format";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { MealIdeasSection } from "./MealIdeasSection";

export function RecommendationsScreen() {
  const { state, dispatch } = useAppState();
  const { profile, targets } = useNutritionProfile();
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
    };
  }, [date, entries, getFood, recs, state.customFoods, state.diary, state.preferences, targets]);

  return (
    <>
      <h1 className="sr-only" tabIndex={-1}>Eat Better</h1>
      <MealIdeasSection profile={profile} getChatContext={getChatContext} />
      <div className="mike-eat-links" role="group" aria-label="Eat Better resources">
        <button type="button" className="text-link" onClick={() => dispatch({ type: "navigate", view: "education" })}>Vitamin guide</button>
        <button type="button" className="text-link" onClick={() => dispatch({ type: "navigate", view: "dailyPlan" })}>Today’s plan</button>
      </div>
      <WeeklySupplementSection checkIn={weeklyCheckIn} onOpenGuide={() => dispatch({ type: "navigate", view: "education" })} />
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
