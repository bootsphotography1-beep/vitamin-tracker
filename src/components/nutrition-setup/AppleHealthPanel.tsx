import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { msg, t, useT } from "../../i18n";
import { todayKey } from "../../lib/dates";
import {
  APPLE_HEALTH_ACTIVITY_OVERRIDE_EVENT,
  APPLE_HEALTH_ACTIVITY_OVERRIDE_KEY,
  APPLE_HEALTH_MEAL_WRITE_EVENT,
  APPLE_HEALTH_MEAL_WRITE_KEY,
  APPLE_HEALTH_WORKOUT_DAYS,
  APPLE_HEALTH_WORKOUT_SUMMARY_EVENT,
  APPLE_HEALTH_WORKOUT_SUMMARY_KEY,
  APPLE_HEALTH_WRITE_ERROR_EVENT,
  clearAppleHealthWriteError,
  deriveActivityFromWorkouts,
  getLastAppleHealthWriteError,
  isAppleHealthActivityOverrideEnabled,
  isAppleHealthAvailable,
  isAppleHealthEnabled,
  isAppleHealthMealWriteEnabled,
  readAppleHealthDailyEnergy,
  readStoredAppleHealthWorkoutSummary,
  requestAppleHealthAccess,
  setAppleHealthActivityOverrideEnabled,
  setAppleHealthEnabled,
  setAppleHealthMealWriteEnabled,
  syncAppleHealthWorkoutActivity,
  type AppleHealthWorkoutSummary,
  type MikeHealthDailyEnergy,
} from "../../lib/appleHealth";
import { ACTIVITY_OPTIONS, NUTRITION_ESTIMATE_NOTICE } from "../../lib/nutritionTargets";
import { OnboardingBuddyFace } from "../onboarding/OnboardingIdentity";
import { healthDateLabel } from "./healthFormat";

export type AppleHealthView =
  | "checking"
  | "offer"
  | "connecting"
  | "connected"
  | "no-data"
  | "error"
  | "unavailable";

/** Remembers that first-run setup already put the Apple Health question to the
 *  person ("connected" or "declined"), so the step is never repeated. */
export const APPLE_HEALTH_ONBOARDING_OFFER_KEY = "mike:apple-health-onboarding-offer:v1";

export function hasAnsweredAppleHealthOffer(): boolean {
  try {
    return window.localStorage.getItem(APPLE_HEALTH_ONBOARDING_OFFER_KEY) != null;
  } catch {
    return false;
  }
}

export function recordAppleHealthOfferAnswer(answer: "connected" | "declined"): void {
  try {
    window.localStorage.setItem(APPLE_HEALTH_ONBOARDING_OFFER_KEY, answer);
  } catch {
    // Not stored: the offer may be shown again. That is harmless.
  }
}

/** What the first-run offer says. It only promises what the native bridge
 *  really reads (active and resting energy, workouts, body weight, sleep). */
const ONBOARDING_OFFER_LEAD = msg(
  "Optional. With Apple Health, Mike can use your active and resting energy to estimate how much you burn each day, which helps set your calorie target.",
);
const ONBOARDING_OFFER_READS = msg(
  "Mike also reads your workouts, weight and sleep where available, so you can follow them next to what you eat. You choose what to share in Apple’s sheet, and you can change it any time in You.",
);

export interface AppleHealthPanelProps {
  /** The local day to read. Defaults to today. */
  date?: string;
  /** "onboarding" is the setup flow; "settings" is the You tab. */
  variant?: "onboarding" | "settings";
  /** Leave the panel (the settings route). */
  onBack?: () => void;
  /** Continue to the next step (the onboarding flow). */
  onContinue?: () => void;
  /** The heading ref the setup uses to move focus when the step opens. */
  headingRef?: RefObject<HTMLHeadingElement>;
  /** The local enablement preference changed. */
  onEnabledChange?: (enabled: boolean) => void;
}

/** The request failed: the access prompt did not go through. */
const REQUEST_ERROR = msg(
  "Mike couldn’t request access. Review Health access for Mike in Apple Health, then try again.",
);

/** The preference could not be stored, so the connection did not change. */
const PREFERENCE_ERROR = msg(
  "Mike couldn’t update the Apple Health connection. Nothing was changed — try again.",
);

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
  headingRef,
  onEnabledChange,
}: AppleHealthPanelProps) {
  const t = useT();
  const [currentView, setView] = useState<AppleHealthView>("checking");
  const [displayDate, setDisplayDate] = useState(date);
  const view = displayDate === date ? currentView : "checking";
  const [enabled, setEnabled] = useState(false);
  const [energy, setEnergy] = useState<MikeHealthDailyEnergy | null>(null);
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
      const reading = await readAppleHealthDailyEnergy(day);
      if (current !== generation.current) return; // superseded
      setEnergy(reading);
      setView(reading.totalKcal == null ? "no-data" : "connected");
    } catch {
      if (current !== generation.current) return; // superseded
      setEnergy(null);
      setView("error");
      setErrorText(REQUEST_ERROR);
    }
  }, []);

  // The panel never prompts: it only reads what was already allowed.
  useEffect(() => {
    let cancelled = false;
    setView("checking");
    setDisplayDate(date);
    setEnergy(null);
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
    if (!isSettings) recordAppleHealthOfferAnswer("connected");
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
    setEnergy(null);
    onEnabledChange?.(false);
    setView("offer");
  };

  const isSettings = variant === "settings";
  const isOnboardingOffer = !isSettings && view === "offer";
  const title = isOnboardingOffer ? t("Bring in Apple Health") : view === "offer" ? t("Bring in active calories") : "Apple Health";

  // The panel only knows its answer after the availability check, so focus
  // moves to the heading once the offer (or its result) is on screen.
  const focused = useRef(false);
  useEffect(() => {
    if (isSettings || view === "checking" || focused.current) return;
    focused.current = true;
    headingRef?.current?.focus({ preventScroll: true });
  }, [isSettings, view, headingRef]);

  const declineOffer = () => {
    recordAppleHealthOfferAnswer("declined");
    onContinue?.();
  };
  const bothEnergyPresent = energy != null && energy.activeKcal != null && energy.restingKcal != null;
  const connectedLabel = bothEnergyPresent
    ? t("Calories out · {date}", { date: healthDateLabel(date) })
    : energy?.restingKcal != null && energy.activeKcal == null
      ? t("Resting energy · {date}", { date: healthDateLabel(date) })
      : t("Active energy · {date}", { date: healthDateLabel(date) });

  return (
    <div className="ns-panel" data-testid="apple-health-panel" data-state={view}>
      {isSettings ? (
        <div className="screen-head ns-panel-head">
          <p className="mike-page-title">{title}</p>
          {onBack ? (
            <button type="button" className="mike-row-action" onClick={onBack}>
              {t("Back")}
            </button>
          ) : null}
        </div>
      ) : null}

      {view !== "checking" ? (
        <>
          {isOnboardingOffer ? (
            <div className="fm-step-intro">
              <div>
                <h1 ref={headingRef} className="ns-title" tabIndex={-1}>{title}</h1>
                <p className="ns-body">{t(ONBOARDING_OFFER_LEAD)}</p>
              </div>
              <div className="fm-step-mascot" aria-hidden="true">
                <OnboardingBuddyFace size={62} />
              </div>
            </div>
          ) : (
            <h1 ref={headingRef} className="ns-title" tabIndex={-1}>{title}</h1>
          )}

          {view === "connected" ? (
            <>
              <p className="ns-energy-label">{connectedLabel}</p>
              {energy?.totalKcal != null ? (
                <p className="mike-energy-value ns-energy-value" data-testid="apple-health-amount">
                  {Math.round(energy.totalKcal)} kcal
                </p>
              ) : null}
              {bothEnergyPresent ? (
                <p className="ns-note" data-testid="apple-health-energy-breakdown">
                  {t("Active {active} kcal · Resting {resting} kcal", { active: Math.round(energy.activeKcal!), resting: Math.round(energy.restingKcal!) })}
                </p>
              ) : null}
              <p className="ns-body">{t("Source · Apple Health")}</p>
              <p className="ns-body">
                {bothEnergyPresent
                  ? t("Calories out are shown separately from suggested intake.")
                  : t("Active calories are shown separately from suggested intake.")}
              </p>
            </>
          ) : null}

          {isOnboardingOffer ? <p className="ns-body">{t(ONBOARDING_OFFER_READS)}</p> : null}

          {view === "offer" && !isOnboardingOffer ? (
            <p className="ns-body">
              {onContinue
                ? t("If you wear an Apple Watch or another wearable that syncs with Apple Health, Mike can read the active and resting energy, workouts, body weight, and sleep it records. You can connect later from You.")
                : t("If you wear an Apple Watch or another wearable that syncs with Apple Health, Mike can read the active and resting energy, workouts, body weight, and sleep it records.")}
            </p>
          ) : null}

          {view === "no-data" ? (
            <p className="ns-body">
              {t("No active or resting calories are available for this day. Check your wearable’s sync and Mike’s Health access in Apple Health.")}
            </p>
          ) : null}

          {view === "error" ? <p className="ns-body">{t(errorText)}</p> : null}

          {view === "unavailable" ? (
            <p className="ns-body">
              {t("Apple Health sync is available in the Mike iPhone app when Apple Health is supported.")}
            </p>
          ) : null}

          {isOnboardingOffer ? null : (
            <p className="ns-note">
              {t("Mike asks to read active and resting energy, workouts, body weight, and sleep (read-only unless you turn on Save meals to Apple Health).")}
            </p>
          )}
          <p className="ns-disclaimer">{t(NUTRITION_ESTIMATE_NOTICE)}</p>

          <div className="ns-actions">
            {view === "offer" ? (
              <button
                type="button"
                className="mike-button mike-button-full"
                data-testid="apple-health-connect"
                onClick={connect}
              >
                {t("Connect Apple Health")}
              </button>
            ) : null}

            {view === "connecting" ? (
              <button type="button" className="mike-button mike-button-full" disabled>
                {t("Connecting…")}
              </button>
            ) : null}

            {view === "connected" ? (
              <button
                type="button"
                className="mike-button mike-button-full"
                data-testid="apple-health-stop"
                onClick={stopImporting}
              >
                {t("Stop importing")}
              </button>
            ) : null}

            {view === "no-data" ? (
              <button
                type="button"
                className="mike-button mike-button-full"
                data-testid="apple-health-refresh"
                onClick={() => read(date)}
              >
                {t("Refresh")}
              </button>
            ) : null}

            {view === "error" ? (
              <button
                type="button"
                className="mike-button mike-button-full"
                data-testid="apple-health-retry"
                onClick={() => (lastAction.current === "stop" ? stopImporting() : connect())}
              >
                {t("Try again")}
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
                {t("Stop importing")}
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
                  {t("Continue")}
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
                {t("Continue")}
              </button>
            ) : null}

            {view === "offer" && onContinue ? (
              <button
                type="button"
                className="mike-button mike-button-full mike-button-quiet"
                data-testid="apple-health-not-now"
                onClick={declineOffer}
              >
                {t("Not now")}
              </button>
            ) : null}
          </div>

          {isSettings ? (
            <>
              <AppleHealthMealWriteSection unavailable={view === "unavailable"} />

              <AppleHealthActivitySection heading={t("Apple Health activity")} />
            </>
          ) : null}
        </>
      ) : (
        <p className="ns-body">{t("Checking Apple Health…")}</p>
      )}
    </div>
  );
}

/* ── Save logged meals to Apple Health ─────────────────────────────────────── */

const MEAL_WRITE_ACCESS_ERROR = msg(
  "Mike couldn’t request access to save meals. Review Health access for Mike in Apple Health, then try again.",
);
const MEAL_WRITE_STORAGE_ERROR = msg(
  "Mike couldn’t update the meal sync setting. Nothing was changed — try again.",
);

export function AppleHealthMealWriteSection({ unavailable }: { unavailable: boolean }) {
  const t = useT();
  const [mealWriteEnabled, setMealWriteEnabled] = useState<boolean>(() => isAppleHealthMealWriteEnabled());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastWriteError, setLastWriteError] = useState<string | null>(() => getLastAppleHealthWriteError());

  useEffect(() => {
    const refreshOptIn = () => setMealWriteEnabled(isAppleHealthMealWriteEnabled());
    const refreshError = () => setLastWriteError(getLastAppleHealthWriteError());
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === APPLE_HEALTH_MEAL_WRITE_KEY) {
        refreshOptIn();
      }
    };
    window.addEventListener(APPLE_HEALTH_MEAL_WRITE_EVENT, refreshOptIn);
    window.addEventListener(APPLE_HEALTH_WRITE_ERROR_EVENT, refreshError);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(APPLE_HEALTH_MEAL_WRITE_EVENT, refreshOptIn);
      window.removeEventListener(APPLE_HEALTH_WRITE_ERROR_EVENT, refreshError);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const toggle = async () => {
    if (busy || unavailable) return;
    setError(null);

    if (mealWriteEnabled) {
      if (!setAppleHealthMealWriteEnabled(false)) {
        setError(MEAL_WRITE_STORAGE_ERROR);
        return;
      }
      setMealWriteEnabled(false);
      return;
    }

    setBusy(true);
    try {
      await requestAppleHealthAccess();
    } catch {
      setBusy(false);
      setError(MEAL_WRITE_ACCESS_ERROR);
      return;
    }
    setBusy(false);

    if (!setAppleHealthMealWriteEnabled(true)) {
      setError(MEAL_WRITE_STORAGE_ERROR);
      return;
    }
    clearAppleHealthWriteError();
    setMealWriteEnabled(true);
  };

  const isOn = !unavailable && mealWriteEnabled;

  return (
    <section
      className="ns-activity"
      data-testid="apple-health-meal-write"
      data-state={unavailable ? "unavailable" : isOn ? "on" : "off"}
    >
      <p className="ns-group-title">{t("Meal sync")}</p>
      <button
        type="button"
        role="switch"
        aria-checked={isOn}
        disabled={busy || unavailable}
        className={`ns-choice-card${isOn ? " is-selected" : ""}`}
        data-testid="apple-health-meal-write-toggle"
        onClick={() => void toggle()}
      >
        <span className="ns-choice-copy">
          <span className="ns-choice-title">{t("Save meals to Apple Health")}</span>
          <span className="ns-choice-hint">
            {unavailable
              ? t("Available in the Mike iPhone app")
              : busy
                ? t("Requesting Apple Health access…")
                : isOn
                  ? t("On · saves logged calories and macros")
                  : t("Off · nothing is written to Apple Health")}
          </span>
        </span>
        <span className="ns-note" aria-hidden="true">
          {unavailable ? t("Unavailable") : isOn ? t("On") : t("Off")}
        </span>
      </button>
      {unavailable ? (
        <p className="ns-body">
          {t("Saving logged meals to Apple Health is available in the Mike iPhone app when Apple Health is supported.")}
        </p>
      ) : (
        <p className="ns-note">
          {t("Saves calories, protein, carbs, and fat as you log, edit, or remove meals. Existing entries aren’t uploaded retroactively.")}
        </p>
      )}
      {error ? (
        <p className="ns-error" role="alert" data-testid="apple-health-meal-write-error">
          {t(error)}
        </p>
      ) : null}
      {!error && lastWriteError ? (
        <p className="ns-error" role="status" data-testid="apple-health-meal-write-last-error">
          {t(lastWriteError)}
        </p>
      ) : null}
    </section>
  );
}

/* ── The activity level from Apple Health workouts ───────────────────────── */

export interface AppleHealthActivitySectionProps {
  /** The heading above the section. */
  heading?: string;
}

const ACTIVITY_ACCESS_ERROR = msg(
  "Mike couldn’t ask Apple Health for access. Check Health access for Mike in Settings, then try again.",
);
const ACTIVITY_READ_ERROR = msg("Mike couldn’t read your Apple Health workouts. Try again.");
const ACTIVITY_NO_DATA = msg("Nothing’s recorded in Apple Health in the last {days} days yet. Your level updates on its own as soon as it is.");
const ACTIVITY_UNAVAILABLE = msg("Apple Health workouts aren’t available right now.");
const ACTIVITY_DENIED = msg("Mike doesn’t have access to your Apple Health workouts. You can turn it on in Settings › Health › Data Access & Devices › Mike.");

function activityLabel(level: string | null): string {
  if (!level) return "";
  const label = ACTIVITY_OPTIONS.find((option) => option.id === level)?.label;
  return label ? t(label) : "";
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
export function AppleHealthActivitySection({ heading }: AppleHealthActivitySectionProps) {
  const t = useT();
  const title = heading ?? t("Apple Health activity");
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
      if (!result.persisted) setError(msg("Mike couldn’t save your workouts. Try again."));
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
      setError(msg("Mike couldn’t turn off the Apple Health activity. Nothing was changed."));
      return;
    }
    setOverride(false);
  };

  return (
    <section className="ns-activity" data-testid="apple-health-activity" data-state={overrideOn ? "on" : level ? "ready" : "off"}>
      <p className="ns-group-title">{title}</p>

      {overrideOn ? (
        <p className="ns-body" data-testid="apple-health-activity-level">
          {t("Apple Health sets your activity level: {level}.", { level: activityLabel(level) })}
        </p>
      ) : level ? (
        <p className="ns-body" data-testid="apple-health-activity-level">
          {t("Apple Health suggests: {level}.", { level: activityLabel(level) })}
        </p>
      ) : override ? (
        <p className="ns-body">{t("Apple Health will set your activity level as soon as it has workouts or movement to go on. Until then, Mike uses your own choice.")}</p>
      ) : (
        <p className="ns-body">{t("Apple Health workouts aren’t connected yet.")}</p>
      )}

      {overrideOn ? (
        <p className="ns-note">{t("Your own activity choice is kept for when you turn this off.")}</p>
      ) : null}

      {error ? (
        <p className="ns-error" role="alert">
          {t(error)}
        </p>
      ) : null}
      {note ? (
        <p className="ns-note" role="status">
          {note === ACTIVITY_NO_DATA ? t(ACTIVITY_NO_DATA, { days: APPLE_HEALTH_WORKOUT_DAYS }) : t(note)}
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
          {busy ? t("Syncing…") : summary ? t("Refresh workouts") : t("Sync Apple Health workouts")}
        </button>
        {override ? (
          <button
            type="button"
            className="mike-button mike-button-full mike-button-quiet"
            data-testid="apple-health-activity-stop"
            disabled={busy}
            onClick={turnOff}
          >
            {t("Use my manual activity")}
          </button>
        ) : null}
      </div>
    </section>
  );
}
