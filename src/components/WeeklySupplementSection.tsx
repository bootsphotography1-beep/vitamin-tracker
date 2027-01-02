import { useMemo } from "react";
import { useAppState } from "../state/AppStateContext";
import { useFoodResolver } from "../lib/foods";
import { computeWeeklySupplementCheckIn, type WeeklySupplementCheckIn } from "../lib/supplementSuggestions";
import { formatNumber } from "../lib/format";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { useT } from "../i18n";
import { useNutrientNudgesOptional } from "../state/NutrientNudgeContext";

/** The "Vitamin guide" link plus the 7-day vitamin check, as shown at the
 *  bottom of Trends. Self-contained: it reads the diary and profile itself. */
export function WeeklySupplementSection() {
  const t = useT();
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
    [state.diary, date, getFood, profile, state.preferences, t],
  );

  return (
    <>
      <div className="mike-eat-links" role="group" aria-label={t("Guides")}>
        <button type="button" className="text-link" onClick={openGuide}>{t("Vitamin guide")}</button>
        {openGaps ? (
          <button type="button" className="text-link" data-testid="open-gaps" onClick={() => openGaps(null)}>{t("Gaps this week")}</button>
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
  const t = useT();
  if (!checkIn.unlocked) {
    return (
      <section
        className="card mike-sup-checkin"
        aria-label={t("7-day vitamin check")}
        data-testid="weekly-supplement-progress"
      >
        <h2 className="mike-sup-title">{t("7-day vitamin check")}</h2>
        <p className="mike-sup-sub">{t("{logged} of {required} days logged this week", { logged: checkIn.loggedDays, required: checkIn.requiredDays })}</p>
      </section>
    );
  }

  return (
    <section
      className="mike-sup-section"
      aria-label={t("7-day vitamin check")}
      data-testid="weekly-supplement-suggestions"
    >
      <div className="mike-sup-section-head">
        <h2 className="mike-sup-title">{t("7-day vitamin check")}</h2>
        <p className="mike-sup-sub">
          {t("Based on {logged} logged days in the last 7.", { logged: checkIn.loggedDays })}
        </p>
      </div>

      {!checkIn.hasSufficientData ? (
        <section className="card mike-sup-steady">
          <p className="strong">{t("Not enough vitamin data yet")}</p>
          <p className="card-body">
            {t("Some packaged foods leave vitamins blank. Mike never guesses — log whole foods to unlock your 7-day vitamin check.")}
          </p>
        </section>
      ) : checkIn.suggestions.length === 0 ? (
        <section className="card mike-sup-steady">
          <p className="strong">{t("Your vitamins look steady")}</p>
          <p className="card-body">
            {t("Over the last 7 days, none of your tracked vitamins and minerals ran low.")}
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
                <h3 className="mike-sup-nutrient">{t(item.label)}</h3>
                <span className="mike-sup-avg-pill">
                  {t("7-day avg {pct}%", { pct: item.averagePct })}
                </span>
              </div>
              <p className="mike-sup-metric">
                {t("{avg} / {ref} {unit} ({refLabel}) · Low on {daysLow} of {completeDays} days", {
                  avg: formatNumber(item.averageAmount, item.unit),
                  ref: formatNumber(item.referenceAmount, item.unit),
                  unit: item.unit,
                  refLabel: item.referenceLabel,
                  daysLow: item.daysLow,
                  completeDays: item.completeDays,
                })}
              </p>
              <div className="mike-sup-bar-track" role="presentation">
                <span className="mike-sup-bar-fill dth-end" style={{ transform: `translateX(${Math.max(5, Math.min(100, item.averagePct)) - 100}%)` }} />
              </div>
              <p className="mike-sup-form">
                <strong>{item.foodFirstPriority ? t("Approach:") : t("Option to discuss:")}</strong> {item.supplementForm}
              </p>
              <p className="card-body">{item.practicalNote}</p>
              <p className="mike-sup-foods">
                <strong>{t("Food-first sources:")}</strong> {item.foodExamples}.
              </p>
            </article>
          ))}
          <div className="mike-sup-disclaimer">
            <p className="card-body">
              {t("Food first — general nutrition info, not medical advice. Check with your doctor or pharmacist before starting any supplement (especially iron, vitamin D, or if you take medications).")}
            </p>
            <button type="button" className="text-link" onClick={onOpenGuide}>
              {t("Read Vitamin guide")}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
