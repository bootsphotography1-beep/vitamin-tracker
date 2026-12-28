import { MealStepProgress } from "./MealStepProgress";
import { useT } from "../../i18n";
import { MealNutrientRing } from "./MealNutrientRing";
import { mealCoverage } from "./mealCoverage";
import { transitionOnboarding } from "./transitionOnboarding";
import { useRef, useState, type CSSProperties } from "react";
import type { FirstMealApi } from "../../state/useFirstMeal";
import { formatShort } from "../../lib/dates";
import { computeDraftNutrientTotals } from "../../lib/firstMeal";
import { formatNumber } from "../../lib/format";
import type { NutrientId } from "../../data/nutrients";
import { draftFoodEnergy, gramsLabel, mealChipLabel, mealTitleLower, portionLabel, reviewNutrientLabel, mealNoun } from "./firstMealFormat";
import { familyColor, familySoft, MEAL_FAMILY } from "../../lib/nutrientFamilies";
import "../../styles/food-logging-v3.css";
import { trackFirst, trackEvent } from "../../lib/analytics";

/** The five headline nutrients, in the review's fixed order. */
const REVIEW_NUTRIENTS: NutrientId[] = ["energy", "protein", "carbohydrates", "totalFat", "fiber"];

export interface FirstMealReviewProps {
  api: FirstMealApi;
  /** Leave the walkthrough. */
  onExit: () => void;
  /** Change the destination meal. */
  onChangeMeal: () => void;
  /** Ask which date a stale draft belongs to. */
  onStale: () => void;
  /** Back to the food list. */
  onEdit: (rowId?: string) => void;
  /** Discard the draft at once (also lives here, not only in
   *  the food list). */
  onDiscard: () => void;
  /** "Save for later" when there is a draft to keep, else "Do this later". */
  exitLabel: string;
  /** First run: the meal progress drawn in this step's top row. */
  progress?: { step: number; total: number };
  fromApp?: boolean;
  onSaved?: () => void;
}

/** The review (design: Review your lunch).
 *
 *  "Save only from Review." The meal is not written anywhere until the
 *  save succeeds; a failed write keeps every food and offers a retry. */
export function FirstMealReview({ api, onExit, onChangeMeal, onStale, onEdit, onDiscard, exitLabel, progress, fromApp, onSaved }: FirstMealReviewProps) {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const committedRef = useRef(false);
  // An exact repeat is a CONFIRMATION, never a block: the person either
  // acknowledges it ("Save anyway") or goes back to add a different portion.
  const [acknowledged, setAcknowledged] = useState(false);
  const draft = api.draft;
  const duplicates = api.duplicates;
  const needsConfirmation = duplicates.length > 0 && !acknowledged;

  if (!draft) {
    return null;
  }

  const meal = draft.meal;
  const rows = draft.rows;
  // The same white meal chip as the food views: family dot + "Snack · Tue, Dec 8".
  const chipStyle = {
    "--food-meal-color": familyColor(MEAL_FAMILY[meal]),
    "--food-meal-soft": familySoft(MEAL_FAMILY[meal]),
  } as CSSProperties;
  // Same aggregation, coverage and formatting as the saved result — but
  // computed from the in-progress draft before anything is written.
  const totals = computeDraftNutrientTotals(draft);

  // One unified notice, deduped by food + weight + where it was found, so the
  // same repeat is never reported twice just because it appears in two rows.
  const duplicateCopy = Array.from(
    new Map(
      duplicates.map((d) => {
        // The amount as it was entered ("5.5 oz"), not its gram weight.
        const row = rows.find((r) => r.rowId === d.rowId);
        const amountText = row ? portionLabel(row.amount, row.basis) : gramsLabel(d.grams);
        return [
          `${d.name}|${d.grams}|${d.source}`,
          d.source === "diary"
            ? t("{name} · {amount} is already in {meal} on {date}.", { name: d.name, amount: amountText, meal: mealTitleLower(meal), date: formatShort(draft.date) })
            : t("{name} · {amount} appears twice in this meal.", { name: d.name, amount: amountText }),
        ] as const;
      }),
    ).values(),
  );

  const commit = () => {
    if (busy || committedRef.current) return;
    if (needsConfirmation) setAcknowledged(true);
    setBusy(true);
    const outcome = api.commit({ fromApp });
    setBusy(false);
    if (outcome.ok) {
      committedRef.current = true;
      setError(null);
      trackFirst("first_meal_logged");
      trackEvent("onboarding_first_meal_logged", {
        meal_slot: meal,
        food_count: rows.length,
      });
      onSaved?.();
      return;
    }
    // A stale draft is never shifted silently: it asks for a date choice.
    if (/previous day/i.test(outcome.error ?? "")) {
      onStale();
      return;
    }
    setError(outcome.error ?? t("Your meal couldn't be saved. Your foods are still here."));
  };

  const save = () => fromApp ? commit() : transitionOnboarding("forward", commit);

  return (
    <div className="fm-inner" data-testid="fm-review">
      <div className="fm-top" data-onb-header>
        <button type="button" className="fm-back" onClick={() => onEdit()}>
          {t("Back")}
        </button>
        {progress ? <MealStepProgress step={progress.step} total={progress.total} label={t("Review")} /> : null}
      </div>
      <header className="fm-food-head">
        <span className="food-v3-meal-chip" style={chipStyle} data-testid="fm-review-chip">
          <span className="food-v3-meal-dot" aria-hidden="true" />
          <span className="food-v3-meal-chip-text">{mealChipLabel(meal, formatShort(draft.date))}</span>
        </span>
        {!fromApp && rows.length > 0 && (
          <MealNutrientRing shared percents={mealCoverage(totals.totals).percents} size={44}
            animate={false} label={t("Nutrients in this draft")} />
        )}
        <h1 className="fm-food-title" tabIndex={-1}>{t("Review your {meal}", { meal: mealNoun(meal) })}</h1>
        <p className="fm-food-sub">
          {t("{count, plural, one {# food} other {# foods}} · {date}", { count: rows.length, date: formatShort(draft.date) })}
        </p>
      </header>

      {rows.length === 0 ? (
        <div className="fm-card fm-card-soft">
          <p className="strong">{t("No foods yet")}</p>
          <button type="button" className="mike-button mike-button-full" onClick={() => onEdit()}>
            {t("Add a food")}
          </button>
        </div>
      ) : (
        <div className="fm-food-list fm-reveal">
          {rows.map((row) => (
            <div key={row.rowId}>
              <div className="fm-row">
                <span className="fm-row-text">
                  <span className="fm-row-title">{row.food.name}</span>
                  <span className="fm-row-sub">
                    <span>{portionLabel(row.amount, row.basis)}</span> · {draftFoodEnergy(row)}
                  </span>
                </span>
                <button type="button" className="mike-row-action" aria-label={t("Edit {name}", { name: row.food.name })} onClick={() => onEdit(row.rowId)}>
                  {t("Edit")}
                </button>
              </div>
              <hr className="mike-rule" />
            </div>
          ))}
        </div>
      )}

      {totals.anyNutrientKnown ? (
        <div className="fm-meal-receipt fm-review-totals-plain fm-reveal fm-reveal-next" data-testid="fm-review-totals">
          <p className="strong">{t("Nutrients so far")}</p>
          <div className="mike-macros">
            {REVIEW_NUTRIENTS.map((id) => {
              const total = totals.totals[id];
              return (
                <div className="mike-macro" key={id} data-nutrient={id}>
                  <p className="mike-macro-value">
                    {total.sum == null ? "—" : `${formatNumber(total.sum, total.unit)} ${total.unit}`}
                  </p>
                  <p className="mike-macro-label">{t(reviewNutrientLabel(id, total.label))}</p>
                </div>
              );
            })}
          </div>
          {REVIEW_NUTRIENTS.some((id) => totals.totals[id].coverage === "partial") ? (
            <p className="mike-note">{t("Some foods do not report every nutrient.")}</p>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p className="fm-error" role="alert" data-testid="fm-save-error">
          {error}
        </p>
      ) : null}

      {api.stale ? (
        <div className="fm-card fm-card-soft" data-testid="fm-stale-hint">
          <p className="strong">{t("This meal was started on an earlier day.")}</p>
          <button type="button" className="mike-button mike-button-full" onClick={onStale}>
            {t("Choose a date")}
          </button>
        </div>
      ) : null}

      {needsConfirmation ? (
        <div className="fm-card fm-card-soft" data-testid="fm-duplicate-warning" role="group" aria-label={t("Possible duplicate food")}>
          <p className="strong" aria-live="polite">{t("Did you already log this exact portion?")}</p>
          {duplicateCopy.map((copy) => (
            <p className="card-body" key={copy}>{copy}</p>
          ))}
          <div className="fm-actions">
            <button
              type="button"
              className="mike-button mike-button-full"
              data-testid="fm-edit-duplicate-draft"
              onClick={() => onEdit()}
            >
              {t("Edit draft")}
            </button>
            <button
              type="button"
              className="mike-button mike-button-full mike-button-quiet"
              data-testid="fm-save-anyway"
              disabled={busy}
              aria-busy={busy ? "true" : undefined}
              onClick={save}
            >
              {busy ? t("Saving…") : t("Save anyway")}
            </button>
          </div>
        </div>
      ) : null}

      <div className="fm-actions">
        {needsConfirmation ? null : (
          <button
            type="button"
            className="mike-button mike-button-full"
            data-testid="fm-save-meal"
            disabled={rows.length === 0 || busy}
            aria-busy={busy ? "true" : undefined}
            onClick={save}
          >
            {busy ? t("Saving…") : t("Save meal")}
          </button>
        )}
        {error ? (
          <button
            type="button"
            className="mike-button mike-button-full mike-button-quiet"
            data-testid="fm-try-again"
            onClick={() => {
              setError(null);
              save();
            }}
          >
            {t("Try again")}
          </button>
        ) : null}
      </div>

      <div className="fm-resume-actions">
        <button type="button" className="fm-resume-action" data-testid="fm-review-change-meal" onClick={onChangeMeal}>
          {t("Change meal")}
        </button>
        <button
          type="button"
          className="fm-resume-action"
          data-testid="fm-review-defer"
          onClick={onExit}
        >
          {exitLabel}
        </button>
        <button type="button" className="fm-resume-action fm-resume-action-danger" data-testid="fm-review-discard" onClick={onDiscard}>
          {t("Discard draft")}
        </button>
      </div>
    </div>
  );
}
