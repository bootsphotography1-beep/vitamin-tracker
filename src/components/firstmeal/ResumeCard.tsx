import { useState } from "react";
import { useT } from "../../i18n";
import { useFirstMeal } from "../../state/useFirstMeal";
import { formatShort } from "../../lib/dates";
import { mealTitle } from "./firstMealFormat";

/** The dismissible resume affordance in the diary (design: Your diary /
 *  Finish logging your meal).
 *
 *  A deferred draft stays resumable, and the reminder can be dismissed —
 *  dismissing never throws the draft away. */
export function ResumeCard() {
  const t = useT();
  const api = useFirstMeal();
  const [dismissed, setDismissed] = useState(false);
  const draft = api.draft;

  if (dismissed || !draft) return null;
  if (api.view.kind !== "diary") return null;
  // A draft with no foods in it is just a picked meal slot (the first-meal walkthrough starts one when a meal is chosen,
  // and "Do this later" keeps it). There is nothing to finish, so no reminder: it used to read "0 foods in your draft".
  if (draft.rows.length === 0) return null;

  const rows = draft.rows.length;

  return (
    <section className="fm-resume" data-testid="fm-resume">
      <p className="fm-resume-title">{t("Finish logging your meal")}</p>
      <p className="fm-resume-body" data-testid="fm-resume-status" role="status">
        {t("Saved for later · {meal} · {count, plural, one {# food} other {# foods}} in your draft", { meal: mealTitle(draft.meal), count: rows })}
      </p>
      <div className="fm-resume-actions">
        <button
          type="button"
          className="fm-resume-action"
          data-testid="fm-resume-continue"
          onClick={() => api.resumeDraft()}
        >
          {t("Finish logging your meal")}
        </button>
        <button
          type="button"
          className="fm-resume-action"
          data-testid="fm-resume-dismiss"
          onClick={() => setDismissed(true)}
        >
          {t("Dismiss reminder")}
        </button>
      </div>
      <p className="fm-resume-body">{t("Started {date}.", { date: formatShort(draft.date) })}</p>
    </section>
  );
}
