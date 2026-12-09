import { useState } from "react";
import { useAuth } from "../../state/AuthContext";
import { rewardMatches, useAppState } from "../../state/AppStateContext";
import type { FirstMealApi } from "../../state/useFirstMeal";
import { formatNumber } from "../../lib/format";
import { MikeStage } from "../motion/MikeStage";
import { MikeMascot } from "../motion/MikeMascot";
import { UndoSavedMeal } from "../UndoSavedMeal";
import { fromThisMealLabel, mealTitle, savedCountLabel, undoRemovalAnnouncement } from "./firstMealFormat";
import { loadProfile } from "../../lib/nutrientReference";
import { mealCoverage } from "./mealCoverage";
import { MealNutrientRing, useCountUp } from "./MealNutrientRing";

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
  /** First run before targets: one line saying what comes next. */
  nextHint?: string;
  /** First run before targets: the one way forward (the account is asked
   *  once, after the targets). */
  onSetTargets?: () => void;
  /** First run before targets: leave setup for later and open Today. */
  onSkipSetup?: () => string | null;
}

/** The saved result (design: Lunch logged).
 *
 *  The result is only ever shown AFTER the storage write succeeded. It
 *  reports THIS batch — its foods and the nutrients they carried — and
 *  offers the exact undo.
 *
 *  The celebration belongs to the save that just happened: Mike bounces
 *  once and the paper flecks burst. */
export function FirstMealResult({ api, onExit, onSeeNutrients, onJumpToMeal, onCreateAccount, onSkipAccount, nextHint, onSetTargets, onSkipSetup }: FirstMealResultProps) {
  const { state, dispatch } = useAppState();
  const auth = useAuth();
  const result = api.result();
  const [error, setError] = useState<string | null>(null);
  const [profile] = useState(() => loadProfile().profile);
  const energyTarget = result?.totals.energy.sum ?? null;
  const energyShown = useCountUp(energyTarget == null ? null : Math.round(energyTarget));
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
  const coverage = mealCoverage(result.totals, profile);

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
    <div className="fm-inner fm-result-editorial" data-testid="fm-result">
      <p className="ms-sr-only">{`${fromThisMealLabel(result.meal)}: ${energy == null ? "energy unknown" : `${Math.round(energy)} kcal`}.`}</p>
      {/* Mike stands inside his own ring: the meal's lit segments around him,
          the calories counting up under his feet. */}
      <MealNutrientRing
        percents={coverage.percents}
        size={232}
        label={`Lit ${coverage.lit} of 28 vitamins and minerals`}
        className="fm-result-ring"
        testId="fm-meal-ring"
      >
        <MikeMascot size={86} variant="stage" pose={celebrates ? "thumbs-up" : "smile"} />
        <span className="fm-result-kcal" aria-hidden="true">
          {energyShown == null ? "—" : Math.round(energyShown)}
          <span> kcal</span>
        </span>
      </MealNutrientRing>

      <p className="fm-food-kicker fm-result-kicker">{savedCountLabel(result.savedCount).replace(/\.$/, "")}</p>
      <h1 className="fm-result-title">{mealTitle(result.meal)} logged.</h1>
      <p className="fm-result-line" data-testid="fm-meal-lit">
        It lit <strong>{coverage.lit}</strong> of your 28 vitamins and minerals.
      </p>
      <p className="fm-result-facts">
        {[
          protein == null ? null : `${formatNumber(protein, "g")} g protein`,
          fiber == null ? null : `${formatNumber(fiber, "g")} g fiber`,
          coverage.top && coverage.top.percent >= 10
            ? `most ${coverage.top.label.replace(/^Vitamin /, "vitamin ").replace(/^(?!vitamin )\w/, (c) => c.toLowerCase())}, ${Math.round(coverage.top.percent)}%`
            : null,
        ].filter(Boolean).join(" · ")}
      </p>

      {nextHint ? (
        <p className="fm-result-next" data-testid="fm-next-hint">{nextHint}</p>
      ) : null}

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
        {onSetTargets ? (
          <>
            <button
              type="button"
              className="mike-button mike-button-full"
              data-testid="fm-set-targets"
              onClick={onSetTargets}
            >
              Set my targets
            </button>
            {onSkipSetup ? (
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet fm-skip-account"
                data-testid="fm-skip-account"
                onClick={() => setError(onSkipSetup())}
              >
                Skip for now
              </button>
            ) : null}
          </>
        ) : offerAccount ? (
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
