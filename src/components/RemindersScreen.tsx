import { useEffect, useState } from "react";
import { useAppState } from "../state/AppStateContext";
import { useReminders } from "../state/ReminderContext";
import { CONSENT_VERSION, MAX_LEAD_MINUTES, MIN_LEAD_MINUTES } from "../data/planVersions";
import { todayKey } from "../lib/dates";
import { formatTime12h } from "../lib/localTime";
import { capabilityLabel, detectPreviewTransport } from "../lib/notificationTransport";
import { isNativeNotificationsAvailable } from "../lib/nativeNotifications";
import { MikeMascot } from "./motion/MikeMascot";
import { Button } from "./ui/Button";
import { PlanStateCard } from "./PlanStateCard";
import "../styles/mike-lockscreen.css";

export function RemindersScreen() {
  const { dispatch } = useAppState();
  const {
    schedule,
    consent,
    preferences,
    plan,
    setLeadMinutes,
    grantConsent,
    revokeConsent,
    privacyMode,
    setPrivacyMode,
    widgetSnapshot,
    nativeNotificationAccess,
    enableNativeNotifications,
    sendNativeTestNotification,
  } = useReminders();

  const [planningOn, setPlanningOn] = useState(consent.granted);
  const [leadText, setLeadText] = useState(String(preferences.leadMinutes));
  const [leadError, setLeadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [testStatus, setTestStatus] = useState<string | null>(null);
  const [sendingTest, setSendingTest] = useState(false);

  useEffect(() => {
    setPlanningOn(consent.granted);
  }, [consent.granted, consent.version]);

  useEffect(() => {
    setLeadText(String(preferences.leadMinutes));
  }, [preferences.leadMinutes]);

  const transport = detectPreviewTransport();
  const scheduleSaved = schedule != null;
  const consentStale = consent.version !== CONSENT_VERSION;
  const leadValue = Number(leadText);
  const leadValid = Number.isFinite(leadValue) && leadValue >= MIN_LEAD_MINUTES && leadValue <= MAX_LEAD_MINUTES;

  const nativeAvailable = isNativeNotificationsAvailable();
  const access = nativeNotificationAccess;
  const canSendTest = access.supported && (access.status === "authorized" || access.status === "provisional");
  const accessLabel = access.supported
    ? { authorized: "Authorized", provisional: "Provisional", denied: "Denied", not_determined: "Off" }[access.status]
    : "Unavailable";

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

  const isPrivate = privacyMode === "private";

  const headline = widgetSnapshot.headline;
  const timeRow = widgetSnapshot.timeRange ?? "Mike · Open to view";
  const footerText = isPrivate
    ? "Food and nutrient details stay inside Mike."
    : `${widgetSnapshot.mealsLogged ?? "—"} of 3 meals logged today · ${
        widgetSnapshot.energyLogged == null ? "—" : Math.round(widgetSnapshot.energyLogged).toLocaleString("en-US")
      } / ${widgetSnapshot.energyTarget == null ? "—" : Math.round(widgetSnapshot.energyTarget).toLocaleString("en-US")} kcal`;
  const quickLogMeal = widgetSnapshot.mealSlot;

  const onQuickLog = () => {
    dispatch({ type: "navigate", view: "diary" });
    dispatch({ type: "setDate", date: todayKey() });
    dispatch({ type: "openSearch", meal: quickLogMeal ?? undefined });
  };

  const onSendTest = async () => {
    setSendingTest(true);
    setTestStatus(null);
    const ok = await sendNativeTestNotification();
    setTestStatus(ok ? "Test notification scheduled" : "Test notification could not be scheduled");
    setSendingTest(false);
  };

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
            className="switch mike-reminder-switch"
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

      <section
        className="mike-lockscreen-preview"
        aria-label="Lock-screen preview"
        data-testid="mike-lockscreen-preview"
      >
        <div className="mike-lockscreen-body">
          <div className="mike-lockscreen-emblem" aria-hidden="true">
            <MikeMascot size={36} variant="wordmark" />
          </div>
          <div className="mike-lockscreen-copy">
            <h2>{headline}</h2>
            <p>{timeRow}</p>
          </div>
          <button
            type="button"
            className="mike-lockscreen-log"
            aria-label={quickLogMeal ? `Quick log ${quickLogMeal}` : "Quick log"}
            onClick={onQuickLog}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <p className="mike-lockscreen-footer">{footerText}</p>
      </section>

      <section className="card card-v5" aria-label="Lock-screen privacy">
        <div className="switch-row">
          <span className="switch-text">
            <span className="switch-label">Private lock screen</span>
            <span className="switch-description">
              {isPrivate ? "Hides meal names and calories" : "Shows meal and calorie progress on the Lock Screen and widget"}
            </span>
          </span>
          <button
            type="button"
            role="switch"
            className="switch mike-reminder-switch"
            aria-checked={isPrivate}
            aria-label="Private lock screen"
            data-testid="lockscreen-privacy-toggle"
            onClick={() => setPrivacyMode(isPrivate ? "progress" : "private")}
          >
            <span className="switch-thumb" />
          </button>
        </div>
      </section>

      {nativeAvailable ? (
        <section className="card card-v5" aria-label="iOS notifications and widget">
          <p className="switch-label">iOS notifications &amp; widget</p>
          <p className="small-text">Status · {accessLabel}</p>
          <div className="v5-links">
            <Button
              variant="secondary"
              onClick={() => void enableNativeNotifications()}
              disabled={!access.supported || access.status !== "not_determined"}
            >
              Enable iOS notifications
            </Button>
            <Button variant="secondary" onClick={() => void onSendTest()} disabled={!canSendTest || sendingTest}>
              Send test notification
            </Button>
          </div>
          {testStatus ? <p className="small-text" role="status">{testStatus}</p> : null}
          {access.status === "denied" ? <p className="small-text">Allow notifications for Mike in iOS Settings.</p> : null}
          {access.widgetKitAvailable ? (
            <p className="small-text">To add the widget, edit the Home Screen or Lock Screen and choose Mike.</p>
          ) : null}

        </section>
      ) : (
        <section className="card card-v5 card-amber" aria-label="Delivery capability">
          <p className="switch-label tone-amber">{capabilityLabel(transport.capability)}</p>
          <p className="small-text">
            You can save your plan and preview it here. No notifications are sent.
          </p>
        </section>
      )}

      <section className="card card-v5 card-plum" aria-label="Quiet hours">
        <p className="switch-label tone-plum">Quiet hours come first</p>
        <p className="small-text">
          {scheduleSaved
            ? `No reminders from ${formatTime12h(quietFrom)} to ${formatTime12h(quietUntil)}. Pause or skip a meal at any time.`
            : "Set your quiet hours in Your meal rhythm. Pause or skip a meal at any time."}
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