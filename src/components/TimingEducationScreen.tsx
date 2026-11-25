import { useAppState } from "../state/AppStateContext";
import { displayableEducation } from "../data/timingEducation";
import { Button } from "./ui/Button";

/** Food, supplements & rest (v5 context: light/dark timing).
 *
 *  These are the five final source-linked cards from the v5 design. They
 *  are general information reviewed against their sources; clinical review
 *  is still pending, so the screen says so rather than implying an approval
 *  that does not exist. Copy that is still pending review is not shown. */
export function TimingEducationScreen() {
  const { state, dispatch } = useAppState();
  const entries = displayableEducation();

  const back = () => {
    // Return to the origin: the meal idea it was opened from, or the plan.
    if (state.mealIdeaKey) {
      dispatch({ type: "navigate", view: "mealIdea" });
      return;
    }
    dispatch({ type: "navigate", view: "dailyPlan" });
  };

  return (
    <>
      <div className="screen-head">
        <h1 className="heading" tabIndex={-1}>Food, supplements &amp; rest</h1>
      </div>
      <p className="screen-sub">Useful timing guidance, without guesswork.</p>

      {entries.map((entry) => (
        <section key={entry.key} className={`card card-v5 card-${entry.tone}`} aria-label={entry.title}>
          {entry.eyebrow ? (
            <p className={`education-eyebrow tone-${entry.tone}`}>{entry.eyebrow}</p>
          ) : null}
          <p className="education-title">{entry.title}</p>
          <p className="education-body">{entry.body}</p>
          <a className="education-link" href={entry.sourceUrl} target="_blank" rel="noreferrer noopener">
            {entry.sourceLabel}
          </a>
        </section>
      ))}

      <p className="micro-note">
        General information from the sources above. Clinical review is still pending. Mike does not recommend
        supplements, doses or brands.
      </p>

      <Button onClick={back}>{state.mealIdeaKey ? "Back to your meal idea" : "Back to your day"}</Button>
    </>
  );
}
