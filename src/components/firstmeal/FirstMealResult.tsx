import { useState, type CSSProperties } from "react";
import { useT } from "../../i18n";
import { familyColor, familyOf, familySoft, MEAL_FAMILY } from "../../lib/nutrientFamilies";
import { loadProfile } from "../../lib/nutrientReference";
import { rewardMatches, useAppState } from "../../state/AppStateContext";
import type { FirstMealApi } from "../../state/useFirstMeal";
import { BuddyArt } from "../v7/BuddyAvatar";
import { RING_NUTRIENT_ORDER } from "../micronutrientRingGeometry";
import { UndoSavedMeal } from "../UndoSavedMeal";
import { fromThisMealLabel, mealTitle, undoRemovalAnnouncement } from "./firstMealFormat";
import { LIT_PERCENT, mealCoverage } from "./mealCoverage";
import { MealNutrientRing, useCountUp } from "./MealNutrientRing";
import { OnboardingProgress } from "../onboarding/OnboardingProgress";

export interface FirstMealResultProps {
  api: FirstMealApi;
  onExit: () => string | null;
  onSetTargets: () => void;
  onSkipTargets: () => void;
}

export function FirstMealResult({ api, onExit, onSetTargets, onSkipTargets }: FirstMealResultProps) {
  const t = useT();
  const { state, dispatch } = useAppState();
  const result = api.result();
  const [error, setError] = useState<string | null>(null);
  const [profile] = useState(() => loadProfile().profile);
  const energy = result?.totals.energy.sum ?? null;
  const energyShown = useCountUp(energy == null ? null : Math.round(energy), 520);
  const receipt = api.firstMeal?.receipt;
  const celebrates = state.logReward?.kind === "first-meal" && rewardMatches(state.logReward, receipt?.entryIds ?? []);

  if (!result) {
    return (
      <div className="fm-inner" data-testid="fm-result">
        <OnboardingProgress chapter={2} fill={1} />
        <h1 className="fm-result-title">{receipt?.undone ? t("Meal removed") : t("Finish setup")}</h1>
        {error ? <p className="fm-error" role="alert">{error}</p> : null}
        <button type="button" className="mike-button mike-button-full" onClick={() => setError(onExit())}>
          {t("Open Today")}
        </button>
      </div>
    );
  }

  const title = result.meal === "snacks" ? t("Snack") : mealTitle(result.meal);
  const coverage = mealCoverage(result.totals, profile);
  const topReported = coverage.percents
    .flatMap((percent, index) => percent != null && percent > 0
      ? [{ id: RING_NUTRIENT_ORDER[index], percent }]
      : [])
    .sort((a, b) => b.percent - a.percent)
    .slice(0, 4);

  const undo = () => {
    // Capture the rows before removal so the toast can restore the exact batch.
    const removedRows = receipt
      ? state.diary.filter((entry) => receipt.entryIds.includes(entry.id)).map((entry) => ({ ...entry }))
      : [];
    const outcome = api.undo();
    if (!outcome.ok) {
      setError(outcome.error ?? t("That meal couldn't be removed."));
      return;
    }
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
    <div
      className="fm-inner fm-result-editorial fm-shell-result"
      data-testid="fm-result"
      style={{ "--fm-result-tint": familyColor(MEAL_FAMILY[result.meal]) } as CSSProperties}
    >
      <div className="fm-top onb-progress-header" data-onb-header>
        <OnboardingProgress chapter={2} fill={1} />
      </div>
      <p className="ms-sr-only">{energy == null
        ? t("{title}: energy unknown.", { title: fromThisMealLabel(result.meal) })
        : t("{title}: {kcal} kcal.", { title: fromThisMealLabel(result.meal), kcal: Math.round(energy) })}</p>
      <MealNutrientRing
        percents={coverage.percents}
        size={234}
        animate={celebrates}
        celebrate={celebrates}
        label={t("Lit {lit} of 28 vitamins and minerals", { lit: coverage.lit })}
        className="fm-result-ring"
        testId="fm-meal-ring"
        shared
      >
        <span className="fm-sprig-celebration" aria-hidden="true">
          <BuddyArt buddy="sprig" size={100} />
        </span>
        <span className="fm-result-kcal" aria-hidden="true">
          {energyShown == null ? "—" : Math.round(energyShown)}
          <span> kcal</span>
        </span>
      </MealNutrientRing>

      <h1 className="fm-result-title">{t("{title} logged.", { title })}</h1>
      <p className="fm-result-line" data-testid="fm-meal-lit">
        {coverage.top
          ? t("You hit {percent}% or more of your daily target for {lit} of 28 vitamins and minerals.", { percent: LIT_PERCENT, lit: coverage.lit })
          : t("No comparable micronutrient values were reported for this meal.")}
      </p>
      {topReported.length > 0 ? (
        <ul className="fm-result-chips" aria-label={t("Top nutrients")}>
          {topReported.map(({ id, percent }) => {
            const family = familyOf(id);
            const { label, sum, unit, coverage: data } = result.totals[id];
            const partial = data === "partial";
            if (sum == null) return null;
            return (
              <li key={id} style={{
                "--fm-chip-color": familyColor(family),
                "--fm-chip-tint": familySoft(family),
              } as CSSProperties}>
                <span>{t(label)}</span>
                <strong>{partial && "≥"}{sum.toLocaleString(undefined, { maximumFractionDigits: 2 })} {unit}</strong>
                <span className="fm-result-share">{partial ? `≥${percent}` : percent < 1 ? "<1" : Math.round(percent)}%</span>
              </li>
            );
          })}
        </ul>
      ) : null}

      {topReported.length > 0 && <p className="fm-result-source">
        {coverage.personal ? t("Based on your daily targets") : t("Based on FDA Daily Values")}
        {topReported.some(({id}) => result.totals[id].coverage === "partial") ? t(" · ≥ means some foods lack data") : ""}
      </p>}
      {error ? <p className="fm-error" role="alert">{error}</p> : null}

      <div className="fm-actions fm-result-account-actions">
        <button type="button" className="mike-button mike-button-full" data-testid="fm-set-targets" data-onb-cta onClick={onSetTargets}>
          {t("Set my targets")}
        </button>
        <button type="button" className="mike-button mike-button-full mike-button-quiet fm-skip-account" data-testid="fm-skip-account" onClick={onSkipTargets}>
          {t("Skip for now")}
        </button>
        {result.rows.length > 0 ? (
          <UndoSavedMeal
            className="fm-resume-action fm-shell-undo"
            testId="fm-undo"
            label={t("Undo meal")}
            meal={mealTitle(result.meal)}
            entries={result.rows}
            onUndo={undo}
          />
        ) : null}
      </div>
    </div>
  );
}
