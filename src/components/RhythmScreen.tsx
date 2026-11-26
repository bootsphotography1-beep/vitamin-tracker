import { useEffect, useMemo, useState } from "react";
import { useAppState } from "../state/AppStateContext";
import { useReminders } from "../state/ReminderContext";
import { deviceTimeZone } from "../lib/localTime";
import {
  defaultSchedule,
  type ReminderSchedule,
  type ScheduleIssue,
  type ScheduleMeal,
} from "../lib/reminderSchedule";
import { Button } from "./ui/Button";
import { MikeSelect } from "./ui/MikeSelect";

/** The zones offered as suggestions. Any valid IANA zone can be typed in. */
const ZONE_SUGGESTIONS = [
  "UTC",
  "America/Anchorage",
  "America/Los_Angeles",
  "America/Denver",
  "America/Chicago",
  "America/New_York",
  "America/Halifax",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Madrid",
  "Europe/Helsinki",
  "Africa/Lagos",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Bangkok",
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Pacific/Auckland",
];

/** Your meal rhythm (v5 context: light/dark rhythm).
 *
 *  The rows are the user's own: named meals, their own times, their own
 *  order. Nothing is ever reordered by clock — a meal that falls after
 *  midnight is marked as the next day explicitly, and the order is
 *  validated rather than rewritten. */
export function RhythmScreen() {
  const { dispatch } = useAppState();
  const { schedule, saveSchedule } = useReminders();
  const deviceZone = deviceTimeZone() ?? "UTC";

  const [draft, setDraft] = useState<ReminderSchedule>(() => schedule ?? defaultSchedule(deviceZone));
  const [issues, setIssues] = useState<ScheduleIssue[]>([]);
  const [overnightOpen, setOvernightOpen] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  // A saved schedule always wins over the draft.
  useEffect(() => {
    setDraft(schedule ?? defaultSchedule(deviceZone));
    setIssues([]);
    setSavedAt(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schedule]);

  const dirty = useMemo(() => !sameSchedule(draft, schedule), [draft, schedule]);
  const issueFor = (index: number): ScheduleIssue | undefined =>
    issues.find((i) => i.mealIndex === index);
  const generalIssue = (field: ScheduleIssue["field"]): ScheduleIssue | undefined =>
    issues.find((i) => i.field === field && i.mealIndex === undefined);

  const updateMeal = (index: number, patch: Partial<ScheduleMeal>) => {
    setDraft((d) => ({ ...d, meals: d.meals.map((m, i) => (i === index ? { ...m, ...patch } : m)) }));
  };

  const addMeal = () => {
    setDraft((d) => ({
      ...d,
      meals: [
        ...d.meals,
        {
          id: `meal-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
          name: "New meal",
          time: "12:00",
          dayOffset: 0,
          enabled: true,
        },
      ],
    }));
  };

  const removeMeal = (index: number) => {
    setDraft((d) => ({ ...d, meals: d.meals.filter((_, i) => i !== index) }));
  };

  const onSave = () => {
    const result = saveSchedule(draft);
    setIssues(result.issues);
    if (result.ok) {
      setSavedAt(Date.now());
      dispatch({ type: "toast", toast: { kind: "success", message: "Schedule saved" } });
    }
  };

  const zoneIssue = generalIssue("timeZone");

  return (
    <>
      <div className="screen-head">
        <button type="button" className="mike-row-action" onClick={() => dispatch({ type: "navigate", view: "preferences" })} style={{ minHeight: 44 }}>
          ‹ Back
        </button>
      </div>
      <h1 className="heading" tabIndex={-1}>Your meal rhythm</h1>
      <p className="screen-sub">Set your times. Change them whenever life changes.</p>

      <section className="card card-v5" aria-label="Your meals">
        <p className="rhythm-label">Meal times</p>
        {draft.meals.map((meal, index) => (
          <div key={meal.id} className="rhythm-row">
            <input
              className="rhythm-row-name"
              value={meal.name}
              aria-label={`Meal name ${index + 1}`}
              onChange={(e) => updateMeal(index, { name: e.target.value })}
            />
            {meal.dayOffset === 1 ? <span className="rhythm-badge">Next day</span> : null}
            <TimeField
              value={meal.time}
              label={`Time for meal ${index + 1}`}
              onChange={(value) => updateMeal(index, { time: value })}
            />
            <button
              type="button"
              className="rhythm-remove"
              onClick={() => removeMeal(index)}
              aria-label={`Remove meal ${index + 1}`}
              title={`Remove ${meal.name || `meal ${index + 1}`}`}
            >
              ✕
            </button>
          </div>
        ))}
        {issueFor(0) ?? generalIssue("meals") ? (
          <p className="rhythm-error" role="alert">
            {(issueFor(0) ?? generalIssue("meals"))!.message}
          </p>
        ) : null}
        {overnightOpen ? (
          <div className="rhythm-row">
            <span className="switch-description">
              Keep your own meal order. Mark a meal as next day when it falls after midnight. Example: dinner 02:00 ·
              next day.
            </span>
          </div>
        ) : null}        {overnightOpen
          ? draft.meals.map((meal, index) => (
              <div key={`offset-${meal.id}`} className="rhythm-row">
                <span className="switch-description">{meal.name || `Meal ${index + 1}`}</span>
                <MikeSelect
                  compact
                  className="rhythm-offset"
                  value={String(meal.dayOffset)}
                  ariaLabel={`Day for meal ${index + 1}`}
                  options={[
                    { value: "0", label: "Same day" },
                    { value: "1", label: "Next day" },
                  ]}
                  onChange={(val) => updateMeal(index, { dayOffset: val === "1" ? 1 : 0 })}
                />
              </div>
            ))
          : null}
        <Button variant="secondary" onClick={() => setOvernightOpen((v) => !v)}>
          {overnightOpen ? "Close overnight meal options" : "Overnight meal options"}
        </Button>
        <Button variant="secondary" onClick={addMeal}>
          Add meal
        </Button>
        <p className="rhythm-note">
          Mike matches each meal to your diary from its name — breakfast, lunch, dinner or snacks. A meal that is
          already logged in your diary is not planned again.
        </p>
      </section>

      <section className="card card-v5 card-plum" aria-label="Space for rest">
        <p className="rhythm-label tone-plum">Space for rest</p>
        <div className="rhythm-row">
          <span className="switch-label">Bedtime</span>
          <TimeField
            value={draft.bedtime}
            label="Bedtime"
            onChange={(value) => setDraft((d) => ({ ...d, bedtime: value }))}
          />
        </div>
        <div className="rhythm-row">
          <span className="switch-label">Quiet from</span>
          <TimeField
            value={draft.quietFrom}
            label="Quiet from"
            onChange={(value) => setDraft((d) => ({ ...d, quietFrom: value }))}
          />
        </div>
        <div className="rhythm-row">
          <span className="switch-label">Quiet until</span>
          <TimeField
            value={draft.quietUntil}
            label="Quiet until"
            onChange={(value) => setDraft((d) => ({ ...d, quietUntil: value }))}
          />
        </div>
        {generalIssue("bedtime") || generalIssue("quiet") ? (
          <p className="rhythm-error" role="alert">
            {(generalIssue("bedtime") ?? generalIssue("quiet"))!.message}
          </p>
        ) : null}
      </section>

      <section className="card card-v5 card-soft" aria-label="Zone settings">
        <div className="zone-field">
          <label className="switch-label" htmlFor="rhythm-zone">
            Time zone
          </label>
          <input
            id="rhythm-zone"
            className="zone-input"
            list="rhythm-zones"
            value={draft.timeZone}
            onChange={(e) => setDraft((d) => ({ ...d, timeZone: e.target.value }))}
          />
          <datalist id="rhythm-zones">
            {ZONE_SUGGESTIONS.map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
          <p className="rhythm-note">
            {draft.timeZone === deviceZone
              ? "Device time zone · review when you travel. Overnight meal schedules are supported."
              : `Your device is on ${deviceZone}. Times are read in ${draft.timeZone || "no zone"}.`}
          </p>
          {zoneIssue ? (
            <p className="rhythm-error" role="alert">
              {zoneIssue.message}
            </p>
          ) : null}
        </div>
      </section>

      {generalIssue("chronology") ? (
        <p className="rhythm-error" role="alert">
          {generalIssue("chronology")!.message}
        </p>
      ) : null}

      <Button onClick={onSave}>Save schedule</Button>

      <p className="rhythm-note">
        {dirty
          ? "Unsaved changes. The plan is still using your last saved schedule."
          : savedAt
            ? "Schedule saved. Saving times does not turn reminders on."
            : "Saving times does not turn reminders on."}
      </p>

      <div className="v5-links">
        <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "reminders" })}>
          Meal reminders
        </Button>
        <Button variant="secondary" onClick={() => dispatch({ type: "navigate", view: "dailyPlan" })}>
          Your day, gently planned
        </Button>
      </div>
    </>
  );
}

/** A 24-hour clock field.
 *
 *  The design shows a plain "08:00" chip, so the value is always the
 *  24-hour "HH:mm" the schedule stores. A typed value is normalised on
 *  blur ("830" → "08:30"); anything else is caught by the schedule
 *  validation with an inline message. */
function TimeField({
  value,
  label,
  onChange,
}: {
  value: string;
  label: string;
  onChange: (value: string) => void;
}) {
  return (
    <input
      className="rhythm-time"
      type="text"
      inputMode="numeric"
      autoComplete="off"
      placeholder="08:00"
      maxLength={5}
      value={value}
      aria-label={label}
      onChange={(e) => onChange(e.target.value)}
      onBlur={(e) => onChange(normaliseClock(e.target.value))}
    />
  );
}

/** "830" → "08:30", "8:30" → "08:30", "08:30" → "08:30". */
function normaliseClock(raw: string): string {
  const digits = raw.replace(/[^\d:]/g, "");
  const bare = digits.replace(/:/g, "");
  if (bare.length === 3 || bare.length === 4) {
    const hours = bare.slice(0, bare.length - 2).padStart(2, "0");
    const minutes = bare.slice(-2);
    return `${hours}:${minutes}`;
  }
  if (digits.length === 4 && digits.includes(":")) return digits;
  return raw;
}

/** Compare the fields the user can edit. */
function sameSchedule(a: ReminderSchedule | null, b: ReminderSchedule | null): boolean {  if (!a || !b) return false;
  return (
    a.timeZone === b.timeZone &&
    a.bedtime === b.bedtime &&
    a.quietFrom === b.quietFrom &&
    a.quietUntil === b.quietUntil &&
    a.meals.length === b.meals.length &&
    a.meals.every((m, i) => {
      const other = b.meals[i];
      return (
        !!other &&
        m.id === other.id &&
        m.name === other.name &&
        m.time === other.time &&
        m.dayOffset === other.dayOffset &&
        m.enabled === other.enabled
      );
    })
  );
}
