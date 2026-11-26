import { useCallback, useMemo } from "react";
import { useAppState } from "../state/AppStateContext";
import { useReminders } from "../state/ReminderContext";
import { useFoodResolver, customToFood } from "../lib/foods";
import { todayKey } from "../lib/dates";
import { computeTotals } from "../lib/nutrition";
import type { MikeChatContext } from "../lib/mikeChat";
import { computeRecommendations } from "../lib/recommendations";
import { computeWeeklySupplementCheckIn, type WeeklySupplementCheckIn } from "../lib/supplementSuggestions";
import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import { formatNumber } from "../lib/format";
import { activeTableLabel } from "./reference/referenceState";
import { useNutritionProfile } from "./reference/useNutritionProfile";
import { Button } from "./ui/Button";
import { MealIdeasSection } from "./MealIdeasSection";

const EXCLUSION_LABELS: Record<string, string> = {
  dairy: "Dairy",
  eggs: "Eggs",
  fish: "Fish",
  peanuts: "Peanuts",
  treeNuts: "Tree nuts",
  gluten: "Gluten",
};

/** Eat-better recommendations (design: 07 · Eat better / recommendations).
 *  Everything here is computed from the selected day's logged foods and the
 *  saved preferences; an empty diary shows no suggestions and no gap claims. */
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

  // Stable across unrelated renders so MealIdeasSection does not re-evaluate
  // all 16 recipes when a reminder or the week check-in changes.
  const focusNutrients = useMemo(
    () => recs.additions.map((a) => a.focusNutrient),
    [recs.additions],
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

  if (entries.length === 0) {
    return (
      <>
        <h1 className="sr-only" tabIndex={-1}>Recommendations</h1>
        <button type="button" className="mike-nt-open rec-guide-btn" onClick={() => dispatch({ type: "navigate", view: "education" })}>
          Vitamin guide
        </button>
        <PlanLinkCard />
        <MealIdeasSection profile={profile} focusNutrients={focusNutrients} getChatContext={getChatContext} />
        <WeeklySupplementSection checkIn={weeklyCheckIn} onOpenGuide={() => dispatch({ type: "navigate", view: "education" })} />
        <section className="card empty-card">
          <p className="heading">Start with what you eat</p>
          <p className="card-body">
            Log a food to get suggestions that build on your day.
          </p>
          <Button onClick={() => dispatch({ type: "openSearch" })}>Log a food</Button>
        </section>
      </>
    );
  }
  const prefLabel = preferenceSummary(state.preferences.diet, state.preferences.exclusions);

  return (
    <>
      <div className="screen-head">
        <h1 className="sr-only" tabIndex={-1}>Recommendations</h1>
        <button type="button" className="text-link" onClick={() => dispatch({ type: "navigate", view: "diary" })}>
          Open diary
        </button>
      </div>
      <button type="button" className="mike-nt-open rec-guide-btn" onClick={() => dispatch({ type: "navigate", view: "education" })}>
        Vitamin guide
      </button>

      <PlanLinkCard />

      <WeeklySupplementSection
        checkIn={weeklyCheckIn}
        onOpenGuide={() => dispatch({ type: "navigate", view: "education" })}
      />

      <div className="rec-pref-bar">
        <span className="rec-pref-summary">{prefLabel}</span>
        <button type="button" className="text-link rec-pref-edit" onClick={() => dispatch({ type: "navigate", view: "preferences" })}>
          Edit preferences
        </button>
      </div>

      {recs.additions.length === 0 && recs.swaps.length === 0 ? (
        <section className="card info-card">
          <p className="strong">No food suggestions for this log yet</p>
        </section>
      ) : (
        <>

          {recs.additions.length > 0 && (
            <p className="rec-focus-line" aria-label="Nutrient focus">
              Focusing today on{" "}
              <strong>{formatNaturalList(recs.additions.map((a) => NUTRIENT_MAP[a.focusNutrient].label))}</strong>
            </p>
          )}
        </>
      )}

      {recs.additions.map((a) => (
        <section key={`${a.focusNutrient}-${a.food.id}`} className="card rec-card" aria-label={`Food idea · ${NUTRIENT_MAP[a.focusNutrient].label}`}>
          <div className="rec-title-row">
            <p className="rec-title">{a.food.name}</p>
            <span className="leaf-icon leaf-icon-sm" aria-hidden="true" />
          </div>
          <p className="rec-sub">
            {Math.round(a.grams)} g{a.food.qualifier ? ` · ${a.food.qualifier}` : ""}
          </p>
          <p className="rec-gain">
            {NUTRIENT_MAP[a.focusNutrient].label} +{formatContribution(a.contribution, NUTRIENT_MAP[a.focusNutrient].unit)}
          </p>
          <p className="card-body">
            {rationale(a.focusNutrient)}
          </p>
          <Button variant="secondary" onClick={() => dispatch({ type: "openPortion", target: { foodId: a.food.id, meal: "snacks", presetGrams: a.grams } })}>
            Choose portion
          </Button>
        </section>
      ))}

      {recs.swaps.map((s) => (
        <section key={s.title} className="card rec-card rec-card-swap" aria-label="Simple food swap">
          <p className="rec-title">{s.title}</p>
          <p className="card-body">{s.rationale}</p>
          <Button variant="secondary" onClick={() => dispatch({ type: "openPortion", target: { foodId: s.to.id, meal: "snacks", presetGrams: s.grams } })}>
            Explore this swap
          </Button>
        </section>
      ))}

      <MealIdeasSection
        profile={profile}
        focusNutrients={focusNutrients}
        getChatContext={getChatContext}
      />

      <p className="micro-note">
        Food composition: USDA FoodData Central. References: {activeTableLabel(profile)}.
      </p>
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
        <div className="mike-sup-head">
          <div>
            <h2 className="mike-sup-title">7-day micronutrient check-in</h2>
            <p className="mike-sup-sub">
              {checkIn.loggedDays} of {checkIn.requiredDays} days logged toward personalized supplement ideas.
            </p>
          </div>
          <span className="mike-sup-count" aria-hidden="true">
            {checkIn.loggedDays}/{checkIn.requiredDays}
          </span>
        </div>
        <div
          className="mike-sup-dots"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={checkIn.requiredDays}
          aria-valuenow={checkIn.loggedDays}
          aria-label={`${checkIn.loggedDays} of ${checkIn.requiredDays} days logged toward 7-day check-in`}
        >
          {Array.from({ length: checkIn.requiredDays }, (_, i) => (
            <span key={i} className={`mike-sup-dot${i < checkIn.loggedDays ? " is-done" : ""}`} />
          ))}
        </div>
        <p className="mike-sup-note">
          At 7 days, Mike highlights steady vitamin gaps with food ideas and supplement options to ask your doctor about.
        </p>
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

/** The v5 day plan lives under this tab. The card is a route, not a claim:
 *  nothing is sent and the plan is a preview. */
function PlanLinkCard() {
  const { dispatch } = useAppState();
  const { schedule } = useReminders();
  const hasSchedule = Boolean(schedule && schedule.meals.length > 0);
  return (
    <section className="mike-plan-row" aria-label="Your day, gently planned">
      <div className="mike-plan-row-copy">
        <h2>{hasSchedule ? "Ideas for your day" : "Meal-time ideas"}</h2>
        <p className="small-text">
          {hasSchedule ? "See what might fit your next meal." : "Set your meal times to preview ideas for your day."}
        </p>
      </div>
      <button type="button" className="text-link mike-plan-row-link" onClick={() => dispatch({ type: "navigate", view: "dailyPlan" })}>
        See today's plan ›
      </button>
    </section>
  );
}

function formatNaturalList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

function rationale(id: NutrientId): string {
  const label = NUTRIENT_MAP[id].label;
  const lower = label.toLowerCase();
  const bVitamins: NutrientId[] = ["thiamin", "riboflavin", "niacin", "vitaminB6", "vitaminB12", "folateDfe", "pantothenicAcid", "biotin"];
  const fatSoluble: NutrientId[] = ["vitaminA", "vitaminD", "vitaminE", "vitaminK"];
  const minerals: NutrientId[] = ["calcium", "iron", "magnesium", "zinc", "potassium", "selenium", "phosphorus"];
  if (bVitamins.includes(id)) {
    return `A small portion adds ${label} that your day is currently short on.`;
  }
  if (fatSoluble.includes(id)) {
    return `${label} tends to come from richer foods; a serving helps round out the day.`;
  }
  if (minerals.includes(id)) {
    return `Adding ${/^[aeiou]/i.test(label) ? "an" : "a"} ${label}-containing food nudges this mineral closer to your target.`;
  }
  if (id === "fiber" || lower.includes("fiber")) {
    return `A little more ${label} from whole foods supports a balanced plate.`;
  }
  return `A serving adds ${label} on top of what you have logged.`;
}

function formatContribution(v: number, unit: string): string {
  const rounded = unit === "mcg" || unit === "mcg DFE" || v < 10 ? Math.round(v * 10) / 10 : Math.round(v);
  return `${rounded} ${unit}`;
}

function preferenceSummary(diet: string, exclusions: string[]): string {
  const parts: string[] = [];
  if (diet === "vegetarian") parts.push("Vegetarian");
  if (diet === "vegan") parts.push("Vegan");
  if (exclusions.length > 0) parts.push(`Excluding ${exclusions.map((e) => EXCLUSION_LABELS[e] ?? e).join(", ")}`);
  return parts.length > 0 ? parts.join(" · ") : "Showing all foods";
}
