import { useState } from "react";
import { useFirstMeal } from "../../state/useFirstMeal";
import { formatShort } from "../../lib/dates";
import { mealTitle } from "./firstMealFormat";

/** The dismissible resume affordance in the diary (design: Your diary /
 *  Finish logging your meal).
 *
 *  A deferred draft stays resumable, and the reminder can be dismissed —
 *  dismissing never throws the draft away. */
export function ResumeCard() {
  const api = useFirstMeal();
  const [dismissed, setDismissed] = useState(false);
  const draft = api.draft;

  if (dismissed || !draft) return null;
  if (api.view.kind !== "diary") return null;
  // A draft with no foods in it is just a picked meal slot (the first-meal walkthrough starts one when a meal is chosen,
  // and "Do this later" keeps it). There is nothing to finish, so no reminder: it used to read "0 foods in your draft".
  if (draft.rows.length === 0) return null;

  const rows = draft.rows.length;
  const noun = rows === 1 ? "food" : "foods";

  return (
    <section className="fm-resume" data-testid="fm-resume">
      <p className="fm-resume-title">Finish logging your meal</p>
      <p className="fm-resume-body" data-testid="fm-resume-status" role="status">
        Saved for later · {mealTitle(draft.meal)} · {rows} {noun} in your draft
      </p>
      <div className="fm-resume-actions">
        <button
          type="button"
          className="fm-resume-action"
          data-testid="fm-resume-continue"
          onClick={() => api.resumeDraft()}
        >
          Finish logging your meal
        </button>
        <button
          type="button"
          className="fm-resume-action"
          data-testid="fm-resume-dismiss"
          onClick={() => setDismissed(true)}
        >
          Dismiss reminder
        </button>
      </div>
      <p className="fm-resume-body">Started {formatShort(draft.date)}.</p>
    </section>
  );
}
