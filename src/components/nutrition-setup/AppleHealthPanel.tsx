import { useCallback, useEffect, useRef, useState } from "react";
import { todayKey } from "../../lib/dates";
import {
  APPLE_HEALTH_ACTIVITY_OVERRIDE_EVENT,
  APPLE_HEALTH_ACTIVITY_OVERRIDE_KEY,
  APPLE_HEALTH_WORKOUT_DAYS,
  APPLE_HEALTH_WORKOUT_SUMMARY_EVENT,
  APPLE_HEALTH_WORKOUT_SUMMARY_KEY,
  deriveActivityFromWorkouts,
  isAppleHealthActivityOverrideEnabled,
  isAppleHealthAvailable,
  isAppleHealthEnabled,
  readAppleHealthActiveEnergy,
  readStoredAppleHealthWorkoutSummary,
  requestAppleHealthAccess,
  setAppleHealthActivityOverrideEnabled,
  setAppleHealthEnabled,
  syncAppleHealthWorkoutActivity,
  type AppleHealthWorkoutSummary,
} from "../../lib/appleHealth";
import { ACTIVITY_OPTIONS, NUTRITION_ESTIMATE_NOTICE } from "../../lib/nutritionTargets";
import { healthDateLabel } from "./healthFormat";
import "../../styles/mike-nutrition-setup.css";

export type AppleHealthView =
  | "checking"
  | "offer"
  | "connecting"
  | "connected"
  | "no-data"
  | "error"
  | "unavailable";

export interface AppleHealthPanelProps {
  /** The local day to read. Defaults to today. */
  date?: string;
  /** "onboarding" is the setup flow; "settings" is the You tab. */
  variant?: "onboarding" | "settings";
  /** Leave the panel (the settings route). */
  onBack?: () => void;
  /** Continue to the next step (the onboarding flow). */
  onContinue?: () => void;
  /** The local enablement preference changed. */
  onEnabledChange?: (enabled: boolean) => void;
}

/** The request failed: the access prompt did not go through. */
const REQUEST_ERROR =
  "Mike couldn’t request access. Review Active Energy access for Mike in Apple Health, then try again.";

/** The preference could not be stored, so the connection did not change. */
const PREFERENCE_ERROR =
  "Mike couldn’t update the Apple Health connection on this device. Nothing was changed — try again.";

/**
 * The Apple Health step (design: Apple Health · optional / connected / no
 * data / access unavailable).
 *
 * The connection is offered, never assumed: the system prompt is requested
 * on an explicit tap and never on load. HealthKit does not report a read
 * denial, so a denied read and an empty read share ONE neutral state — no
 * readable data. An explicit failure is the only thing shown as an error,
 * and it is recoverable.
 *
 * The enablement preference is only claimed when it was really stored: a
 * failed write is reported as a failure, never as a connected or stopped
 * import. Nothing is invented — the amount is the one the bridge returned —
 * and no health sample is ever stored.
 */
export function AppleHealthPanel({
  date = todayKey(),
  variant = "onboarding",
  onBack,
  onContinue,
  onEnabledChange,
}: AppleHealthPanelProps) {
  const [currentView, setView] = useState<AppleHealthView>("checking");
  const [displayDate, setDisplayDate] = useState(date);
  const view = displayDate === date ? currentView : "checking";
  const [enabled, setEnabled] = useState(false);
  const [kilocalories, setKilocalories] = useState<number | null>(null);
  const [errorText, setErrorText] = useState<string>(REQUEST_ERROR);

  /**
   * Every read carries a generation. A read that was started before a
   * stop, before a date change or before the panel closed can never
   * restore a stale amount.
   */
  const generation = useRef(0);
  /** What "Try again" repeats. */
  const lastAction = useRef<"connect" | "stop">("connect");
  const read = useCallback(async (day: string) => {
    const current = ++generation.current;
    try {
      const amount = await readAppleHealthActiveEnergy(day);
      if (current !== generation.current) return; // superseded
      setKilocalories(amount);
      setView(amount == null ? "no-data" : "connected");
    } catch {
      if (current !== generation.current) return; // superseded
      setKilocalories(null);
      setView("error");
      setErrorText(REQUEST_ERROR);
    }
  }, []);

  // The panel never prompts: it only reads what was already allowed.
  useEffect(() => {
    let cancelled = false;
    setView("checking");
    setDisplayDate(date);
    setKilocalories(null);
    (async () => {
      const available = await isAppleHealthAvailable();
      if (cancelled) return;
      if (!available) {
        // The platform cannot offer the connection: there is nothing to
        // connect and nothing to ask for.
        setView("unavailable");
        return;
      }
      const on = isAppleHealthEnabled();
      setEnabled(on);
      if (on) {
        await read(date);
        return;
      }
      setView("offer");
    })();
    return () => {
      cancelled = true;
      generation.current++; // a read that is still running belongs to a closed panel
    };
  }, [date, read]);

  const connect = async () => {
    const current = ++generation.current;
    lastAction.current = "connect";
    setView("connecting");
    try {
      await requestAppleHealthAccess();
    } catch {
      if (current !== generation.current) return;
      setView("error");
      setErrorText(REQUEST_ERROR);
      return;
    }
    if (current !== generation.current) return;
    if (!setAppleHealthEnabled(true)) {
      // The preference was not stored, so the import is NOT connected.
      setView("error");
      setErrorText(PREFERENCE_ERROR);
      return;
    }
    setEnabled(true);
    onEnabledChange?.(true);
    await read(date);
  };

  const stopImporting = () => {
    generation.current++; // a read that is still running must not restore an amount
    if (!setAppleHealthEnabled(false)) {
      // The import is still on: say so instead of claiming it stopped.
      lastAction.current = "stop";
      setView("error");
      setErrorText(PREFERENCE_ERROR);
      return;
    }
    setEnabled(false);
    setKilocalories(null);
    onEnabledChange?.(false);
    setView("offer");
  };

  const title = view === "offer" ? "Bring in active calories" : "Apple Health";
  const isSettings = variant === "settings";

  return (
    <div className="ns-panel" data-testid="apple-health-panel" data-state={view}>
      {isSettings ? (
        <div className="screen-head ns-panel-head">
          <p className="mike-page-title">{title}</p>
          {onBack ? (
            <button type="button" className="mike-row-action" onClick={onBack}>
              Back
            </button>
          ) : null}
        </div>
      ) : null}

      {view !== "checking" ? (
        <>
          <h1 className="ns-title">{title}</h1>

          {view === "connected" ? (
            <>
              <p className="ns-energy-label">Active energy · {healthDateLabel(date)}</p>
              {kilocalories != null ? (
                <p className="mike-energy-value ns-energy-value" data-testid="apple-health-amount">
                  {Math.round(kilocalories)} kcal
                </p>
              ) : null}
              <p className="ns-body">Source · Apple Health</p>
              <p className="ns-body">Active calories are shown separately from suggested intake.</p>
            </>
          ) : null}

          {view === "offer" ? (
            <p className="ns-body">
              If you wear an Apple Watch or another wearable that syncs with Apple Health, Mike can read the
              active calories it records.{onContinue ? " You can connect later from You." : ""}
            </p>
          ) : null}

          {view === "no-data" ? (
            <p className="ns-body">
              No active calories are available for this day. Check your wearable’s sync and Mike’s
              Active Energy access in Apple Health.
            </p>
          ) : null}

          {view === "error" ? <p className="ns-body">{errorText}</p> : null}

          {view === "unavailable" ? (
            <p className="ns-body">
              Active calorie import is available in the Mike iPhone app on devices that support Apple Health.
            </p>
          ) : null}

          <p className="ns-note">Mike asks for read access to Active Energy only.</p>
          <p className="ns-disclaimer">{NUTRITION_ESTIMATE_NOTICE}</p>

          <div className="ns-actions">
            {view === "offer" ? (
              <button
                type="button"
                className="mike-button mike-button-full"
                data-testid="apple-health-connect"
                onClick={connect}
              >
                Connect Apple Health
              </button>
            ) : null}

            {view === "connecting" ? (
              <button type="button" className="mike-button mike-button-full" disabled>
                Connecting…
              </button>
            ) : null}

            {view === "connected" ? (
              <button
                type="button"
                className="mike-button mike-button-full"
                data-testid="apple-health-stop"
                onClick={stopImporting}
              >
                Stop importing
              </button>
            ) : null}

            {view === "no-data" ? (
              <button
                type="button"
                className="mike-button mike-button-full"
                data-testid="apple-health-refresh"
                onClick={() => read(date)}
              >
                Refresh
              </button>
            ) : null}

            {view === "error" ? (
              <button
                type="button"
                className="mike-button mike-button-full"
                data-testid="apple-health-retry"
                onClick={() => (lastAction.current === "stop" ? stopImporting() : connect())}
              >
                Try again
              </button>
            ) : null}

            {/* A denied or empty read still leaves the connection on, so the
                person can turn it off again without a successful amount. */}
            {enabled && (view === "no-data" || view === "error") ? (
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet"
                data-testid="apple-health-stop"
                onClick={stopImporting}
              >
                Stop importing
              </button>
            ) : null}

            {view === "unavailable" ? (
              onContinue ? (
                <button
                  type="button"
                  className="mike-button mike-button-full"
                  data-testid="apple-health-continue"
                  onClick={onContinue}
                >
                  Continue
                </button>
              ) : null
            ) : null}

            {onContinue && (view === "connected" || view === "no-data" || view === "error") ? (
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet"
                data-testid="apple-health-continue"
                onClick={onContinue}
              >
                Continue
              </button>
            ) : null}

            {view === "offer" && onContinue ? (
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet"
                data-testid="apple-health-not-now"
                onClick={onContinue}
              >
                Not now
              </button>
            ) : null}
          </div>

          <AppleHealthActivitySection heading="Apple Health activity" />
        </>
      ) : (
        <p className="ns-body">Checking Apple Health…</p>
      )}
    </div>
  );
}

/* ── The activity level from Apple Health workouts ───────────────────────── */

export interface AppleHealthActivitySectionProps {
  /** The heading above the section. */
  heading?: string;
}

const ACTIVITY_ACCESS_ERROR =
  "Mike couldn’t ask Apple Health for access. Check Health access for Mike in Settings, then try again.";
const ACTIVITY_READ_ERROR = "Mike couldn’t read your Apple Health workouts. Try again.";
const ACTIVITY_NO_DATA = `No Apple Health workouts in the last ${APPLE_HEALTH_WORKOUT_DAYS} days yet. Record a workout, or set your activity yourself.`;
const ACTIVITY_UNAVAILABLE = "Apple Health workouts aren’t available on this device.";
const ACTIVITY_DENIED = "Mike doesn’t have access to your Apple Health workouts. You can turn it on in Settings › Health › Data Access & Devices › Mike.";

function activityLabel(level: string | null): string {
  if (!level) return "";
  return ACTIVITY_OPTIONS.find((option) => option.id === level)?.label ?? "";
}

/**
 * The activity level that comes from Apple Health workouts (design: Apple
 * Health · connected / no readable data / platform unavailable).
 *
 * The status is always visible, the sync only happens on an explicit tap,
 * and the manual activity is never thrown away: turning the override off
 * puts the person's own choice back in charge, it does not forget it.
 *
 * Nothing is invented. A refused read, an empty window and a device that
 * cannot serve the data each say what they are, and the summary that is
 * stored is the one the bridge returned.
 */
export function AppleHealthActivitySection({ heading = "Apple Health activity" }: AppleHealthActivitySectionProps) {
  const [summary, setSummary] = useState<AppleHealthWorkoutSummary | null>(() => readStoredAppleHealthWorkoutSummary());
  const [override, setOverride] = useState<boolean>(() => isAppleHealthActivityOverrideEnabled());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const level = deriveActivityFromWorkouts(summary);
  const overrideOn = override && level != null;

  // The summary and the override can change in this tab or in another one.
  useEffect(() => {
    const refresh = () => {
      setSummary(readStoredAppleHealthWorkoutSummary());
      setOverride(isAppleHealthActivityOverrideEnabled());
    };
    const onStorage = (event: StorageEvent) => {
      if (
        event.key !== null &&
        event.key !== APPLE_HEALTH_WORKOUT_SUMMARY_KEY &&
        event.key !== APPLE_HEALTH_ACTIVITY_OVERRIDE_KEY
      ) {
        return;
      }
      refresh();
    };
    window.addEventListener(APPLE_HEALTH_WORKOUT_SUMMARY_EVENT, refresh);
    window.addEventListener(APPLE_HEALTH_ACTIVITY_OVERRIDE_EVENT, refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(APPLE_HEALTH_WORKOUT_SUMMARY_EVENT, refresh);
      window.removeEventListener(APPLE_HEALTH_ACTIVITY_OVERRIDE_EVENT, refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const sync = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNote(null);
    // A refresh reads the numbers again without touching the opt-in; a
    // first sync is the person asking for their workouts to set the level.
    const result = await syncAppleHealthWorkoutActivity(APPLE_HEALTH_WORKOUT_DAYS, { optIn: !override });
    setBusy(false);
    setSummary(readStoredAppleHealthWorkoutSummary());
    setOverride(isAppleHealthActivityOverrideEnabled());
    if (result.outcome === "synced") {
      if (!result.persisted) setError("Mike couldn’t save your workouts. Try again.");
      return;
    }
    if (result.outcome === "no_data") setNote(ACTIVITY_NO_DATA);
    else if (result.outcome === "unavailable") setNote(ACTIVITY_UNAVAILABLE);
    else if (result.outcome === "denied") setNote(ACTIVITY_DENIED);
    else if (result.outcome === "access_error") setError(ACTIVITY_ACCESS_ERROR);
    else setError(ACTIVITY_READ_ERROR);
  };

  const turnOff = () => {
    setError(null);
    setNote(null);
    if (!setAppleHealthActivityOverrideEnabled(false)) {
      setError("Mike couldn’t turn off the Apple Health activity on this device. Nothing was changed.");
      return;
    }
    setOverride(false);
  };

  return (
    <section className="ns-activity" data-testid="apple-health-activity" data-state={overrideOn ? "on" : level ? "ready" : "off"}>
      <p className="ns-group-title">{heading}</p>

      {overrideOn ? (
        <p className="ns-body" data-testid="apple-health-activity-level">
          Apple Health sets your activity level: {activityLabel(level)}.
        </p>
      ) : level ? (
        <p className="ns-body" data-testid="apple-health-activity-level">
          Apple Health suggests: {activityLabel(level)}.
        </p>
      ) : override ? (
        <p className="ns-body">Using your manual activity until workouts are available.</p>
      ) : (
        <p className="ns-body">Apple Health workouts aren’t connected yet.</p>
      )}

      {overrideOn ? (
        <p className="ns-note">Your own activity choice is kept for when you turn this off.</p>
      ) : null}

      {error ? (
        <p className="ns-error" role="alert">
          {error}
        </p>
      ) : null}
      {note ? (
        <p className="ns-note" role="status">
          {note}
        </p>
      ) : null}

      <div className="ns-actions">
        <button
          type="button"
          className="mike-button mike-button-full"
          data-testid="apple-health-activity-sync"
          disabled={busy}
          onClick={() => void sync()}
        >
          {busy ? "Syncing…" : summary ? "Refresh workouts" : "Sync Apple Health workouts"}
        </button>
        {override ? (
          <button
            type="button"
            className="mike-button mike-button-full mike-button-quiet"
            data-testid="apple-health-activity-stop"
            disabled={busy}
            onClick={turnOff}
          >
            Use my manual activity
          </button>
        ) : null}
      </div>
    </section>
  );
}
