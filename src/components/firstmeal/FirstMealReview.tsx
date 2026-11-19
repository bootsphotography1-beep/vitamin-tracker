import { useState } from "react";
import type { FirstMealApi } from "../../state/useFirstMeal";
import { formatShort } from "../../lib/dates";
import { draftChip, mealTitle, portionLabel } from "./firstMealFormat";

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
}

/** The review (design: Review your lunch).
 *
 *  "Save only from Review." The meal is not written anywhere until the
 *  save succeeds; a failed write keeps every food and offers a retry. */
export function FirstMealReview({ api, onExit, onChangeMeal, onStale, onEdit }: FirstMealReviewProps) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const draft = api.draft;

  if (!draft) {
    return null;
  }

  const meal = draft.meal;
  const rows = draft.rows;
  const chip = draftChip(meal, formatShort(draft.date));

  const save = () => {
    if (busy) return;
    setBusy(true);
    const outcome = api.commit();
    setBusy(false);
    if (outcome.ok) {
      setError(null);
      return;
    }
    // A stale draft is never shifted silently: it asks for a date choice.
    if (/previous day/i.test(outcome.error ?? "")) {
      onStale();
      return;
    }
    setError(outcome.error ?? "Your meal couldn't be saved. Your foods are still here.");
  };

  return (
    <div className="fm-inner" data-testid="fm-review">
      <div className="fm-top">
        <button type="button" className="fm-back" onClick={() => onEdit()}>
          Back
        </button>
        <p className="fm-wordmark">mike</p>
      </div>
      <span className="fm-chip">{chip}</span>
      <h1 className="fm-title">Review your {mealTitle(meal).toLowerCase()}</h1>
      <p className="fm-body">
        {rows.length} food{rows.length === 1 ? "" : "s"} · {formatShort(draft.date)}
      </p>

      {rows.length === 0 ? (
        <div className="fm-card fm-card-soft">
          <p className="strong">No foods yet</p>
          <p className="card-body">Find a food and confirm its portion.</p>
          <button type="button" className="mike-button mike-button-full" onClick={() => onEdit()}>
            Add a food
          </button>
        </div>
      ) : (
        <div>
          {rows.map((row) => (
            <div key={row.rowId}>
              <div className="fm-row">
                <span className="fm-row-text">
                  <span className="fm-row-title">{row.food.name}</span>
                  <span className="fm-row-sub">{portionLabel(row.amount, row.basis)}</span>
                </span>
                <button type="button" className="mike-row-action" aria-label={`Edit ${row.food.name}`} onClick={() => onEdit(row.rowId)}>
                  Edit
                </button>
              </div>
              <hr className="mike-rule" />
            </div>
          ))}
        </div>
      )}

      {error ? (
        <p className="fm-error" role="alert" data-testid="fm-save-error">
          {error}
        </p>
      ) : null}

      {api.stale ? (
        <div className="fm-card fm-card-soft" data-testid="fm-stale-hint">
          <p className="strong">This meal was started on an earlier day.</p>
          <p className="card-body">Keep the original date or move it to today — your choice, never automatic.</p>
          <button type="button" className="mike-button mike-button-full" onClick={onStale}>
            Choose a date
          </button>
        </div>
      ) : null}

      <div className="fm-actions">
        <button
          type="button"
          className="mike-button mike-button-full"
          data-testid="fm-save-meal"
          disabled={rows.length === 0 || busy}
          aria-busy={busy ? "true" : undefined}
          onClick={save}
        >
          {busy ? "Saving…" : "Save meal"}
        </button>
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
            Try again
          </button>
        ) : null}
      </div>

      <div className="fm-resume-actions">
        <button type="button" className="fm-resume-action" data-testid="fm-review-change-meal" onClick={onChangeMeal}>
          Change meal
        </button>
        <button
          type="button"
          className="fm-resume-action"
          data-testid="fm-review-defer"
          onClick={() => {
            // Deferring keeps the draft resumable from the diary.
            api.defer();
            onExit();
          }}
        >
          Do this later
        </button>
      </div>
    </div>
  );
}
