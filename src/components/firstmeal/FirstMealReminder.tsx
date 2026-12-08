import { useMemo, useRef, useState } from "react";
import { useAppState } from "../../state/AppStateContext";
import { getStreakWeekStrip, getTrackingStreaks } from "../../lib/trackingStreaks";
import { mealMoment } from "../../lib/mikeMealMoment";
import { dailyReminderLine } from "../../lib/dailyReminder";
import { MikeMascot } from "../motion/MikeMascot";
import { MikeWordmark } from "../motion/MikeWordmark";
import { Icon } from "../ui/Icon";

export interface ReminderTime {
  hour: number;
  minute: number;
}

export interface FirstMealReminderProps {
  /** When the first meal was logged (ms). Sets the suggested time. */
  firstLogAt: number | null;
  /** Turn the daily reminder on (asks iOS for permission). Absent where
   *  reminders can't be scheduled; the screen then only shows the streak. */
  onEnable?: (time: ReminderTime & { source: "first-log" | "manual" }) => Promise<{ ok: boolean }>;
  onDone: () => void;
  /** The clock (tests pin it). */
  now?: Date;
}

/** "8 am", "8:30 am". */
export function reminderTimeLabel({ hour, minute }: ReminderTime): string {
  const suffix = hour < 12 ? "am" : "pm";
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return minute === 0 ? `${h12} ${suffix}` : `${h12}:${String(minute).padStart(2, "0")} ${suffix}`;
}

/** The hour of the first log, rounded down: 8:12 → 8:00. */
export function firstReminderTime(firstLogAt: number | null, now: Date): ReminderTime {
  const at = firstLogAt == null ? now : new Date(firstLogAt);
  return { hour: at.getHours(), minute: 0 };
}

/** The line tomorrow's notification will say (the same builder as the
 *  scheduled reminder). */
export function reminderPreviewLine(time: ReminderTime, nextDay: number): string {
  return dailyReminderLine(time.hour, time.minute, nextDay);
}

/** "See you tomorrow?" (onboarding v2, Figma 38:486): the Day 1 streak and
 *  one opt-in daily reminder at the hour of the first log. iOS permission is
 *  asked only when the person taps the reminder button. */
export function FirstMealReminder({ firstLogAt, onEnable, onDone: onDoneProp, now: nowProp }: FirstMealReminderProps) {
  const { state } = useAppState();
  /** The screen closes once, whichever of "Remind me" or "Not now" lands first. */
  const done = useRef(false);
  const onDone = () => {
    if (done.current) return;
    done.current = true;
    onDoneProp();
  };
  const [now] = useState(() => nowProp ?? new Date());
  const [time, setTime] = useState<ReminderTime>(() => firstReminderTime(firstLogAt, now));
  const [manual, setManual] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const streak = useMemo(() => getTrackingStreaks(state.diary, now).days, [state.diary, now]);
  const week = useMemo(() => getStreakWeekStrip(state.diary, now), [state.diary, now]);
  const label = reminderTimeLabel(time);
  const loggedAt = firstLogAt == null ? null : new Date(firstLogAt);
  const loggedMeal = loggedAt ? mealMoment(loggedAt).slot : null;

  const enable = async () => {
    if (!onEnable || busy) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await onEnable({ ...time, source: manual ? "manual" : "first-log" });
      if (!outcome.ok) {
        setError("Notifications are off for Mike. You can turn them on in iPhone Settings, then here in Settings.");
        setBusy(false);
        return;
      }
      onDone();
    } catch {
      setError("Couldn’t set the reminder. Try again, or turn it on later in Settings.");
      setBusy(false);
    }
  };

  return (
    <div className="fm-inner fm-reminder" data-testid="fm-reminder">
      <div className="fm-top">
        <MikeWordmark className="fm-wordmark" size={28} />
      </div>

      <h1 className="fm-title" tabIndex={-1}>See you tomorrow?</h1>
      <p className="fm-body">
        {loggedAt && loggedMeal
          ? `You logged ${loggedMeal === "snacks" ? "a snack" : loggedMeal} at ${reminderTimeLabel({ hour: loggedAt.getHours(), minute: loggedAt.getMinutes() })}, so Mike will check in at ${label}. After a few days it moves to the hour you usually open the app.`
          : `Mike will check in once a day at ${label}. After a few days it moves to the hour you usually open the app.`}
      </p>

      <div className="fm-card fm-streak-card fm-reveal" data-testid="fm-streak-card">
        <div className="fm-streak-top">
          <span className="fm-streak-icon" aria-hidden="true"><Icon name="flame" size={20} /></span>
          <span className="fm-streak-text">
            <span className="fm-streak-title">{streak > 0 ? `Day ${streak} streak` : "Start a streak"}</span>
            <span className="fm-streak-sub">Log one meal a day to keep it going.</span>
          </span>
        </div>
        <ol className="fm-streak-week" aria-label="This week">
          {week.map((day) => (
            <li
              key={day.dateKey}
              className={`fm-streak-day${day.logged ? " is-logged" : ""}${day.isToday ? " is-today" : ""}`}
              aria-label={`${day.weekday}${day.logged ? ", logged" : ""}${day.isToday ? ", today" : ""}`}
            >
              <span className="fm-streak-dot" aria-hidden="true">{day.logged ? <Icon name="check" size={16} /> : null}</span>
              <span className="fm-streak-weekday" aria-hidden="true">{day.weekday}</span>
            </li>
          ))}
        </ol>
      </div>

      {onEnable ? (
        <div className="fm-card fm-reminder-card" data-testid="fm-reminder-card">
          <div className="fm-reminder-row">
            <span className="fm-reminder-text">
              <span className="fm-reminder-title">Daily reminder</span>
              <span className="fm-reminder-sub">Tap the time to change it</span>
            </span>
            <input
              type="time"
              className="fm-time-pill"
              data-testid="fm-reminder-time"
              aria-label="Reminder time"
              value={`${String(time.hour).padStart(2, "0")}:${String(time.minute).padStart(2, "0")}`}
              onChange={(event) => {
                const [h, m] = event.target.value.split(":").map(Number);
                if (Number.isInteger(h) && Number.isInteger(m)) {
                  setTime({ hour: h, minute: m });
                  setManual(true);
                }
              }}
            />
          </div>
          <div className="fm-notification-preview" aria-label="Notification preview">
            <MikeMascot size={30} pose="smile" variant="stage" />
            <span className="fm-notification-text">
              <span className="fm-notification-meta">MIKE · tomorrow {label}</span>
              <span className="fm-notification-body">{reminderPreviewLine(time, streak + 1)}</span>
            </span>
          </div>
        </div>
      ) : null}

      {error ? <p className="fm-error" role="alert">{error}</p> : null}

      <div className="fm-actions">
        {onEnable ? (
          <>
            <button
              type="button"
              className="mike-button mike-button-full"
              data-testid="fm-reminder-enable"
              disabled={busy}
              onClick={() => void enable()}
            >
              {`Remind me at ${label}`}
            </button>
            <button
              type="button"
              className="mike-button mike-button-full mike-button-quiet"
              data-testid="fm-reminder-skip"
              disabled={busy}
              onClick={onDone}
            >
              Not now
            </button>
          </>
        ) : (
          <button type="button" className="mike-button mike-button-full" data-testid="fm-reminder-continue" onClick={onDone}>
            Open Today
          </button>
        )}
      </div>
    </div>
  );
}
