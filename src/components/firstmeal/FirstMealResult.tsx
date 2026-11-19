import { useState } from "react";
import { rewardMatches, useAppState } from "../../state/AppStateContext";
import type { FirstMealApi } from "../../state/useFirstMeal";
import { formatNumber } from "../../lib/format";
import { MikeStage } from "../motion/MikeStage";
import { mealTitle, savedCountLabel } from "./firstMealFormat";

export interface FirstMealResultProps {
  api: FirstMealApi;
  /** Leave the walkthrough and open the diary. */
  onExit: () => string | null;
  /** Open the day's nutrients. */
  onSeeNutrients: () => string | null;
  /** Open optional meal reminder settings. */
  onSetReminders: () => string | null;
}

/** The saved result (design: Lunch logged).
 *
 *  The result is only ever shown AFTER the storage write succeeded. It
 *  reports THIS batch — its foods and the nutrients they carried — and
 *  offers the exact undo.
 *
 *  The celebration belongs to the save that just happened: Mike bounces
 *  once and the paper flecks burst. Reopening a previously saved result
 *  shows the resting pose and the saved details, with no replay. */
export function FirstMealResult({ api, onExit, onSeeNutrients, onSetReminders }: FirstMealResultProps) {
  const { state } = useAppState();
  const result = api.result();
  const [error, setError] = useState<string | null>(null);
  const receipt = api.firstMeal?.receipt ?? null;
  const celebrates =
    state.logReward?.kind === "first-meal" &&
    rewardMatches(state.logReward, receipt?.entryIds ?? []);

  if (!result) {
    return (
      <div className="fm-inner" data-testid="fm-result">
        <p className="fm-wordmark">mike</p>
        <div className="fm-result-stage">
          <MikeStage size="success" pose="rest" />
        </div>
        <h1 className="fm-title">Meal logged.</h1>
        <p className="fm-body">Your foods are in your diary.</p>
        {error ? <p className="fm-error" role="alert">{error}</p> : null}
        <button type="button" className="mike-button mike-button-full" onClick={() => setError(onExit())}>
          Open diary
        </button>
      </div>
    );
  }

  const energy = result.totals.energy.sum;
  const protein = result.totals.protein.sum;
  const fiber = result.totals.fiber.sum;
  const partial = Object.values(result.totals).some((t) => t.coverage === "partial");

  const undo = () => {
    const outcome = api.undo();
    if (!outcome.ok) {
      setError(outcome.error ?? "That meal couldn't be removed.");
      return;
    }
    setError(onExit());
  };

  return (
    <div className="fm-inner" data-testid="fm-result">
      <p className="fm-wordmark">mike</p>
      <div className="fm-result-stage">
        <MikeStage size="success" pose={celebrates ? "celebrate" : "rest"} />
      </div>
      <h1 className="fm-title">{mealTitle(result.meal)} logged.</h1>
      <p className="fm-body">{savedCountLabel(result.savedCount)}</p>

      <div className="fm-card">
        <p className="strong">From this {mealTitle(result.meal).toLowerCase()}</p>
        <div className="mike-macros">
          <div className="mike-macro">
            <p className="mike-macro-value">{energy == null ? "—" : `${Math.round(energy)} kcal`}</p>
            <p className="mike-macro-label">Energy</p>
          </div>
          <div className="mike-macro">
            <p className="mike-macro-value">
              {protein == null ? "—" : `${formatNumber(protein, "g")} g`}
            </p>
            <p className="mike-macro-label">Protein</p>
          </div>
          <div className="mike-macro">
            <p className="mike-macro-value">
              {fiber == null ? "—" : `${formatNumber(fiber, "g")} g`}
            </p>
            <p className="mike-macro-label">Fiber</p>
          </div>
        </div>
      </div>

      {result.anyNutrientKnown ? null : (
        <div className="fm-card fm-card-soft" data-testid="fm-no-nutrients">
          <p className="strong">Nutrient details unavailable</p>
          <p className="card-body">This food has no reported nutrient amounts.</p>
        </div>
      )}

      {partial ? (
        <div className="fm-card fm-card-soft" data-testid="fm-partial-nutrients">
          <p className="strong">Partial nutrient totals</p>
          <p className="card-body">Some foods do not report every nutrient.</p>
        </div>
      ) : null}

      {error ? (
        <p className="fm-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="fm-actions">
        <button type="button" className="mike-button mike-button-full" onClick={() => setError(onExit())}>
          Open diary
        </button>
        <button type="button" className="mike-button mike-button-full mike-button-quiet" onClick={() => setError(onSeeNutrients())}>
          See all nutrients
        </button>
        <button type="button" className="mike-button mike-button-full mike-button-quiet" data-testid="fm-undo" onClick={undo}>
          Undo meal
        </button>
      </div>

      <div className="fm-card fm-card-soft">
        <p className="strong">Meal reminders</p>
        <p className="card-body">You can add a schedule whenever you are ready.</p>
        <button type="button" className="mike-button mike-button-quiet" onClick={() => setError(onSetReminders())}>
          Set up reminders
        </button>
      </div>
    </div>
  );
}
