import { useState } from "react";
import { useAuth } from "../../state/AuthContext";
import { rewardMatches, useAppState } from "../../state/AppStateContext";
import type { FirstMealApi } from "../../state/useFirstMeal";
import { formatNumber } from "../../lib/format";
import { MikeStage } from "../motion/MikeStage";
import { MikeWordmark } from "../motion/MikeWordmark";
import { UndoSavedMeal } from "../UndoSavedMeal";
import { fromThisMealLabel, mealTitle, savedCountLabel, undoRemovalAnnouncement } from "./firstMealFormat";

export interface FirstMealResultProps {
  api: FirstMealApi;
  /** Leave the walkthrough and open the diary. */
  onExit: () => string | null;
  /** Open the day's nutrients. */
  onSeeNutrients: () => string | null;
  /** Opt-in jump to the logged meal. The default "Open diary" lands at the
   *  TOP so Daily Nutrients is the first thing seen; this is the deliberate,
   *  separate choice to scroll down to the saved food. */
  onJumpToMeal: () => string | null;
  /** First-run onboarding: offer creating a free account, keeping the meal. */
  onCreateAccount?: () => void;
  /** Skip optional onboarding sign-up and go straight to Today. */
  onSkipAccount?: () => string | null;
}

/** The saved result (design: Lunch logged).
 *
 *  The result is only ever shown AFTER the storage write succeeded. It
 *  reports THIS batch — its foods and the nutrients they carried — and
 *  offers the exact undo.
 *
 *  The celebration belongs to the save that just happened: Mike bounces
 *  once and the paper flecks burst. */
export function FirstMealResult({ api, onExit, onSeeNutrients, onJumpToMeal, onCreateAccount, onSkipAccount }: FirstMealResultProps) {
  const { state, dispatch } = useAppState();
  const auth = useAuth();
  const result = api.result();
  const [error, setError] = useState<string | null>(null);
  const receipt = api.firstMeal?.receipt ?? null;
  const offerAccount = auth.status !== "authenticated" && Boolean(onCreateAccount || onSkipAccount);
  const celebrates = (
    state.logReward?.kind === "first-meal" && rewardMatches(state.logReward, receipt?.entryIds ?? [])
  );

  // The onboarding meal is already durable; an account is optional.
  const createAccount = () => {
    if (onCreateAccount) onCreateAccount();
    else setError(onExit());
  };

  const skipAccount = () => {
    if (onSkipAccount) setError(onSkipAccount());
    else setError(onExit());
  };

  if (!result) {
    return (
      <div className="fm-inner" data-testid="fm-result">
        <MikeWordmark className="fm-wordmark" size={28} pose={celebrates ? "thumbs-up" : "smile"} />
        <div className="fm-result-stage">
          <MikeStage size="success" pose={celebrates ? "celebrate" : "rest"} />
        </div>
        <h1 className="fm-title">{receipt?.undone ? "Meal removed" : "Finish setup"}</h1>
        <p className="fm-body">
          {offerAccount ? "Everything saves on this device. Create a free account anytime to sync." : "You can add another meal on Today."}
        </p>
        {error ? <p className="fm-error" role="alert">{error}</p> : null}
        {offerAccount ? (
          <div className="fm-actions fm-result-account-actions">
            <button
              type="button"
              className="mike-button mike-button-full"
              data-testid="fm-create-account"
              onClick={createAccount}
            >
              Create free account
            </button>
            {onSkipAccount ? (
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet fm-skip-account"
                data-testid="fm-skip-account"
                onClick={skipAccount}
              >
                Skip for now
              </button>
            ) : null}
            <p className="fm-optional-note">
              You don’t need an account to use Mike. Everything stays private on your device.
            </p>
          </div>
        ) : (
          <button type="button" className="mike-button mike-button-full" onClick={() => setError(onExit())}>
            Open Today
          </button>
        )}
      </div>
    );
  }

  const energy = result.totals.energy.sum;
  const protein = result.totals.protein.sum;
  const fiber = result.totals.fiber.sum;
  const partial = Object.values(result.totals).some((t) => t.coverage === "partial");

  const undo = () => {
    // Snapshot the real current rows before the scoped removal, so that the
    // toast's Undo can restore exactly what this deletion took — including
    // the receipt — in a single durable transaction.
    const removedRows = receipt
      ? state.diary.filter((entry) => receipt.entryIds.includes(entry.id)).map((entry) => ({ ...entry }))
      : [];
    const outcome = api.undo();
    if (!outcome.ok) {
      setError(outcome.error ?? "That meal couldn't be removed.");
      return;
    }
    // The removal already succeeded. Announce it on the diary we are about
    // to open — the app toast lives above the walkthrough and survives the
    // result → diary transition, so the announcement is not lost. Only a
    // confirmed deletion offers the restore Undo and Dismiss.
    dispatch({
      type: "toast",
      toast: {
        kind: "success",
        message: undoRemovalAnnouncement(result.rows),
        ...(receipt ? { restoreRemoved: { draftId: receipt.draftId, rows: removedRows } } : {}),
      },
    });
    setError(onExit());
  };

  return (
    <div className="fm-inner" data-testid="fm-result">
      <MikeWordmark className="fm-wordmark" size={28} pose={celebrates ? "thumbs-up" : "smile"} />
      <div className="fm-result-stage">
        <MikeStage size="success" pose={celebrates ? "celebrate" : "rest"} />
      </div>
      <h1 className="fm-title">{mealTitle(result.meal)} logged.</h1>
      <p className="fm-body">{savedCountLabel(result.savedCount)}</p>

      <div className="fm-card fm-meal-receipt fm-reveal">
        <p className="strong">{fromThisMealLabel(result.meal)}</p>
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

      <div className="fm-actions fm-result-account-actions">
        {offerAccount ? (
          <>
            <button
              type="button"
              className="mike-button mike-button-full"
              data-testid="fm-create-account"
              onClick={createAccount}
            >
              Create free account
            </button>
            {onSkipAccount ? (
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet fm-skip-account"
                data-testid="fm-skip-account"
                onClick={skipAccount}
              >
                Skip for now
              </button>
            ) : null}
            <p className="fm-optional-note">
              You don’t need an account to use Mike. Everything stays private on your device.
            </p>
          </>
        ) : (
          <button type="button" className="mike-button mike-button-full" onClick={() => setError(onExit())}>
            Open Today
          </button>
        )}
      </div>

      <div className="fm-resume-actions fm-result-links">
        <button
          type="button"
          className="fm-resume-action"
          data-testid="fm-jump-to-meal"
          onClick={() => setError(onJumpToMeal())}
        >
          Jump to logged meal
        </button>
        <button type="button" className="fm-resume-action" onClick={() => setError(onSeeNutrients())}>
          See all nutrients
        </button>
        {result.rows.length > 0 ? (
          <UndoSavedMeal
            className="fm-resume-action fm-resume-action-danger"
            testId="fm-undo"
            label="Undo meal"
            meal={mealTitle(result.meal)}
            entries={result.rows}
            onUndo={undo}
          />
        ) : null}
      </div>
    </div>
  );
}
