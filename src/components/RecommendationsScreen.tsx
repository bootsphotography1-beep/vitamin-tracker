import { useMemo } from "react";
import { useAppState } from "../state/AppStateContext";
import { useFoodResolver, customToFood } from "../lib/foods";
import { computeRecommendations } from "../lib/recommendations";
import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import { Button } from "./ui/Button";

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

  if (entries.length === 0) {
    return (
      <>
        <div className="screen-head">
          <p className="heading">A little more balance</p>
        </div>
        <p className="screen-sub">Simple additions to what you already eat.</p>
      <button type="button" className="text-link" onClick={() => dispatch({ type: "navigate", view: "education" })}>
        Vitamin guide
      </button>
        <PlanLinkCard />
        <section className="card empty-card">
          <p className="heading">Start with what you eat</p>
          <p className="card-body">
            Log a food to get suggestions that build on your day. An empty diary does not tell you your intake.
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
        <p className="heading">A little more balance</p>
        <button type="button" className="text-link" onClick={() => dispatch({ type: "navigate", view: "diary" })}>
          Today
        </button>
      </div>
      <p className="screen-sub">Simple additions to what you already eat.</p>
      <button type="button" className="text-link" onClick={() => dispatch({ type: "navigate", view: "education" })}>
        Vitamin guide
      </button>

      <PlanLinkCard />

      <div className="chip-row">
        {/* Read-only summary of the saved preferences. It is not a control —
            the adjacent "Edit preferences" chip is. */}
        <span className="chip chip-static chip-selected">{prefLabel}</span>
        <button type="button" className="chip" onClick={() => dispatch({ type: "navigate", view: "preferences" })}>
          Edit preferences
        </button>
      </div>

      {recs.additions.length === 0 && recs.swaps.length === 0 ? (
        <section className="card info-card">
          <p className="strong">Nothing to add right now</p>
          <p className="card-body">
            Either your logged foods cover the nutrients we can compare against, or there is not enough complete data yet to make a fair suggestion. Missing data is not treated as adequate intake.
          </p>
        </section>
      ) : (
        <>
          <p className="card-body muted-note">
            Based on comparatively low nutrients in your logged foods. Your full intake may be different.
          </p>
          {recs.additions.length > 0 && (
            <div className="chip-row" aria-label="Nutrient focus">
              {/* Labels, not controls: they report what the suggestions are
                  focused on and are not clickable. */}
              <span className="chip chip-static chip-selected">For today</span>
              {recs.additions.map((a) => (
                <span key={a.focusNutrient} className="chip chip-static">
                  {NUTRIENT_MAP[a.focusNutrient].label}
                </span>
              ))}
            </div>
          )}
        </>
      )}

      {recs.additions.map((a) => (
        <section key={`${a.focusNutrient}-${a.food.id}`} className="card rec-card" aria-label={`Food idea · ${NUTRIENT_MAP[a.focusNutrient].label}`}>
          <p className="card-kicker">A SIMPLE ADDITION</p>
          <div className="rec-title-row">
            <p className="rec-title">{a.food.name}</p>
            <span className="leaf-icon leaf-icon-sm" aria-hidden="true" />
          </div>
          <p className="rec-sub">
            {Math.round(a.grams)} g{a.food.qualifier ? ` · ${a.food.qualifier}` : ""}
          </p>
          <p className="contribution-chip">
            {NUTRIENT_MAP[a.focusNutrient].label} +{formatContribution(a.contribution, NUTRIENT_MAP[a.focusNutrient].unit)}
          </p>
          <p className="card-body">
            {rationale(a.focusNutrient)}
          </p>
          <Button onClick={() => dispatch({ type: "openPortion", target: { foodId: a.food.id, meal: "snacks", presetGrams: a.grams } })}>
            Choose portion
          </Button>
        </section>
      ))}

      {recs.swaps.map((s) => (
        <section key={s.title} className="card rec-card rec-card-swap" aria-label="Simple food swap">
          <p className="card-kicker">A SIMPLE SWAP</p>
          <p className="rec-title">{s.title}</p>
          <p className="card-body">{s.rationale}</p>
          <p className="card-body muted-note">Compare equal portions before logging.</p>
          <Button onClick={() => dispatch({ type: "openPortion", target: { foodId: s.to.id, meal: "snacks", presetGrams: s.grams } })}>
            Explore this swap
          </Button>
        </section>
      ))}

      <p className="micro-note">
        Food composition: USDA FoodData Central. General references: FDA Daily Values.
      </p>
    </>
  );
}

/** The v5 day plan lives under this tab. The card is a route, not a claim:
 *  nothing is sent and the plan is a preview. */
function PlanLinkCard() {
  const { dispatch } = useAppState();
  return (
    <section className="card card-v5 card-blue" aria-label="Your day, gently planned">
      <p className="switch-label tone-blue">Your day, gently planned</p>
      <p className="small-text">Today's food ideas, timed to your meals. Preview only — nothing is sent.</p>
      <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "dailyPlan" })}>
        See today's plan
      </Button>
    </section>
  );
}

function rationale(id: NutrientId): string {  const label = NUTRIENT_MAP[id].label;
  return `${label} is comparatively low in your diary so far. A serving adds ${label} on top of what you have logged.`;
}

function formatContribution(v: number, unit: string): string {
  const rounded = unit === "mcg" || unit === "mcg DFE" || v < 10 ? Math.round(v * 10) / 10 : Math.round(v);
  return `${rounded} ${unit}`;
}

function preferenceSummary(diet: string, exclusions: string[]): string {
  const parts: string[] = [];
  if (diet === "vegetarian") parts.push("Vegetarian");
  if (diet === "vegan") parts.push("Vegan");
  if (exclusions.length > 0) parts.push(exclusions.map((e) => EXCLUSION_LABELS[e] ?? e).join(", "));
  return parts.length > 0 ? parts.join(" · ") : "All foods";
}
