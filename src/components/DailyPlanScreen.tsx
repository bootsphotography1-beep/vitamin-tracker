import { useMemo } from "react";
import { useAppState } from "../state/AppStateContext";
import { useReminders } from "../state/ReminderContext";
import {
  contributionSentence,
  opportunityHeading,
  reasonDetail,
  reasonLabel,
  servingText,
  supportSentence,
} from "../lib/planCopy";
import type { MealOpportunity, ToneStage } from "../lib/mealPlan";
import { Button } from "./ui/Button";
import { PlanStateCard, type StateTone } from "./PlanStateCard";

/** Your day, gently planned (v5 context: light/dark dailyPlan).
 *
 *  The timeline is computed for the current local day from the saved
 *  schedule, the saved diary and the saved exclusions. It is a PREVIEW:
 *  nothing is sent, and the screen says so. */
export function DailyPlanScreen() {
  const { state, dispatch } = useAppState();
  const { plan, localDate, pauseToday, resumeToday, isPaused } = useReminders();

  const paused = isPaused(localDate);
  const opportunities = plan.opportunities;
  const suppressed = useMemo(
    () => plan.occurrences.filter((o) => o.status === "suppressed"),
    [plan.occurrences],
  );

  const openIdea = (opportunity: MealOpportunity) => {
    dispatch({ type: "openMealIdea", occurrenceKey: opportunity.occurrence.occurrenceKey });
  };

  return (
    <>
      <div className="screen-head">
        <h1 className="heading">Your day, gently planned</h1>
        <button type="button" className="text-link" onClick={() => dispatch({ type: "navigate", view: state.dailyPlanOrigin })}>
          Back
        </button>
      </div>
      <p className="screen-sub">Today · Preview · Nothing will be sent</p>

      <section className="card card-v5 card-soft" aria-label="Private on your lock screen">
        <p className="switch-label">Private on your lock screen</p>
        <p className="small-text">
          “Your meal idea is ready.” Food and nutrient details appear only after you open Mike.
        </p>
      </section>

      {plan.state === "no_schedule" ? (
        <PlanStateCard tone="blue" title="Reminders are off">
          <p className="state-card-body">Set your meals first. Saving a schedule never turns reminders on.</p>
          <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "rhythm" })}>
            Set your rhythm
          </Button>
        </PlanStateCard>
      ) : null}

      {plan.state === "consent_off" ? (
        <PlanStateCard tone="blue" title="Reminders are off">
          <p className="state-card-body">
            Turn reminder planning on in Meal reminders to see today's ideas. Nothing is sent either way.
          </p>
          <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "reminders" })}>
            Open meal reminders
          </Button>
        </PlanStateCard>
      ) : null}

      {plan.state === "consent_revoked" ? (
        <PlanStateCard tone="plum" title="Reminder planning was turned off">
          <p className="state-card-body">Your schedule is still saved. Turn planning back on whenever you want.</p>
          <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "reminders" })}>
            Open meal reminders
          </Button>
        </PlanStateCard>
      ) : null}

      {plan.state === "consent_stale" ? (
        <PlanStateCard tone="amber" title="Reminder planning needs your confirmation again">
          <p className="state-card-body">The consent wording changed. Confirm it again to plan today's ideas.</p>
          <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "reminders" })}>
            Open meal reminders
          </Button>
        </PlanStateCard>
      ) : null}

      {plan.state === "paused" ? (
        <PlanStateCard tone="plum" title="Today's plan is paused">
          <p className="state-card-body">
            Nothing is planned or sent for today. Resume whenever you want your ideas back.
          </p>
          <Button variant="secondary" onClick={resumeToday}>
            Resume today's plan
          </Button>
        </PlanStateCard>
      ) : null}

      {plan.state === "no_data" ? (
        <PlanStateCard tone="blue" title="No foods logged yet">
          <p className="state-card-body">
            Log a food to personalize ideas. An empty diary does not mean you have eaten nothing.
          </p>
          <Button variant="secondary" onClick={() => dispatch({ type: "openSearch" })}>
            Log a food
          </Button>
        </PlanStateCard>
      ) : null}

      {plan.state === "unsupported_timezone" ? (
        <PlanStateCard tone="amber" title="We don't recognise that time zone">
          <p className="state-card-body">
            Nothing can be planned until the time zone is a real IANA zone, such as Europe/Berlin.
          </p>
          <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "rhythm" })}>
            Edit your rhythm
          </Button>
        </PlanStateCard>
      ) : null}

      {plan.state === "ok" ? (
        <>
          {plan.hasUnknownNutrients ? (
            <PlanStateCard tone="soft" title="Some nutrients are unknown">
              <p className="state-card-body">
                We can show known food contributions. We cannot infer a gap from missing nutrition fields.
              </p>
            </PlanStateCard>
          ) : null}

          {opportunities.map((opportunity) => (
            <OpportunityCard key={opportunity.occurrence.occurrenceKey} opportunity={opportunity} onOpen={openIdea} />
          ))}

          {opportunities.length === 0 ? (
            <PlanStateCard tone="soft" title="No ideas for today">
              <p className="state-card-body">
                Nothing was planned for today. Check your quiet hours, or switch a meal back on.
              </p>
            </PlanStateCard>
          ) : null}

          {suppressed.length > 0 ? (
            <section className="card card-v5" aria-label="Not planned today">
              <p className="rhythm-label">NOT PLANNED TODAY</p>
              <ul className="plan-suppressed">
                {suppressed.map((occurrence) => (
                  <li key={occurrence.occurrenceKey} className="plan-suppressed-item">
                    <p className="plan-suppressed-when">
                      {occurrence.mealName} at {occurrence.localTime}
                    </p>
                    <p className="plan-suppressed-reason">{reasonLabel(occurrence.reason!)}</p>
                    <p className="plan-suppressed-detail">{reasonDetail(occurrence.reason!)}</p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      ) : null}

      <p className="micro-note">
        Ideas change with your diary and saved exclusions. Unknown values stay unknown.
      </p>

      {plan.state === "ok" ? (
        <Button variant="secondary" onClick={paused ? resumeToday : pauseToday}>
          {paused ? "Resume today's plan" : "Pause today's plan"}
        </Button>
      ) : null}

      <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "rhythm" })}>
        Edit meal times
      </Button>

      <div className="v5-links">
        <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "reminders" })}>
          Meal reminders
        </Button>
        <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "timing" })}>
          Food and supplement timing
        </Button>
      </div>
    </>
  );
}

function OpportunityCard({
  opportunity,
  onOpen,
}: {
  opportunity: MealOpportunity;
  onOpen: (opportunity: MealOpportunity) => void;
}) {
  const candidate = opportunity.candidate;
  if (!candidate) return null;
  const { occurrence } = opportunity;
  const tone = toneForStage(occurrence.stage);
  return (
    <section className={`opportunity-card card-${tone}`} aria-label={`Food idea for ${occurrence.mealName}`}>
      <p className={`opportunity-when tone-${tone}`}>
        {`${occurrence.reminderLocalTime ?? occurrence.localTime}  →  ${occurrence.mealName} at ${occurrence.localTime}`}
      </p>
      <p className="opportunity-title">{opportunityHeading(opportunity)}</p>
      <p className="opportunity-body">
        {servingText(candidate)}
        <br />
        {contributionSentence(candidate)}
      </p>
      <p className="opportunity-note">{supportSentence(opportunity)}</p>
      <button type="button" className="opportunity-open" onClick={() => onOpen(opportunity)}>
        Open food idea
      </button>
    </section>
  );
}

function toneForStage(stage: ToneStage): StateTone {
  if (stage === "first_meal") return "blue";
  if (stage === "mid_day") return "amber";
  return "teal";
}
