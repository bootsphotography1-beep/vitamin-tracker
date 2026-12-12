import { useMemo } from "react";
import { useAppState } from "../state/AppStateContext";
import { useFoodResolver } from "../lib/foods";
import { computeWeeklySupplementCheckIn, type WeeklySupplementCheckIn } from "../lib/supplementSuggestions";
import { formatNumber } from "../lib/format";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { useNutrientNudgesOptional } from "../state/NutrientNudgeContext";

/** The "Vitamin guide" link plus the 7-day vitamin check, as shown at the
 *  bottom of Trends. Self-contained: it reads the diary and profile itself. */
export function WeeklySupplementSection() {
  const { state, dispatch } = useAppState();
  const { profile } = useNutritionProfile();
  const getFood = useFoodResolver(state.customFoods);
  const date = state.selectedDate;
  const openGuide = () => dispatch({ type: "navigate", view: "education" });
  const openGaps = useNutrientNudgesOptional()?.openGaps;

  const checkIn = useMemo(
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

  return (
    <>
      <div className="mike-eat-links" role="group" aria-label="Guides">
        <button type="button" className="text-link" onClick={openGuide}>Vitamin guide</button>
        {openGaps ? (
          <button type="button" className="text-link" data-testid="open-gaps" onClick={() => openGaps(null)}>Gaps this week</button>
        ) : null}
      </div>
      <WeeklySupplementCheckIn checkIn={checkIn} onOpenGuide={openGuide} />
    </>
  );
}

/** 7-day micronutrient check-in: shows quiet progress until 4 of the last 7
 *  days are logged, then food-first + supplement form guidance for any
 *  micronutrient the shared 7-day rule (lib/lowNutrients.ts) calls low. */
function WeeklySupplementCheckIn({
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
        aria-label="7-day vitamin check"
        data-testid="weekly-supplement-progress"
      >
        <h2 className="mike-sup-title">7-day vitamin check</h2>
        <p className="mike-sup-sub">{checkIn.loggedDays} of {checkIn.requiredDays} days logged this week</p>
      </section>
    );
  }

  return (
    <section
      className="mike-sup-section"
      aria-label="7-day vitamin check"
      data-testid="weekly-supplement-suggestions"
    >
      <div className="mike-sup-section-head">
        <h2 className="mike-sup-title">7-day vitamin check</h2>
        <p className="mike-sup-sub">
          Based on {checkIn.loggedDays} logged days in the last 7.
        </p>
      </div>

      {!checkIn.hasSufficientData ? (
        <section className="card mike-sup-steady">
          <p className="strong">Not enough vitamin data yet</p>
          <p className="card-body">
            Some packaged foods leave vitamins blank. Mike never guesses — log whole foods to unlock your 7-day vitamin check.
          </p>
        </section>
      ) : checkIn.suggestions.length === 0 ? (
        <section className="card mike-sup-steady">
          <p className="strong">Your vitamins look steady</p>
          <p className="card-body">
            Over the last 7 days, none of your tracked vitamins and minerals ran low.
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
