import { useMemo } from "react";
import { useAppState } from "../state/AppStateContext";
import { useFoodResolver, customToFood } from "../lib/foods";
import { computeRecommendations } from "../lib/recommendations";
import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import { activeTableLabel } from "./reference/referenceState";
import { useNutritionProfile } from "./reference/useNutritionProfile";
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
  const { profile } = useNutritionProfile();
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
          <h1 className="heading" tabIndex={-1}>A little more balance</h1>
        </div>
        <p className="screen-sub">Simple additions to what you already eat.</p>
      <button type="button" className="text-link rec-guide-link" onClick={() => dispatch({ type: "navigate", view: "education" })}>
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
        <h1 className="heading" tabIndex={-1}>A little more balance</h1>
        <button type="button" className="text-link" onClick={() => dispatch({ type: "navigate", view: "diary" })}>
          Today
        </button>
      </div>
      <p className="screen-sub">Simple additions to what you already eat.</p>
      <button type="button" className="text-link rec-guide-link" onClick={() => dispatch({ type: "navigate", view: "education" })}>
        Vitamin guide
      </button>

      <PlanLinkCard />

      <div className="rec-pref-bar">
        <span className="rec-pref-summary">{prefLabel}</span>
        <button type="button" className="text-link rec-pref-edit" onClick={() => dispatch({ type: "navigate", view: "preferences" })}>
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
            <p className="rec-focus-line" aria-label="Nutrient focus">
              Focusing today on{" "}
              <strong>{recs.additions.map((a) => NUTRIENT_MAP[a.focusNutrient].label).join(", ")}</strong>
            </p>
          )}
        </>
      )}

      {recs.additions.map((a) => (
        <section key={`${a.focusNutrient}-${a.food.id}`} className="card rec-card" aria-label={`Food idea · ${NUTRIENT_MAP[a.focusNutrient].label}`}>
          <p className="rec-eyebrow">A simple addition</p>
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
          <p className="rec-eyebrow">A simple swap</p>
          <p className="rec-title">{s.title}</p>
          <p className="card-body">{s.rationale}</p>
          <p className="card-body muted-note">Compare equal portions before logging.</p>
          <Button variant="secondary" onClick={() => dispatch({ type: "openPortion", target: { foodId: s.to.id, meal: "snacks", presetGrams: s.grams } })}>
            Explore this swap
          </Button>
        </section>
      ))}

      <p className="micro-note">
        Food composition: USDA FoodData Central. References: {activeTableLabel(profile)}.
      </p>
    </>
  );
}

/** The v5 day plan lives under this tab. The card is a route, not a claim:
 *  nothing is sent and the plan is a preview. */
function PlanLinkCard() {
  const { dispatch } = useAppState();
  return (
    <section className="mike-plan-row" aria-label="Your day, gently planned">
      <div className="mike-plan-row-copy">
        <h2>Ideas for your day</h2>
        <p className="small-text">See what might fit your next meal.</p>
      </div>
      <button type="button" className="text-link mike-plan-row-link" onClick={() => dispatch({ type: "navigate", view: "dailyPlan" })}>
        See today's plan ›
      </button>
    </section>
  );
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
