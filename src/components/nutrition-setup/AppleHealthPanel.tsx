import { useCallback, useEffect, useRef, useState } from "react";
import { todayKey } from "../../lib/dates";
import {
  isAppleHealthAvailable,
  isAppleHealthEnabled,
  readAppleHealthActiveEnergy,
  requestAppleHealthAccess,
  setAppleHealthEnabled,
} from "../../lib/appleHealth";
import { NUTRITION_ESTIMATE_NOTICE } from "../../lib/nutritionTargets";
import { healthDateLabel } from "./healthFormat";
import "../../styles/mike-nutrition-setup.css";

export type AppleHealthView =
  | "checking"
  | "offer"
  | "connecting"
  | "connected"
  | "no-data"
  | "error"
  | "unavailable"
  | "skipped";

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
 * data / access unavailable / skipped).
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

  const notNow = () => {
    // The connection is already off in this state, so nothing is claimed
    // about it: the person simply continues without it.
    setAppleHealthEnabled(false);
    setEnabled(false);
    setKilocalories(null);
    onEnabledChange?.(false);
    setView("skipped");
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
              active calories it records.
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

          {view === "skipped" ? (
            <p className="ns-body">
              You can connect later from You. Your suggested intake uses the activity level you chose.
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

            {view === "unavailable" || view === "skipped" ? (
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
                onClick={notNow}
              >
                Not now
              </button>
            ) : null}
          </div>
        </>
      ) : (
        <p className="ns-body">Checking Apple Health…</p>
      )}
    </div>
  );
}
