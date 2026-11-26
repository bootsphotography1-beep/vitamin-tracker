import { useEffect, useState } from "react";
import { useAppState } from "../state/AppStateContext";
import { useReminders } from "../state/ReminderContext";
import { CONSENT_VERSION, MAX_LEAD_MINUTES, MIN_LEAD_MINUTES } from "../data/planVersions";
import { buildPrivatePayload } from "../lib/notificationPayload";
import { formatTime12h } from "../lib/localTime";
import { capabilityLabel, detectPreviewTransport } from "../lib/notificationTransport";
import { Button } from "./ui/Button";
import { PlanStateCard } from "./PlanStateCard";

/** Meal reminders (v5 context: light/dark reminders).
 *
 *  Planning is OFF until the user turns it on here and saves, with a
 *  schedule already saved and the current consent version. Nothing in this
 *  screen asks the browser for permission and nothing is ever sent: the
 *  transport is preview-only, and the screen says so. */
export function RemindersScreen() {
  const { dispatch } = useAppState();
  const { schedule, consent, preferences, plan, setLeadMinutes, grantConsent, revokeConsent } =
    useReminders();

  const [planningOn, setPlanningOn] = useState(consent.granted);
  const [leadText, setLeadText] = useState(String(preferences.leadMinutes));
  const [leadError, setLeadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setPlanningOn(consent.granted);
  }, [consent.granted, consent.version]);

  useEffect(() => {
    setLeadText(String(preferences.leadMinutes));
  }, [preferences.leadMinutes]);

  const transport = detectPreviewTransport();
  const payload = buildPrivatePayload("preview-occurrence");
  const scheduleSaved = schedule != null;
  const consentStale = consent.version !== CONSENT_VERSION;
  const leadValue = Number(leadText);
  const leadValid = Number.isFinite(leadValue) && leadValue >= MIN_LEAD_MINUTES && leadValue <= MAX_LEAD_MINUTES;

  const onToggle = () => {
    if (!scheduleSaved) {
      setNotice("Save your meal rhythm first, then you can turn reminder planning on.");
      return;
    }
    setNotice(null);
    setPlanningOn((v) => !v);
  };

  const onSave = () => {
    if (!scheduleSaved) {
      setNotice("Save your meal rhythm first. Reminder planning needs a saved schedule.");
      dispatch({ type: "toast", toast: { kind: "error", message: "Save your meal rhythm first" } });
      return;
    }
    if (!leadValid) {
      setLeadError(`Use a lead time between ${MIN_LEAD_MINUTES} and ${MAX_LEAD_MINUTES} minutes.`);
      return;
    }
    setLeadError(null);
    const lead = setLeadMinutes(leadValue);
    if (!lead.ok) {
      setLeadError(lead.error ?? "That lead time cannot be saved.");
      return;
    }
    if (planningOn) {
      grantConsent();
      dispatch({ type: "toast", toast: { kind: "success", message: "Reminder settings saved" } });
    } else {
      revokeConsent();
      dispatch({ type: "toast", toast: { kind: "info", message: "Reminder planning is off" } });
    }
    setNotice(null);
  };

  const onRevoke = () => {
    revokeConsent();
    setPlanningOn(false);
    dispatch({ type: "toast", toast: { kind: "info", message: "Reminder planning was turned off" } });
  };

  const quietFrom = schedule?.quietFrom ?? plan.quiet.from;
  const quietUntil = schedule?.quietUntil ?? plan.quiet.to;

  return (
    <>
      <div className="screen-head">
        <h1 className="heading" tabIndex={-1}>Meal reminders</h1>
      </div>
      <p className="screen-sub">A timely food idea, with your privacy built in.</p>

      {consentStale ? (
        <PlanStateCard tone="amber" title="Reminder planning needs your confirmation again">
          <p className="state-card-body">
            The consent wording changed. Save your settings below to confirm it again.
          </p>
        </PlanStateCard>
      ) : null}

      {consent.revokedAt && !consent.granted ? (
        <PlanStateCard tone="plum" title="Reminder planning was turned off">
          <p className="state-card-body">Turn it back on below whenever you want to.</p>
        </PlanStateCard>
      ) : null}

      {!scheduleSaved ? (
        <PlanStateCard tone="blue" title="Reminders are off">
          <p className="state-card-body">Set your meals first. Saving a schedule never turns reminders on.</p>
          <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "rhythm" })}>
            Set your rhythm
          </Button>
        </PlanStateCard>
      ) : null}

      <section className="card card-v5" aria-label="Plan reminders">
        <div className="switch-row">
          <span className="switch-text">
            <span className="switch-label">Plan meal reminders</span>
            <span className="switch-description">
              {planningOn ? "On · ideas are prepared before each meal" : "Off until you choose to enable"}
            </span>
          </span>
          <button
            type="button"
            role="switch"
            className="switch"
            aria-checked={planningOn}
            aria-label="Plan meal reminders"
            onClick={onToggle}
          >
            <span className="switch-thumb" />
          </button>
        </div>
        <div className="lead-row">
          <span className="switch-label">Before each meal</span>
          <span className="lead-wrap">
            <input
              className="lead-input"
              type="number"
              inputMode="numeric"
              min={MIN_LEAD_MINUTES}
              max={MAX_LEAD_MINUTES}
              value={leadText}
              aria-label="Minutes before each meal"
              onChange={(e) => setLeadText(e.target.value)}
            />
            <span className="lead-unit" aria-hidden="true">
              min
            </span>
          </span>
        </div>
        {leadError ? (
          <p className="rhythm-error" role="alert">
            {leadError}
          </p>
        ) : (
          <p className="small-text">
            At most one reminder per meal and {plan.caps.perDay} per day.
          </p>
        )}
        {notice ? (
          <p className="rhythm-error" role="status">
            {notice}
          </p>
        ) : null}
      </section>

      <section className="card card-v5 card-soft" aria-label="Lock-screen preview">
        <p className="rhythm-label">Lock-screen preview</p>
        <div className="payload-preview">
          <p className="payload-title">{payload.title}</p>
          <p className="payload-body">{payload.body}</p>
          <p className="payload-hint">{payload.hint}</p>
        </div>
        <p className="small-text">Food and nutrient details stay inside Mike.</p>
      </section>

      <section className="card card-v5 card-plum" aria-label="Quiet hours">
        <p className="switch-label tone-plum">Quiet hours come first</p>
        <p className="small-text">
          {scheduleSaved
            ? `No reminders from ${formatTime12h(quietFrom)} to ${formatTime12h(quietUntil)}. Pause or skip a meal at any time.`
            : "Set your quiet hours in Your meal rhythm. Pause or skip a meal at any time."}
        </p>
      </section>

      <section className="card card-v5 card-amber" aria-label="Delivery capability">
        <p className="switch-label tone-amber">{capabilityLabel(transport.capability)}</p>
        <p className="small-text">
          You can save your plan and preview it here. No notifications are sent.
        </p>
      </section>

      <Button onClick={onSave}>Save reminder settings</Button>

      {consent.granted ? (
        <Button variant="secondary" onClick={onRevoke}>
          Turn off reminder planning
        </Button>
      ) : null}

      <div className="v5-links">
        <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "rhythm" })}>
          Edit meal times
        </Button>
        <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "dailyPlan" })}>
          Your day, gently planned
        </Button>
      </div>
    </>
  );
}
