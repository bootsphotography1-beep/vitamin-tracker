import { useMemo } from "react";
import { useAppState } from "../state/AppStateContext";
import { useReminders } from "../state/ReminderContext";
import {
  contributionChip,
  formatAmount,
  ideaHeading,
  nutrientLabelLower,
  referenceSentence,
  servingText,
  stageLabel,
} from "../lib/planCopy";
import { NUTRIENT_MAP } from "../data/nutrients";
import { Button } from "./ui/Button";
import { FieldIcon } from "./ui/FieldIcon";
import { PlanStateCard } from "./PlanStateCard";

/** For your next meal (v5 context: light/dark mealIdea).
 *
 *  Choosing a portion opens the EXISTING portion flow — nothing is ever
 *  marked as eaten automatically. "Another food idea" moves to a different
 *  valid candidate; when the pool runs out it says so instead of repeating
 *  a food or inventing one. */
export function MealIdeaScreen() {
  const { state, dispatch } = useAppState();
  const { plan, snooze, skip, nextCandidate } = useReminders();

  const opportunity = useMemo(
    () => plan.opportunities.find((o) => o.occurrence.occurrenceKey === state.mealIdeaKey) ?? null,
    [plan.opportunities, state.mealIdeaKey],
  );

  if (!opportunity || !opportunity.candidate) {
    return (
      <>
        <div className="screen-head">
          <h1 className="heading" tabIndex={-1}>For your next meal</h1>
          <button
            type="button"
            className="mike-close-btn"
            aria-label="Close"
            onClick={() => dispatch({ type: "closeMealIdea" })}
          >
            <FieldIcon name="close" size={18} />
          </button>
        </div>
        <PlanStateCard tone="soft" title="This idea is not available right now">
          <p className="state-card-body">
            It may have been skipped, it may already be logged, or the plan may have moved on. You can still explore
            foods in Mike.
          </p>
          <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "dailyPlan" })}>
            Back to your day
          </Button>
        </PlanStateCard>
      </>
    );
  }

  const candidate = opportunity.candidate;
  const { occurrence } = opportunity;
  const source = candidate.source === "usda" ? "USDA FoodData Central" : "Nutrition label · entered by you";
  const amountText = `${formatAmount(candidate.contribution)} ${NUTRIENT_MAP[candidate.focusNutrient].unit} ${nutrientLabelLower(candidate.focusNutrient)}`;

  const onChoosePortion = () => {
    dispatch({
      type: "openPortion",
      target: { foodId: candidate.foodId, meal: occurrence.slot, presetGrams: candidate.grams },
    });
  };

  const onAnotherIdea = () => {
    const result = nextCandidate(opportunity);
    dispatch({
      type: "toast",
      toast: { kind: result.ok ? "info" : "error", message: result.message },
    });
  };

  const onSkip = () => {
    const result = skip(opportunity);
    dispatch({ type: "toast", toast: { kind: "info", message: result.message } });
    dispatch({ type: "closeMealIdea" });
  };

  const onSnooze = () => {
    const result = snooze(opportunity);
    dispatch({
      type: "toast",
      toast: { kind: result.ok ? "success" : "error", message: result.message },
    });
  };

  // The snooze state comes from the ledger, never from a time difference:
  // the lead time alone would make every idea look snoozed.
  const snoozed = occurrence.snoozed;

  return (
    <>
      <div className="screen-head">
        <h1 className="heading" tabIndex={-1}>For your next meal</h1>
        <button
          type="button"
          className="mike-close-btn"
          aria-label="Close"
          onClick={() => dispatch({ type: "closeMealIdea" })}
        >
          <FieldIcon name="close" size={18} />
        </button>
      </div>
      <p className="screen-sub">
        {`${occurrence.mealName} · ${occurrence.localTime} · Food idea preview`}
      </p>

      <section className="card card-v5 card-amber" aria-label="Food idea">
        <p className="rhythm-label tone-amber">{stageLabel(occurrence.stage)}</p>
        <p className="opportunity-title">{ideaHeading(opportunity)}</p>
        <p className="opportunity-body">{servingText(candidate, true)}</p>
        <p className="opportunity-title tone-amber">{contributionChip(candidate)}</p>
        <p className="opportunity-note">
          {`${referenceSentence(candidate)} This is what the portion contributes.`}
        </p>
        <Button onClick={onChoosePortion}>Choose portion</Button>
        <Button variant="secondary" onClick={onAnotherIdea}>
          Another food idea
        </Button>
      </section>

      <section className="card card-v5 card-blue" aria-label="Why this food">
        <p className="switch-label tone-blue">Why this food?</p>
        <p className="small-text">
          {`A familiar portion that adds ${amountText} to your logged day. Suggestions adapt to your food preferences.`}
        </p>
      </section>

      <p className="micro-note">
        A food log estimates intake. It does not show a vitamin deficiency or mean you need a supplement.
      </p>

      <Button variant="secondary" onClick={onSkip}>
        Skip this meal reminder
      </Button>
      <Button variant="secondary" onClick={onSnooze}>
        Snooze 15 minutes
      </Button>
      {snoozed ? (
        <p className="micro-note">This idea is snoozed until {occurrence.snoozeUntilLocalTime}.</p>
      ) : null}

      <p className="micro-note">
        {`Source: ${source}${candidate.fdcId ? ` · FDC ${candidate.fdcId}` : ""}`}
      </p>

      <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "timing" })}>
        Food and supplement timing
      </Button>
    </>
  );
}
